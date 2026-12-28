// Project scorecard rules shared by the page (window.Scorecard) and bna-proxy (require).
// Same file in dashboard/payouts/scorecard.js and bna-proxy/scorecard.js. Copy it over when either changes.
(function (root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory();
  else root.Scorecard = factory();
})(typeof self !== 'undefined' ? self : this, function () {
  'use strict';

  const DAY = 86400000;
  const STEPS = {
    estimate: 'Quote', planning: 'Planning', photos: 'Photo day', catalog: 'Catalog', live: 'Auction live', pickup: 'Pickup', payout: 'Payout',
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

  // Where the project is now. Worked out from what's already known, so nobody has to move it along by hand.
  function stepOf(sale, today) {
    const t = today || isoDay(new Date());
    if (sale.stage === 'estimate' || sale.stage === 'lost') return 'estimate';
    if (sale.stage === 'paid') return 'payout';
    if (sale.bidpathStatus === 'CLOSED') return isDay(dayOf(sale.pickupDate)) && dayOf(sale.pickupDate) >= t ? 'pickup' : 'payout';
    if (sale.bidpathStatus === 'IN_PROGRESS') return 'live';
    const photo = dayOf(sale.photoDate), photoEnd = dayOf(sale.photoEnd) || photo;
    if (!photo || photo > t) return 'planning';
    return photoEnd >= t ? 'photos' : 'catalog';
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

  // The quote a new Slack channel most likely belongs to: same email, phone, street address or client name.
  function matchQuote(quotes, fields) {
    const low = v => String(v || '').toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim(), tail = v => String(v || '').replace(/\D/g, '').slice(-10);
    const street = v => { const t = low(v).split(' '); return /^\d+$/.test(t[0]) && t[1] ? t[0] + ' ' + t[1] : ''; };
    const eq = (a, b) => a && a === b;
    return quotes.find(q => eq(low(q.clientEmail), low(fields.clientEmail)) || (tail(q.clientPhone).length === 10 && eq(tail(q.clientPhone), tail(fields.clientPhone)))
      || eq(street(q.address || q.name), street(fields.address)) || eq(low(q.clientName), low(fields.clientName))) || null;
  }

  // ---------- notes, problems and client requests ----------
  const NOTE_KINDS = { '': 'Note', issue: 'Problem', client: 'Client request' };
  const openItems = notes => liveNotes(notes).filter(n => (n.kind === 'issue' || n.kind === 'client') && !n.resolvedAt);
  const liveContacts = list => (list || []).filter(c => c.removed !== 'yes');
  const ccList = list => [...new Set(liveContacts(list).filter(c => c.cc === 'yes' && c.email).map(c => c.email.toLowerCase()))];

  // ---------- fee check ----------
  const isCleanoutFee = f => /clean\s*-?\s*out/i.test((f && f.label) || '');
  const MONEY_WORDS = /\$\s?\d|\bfees?\b|\bcharg(e|ed|ing)\b|\bclean\s*-?\s*outs?\b|\bminimums?\b|\breserves?\b|\bremov(ed|ing|al)\b|\bwaiv(e|ed|ing)\b|\bquot(e|ed|ing)\b|\bdeposit\b|\brefund(ed)?\b/i;
  const liveNotes = notes => (notes || []).filter(n => n.removed !== 'yes');
  // Notes accounts payable should read: flagged by whoever wrote them, or mentioning money or fees.
  const payoutNotes = notes => liveNotes(notes).filter(n => n.forPayout === 'yes' || MONEY_WORDS.test(n.text || ''));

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
  // Things that suggest a fee is missing. A person decides; nothing is added on its own.
  function feeGaps(sale, result, money) {
    const out = [], rows = feeLines(result);
    if (!sale.feesConfirmedAt && sale.type !== 'consignment') out.push('Nobody has entered the agreed fees from the contract yet, so there is nothing to check the payout against.');
    if (sale.cleanout === 'yes' && !rows.some(f => f.row && isCleanoutFee(f.row))) out.push('This job has a cleanout, but no cleanout fee is logged.');
    result.payees.flatMap(p => p.deposits || []).filter(d => d.status === 'waiting').forEach(d => out.push(`A ${money(d.amount)} deposit was asked for but never marked received.`));
    const min = Number(sale.minFee) || 0;
    // The contract compares gross auction proceeds to the minimum service fee, and the client owes the difference.
    if (min && sale.type !== 'consignment' && result.closed && result.soldTotal < min && !rows.some(f => /minimum service/i.test(f.label))) {
      out.push(`The contract has a ${money(min)} minimum service fee and the auction brought in ${money(result.soldTotal)}. The client owes the ${money(min - result.soldTotal)} difference, and it isn’t logged.`);
    }
    return out;
  }

  return { STEPS, DATES, DAY, isDay, dayOf, isoDay, closeDay, stepOf, SLACK_FIELDS, parseSlack, followSlack, matchQuote, NOTE_KINDS, openItems, liveContacts, ccList, removeSecrets, isCleanoutFee, payoutNotes, liveNotes, feeLines, feeStamp, feeCheck, feeGaps };
});
