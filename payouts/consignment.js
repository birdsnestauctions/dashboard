/* The Consignment tab. A consignor starts as a record of their own, like a quote, and gets put in a consignment auction.
   Everything after that stays here too. Payout math, fees, results emails and the check steps are the tool's own, not a second copy.
   A consignor is a Sales row with type consignment and stage estimate. The auction is a Sales row like any other sale, and
   a consignor's "batch" is the id of the auction their items are going in. */
(function () {
  'use strict';
  const C = window.Scorecard, DAY = 86400000, STAFF_CAP = 50; // staff items allowed in one consignment auction, from January 2027
  const STEPS = {
    contract: ['Need a contract', 'New, or not signed yet'], dropoff: ['Not in the office', 'Signed, waiting for their items'],
    photos: ['Photos and cataloging', 'In the office, not finished'], ready: ['Need an auction', 'Cataloged, not in an auction yet'],
    auction: ['In an auction', 'Cataloged and waiting to close'], payout: ['Waiting for payout', 'The auction is over'], done: ['Finished', ''],
  };
  const SHOWN = Object.keys(STEPS).filter(k => k !== 'done');
  const PHOTOS = { '': 'Not started', started: 'Started', done: 'Completed' }, UNSOLD = { '': 'Not decided', return: 'Give back to them', relist: 'Put in a later auction', donate: 'Donate' };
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
  function stepOf(p, data) {
    const a = auctionOf(p, data);
    if (over(a)) { const x = payeeOf(p, a, data); return C.phaseOf(a) === 'paid' || (x && x.paidAt) ? 'done' : 'payout'; }
    if (a && C.phaseOf(a) === 'live') return 'auction';
    if (!C.isDay(p.contractDate)) return 'contract';
    if (!here(p)) return 'dropoff';
    if (p.photoStatus !== 'done') return 'photos';
    return a ? 'auction' : 'ready';
  }
  const people = data => data.Sales.filter(s => isPerson(s) && s.stage !== 'lost');
  const auctions = data => data.Sales.filter(isAuction);
  const inIt = (a, data) => people(data).filter(p => String(p.batch) === String(a.auctionId));
  const finished = (p, data) => stepOf(p, data) === 'done' && (!!p.unsoldDone || !auctionOf(p, data));
  const plus = (d, n) => { const x = new Date(d + 'T12:00:00'); x.setDate(x.getDate() + n); return C.isoDay(x); };
  const ago = (d, t) => Math.round((Date.parse(t) - Date.parse(C.dayOf(d))) / DAY);

  // What to do next, most urgent first. The auction's own questions (fees, late payouts, linking) come from the tool's list.
  function toDo(data, weekday, today) {
    const t = today || C.isoDay(new Date()), out = [], add = (rank, s, text, fix, to) => out.push({ rank, s, text, fix, to: to || '#card/' + s.auctionId });
    people(data).forEach(p => {
      const a = auctionOf(p, data), k = stepOf(p, data), signed = C.isDay(p.contractDate), live = a && C.dayOf(a.liveDate), name = a && a.name;
      if (over(a)) {
        const x = payeeOf(p, a, data), fee = Number(p.pickupFee) || 0;
        if (!x && payeesOn(a, data).length) add(2, p, 'None of the lots on their auction match this email or Consignor #', 'Check it');
        else if (x && !x.paidAt && fee && !(data.Fees || []).some(f => f.id === 'pickup-' + p.auctionId)) add(1, p, `The $${fee} pickup fee isn’t on their payout yet`, 'Add it');
        if (!p.unsoldDone && C.isDay(C.pickupDay(a)) && C.pickupDay(a) < t) add(p.unsoldPlan ? 3 : 4, p, p.unsoldPlan ? `Anything that didn’t sell: ${UNSOLD[p.unsoldPlan].toLowerCase()}` : 'Decide what happens to anything that didn’t sell');
        return;
      }
      if (!signed && a && C.phaseOf(a) === 'live') return add(0, p, 'Their items are in a live auction, but there’s no signed contract');
      if (!signed && here(p)) return add(1, p, 'Their items are here, but the contract isn’t signed');
      if (!signed) { const n = ago(p.createdAt, t); if (n >= C.SIGN_DAYS) add(3, p, `The contract hasn’t been signed after ${n} days. Follow up`); return; }
      if (!C.isDay(p.accountOn)) add(3, p, 'Set up their BidPath account and send them the login');
      if (k === 'dropoff') {
        const by = p.bringBy === 'pickup' ? 'Our pickup' : 'Their drop-off', d = C.dayOf(p.bringDay);
        if (!C.isDay(d)) add(3, p, p.bringBy === 'pickup' ? 'Set a day for us to pick up their items' : 'Set a drop-off day');
        else if (d < t) add(1, p, `${by} was ${weekday(d)}. Check the items in, or change the day`);
      }
      if (['dropoff', 'photos'].includes(k) && C.isDay(live) && live >= t && live <= plus(t, 3)) add(0.5, p, `${name} goes live ${live === t ? 'today' : weekday(live)}, and their items ${k === 'photos' ? 'aren’t all photographed and cataloged' : 'aren’t in the office'}`);
      if (here(p) && !p.clientEmail) add(3, p, 'There’s no email address, so they can’t be sent their results');
    });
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
    let ov = null, view = '', all = false;
    const day = d => C.isDay(C.dayOf(d)) ? weekday(C.dayOf(d)) : '', get = async () => (ov = await api('/overview'));
    const chip = (k, data, p) => { const x = k === 'payout' || k === 'done' ? payeeOf(p, auctionOf(p, data), data) : null; return `<span class="chip ${k === 'done' ? 'ok' : k === 'contract' ? 'warn' : 'plain'}">${esc(k === 'done' && x && x.paidAt ? 'Paid' : STEPS[k][0])}</span>`; };
    const sel = (f, id, now, opts, label) => `<select data-cf="${f}" data-cid="${esc(id)}" aria-label="${esc(label)}">${opts.map(([k, v]) => `<option value="${esc(k)}" ${String(k) === String(now || '') ? 'selected' : ''}>${esc(v)}</option>`).join('')}</select>`;
    const open = data => auctions(data).filter(a => !over(a)).sort((x, y) => (C.closeDay(x) || '9999').localeCompare(C.closeDay(y) || '9999'));
    const choices = (data, p) => { const now = auctionOf(p, data); return [['', 'Not chosen yet'], ...(now && over(now) ? [now] : []).concat(open(data)).map(a => [a.auctionId, a.name + (C.closeDay(a) ? `, closes ${day(C.closeDay(a))}` : '')])]; };
    const hay = p => esc([p.name, p.clientName, p.consignorNo, p.clientEmail, p.clientPhone, String(p.clientPhone || '').replace(/\D/g, ''), p.address, p.statusNote].filter(Boolean).join(' ').toLowerCase());

    // One consignor on one line, with the same things Sue's sheet keeps: in the office or not, photos and cataloging, lots, notes.
    function personRow(p, data, moving) {
      const k = stepOf(p, data), a = auctionOf(p, data), x = over(a) ? payeeOf(p, a, data) : null, id = esc(p.auctionId);
      const where = here(p) ? `In the office${p.shelf ? `<div class="meta">${esc(p.shelf)}</div>` : ''}` : `<span class="meta">${C.isDay(p.bringDay) ? `${p.bringBy === 'pickup' ? 'We pick up' : 'Drop-off'} ${day(p.bringDay)}` : 'Not here yet'}</span>`;
      return `<tr data-hay="${hay(p)}"><td><a href="#card/${id}"><b>${esc(p.name)}</b></a>${p.consignorNo ? ` <span class="meta">${esc(p.consignorNo)}</span>` : ''}${p.staffItems === 'yes' ? ' <span class="chip plain">Staff</span>' : ''}<div>${chip(k, data, p)}</div></td>
        <td>${over(a) ? (x ? `<a href="#sale/${esc(a.auctionId)}/${encodeURIComponent(x.payeeKey)}">${T.money(x.payout)}</a>` : '<span class="meta">No lots matched</span>') : where}</td>
        <td>${over(a) ? `<span class="meta">${esc(p.unsoldDone ? 'Unsold items done' : 'Unsold: ' + UNSOLD[p.unsoldPlan || ''].toLowerCase())}</span>` : sel('photoStatus', p.auctionId, p.photoStatus, Object.entries(PHOTOS), `Photos and cataloging for ${p.name}`)}</td>
        <td class="r">${esc(p.estLots || '—')}</td>${moving ? `<td>${sel('batch', p.auctionId, p.batch, choices(data, p), `Auction for ${p.name}`)}</td>` : ''}<td class="cg-note">${esc(p.statusNote)}</td></tr>`;
    }
    const table = (list, data, o = {}) => list.length ? `<div class="tbl"><table class="cg"><thead><tr><th>Consignor</th><th>${o.over ? 'Payout' : 'Where it is'}</th><th>${o.over ? 'Unsold items' : 'Photos and cataloging'}</th><th class="r">Lots</th>${o.moving ? '<th>Auction</th>' : ''}<th>Notes</th></tr></thead><tbody>${list.map(p => personRow(p, data, o.moving)).join('')}</tbody></table></div>` : `<p class="empty">${o.none || 'Nobody yet.'}</p>`;
    const byName = l => l.slice().sort((x, y) => String(x.name).localeCompare(String(y.name)));

    function auctionHtml(a, data, whole) {
      const list = byName(inIt(a, data)), done = over(a), ph = C.phaseOf(a), lots = list.reduce((n, p) => n + count(p.estLots), 0), ready = list.filter(p => p.photoStatus === 'done').length, staff = list.filter(p => p.staffItems === 'yes').reduce((n, p) => n + count(p.estLots), 0);
      const extra = done || ph === 'live' ? payeesOn(a, data).filter(x => !list.some(p => payeeOf(p, a, data) === x)) : [];
      const facts = [`${list.length} consignor${list.length === 1 ? '' : 's'}`, lots && `about ${lots} lots`, list.length && !done && `${ready} of ${list.length} cataloged`].filter(Boolean).join(', ');
      return `<section class="panel" data-group ${whole ? 'data-keep' : ''}><div class="head"><div>${whole ? '<h2 style="margin:0">Consignors</h2>' : `<h2 style="margin:0"><a href="#card/${esc(a.auctionId)}">${esc(a.name)}</a></h2>`}<div class="meta">${facts}</div></div>
        <div class="row" style="align-items:center">${done ? '<span class="chip plain">Closed</span>' : ph === 'live' ? '<span class="chip ok">Live now</span>' : /^P/.test(a.auctionId) ? `<a class="btn small" href="#sale/${esc(a.auctionId)}">Link it to BidPath</a>` : '<span class="chip plain">In BidPath</span>'}${done ? '' : `<button class="btn small" data-act="cg-add-to" data-id="${esc(a.auctionId)}">Add consignors</button>`}</div></div>
        ${whole ? '' : `<div class="cg-dates">${[['Goes live', a.liveDate], ['Closes', C.closeDay(a)], ['Pickup', C.pickupDay(a)]].map(([t, d]) => `<div><span class="label">${t}</span><b>${day(d) || '<span class="meta">Not set</span>'}</b></div>`).join('')}${done ? '' : `<div><span class="label">Staff items</span><b class="${staff > STAFF_CAP ? 'short' : ''}">${staff} of ${STAFF_CAP}</b></div>`}</div>`}
        ${table(list, data, { over: done, moving: !done && whole, none: 'Nobody has been added yet.' })}
        ${extra.length ? `<p class="meta" style="margin:10px 0 0">Also on this auction in BidPath, with no record here: ${extra.map(x => done ? `<a href="#sale/${esc(a.auctionId)}/${encodeURIComponent(x.payeeKey)}">${esc(x.name || x.payeeKey)}</a>` : esc(x.name || x.payeeKey)).join(', ')}.</p>` : ''}</section>`;
    }

    async function board(keep) {
      if (!keep || !ov) loading('Loading consignment…');
      let data, asks; try { [data, asks] = await Promise.all([get(), api('/decisions').catch(e => { if (e.status === 401) throw e; return null; })]); } catch (e) { return fail(e); }
      const t = today(), ps = people(data), going = ps.filter(p => !finished(p, data)), at = k => going.filter(p => stepOf(p, data) === k);
      const wait = byName(going.filter(p => !auctionOf(p, data))), pay = auctions(data).filter(a => C.phaseOf(a) === 'payout'), past = auctions(data).filter(a => C.phaseOf(a) === 'paid').sort((x, y) => String(C.closeDay(y)).localeCompare(String(C.closeDay(x)))), gone = data.Sales.filter(s => isPerson(s) && s.stage === 'lost');
      const todo = [...T.saleToDo({ ...data, Sales: data.Sales.filter(isOne) }), ...toDo(data, weekday, t)].sort((x, y) => x.rank - y.rank), shown = all ? todo : todo.slice(0, 6);
      const soon = [...going.filter(p => !here(p) && !over(auctionOf(p, data))).map(p => [C.dayOf(p.bringDay), p.bringBy === 'pickup' ? 'We pick up items' : 'Drop-off', p]), ...auctions(data).flatMap(a => [[C.dayOf(a.liveDate), 'Goes live', a], [C.closeDay(a), 'Closes', a], [C.pickupDay(a), 'Pickup', a]])].filter(([d]) => C.isDay(d) && d >= t && d <= plus(t, 14)).sort((x, y) => x[0].localeCompare(y[0]));
      const main = view ? `<section class="panel" data-group><div class="head"><h2 style="margin:0">${STEPS[view][0]} (${at(view).length})</h2><button class="btn small" data-act="cg-view" data-id="">Show everything</button></div>${table(byName(at(view)), data, { moving: view !== 'payout', over: view === 'payout', none: 'Nobody at this step.' })}</section>`
        : `${open(data).map(a => auctionHtml(a, data)).join('') || '<section class="panel"><h2>Auctions</h2><p class="empty">No consignment auction is planned yet.</p></section>'}
          <section class="panel" data-group><h2>Not in an auction yet</h2>${table(wait, data, { moving: true, none: 'Everyone is in an auction.' })}</section>
          ${pay.map(a => auctionHtml(a, data)).join('')}`;
      app.innerHTML = nav() + `<div class="wrap">
        <div class="head"><div><h1>Consignment</h1><div class="sub">Every consignor and consignment auction, from the first call to the check.</div></div><div class="row"><button class="btn primary" data-act="cg-new">New consignor</button><button class="btn" data-act="cg-plan">Plan an auction</button></div></div>
        <section class="stats cg-steps" aria-label="Consignors at each step">${SHOWN.map(k => `<button class="stat" type="button" data-act="cg-view" data-id="${view === k ? '' : k}" aria-pressed="${view === k}"><span class="label">${STEPS[k][0]}</span><span class="v">${at(k).length}</span><span class="n">${STEPS[k][1]}</span></button>`).join('')}</section>
        <div class="two"><section class="panel" id="todo"><h2>Needs attention</h2>${shown.map(x => `<a class="todo" href="${esc(x.to)}"><b>${esc(x.s.name)}</b><span class="${x.rank < 2 ? 'late' : ''}">${esc(x.text)}</span>${x.fix ? `<span class="btn small">${esc(x.fix)}</span>` : ''}</a>`).join('') || '<p class="empty">Nothing right now.</p>'}${todo.length > shown.length ? `<button class="btn small" data-act="cg-all" style="margin-top:10px">Show ${todo.length - shown.length} more</button>` : ''}</section>
          <section class="panel" id="cg-soon"><h2>Next 14 days</h2>${soon.map(([d, what, s]) => `<a class="todo" href="#card/${esc(s.auctionId)}"><b>${weekday(d)}</b><span>${what}, ${esc(s.name)}</span></a>`).join('') || '<p class="empty">Nothing scheduled.</p>'}</section></div>
        <label class="field" for="card-q">Find a consignor<input type="text" id="card-q" placeholder="Name, Consignor #, email or phone" autocomplete="off" style="font-size:16px;padding:11px 12px"></label>
        <p class="meta" id="card-none" hidden>Nobody matches that.</p>
        ${main}
        ${pay.length ? `${T.decisions((asks || []).filter(d => pay.some(a => String(a.auctionId) === String(d.auctionId))))}<section class="panel" style="padding:12px 0 0"><h2 style="padding:0 16px">Consignment payouts</h2>${T.payoutTable(data, pay).html}</section>` : ''}
        ${past.length || ps.some(p => finished(p, data)) ? `<details class="panel fold" id="closed-list" data-group><summary>Finished (${past.length} auction${past.length === 1 ? '' : 's'})</summary><div>${past.map(a => `<div class="fee-line" data-hay="${esc([a.name, ...payeesOn(a, data).map(x => `${x.name} ${x.email} ${x.payeeKey}`)].join(' ').toLowerCase())}"><div><a href="#card/${esc(a.auctionId)}"><b>${esc(a.name)}</b></a><div class="meta">Closed ${day(C.closeDay(a))}, ${payeesOn(a, data).length} consignors</div></div><b>${T.money(a.soldTotal)}</b></div>`).join('')}${table(byName(ps.filter(p => finished(p, data))), data, { over: true, none: ' ' })}</div></details>` : ''}
        ${gone.length ? `<details class="panel fold"><summary>Deleted consignors (${gone.length})</summary><div>${gone.map(p => `<div class="fee-line"><div><b>${esc(p.name)}</b></div><button class="btn small" data-act="cg-back" data-id="${esc(p.auctionId)}">Put them back</button></div>`).join('')}</div></details>` : ''}</div>`;
    }

    // ----- one consignor -----
    const dateBox = (f, p, label) => `<label class="field">${label}<span class="row" style="flex-wrap:nowrap;align-items:center"><input type="date" data-cf="${f}" data-cid="${esc(p.auctionId)}" value="${esc(C.dayOf(p[f]))}">${C.isDay(p[f]) ? '' : `<button type="button" class="btn small" data-act="cg-today" data-f="${f}" data-id="${esc(p.auctionId)}">Today</button>`}</span></label>`;
    const textBox = (f, p, label, more = '') => `<label class="field">${label}<input type="text" data-cf="${f}" data-cid="${esc(p.auctionId)}" value="${esc(p[f])}" ${more}></label>`;
    async function person(S, keep) {
      const p = S.data.Sales[0], id = S.id; if (!keep || !ov) { loading('Loading consignor…'); try { await get(); } catch (e) { return fail(e); } }
      if (T.current() !== S) return;
      ov.Sales = [...ov.Sales.filter(x => String(x.auctionId) !== id), p]; // what's just been saved
      const data = ov, k = stepOf(p, data), a = auctionOf(p, data), x = payeeOf(p, a, data), at = Object.keys(STEPS).indexOf(k), lost = p.stage === 'lost', fee = Number(p.pickupFee) || 0;
      const same = data.Sales.filter(s => isPerson(s) && s.stage !== 'lost' && String(s.auctionId) !== id && ((p.clientEmail && low(s.clientEmail) === low(p.clientEmail)) || low(s.name) === low(p.name)));
      const older = p.clientEmail ? (data.Payees || []).filter(y => (low(y.email) === low(p.clientEmail) || low(y.payeeKey) === low(p.clientEmail)) && y !== x).map(y => [y, data.Sales.find(s => String(s.auctionId) === String(y.auctionId))]).filter(([, s]) => s && isAuction(s)) : [];
      const li = (done, title, body) => `<li class="${done ? 'on' : ''}"><b>${done ? '<span class="cg-tick" aria-hidden="true">✓</span>' : ''}${title}</b>${body}</li>`;
      const tel = String(p.clientPhone || '').replace(/[^\d+]/g, ''), next = toDo({ ...data, Sales: [p, ...auctions(data)] }, weekday, today()).filter(y => y.s === p);
      app.innerHTML = nav() + `<div class="wrap">
        <div><a href="#consignment" class="meta">← Consignment</a><div class="head"><div><h1>${esc(p.name)}</h1><div class="sub">${esc([p.consignorNo && 'Consignor # ' + p.consignorNo, p.staffItems === 'yes' && 'Staff', a && a.name].filter(Boolean).join(' · ')) || 'Consignor'}</div></div><div class="row">${lost ? '' : '<button class="btn" data-act="cg-again">Consigning again</button>'}</div></div>
        ${lost ? '' : `<div class="bar-row"><div class="track-bar" aria-hidden="true">${SHOWN.map((q, i) => `<i class="${i < at ? 'on' : i === at ? 'now' : ''}"></i>`).join('')}</div><div class="meta">Now: <b>${STEPS[k][0]}</b></div></div>`}</div>
        ${lost ? `<div class="warnbox head" style="align-items:center"><span>This consignor was deleted.</span><button class="btn small" data-act="cg-back" data-id="${esc(id)}">Put them back</button></div>` : ''}
        ${next.map(y => `<div class="warnbox">${esc(y.text)}.${y.fix === 'Add it' ? ' <button class="btn small" data-act="cg-fee">Add it to the payout</button>' : y.fix === 'Check it' ? ` <a class="btn small" href="#sale/${esc(a.auctionId)}">See who’s on the auction</a>` : ''}</div>`).join('')}
        <div class="top-two"><section class="panel"><h2>Steps</h2><ol class="news cg-list">
          ${li(C.isDay(p.contractDate), 'Contract signed', `<div class="row">${dateBox('contractDate', p, 'Signed on')}</div><p class="meta">Their items can’t go in an auction until it’s signed.</p>`)}
          ${li(C.isDay(p.accountOn), 'BidPath account', `<div class="row">${dateBox('accountOn', p, 'Set up, marked as a consignor, and login sent')}</div>`)}
          ${li(here(p), 'Getting the items here', `<div class="row"><label class="field">How${sel('bringBy', id, p.bringBy, [['', 'They drop off'], ['pickup', 'We pick up']], 'How the items get here')}</label>${dateBox('bringDay', p, p.bringBy === 'pickup' ? 'Pickup day' : 'Drop-off day').replace(/<button.*?<\/button>/, '')}${p.bringBy === 'pickup' ? textBox('pickupFee', p, 'Pickup fee', 'inputmode="decimal" placeholder="0" style="width:90px"') : ''}</div>
            <div class="row">${dateBox('receivedOn', p, 'Checked in on')}${textBox('estLots', p, 'About how many lots', 'inputmode="numeric" style="width:90px"')}${textBox('shelf', p, 'Shelf or bin', 'style="width:130px"')}</div>`)}
          ${li(p.photoStatus === 'done', 'Photos and cataloging', `<div class="row">${sel('photoStatus', id, p.photoStatus, Object.entries(PHOTOS), 'Photos and cataloging')}</div>`)}
          ${li(!!a, 'Auction', `<div class="row">${over(a) ? `<b>${esc(a.name)}</b>` : sel('batch', id, p.batch, choices(data, p), 'Auction')}${a ? `<a class="btn small" href="#card/${esc(a.auctionId)}">Open the auction</a>` : '<button class="btn small" data-act="cg-plan">Plan an auction</button>'}</div>`)}
          ${li(!!(x && x.paidAt), 'Payout', over(a) ? x ? `<div class="row" style="align-items:center"><span>${T.money(x.payout)}, ${esc(x.paidAt ? 'paid ' + stampAt(x.paidAt) : T.payStep(x))}</span><a class="btn small" href="#sale/${esc(a.auctionId)}/${encodeURIComponent(x.payeeKey)}">Open their payout</a></div>` : '<p class="meta">None of the lots match them yet.</p>' : `<p class="meta">Starts after the auction closes.${fee ? ` The $${esc(fee)} pickup fee comes out of it.` : ''}</p>`)}
          ${li(!!p.unsoldDone, 'Anything that didn’t sell', `<div class="row"><label class="field">Plan${sel('unsoldPlan', id, p.unsoldPlan, Object.entries(UNSOLD), 'Plan for unsold items')}</label>${over(a) ? dateBox('unsoldDone', p, 'Taken care of on') : ''}</div>`)}
        </ol></section>
        <div style="display:grid;gap:18px;align-content:start"><section class="panel"><h2>Details</h2>
          <div>${tel ? `<div><a href="tel:${esc(tel)}">${esc(p.clientPhone)}</a></div>` : ''}${p.clientEmail ? `<div style="overflow-wrap:anywhere"><a href="mailto:${esc(p.clientEmail)}">${esc(p.clientEmail)}</a></div>` : ''}${p.address ? `<div>${esc(p.address)}</div>` : ''}${tel || p.clientEmail ? '' : '<p class="meta">No phone or email yet.</p>'}</div>
          <details class="inner" ${tel || p.clientEmail ? '' : 'open'}><summary>Edit details</summary><div>${detailsForm(p)}</div></details></section>
          <section class="panel" id="notes"><h2>Notes</h2>${T.notes()}</section></div></div>
        <div id="follow-up">${T.followUp()}</div>
        ${same.length || older.length ? `<section class="panel"><h2>Other times they’ve consigned</h2>${same.map(s => `<div class="fee-line"><div><a href="#card/${esc(s.auctionId)}"><b>${esc((auctionOf(s, data) || {}).name || 'Not in an auction yet')}</b></a><div class="meta">${s.estLots ? `About ${esc(s.estLots)} lots` : ''}</div></div>${chip(stepOf(s, data), data, s)}</div>`).join('')}${older.filter(([y]) => !same.some(s => payeeOf(s, auctionOf(s, data), data) === y)).map(([y, s]) => `<div class="fee-line"><div><a href="#sale/${esc(s.auctionId)}/${encodeURIComponent(y.payeeKey)}"><b>${esc(s.name)}</b></a><div class="meta">${y.paidAt || s.stage === 'paid' ? 'Paid' : over(s) ? 'Not paid yet' : 'Still open'}</div></div><b>${T.money(y.payout)}</b></div>`).join('')}</section>` : ''}
        ${lost || over(a) ? '' : '<div><button class="btn small" data-act="cg-delete">Delete this consignor</button></div>'}</div>`;
      T.after();
    }
    const F = [['name', 'Name', 'text', 'required'], ['clientPhone', 'Phone', 'tel'], ['clientEmail', 'Email of the person who signed', 'email'], ['address', 'Address', 'text'], ['consignorNo', 'Consignor # (their initials)', 'text'], ['statusNote', 'Short note for the list', 'text']];
    const detailsForm = p => `<form id="cg-details" style="display:grid;gap:12px"><div class="grid">${F.map(([f, l, ty, more]) => `<label class="field">${l}<input type="${ty}" name="${f}" value="${esc(p[f])}" ${more || ''} autocomplete="off"></label>`).join('')}</div><label class="tick"><input type="checkbox" name="staffItems" ${p.staffItems === 'yes' ? 'checked' : ''}> These are staff items</label><div><button class="btn primary" type="submit">Save details</button></div></form>`;
    const read = form => { const o = {}; new FormData(form).forEach((v, k) => { if (k !== 'pick') o[k] = String(v).trim(); }); o.staffItems = form.staffItems && form.staffItems.checked ? 'yes' : ''; o.clientName = o.name; return o; };

    // ----- the consignment part of an auction's own page -----
    async function onAuction(S) {
      if (!ov) await get().catch(() => {}); else get().then(() => fill(S)).catch(() => {});
      fill(S);
    }
    function fill(S) {
      const el = document.getElementById('cg-on'); if (!el || !ov || T.current() !== S || el.contains(document.activeElement)) return;
      const a = S.data.Sales[0]; ov.Sales = [...ov.Sales.filter(x => String(x.auctionId) !== S.id), a];
      el.innerHTML = auctionHtml(a, ov, true) + `<section class="panel"><h2>Getting the word out</h2><div class="grid">${MARKET.map(([f, l]) => dateBox(f, a, l)).join('')}</div></section>`;
    }

    // ----- pop-ups -----
    function popup(title, body, go) {
      const bg = document.createElement('div'); bg.className = 'modal-bg';
      bg.innerHTML = `<div class="modal" role="dialog" aria-modal="true" aria-labelledby="cg-title"><h2 id="cg-title">${title}</h2><form style="display:grid;gap:12px" id="cg-pop">${body}<div class="row"><button class="btn primary" type="submit">Save</button><button class="btn" type="button" data-close>Cancel</button></div></form></div>`;
      document.body.appendChild(bg);
      bg.addEventListener('click', e => { if (e.target === bg || e.target.closest('[data-close]')) bg.remove(); });
      bg.querySelector('form').addEventListener('submit', async e => { e.preventDefault(); const b = bg.querySelector('[type=submit]'); b.disabled = true; try { await go(e.target); bg.remove(); } catch (err) { b.disabled = false; toast(err.message, true); } });
      bg.querySelector('input,select').focus(); return bg;
    }
    const picks = (list, data) => list.length ? `<fieldset class="cg-picks"><legend class="label">Who’s going in it?</legend>${list.map(p => `<label class="tick"><input type="checkbox" name="pick" value="${esc(p.auctionId)}"> <span>${esc(p.name)} <span class="meta">${esc([STEPS[stepOf(p, data)][0].toLowerCase(), p.estLots && `about ${p.estLots} lots`].filter(Boolean).join(', '))}</span></span></label>`).join('')}</fieldset>` : '<p class="meta">Everyone is already in an auction.</p>';
    const free = data => byName(people(data).filter(p => !auctionOf(p, data)));
    const move = (ids, to) => ids.length ? save('Sales', ids.map(id => ({ auctionId: id, batch: to }))) : null;
    async function newPerson(from) {
      const data = ov || await get();
      popup(from ? 'Consigning again' : 'New consignor', `<p class="sub">${from ? 'This starts a new record for their next items. The last one stays as it is.' : 'Start with whatever you know. You can add the rest later.'}</p>
        <div class="grid">${F.map(([f, l, ty, more]) => `<label class="field">${l}<input type="${ty}" name="${f}" value="${from && f !== 'statusNote' ? esc(from[f]) : ''}" ${more || ''} autocomplete="off"></label>`).join('')}<label class="field">About how many lots<input type="text" inputmode="numeric" name="estLots"></label>
        <label class="field">How the items get here<select name="bringBy"><option value="">They drop off</option><option value="pickup">We pick up</option></select></label><label class="field">Day, if it’s set<input type="date" name="bringDay"></label>
        <label class="field">Auction, if you know it<select name="batch"><option value="">Not chosen yet</option>${open(data).map(a => `<option value="${esc(a.auctionId)}">${esc(a.name)}</option>`).join('')}</select></label></div>
        <label class="tick"><input type="checkbox" name="staffItems" ${from && from.staffItems === 'yes' ? 'checked' : ''}> These are staff items</label>`, async form => {
        const r = await api('/create', { ...read(form), type: 'consignment', stage: 'estimate', ...(from ? { accountOn: from.accountOn } : {}) });
        ov = null; toast('Consignor added.'); location.hash = '#card/' + r.id;
      });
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

    // ----- saving -----
    async function put(id, row, said) {
      const S = T.current();
      await save('Sales', [{ auctionId: id, ...row }]);
      if (S && S.id === String(id)) Object.assign(S.data.Sales[0], row);
      const o = ov && ov.Sales.find(x => String(x.auctionId) === String(id)); if (o) Object.assign(o, row);
      toast(said || 'Saved.'); T.redraw();
    }
    app.addEventListener('change', async e => {
      const el = e.target.closest('[data-cf]'); if (!el) return;
      const f = el.dataset.cf, id = el.dataset.cid, p = ov && ov.Sales.find(x => String(x.auctionId) === id), was = p ? p[f] || '' : '';
      let v = el.value.trim(); if (f === 'pickupFee') v = v.replace(/[$,]/g, '');
      try { await put(id, { [f]: v }); } catch (err) { if (el.tagName === 'SELECT') el.value = was; toast(err.message, true); }
    });
    app.addEventListener('submit', async e => {
      if (e.target.id !== 'cg-details') return; e.preventDefault();
      try { await put(T.current().id, read(e.target)); } catch (err) { toast(err.message, true); }
    });
    app.addEventListener('click', async e => {
      const b = e.target.closest('[data-act^="cg-"]'); if (!b) return; const act = b.dataset.act, id = b.dataset.id, S = T.current();
      try {
        if (act === 'cg-view') { view = id; return board(true); }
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
    return { board, person, onAuction, clear: () => { ov = null; view = ''; } };
  }
  window.Consignment = { page, isPerson, isAuction, isOne, toDo, stepOf, people, auctions, STEPS };
})();
