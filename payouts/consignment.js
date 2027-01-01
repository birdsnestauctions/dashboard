/* The Consignment tab. A consignor starts as a record of their own, like a quote, and gets put in a consignment auction.
   Everything after that stays here too. Payout math, fees, results emails and the check steps are the tool's own, not a second copy.
   A consignor is a Sales row with type consignment and stage estimate. The auction is a Sales row like any other sale, and
   a consignor's "batch" is the id of the auction their items are going in. */
(function () {
  'use strict';
  const C = window.Scorecard, DAY = 86400000, STAFF_CAP = 50, // staff items allowed in one consignment auction, from January 2027
    WAIT_DAYS = 5, // items here this long without finished photos count as waiting too long. The Slack message uses the same number (reminders.js)
    SHIFTS = 2, // photo shifts in a week: usually one, two at most
    TERMS_ON = '2027-01-01', TERMS = 'the $3 per lot fee started'; // a contract signed before the terms last changed has to be signed again. Change both when they change
  const STEPS = {
    contract: ['Need a contract', 'New, or not signed yet'], dropoff: ['Not in the office', 'Signed, waiting for their items'],
    sorting: ['Waiting to be sorted', 'In the office, not sorted yet'], photos: ['Ready for photos', 'Sorted, photos not finished'], ready: ['Need an auction', 'Cataloged, not in an auction yet'],
    auction: ['In an auction', 'Cataloged and waiting to close'], payout: ['Waiting for payout', 'The auction is over'], done: ['Finished', ''],
  };
  const BAR = Object.keys(STEPS).filter(k => k !== 'done');
  const PHOTOS = { '': 'Not started', started: 'Started', done: 'Completed' }, UNSOLD = { '': 'Not decided', return: 'Give back to them', relist: 'Put in a later auction', donate: 'Donate' };
  // What the consignment contract lets us charge besides commission and the $3 per lot. Each one starts at the contract's amount and can be changed.
  const bags = n => n * 25;
  const FEES = {
    disposal: { label: 'Disposal fee', qty: 'How many 13-gallon bags', unit: 'bag', cost: bags, help: '$25 per 13-gallon trash bag of items that can’t be sold, are broken, or are on the trash list.' },
    wrapping: { label: 'Excessive wrapping fee', qty: 'How many 13-gallon bags', unit: 'bag', cost: bags, help: '$25 per 13-gallon bag of wrapping. Boxes and bins don’t count.' },
    pulled: { label: 'Lot removal fee', qty: 'How many lots', unit: 'lot', cost: n => n >= 15 ? 100 : n >= 5 ? 50 : 0, help: 'For lots they ask us to take out before the auction is posted: $50 for 5 to 14 lots, $100 for 15 or more, nothing under 5.' },
    tags: { label: 'Tag removal fee', cost: () => 50, help: '$50 if they ask us to take the tags off instead of doing it themselves.' },
  };
  const feeName = (k, n) => FEES[k].label + (FEES[k].unit && n ? `, ${n} ${FEES[k].unit}${n === 1 ? '' : 's'}` : '');
  const MARKET = [['listedOn', 'Listed on the estate sale sites'], ['promotedOn', 'Shared on Craigslist and Facebook groups'], ['marketplaceOn', 'Items posted on Facebook Marketplace'], ['marketplaceOff', 'Marketplace posts taken down after the close']];

  // ---------- the rules ----------
  const isOne = s => s.type === 'consignment';
  const isPerson = s => isOne(s) && ['estimate', 'lost'].includes(s.stage);
  const isAuction = s => isOne(s) && !isPerson(s);
  const low = v => String(v || '').trim().toLowerCase(), count = v => Number(String(v || '').replace(/[^\d]/g, '')) || 0;
  const auctionOf = (p, data) => p.batch ? data.Sales.find(s => isAuction(s) && String(s.auctionId) === String(p.batch)) : null;
  const payeesOn = (a, data) => (data.Payees || []).filter(x => String(x.auctionId) === String(a.auctionId) && x.rate !== 'house' && !['CLIENT', 'UNASSIGNED', 'BNA'].includes(String(x.payeeKey)));
  // Their line on the auction's payout: the same email first, then their Consignor #. Initials get reused, so a line with somebody
  // else's email on it is never taken as theirs.
  function payeeOf(p, a, data) {
    const list = a ? payeesOn(a, data) : [], mail = low(p.clientEmail), code = low(p.consignorNo);
    return (mail && list.find(x => low(x.payeeKey) === mail || low(x.email) === mail)) || (code && list.find(x => low(x.payeeKey) === code && (!mail || !x.email))) || null;
  }
  const over = a => !!a && ['payout', 'paid'].includes(C.phaseOf(a)), here = p => C.isDay(p.receivedOn) || p.photoStatus === 'done' || p.photoStatus === 'started';
  const sorted = p => C.isDay(p.sortedOn) || p.photoStatus === 'done' || p.photoStatus === 'started'; // somebody has seen what's there and split it into lots
  function stepOf(p, data) {
    const a = auctionOf(p, data);
    if (over(a)) { const x = payeeOf(p, a, data); return C.phaseOf(a) === 'paid' || (x && x.paidAt) ? 'done' : 'payout'; }
    if (a && C.phaseOf(a) === 'live') return 'auction';
    if (!C.isDay(p.contractDate)) return 'contract';
    if (!here(p)) return 'dropoff';
    if (!sorted(p)) return 'sorting';
    if (p.photoStatus !== 'done') return 'photos';
    return a ? 'auction' : 'ready';
  }
  const people = data => data.Sales.filter(s => isPerson(s) && s.stage !== 'lost');
  const auctions = data => data.Sales.filter(isAuction);
  const inIt = (a, data) => people(data).filter(p => String(p.batch) === String(a.auctionId));
  const finished = (p, data) => stepOf(p, data) === 'done' && (!!p.unsoldDone || !auctionOf(p, data));
  const plus = (d, n) => { const x = new Date(d + 'T12:00:00'); x.setDate(x.getDate() + n); return C.isoDay(x); };
  const ago = (d, t) => Math.round((Date.parse(t) - Date.parse(C.dayOf(d))) / DAY);

  // ----- whether their contract still covers them -----
  // A consignor signs again when it's been more than a year since their last drop-off, or when our terms have changed since they signed.
  const same = (p, s) => p.clientEmail || s.clientEmail ? !!p.clientEmail && low(s.clientEmail) === low(p.clientEmail) : !!p.name && low(s.name) === low(p.name);
  function contractNeed(p, data, today) {
    const t = today || C.isoDay(new Date()), signed = C.dayOf(p.contractDate), a = auctionOf(p, data); if (!C.isDay(signed)) return 'unsigned';
    if (over(a)) return '';
    if (signed < TERMS_ON && !(a && C.isDay(C.closeDay(a)) && C.closeDay(a) < TERMS_ON)) return 'terms';
    const on = C.dayOf(p.receivedOn) || C.dayOf(p.bringDay) || t;
    const last = [signed, ...people(data).filter(s => s !== p && String(s.auctionId) !== String(p.auctionId) && same(p, s)).map(s => C.dayOf(s.receivedOn)).filter(d => C.isDay(d) && d < on)].sort().pop();
    return ago(last, on) > 365 ? 'year' : '';
  }

  // ----- what came in at the drop-off -----
  const itemsOf = p => { try { const x = JSON.parse(p.arrivedItems || '[]'); return Array.isArray(x) ? x : []; } catch (e) { return []; } };
  const some = (n, one, many) => `${n} ${n === 1 ? one : many}`;
  const howMuch = list => { const sum = k => list.filter(x => (x.kind === 'item') === (k === 'item')).reduce((n, x) => n + (Number(x.n) || 0), 0), b = sum('box'), i = sum('item'); return [b && some(b, 'box', 'boxes'), i && some(i, 'loose item', 'loose items')].filter(Boolean).join(' and '); };

  // ----- getting items in, photographed and out -----
  const waited = (p, t) => C.isDay(p.receivedOn) ? Math.max(0, ago(p.receivedOn, t)) : 0;
  const daysText = n => n ? `${n} day${n === 1 ? '' : 's'}` : 'today';
  // Who still needs a drop-off appointment, who has one, whose items need sorting, whose are ready for photos, and whose are done.
  function lanes(data, t) {
    const out = { appointment: [], booked: [], sort: [], waiting: [], shot: [] };
    people(data).filter(p => !over(auctionOf(p, data))).forEach(p => (p.photoStatus === 'done' ? out.shot : here(p) ? sorted(p) ? out.waiting : out.sort : C.isDay(p.bringDay) ? out.booked : out.appointment).push(p));
    const name = (x, y) => String(x.name).localeCompare(String(y.name));
    out.appointment.sort((x, y) => String(x.createdAt).localeCompare(String(y.createdAt)));
    out.booked.sort((x, y) => x.bringDay.localeCompare(y.bringDay) || name(x, y));
    out.sort.sort((x, y) => waited(y, t) - waited(x, t) || name(x, y));
    out.waiting.sort((x, y) => waited(y, t) - waited(x, t) || name(x, y));
    out.shot.sort((x, y) => !!auctionOf(x, data) - !!auctionOf(y, data) || name(x, y));
    return out;
  }
  // The soonest auction that hasn't gone live, so new items have somewhere to go while another one runs.
  const nextOpen = (data, t) => auctions(data).filter(a => C.phaseOf(a) === 'prep' && !(C.isDay(a.liveDate) && a.liveDate <= t)).sort((x, y) => (C.closeDay(x) || '9999').localeCompare(C.closeDay(y) || '9999'))[0] || null;
  // How long photos have been taking, from check-in to done, over the last 60 days.
  function pace(data, t) {
    const list = people(data).filter(p => C.isDay(p.receivedOn) && C.isDay(p.photoDoneOn) && p.photoDoneOn >= plus(t, -60)).map(p => Math.max(0, ago(p.receivedOn, p.photoDoneOn)));
    return list.length ? { n: list.length, days: Math.round(list.reduce((x, y) => x + y, 0) / list.length * 10) / 10 } : null;
  }

  // The days set aside for photos, from today on: the shifts somebody planned, and any day a consignor is booked for.
  function shifts(data, t, but) {
    const out = {}, at = d => out[d] = out[d] || { day: d, planned: false, list: [] };
    (data.Answers || []).filter(a => a.key === 'shift' && a.answer === 'on' && C.isDay(a.note) && a.note >= t).forEach(a => { at(a.note).planned = true; });
    people(data).filter(p => String(p.auctionId) !== String(but) && p.photoStatus !== 'done' && !over(auctionOf(p, data)) && C.isDay(C.dayOf(p.photoDate)) && C.dayOf(p.photoDate) >= t).forEach(p => at(C.dayOf(p.photoDate)).list.push(p));
    return Object.values(out).sort((x, y) => x.day.localeCompare(y.day)).map(x => ({ ...x, lots: x.list.reduce((n, p) => n + count(p.estLots), 0) }));
  }
  const weekOf = d => plus(d, -((new Date(d + 'T12:00:00').getDay() + 6) % 7)); // its Monday

  // What to do next, most urgent first. The auction's own questions (fees, late payouts, linking) come from the tool's list.
  function toDo(data, weekday, today) {
    const t = today || C.isoDay(new Date()), out = [], add = (rank, s, text, fix, to) => out.push({ rank, s, text, fix, to: to || '#card/' + s.auctionId });
    people(data).forEach(p => {
      const a = auctionOf(p, data), k = stepOf(p, data), signed = C.isDay(p.contractDate), live = a && C.dayOf(a.liveDate), name = a && a.name;
      const left = p.movedFrom && p.movedFrom !== p.batch && data.Sales.find(s => String(s.auctionId) === String(p.movedFrom));
      if (left) add(1, p, `They were moved out of ${left.name}. Take their lots out of it in BidPath too`, 'Done');
      if (over(a)) {
        const x = payeeOf(p, a, data), fee = Number(p.pickupFee) || 0;
        if (!x && payeesOn(a, data).length) add(2, p, 'None of the lots on their auction match this email or Consignor #', 'Check it');
        else if (x && !x.paidAt && Number(x.payout) < 0 && !x.settledOn) { const due = window.PayoutSteps.owedBy(a); add(due && due < t ? 1 : 3, p, `Their fees came to more than their items sold for. They owe us $${Math.abs(Number(x.payout)).toFixed(2)}${due ? `, due ${weekday(due)}` : ''}`, 'Open it', `#sale/${a.auctionId}/${encodeURIComponent(x.payeeKey)}`); }
        if (x && !x.paidAt && (data.Fees || []).some(f => String(f.auctionId) === String(p.auctionId))) add(1, p, 'The fees from sorting aren’t on their payout yet', 'Move them');
        if (x && !x.paidAt && fee && !(data.Fees || []).some(f => f.id === 'pickup-' + p.auctionId)) add(1, p, `The $${fee} pickup fee isn’t on their payout yet`, 'Add it');
        if (!p.unsoldDone && C.isDay(C.pickupDay(a)) && C.pickupDay(a) < t) add(p.unsoldPlan ? 3 : 4, p, p.unsoldPlan ? `Anything that didn’t sell: ${UNSOLD[p.unsoldPlan].toLowerCase()}` : 'Decide what happens to anything that didn’t sell');
        return;
      }
      if (!signed && a && C.phaseOf(a) === 'live') return add(0, p, 'Their items are in a live auction, but there’s no signed contract');
      if (!signed && here(p)) return add(1, p, 'Their items are here, but the contract isn’t signed');
      if (!signed) { const n = ago(p.createdAt, t); if (n >= C.SIGN_DAYS) add(3, p, `The contract hasn’t been signed after ${n} days. Follow up`); return; }
      if (!C.isDay(p.accountOn)) add(3, p, 'Set up their BidPath account and send them the login');
      if (k === 'dropoff') {
        const by = p.bringBy === 'pickup' ? 'Our pickup' : 'Their drop-off', d = C.dayOf(p.bringDay);
        if (!C.isDay(d)) add(3, p, p.bringBy === 'pickup' ? 'Book a day for us to pick up their items' : 'Book their drop-off appointment');
        else if (d < t) add(1, p, `${by} was ${weekday(d)}. Check the items in, or change the day`);
      }
      const shoot = C.dayOf(p.photoDate), late = live && C.isDay(live) && live >= t && live <= plus(t, 3);
      if (k === 'dropoff' && C.isDay(C.dayOf(p.bringDay)) && C.dayOf(p.bringDay) >= t && !C.isDay(shoot)) add(4, p, `The ${p.bringBy === 'pickup' ? 'pickup' : 'drop-off'} is booked, but there’s no photo day yet`);
      if (k === 'sorting' && !late) {
        const n = waited(p, t), plan = C.dayOf(p.sortDay), lots = count(p.estLots) ? `About ${count(p.estLots)} lots` : 'Their items';
        if (C.isDay(shoot) && shoot <= t) add(1, p, `Photos ${shoot === t ? 'are today' : 'were planned for ' + weekday(shoot)}, and their items aren’t sorted yet`);
        else if (C.isDay(plan) && plan < t) add(1, p, `Sorting was planned for ${weekday(plan)}, and it isn’t marked done`);
        else if (n >= WAIT_DAYS) add(1, p, `${lots} here for ${daysText(n)}, and they aren’t sorted yet`);
        else if (!C.isDay(plan)) add(3, p, `${lots} need sorting before photos, and no time is set for it`);
      }
      if (k === 'photos' && !late) {
        const n = waited(p, t), lots = count(p.estLots) ? `About ${count(p.estLots)} lots` : 'Their items';
        if (C.isDay(shoot) && shoot < t) add(1, p, `Photos were planned for ${weekday(shoot)}, and they aren’t marked completed`);
        else if (n >= WAIT_DAYS) add(C.isDay(shoot) ? 2 : 1, p, `${lots} here for ${daysText(n)}. ${C.isDay(shoot) ? `Photos are planned for ${shoot === t ? 'today' : weekday(shoot)}` : 'There’s no photo day yet'}`);
        else if (!C.isDay(shoot)) add(2, p, `${lots} sorted and ready for photos, and there’s no photo day yet`);
      }
      if (['dropoff', 'sorting', 'photos'].includes(k) && C.isDay(live) && live >= t && live <= plus(t, 3)) add(0.5, p, `${name} goes live ${live === t ? 'today' : weekday(live)}, and their items ${k === 'photos' ? 'aren’t all photographed and cataloged' : k === 'sorting' ? 'aren’t sorted or photographed' : 'aren’t in the office'}`);
      const need = contractNeed(p, data, t);
      if (need) add(here(p) || (a && C.phaseOf(a) === 'live') ? 1 : 3, p, need === 'terms' ? `Their contract is from before ${TERMS}. They need to sign the new one` : 'It’s been more than a year since their last drop-off. They need to sign a new contract');
      if (here(p) && !p.clientEmail) add(3, p, 'There’s no email address, so they can’t be sent their results');
    });
    const going = auctions(data).filter(a => !over(a));
    if (going.length && !nextOpen(data, t)) { const a = going.slice().sort((x, y) => (C.closeDay(y) || '').localeCompare(C.closeDay(x) || ''))[0]; add(2, a, 'This is the last auction planned. Plan the next one now, so new items have somewhere to go', 'Open Consignment', '#consignment'); }
    auctions(data).forEach(a => {
      const live = C.dayOf(a.liveDate), ph = C.phaseOf(a);
      if (ph === 'paid') return;
      if (ph === 'prep' && C.isDay(live) && live <= plus(t, 5) && !a.listedOn) add(live < t ? 2 : 3, a, `It ${live < t ? 'was due to go live ' + weekday(live) : live === t ? 'goes live today' : 'goes live ' + weekday(live)}, and it isn’t listed on the estate sale sites yet`);
      if (over(a) && a.marketplaceOn && !a.marketplaceOff) add(3, a, 'Take the Facebook Marketplace posts down');
      const staff = inIt(a, data).filter(p => p.staffItems === 'yes').reduce((n, p) => n + count(p.estLots), 0);
      if (!over(a) && staff > STAFF_CAP) add(4, a, `${staff} staff items planned. The limit is ${STAFF_CAP}`);
    });
    return out.sort((x, y) => x.rank - y.rank);
  }

  // ---------- the pages ----------
  function page(T) {
    const { api, save, esc, app, nav, toast, weekday, loading, fail, today, stampAt } = T;
    let ov = null, all = false;
    const day = d => C.isDay(C.dayOf(d)) ? weekday(C.dayOf(d)) : '', get = async () => (ov = await api('/overview'));
    const chip = (k, data, p) => { const x = k === 'payout' || k === 'done' ? payeeOf(p, auctionOf(p, data), data) : null; return `<span class="chip ${k === 'done' ? 'ok' : k === 'contract' ? 'warn' : 'plain'}">${esc(k === 'done' && x && x.paidAt ? 'Paid' : STEPS[k][0])}</span>`; };
    const sel = (f, id, now, opts, label) => `<select data-cf="${f}" data-cid="${esc(id)}" aria-label="${esc(label)}">${opts.map(([k, v]) => `<option value="${esc(k)}" ${String(k) === String(now || '') ? 'selected' : ''}>${esc(v)}</option>`).join('')}</select>`;
    const open = data => auctions(data).filter(a => !over(a)).sort((x, y) => (C.closeDay(x) || '9999').localeCompare(C.closeDay(y) || '9999'));
    const choices = (data, p) => { const now = auctionOf(p, data); return [['', 'Not chosen yet'], ...(now && over(now) ? [now] : []).concat(open(data)).map(a => [a.auctionId, a.name + (C.closeDay(a) ? `, closes ${day(C.closeDay(a))}` : '')])]; };
    const hay = p => esc([p.name, p.clientName, p.consignorNo, p.clientEmail, p.clientPhone, String(p.clientPhone || '').replace(/\D/g, ''), p.address, p.statusNote, p.arrivedItems ? itemsOf(p).map(x => x.what + ' ' + x.where).join(' ') : '', p.arrivedNote].filter(Boolean).join(' ').toLowerCase());

    // One consignor on one line, with the same things Sue's sheet keeps: in the office or not, photos and cataloging, lots, notes.
    function personRow(p, data, moving) {
      const k = stepOf(p, data), a = auctionOf(p, data), x = over(a) ? payeeOf(p, a, data) : null, id = esc(p.auctionId);
      const where = here(p) ? `In the office${p.shelf ? `<div class="meta">${esc(p.shelf)}</div>` : ''}` : `<span class="meta">${C.isDay(p.bringDay) ? `${p.bringBy === 'pickup' ? 'We pick up' : 'Drop-off'} ${day(p.bringDay)}` : 'Not here yet'}</span>`;
      return `<tr data-hay="${hay(p)}"><td><a href="#card/${id}"><b>${esc(p.name)}</b></a>${p.consignorNo ? ` <span class="meta">${esc(p.consignorNo)}</span>` : ''}${p.staffItems === 'yes' ? ' <span class="chip plain">Staff</span>' : ''}<div>${chip(k, data, p)}</div></td>
        <td>${over(a) ? (x ? `<a href="#sale/${esc(a.auctionId)}/${encodeURIComponent(x.payeeKey)}">${T.money(x.payout)}</a>` : '<span class="meta">No lots matched</span>') : where}</td>
        <td>${over(a) ? `<span class="meta">${esc(p.unsoldDone ? 'Unsold items done' : 'Unsold: ' + UNSOLD[p.unsoldPlan || ''].toLowerCase())}</span>` : sel('photoStatus', p.auctionId, p.photoStatus, Object.entries(PHOTOS), `Photos and cataloging for ${p.name}`)}</td>
        <td class="r">${esc(p.estLots || '—')}</td>${moving ? `<td>${sel('batch', p.auctionId, p.batch, choices(data, p), `Auction for ${p.name}`)}</td>` : ''}<td class="cg-note">${esc(p.statusNote)}</td></tr>`;
    }
    const table = (list, data, o = {}) => list.length ? `<div class="tbl"><table class="cg"><thead><tr><th>Consignor</th><th>${o.over ? 'Payout' : 'Where it is'}</th><th>${o.over ? 'Unsold items' : 'Photos and cataloging'}</th><th class="r">Lots</th>${o.moving ? '<th>Auction (change it to move them)</th>' : ''}<th>Notes</th></tr></thead><tbody>${list.map(p => personRow(p, data, o.moving)).join('')}</tbody></table></div>` : `<p class="empty">${o.none || 'Nobody yet.'}</p>`;
    const byName = l => l.slice().sort((x, y) => String(x.name).localeCompare(String(y.name)));

    function auctionHtml(a, data, whole) {
      const list = byName(inIt(a, data)), done = over(a), ph = C.phaseOf(a), lots = list.reduce((n, p) => n + count(p.estLots), 0), ready = list.filter(p => p.photoStatus === 'done').length, staff = list.filter(p => p.staffItems === 'yes').reduce((n, p) => n + count(p.estLots), 0);
      const extra = done || ph === 'live' ? payeesOn(a, data).filter(x => !list.some(p => payeeOf(p, a, data) === x)) : [];
      const facts = [`${list.length} consignor${list.length === 1 ? '' : 's'}`, lots && `about ${lots} lots`, list.length && !done && `${ready} of ${list.length} cataloged`].filter(Boolean).join(', ');
      return `<section class="panel" data-group ${whole ? 'data-keep' : ''}><div class="head"><div>${whole ? '<h2 style="margin:0">Consignors</h2>' : `<h2 style="margin:0"><a href="#card/${esc(a.auctionId)}">${esc(a.name)}</a></h2>`}<div class="meta">${facts}</div></div>
        <div class="row" style="align-items:center">${done ? '<span class="chip plain">Closed</span>' : ph === 'live' ? '<span class="chip ok">Live now</span>' : /^P/.test(a.auctionId) ? `<a class="btn small" href="#sale/${esc(a.auctionId)}">Link it to BidPath</a>` : '<span class="chip plain">In BidPath</span>'}${done ? '' : `<button class="btn small" data-act="cg-add-to" data-id="${esc(a.auctionId)}">Add consignors</button>`}</div></div>
        ${whole ? '' : `<div class="cg-dates">${[['Goes live', a.liveDate], ['Closes', C.closeDay(a)], ['Pickup', C.pickupDay(a)]].map(([t, d]) => `<div><span class="label">${t}</span><b>${day(d) || '<span class="meta">Not set</span>'}</b></div>`).join('')}${done ? '' : `<div><span class="label">Staff items</span><b class="${staff > STAFF_CAP ? 'short' : ''}">${staff} of ${STAFF_CAP}</b></div>`}</div>`}
        ${table(list, data, { over: done, moving: !done, none: 'Nobody has been added yet.' })}
        ${extra.length ? `<p class="meta" style="margin:10px 0 0">Also on this auction in BidPath, with no record here: ${extra.map(x => done ? `<a href="#sale/${esc(a.auctionId)}/${encodeURIComponent(x.payeeKey)}">${esc(x.name || x.payeeKey)}</a>` : esc(x.name || x.payeeKey)).join(', ')}.</p>` : ''}</section>`;
    }

    // ----- photo shifts: one a week, sometimes two -----
    function shiftsHtml(data, t, waiting) {
      const all = shifts(data, t), from = weekOf(t);
      return `<div class="cg-shifts"><div class="head"><h3 style="margin:0">Photo shifts</h3><button type="button" class="btn small" data-act="cg-shift">Add a photo shift</button></div>${[['This week', from], ['Next week', plus(from, 7)], ['The week after', plus(from, 14)]].map(([title, w]) => {
        const list = all.filter(x => weekOf(x.day) === w);
        return `<div class="cg-week"><b>${title}</b><div>${list.map(x => `<div>${x.day === t ? 'Today' : day(x.day)}: ${x.list.length ? `${some(x.list.length, 'consignor', 'consignors')}, about ${x.lots} lots` : 'nobody booked yet'}${x.planned && !x.list.length ? ` <button type="button" class="btn small" data-act="cg-shift-out" data-id="${x.day}" aria-label="Remove the ${day(x.day)} shift">Remove</button>` : ''}</div>`).join('') || `<span class="meta">No shift planned</span>${title === 'Next week' && waiting && !all.length ? ' <span class="chip warn">Items are waiting</span>' : ''}`}${list.length > SHIFTS ? `<div class="short">${list.length} photo days in one week. Try to fit them into one or two.</div>` : ''}</div></div>`; }).join('')}</div>`;
    }
    async function addShift() {
      const data = ov || await get();
      popup('Add a photo shift', `<p class="sub">New drop-offs get offered the next shift after there’s been time to sort.</p>${dayIn('day', 'Day', '', 'required')}<p class="meta" style="margin:0" data-week></p>`, async form => {
        if (form.day.value < today()) throw new Error('That day has passed.');
        await setShift(form.day.value, true);
      }).addEventListener('change', e => { if (e.target.name === 'day') e.target.form.querySelector('[data-week]').textContent = weekSays(data, e.target.value); });
    }
    async function setShift(d, on) {
      const row = await api('/shift', { day: d, on }); if (ov) ov.Answers = [...(ov.Answers || []).filter(a => a.id !== row.id), row];
      toast(on ? 'Shift added.' : 'Shift removed.'); T.redraw();
    }
    // What booking photos on this day does to that week.
    function weekSays(data, d, but) {
      if (!C.isDay(d)) return ''; const list = shifts(data, today(), but).filter(x => weekOf(x.day) === weekOf(d)); if (!list.length || list.some(x => x.day === d)) return '';
      const n = list.length + 1, had = list.map(x => day(x.day)).join(' and ');
      return n > SHIFTS ? `That makes ${n} photo days that week, and one or two is the plan. There’s already ${had}.` : `There’s already a photo shift that week on ${had}. This would be a second one.`;
    }

    // ----- the at-a-glance: where everyone's items are -----
    function glance(data, t) {
      const l = lanes(data, t), lots = list => list.reduce((n, p) => n + count(p.estLots), 0), old = Math.max(0, ...[...l.sort, ...l.waiting].map(p => waited(p, t))), none = l.waiting.filter(p => !C.isDay(C.dayOf(p.photoDate))), both = [...l.sort, ...l.waiting], speed = pace(data, t);
      const btn = (act, p, text, main) => `<button type="button" class="btn small ${main ? 'primary' : ''}" data-act="${act}" data-id="${esc(p.auctionId)}" aria-label="${esc(`${text}, ${p.name}`)}">${text}</button>`;
      const shoot = p => { const d = C.dayOf(p.photoDate); return !C.isDay(d) ? '<span class="chip warn">No photo day</span>' : `<span class="chip ${d < t ? 'bad' : 'plain'}">Photos ${d === t ? 'today' : day(d)}</span>`; };
      const about = p => (itemsOf(p).length ? howMuch(itemsOf(p)) + ', ' : '') + (p.estLots ? `about ${esc(p.estLots)} lots` : 'lots not counted'), signed = p => { const need = contractNeed(p, data, t); return need ? ` <span class="chip warn">${need === 'unsigned' ? 'Contract not signed' : 'Needs a new contract'}</span>` : ''; };
      const card = (p, meta, chips, buttons) => `<li><a href="#card/${esc(p.auctionId)}"><b>${esc(p.name)}</b></a><div class="meta">${meta}</div><div class="chips">${chips}</div><div class="row">${buttons}</div></li>`;
      const lane = (title, sub, list, draw, none_) => `<div class="cg-lane"><div class="cg-top"><b class="cg-n">${list.length}</b><div><h3>${title}</h3><div class="meta">${sub}</div></div></div><ul>${list.slice(0, 5).map(draw).join('') || `<li class="empty">${none_}</li>`}</ul>${list.length > 5 ? `<details><summary>${list.length - 5} more</summary><ul>${list.slice(5).map(draw).join('')}</ul></details>` : ''}</div>`;
      const here_ = p => { const n = waited(p, t); return `<span class="${n >= WAIT_DAYS ? 'short' : ''}">${C.isDay(p.receivedOn) ? n ? `Here ${daysText(n)}` : 'Came today' : 'In the office'}</span>, ${about(p)}`; };
      return `<section class="panel" id="cg-glance"><div class="head"><h2 style="margin:0">Where everyone’s items are</h2>${speed ? `<div class="meta">Lately, photos are done ${speed.days ? `${speed.days} day${speed.days === 1 ? '' : 's'} after` : 'the same day'} items arrive, on average.</div>` : ''}</div>
        ${both.length ? `<p class="cg-sum"><b>About ${lots(both)} lots are in the office and not photographed yet.</b> ${[l.sort.length && `About ${lots(l.sort)} still need sorting`, l.waiting.length && `${l.sort.length ? 'about' : 'About'} ${lots(l.waiting)} are ready for photos`].filter(Boolean).join(', and ')}. ${old ? `The oldest came in ${daysText(old)} ago. ` : ''}${none.length ? `${some(none.length, 'consignor is', 'consignors are')} ready for photos with no photo day.` : ''}</p>` : '<p class="cg-sum"><b>Nothing in the office is waiting for sorting or photos.</b></p>'}
        ${shiftsHtml(data, t, both.length)}
        <div class="cg-lanes">${lane('Need a drop-off appointment', 'Nothing booked yet', l.appointment, p => card(p, about(p).replace(/^./, c => c.toUpperCase()), (p.bringBy === 'pickup' ? '<span class="chip plain">We pick up</span>' : '') + signed(p), btn('cg-book', p, p.bringBy === 'pickup' ? 'Book pickup' : 'Book drop-off', true)), 'Everyone has one.')}
          ${lane('Drop-off booked', l.booked.length ? `About ${lots(l.booked)} lots on the way` : 'Items on the way', l.booked, p => card(p, `<span class="${C.dayOf(p.bringDay) < t ? 'short' : ''}">${p.bringBy === 'pickup' ? 'We pick up' : 'Drop-off'} ${C.dayOf(p.bringDay) === t ? 'today' : day(p.bringDay)}</span>, ${about(p)}`, shoot(p) + signed(p), btn('cg-in', p, 'Check in', C.dayOf(p.bringDay) <= t) + btn('cg-book', p, 'Change')), 'Nothing booked.')}
          ${lane('Waiting to be sorted', l.sort.length ? `About ${lots(l.sort)} lots` : 'Here, not sorted yet', l.sort, p => { const d = C.dayOf(p.sortDay); return card(p, here_(p) + (p.shelf ? `, ${esc(p.shelf)}` : ''), (C.isDay(d) ? `<span class="chip ${d < t ? 'bad' : 'plain'}">Sorting ${d === t ? 'today' : day(d)}</span> ` : '') + (C.isDay(C.dayOf(p.photoDate)) ? shoot(p) : '') + signed(p), btn('cg-sort', p, 'Sorted', true)); }, 'All caught up.')}
          ${lane('Ready for photos', l.waiting.length ? `About ${lots(l.waiting)} lots` : 'Sorted, photos not finished', l.waiting, p => card(p, here_(p) + (p.shelf ? `, ${esc(p.shelf)}` : ''), shoot(p) + (p.photoStatus === 'started' ? ' <span class="chip ok">Started</span>' : '') + signed(p), btn('cg-shoot', p, C.isDay(C.dayOf(p.photoDate)) ? 'Change photo day' : 'Set photo day', !C.isDay(C.dayOf(p.photoDate))) + btn('cg-shot', p, 'Photos done')), 'All caught up.')}
          ${lane('Photographed', l.shot.length ? `About ${lots(l.shot)} lots` : 'Ready to sell', l.shot, p => { const a = auctionOf(p, data); return card(p, a ? esc(a.name) : about(p).replace(/^./, c => c.toUpperCase()), a ? '' : '<span class="chip warn">Not in an auction</span>', a ? '' : sel('batch', p.auctionId, p.batch, choices(data, p), `Auction for ${p.name}`)); }, 'Nobody yet.')}</div></section>`;
    }

    // ----- the two long lists: everyone who has ever consigned, and every auction that's over -----
    const lists = {}, pageAt = {}, opened = {};
    function everyone(data) {
      const out = [], find = p => out.find(g => g.recs.some(r => same(r, p)));
      people(data).forEach(p => { const g = find(p); if (g) g.recs.push(p); else out.push({ recs: [p], pays: [] }); });
      // Past auctions list people who have no record here. The same email is the same person. Initials aren't, because they get reused.
      auctions(data).forEach(a => payeesOn(a, data).forEach(y => {
        const mail = low(y.email) || (String(y.payeeKey).includes('@') ? low(y.payeeKey) : ''), has = v => mail && low(v) === mail;
        const g = out.find(x => x.recs.some(r => has(r.clientEmail) || (String(r.batch) === String(a.auctionId) && payeeOf(r, a, data) === y)) || x.pays.some(z => z.mail && z.mail === mail));
        if (g) g.pays.push({ y, a, mail }); else out.push({ recs: [], pays: [{ y, a, mail }] });
      }));
      return out.map(g => {
        g.recs.sort((x, y) => String(y.createdAt).localeCompare(String(x.createdAt))); g.pays.sort((x, y) => String(C.closeDay(y.a)).localeCompare(String(C.closeDay(x.a))));
        const now = g.recs.find(p => !finished(p, data)), p = now || g.recs[0], last = g.pays[0], name = p ? p.name : last.y.name || last.y.payeeKey, mail = p ? p.clientEmail : last.y.email || last.mail;
        const times = new Set([...g.recs.map(r => r.batch && String(r.batch)).filter(Boolean), ...g.pays.map(x => String(x.a.auctionId))]).size, a = p && auctionOf(p, data) || (last && last.a);
        return { name, hay: esc([...g.recs.map(r => [r.name, r.clientEmail, r.clientPhone, String(r.clientPhone || '').replace(/\D/g, ''), r.consignorNo, r.address, ...itemsOf(r).map(x => `${x.what} ${x.where}`), r.arrivedNote].join(' ')), ...g.pays.map(x => `${x.y.name} ${x.y.email} ${x.y.payeeKey} ${x.a.name}`)].join(' ').toLowerCase()),
          html: `<a class="card-row" href="${p ? `#card/${esc(p.auctionId)}` : `#sale/${esc(last.a.auctionId)}/${encodeURIComponent(last.y.payeeKey)}`}"><div><b>${esc(name)}</b><div class="meta" style="overflow-wrap:anywhere">${esc([p && p.clientPhone, mail].filter(Boolean).join(' · ') || 'No phone or email')}</div></div>
            <div><b>${times ? some(times, 'auction', 'auctions') : 'No auction yet'}</b><div class="meta">${a ? esc(a.name) : ''}</div></div><div class="chips">${now ? chip(stepOf(now, data), data, now) : '<span class="chip plain">Past consignor</span>'}</div></a>` };
      }).sort((x, y) => String(x.name).localeCompare(String(y.name)));
    }
    function closedRow(a, data, asks) {
      const pays = payeesOn(a, data), due = C.payoutDue(a), n = ((asks || []).find(d => String(d.auctionId) === String(a.auctionId)) || { items: [] }).items.length, paid = C.phaseOf(a) === 'paid', left = pays.filter(x => !x.paidAt).length;
      return { hay: esc([a.name, a.saleNo && 'sale ' + a.saleNo, ...pays.map(x => `${x.name} ${x.email} ${x.payeeKey}`), ...inIt(a, data).map(p => `${p.name} ${p.clientEmail}`)].join(' ').toLowerCase()),
        html: `<a class="card-row" href="#card/${esc(a.auctionId)}"><div><b>${esc(a.name)}</b><div class="meta">${[C.isDay(C.closeDay(a)) && `Closed ${day(C.closeDay(a))}, ${C.closeDay(a).slice(0, 4)}`, some(pays.length, 'consignor', 'consignors')].filter(Boolean).join(', ')}</div></div>
          <div><b>${paid ? 'Paid' : `${T.money(a.estPayout)} to pay out`}</b><div class="meta">${paid ? `Sold for ${T.money(a.soldTotal)}` : [left < pays.length && `${pays.length - left} of ${pays.length} paid`, due && `mail by ${day(due.day)}`].filter(Boolean).join(', ')}</div></div><div class="chips">${n ? `<span class="chip warn">${some(n, 'thing to look at', 'things to look at')}</span>` : ''}</div></a>` };
    }
    // Fills one of the two lists. The search box at the top of the page looks through both of them too.
    function list(name, top, page) {
      const box = document.getElementById(name); if (!box || !lists[name]) return 0;
      const own = box.querySelector('input[type=search]'); if (top && own.value) own.value = '';
      const words = String(top || own.value || (document.getElementById('card-q') || {}).value || '').toLowerCase().split(/\s+/).filter(Boolean), hits = lists[name].filter(x => words.every(w => x.hay.includes(w)));
      pageAt[name] = page || 1;
      box.querySelector('[data-rows]').innerHTML = window.Pager.slice(hits, pageAt[name]).map(x => x.html).join('') || '<p class="empty">Nothing matches that.</p>';
      box.querySelector('[data-pages-line]').innerHTML = window.Pager.html(name, pageAt[name], hits.length); return hits.length;
    }
    const longList = (name, title, about, hint) => `<details class="panel fold" id="${name}" data-group data-pages ${opened[name] ? 'open' : ''}><summary>${title}</summary><div><p class="meta" style="margin-top:0">${about}</p><label class="field" style="margin-bottom:8px">${hint[0]}<input type="search" placeholder="${hint[1]}" autocomplete="off"></label><div data-rows></div><div data-pages-line></div></div></details>`;
    app.addEventListener('input', e => { const b = e.target.type === 'search' && e.target.closest('#cons-closed,#cons-people,#cons-lots'); if (b) list(b.id); });
    app.addEventListener('click', e => { const b = e.target.closest('[data-pager^="cons-"]'); if (b) list(b.dataset.pager, '', Number(b.dataset.page)); });
    app.addEventListener('toggle', e => { const q = document.getElementById('card-q'); if (['cons-closed', 'cons-people', 'cons-lots'].includes(e.target.id) && !(q && q.value)) opened[e.target.id] = e.target.open; }, true);

    // ----- the $3 per lot fee: charged by itself from the contract's start date, unless the office says otherwise -----
    const graceDay = data => { const x = (data.Answers || []).find(a => a.id === 'ALL-lotfee'); return x && C.isDay(x.note) ? x.note : ''; }, long = d => `${day(d)}, ${d.slice(0, 4)}`;
    const graceText = data => { const d = graceDay(data); return d ? `<b>Grace period:</b> nobody is charged the $3 per lot fee on auctions closing before ${long(d)}.` : `The $3 per lot fee is charged on every auction closing January 1, 2027 or later, unless it’s taken off for a consignor.`; };
    async function lotFee(row, said) {
      await api('/lot-fee', row); const S = T.current(); toast(said); ov = null;
      if (S) { const now = await get(), p = now.Sales.find(x => String(x.auctionId) === S.id); if (p) Object.assign(S.data.Sales[0], p); S.data.Fees = (now.Fees || []).filter(f => String(f.auctionId) === S.id); }
      T.redraw();
    }
    async function grace() {
      const data = ov || await get(), d = graceDay(data);
      popup('Grace period for everyone', `<p class="sub">Nobody is charged the $3 per lot fee on an auction that closes before this day. Anyone already paid stays as they are.</p>${dayIn('until', 'Start charging on', d)}<p class="meta" style="margin:0">Leave it blank for no grace period. To take the fee off just one person, open that consignor.</p>`, form => lotFee({ all: true, until: form.until.value }, form.until.value ? 'Grace period saved.' : 'No grace period. The fee is charged as usual.'));
    }
    function takeOff(p) {
      popup(`Take the $3 lot fee off for ${esc(p.name)}`, `<label class="field">For how long<select name="how"><option value="">This time only</option><option value="until" ${p.lotFeeUntil ? 'selected' : ''}>A grace period, until a day I pick</option></select></label>
        <label class="field" data-until ${p.lotFeeUntil ? '' : 'hidden'}>Start charging them on<input type="date" name="until" value="${esc(p.lotFeeUntil)}"></label><label class="field">Why<input type="text" name="why" value="${esc(p.lotFeeWhy)}" required maxlength="300" autocomplete="off"></label><p class="meta" style="margin:0">It shows as waived on their payout in the office, and it’s left off their payout summary.</p>`, form => {
        const until = form.how.value ? form.until.value : ''; if (form.how.value && !until) throw new Error('Choose the day to start charging them.');
        return lotFee({ who: p.auctionId, why: form.why.value.trim(), until }, 'The lot fee is off.');
      }, 'Take it off').addEventListener('change', e => { if (e.target.name === 'how') e.target.form.querySelector('[data-until]').hidden = !e.target.value; });
    }
    // Where the lot fee stands for one consignor, on their own page.
    function lotFeeHtml(p, a, x, data) {
      if (p.staffItems === 'yes' || (x && x.paidAt)) return '';
      const close = a && C.isDay(C.closeDay(a)) ? C.closeDay(a) : '', own = p.lotFeeWhy && (!C.isDay(p.lotFeeUntil) || !close || close < p.lotFeeUntil), all = graceDay(data), n = count(p.estLots);
      const row = x && (data.Fees || []).find(f => f.id === window.PayoutMath.lotFeeId(a, x.payeeKey)), by = row && row.status === 'charged' ? 'charged' : row && row.status === 'waived' && !own ? 'waived' : '';
      const says = by === 'charged' ? 'Charged. Someone put it back on their payout.' : by ? `Taken off on their payout: ${esc(row.waiveReason)}` : own ? `Taken off by ${esc(p.lotFeeBy)}${C.isDay(p.lotFeeUntil) ? ` until ${long(p.lotFeeUntil)}` : ''}: ${esc(p.lotFeeWhy)}` : close && !window.PayoutMath.newTerms({ closeDate: close }) ? 'Not charged, because their auction closed before it started.' : all && (!close || close < all) ? `Not charged on auctions closing before ${long(all)}.` : `Charged on every lot, sold or not${n ? `. About $${n * 3} for ${n} lots` : ''}.`;
      return `<div class="fee-line"><div><b>$3 per lot fee</b><div class="meta">${says}</div></div><div class="row">${p.lotFeeWhy ? `<button type="button" class="btn small" data-act="cg-fee-on">Charge it</button>` : by === 'waived' || (close && !window.PayoutMath.newTerms({ closeDate: close })) ? '' : '<button type="button" class="btn small" data-act="cg-fee-off">Take it off</button>'}</div></div>`;
    }
    const feeRow = (id, k, n, amount, note) => ({ id: `${id}-${k}-${Date.now().toString(36)}`, auctionId: id, payeeKey: 'CLIENT', kind: 'other', label: feeName(k, n), qty: n || '', amount, note: note || '', status: 'open', agreed: 'yes', addedBy: T.me(), addedAt: new Date().toISOString() });
    async function putFees(id, rows) { if (!rows.length) return; await save('Fees', rows); const S = T.current(); if (S && S.id === String(id)) S.data.Fees.push(...rows); if (ov) (ov.Fees = ov.Fees || []).push(...rows); }
    function addFee(p) {
      const body = k => `${FEES[k].qty ? `<label class="field">${FEES[k].qty}<input type="number" name="qty" min="1" step="1" required></label>` : ''}<label class="field">Amount ($)<input type="number" name="amount" min="0.01" step="0.01" required value="${FEES[k].qty ? '' : FEES[k].cost()}"></label>`;
      const bg = popup('Add a fee', `<label class="field">Fee<select name="kind">${Object.entries(FEES).map(([k, f]) => `<option value="${k}">${f.label}</option>`).join('')}</select></label><p class="meta" style="margin:0" data-help>${FEES.disposal.help}</p><div class="grid" data-more>${body('disposal')}</div><label class="field">Note<input type="text" name="note" placeholder="Optional" autocomplete="off"></label>`, async form => {
        const k = form.kind.value, n = form.qty ? count(form.qty.value) : 0;
        await putFees(p.auctionId, [feeRow(p.auctionId, k, n, Number(form.amount.value), form.note.value.trim())]); toast('Fee added.'); T.redraw();
      }, 'Add fee'), form = bg.querySelector('form');
      form.kind.addEventListener('change', () => { form.querySelector('[data-help]').textContent = FEES[form.kind.value].help; form.querySelector('[data-more]').innerHTML = body(form.kind.value); });
      form.addEventListener('input', e => { if (e.target.name === 'qty') form.amount.value = FEES[form.kind.value].cost(count(e.target.value)) || ''; });
    }
    // Marking a drop-off sorted: the real lot count, anything that can't be sold, and the photo day.
    async function sortIt(id) {
      const [data, p] = await one(id), next = nextShift(data, today(), id), had = C.dayOf(p.photoDate);
      const bg = popup(`${esc(p.name)}’s items are sorted`, `<p class="sub">This moves them to Ready for photos.</p><div class="grid">${lotsIn(p)}${dayIn('photoDate', 'Photo day', C.isDay(had) && had >= today() ? had : next)}<label class="field">Bags that can’t be sold<input type="number" name="disposal" min="0" step="1" placeholder="0"></label><label class="field">Bags of extra wrapping<input type="number" name="wrapping" min="0" step="1" placeholder="0"></label></div><p class="meta" style="margin:0">Each 13-gallon bag is $25 in the contract. It goes on their payout as a fee, and the office can still waive it.</p><p class="meta" style="margin:0" data-busy></p>`, async form => {
        if (!count(form.estLots.value)) throw new Error('Enter about how many lots there are.');
        await put(id, { sortedOn: today(), estLots: form.estLots.value.trim(), photoDate: form.photoDate.value }, 'Sorted and ready for photos.');
        await putFees(id, ['disposal', 'wrapping'].filter(k => count(form[k].value)).map(k => feeRow(id, k, count(form[k].value), FEES[k].cost(count(form[k].value))))); T.redraw();
      }, 'Ready for photos');
      busy(bg.querySelector('form'), data, id);
    }

    async function board(keep, to) {
      if (to === 'closed' && !keep) opened['cons-closed'] = true;
      if (!keep || !ov) loading('Loading consignment…');
      let data, asks; try { [data, asks] = await Promise.all([get(), api('/decisions').catch(e => { if (e.status === 401) throw e; return null; })]); } catch (e) { return fail(e); }
      const t = today(), ps = people(data), going = ps.filter(p => !finished(p, data));
      const wait = byName(going.filter(p => !auctionOf(p, data))), past = auctions(data).filter(over).sort((x, y) => String(C.closeDay(y)).localeCompare(String(C.closeDay(x)))), pay = past.filter(a => C.phaseOf(a) === 'payout').length, gone = data.Sales.filter(s => isPerson(s) && s.stage === 'lost');
      const todo = [...T.saleToDo({ ...data, Sales: data.Sales.filter(isOne) }), ...toDo(data, weekday, t)].sort((x, y) => x.rank - y.rank), shown = all ? todo : todo.slice(0, 6);
      const soon = [...going.filter(p => !here(p) && !over(auctionOf(p, data))).map(p => [C.dayOf(p.bringDay), p.bringBy === 'pickup' ? 'We pick up items' : 'Drop-off', p]), ...going.filter(p => !sorted(p) && !over(auctionOf(p, data))).map(p => [C.dayOf(p.sortDay), 'Sorting', p]), ...going.filter(p => p.photoStatus !== 'done' && !over(auctionOf(p, data))).map(p => [C.dayOf(p.photoDate), 'Photos', p]), ...auctions(data).flatMap(a => [[C.dayOf(a.liveDate), 'Goes live', a], [C.closeDay(a), 'Closes', a], [C.pickupDay(a), 'Pickup', a]])].filter(([d]) => C.isDay(d) && d >= t && d <= plus(t, 14)).sort((x, y) => x[0].localeCompare(y[0]));
      const main = `${open(data).map(a => auctionHtml(a, data)).join('') || '<section class="panel"><h2>Auctions</h2><p class="empty">No consignment auction is planned yet.</p></section>'}
          <section class="panel" data-group><h2>Not in an auction yet</h2>${table(wait, data, { moving: true, none: 'Everyone is in an auction.' })}</section>`;
      lists['cons-people'] = everyone(data); lists['cons-closed'] = past.map(a => closedRow(a, data, asks));
      app.innerHTML = nav() + `<div class="wrap">
        <div class="head"><div><h1>Consignment</h1></div><div class="row"><button class="btn primary" data-act="cg-new">New consignor</button><button class="btn" data-act="cg-arrive">Check in items</button><button class="btn" data-act="cg-plan">Plan an auction</button></div></div>
        <label class="field" for="card-q">Find any consignor, past or present<input type="text" id="card-q" placeholder="Name, Consignor #, email, phone, or something they brought in" autocomplete="off" style="font-size:16px;padding:11px 12px"></label>
        <p class="meta" id="card-none" hidden>Nobody matches that.</p>
        <div data-quiet>${glance(data, t)}</div>
        <div class="two" data-quiet><section class="panel" id="todo"><h2>Needs attention</h2>${shown.map(x => `<a class="todo" href="${esc(x.to)}"><b>${esc(x.s.name)}</b><span class="${x.rank < 2 ? 'late' : ''}">${esc(x.text)}</span>${x.fix ? `<span class="btn small">${esc(x.fix)}</span>` : ''}</a>`).join('') || '<p class="empty">Nothing right now.</p>'}${todo.length > shown.length ? `<button class="btn small" data-act="cg-all" style="margin-top:10px">Show ${todo.length - shown.length} more</button>` : ''}</section>
          <section class="panel" id="cg-soon"><h2>Next 14 days</h2>${soon.map(([d, what, s]) => `<a class="todo" href="#card/${esc(s.auctionId)}"><b>${weekday(d)}</b><span>${what}, ${esc(s.name)}${what === 'Photos' && s.estLots ? `, about ${esc(s.estLots)} lots` : ''}</span></a>`).join('') || '<p class="empty">Nothing scheduled.</p>'}</section></div>
        <div data-quiet><h2 style="margin:6px 0 0">Consignors we’re working with now</h2><p class="meta" style="margin:2px 0 0">Grouped by the auction they’re going in.</p><p class="cg-fee">${graceText(data)} <button type="button" class="btn small" data-act="cg-grace">${graceDay(data) ? 'Change the grace period' : 'Set a grace period'}</button></p></div>
        ${main}
        ${longList('cons-people', `All consignors (${lists['cons-people'].length})`, 'Everyone with a record here or a payout on a past consignment auction.', ['Search all consignors', 'Name, Consignor #, email or phone'])}
        ${past.length ? longList('cons-closed', `Closed auctions (${past.length})${pay ? ` <span class="meta">${pay} waiting for payout</span>` : ''}`, 'Open one for its consignors, payouts, refunds and lots. Newest first.', ['Search closed auctions', 'Auction, consignor or sale number']) : ''}
        ${gone.length ? `<details class="panel fold"><summary>Deleted consignors (${gone.length})</summary><div>${gone.map(p => `<div class="fee-line"><div><b>${esc(p.name)}</b></div><button class="btn small" data-act="cg-back" data-id="${esc(p.auctionId)}">Put them back</button></div>`).join('')}</div></details>` : ''}</div>`;
      list('cons-people'); list('cons-closed');
    }

    // ----- one consignor -----
    const dateBox = (f, p, label) => `<label class="field">${label}<span class="row" style="flex-wrap:nowrap;align-items:center"><input type="date" data-cf="${f}" data-cid="${esc(p.auctionId)}" value="${esc(C.dayOf(p[f]))}">${C.isDay(p[f]) ? '' : `<button type="button" class="btn small" data-act="cg-today" data-f="${f}" data-id="${esc(p.auctionId)}">Today</button>`}</span></label>`;
    const textBox = (f, p, label, more = '') => `<label class="field">${label}<input type="text" data-cf="${f}" data-cid="${esc(p.auctionId)}" value="${esc(p[f])}" ${more}></label>`;
    async function person(S, keep) {
      const p = S.data.Sales[0], id = S.id; if (!keep || !ov) { loading('Loading consignor…'); try { await get(); } catch (e) { return fail(e); } }
      if (T.current() !== S) return;
      ov.Sales = [...ov.Sales.filter(x => String(x.auctionId) !== id), p]; // what's just been saved
      const data = ov, k = stepOf(p, data), a = auctionOf(p, data), x = payeeOf(p, a, data), at = Object.keys(STEPS).indexOf(k), lost = p.stage === 'lost', fee = Number(p.pickupFee) || 0;
      const need = contractNeed(p, data, today()), came = itemsOf(p), others = data.Sales.filter(s => isPerson(s) && s.stage !== 'lost' && String(s.auctionId) !== id && (same(p, s) || low(s.name) === low(p.name)));
      const older = p.clientEmail ? (data.Payees || []).filter(y => (low(y.email) === low(p.clientEmail) || low(y.payeeKey) === low(p.clientEmail)) && y !== x).map(y => [y, data.Sales.find(s => String(s.auctionId) === String(y.auctionId))]).filter(([, s]) => s && isAuction(s)) : [];
      const li = (done, title, body) => `<li class="${done ? 'on' : ''}"><b>${done ? '<span class="cg-tick" aria-hidden="true">✓</span>' : ''}${title}</b>${body}</li>`;
      const tel = String(p.clientPhone || '').replace(/[^\d+]/g, ''), next = toDo({ ...data, Sales: [p, ...auctions(data)] }, weekday, today()).filter(y => y.s === p);
      app.innerHTML = nav() + `<div class="wrap">
        <div><a href="#consignment" class="meta">← Consignment</a><div class="head"><div><h1>${esc(p.name)}</h1><div class="sub">${esc([p.consignorNo && 'Consignor # ' + p.consignorNo, p.staffItems === 'yes' && 'Staff', a && a.name].filter(Boolean).join(' · ')) || 'Consignor'}</div></div><div class="row">${lost ? '' : '<button class="btn" data-act="cg-again">Consigning again</button>'}</div></div>
        ${lost ? '' : `<div class="bar-row"><div class="track-bar" aria-hidden="true">${BAR.map((q, i) => `<i class="${i < at ? 'on' : i === at ? 'now' : ''}"></i>`).join('')}</div><div class="meta">Now: <b>${STEPS[k][0]}</b></div></div>`}</div>
        ${lost ? `<div class="warnbox head" style="align-items:center"><span>This consignor was deleted.</span><button class="btn small" data-act="cg-back" data-id="${esc(id)}">Put them back</button></div>` : ''}
        ${next.map(y => `<div class="warnbox">${esc(y.text)}.${y.fix === 'Add it' ? ' <button class="btn small" data-act="cg-fee">Add it to the payout</button>' : y.fix === 'Move them' ? ' <button class="btn small" data-act="cg-fees-move">Put them on the payout</button>' : y.fix === 'Open it' ? ` <a class="btn small" href="#sale/${esc(a.auctionId)}/${encodeURIComponent(x.payeeKey)}">Open their payout</a>` : y.fix === 'Done' ? ' <button class="btn small" data-act="cg-moved">That’s done</button>' : y.fix === 'Check it' ? ` <a class="btn small" href="#sale/${esc(a.auctionId)}">See who’s on the auction</a>` : ''}</div>`).join('')}
        <div class="top-two"><section class="panel"><h2>Steps</h2><ol class="news cg-list">
          ${li(!need, 'Contract signed', `<div class="row">${dateBox('contractDate', p, 'Signed on')}</div><p class="meta">${need === 'unsigned' ? 'Their items can’t go in an auction until it’s signed.' : need ? 'Put the new date in once the new contract is signed.' : 'It covers them until they go more than a year without a drop-off, or our terms change.'}</p>`)}
          ${li(C.isDay(p.accountOn), 'BidPath account', `<div class="row">${dateBox('accountOn', p, 'Set up, marked as a consignor, and login sent')}</div>`)}
          ${li(here(p), 'Getting the items here', `<div class="row"><label class="field">How${sel('bringBy', id, p.bringBy, [['', 'They drop off'], ['pickup', 'We pick up']], 'How the items get here')}</label>${dateBox('bringDay', p, p.bringBy === 'pickup' ? 'Pickup day' : 'Drop-off day').replace(/<button.*?<\/button>/, '')}${p.bringBy === 'pickup' ? textBox('pickupFee', p, 'Pickup fee', 'inputmode="decimal" placeholder="0" style="width:90px"') : ''}</div>
            ${here(p) ? `<div class="cg-came">${came.length ? `<b>${howMuch(came)}</b><ul>${came.map(x => `<li>${esc(x.n)} ${x.kind === 'item' ? '' : x.n === 1 ? 'box: ' : 'boxes: '}${esc(x.what)}${x.where ? ` <span class="meta">${esc(x.where)}</span>` : ''}</li>`).join('')}</ul>` : '<p class="meta" style="margin:0">Nothing has been listed yet.</p>'}${p.arrivedNote ? `<p style="margin:0">${esc(p.arrivedNote)}</p>` : ''}<div class="cg-pics" data-pics="${esc(id)}"></div><p class="meta" style="margin:0">${[C.isDay(p.receivedOn) && `Checked in ${day(p.receivedOn)}${p.arrivedBy ? ` by ${esc(p.arrivedBy)}` : ''}`, p.estLots && `about ${esc(p.estLots)} lots`].filter(Boolean).join(', ')}</p></div>` : `<div class="row">${textBox('estLots', p, 'About how many lots', 'inputmode="numeric" style="width:90px"')}</div>`}
            <div class="row">${here(p) || over(a) ? '' : `<button type="button" class="btn ${C.isDay(p.bringDay) ? '' : 'primary'}" data-act="cg-book" data-id="${esc(id)}">${C.isDay(p.bringDay) ? 'Change the booking' : 'Book the drop-off'}</button>`}<a class="btn ${!here(p) && C.isDay(p.bringDay) ? 'primary' : ''}" href="#checkin/${esc(id)}">${here(p) ? 'Open the check-in' : 'Check in their items'}</a></div>`)}
          ${li(here(p) && sorted(p), 'Sorting', `<div class="row">${sorted(p) ? '' : dateBox('sortDay', p, 'Planned for').replace(/<button.*?<\/button>/, '')}${C.isDay(p.sortedOn) ? dateBox('sortedOn', p, 'Sorted on') : ''}</div>${!sorted(p) ? `<p class="meta">See what they brought and split it into lots, so it’s ready when the photographers come in.</p>${here(p) ? `<div class="row"><button type="button" class="btn primary" data-act="cg-sort" data-id="${esc(id)}">Sorted, ready for photos</button></div>` : ''}` : ''}`)}
          ${li(p.photoStatus === 'done', 'Photos and cataloging', `<div class="row">${dateBox('photoDate', p, 'Photo day').replace(/<button.*?<\/button>/, '')}${sel('photoStatus', id, p.photoStatus, Object.entries(PHOTOS), 'Photos and cataloging')}</div>`)}
          ${li(!!a, 'Auction', `<div class="row">${over(a) ? `<b>${esc(a.name)}</b>` : sel('batch', id, p.batch, choices(data, p), 'Auction')}${a ? `<a class="btn small" href="#card/${esc(a.auctionId)}">Open the auction</a>` : '<button class="btn small" data-act="cg-plan">Plan an auction</button>'}</div>`)}
          ${over(a) && x && x.paidAt ? '' : li(false, 'Fees', `${lotFeeHtml(p, a, x, data)}${(S.data.Fees || []).map(f => `<div class="fee-line"><div><b>${esc(f.label)}</b>${f.note ? `<div class="meta">${esc(f.note)}</div>` : ''}<div class="meta">Added by ${esc(f.addedBy)}, ${stampAt(f.addedAt)}</div></div><div class="row" style="align-items:center"><b>${T.money(Number(f.amount))}</b><button type="button" class="btn small link" data-act="cg-fee-out" data-id="${esc(f.id)}">Remove</button></div></div>`).join('')}<div class="row">${over(a) && x ? `<a class="btn small" href="#sale/${esc(a.auctionId)}/${encodeURIComponent(x.payeeKey)}">See every fee on their payout</a>` : '<button type="button" class="btn small" data-act="cg-fee-add">Add a fee</button>'}</div>${(S.data.Fees || []).length ? '<p class="meta">These move to their payout when the auction closes, and get checked there.</p>' : ''}`)}
          ${li(!!(x && x.paidAt), 'Payout', over(a) ? x ? `<div class="row" style="align-items:center"><span>${Number(x.payout) < 0 ? `They owe us ${T.money(Math.abs(x.payout))}${x.settledOn ? `, paid ${day(x.settledOn)}` : ''}` : `${T.money(x.payout)}, ${esc(x.paidAt ? 'paid ' + stampAt(x.paidAt) : T.payStep(x))}`}</span><a class="btn small" href="#sale/${esc(a.auctionId)}/${encodeURIComponent(x.payeeKey)}">Open their payout</a></div>` : '<p class="meta">None of the lots match them yet.</p>' : `<p class="meta">Starts after the auction closes.${fee ? ` The $${esc(fee)} pickup fee comes out of it.` : ''}</p>`)}
          ${li(!!p.unsoldDone, 'Anything that didn’t sell', `<div class="row"><label class="field">Plan${sel('unsoldPlan', id, p.unsoldPlan, Object.entries(UNSOLD), 'Plan for unsold items')}</label>${over(a) ? dateBox('unsoldDone', p, 'Taken care of on') : ''}</div>`)}
        </ol></section>
        <div style="display:grid;gap:18px;align-content:start"><section class="panel"><h2>Details</h2>
          <div>${tel ? `<div><a href="tel:${esc(tel)}">${esc(p.clientPhone)}</a></div>` : ''}${p.clientEmail ? `<div style="overflow-wrap:anywhere"><a href="mailto:${esc(p.clientEmail)}">${esc(p.clientEmail)}</a></div>` : ''}${p.address ? `<div>${esc(p.address)}</div>` : ''}${tel || p.clientEmail ? '' : '<p class="meta">No phone or email yet.</p>'}</div>
          <details class="inner" ${tel || p.clientEmail ? '' : 'open'}><summary>Edit details</summary><div>${detailsForm(p)}</div></details></section>
          <section class="panel" id="notes"><h2>Notes</h2>${T.notes()}</section></div></div>
        <div id="follow-up">${T.followUp()}</div>
        ${others.length || older.length ? `<section class="panel"><h2>Other times they’ve consigned</h2>${others.map(s => `<div class="fee-line"><div><a href="#card/${esc(s.auctionId)}"><b>${esc((auctionOf(s, data) || {}).name || 'Not in an auction yet')}</b></a><div class="meta">${s.estLots ? `About ${esc(s.estLots)} lots` : ''}</div></div>${chip(stepOf(s, data), data, s)}</div>`).join('')}${older.filter(([y]) => !others.some(s => payeeOf(s, auctionOf(s, data), data) === y)).map(([y, s]) => `<div class="fee-line"><div><a href="#sale/${esc(s.auctionId)}/${encodeURIComponent(y.payeeKey)}"><b>${esc(s.name)}</b></a><div class="meta">${y.paidAt || s.stage === 'paid' ? 'Paid' : over(s) ? 'Not paid yet' : 'Still open'}</div></div><b>${T.money(y.payout)}</b></div>`).join('')}</section>` : ''}
        ${lost || over(a) ? '' : '<div><button class="btn small" data-act="cg-delete">Delete this consignor</button></div>'}</div>`;
      T.after(); pics(id);
    }
    // ----- checking in a drop-off: what came, how many boxes, where it is, and photos of it -----
    const line = (x, where) => `<div class="cg-line"><label class="field">How many<input type="text" inputmode="numeric" data-k="n" value="${esc(x.n || '')}" autocomplete="off"></label><label class="field">Boxes or loose<select data-k="kind"><option value="box">Boxes</option><option value="item" ${x.kind === 'item' ? 'selected' : ''}>Loose items</option></select></label>
      <label class="field">What it is<input type="text" data-k="what" value="${esc(x.what)}" placeholder="e.g. glassware, or a floor lamp" autocomplete="off"></label><label class="field">Where it is in the office<input type="text" data-k="where" list="cg-places" value="${esc(x.where || where)}" ${x.where ? '' : `data-was="${esc(where || '')}"`} placeholder="e.g. Shelf B2" autocomplete="off"></label><button type="button" class="btn small" data-act="cg-line-out" aria-label="Remove this line">Remove</button></div>`;
    const lineVals = form => [...form.querySelectorAll('.cg-line')].map(d => Object.fromEntries([...d.querySelectorAll('[data-k]')].map(f => [f.dataset.k, f.value.trim()]))).filter(x => x.n || x.what);
    async function checkIn(id, keep) {
      if (!keep || !ov) loading('Loading the check-in…');
      let data; try { data = await get(); } catch (e) { return fail(e); }
      const p = people(data).find(x => String(x.auctionId) === String(id)); if (!p) return fail(new Error('That consignor isn’t here anymore.'));
      const t = today(), had = itemsOf(p), need = contractNeed(p, data, t), done = p.photoStatus === 'done', isSorted = here(p) && sorted(p), places = [...new Set(people(data).flatMap(x => [...itemsOf(x).map(y => y.where), x.shelf]).filter(x => x && !x.includes(', ')))].sort();
      app.innerHTML = nav() + `<div class="wrap form-page cg-in"><div><a href="#card/${esc(id)}" class="meta">← ${esc(p.name)}</a><h1>Check in items</h1><div class="sub">${esc([p.name, (auctionOf(p, data) || {}).name].filter(Boolean).join(' · '))}</div></div>
        ${need ? `<div class="warnbox">${need === 'unsigned' ? 'The contract isn’t signed yet.' : need === 'terms' ? `Their contract is from before ${TERMS}. Have them sign the new one while they’re here.` : 'It’s been more than a year since their last drop-off. Have them sign a new contract while they’re here.'}</div>` : ''}
        <section class="panel"><h2>Photos of the drop-off</h2><p class="meta" style="margin:0 0 10px">Take a few before anything gets moved. They save right away, and only people signed in to this tool can see them.</p><div class="cg-pics" data-pics="${esc(id)}" data-edit></div><label class="btn primary cg-file">Add photos<input type="file" id="cg-file" accept="image/*" multiple data-id="${esc(id)}"></label></section>
        <form id="cg-in" data-id="${esc(id)}"><section class="panel"><h2>What came in</h2><div id="cg-lines">${(had.length ? had : [{}]).map(x => line(x, '')).join('')}</div><datalist id="cg-places">${places.map(x => `<option value="${esc(x)}">`).join('')}</datalist>
          <div class="row" style="align-items:center;margin-top:12px"><button type="button" class="btn" data-act="cg-line-add">Add another line</button><b id="cg-sum" aria-live="polite">${howMuch(had)}</b></div>
          <label class="field" style="margin-top:14px">Anything else worth knowing<textarea name="arrivedNote" rows="2" placeholder="e.g. damage, or something they want back">${esc(p.arrivedNote)}</textarea></label></section>
          <section class="panel"><div class="grid">${dayIn('receivedOn', 'Checked in on', p.receivedOn || t, 'required')}${lotsIn(p)}${done ? '' : (isSorted ? '' : dayIn('sortDay', 'Sorting planned for', C.isDay(C.dayOf(p.sortDay)) && (here(p) || C.dayOf(p.sortDay) >= t) ? p.sortDay : plusWork(t))) + dayIn('photoDate', 'Photo day, if it’s set', C.isDay(C.dayOf(p.photoDate)) && (here(p) || C.dayOf(p.photoDate) >= t) ? p.photoDate : nextShift(data, plus(t, 1), id))}</div>${done ? '' : `${isSorted ? '' : '<p class="meta" style="margin-bottom:0">Items get sorted before the photographers come in.</p>'}<p class="meta" data-busy></p>`}</section>
          <div class="row" style="align-items:center"><button class="btn primary" type="submit">Save check-in</button><span class="meta">${p.arrivedAt ? `Checked in by ${esc(p.arrivedBy)}, ${stampAt(p.arrivedAt)}${p.arrivedEditAt ? `. Last changed by ${esc(p.arrivedEditBy)}, ${stampAt(p.arrivedEditAt)}` : ''}` : ''}</span></div></form></div>`;
      const form = document.getElementById('cg-in'); if (!done) busy(form, data, id);
      form.addEventListener('input', () => { document.getElementById('cg-sum').textContent = howMuch(lineVals(form)); });
      pics(id);
    }
    async function saveCheckIn(form) {
      const id = form.dataset.id, p = ov.Sales.find(x => String(x.auctionId) === id), list = lineVals(form), b = form.querySelector('[type=submit]');
      if (!list.length) throw new Error('Add at least one line for what came in.');
      const bad = list.find(x => !(count(x.n) > 0) || !x.what || !x.where); if (bad) throw new Error(`${bad.what || 'One of the lines'} still needs ${!(count(bad.n) > 0) ? 'how many' : !bad.what ? 'what it is' : 'where it is in the office'}.`);
      if (!count(form.estLots.value)) throw new Error('Enter about how many lots there are. A guess is fine.');
      if (form.photoDate && form.photoDate.value && form.photoDate.value < form.receivedOn.value && p.photoStatus !== 'started') throw new Error('The photo day is before the items came in. Check the dates.');
      const at = new Date().toISOString(), row = { arrivedItems: JSON.stringify(list.map(x => ({ ...x, n: count(x.n) }))), shelf: [...new Set(list.map(x => x.where))].join(', '), arrivedNote: form.arrivedNote.value.trim(), receivedOn: form.receivedOn.value, estLots: form.estLots.value.trim(), ...(form.photoDate ? { photoDate: form.photoDate.value } : {}), ...(form.sortDay ? { sortDay: form.sortDay.value } : {}), ...(p.arrivedAt ? { arrivedEditBy: T.me(), arrivedEditAt: at } : { arrivedBy: T.me(), arrivedAt: at }) };
      b.disabled = true; try { await save('Sales', [{ auctionId: id, ...row }]); } finally { b.disabled = false; }
      Object.assign(p, row); toast('Checked in.'); location.hash = '#card/' + id;
    }
    // Small copies show in the list. Tapping one opens the full photo.
    async function pics(id, fresh) {
      const el = () => app.querySelector(`[data-pics="${id}"]`); if (!el()) return;
      let got; try { got = fresh || await api('/pictures/' + id); } catch (e) { if (el()) el().innerHTML = `<p class="meta" style="margin:0">${esc(e.message)}</p>`; return; }
      const box = el(); if (!box) return;
      const pic = x => `<figure><button type="button" data-act="cg-pic" data-id="${esc(x.id)}" aria-label="Open the photo"><img src="data:image/jpeg;base64,${esc(x.small)}" alt="Drop-off photo"></button><figcaption class="meta">${esc(x.who)}, ${stampAt(x.at)}${box.dataset.edit !== undefined ? ` <button type="button" class="btn small" data-act="cg-pic-out" data-id="${esc(x.id)}">Remove</button>` : ''}</figcaption></figure>`;
      if (fresh) box.insertAdjacentHTML('beforeend', got.map(pic).join('')); else box.innerHTML = got.map(pic).join('');
    }
    async function shrink(file) {
      let img; try { img = await createImageBitmap(file); } catch (e) { throw new Error(`${file.name || 'That photo'} can’t be read here. Try a JPG, or add it from your phone.`); }
      const at = (most, q) => { const k = Math.min(1, most / Math.max(img.width, img.height)), c = document.createElement('canvas'); c.width = Math.round(img.width * k); c.height = Math.round(img.height * k); const x = c.getContext('2d'); x.fillStyle = '#fff'; x.fillRect(0, 0, c.width, c.height); x.drawImage(img, 0, 0, c.width, c.height); return c.toDataURL('image/jpeg', q).split(',')[1]; };
      return { data: at(1600, 0.8), small: at(360, 0.7) };
    }
    async function addPics(input) {
      const id = input.dataset.id, files = [...input.files], label = input.closest('label'), word = label.firstChild; let n = 0, wrong = ''; input.value = ''; input.disabled = true;
      for (const f of files) { word.textContent = `Adding ${n + 1} of ${files.length}…`; try { await pics(id, [await api('/picture', { auctionId: id, ...(await shrink(f)) })]); n++; } catch (e) { wrong = e.message; if (e.status === 401) return; } }
      word.textContent = 'Add photos'; input.disabled = false; if (wrong) toast(wrong, true); else toast(n === 1 ? 'Photo added.' : `${n} photos added.`);
    }
    async function arrive() {
      const data = ov || await get(), list = people(data).filter(p => !here(p) && !over(auctionOf(p, data))).sort((x, y) => (C.dayOf(x.bringDay) || '9999').localeCompare(C.dayOf(y.bringDay) || '9999') || String(x.name).localeCompare(String(y.name)));
      if (!list.length) return toast('Nobody is waiting to drop off. Add a new consignor first.');
      popup('Check in items', `<label class="field">Who’s dropping off?<select name="who">${list.map(p => `<option value="${esc(p.auctionId)}">${esc(p.name)}${C.isDay(p.bringDay) ? `, ${day(p.bringDay)}` : ''}</option>`).join('')}</select></label><p class="meta" style="margin:0">Not on the list? Close this and press New consignor.</p>`, form => { const to = form.who.value; setTimeout(() => { location.hash = '#checkin/' + to; }, 0); }, 'Start');
    }
    const F = [['name', 'Name', 'text', 'required'], ['clientPhone', 'Phone', 'tel'], ['clientEmail', 'Email of the person who signed', 'email'], ['address', 'Address', 'text'], ['consignorNo', 'Consignor # (their initials)', 'text'], ['statusNote', 'Short note for the list', 'text']];
    // Asked when they sign or drop off. The server puts it on their payout. Bank details only ever go into Stripe.
    const howPaid = v => T.choices() ? `<label class="field">How they want to be paid<select name="payChoice"><option value="">Not asked yet</option>${Object.entries(T.choices()).map(([k, x]) => `<option value="${k}" ${k === v ? 'selected' : ''}>${x}</option>`).join('')}</select></label>` : '';
    const detailsForm = p => `<form id="cg-details" style="display:grid;gap:12px"><div class="grid">${F.map(([f, l, ty, more]) => `<label class="field">${l}<input type="${ty}" name="${f}" value="${esc(p[f])}" ${more || ''} autocomplete="off"></label>`).join('')}${howPaid(p.payChoice)}</div><label class="tick"><input type="checkbox" name="staffItems" ${p.staffItems === 'yes' ? 'checked' : ''}> These are staff items</label><div><button class="btn primary" type="submit">Save details</button></div></form>`;
    const read = form => { const o = {}; new FormData(form).forEach((v, k) => { if (k !== 'pick') o[k] = String(v).trim(); }); o.staffItems = form.staffItems && form.staffItems.checked ? 'yes' : ''; o.clientName = o.name; return o; };

    // ----- the consignment part of an auction's own page -----
    async function onAuction(S) {
      if (!ov) await get().catch(() => {}); else get().then(() => fill(S)).catch(() => {});
      fill(S);
      if (C.phaseOf(S.data.Sales[0]) === 'payout') api('/decisions').then(r => { S.asks = r.find(d => String(d.auctionId) === S.id); fill(S); }).catch(() => {});
    }
    function fill(S) {
      const el = document.getElementById('cg-on'); if (!el || !ov || T.current() !== S || el.contains(document.activeElement)) return;
      const a = S.data.Sales[0]; ov.Sales = [...ov.Sales.filter(x => String(x.auctionId) !== S.id), a];
      const lots = S.data.Lots || [], who = l => { const y = (ov.Payees || []).find(x => String(x.auctionId) === S.id && (low(x.payeeKey) === low(l.consignorEmail) || low(x.email) === low(l.consignorEmail)) && l.consignorEmail) || (ov.Payees || []).find(x => String(x.auctionId) === S.id && l.initials && low(x.payeeKey) === low(l.initials)); return y ? y.name || y.payeeKey : l.initials || ''; };
      lists['cons-lots'] = lots.slice().sort((x, y) => String(x.lotNo).localeCompare(String(y.lotNo), undefined, { numeric: true })).map(l => ({ hay: esc(`${l.lotNo} ${l.name} ${who(l)} ${l.initials} ${l.category}`.toLowerCase()), html: `<div class="fee-line"><div><b>Lot ${esc(l.lotNo)}</b> ${esc(l.name)}<div class="meta">${esc(who(l))}</div></div><b>${String(l.status).toUpperCase() === 'SOLD' ? T.money(l.price) : '<span class="meta">Not sold</span>'}</b></div>` }));
      el.innerHTML = auctionHtml(a, ov, true) + (S.asks ? T.decisions([S.asks], true) : '') + (lots.length ? longList('cons-lots', `Lots in this auction (${lots.length})`, 'Only the lots on this auction.', ['Find a lot', 'Lot number, words or consignor']) : '') + `<section class="panel"><h2>Getting the word out</h2><div class="grid">${MARKET.map(([f, l]) => dateBox(f, a, l)).join('')}</div></section>`;
      list('cons-lots');
    }

    // ----- pop-ups -----
    function popup(title, body, go, button = 'Save') {
      const bg = document.createElement('div'); bg.className = 'modal-bg';
      bg.innerHTML = `<div class="modal" role="dialog" aria-modal="true" aria-labelledby="cg-title"><h2 id="cg-title">${title}</h2><form style="display:grid;gap:12px" id="cg-pop">${body}<div class="row"><button class="btn primary" type="submit">${button}</button><button class="btn" type="button" data-close>Cancel</button></div></form></div>`;
      document.body.appendChild(bg);
      bg.addEventListener('click', e => { if (e.target === bg || e.target.closest('[data-close]')) bg.remove(); });
      bg.querySelector('form').addEventListener('submit', async e => { e.preventDefault(); const b = bg.querySelector('[type=submit]'); b.disabled = true; try { await go(e.target); bg.remove(); } catch (err) { b.disabled = false; toast(err.message, true); } });
      bg.querySelector('input,select,[type=submit]').focus(); return bg;
    }
    const picks = (list, data) => list.length ? `<fieldset class="cg-picks"><legend class="label">Who’s going in it?</legend>${list.map(p => `<label class="tick"><input type="checkbox" name="pick" value="${esc(p.auctionId)}"> <span>${esc(p.name)} <span class="meta">${esc([STEPS[stepOf(p, data)][0].toLowerCase(), p.estLots && `about ${p.estLots} lots`].filter(Boolean).join(', '))}</span></span></label>`).join('')}</fieldset>` : '<p class="meta">Everyone is already in an auction.</p>';
    const free = data => byName(people(data).filter(p => !auctionOf(p, data)));
    const move = (ids, to) => ids.length ? save('Sales', ids.map(id => ({ auctionId: id, batch: to }))) : null;
    async function newPerson(from) {
      await T.payoutSetup(); const data = ov || await get();
      const again = from ? contractNeed({ ...from, auctionId: '', batch: '', receivedOn: '', bringDay: '' }, data, today()) : '', carry = from && !again;
      popup(from ? 'Consigning again' : 'New consignor', `<p class="sub">${from ? 'This starts a new record for their next items. The last one stays as it is. ' + (carry ? `Their contract from ${day(from.contractDate)} still covers them, so it carries over.` : again === 'terms' ? `They need to sign a new contract, because theirs is from before ${TERMS}.` : again === 'year' ? 'They need to sign a new contract, because it’s been more than a year since their last drop-off.' : 'They still need to sign a contract.') : 'Start with whatever you know. You can add the rest later.'}</p>
        <div class="grid">${F.map(([f, l, ty, more]) => `<label class="field">${l}<input type="${ty}" name="${f}" value="${from && f !== 'statusNote' ? esc(from[f]) : ''}" ${more || ''} autocomplete="off"></label>`).join('')}${howPaid(from && from.payChoice)}<label class="field">About how many lots<input type="text" inputmode="numeric" name="estLots"></label>
        <label class="field">How the items get here<select name="bringBy"><option value="">They drop off</option><option value="pickup">We pick up</option></select></label><label class="field">Drop-off or pickup day, if it’s set<input type="date" name="bringDay"></label><label class="field">Photo day, if it’s set<input type="date" name="photoDate"></label>
        <label class="field">Auction, if you know it<select name="batch"><option value="">Not chosen yet</option>${open(data).map(a => `<option value="${esc(a.auctionId)}">${esc(a.name)}</option>`).join('')}</select></label></div>
        <label class="tick"><input type="checkbox" name="staffItems" ${from && from.staffItems === 'yes' ? 'checked' : ''}> These are staff items</label>`, async form => {
        const o = read(form); if (o.payChoice) Object.assign(o, { payChoiceBy: T.me(), payChoiceAt: new Date().toISOString() });
        const r = await api('/create', { ...o, type: 'consignment', stage: 'estimate', ...(from ? { accountOn: from.accountOn, ...(carry ? { contractDate: C.dayOf(from.contractDate) } : {}), ...(from.lotFeeWhy && C.isDay(from.lotFeeUntil) && from.lotFeeUntil > today() ? { lotFeeWhy: from.lotFeeWhy, lotFeeUntil: from.lotFeeUntil, lotFeeBy: from.lotFeeBy } : {}) } : {}) });
        ov = null; toast('Consignor added.'); location.hash = '#card/' + r.id;
      });
    }
    const one = async id => { const data = ov || await get(); return [data, data.Sales.find(x => String(x.auctionId) === String(id))]; };
    const dayIn = (name, label, v, more = '') => `<label class="field">${label}<input type="date" name="${name}" value="${esc(C.dayOf(v))}" ${more}></label>`;
    const lotsIn = p => `<label class="field">About how many lots<input type="text" inputmode="numeric" name="estLots" value="${esc(p.estLots)}"></label>`;
    // What's in the office already, so a photo day isn't booked on top of a full one.
    function busy(form, data, id) {
      const say = () => {
        const d = form.photoDate.value, x = d && shifts(data, '0000-01-01', id).find(y => y.day === d), week = weekSays(data, d, id), box = form.querySelector('[data-busy]');
        box.textContent = !d ? 'No photo day yet. You can set it once the items are sorted.' : [form.bringDay && d === form.bringDay.value && 'That’s the day the items arrive, so leave time to sort them first.', form.sortDay && form.sortDay.value > d && 'That’s before the items are due to be sorted.',x && x.list.length ? `Also that day: ${x.list.map(y => y.name + (y.estLots ? `, about ${y.estLots} lots` : '')).join('; ')}.` : 'Nobody else is planned for photos that day.', week].filter(Boolean).join(' ');
        box.className = week.startsWith('That makes') ? 'warnbox' : 'meta';
      };
      ['photoDate', 'sortDay', 'bringDay'].forEach(f => form[f] && form[f].addEventListener('change', say)); say(); return say;
    }
    const plusWork = d => { let x = plus(d, 1); while (new Date(x + 'T12:00:00').getDay() % 6 === 0) x = plus(x, 1); return x; }; // the next weekday
    const nextShift = (data, from, but) => (shifts(data, from, but)[0] || {}).day || '';
    // Booking the drop-off plans what comes after it: time to sort on the next weekday, then the first photo shift after that.
    async function book(id) {
      const [data, p] = await one(id), we = p.bringBy === 'pickup', next = auctionOf(p, data) || nextOpen(data, today()), word = we ? 'pickup' : 'drop-off', set = f => C.isDay(C.dayOf(p[f])), shiftAfter = d => { const x = shifts(data, d, id).find(y => y.planned || y.list.length); return x ? x.day : ''; };
      const first = set('bringDay') ? C.dayOf(p.bringDay) : '', sortOn = set('sortDay') ? C.dayOf(p.sortDay) : first && plusWork(first), choicesOf = () => shifts(data, plus(form.bringDay.value || today(), 1), id).slice(0, 4);
      const bg = popup(`Book ${esc(p.name)}’s ${word}`, `<div class="grid"><label class="field">How the items get here<select name="bringBy"><option value="">They drop off</option><option value="pickup" ${we ? 'selected' : ''}>We pick up</option></select></label>${lotsIn(p)}${dayIn('bringDay', 'Day the items arrive', first, 'required')}${dayIn('sortDay', 'Time to sort them', sortOn)}${dayIn('photoDate', 'Photo day, if it’s set', set('photoDate') ? p.photoDate : first && shiftAfter(sortOn))}
        <label class="field">Auction<select name="batch">${choices(data, p).map(([k, v]) => `<option value="${esc(k)}" ${next && String(next.auctionId) === String(k) ? 'selected' : ''}>${esc(v)}</option>`).join('')}</select></label></div><div data-shifts></div><p class="meta" style="margin:0" data-busy></p>${contractNeed(p, data, today()) ? `<div class="warnbox">${C.isDay(p.contractDate) ? 'They need to sign a new contract' : 'The contract isn’t signed yet'}. Get it signed before their items go in an auction.</div>` : ''}`, async form => {
        const v = Object.fromEntries(new FormData(form)); if (v.photoDate && v.photoDate < v.bringDay) throw new Error('The photo day is before the items arrive. Check the dates.'); if (v.sortDay && v.sortDay < v.bringDay) throw new Error('Sorting is before the items arrive. Check the dates.');
        if (v.batch !== (p.batch || '')) { const how = await moving(p, v.batch, data); if (!how) throw new Error('Nothing was saved. Choose their auction and press Save again.'); Object.assign(v, how); }
        await put(id, v, 'Booked.');
      });
      const form = bg.querySelector('form'), say = busy(form, data, id), own = { sortDay: set('sortDay'), photoDate: set('photoDate') };
      const offer = () => { const list = choicesOf(); form.querySelector('[data-shifts]').innerHTML = list.length ? `<span>Photo shifts after that day</span><div class="row" style="margin-top:6px">${list.map(x => `<button type="button" class="btn small" data-shift="${x.day}">${day(x.day)}${x.lots ? `, about ${x.lots} lots so far` : ''}</button>`).join('')}</div>` : ''; };
      form.addEventListener('change', e => {
        if (e.target.name === 'sortDay' || e.target.name === 'photoDate') own[e.target.name] = !!e.target.value;
        if (e.target.name === 'bringDay' && e.target.value) { if (!own.sortDay) form.sortDay.value = plusWork(e.target.value); offer(); }
        if ((e.target.name === 'bringDay' || e.target.name === 'sortDay') && form.bringDay.value && !own.photoDate) form.photoDate.value = shiftAfter(form.sortDay.value || plus(form.bringDay.value, 1));
        say();
      });
      bg.addEventListener('click', e => { const b = e.target.closest('[data-shift]'); if (b) { form.photoDate.value = b.dataset.shift; own.photoDate = true; say(); } });
      offer();
    }
    async function shootDay(id) {
      const [data, p] = await one(id), bg = popup(`Photo day for ${esc(p.name)}`, `<div class="grid">${dayIn('photoDate', 'Photo day', C.dayOf(p.photoDate) || nextShift(data, today(), id) || today(), 'required')}${lotsIn(p)}</div><p class="meta" style="margin:0" data-busy></p>`, form => put(id, Object.fromEntries(new FormData(form))));
      busy(bg.querySelector('form'), data, id);
    }
    async function plan() {
      const data = ov || await get();
      popup('Plan an auction', `<p class="sub">It lives here until it’s set up in BidPath. Link it then, and the consignors, notes and fees come along.</p>
        <label class="field">Name<input type="text" name="name" required placeholder="e.g. January Consignment #1" autocomplete="off"></label>
        <div class="grid"><label class="field">Goes live<input type="date" name="liveDate"></label><label class="field">Closes<input type="date" name="closePlan"></label><label class="field">Pickup<input type="date" name="pickupDate"></label></div>
        <p class="meta">Left blank, pickup is 2 business days after the close.</p>${picks(free(data), data)}`, async form => {
        const v = Object.fromEntries(new FormData(form)), ids = [...form.querySelectorAll('[name=pick]:checked')].map(x => x.value);
        if (v.liveDate && v.closePlan && v.closePlan < v.liveDate) throw new Error('It closes before it goes live. Check the dates.');
        const r = await api('/create', { name: v.name.trim(), type: 'consignment', stage: 'prep', liveDate: v.liveDate, closePlan: v.closePlan, pickupDate: v.pickupDate });
        await move(ids, r.id); ov = null; toast('Auction planned.'); location.hash = '#card/' + r.id;
      });
    }
    async function addTo(id) {
      const data = ov || await get();
      popup('Add consignors', picks(free(data), data), async form => { await move([...form.querySelectorAll('[name=pick]:checked')].map(x => x.value), id); ov = null; toast('Saved.'); T.redraw(); });
    }

    // Moving someone out of an auction that's already in BidPath. The lots don't move by themselves, so it says so first, and stays on
    // the to-do list until somebody says the lots are out. Gives back what to save, or nothing if they changed their mind.
    function moving(p, to, data) {
      const from = auctionOf(p, data), keep = String(p.movedFrom || '') === String(to) ? { movedFrom: '' } : {};
      if (!from || String(from.auctionId) === String(to) || /^P/.test(from.auctionId)) return Promise.resolve(keep);
      const next = data.Sales.find(s => String(s.auctionId) === String(to)), live = C.phaseOf(from) === 'live', has = payeeOf(p, from, data);
      return new Promise(done => {
        const bg = popup(`Move ${esc(p.name)} ${next ? `to ${esc(next.name)}` : `out of ${esc(from.name)}`}?`, `<p style="margin:0">${has ? `Their lots are already in ${esc(from.name)} in BidPath` : `${esc(from.name)} is already set up in BidPath`}${live ? ', and it’s live now' : ''}. This changes the plan here, but it doesn’t move any lots in BidPath.</p><p style="margin:0">${live ? 'Bidders may have already bid on them. ' : ''}If the lots stay there, they’ll sell in ${esc(from.name)}. It stays on the Needs attention list until you mark the lots as taken out.</p>`, async () => done({ movedFrom: from.auctionId }), 'Move them');
        bg.addEventListener('click', () => setTimeout(() => { if (!bg.isConnected) done(null); }, 0));
      });
    }

    // ----- saving -----
    async function put(id, row, said) {
      const S = T.current(); if (row.photoStatus !== undefined) row.photoDoneOn = row.photoStatus === 'done' ? today() : '';
      await save('Sales', [{ auctionId: id, ...row }]);
      if (S && S.id === String(id)) Object.assign(S.data.Sales[0], row);
      const o = ov && ov.Sales.find(x => String(x.auctionId) === String(id)); if (o) Object.assign(o, row);
      toast(said || 'Saved.'); T.redraw();
    }
    app.addEventListener('change', async e => {
      if (e.target.id === 'cg-file') return addPics(e.target);
      const el = e.target.closest('[data-cf]'); if (!el) return;
      const f = el.dataset.cf, id = el.dataset.cid, p = ov && ov.Sales.find(x => String(x.auctionId) === id), was = p ? p[f] || '' : '';
      let v = el.value.trim(); if (f === 'pickupFee') v = v.replace(/[$,]/g, '');
      const how = f === 'batch' && p ? await moving(p, v, ov) : {}; if (!how) { el.value = was; window.SaveNote && window.SaveNote.draw(); return; }
      try { await put(id, { [f]: v, ...how }, f === 'batch' ? v ? 'Moved.' : 'Taken out of the auction.' : ''); } catch (err) { if (el.tagName === 'SELECT') el.value = was; toast(err.message, true); }
    });
    app.addEventListener('submit', async e => {
      if (e.target.id === 'cg-in') { e.preventDefault(); try { await saveCheckIn(e.target); } catch (err) { toast(err.message, true); } return; }
      if (e.target.id !== 'cg-details') return; e.preventDefault();
      const o = read(e.target); if (o.payChoice !== undefined) { if (o.payChoice === (T.current().data.Sales[0].payChoice || '')) delete o.payChoice; else Object.assign(o, { payChoiceBy: T.me(), payChoiceAt: new Date().toISOString() }); }
      try { await put(T.current().id, o); } catch (err) { toast(err.message, true); }
    });
    app.addEventListener('click', async e => {
      const b = e.target.closest('[data-act^="cg-"]'); if (!b) return; const act = b.dataset.act, id = b.dataset.id, S = T.current();
      try {
        if (act === 'cg-book') return await book(id);
        if (act === 'cg-in') { location.hash = '#checkin/' + id; return; }
        if (act === 'cg-arrive') return await arrive();
        if (act === 'cg-line-add') { const box = document.getElementById('cg-lines'), last = box.querySelector('.cg-line:last-child [data-k=where]'); box.insertAdjacentHTML('beforeend', line({}, last ? last.value.trim() : '')); box.lastElementChild.querySelector('input').focus(); return; }
        if (act === 'cg-line-out') { const d = b.closest('.cg-line'), form = b.closest('form'); if (form.querySelectorAll('.cg-line').length > 1) { d.remove(); form.dataset.cut = 1; } else d.querySelectorAll('input').forEach(f => { f.value = ''; }); form.dispatchEvent(new Event('input', { bubbles: true })); return; }
        if (act === 'cg-pic') { const bg = document.createElement('div'); bg.className = 'modal-bg'; bg.innerHTML = '<div class="modal" role="dialog" aria-modal="true" aria-label="Drop-off photo" style="max-width:900px"><p class="meta">Loading the photo…</p><div class="row"><button class="btn" type="button" data-close>Close</button></div></div>'; document.body.appendChild(bg); bg.addEventListener('click', x => { if (x.target === bg || x.target.closest('[data-close]')) bg.remove(); }); bg.querySelector('button').focus(); try { const r = await api('/picture/' + id); bg.querySelector('p').outerHTML = `<img src="data:image/jpeg;base64,${esc(r.data)}" alt="Drop-off photo" style="width:100%;max-height:72vh;object-fit:contain;border-radius:10px">`; } catch (err) { bg.remove(); throw err; } return; }
        if (act === 'cg-pic-out') { b.disabled = true; await api('/picture-remove', { id }); b.closest('figure').remove(); toast('Photo removed.'); return; }
        if (act === 'cg-shoot') return await shootDay(id);
        if (act === 'cg-shot') { b.disabled = true; return await put(id, { photoStatus: 'done' }, 'Photos and cataloging completed.'); }
        if (act === 'cg-sort') return await sortIt(id);
        if (act === 'cg-grace') return await grace();
        if (act === 'cg-fee-off') return takeOff(S.data.Sales[0]);
        if (act === 'cg-fee-on') { b.disabled = true; return await lotFee({ who: S.id, clear: true }, 'The lot fee is back on.'); }
        if (act === 'cg-fee-add') return addFee(S.data.Sales[0]);
        if (act === 'cg-fee-out') { b.disabled = true; await api('/remove', { tab: 'Fees', row: { id } }); S.data.Fees = S.data.Fees.filter(f => f.id !== id); if (ov) ov.Fees = (ov.Fees || []).filter(f => f.id !== id); toast('Fee removed.'); return T.redraw(); }
        if (act === 'cg-fees-move') { b.disabled = true; return await lotFee({ who: S.id }, 'On their payout.'); }
        if (act === 'cg-shift') return await addShift();
        if (act === 'cg-shift-out') { b.disabled = true; return await setShift(id, false); }
        if (act === 'cg-moved') { b.disabled = true; return await put(S.id, { movedFrom: '' }, 'Marked as done.'); }
        if (act === 'cg-all') { all = true; return board(true); }
        if (act === 'cg-new') return await newPerson();
        if (act === 'cg-again') return await newPerson(S.data.Sales[0]);
        if (act === 'cg-plan') return await plan();
        if (act === 'cg-add-to') return await addTo(id);
        b.disabled = true;
        if (act === 'cg-today') return await put(id, { [b.dataset.f]: today() });
        if (act === 'cg-back') return await put(id, { stage: 'estimate' }, 'They’re back.');
        if (act === 'cg-delete') { await put(S.id, { stage: 'lost', batch: '' }, 'Deleted. You can put them back from the bottom of the Consignment page.'); location.hash = '#consignment'; return; }
        if (act === 'cg-fee') { // the id is made from their record, so tapping twice can't charge it twice
          const p = S.data.Sales[0], a = auctionOf(p, ov), x = payeeOf(p, a, ov), fee = { id: 'pickup-' + p.auctionId, auctionId: a.auctionId, payeeKey: x.payeeKey, kind: 'other', label: 'Pickup fee', amount: Number(p.pickupFee), note: 'Agreed when they consigned', status: 'open', addedBy: T.me(), addedAt: new Date().toISOString() };
          await save('Fees', [fee]); ov.Fees.push(fee); toast('On their payout. It still gets checked with the other fees.'); T.redraw();
        }
      } catch (err) { b.disabled = false; toast(err.message, true); }
    });
    return { board, person, checkIn, list, onAuction, clear: () => { ov = null; Object.keys(lists).forEach(k => delete lists[k]); } };
  }
  window.Consignment = { page, isPerson, isAuction, isOne, toDo, stepOf, lanes, pace, shifts, contractNeed, people, auctions, STEPS, FEES, feeName };
})();
