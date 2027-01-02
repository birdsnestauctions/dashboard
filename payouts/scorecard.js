// Project scorecard rules shared by the page (window.Scorecard) and bna-proxy (require).
// Same file in dashboard/payouts/scorecard.js and bna-proxy/scorecard.js. Copy it over when either changes.
(function (root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory();
  else root.Scorecard = factory();
})(typeof self !== 'undefined' ? self : this, function () {
  'use strict';

  const DAY = 86400000;
  const STEPS = {
    estimate: 'Quote', planning: 'Planning', photos: 'Photo day', catalog: 'Catalog', live: 'Auction live', pickup: 'Pickup', cleanout: 'Cleanout', payout: 'Payout',
  };
  // The dates on a scorecard, in the order they happen. Column names match the Sales tab.
  const DATES = {
    photoDate: 'Photo day', photoEnd: 'Last photo day', previewDue: 'Catalog due to client',
    closePlan: 'Auction closes', pickupDate: 'Pickup', cleanoutDate: 'Cleanout',
  };
  const isDay = d => /^\d{4}-\d{2}-\d{2}$/.test(String(d || ''));
  const dayOf = d => String(d || '').slice(0, 10);
  const isoDay = d => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
  // BidPath close times are UTC, and an evening close can fall on the next UTC day.
  function closeDay(sale) {
    if (/^\d/.test(String(sale.auctionId)) && sale.closeDate) {
      const c = new Date(sale.closeDate);
      if (!isNaN(c)) return isDay(sale.closeDate) ? sale.closeDate : new Intl.DateTimeFormat('en-CA', { timeZone: 'America/New_York' }).format(c);
    }
    return dayOf(sale.closePlan);
  }

  // Consignment pickup is usually 2 business days after the close, so that shows until someone enters another day.
  function pickupDay(sale) {
    const set = dayOf(sale.pickupDate), close = closeDay(sale);
    if (isDay(set) || sale.type !== 'consignment' || !isDay(close)) return set;
    const d = new Date(close + 'T12:00:00');
    for (let n = 0; n < 2;) { d.setDate(d.getDate() + 1); if (d.getDay() % 6) n++; }
    return isoDay(d);
  }

  // Where the project is now. Worked out from what's already known, so nobody has to move it along by hand.
  function stepOf(sale, today) {
    const t = today || isoDay(new Date());
    if (sale.stage === 'estimate' || sale.stage === 'lost') return 'estimate';
    if (sale.stage === 'paid') return 'payout';
    if (sale.bidpathStatus === 'CLOSED') return isDay(pickupDay(sale)) && pickupDay(sale) >= t ? 'pickup' : cleanoutLeft(sale) ? 'cleanout' : 'payout';
    if (sale.bidpathStatus === 'IN_PROGRESS') return 'live';
    const photo = dayOf(sale.photoDate), photoEnd = dayOf(sale.photoEnd) || photo;
    if (!photo || photo > t) return 'planning';
    return photoEnd >= t ? 'photos' : 'catalog';
  }

  // The stretches of a project. The auction being over is what moves a project on, even while pickup is still ahead:
  // to the cleanout when there is one, otherwise straight to payout.
  const PHASES = { quotes: 'Quotes', prep: 'Getting ready', live: 'Live', cleanout: 'Cleanout', payout: 'Payout', paid: 'Paid' };
  const cleanoutLeft = sale => sale.cleanout === 'yes' && !sale.cleanoutDoneAt;
  function phaseOf(sale) {
    if (sale.stage === 'estimate' || sale.stage === 'lost') return 'quotes';
    if (sale.stage === 'paid') return 'paid';
    if (/^P/.test(String(sale.auctionId))) return 'prep';
    if (sale.bidpathStatus === 'IN_PROGRESS') return 'live';
    return !sale.bidpathStatus || sale.bidpathStatus === 'CLOSED' ? (cleanoutLeft(sale) ? 'cleanout' : 'payout') : 'prep';
  }
  // When the check is due: 28 days after pickup for an estate, and 28 days after the auction for consignors, per their contract.
  // A cleanout doesn't move that.
  // An estate with no pickup date yet counts from the close instead.
  const PAY_DAYS = 28;
  function payoutDue(sale) {
    const cons = sale.type === 'consignment', pick = cons ? '' : pickupDay(sale), from = isDay(pick) ? pick : closeDay(sale);
    if (!isDay(from)) return null;
    const d = new Date(from + 'T12:00:00'); d.setDate(d.getDate() + PAY_DAYS);
    return { day: isoDay(d), why: isDay(pick) ? `${PAY_DAYS} days after pickup` : `${PAY_DAYS} days after ${cons ? 'the auction' : 'close, no pickup date yet'}` };
  }
  // The close date has passed but the project hasn't moved on. Linked ones move by themselves, so this mostly means it isn't linked to BidPath.
  function auctionOver(sale, today) {
    const d = closeDay(sale);
    return ['prep', 'live'].includes(phaseOf(sale)) && isDay(d) && d < (today || isoDay(new Date()));
  }
  // Signed and reviewed are two separate things: the client signs, then one of us checks the agreed fees against it.
  const SIGN_DAYS = 7; // after this many days unsigned, a quote needs a follow-up
  function contractState(sale, today) {
    if (sale.type === 'consignment' || sale.stage === 'lost' || sale.stage === 'paid') return null;
    if (sale.stage === 'estimate') {
      const from = new Date(sale.createdAt), t = new Date((today || isoDay(new Date())) + 'T12:00:00');
      const days = isNaN(from) ? 0 : Math.max(0, Math.round((t - new Date(isoDay(from) + 'T12:00:00')) / DAY));
      return { state: 'unsigned', days, late: days >= SIGN_DAYS };
    }
    return { state: sale.feesConfirmedAt ? 'reviewed' : 'review' };
  }

  // ---------- reading the "Auction" tab in a Slack channel ----------
  // Door, alarm and lockbox codes stay in Slack.
  const SECRET = /lock\s*-?\s*box|\balarm\b|\b(gate|door|garage|entry|key|access|security)\s*-?\s*(code|pin|combo)|\bkeypad\b|\bcodes?\b|\bpass(word|code)\b|\bwi-?fi\b|\bcombination\b/i;
  function removeSecrets(text) {
    let removed = 0;
    const out = String(text || '').split('\n').map(line => line.split(/(?<=[.!?])\s+/).filter(s => { if (SECRET.test(s)) { removed++; return false; } return true; }).join(' ')).join('\n');
    return { text: out, removed };
  }

  const CODES_LEFT_OUT = 'Something that looks like a door, alarm or lockbox code was left out. It stays in Slack.';

  // null = a line we know but don't use, so it isn't mistaken for a site visit note.
  const LABELS = [
    ['photoDate', /^photo\s+dates?(\(s\))?\s*:/i], [null, /^catalog(ing)?\s+due\s*:/i], ['previewDue', /^(auction|catalog)\s+preview\s+sent(\s+by)?\s*:/i],
    [null, /^auction\s+live(\s+date)?\s*:/i], ['closePlan', /^auction\s+close(s)?(\s+date)?\s*:/i], ['pickupDate', /^pick\s*-?\s*up\s+date(\(s\)|s)?\s*:/i],
  ];
  const WEEK = ['sun', 'mon', 'tue', 'wed', 'thu', 'fri', 'sat'];

  // "Tue 12/29 & Wed 12/30" has no year. Use the year that puts it closest to when the tab was made,
  // then check that the weekday agrees.
  function readDays(text, base) {
    const out = [], odd = [];
    const re = /(?:\b(sun|mon|tue|wed|thu|fri|sat)[a-z]*\.?,?\s*)?\b(\d{1,2})\/(\d{1,2})(?:\/(\d{2,4}))?\b/gi;
    let m;
    while ((m = re.exec(text))) {
      const mo = Number(m[2]), d = Number(m[3]);
      const years = m[4] ? [Number(m[4]) < 100 ? 2000 + Number(m[4]) : Number(m[4])] : [-1, 0, 1].map(x => base.getFullYear() + x);
      const best = years.map(y => new Date(y, mo - 1, d, 12)).filter(x => x.getMonth() === mo - 1 && x.getDate() === d)
        .sort((a, b) => Math.abs(a - base) - Math.abs(b - base))[0];
      if (!best) { odd.push(`${m[0].trim()} isn’t a real date`); continue; }
      if (m[1] && WEEK[best.getDay()] !== m[1].slice(0, 3).toLowerCase()) odd.push(`${m[0].trim()} falls on a ${best.toLocaleDateString('en-US', { weekday: 'long' })}`);
      out.push(isoDay(best));
    }
    return { days: out.sort(), odd };
  }

  // Contact info, address and dates that Slack is the place to change. Everything else is changed in the tool.
  const SLACK_FIELDS = ['clientName', 'clientPhone', 'clientEmail', 'address', 'photoDate', 'photoEnd', 'previewDue', 'closePlan', 'pickupDate', 'estLots', 'photosLink'];

  // Returns { fields, notes, warnings, flagged }. flagged = fields that were found but look wrong, so they
  // should not replace what's saved until a person has looked.
  function parseSlack(text, opts) {
    const o = opts || {}, base = o.created ? new Date(o.created) : new Date();
    const fields = {}, warnings = [], keep = [], flagged = new Set();
    let raw = String(text || '').replace(/\r/g, '').replace(/[\u200b\ufeff]/g, '').replace(/\u00a0/g, ' ');
    const link = raw.match(/https:\/\/(?:drive|photos)\.google\.com\/[^\s)\]>"]+/);
    if (link) fields.photosLink = link[0];
    raw = raw.replace(/\[([^\]]*)\]\([^)]*\)/g, '$1').replace(/<(?:mailto:|tel:)?([^|>]+)(?:\|([^>]+))?>/g, (x, a, b) => b || a).replace(/\*\*|__/g, '').replace(/\\([^\w\s])/g, '$1');

    const lines = raw.split('\n').map(l => l.trim());
    const title = String(o.title || lines.find(l => /^#*\s*auction\s*[-–—]\s*\S/i.test(l)) || '').replace(/^#*\s*auction\s*[-–—]\s*/i, '').trim();
    if (title) {
      const parts = title.split(/\s+[-–—]+\s+/);
      if (parts.length > 1) fields.clientName = parts.pop().trim();
      fields.address = parts.join(' - ').replace(/\s+/g, ' ').trim();
      if (!fields.clientName) flagged.add('address'), warnings.push('The address and client name run together in the tab’s title, so check both.');
    }
    // Look under "Contacts" first, so a phone or email mentioned higher up isn't taken for the client's.
    const at = raw.search(/^[#\s]*contacts?\s*:?\s*$/im), block = at === -1 ? '' : raw.slice(at);
    const ours = e => /@birdsnestauctions\.com$/i.test(e);
    const findEmail = t => { const e = (t.match(/[\w.+-]+@[\w-]+(?:\.[\w-]+)+/g) || []).find(x => !ours(x)); return e && [e]; };
    const email = findEmail(block) || findEmail(raw);
    if (email) fields.clientEmail = email[0].toLowerCase();
    const phoneRe = /(?:\+?1[\s.-]?)?\(?\b\d{3}\)?[\s.-]?\d{3}[\s.-]?\d{4}\b/;
    const phone = block.match(phoneRe) || raw.match(phoneRe);
    if (phone) { const d = phone[0].replace(/\D/g, '').slice(-10); fields.clientPhone = `(${d.slice(0, 3)}) ${d.slice(3, 6)}-${d.slice(6)}`; }

    let stickers = false, contacts = false;
    lines.forEach(line => {
      const plain = line.replace(/^#+\s*/, '').replace(/^[*•-]\s+/, '• ');
      if (!plain) return;
      if (/^est\.?\s*#?\s*(of\s+)?stickers/i.test(plain)) { stickers = true; contacts = false; const n = plain.match(/(\d[\d,]*)\s*$/); if (n) { fields.estLots = n[1].replace(/,/g, ''); stickers = false; } return; }
      if (stickers) { const n = plain.match(/^~?(\d[\d,]*)/); stickers = false; if (n) { fields.estLots = n[1].replace(/,/g, ''); return; } }
      const lab = LABELS.find(([, re]) => re.test(plain));
      if (lab) {
        contacts = false;
        if (!lab[0]) return;
        const r = readDays(plain.replace(lab[1], ''), base);
        r.odd.forEach(x => { warnings.push(`${DATES[lab[0]]}: ${x}.`); flagged.add(lab[0]); if (lab[0] === 'photoDate') flagged.add('photoEnd'); });
        if (r.days.length) {
          fields[lab[0]] = lab[0] === 'photoDate' ? r.days[0] : r.days[r.days.length - 1];
          if (lab[0] === 'photoDate' && r.days.length > 1) fields.photoEnd = r.days[r.days.length - 1];
        }
        return;
      }
      const cn = plain.match(/^client(?:\s+name)?\s*:\s*(.+)$/i);
      if (cn) { fields.clientName = fields.clientName || cn[1].trim(); return; }
      if (/^contacts?\s*:?\s*$/i.test(plain)) { contacts = true; return; }
      if (/^#/.test(line) || (email && plain.toLowerCase().includes(email[0].toLowerCase()))) { contacts = false; return; }
      if (phoneRe.test(plain) && plain.replace(phoneRe, '').replace(/\W/g, '').length < 12) return;
      if (/^https?:\/\//.test(plain)) return;
      if (contacts && plain.length < 60) { fields.clientName = fields.clientName || plain; if (plain === fields.clientName) return; }
      contacts = false;
      if (plain.replace(/^#*\s*auction\s*[-–—]\s*/i, '') === title) return;
      if (/^[^:]{3,40}:\s*(none|n\/a)?\.?$/i.test(plain)) return;
      keep.push(plain);
    });
    // "12 Oak St Derry Pat Example": once the contact block gives the name, take it off the end of the address.
    if (fields.clientName && fields.address && fields.address.toLowerCase().endsWith(' ' + fields.clientName.toLowerCase())) {
      fields.address = fields.address.slice(0, -fields.clientName.length).replace(/[\s,-]+$/, '');
      const i = warnings.findIndex(w => w.includes('run together')); if (i !== -1) warnings.splice(i, 1);
      flagged.delete('address');
    }
    if (!fields.clientName) delete fields.clientName;
    const order = ['photoDate', 'previewDue', 'closePlan', 'pickupDate'].filter(k => fields[k]);
    order.forEach((k, i) => { if (i && fields[k] < fields[order[i - 1]]) { warnings.push(`${DATES[k]} comes before ${DATES[order[i - 1]].toLowerCase()}.`); flagged.add(k).add(order[i - 1]); } });
    ['photoDate', 'previewDue', 'closePlan', 'pickupDate'].forEach(k => { if (!fields[k]) warnings.push(`No date found for ${DATES[k].toLowerCase()}.`); });
    const safe = removeSecrets(keep.join('\n'));
    if (safe.removed) warnings.push(CODES_LEFT_OUT);
    return { fields, notes: safe.text.replace(/\n{2,}/g, '\n').trim(), warnings, flagged: [...flagged] };
  }

  // What a linked scorecard should take from its Slack tab: { row, from, moved, warnings }.
  // row = columns to save. from = fields Slack supplies. moved = [field, before, after] for values that were
  // already filled in. A field Slack doesn't have, or that looks wrong there, keeps what the scorecard has.
  function followSlack(sale, parsed) {
    const f = { ...parsed.fields }, row = {}, moved = [];
    if (f.photoDate && !f.photoEnd) f.photoEnd = ''; // went from two photo days to one
    const from = SLACK_FIELDS.filter(k => f[k] !== undefined && !parsed.flagged.includes(k));
    from.forEach(k => {
      const was = DATES[k] ? dayOf(sale[k]) : String(sale[k] || '').trim();
      const plain = v => k === 'clientPhone' ? v.replace(/\D/g, '').slice(-10) : v.toLowerCase().replace(/\s+/g, ' ');
      if (plain(was) === plain(f[k])) return;
      row[k] = f[k];
      if (was) moved.push([k, was, f[k]]);
    });
    return { row, from, moved, warnings: parsed.warnings.filter(w => w !== CODES_LEFT_OUT) };
  }

  // ---------- the client questionnaire, which the team pastes into its own tab in the channel ----------
  const ACCESS = /access|lock\s*up|alarm|\bkeys?\b|enter the/i, WIFI = /wi-?\s*fi|internet|password/i, PEOPLE = /family member|key people|keep in the loop|other contact/i;
  // Returns { answers: [{ q, a, inSlack }], people: [{ name, email, phone }] }. An access answer with anything like a
  // code in it is left out whole, because the code is often on a line by itself.
  function parseQuestionnaire(text) {
    const lines = String(text || '').replace(/\r/g, '').replace(/[\u200b\ufeff]/g, '').replace(/\u00a0/g, ' ')
      .replace(/\[([^\]]*)\]\([^)]*\)/g, '$1').replace(/<(?:(?:mailto:|tel:|(?=https?:))([^|>]+)|([^\s@<>|]+@[^\s<>|]+))(?:\|([^>]+))?>/g, (x, a, m, b) => b || a || m).replace(/\*\*|__/g, '').replace(/\\([^\w\s])/g, '$1').split('\n').map(l => l.trim()).filter(Boolean);
    const list = [];
    let cur = null;
    lines.forEach(l => {
      if (/^#*\s*questionnaire( answers)?\s*$/i.test(l)) return;
      const bullet = /^([*•-]|\d+[.)])\s+/.test(l), plain = l.replace(/^#+\s*/, '').replace(/^([*•-])\s+/, '');
      const asks = !bullet && (/\?$/.test(plain) || (/:$/.test(plain) && plain.length < 90 && !/[.!]\s/.test(plain)) || (WIFI.test(plain) && plain.length < 40));
      if (asks) list.push(cur = { q: plain, a: [] });
      else if (cur) cur.a.push(plain);
    });
    let people = [];
    const answers = list.map(({ q, a }) => {
      const all = a.join('\n');
      if (!all) return { q, a: '' };
      if (WIFI.test(q)) return { q, a: '', inSlack: true };
      if (ACCESS.test(q) && !PEOPLE.test(q) && (SECRET.test(all) || /\d{3,}|[#*]\s*\d|\d\s*[#*]/.test(all))) return { q, a: '', inSlack: true };
      if (PEOPLE.test(q)) people = people.concat(readPeople(a));
      const kept = a.map(l => { const r = removeSecrets(l); return { t: r.text.trim(), cut: r.removed }; });
      const cut = kept.some(k => k.cut);
      return { q, a: kept.map(k => k.t).filter(t => t && !(/^[#*]?\d{3,8}[#*]?$/.test(t))).join('\n'), ...(cut ? { inSlack: true } : {}) };
    });
    return { answers, people };
  }
  function readPeople(lines) {
    const out = [];
    lines.forEach(l => {
      const email = (l.match(/[\w.+-]+@[\w-]+(?:\.[\w-]+)+/) || [''])[0].toLowerCase(), ph = (l.match(/(?:\+?1[\s.-]?)?\(?\b\d{3}\)?[\s.-]?\d{3}[\s.-]?\d{4}\b/) || [''])[0].replace(/\D/g, '').slice(-10);
      const phone = ph ? `(${ph.slice(0, 3)}) ${ph.slice(3, 6)}-${ph.slice(6)}` : '', last = out[out.length - 1];
      const name = l.split(/[,;:(]|\s[-–—]\s|\S+@|\+?1?[\s.-]?\(?\d{3}/)[0].replace(/^(yes|and|my|also)\b[\s,.]*/i, '').trim();
      if (!email && !phone) { if (/^[A-Z][\w’'-]+(\s+[A-Z][\w’'-]+){1,3}$/.test(name)) out.push({ name, email: '', phone: '' }); return; }
      // "Rachel" on one line and the number on the next is one person.
      if (!name && last && !(email && last.email) && !(phone && last.phone)) { last.email = last.email || email; last.phone = last.phone || phone; return; }
      out.push({ name: name.length < 60 ? name : '', email, phone });
    });
    return out.filter(p => p.email || p.phone || p.name);
  }

  // The project a signed contract or payment belongs to. The street decides. Without one on both sides, a single
  // match on email, phone or name does, so a returning client's new house never lands on their last job.
  function matchProject(list, fields) {
    const street = v => streetOf(v), want = street(fields.address);
    const same = want ? list.filter(s => street(s.address || s.name) === want) : [];
    if (same.length) return same.find(s => s.stage === 'estimate') || same.find(s => s.stage !== 'lost') || same[0];
    const by = list.filter(s => !(want && street(s.address || s.name)) && matchQuote([s], { ...fields, address: '' }));
    return by.length === 1 ? by[0] : null;
  }
  const lowOf = v => String(v || '').toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim();
  const streetOf = v => { const t = lowOf(v).split(' '); return /^\d+[a-z]?$/.test(t[0]) && t[1] ? t[0] + ' ' + t[1] : ''; };

  // The quote a new Slack channel most likely belongs to: same email, phone, street address or client name.
  function matchQuote(quotes, fields) {
    const low = lowOf, tail = v => String(v || '').replace(/\D/g, '').slice(-10);
    const street = streetOf;
    const eq = (a, b) => a && a === b;
    return quotes.find(q => eq(low(q.clientEmail), low(fields.clientEmail)) || (tail(q.clientPhone).length === 10 && eq(tail(q.clientPhone), tail(fields.clientPhone)))
      || eq(street(q.address || q.name), street(fields.address)) || eq(low(q.clientName), low(fields.clientName))) || null;
  }

  // ---------- notes, problems and client requests ----------
  const NOTE_KINDS = { '': 'Note', issue: 'Problem', client: 'Client request', catalog: 'Catalog follow-up' };
  const openItems = notes => liveNotes(notes).filter(n => n.kind && NOTE_KINDS[n.kind] && !n.resolvedAt);
  const liveContacts = list => (list || []).filter(c => c.removed !== 'yes');
  // Everyone on the project, the client first. The sale names one signer and one main contact, so there can't be two of either.
  // Nobody is assumed to be the signer: Dubsado only says who the client is.
  function people(sale, contacts) {
    const s = sale || {}, all = [{ id: 'client', name: s.clientName || '', email: s.clientEmail || '', phone: s.clientPhone || '' }, ...liveContacts(contacts)];
    const known = id => all.some(p => String(p.id) === String(id));
    return all.map(p => ({ ...p, signer: !!s.signer && String(p.id) === String(s.signer), main: String(p.id) === (s.mainContact && known(s.mainContact) ? String(s.mainContact) : 'client') }));
  }
  const signerOf = (sale, contacts) => people(sale, contacts).find(p => p.signer) || null;
  const ccList = list => [...new Set(liveContacts(list).filter(c => c.cc === 'yes' && c.email).map(c => c.email.toLowerCase()))];

  // ---------- what the project manager writes down ----------
  // yesNo questions take a yes or no plus details. The rest are just text. Each answer keeps its own name and time.
  // A list in the fourth place means one tap picks an answer, and a second tap clears it. A choice's third part is what to do about it.
  const ROOM = [['sparse', 'Sparse'], ['moderate', 'Moderate'], ['full', 'Full'], ['packed', 'Packed']]; // Jamie's scale
  const OTHERS = [1, 2, 3, 4, 5, 6, 7, 8].map(n => 'other' + n); // rooms people name themselves
  const ROOMS = [['living', 'Living room'], ['dining', 'Dining room'], ['kitchen', 'Kitchen'], ['primary', 'Primary bedroom'], ['bed1', 'Bedroom 1'], ['bed2', 'Bedroom 2'], ['bath', 'Bathrooms'], ['office', 'Office'], ['garage', 'Garage'], ['basement', 'Basement'], ['attic', 'Attic'], ['outdoor', 'Outdoor area'], ...OTHERS.map(k => [k, 'Other'])];
  const walkItem = ([k, t, help]) => [k, t, 'Why not, and who’s handling it?', [['done', 'Done'], ['no', 'Not done'], ['na', 'Doesn’t apply']], help || ''];
  const QUESTIONS = {
    profile: [
      ['propertyType', 'Property type', '', [['curated', 'Curated downsize', 'Most of it is worth selling. List the better pieces individually and group the smalls.'], ['highend', 'High-end property', 'Research the standout pieces and list them individually.'], ['cluttered', 'Cluttered, lots of sorting', 'Sweep for valuables, then box lot by room.'], ['average', 'Average estate, mixed values', 'Pull the standouts, group the rest sensibly and limit handling.'], ['other', 'Other']]],
      ['estateSize', 'Full or partial estate', '', [['full', 'Full estate'], ['partial', 'Partial estate']]],
      ['fullness', 'How full is the home?', '', [['light', 'Uncluttered or curated'], ['average', 'Average'], ['packed', 'Packed']]],
    ],
    planning: [
      ['property', 'About the property', 'What should the team know before they get there?'],
      ['materials', 'Materials to bring', 'Tables, bins, tags, packing supplies…'],
      ['lighting', 'Lighting and setup', 'Dark rooms, where to set up, power…'],
      ['planNotes', 'Additional notes', 'Anything that doesn’t fit above'],
    ],
    // The photo day plan. The form asks the first two; who's going is filled in once it's a project. 'crew' and 'siteDays' below belong to it too.
    prep: [
      ['dayType', 'What kind of photo day?', '', [['organize', 'Organize first'], ['shoot', 'Set up and shoot']]],
      ['siteHours', 'Planned hours on site each day', 'number'],
      ['siteManager', 'On-site manager', 'Who’s running the day'],
      ['siteTeam', 'Scheduled team', 'Everyone else who’s going'],
      ['marketing', 'Who’s doing the walkthrough video and B-roll?', 'Name'],
    ],
    house: [
      ['basement', 'Is there a basement?', 'What are the exit options? Bulkhead or walkout, how many, and where each one comes out', 1],
      ['levels', 'Are there multiple levels?', 'Notes about stairs or tricky access', 1],
      ['driveway', 'Are there any driveway access problems?', 'Anything for the pickup notes? Do we need team members watching the driveway?', 1],
      ['photoNotes', 'Additional notes', 'Anything that happened today that people need to know, or more about getting in and out'],
    ],
    scope: [
      ['scope', 'Any client removals, or other changes to the original project scope', 'What changed, when, and who agreed to it'],
    ],
    cleanout: [
      ['cleanoutScope', 'What’s included in the cleanout?', 'Which areas, and what stays'],
      ['cleanoutNeeds', 'What do we need for it?', 'Crew, dumpster, donation pickup…'],
    ],
    // A link, because video is too big to keep here.
    cleanoutafter: [['cleanoutAfter', 'After photos or video', 'Paste a link that starts with https://']],
    // The site visit form. It also asks the profile questions, 'lighting' and 'driveway' from above, so those carry over and nobody answers twice.
    // What the estimate needs. Asked on the form or on the quote, whichever comes first, and shown in both.
    quote: [
      ['lots', 'About how many lots?', 'number'],
      ['bigPieces', 'How many pieces might bring $200 or more?', '', [['1', 'Hardly any'], ['3', '2 to 4'], ['7', '5 to 9'], ['15', '10 or more']]],
      ['vehicle', 'Is there a car, truck or boat to sell?', 'What it is, and about what it could bring, like $4,000', 1],
      ['needsSort', 'Does it need sorting before photos?', 'Which rooms', 1],
      ['wantsCleanout', 'Do they want a cleanout?', 'Anything they said about it', 1],
      ['cleanPeople', 'How many of our people on the cleanout?', 'number'],
      ['cleanEach', 'Hours each person will work', 'number'],
      ['dumpLoads', 'Loads to the dump. Enter 0 if there are none', 'number'],
      ['junkCost', 'Junk removal company, if we hire one', 'money'],
      ['cleanOther', 'Other cleanout costs, like movers', 'money'],
      // The two questions these replaced. Only shown where they were already answered.
      ['haul', 'Hauling and dump cost', 'money'],
      ['cleanHours', 'Crew hours for the cleanout, everyone added together', 'number'],
      ['estimate', 'Estimate behind the quote', ''], // filled in by the tool when someone puts an estimate on the quote
      ['costs', 'Costs changed on the quote', ''], // also filled in by the tool, like "admin 10; travel 350"
    ],
    value: [
      ['valueLevel', 'Overall value', '', [['low', 'Mostly lower-end'], ['mixed', 'Mixed'], ['high', 'Mostly high-end']]],
      ['highEnd', 'Key items', 'One item, and where it is'], // one per line
    ],
    rooms: [
      ...ROOMS.map(([k, t]) => ['room-' + k, t, t === 'Other' ? 'Name the room or area' : '', ROOM]),
    ],
    visit: [
      ['visitDate', 'Date of visit', 'date'],
      ['condition', 'Condition of home', 'Damage, stairs, anything to be careful of'],
      ['crew', 'Team members for photo day', '', ['1', '2', '3', '4', '5', '6', '7', '8+'].map(n => [n, n])],
      ['siteDays', 'Days on site', '', ['Half', '1', '2', '3', '4', '5+'].map(n => [n, n])],
      ['talkPhotos', 'Photos', 'date'],
      ['talkPickup', 'Pickup', 'date'],
      ['visitNotes', 'Additional comments', 'Anything else from the visit'],
    ],
    // The photo day checklist is Jamie's timed steps and Katie's checkout list (12/29/2026) in one, in the order the day runs:
    // steps during the day, one sign-off per room, then what's left before leaving. walkState counts all of it.
    // Give a changed item a new key, so an old answer never ends up under a different question.
    walkphoto: [
      ['pd-plan', '9:00 AM: Pre-walkthrough', 'Confirm the plan still works, and assign rooms and areas to each team member.'],
      ['pd-sort', '9:45 AM: Sort check-in', 'Reassess. Was anything uncovered that means a shift in strategy?'],
      ['pd-progress', '12:00 PM: Progress check', 'Where are we at? Do we need another day, or a small re-check day tomorrow?'],
    ].map(walkItem),
    // One tick under each list in the final walkthrough (Katie, 12/31/2026): the project manager confirms they looked, section by section.
    photocheck: [['pd-ok-rooms', 'Room-by-room walkthrough'], ['pd-ok-order', 'Organization and presentation'], ['pd-ok-lots', 'Lot integrity']].map(([k, t]) => [k, t, '', [['done', 'Yes, I reviewed these items']]]),
    photoleave: [
      walkItem(['pd-broll', 'B-roll and photos']),
      ['pd-punch', 'Punch list, if day 2 is needed', '', [['done', 'Day 2 is needed'], ['na', 'No day 2']], 'Write it under Exceptions and Follow-up below, with any unphotographed items, unresolved questions or return visits, and who has each one.'],
      walkItem(['pd-client', 'Check in with the client on next steps']),
      ...[
        ['pd-supplies', 'Tape measures, sticker rolls, photography equipment and other company supplies have been collected'],
        ['pd-belongings', 'Employee coffee cups, water bottles, food containers and personal belongings have been removed'],
        ['pd-stations', 'Photography stations and work surfaces have been cleared'],
        ['pd-lights', 'Lights, thermostats and other property settings have been returned to their agreed-upon state'],
        ['pd-secure', 'Windows, exterior doors, garages and outbuildings have been secured as instructed'],
        ['pd-keys', 'Keys and lockboxes have been handled according to the property instructions'],
        ['pd-text', 'As applicable, if the client is not present, send them a text letting them know the team is done for the day'],
      ].map(walkItem),
    ],
    // 'pd-' says whether the room is finished. 'pw-' is who photographed it, one or more names with commas between, and its answer is 'on' for a room added on the day.
    photorooms: ROOMS.flatMap(([k, t]) => [['pd-room-' + k, t, 'What’s left, and who’s handling it?', [['done', 'Finished'], ['no', 'Not finished'], ['na', 'Doesn’t apply']]], ['pw-room-' + k, t + ' photographer', 'Photographer', [['on', 'On the list']]]]),
    client: [ // what the emails before payout need. client-emails.js uses these
      ['photoCall', 'Did you call the client about photo day?', '', [['spoke', 'Yes, we talked'], ['message', 'I left a message']]],
      ['pickupFrom', 'Pickup starts', 'time'], ['pickupTo', 'Pickup ends', 'time'],
      ['closedMail', 'Auction results email', '', [['hold', 'Hold it']]], ['pickupMail', 'Pickup day reminder email', '', [['hold', 'Hold it']]],
    ],
    leads: [['pickupManager', 'Pickup manager', 'Who’s running pickup day']], // the project manager is a detail on the project itself
    photoend: [
      ['pd-notes', 'Exceptions and Follow-up', ''],
      ['pd-sign', 'Signed off', '', [['done', 'Signed off']]],
    ],
    walkpickup: [ // Katie's list, 12/29/2026, in Katie's words
      ['wu2-area', 'Pickup area is clean'],
      ['wu2-transfer', 'Transfer/shipping items are accounted for'],
      ['wu2-remaining', 'Remaining items are documented', 'This is a good opportunity to look up inventory that is left behind but seems like it should have sold or been picked up. We can correct mispicks this way without involving an extra trip to the property or waiting for the customer to report a problem.'],
      ['wu2-invoices', 'Notes are completed on unresolved invoices'],
      ['wu2-supplies', 'Team has removed supplies'],
      ['wu2-client', 'Client-specific instructions were completed'],
      ['wu2-incidents', 'Any incidents/issues are reported to leadership'],
      ['wu2-stickers', 'Remove stickers from cabinets/closets and remove room location notes from walls and doors'],
      ['wu2-trash', 'Pick up and dispose of team trash', 'This can be brought to the office dumpster if needed.'],
      ['wu2-tidy', 'Ensure all rooms are tidy', 'Pick up paper, bags and other debris and either gather in a trash bag or collect in one area of each room.'],
      ['wu2-vacuum', 'Vacuum floors if needed'],
      ['wu2-photos', 'Take a photo of every room', 'Include the garage, basement, attic, sheds and yard. This shows what was still there when we left, in case the client asks about an item or wants a cleanout quote.'], // Katie, 12/30/2026
      ['wu2-lights', 'Turn off lights and lock doors if required by client'],
    ].map(walkItem),
    walkcleanout: [ // EXAMPLE until Jamie's list goes in. Give the real items new keys.
      ['wx-scope', 'Everything we agreed to clear is gone'],
      ['wx-stays', 'Everything that stays is still there'],
      ['wx-spaces', 'Attic, basement, garage, sheds and yard are checked'],
      ['wx-hidden', 'Cabinets, closets, drawers and appliances are empty'],
      ['wx-found', 'Papers, photos, cash and anything personal we found went to the client'],
      ['wx-swept', 'Floors are swept and the team’s trash is gone'],
      ['wx-damage', 'Any damage is photographed and reported'],
      ['wx-after', 'After photos or a video are taken, and the link is on the project'],
      ['wx-lock', 'Lights are off, doors are locked and keys are handled as agreed'],
    ].map(walkItem),
  };
  const WALKS = {
    walkphoto: { title: 'Photo day checklist', day: 'photo day', example: false },
    walkpickup: { title: 'Final walkthrough before leaving pickup', lead: 'Before leaving site, confirm:', day: 'pickup day', example: false },
    walkcleanout: { title: 'Cleanout checklist', lead: 'Before leaving site, confirm:', day: 'cleanout day', example: true }, // example lists never show in the real tool
  };
  // Whose checklist it is: the project manager's on photo day, the pickup manager's on pickup day. Nobody is named for a cleanout.
  const leadOf = (sale, answers, kind) => String((kind === 'walkpickup' ? answerOf(answers, 'pickupManager').note : kind === 'walkcleanout' ? '' : sale.manager) || '').trim();
  // What "finished" means for a room, in Katie's words. Shown above the rooms, with one tick per section.
  const ROOM_DONE = [
    ['Room-by-room walkthrough', ['Every room and assigned area has been physically checked, ideally with the photographer responsible for that space.', 'All items identified for auction have been photographed.', 'Inventory stickers have been applied to all applicable lots.', 'Closets, cabinets, garages, basements, sheds and outdoor areas have been checked, as applicable.', 'The dishwasher has been opened and checked for dishes and silverware.', 'The drawer under the stove has been opened and checked.', 'Any items intentionally excluded from the auction or requiring follow-up have been noted.'], 'pd-ok-rooms'],
    ['Organization and presentation', ['Rooms have been returned to an orderly condition.', 'Walkways, doorways and stairs are clear and accessible.', 'Items on the floor have been minimized wherever possible.', 'Items moved during photography have been returned to an appropriate location.', 'Grill covers, furniture covers, lids and other protective coverings have been replaced.', 'No trash, discarded packaging or unnecessary debris has been left behind.'], 'pd-ok-order'],
    ['Lot integrity', ['Grouped lots, box lots and picker/take-all lots have been double-checked.', 'Empty containers have been removed from lots or specifically noted for the catalog description.', 'Pieces, accessories and components belonging to a lot are together.', 'Lot stickers are visible, secure and correctly associated with their items.'], 'pd-ok-lots'],
  ];
  // The rooms to sign off: the ones on the site visit form plus any added on the day. With no site visit, every usual room.
  function photoRooms(answers) {
    const says = k => { const a = answerOf(answers, k); return a.answer || String(a.note || '').trim(); }, visited = ROOMS.some(([k]) => says('room-' + k));
    return ROOMS.filter(([k, t]) => says('room-' + k) || says('pd-room-' + k) || says('pw-room-' + k) || (!visited && t !== 'Other')).map(([k, t]) => {
      const v = answerOf(answers, 'room-' + k), own = t === 'Other', full = (ROOM.find(x => x[0] === v.answer) || [])[1] || '';
      return { key: 'room-' + k, name: own ? String(v.note || '').trim() || 'Other' : t, about: [full, own ? '' : String(v.note || '').trim()].filter(Boolean).join('. ') };
    });
  }
  // The photo day checklist is mandatory: something not done needs a reason, a room needs its photographer, and a person signs off at the end.
  function photoState(answers) {
    const at = k => answerOf(answers, k), noted = a => String(a.note || '').trim(), row = (key, name, open) => ({ key, name, open, a: at(key) });
    const why = k => { const a = at(k); return !a.answer ? 'not checked' : a.answer === 'no' && !noted(a) ? 'needs a reason' : ''; };
    // A checklist signed off before these ticks existed stays signed off.
    const old = k => at('pd-sign').answer === 'done' && !at(k).addedAt;
    const all = [...QUESTIONS.walkphoto.map(q => row(q[0], q[1], why(q[0]))),
      ...QUESTIONS.photocheck.map(q => row(q[0], q[1], at(q[0]).answer || old(q[0]) ? '' : 'not reviewed')),
      ...photoRooms(answers).map(r => row('pd-' + r.key, r.name, why('pd-' + r.key) || (at('pd-' + r.key).answer !== 'na' && !noted(at('pw-' + r.key)) ? 'needs a photographer' : ''))),
      ...QUESTIONS.photoleave.map(q => row(q[0], q[1], why(q[0]))),
      // The punch list is written in the follow-up box, so day 2 can't be marked needed with nothing in it.
      ...(at('pd-punch').answer === 'done' && !noted(at('pd-notes')) ? [row('pd-notes', 'Exceptions and Follow-up', 'needs the punch list')] : [])];
    const open = all.filter(x => x.open), sign = at('pd-sign'), signed = sign.answer === 'done', missed = all.filter(x => x.a.answer === 'no');
    return { total: all.length, left: open.length, open, missed, done: !open.length && signed, ready: !open.length && !signed, started: all.some(x => x.a.answer), notDone: missed.length, by: signed ? sign.addedBy || '' : '', at: signed ? sign.addedAt || '' : '' };
  }
  // How far along a walkthrough is. It's finished once every item has an answer, and the last person to answer finished it.
  function walkState(answers, group) {
    if (group === 'walkphoto') return photoState(answers);
    const got = QUESTIONS[group].map(q => answerOf(answers, q[0])), left = got.filter(a => !a.answer).length;
    const last = got.filter(a => a.answer && a.addedAt).sort((a, b) => String(b.addedAt).localeCompare(String(a.addedAt)))[0] || {};
    return { total: got.length, left, done: !left, started: left < got.length, notDone: got.filter(a => a.answer === 'no').length, missed: QUESTIONS[group].map((q, i) => ({ name: q[1], a: got[i] })).filter(x => x.a.answer === 'no'), by: last.addedBy || '', at: last.addedAt || '' };
  }
  const namesIn = text => [...new Set(String(text || '').split(',').map(x => x.trim()).filter(Boolean))];
  const itemList = text => String(text || '').split('\n').map(x => x.trim()).filter(Boolean);
  const ASKED = Object.fromEntries(Object.values(QUESTIONS).flat().map(q => [q[0], q]));
  const answerOf = (answers, key) => (answers || []).find(a => a.key === key) || {};
  const choicesOf = q => Array.isArray(q[3]) ? q[3].map(x => x[0]) : q[3] ? ['yes', 'no'] : [];
  const picked = answers => QUESTIONS.profile.map(q => { const a = answerOf(answers, q[0]); return a.answer === 'other' && a.note ? a.note : (q[3].find(x => x[0] === a.answer) || [])[1]; }).filter(Boolean);
  const anyAnswer = (answers, group) => QUESTIONS[group].some(q => { const a = answerOf(answers, q[0]); return a.answer || String(a.note || '').trim(); });
  // Notes about stairs or the driveway that buyers need before pickup day, so they belong in the pickup notes too.
  const HARD_ACCESS = /\b(stair\w*|steps|bulkhead|driveway|steep|narrow|no parking|park on)\b/i;
  const accessNote = (key, note) => { const t = String(note || '').trim(); return !!t && (['levels', 'driveway'].includes(key) || (['condition', 'basement', 'photoNotes', 'property'].includes(key) && HARD_ACCESS.test(t))); };
  // Codes belong in Slack, where fewer people can see them.
  const hasCode = text => String(text || '').split('\n').some(l => SECRET.test(l) && /\d{3,}|[#*]\s*\d/.test(l));

  // Why a project isn't moving, in a few words, or '' when it's on track. This is what turns the progress bar red.
  const FEES_DAYS = 3, PHOTO_DAYS = 7;
  function stalled(sale, today) {
    if (sale.stage === 'paid' || sale.stage === 'lost') return '';
    const t = today || isoDay(new Date()), ago = d => Math.round((new Date(t + 'T12:00:00') - new Date(d + 'T12:00:00')) / DAY), plural = n => `${n} day${n === 1 ? '' : 's'}`;
    const c = contractState(sale, t), made = new Date(sale.createdAt), signed = isDay(dayOf(sale.contractDate)) ? dayOf(sale.contractDate) : isNaN(made) ? t : isoDay(made);
    if (sale.stage === 'estimate') return c && c.late ? `The contract hasn’t been signed after ${plural(c.days)}` : '';
    if (auctionOver(sale, t)) return /^P/.test(String(sale.auctionId)) ? 'The auction is over, but this isn’t linked to BidPath yet' : 'The close date has passed, but BidPath hasn’t confirmed the auction is closed';
    const ph = phaseOf(sale), due = payoutDue(sale), clean = dayOf(sale.cleanoutDate);
    if ((ph === 'cleanout' || ph === 'payout') && due && due.day < t) return `The payout is ${plural(ago(due.day))} late`;
    if (ph === 'cleanout' && isDay(clean) && clean < t) return 'The cleanout day has passed, but it isn’t marked finished';
    if (c && c.state === 'review' && ago(signed) >= FEES_DAYS) return 'Nobody has entered the agreed fees yet';
    if (ph === 'prep' && sale.type !== 'consignment' && !isDay(dayOf(sale.photoDate)) && ago(signed) >= PHOTO_DAYS) return 'There’s no photo day yet';
    return '';
  }

  // ---------- fee check ----------
  const isCleanoutFee = f => /clean\s*-?\s*out/i.test((f && f.label) || '');
  const MONEY_WORDS = /\$\s?\d|\bfees?\b|\bcharg(e|ed|ing)\b|\bclean\s*-?\s*outs?\b|\bminimums?\b|\breserves?\b|\bremov(ed|ing|al)\b|\bwaiv(e|ed|ing)\b|\bquot(e|ed|ing)\b|\bdeposit\b|\brefund(ed)?\b/i;
  const liveNotes = notes => (notes || []).filter(n => n.removed !== 'yes');
  // Notes accounts payable should read: flagged by whoever wrote them, or mentioning money or fees.
  const payoutNotes = notes => liveNotes(notes).filter(n => n.forPayout === 'yes' || (n.key === 'scope' && String(n.text || '').trim()) || MONEY_WORDS.test(n.text || ''));

  const feeLines = result => result.payees.filter(p => p.rate !== 'house').flatMap(p => p.fees.map(f => ({ ...f, payee: p })));
  // Changes whenever a fee is added, removed, charged, waived or repriced, so an old check can't cover a new fee.
  function feeStamp(result) {
    let s = feeLines(result).map(f => [f.payee.key, (f.ids ? [...f.ids].sort() : [f.detail]).join('+'), f.status, f.waivedAmount || f.amount].join(':')).sort().join('|');
    const dep = result.payees.flatMap(p => p.deposits || []).filter(d => d.status === 'applied').map(d => `${d.id}:${d.amount}`).sort().join('|');
    if (dep) s += '|deposits|' + dep;
    let h = 5381;
    for (let i = 0; i < s.length; i++) h = ((h * 33) ^ s.charCodeAt(i)) >>> 0;
    return `${feeLines(result).length}-${h.toString(36)}`;
  }
  // 'none' = nobody has checked, 'changed' = fees moved since the last check, 'ok' = checked and still current.
  function feeCheck(sale, result) {
    if (!sale.feesCheckedAt) return 'none';
    return sale.feesCheckedStamp === feeStamp(result) ? 'ok' : 'changed';
  }
  // On a consignment each consignor's fees are checked on their own, so a change to one doesn't undo the others.
  const payeeStamp = p => feeStamp({ payees: [p] }), payeeFeeCheck = p => feeCheck(p.row || {}, { payees: [p] });
  // Things that suggest a fee is missing. A person decides; nothing is added on its own.
  function feeGaps(sale, result, money) {
    const out = [], rows = feeLines(result);
    if (!sale.feesConfirmedAt && sale.type !== 'consignment') out.push('Nobody has entered the agreed fees from the contract yet, so there is nothing to check the payout against.');
    if (sale.cleanout === 'yes' && !rows.some(f => f.row && isCleanoutFee(f.row))) out.push('This job has a cleanout, but no cleanout fee is logged.');
    if (cleanoutLeft(sale)) out.push('The cleanout isn’t marked finished yet, so the payout has to wait and its final cost may still change.');
    result.payees.flatMap(p => p.deposits || []).filter(d => d.status === 'waiting').forEach(d => out.push(`A ${money(d.amount)} deposit was asked for but never marked received.`));
    const min = Number(sale.minFee) || 0;
    // The contract compares gross auction proceeds to the minimum service fee, and the client owes the difference.
    if (min && sale.type !== 'consignment' && result.closed && result.soldTotal < min && !rows.some(f => /minimum service/i.test(f.label))) {
      out.push(`The contract has a ${money(min)} minimum service fee and the auction brought in ${money(result.soldTotal)}. The client owes the ${money(min - result.soldTotal)} difference, and it isn’t logged.`);
    }
    return out;
  }

  return { payeeStamp, payeeFeeCheck, STEPS, DATES, DAY, isDay, dayOf, isoDay, closeDay, stepOf, PHASES, phaseOf, PAY_DAYS, payoutDue, auctionOver, SIGN_DAYS, contractState, parseQuestionnaire, matchProject, SLACK_FIELDS, parseSlack, followSlack, matchQuote, NOTE_KINDS, openItems, cleanoutLeft, QUESTIONS, WALKS, ROOM_DONE, photoRooms, leadOf, walkState, namesIn, itemList, ASKED, choicesOf, picked, answerOf, anyAnswer, accessNote, hasCode, stalled, pickupDay, liveContacts, people, signerOf, ccList, removeSecrets, isCleanoutFee, payoutNotes, liveNotes, feeLines, feeStamp, feeCheck, feeGaps };
});
