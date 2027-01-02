// The steps that take a payout from ready to finished, and the two emails the client gets along the way.
// Works in the browser (window.PayoutSteps) and in Node (require). The same file is in dashboard/payouts and bna-proxy.
//
//   confirm   Ask the client to check the name and address on their check
//   wait      Give them WAIT_DAYS to answer
//   bank      ACH only: the client enters their bank details on Stripe's own page. They're never kept here
//   pay       Send the payment and record what went out
//   post      ACH only: check that Stripe shows it went through
//   print     Put a copy of the payout summary in the envelope (not for ACH)
//   tell      Email the client that it went out. That finishes the payout
//   done
//
// To change the wording of an email, edit confirmEmail or sentEmail below, in both copies.
(function (root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory(require('./payout-math'));
  else root.PayoutSteps = factory(root.PayoutMath);
})(typeof self !== 'undefined' ? self : this, function (M) {
  'use strict';
  const WAIT_DAYS = 3, DAY = 86400000;
  const CONTACT = 'thenest@birdsnestauctions.com', PHONE = '603-556-8295', WEBSITE = 'birdsnestauctions.com';
  const REVIEW = 'https://g.page/r/CXzYn54bO9dqEAE/review'; // where the short link and QR code on the thank-you card go
  const CONSIGN = 'https://www.birdsnestauctions.com/consignment-inquiry/';
  const LOGO = 'https://birdsnestauctions.github.io/dashboard/payouts/email-logo.png';
  // name: on the page. said: in the email. number: what its number is called, or '' when it has none.
  const METHODS = {
    check: { name: 'Check', said: 'check', number: 'Check number', needed: true },
    bank: { name: 'Bank check', said: 'bank check', number: 'Bank check number' },
    order: { name: 'Money order', said: 'money order', number: 'Money order number' },
    ach: { name: 'ACH', said: 'payment', number: '' },
    other: { name: 'Something else', said: 'payment', number: 'Number, if it has one' },
  };
  const LINK_DAYS = 3; // how long Stripe's link works. It also stops after it's opened twice
  const REPLIES = { confirmed: 'They said it’s right', changed: 'They asked for a change' };

  // ---------- days, in New Hampshire ----------
  const eastern = d => { const x = new Date(d); return isNaN(x) ? '' : new Intl.DateTimeFormat('en-CA', { timeZone: 'America/New_York', year: 'numeric', month: '2-digit', day: '2-digit' }).format(x); };
  const noon = day => Date.parse(day + 'T12:00:00Z');
  const daysFrom = (a, b) => Math.round((noon(b) - noon(a)) / DAY);
  const plus = (day, n) => new Date(noon(day) + n * DAY).toISOString().slice(0, 10);
  const spoken = (day, weekday) => new Date(noon(day)).toLocaleDateString('en-US', { timeZone: 'UTC', month: 'long', day: 'numeric', ...(weekday ? { weekday: 'long' } : {}) });
  const isDay = d => /^\d{4}-\d{2}-\d{2}$/.test(String(d || '')) && !isNaN(noon(d));
  const plural = (n, w) => `${n} ${w}${n === 1 ? '' : 's'}`;

  // ---------- where a payout is ----------
  // A check recorded before there were methods has a number and a date, and counts as a check.
  const methodOf = row => METHODS[row.payMethod] ? row.payMethod : row.checkNo && row.mailedOn ? 'check' : '';
  const recorded = row => !!(methodOf(row) && isDay(String(row.mailedOn || '').slice(0, 10)));
  // Paid by ACH: what was sent once it's recorded, and what the client chose until then. They're asked at the contract or drop-off.
  const byAch = row => !!row && (recorded(row) ? methodOf(row) === 'ach' : row.payBy === 'ach');
  // The client was shown a total, and it isn't the total any more. confirmPayout is what they were shown, or agreed to on the phone.
  const totalMoved = (row, payout) => !!row && !row.paidAt && !recorded(row) && !!(row.confirmAt || row.clientReply) && String(row.confirmPayout == null ? '' : row.confirmPayout) !== '' && Math.abs(Number(row.confirmPayout) - Number(payout)) > 0.004;
  function stepOf(row, now) {
    row = row || {};
    const today = eastern(now || new Date());
    if (row.paidAt) return { step: 'done', text: 'Paid' };
    if (recorded(row)) {
      if (byAch(row) && !row.achPostedAt) return { step: 'post', act: true, text: 'Check that the ACH went through' };
      if (!byAch(row) && !M.truthy(row.printed)) return { step: 'print', act: true, text: 'Print a copy for the envelope' };
      return { step: 'tell', act: true, text: 'Tell the client it was sent' };
    }
    if (totalMoved(row, row.payout)) return { step: 'confirm', act: true, moved: true, text: 'The payout changed, ask the client again' };
    if (row.clientReply === 'changed') return { step: 'confirm', act: true, text: 'Client asked for a change' };
    const ach = byAch(row), replied = row.clientReply === 'confirmed';
    if (ach && !row.achReadyAt && (replied || (row.confirmAt && daysFrom(today, plus(eastern(row.confirmAt), WAIT_DAYS)) <= 0))) {
      if (!row.achLinkAt) return { step: 'bank', act: true, text: row.achCalledAt ? 'Send their link for bank details' : 'Call them, then send their link for bank details' };
      const day = plus(eastern(row.achLinkAt), LINK_DAYS), left = daysFrom(today, day);
      return left > 0 ? { step: 'bank', day, left, text: `Waiting on their bank details until ${spoken(day)}` } : { step: 'bank', act: true, remind: true, day, text: 'Their bank details link ran out, send a new one' };
    }
    if (replied) return { step: 'pay', act: true, text: ach ? 'Send the ACH payment' : 'Client confirmed, send the payment' };
    if (!row.confirmAt) return { step: 'confirm', text: 'Ask the client to confirm' };
    const day = plus(eastern(row.confirmAt), WAIT_DAYS), left = daysFrom(today, day);
    if (left <= 0) return { step: 'pay', act: true, remind: true, day, late: -left, text: `No answer in ${plural(WAIT_DAYS - left, 'day')}, send the payment` };
    return { step: 'wait', day, left, text: `Waiting on the client until ${spoken(day)}` };
  }
  // "Money order 555, mailed December 30"
  function describe(row) {
    if (!recorded(row)) return '';
    const k = methodOf(row);
    return `${METHODS[k].name}${row.checkNo ? ` #${row.checkNo}` : ''}, ${k === 'ach' ? 'sent' : 'mailed'} ${spoken(String(row.mailedOn).slice(0, 10))}`;
  }
  // ---------- the commission account, and what was really paid ----------
  const list = t => { try { const x = JSON.parse(t || '[]'); return Array.isArray(x) ? x : []; } catch (e) { return []; } };
  const cents = n => Math.round((Number(n) || 0) * 100) / 100, LONG_NUMBER = /\d(?:[ -]?\d){7,}/;
  const has = v => String(v == null ? '' : v).trim() !== '';
  const paidAmount = row => has(row.payAmount) ? cents(row.payAmount) : cents(row.payout);
  const history = row => list(row.checkHistory);
  // ACH goes out of the operating account through Stripe, so it's never moved to commission.
  // in = operating to commission, out = commission back to operating. needed is what the payouts come to: what was really paid, or the tool's total.
  function commission(sale, payees) {
    const moves = list(sale.moves), net = cents(moves.reduce((t, m) => t + (m.dir === 'out' ? -1 : 1) * cents(m.amount), 0));
    const byStripe = cents(payees.filter(p => p.ach).reduce((t, p) => t + Math.max(0, p.sent ? cents(p.paid) : cents(p.payout)), 0));
    const needed = cents(payees.filter(p => !p.ach).reduce((t, p) => t + Math.max(0, p.sent ? cents(p.paid) : cents(p.payout)), 0));
    // What all the payouts came to when the first transfer was made. Later refunds and fees show up as a difference.
    const first = moves.find(m => m.dir !== 'out'), prelim = first && has(first.expected) ? { amount: cents(first.expected), on: first.on, off: cents(needed + byStripe - first.expected) } : null;
    return { moves, net, needed, byStripe, prelim, left: cents(needed - net) };
  }
  function moveProblem(m, now) {
    if (!['in', 'out'].includes(m.dir)) return 'Choose which way the money moved.';
    if (!(Number(m.amount) > 0)) return 'Enter the amount.';
    if (!isDay(m.on)) return 'Enter the date it was moved.';
    if (m.on > eastern(now || new Date())) return 'That date hasn’t happened yet.';
    return LONG_NUMBER.test(String(m.note || '')) ? 'Please leave bank account numbers out.' : '';
  }

  // What's wrong with a payment someone is recording, in plain words, or ''. Bank details never get saved here.
  function paymentProblem(row, now) {
    const m = METHODS[row.payMethod], day = String(row.mailedOn || '');
    if (!m) return 'Choose how the payment was sent.';
    if (m.needed && !String(row.checkNo || '').trim()) return 'Enter the check number.';
    if (!isDay(day)) return 'Enter the date it went out.';
    if (day > eastern(now || new Date())) return 'That date hasn’t happened yet. Record the payment on the day it goes out.';
    if (row.payMethod === 'other' && !String(row.payNote || '').trim()) return 'Say in the notes how it was sent.';
    if (row.payMethod === 'ach' && (String(row.checkNo || '').trim() || /\d(?:[ -]?\d){7,}/.test(String(row.payNote || '')))) return 'Please leave bank account and routing numbers out. They stay in the payment service.';
    return '';
  }

  // ---------- the payout summary, for the page and the PDF ----------
  function statement(input, key) {
    const { sale, lots: rows, adjustments = [] } = input, was = {};
    adjustments.filter(a => a.status !== 'void').forEach(a => { was[String(a.lotNo)] = a; });
    const result = M.compute(input), base = M.compute({ ...input, lots: rows.map(l => was[String(l.lotNo)] ? { ...l, price: was[String(l.lotNo)].origPrice, status: 'SOLD' } : l), adjustments: [] });
    return summary(sale, result.payees.find(p => p.key === key), base.payees.find(p => p.key === key));
  }
  // When a consignor's fees come to more than their items sold for, they owe the rest within 14 days of the close, per the contract.
  const OWED_DAYS = 14;
  const closeOf = sale => { const c = String(sale.closeDate || ''); return isDay(c) ? c : c && !isNaN(new Date(c)) ? eastern(new Date(c)) : ''; };
  const owedBy = sale => { const d = closeOf(sale); return d ? plus(d, OWED_DAYS) : ''; };
  // p is the payout as it stands. b is the same one before any refunds.
  function summary(sale, p, b) {
    const estate = sale.type !== 'consignment', staff = p.rate === 'staff', pct = staff ? Math.round(M.staffRate(sale) * 100) : 0, less = M.r2(b.share - p.share), calc = [];
    const lots = b.lots.filter(l => l.counted).sort((x, y) => (parseInt(x.lot.lotNo, 10) || 0) - (parseInt(y.lot.lotNo, 10) || 0)), of = c => lots.filter(l => l.cls === c).length;
    const add = (text, amount, more) => calc.push({ text, amount: M.money(amount), ...more }), minus = (text, amount, detail) => calc.push({ text: 'Less ' + text, amount: '−' + M.money(amount), detail, kind: 'less' });
    add(`General lots, ${of('general')} sold`, b.general);
    if (staff) add(`Your share at ${pct}%`, b.generalShare);
    else if (estate) {
      add(`Your share at 50%${b.tierHigh > 0 ? ` on ${M.money(b.tierLow)}` : ''} (sales up to $10,000)`, b.tierLow * 0.5);
      if (b.tierHigh > 0) add(`Your share at 65% on ${M.money(b.tierHigh)} (sales above $10,000)`, b.tierHigh * 0.65);
    } else add('Your share at 50%', b.generalShare);
    if (of('gs')) add(`Gold & sterling lots, ${of('gs')} sold, ${M.money(b.gs)} · paid at ${staff ? pct : 65}%`, b.gsShare);
    if (of('vehicle')) add(`Vehicles & equipment, ${of('vehicle')} sold, ${M.money(b.vehicle)} · paid at ${staff ? pct : 90}%`, b.vehicleShare);
    if (of('custom')) add(`Special-rate lots, ${of('custom')} sold, ${M.money(b.custom)}`, b.customShare);
    add('Subtotal before fees', b.share, { kind: 'sub' });
    p.fees.filter(f => f.amount > 0).forEach(f => minus(f.label, f.amount, f.detail));
    if (less > 0) minus('adjustments', less);
    if (p.depositTotal > 0) add('Plus the deposit you paid', p.depositTotal);
    const owes = p.payout < 0, due = owes && !estate ? owedBy(sale) : '';
    add(owes ? 'Balance you owe' : 'Balance due to you', Math.abs(p.payout), { kind: 'total' });
    return { calc, lots, owes, due, payout: p.payout, soldFor: M.r2(lots.reduce((t, l) => t + l.price, 0)), // every lot in the list, vehicles and special rates too
      note: (due ? `The fees came to more than the items sold for. Per your agreement, the balance is due by ${spoken(due)}. ` : '') + (staff ? `Staff consignments are paid at ${pct}%.` : estate ? 'Sales above $10,000 pay 65% to you. Gold and sterling (65%) and vehicles (90%) are paid at their own rates and count toward the $10,000.' : 'Gold and sterling pay 65% from the first dollar.') };
  }

  // ---------- the emails ----------
  const html = s => String(s == null ? '' : s).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  // A consignor may only have initials or an email address on file, and neither is a name to greet someone by.
  const hello = name => { const w = String(name || '').trim().split(/\s+/); return w.length > 1 && !/@/.test(name) && !/^(the|estate|trust)$/i.test(w[0]) ? `Hi ${w[0]},` : 'Hello,'; };
  // Each piece is a heading, a paragraph, a box, or a button. They're drawn once for the email and once as plain text.
  // A part with edit set is one a person can reword before it goes, so the page can find it.
  function draw(parts) {
    const e = (p, s) => p.edit ? `<span data-edit="${p.edit}">${s}</span>` : s;
    const font = "font-family:'Open Sans','Source Sans 3',Arial,sans-serif", body = parts.map(p => {
      if (p.html) return p.html; // drawn by whoever made it, with say as the plain text
      if (p.title) return `<h1 style="margin:0 0 14px;font-family:Georgia,'Times New Roman',serif;font-size:27px;line-height:1.2;color:#16403d">${e(p, html(p.title))}</h1>`;
      if (p.head) return `<h2 style="margin:26px 0 6px;${font};font-size:15px;letter-spacing:1px;text-transform:uppercase;color:#16403d">${e(p, html(p.head))}</h2>`;
      if (p.box) return `<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="margin:0 0 16px"><tr><td style="background:#d9ede7;border-radius:12px;padding:14px 18px;${font};font-size:16px;line-height:1.5;color:#1c2726">${p.box.map(([k, v]) => `<div style="font-size:13px;color:#3d5a56">${html(k)}</div><div style="margin-bottom:8px"><strong>${html(v).replace(/\n/g, '<br>')}</strong></div>`).join('')}</td></tr></table>`;
      if (p.button) return `<table role="presentation" cellpadding="0" cellspacing="0" style="margin:4px 0 18px"><tr><td style="background:#b4553f;border-radius:26px"><a href="${html(p.link)}" style="display:inline-block;padding:14px 30px;${font};font-size:17px;font-weight:bold;color:#ffffff;text-decoration:none">${html(p.button)}</a></td></tr></table>`;
      const text = e(p, html(p.text).replace(/\n/g, '<br>'));
      return `<p style="margin:0 0 14px;${font};font-size:16px;line-height:1.55;color:#1c2726">${p.soft ? `<em>${text}</em>` : text}${p.link ? ` <a href="${html(p.link)}" style="color:#2f5a59">${html(p.linkText)}</a>` : ''}</p>`;
    }).join('\n');
    return `<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="background:#f7f6f4"><tr><td align="center" style="padding:20px 10px"><table role="presentation" width="600" cellpadding="0" cellspacing="0" style="width:100%;max-width:600px;background:#ffffff;border-radius:16px">
<tr><td align="center" style="padding:22px 24px 6px"><img src="${LOGO}" width="150" alt="Bird’s Nest Auctions" style="display:block;border:0"></td></tr>
<tr><td style="padding:14px 28px 12px">${body}</td></tr>
<tr><td style="background:#567a7b;border-radius:0 0 16px 16px;padding:16px 28px;${font};font-size:15px;line-height:1.6;color:#ffffff"><strong>Bird’s Nest Auctions</strong><br>${PHONE} (call or text)<br><a href="mailto:${CONTACT}" style="color:#ffffff">${CONTACT}</a><br><a href="https://www.${WEBSITE}" style="color:#ffffff">${WEBSITE}</a></td></tr></table></td></tr></table>`;
  }
  const plain = parts => parts.map(p => p.say || p.title || (p.head && p.head.toUpperCase()) || (p.box && p.box.map(([k, v]) => `${k}:\n${v}`).join('\n\n')) || (p.button && `${p.button}: ${p.link}`) || p.text + (p.link ? ` ${p.link}` : '')).join('\n\n')
    + `\n\nBird’s Nest Auctions\n${PHONE} (call or text)\n${CONTACT}\n${WEBSITE}`;
  const email = (subject, parts, note) => {
    const extra = String(note || '').trim().slice(0, 1500), all = extra ? [...parts.slice(0, 3), { text: extra }, ...parts.slice(3)] : parts;
    return { subject, html: draw(all), text: plain(all) };
  };

  // who: { name, checkTo, checkAddress }. A client being paid by ACH isn't asked about a check. Stripe emails them for their bank details.
  function confirmEmail({ sale, who, row, payout, note, now }) {
    const again = totalMoved(row, payout), bank = byAch(row), how = bank ? 'and how we’ll pay you' : 'how your check will be made out, and where it’s going';
    return email(`${again ? 'Updated payout: please' : 'Please'} confirm your payout details for ${sale.name}`, [
      { title: 'Is this right for your payout?' },
      { text: hello(who.name) },
      { text: again ? `The total for ${sale.name} has changed since our last email. Your updated payout summary is attached and replaces the earlier one. Please look over the numbers${bank ? ' ' : ', '}${how}.`
        : `We’re getting your payout ready for ${sale.name}. Your payout summary is attached. ${bank ? `Before we send your payment, please look over the numbers ${how}.` : 'Before we mail your check, please look over the numbers, how it will be made out, and where it’s going.'}` },
      { box: [['Your payout', M.money(payout)], ...(bank ? [['How we’ll pay you', 'Bank transfer (ACH)']] : [['Make the check payable to', who.checkTo], ['Mail it to', who.checkAddress]])] },
      { text: 'If it all looks right, just reply “Looks good.” If you have a question about a number, or something needs to change, reply and tell us so we can fix it before your ' + (bank ? 'payment is sent.' : 'check is mailed.') },
      { text: 'To protect your payment, we’ll call you at the phone number we already have for you before we change ' + (bank ? 'how you’re paid or where the money goes.' : 'who the check is made out to or where it goes.') },
      { text: `If we don’t hear from you by ${spoken(plus(eastern(now || new Date()), WAIT_DAYS), true)}, we’ll use the details above so your payment isn’t held up.` },
      { text: 'Thank you!' },
    ], note);
  }
  // row holds what was recorded: payMethod, mailedOn. A consignor already consigns with us, so theirs doesn't introduce it.
  // staff: one of our own people consigned it. Google doesn't take reviews from employees, so they aren't asked for one.
  function sentEmail({ sale, who, row, payout, note, now, staff }) {
    const review = (why, ask) => [{ head: 'Would you leave us a review?' }, { text: `Would you take a few minutes to leave us a Google review? ${why}` }, { text: ask, soft: true }, { button: 'Leave a Google review', link: REVIEW }];
    const rest = sale.type === 'consignment' ? [
      { text: 'We truly appreciate the opportunity to work with you. Thank you for consigning with us!' },
      ...(staff ? [] : review('It truly helps other people find us, and lets them know their items are in good hands.', 'What stood out most about consigning with Bird’s Nest?')),
      { head: 'Consign with us again' },
      { text: 'We accept consignments year-round. If you’d like to consign with us again, just reach out. You can text or email photos anytime.' },
      ...(staff ? [] : [{ head: 'Know someone who needs us?' }, { text: 'If someone you know has items to sell, we’d be honored if you shared our information.' }]),
    ] : [
      { text: 'We truly appreciate the opportunity to work with you. Thank you for choosing us!' },
      ...review('It truly helps other families find us, and lets them know they’re in good hands.', 'What stood out most about working with Bird’s Nest?'),
      { head: 'We’re still here to help' },
      { text: 'From single specialty items to small collections, we accept consignments year-round at our Derry, NH headquarters. Questions about an item? Text or email photos anytime.', link: CONSIGN, linkText: 'See how consigning works' },
      { head: 'Know someone who needs us?' },
      { text: 'If someone you know is navigating a downsizing or estate clean-out, we’d be honored if you shared our information.' },
    ];
    const k = methodOf(row) || 'check', day = String(row.mailedOn || '').slice(0, 10), when = !day || day === eastern(now || new Date()) ? 'today' : `on ${spoken(day)}`, ach = k === 'ach', amount = M.money(payout);
    const mailed = k !== 'ach' && k !== 'other';
    return email(ach ? 'We sent your Bird’s Nest Auctions payment' : mailed ? `Your Bird’s Nest Auctions ${METHODS[k].said} is in the mail` : 'Your Bird’s Nest Auctions payment is on its way', [
      { title: ach ? 'Your payment is on its way!' : mailed ? `Your ${METHODS[k].said} is in the mail!` : 'Your payment is on its way!' },
      { text: hello(who.name) },
      { text: ach ? `We sent your ACH payment of ${amount} for ${sale.name} ${when}. Banks can take a few business days to post it. Your payout summary is attached.`
        : mailed ? `We mailed your ${METHODS[k].said} for ${amount} for ${sale.name} ${when}. Your payout summary is attached, and there’s a printed copy in the envelope.`
          : `We sent your payment of ${amount} for ${sale.name} ${when}. Your payout summary is attached.` },
      ...rest,
    ], note);
  }
  const CHOICES = { check: 'Check', ach: 'ACH' };
  return { CHOICES, LINK_DAYS, byAch, owedBy, paidAmount, history, commission, moveProblem, cents, isDay, eastern, LONG_NUMBER, money: M.money, WAIT_DAYS, METHODS, REPLIES, CONTACT, stepOf, totalMoved, methodOf, recorded, describe, paymentProblem, statement, summary, confirmEmail, sentEmail, eastern, PHONE, email, hello, html, spoken, plus, isDay }; // client-emails.js uses the last seven
});
