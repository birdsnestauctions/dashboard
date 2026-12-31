// The emails a client gets before their payout, and the project card that goes in all of them.
// Works in the browser (window.ClientEmails) and in Node (require). The same file is in dashboard/payouts and bna-proxy.
//
//   photo    What to expect on photo day. Ready a week ahead, so the client has time to prepare
//   catalog  Their catalog, sent when the project manager is ready
//   closed   What the auction made and everything about pickup, in one email (Katie, 12/31/2026). Consignors get only their items' results
//   pickup   A reminder the day before pickup, only when pickup is more than REMIND_GAP days after closing
//   card     Just the project card, when a date has changed
//
// Clients never hear about the buyer's premium. Totals are winning bids only (Katie, 12/31/2026).
// To change the wording of an email, edit WRITE below, in both copies.
(function (root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory(require('./payout-steps'), require('./scorecard'));
  else root.ClientEmails = factory(root.PayoutSteps, root.Scorecard);
})(typeof self !== 'undefined' ? self : this, function (Steps, C) {
  'use strict';
  const { html, spoken, hello, isDay, plus, PHONE, CONTACT } = Steps;
  const KINDS = { photo: 'What to expect on photo day', catalog: 'Catalog', closed: 'Auction results and pickup', pickup: 'Pickup day reminder', card: 'Updated project card' };
  const CLOSE_AT = '19:05';                    // lots usually start closing at 7:05 p.m.
  const PICKUP = { from: '10:00', to: '13:00' }; // the usual pickup window. Each project can have its own
  const TEAM_EARLY = 60;                       // minutes before pickup that our team arrives
  const CALL_DAYS = 1;                         // business days before photo day to call the client (Katie, 12/31/2026)
  const PHOTO_DAYS = 7;                        // days before photo day that the what to expect email is ready (Katie, 12/31/2026)
  const REMIND_GAP = 3;                        // pickup is usually 2 days after closing, so the results email is reminder enough
  const MINIMUMS = 'https://www.birdsnestauctions.com/lets-talk-about-minimums/';
  const CATALOG = 'https://bid.birdsnestauctions.com/auctions/catalog/id/';

  // ---------- times ----------
  const isTime = t => /^([01]\d|2[0-3]):[0-5]\d$/.test(String(t || ''));
  const mins = t => Number(t.slice(0, 2)) * 60 + Number(t.slice(3));
  const clock = t => { const m = typeof t === 'number' ? t : mins(t), h = Math.floor(m / 60), x = m % 60; return h === 12 && !x ? 'noon' : `${h % 12 || 12}${x ? ':' + String(x).padStart(2, '0') : ''} ${h < 12 ? 'a.m.' : 'p.m.'}`; };
  const day = d => spoken(d, true);
  function hours(answers) {
    const a = C.answerOf(answers, 'pickupFrom').note, b = C.answerOf(answers, 'pickupTo').note;
    return isTime(a) && isTime(b) && b > a ? { from: a, to: b, set: true } : { ...PICKUP, set: false };
  }

  // ---------- the dates ----------
  // What the client should know right now. The same few facts are kept with each email that goes out, so a later change shows up.
  function facts(sale, answers) {
    const d = v => isDay(v) ? v : '', h = hours(answers), pick = d(C.pickupDay(sale)), end = d(C.dayOf(sale.photoEnd)), photo = d(C.dayOf(sale.photoDate)), due = pick ? C.payoutDue(sale) : null;
    return { photo, photoEnd: end > photo ? end : '', catalog: d(C.dayOf(sale.previewDue)), close: d(C.closeDay(sale)), pickup: pick, from: pick ? h.from : '', to: pick ? h.to : '', check: due ? due.day : '' };
  }
  const photoDays = f => f.photoEnd ? (f.photoEnd === plus(f.photo, 1) ? `${day(f.photo)} and ${day(f.photoEnd)}` : `${day(f.photo)} through ${day(f.photoEnd)}`) : day(f.photo);
  const early = f => clock(Math.max(0, mins(f.from) - TEAM_EARLY));
  const window_ = f => `${clock(f.from)} to ${clock(f.to)}`;
  // What's different from the last thing we sent them, leaving out days that have already gone by.
  function changes(was, now, today) {
    if (!was) return [];
    const out = [], ahead = d => d && d >= today;
    const say = (key, name, a, b) => { if (a !== b && b) out.push({ key, name, was: a, now: b }); };
    if (ahead(now.photo)) say('photo', 'Photo day', was.photo && photoDays(was), photoDays(now));
    if (ahead(now.catalog)) say('catalog', 'The catalog day', was.catalog && day(was.catalog), day(now.catalog));
    if (ahead(now.close)) say('close', 'The auction closing', was.close && day(was.close), day(now.close));
    if (ahead(now.pickup)) { if (was.pickup !== now.pickup) say('pickup', 'Pickup day', was.pickup && day(was.pickup), day(now.pickup)); else say('hours', 'The pickup time', was.from && window_(was), window_(now)); }
    if (!out.length && ahead(now.check)) say('check', 'The latest check date', was.check && day(was.check), day(now.check));
    return out;
  }

  // ---------- what has gone out ----------
  const markKey = (kind, who) => `mail-${kind}${who ? '|' + who : ''}`;
  const read = a => { let note = {}; try { note = JSON.parse(a.note) || {}; } catch (e) {} return { state: a.answer || '', by: a.addedBy || '', at: a.addedAt || '', to: note.to || '', card: note.card || null, unsure: !!note.unsure || a.answer === 'sending' }; };
  const mark = (answers, kind, who) => { const a = C.answerOf(answers, markKey(kind, who)); return a.key ? read(a) : null; };
  const wasSent = m => !!m && m.state === 'sent';
  // The card the client has now is the one in the latest email that reached them.
  function lastCard(answers) {
    const all = Object.keys(KINDS).map(k => mark(answers, k)).filter(m => wasSent(m) && m.card).sort((a, b) => String(b.at).localeCompare(String(a.at)));
    return all[0] || null;
  }
  function outOfDate(sale, answers, today) { const m = lastCard(answers); return m ? changes(m.card, facts(sale, answers), today) : []; }

  // ---------- calling the client before photo day ----------
  // The first day to call: CALL_DAYS business days ahead, so a Monday photo day means the Friday before.
  function callFrom(photo) { let d = photo; for (let n = 0; n < CALL_DAYS;) { d = plus(d, -1); if (new Date(d + 'T12:00:00Z').getUTCDay() % 6) n++; } return d; }
  function callState(sale, answers, today) {
    const f = facts(sale, answers), a = C.answerOf(answers, 'photoCall').answer || '';
    if (sale.type === 'consignment' || ['estimate', 'lost', 'paid'].includes(sale.stage) || !f.photo) return { due: false };
    const ahead = f.photo > today, soon = ahead && today >= callFrom(f.photo), sent = wasSent(mark(answers, 'photo'));
    return { photo: f.photo, from: callFrom(f.photo), answer: a, due: soon && !a, email: ahead && !sent && (a === 'message' || today >= plus(f.photo, -PHOTO_DAYS)) };
  }
  const wantsReminder = (sale, answers) => { const f = facts(sale, answers); return !!(sale.type !== 'consignment' && f.close && f.pickup && f.pickup > plus(f.close, REMIND_GAP)); };

  // ---------- the project card ----------
  const FONT = "font-family:'Open Sans','Source Sans 3',Arial,sans-serif";
  // cal(what, app) gives the link behind a calendar button.
  // skip leaves out rows that are old news in that email.
  function card({ sale, answers, today, manager, lead, cal, only, skip = [] }) {
    const f = facts(sale, answers), past = d => d < today, rows = [];
    const add = (label, value, more, d, what) => rows.push({ label, value, more, done: past(d), what: past(d) ? '' : what });
    if (!only) {
      if (f.photo && !past(f.photoEnd || f.photo)) add('Photo day', photoDays(f), '', f.photoEnd || f.photo);
      if (f.catalog && !past(f.catalog) && !skip.includes('catalog')) add('Your catalog will be ready by', day(f.catalog), '', f.catalog);
      if (f.close && !skip.includes('close')) add(past(f.close) ? 'Your auction closed' : 'Your auction closes', day(f.close), past(f.close) ? '' : `Items start closing around ${clock(CLOSE_AT)}`, f.close, 'close');
      if (f.pickup) add('Pickup day', day(f.pickup), `${window_(f)}, with our team there from ${early(f)}`, f.pickup, 'pickup');
    }
    if (f.check) add('Your check will be in the mail by', day(f.check), 'At the latest', f.check);
    const btn = (what, app, text) => `<a href="${html(cal(what, app))}" style="display:inline-block;margin:6px 8px 0 0;padding:8px 14px;border:1.5px solid #567a7b;border-radius:20px;background:#ffffff;${FONT};font-size:13px;font-weight:bold;color:#16403d;text-decoration:none">${text}</a>`;
    const line = r => `<tr><td style="padding:12px 20px;border-top:1px solid #b9d3cc;${FONT};color:#1c2726"><div style="font-size:13px;color:#3d5a56">${html(r.label)}</div><div style="font-size:18px;line-height:1.35;font-weight:bold;color:#16403d">${html(r.value)}</div>${r.more ? `<div style="font-size:15px;line-height:1.4">${html(r.more)}</div>` : ''}${r.what && cal ? `<div style="font-size:13px;color:#3d5a56;margin-top:8px">Add it to your calendar:</div><div>${btn(r.what, 'google', 'Google Calendar')}${btn(r.what, 'ics', 'Apple or Outlook')}</div>` : ''}</td></tr>`;
    const people = lead && lead === manager ? [['Your project manager and pickup manager', lead]] : [['Your pickup manager', lead], ['Your project manager', manager]].filter(p => p[1]);
    const who = people.map(([job, name]) => `<div style="font-size:15px">${job}: <strong>${html(name)}</strong></div>`).join('');
    return { rows, html: `<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="margin:18px 0 20px;background:#d9ede7;border-radius:14px;border-collapse:separate">
<tr><td style="padding:16px 20px 12px"><div style="font-family:Georgia,'Times New Roman',serif;font-size:21px;font-weight:bold;color:#16403d">${only ? 'What’s next' : 'Your project card'}</div><div style="${FONT};font-size:14px;color:#3d5a56">${html(only ? sale.name : sale.address || sale.name)}</div></td></tr>
${rows.map(line).join('\n')}
<tr><td style="padding:12px 20px 16px;border-top:1px solid #b9d3cc;${FONT};color:#1c2726"><div style="font-size:13px;color:#3d5a56">Questions? Call or text us</div><div style="font-size:18px;font-weight:bold"><a href="tel:+1${PHONE.replace(/\D/g, '')}" style="color:#16403d;text-decoration:none">${PHONE}</a></div><div style="font-size:15px"><a href="mailto:${CONTACT}" style="color:#2f5a59">${CONTACT}</a></div>${who}</td></tr></table>`,
      say: `${only ? 'WHAT’S NEXT' : 'YOUR PROJECT CARD'}\n${rows.map(r => `${r.label}: ${r.value}${r.more ? ` (${r.more})` : ''}`).join('\n')}\nQuestions? Call or text ${PHONE}, or email ${CONTACT}${people.map(p => `\n${p[0]}: ${p[1]}`).join('')}` };
  }
  // Each item is plain text, or [bold start, the rest, link, link text].
  const list = items => ({ list: items.filter(Boolean).map(x => Array.isArray(x) ? x.slice() : ['', x]) });
  const drawList = (all, key) => { const e = (i, n, s) => key ? `<span data-edit="${key}.${i}.${n}">${s}</span>` : s; return {
    html: `<table role="presentation" cellpadding="0" cellspacing="0" style="margin:0 0 14px">${all.map(([b, t, link, text], i) => b || t ? `<tr><td valign="top" style="padding:3px 10px 5px 0;font-size:16px;line-height:1.5;color:#b4553f">&#9679;</td><td style="padding:3px 0 5px;${FONT};font-size:16px;line-height:1.5;color:#1c2726">${b ? `<strong>${e(i, 0, html(b))}</strong> ` : ''}${t ? e(i, 1, html(t).replace(/\n/g, '<br>')) : ''}${link ? ` <a href="${html(link)}" style="color:#2f5a59">${html(text)}</a>` : ''}</td></tr>` : '').join('')}</table>`,
    say: all.filter(([b, t]) => b || t).map(([b, t, link]) => `- ${b ? b + ' ' : ''}${t}${link ? ' ' + link : ''}`).join('\n') }; };

  // ---------- the wording ----------
  const catalogLink = sale => /^\d+$/.test(String(sale.auctionId)) ? CATALOG + sale.auctionId : '';
  const place = sale => sale.address || sale.name;
  const cents = n => '$' + (Number(n) || 0).toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
  const count = n => Number(n).toLocaleString('en-US');
  const pickupTips = (x, f) => [[11, 12, 1, 2, 3].includes(Number(f.pickup.slice(5, 7))) && ['If snow is in the forecast,', 'please have the driveway and walkways cleared of snow and ice.'],
    ['We bring the smaller items out.', 'Buyers only come inside for large pieces, and one of our team goes with them.'],
    x.sale.cleanout === 'yes' ? ['Whatever is left', 'will be handled in your cleanout, the way we planned it with you.'] : ['Anything unsold or not picked up stays at the property,', 'unless other arrangements have been made. If you’d like help with what’s left, ask us about our cleanout service. We can suggest local junk removal companies too.']];
  // Everything about pickup day. The same in the results email and the reminder.
  // From the team's "Pre Pickup Day Reminder Email" in Missive, with Katie's changes from 12/31/2026.
  // Until a pickup manager is chosen on the project, it goes without a name.
  const pickupLead = x => C.leadOf(x.sale, x.answers, 'walkpickup');
  const pickupParts = (x, f) => [
    { text: `Pickup at ${place(x.sale)} is ${day(f.pickup)}, from ${window_(f)}, and our team arrives at ${early(f)} to get everything ready.` },
    { text: 'Will you be there to let us in? If not, please reply or call us so we know how we’re getting in. You’re welcome to be there, but you don’t have to be.' },
    ...(pickupLead(x) ? [{ text: `${pickupLead(x)} is our pickup manager and is in charge that day, so that’s who to talk to if you need anything.` }] : []),
    { head: 'Before we arrive' },
    list([['Empty any furniture that’s in the auction,', 'like drawers and cabinets.'], ...pickupTips(x, f)]),
  ];
  // x: { sale, answers, who: { name }, today, manager, cal, note, still, results }
  const WRITE = {
    photo(x) {
      const f = facts(x.sale, x.answers), left = C.answerOf(x.answers, 'photoCall').answer === 'message';
      return [`What to expect on your photo day, ${spoken(f.photo)}`, [
        { title: 'What to expect on photo day' },
        { text: hello(x.who.name) },
        { text: `${left ? 'We just left you a message about photo day, and here’s everything in one place.' : 'Here’s everything about photo day in one place.'} Our team will be at ${place(x.sale)} on ${photoDays(f)}. We arrive at 9 a.m. and are usually there until about 3 p.m.` },
        card(x),
        { head: 'Before we arrive' },
        list([['Mark anything that isn’t for sale.', 'Painter’s tape works well, or put it all in one room or closet.'],
          ['Let family choose keepsakes now.', 'Removing 10 or more items after photo day may add a fee.']]),
        { text: 'If you’d like to do some prep before we come, it’s helpful to put like items together and to unwrap breakables if there are a lot of items stored in paper or bubble wrap.' },
        { head: 'What happens next' },
        { text: `We’ll sort, organize and photograph everything going in the auction. Then we’ll email you a link so you can look over your catalog before bidding starts.${f.catalog ? ` You’ll have it by ${day(f.catalog)}.` : ''}` },
        { text: `Want to talk it through first? Call or text us at ${PHONE}. We’re looking forward to working with you!` },
      ]];
    },
    catalog(x) {
      const f = facts(x.sale, x.answers);
      return [x.still ? 'An early look at your auction catalog' : 'Your auction catalog is ready to review', [
        { title: x.still ? 'An early look at your catalog' : 'Your catalog is ready!' },
        { text: hello(x.who.name) },
        { text: x.still ? `Here’s an early look at your auction for ${place(x.sale)}. We’re still checking titles and descriptions, and we’ll let you know when that’s done.` : `Your auction for ${place(x.sale)} is ready for you to look over.` },
        { button: 'See your catalog', link: catalogLink(x.sale) },
        { head: 'What to look for' },
        list([['Anything you meant to keep.', 'Tell us and we’ll take it out.'],
          ['Details we wouldn’t know.', 'The maker, the brand, where it was bought, or a good story behind it.'],
          ['Anything that looks wrong,', 'like a title or a spelling.'],
          ['Minimum bids.', 'You can set one on up to five items.', MINIMUMS, 'How minimums work']]),
        { text: 'Just reply with the item’s lot number and title, and what you’d like changed. Within 24 hours is a big help. People can register now, but bidding won’t open until your catalog is final.' },
        card({ ...x, skip: x.still ? [] : ['catalog'] }),
        { head: 'Once bidding opens' },
        { text: 'Please share your auction with everyone you know! Family and friends are welcome to register and bid. The one rule is that you can’t bid on your own items.' },
        { text: `Found something else to sell? Let us know. We can still add items while the auction is running.${f.close ? ` Most bidding happens in the last few hours, so ${day(f.close)} is a fun night to watch.` : ''}` },
      ]];
    },
    closed(x) {
      const r = x.results, f = facts(x.sale, x.answers), own = !!x.own;
      const bidders = r.bidding ? `${count(r.bidding)} ${r.bidding === 1 ? 'person' : 'people'} placed bids${r.registered > r.bidding ? `, and ${count(r.registered)} registered` : ''}` : '';
      const top = [
        { title: own ? 'Your items have sold!' : 'Your auction has closed!' },
        { text: hello(x.who.name) },
        { text: own ? `${x.sale.name} has closed. Here’s how your items did.` : `The bidding is over for ${place(x.sale)}. Here’s how it went.` },
        { box: [[own ? 'Winning bids on your items' : 'Total of winning bids', cents(r.total)], [own ? 'Your items sold' : 'Items sold', count(r.sold)], ...(bidders ? [['Bidders in the auction', bidders]] : [])] },
        { text: 'This is before commission, fees and any refunds. You’ll get a full breakdown with your check.', soft: true },
      ];
      if (own) return [`Your auction results: ${cents(r.total)} in winning bids`, [...top, card({ ...x, only: 'check' }), { text: 'Thank you for consigning with us!' }]];
      return ['Your auction results, and what happens at pickup', [...top,
        ...(f.pickup && f.pickup >= x.today ? [{ head: 'Pickup day is next' }, ...pickupParts(x, f)] : []),
        card({ ...x, lead: f.pickup >= x.today ? pickupLead(x) : '', skip: ['close', 'catalog'] }),
        { text: 'Thank you for trusting us with your auction!' },
      ]];
    },
    pickup(x) {
      const f = facts(x.sale, x.answers);
      return [`Pickup day reminder for ${day(f.pickup)}`, [
        { title: 'Pickup day is almost here!' },
        { text: hello(x.who.name) },
        ...pickupParts(x, f),
        card({ ...x, lead: pickupLead(x), skip: ['close', 'catalog'] }),
        { text: `Questions before then? Call or text us at ${PHONE}. Thank you!` },
      ]];
    },
    card(x) {
      const list_ = x.changed || [];
      return ['Updated dates for your auction', [
        { title: 'Your dates have changed' },
        { text: hello(x.who.name) },
        { text: list_.length ? list_.map(c => `${c.name} is now ${c.now}.${c.was ? ` It was ${c.was}.` : ''}`).join('\n') : 'Here are your latest dates.' },
        card(x),
        { text: 'If you added the old date to your calendar, please use the buttons above to add the new one and delete the old one. Does something not work for you? Just reply or call us.' },
      ]];
    },
  };
  // edits: [{ key, was, now }], the lines someone reworded in the window. The card, the totals and the links can't be reworded,
  // because they come from the project. draft is the same email with each line that can be reworded marked, for the page.
  function write(kind, x, edits) {
    const [first, parts] = WRITE[kind](x), fields = { subject: first }, put = {};
    parts.forEach((p, i) => {
      if (p.list) return p.list.forEach((it, j) => [0, 1].forEach(n => { if (it[n]) { fields[`${i}.${j}.${n}`] = it[n]; put[`${i}.${j}.${n}`] = v => { it[n] = v; }; } }));
      const k = ['title', 'head', 'text'].find(q => p[q]); if (!k || p.html) return;
      fields[i] = p[k]; put[i] = v => { p[k] = v; if (!v) p.gone = true; };
    });
    let subject = first;
    (Array.isArray(edits) ? edits : []).slice(0, 80).forEach(e => {
      const key = String((e || {}).key), now = String((e || {}).now == null ? '' : e.now).replace(/\r/g, '').trim().slice(0, 3000);
      if (!Object.prototype.hasOwnProperty.call(fields, key) || fields[key] !== e.was) throw Object.assign(new Error('Something on this project changed while you were editing. Close this email, open it again, and redo your changes.'), { status: 409 });
      if (key === 'subject') { if (!now) throw Object.assign(new Error('The email needs a subject.'), { status: 400 }); subject = now.replace(/\s*\n\s*/g, ' ').slice(0, 200); } else put[key](now);
    });
    // The note goes after the third part, so a line that was cleared out still holds its place until then.
    const finish = marked => parts.map((p, i) => p.gone ? { html: ' ', say: ' ' } : p.list ? drawList(p.list, marked ? String(i) : '') : marked && fields[i] !== undefined ? { ...p, edit: String(i) } : p);
    const mail = Steps.email(subject, finish(false), x.note);
    return { ...mail, text: mail.text.replace(/\n(?: *\n){2,}/g, '\n\n').trim(), draft: Steps.email(subject, finish(true), x.note).html, fields };
  }

  // Why an email can't go yet, in plain words, or ''.
  function problem(kind, { sale, answers, today, results }) {
    const f = facts(sale, answers);
    if (kind === 'photo') return !f.photo ? 'There’s no photo day yet.' : f.photo < today ? 'Photo day has already passed.' : '';
    if (kind === 'catalog') return catalogLink(sale) ? '' : 'This project isn’t linked to its BidPath auction yet, and that’s where the catalog link comes from.';
    if (kind === 'pickup') return !f.pickup ? 'There’s no pickup day yet.' : f.pickup < today ? 'Pickup day has already passed.' : '';
    if (kind === 'card') return [f.photo, f.catalog, f.close, f.pickup].some(d => d >= today) ? '' : 'There are no dates coming up to send.';
    return results ? notClosed(results) : '';
  }

  // ---------- is the auction really over? ----------
  // Lots close a few at a time and late bids add time, so "closed" has to mean the auction and every lot in it.
  const OVER = ['SOLD', 'UNSOLD', 'PASSED', 'WITHDRAWN', 'NOT_SOLD', 'RESERVE_NOT_MET'];
  function notClosed(r) {
    if (r.status !== 'CLOSED') return 'BidPath says this auction is still open.';
    if (!r.lots.length || (r.lotCount && r.lots.length < r.lotCount)) return 'BidPath hasn’t sent every item yet. Try again in a few minutes.';
    const open = r.lots.filter(l => !OVER.includes(String(l.status).toUpperCase())).length;
    return open ? `${open} item${open === 1 ? ' is' : 's are'} still closing.` : '';
  }
  const totals = lots => { const sold = lots.filter(l => String(l.status).toUpperCase() === 'SOLD'); return { sold: sold.length, of: lots.length, total: Math.round(sold.reduce((t, l) => t + (Number(l.price) || 0), 0) * 100) / 100 }; };

  // ---------- the calendar buttons ----------
  function event(what, f) {
    if (what === 'close' && f.close) return { title: 'My Bird’s Nest auction closes', day: f.close, from: CLOSE_AT, to: '22:00', about: `Items start closing around ${clock(CLOSE_AT)}, a few at a time. Late bids can add time.\nQuestions? ${PHONE}` };
    if (what === 'pickup' && f.pickup) return { title: 'Bird’s Nest auction pickup day', day: f.pickup, from: f.from, to: f.to, about: `Buyers pick up from ${window_(f)}, and our team arrives at ${early(f)}\nQuestions? ${PHONE}` };
    return null;
  }
  // New Hampshire time to UTC, so every calendar app agrees whatever the season.
  function utc(d, t) {
    const guess = Date.parse(`${d}T${t}:00Z`), p = Object.fromEntries(new Intl.DateTimeFormat('en-US', { timeZone: 'America/New_York', hourCycle: 'h23', year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit' }).formatToParts(new Date(guess)).map(x => [x.type, x.value]));
    return new Date(guess * 2 - Date.parse(`${p.year}-${p.month}-${p.day}T${p.hour}:${p.minute}:00Z`)).toISOString().replace(/[-:]|\.\d+/g, '');
  }
  const google = e => 'https://calendar.google.com/calendar/render?' + new URLSearchParams({ action: 'TEMPLATE', text: e.title, dates: `${utc(e.day, e.from)}/${utc(e.day, e.to)}`, details: e.about, ctz: 'America/New_York' });
  // The same uid each time, so adding it again after a change moves the event in the apps that support that.
  function ics(e, uid, now) {
    const t = s => String(s).replace(/([\\;,])/g, '\\$1').replace(/\n/g, '\\n'), at = (now || new Date()).toISOString().replace(/[-:]|\.\d+/g, '');
    return ['BEGIN:VCALENDAR', 'VERSION:2.0', 'PRODID:-//Birds Nest Auctions//Project card//EN', 'METHOD:PUBLISH', 'BEGIN:VEVENT', `UID:${uid}@birdsnestauctions.com`, `DTSTAMP:${at}`, `SEQUENCE:${Math.floor((now || new Date()).getTime() / 60000)}`,
      `DTSTART:${utc(e.day, e.from)}`, `DTEND:${utc(e.day, e.to)}`, `SUMMARY:${t(e.title)}`, `DESCRIPTION:${t(e.about)}`, 'END:VEVENT', 'END:VCALENDAR'].map(l => l.replace(/(.{60})(?=.)/gu, '$1\r\n ')).join('\r\n') + '\r\n';
  }
  return { KINDS, PICKUP, facts, hours, isTime, clock, changes, markKey, mark, wasSent, lastCard, outOfDate, callFrom, callState, wantsReminder, card, catalogLink, write, problem, notClosed, totals, event, google, ics, day };
});
