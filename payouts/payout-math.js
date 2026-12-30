// Bird's Nest Auctions payout math. Works in the browser (window.PayoutMath) and in Node (require).
//
// Rules (confirmed with Katie):
//   Estate sale:   client gets 50% of general sales up to the $10,000 mark, 65% above it (marginal).
//                  Gold & Silver sales count toward the $10,000 mark first.
//   Consignment:   client gets 50% of general sales, no tiers.
//   Gold & Silver: client gets 65% from the first dollar, both sale types.
//   Staff:         100% on sales before January 1, 2027. From then on 70% of everything they sell. BNA house items: 0%.
//   Per-lot fee:   from January 1, 2027, $3 for every consigned lot, sold or not, unless it is waived for that consignor.
//                  Staff don't pay it unless we do the listing for them, which someone ticks on that sale.
//   Vehicles/equipment: 90% to the client plus a $250 listing fee per vehicle, sold or not.
//   Every class counts toward the estate $10,000 mark; special classes are paid on their own lines.
//   Fees (contract): sorting $800/day unless another rate was agreed (kept in the fee's amount); item removal $150 (10-19), $300 (20-29), $500 (30+);
//   reserve item 10% of the minimum, max $250, only if unsold; access/schedule $250 each.
//   Fees are deducted from the payee's share.
//   Each fee is open, charged or waived. Open fees are deducted from the estimate but block the payout
//   until someone charges or waives them. A waived fee is not deducted and needs a reason.
//   Fees saved before this existed have no status and count as charged.
//   Item removals: staff decide how many items count and type the number in. The tier turns it into one fee.
//   Full refund:   client paid on the original price if "client paid" is on, otherwise nothing.
//   Partial:       client paid on the reduced price unless "pay on original" is on.
(function (root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory();
  else root.PayoutMath = factory();
})(typeof self !== 'undefined' ? self : this, function () {
  'use strict';

  const TIER_LIMIT = 10000;
  const HIGH_VALUE = 100;
  const GS_CATEGORY = 'Gold & Silver';

  const REASONS = {
    pack:        { g: 'ours',   name: 'Damaged in our handling or packing', paid: true },
    ship:        { g: 'ours',   name: 'Damaged in shipping', paid: true },
    catalog:     { g: 'ours',   name: 'Damage or flaw not in the description', paid: true },
    dup:         { g: 'ours',   name: 'Duplicate listing', paid: true },
    pickup:      { g: 'ours',   name: 'Missing or wrong item at pickup', paid: true },
    oursOther:   { g: 'ours',   name: 'Other Bird’s Nest error', paid: true, describe: true },
    removed:     { g: 'client', name: 'Client removed item after sale went live', paid: false },
    clientOther: { g: 'client', name: 'Other client error', paid: false, describe: true },
    broken:      { g: 'item',   name: 'Not working', paid: false },
    hidden:      { g: 'item',   name: 'Hidden damage we couldn’t see', paid: false },
    goodwill:    { g: 'other',  name: 'Buyer goodwill', paid: true },
    billing:     { g: 'other',  name: 'Billing correction (lot not affected)', paid: true },
    other:       { g: 'other',  name: 'Other reason', paid: true, describe: true },
    unpaid:      { g: 'unpaid', name: 'Buyer never paid, invoice canceled', paid: false },
  };
  const GROUPS = { ours: 'Bird’s Nest error', client: 'Client error', item: 'Item issue', other: 'Other', unpaid: 'Never paid (not a refund)' };

  const r2 = n => Math.round((Number(n) || 0) * 100) / 100;
  const num = v => (v === '' || v == null ? null : Number(v));
  const truthy = v => v === true || v === 'TRUE' || v === 'true' || v === 1 || v === '1' || v === 'yes';
  const lotNum = s => { const m = String(s).match(/\d+/); return m ? Number(m[0]) : NaN; };

  // The default for "client paid?" on an adjustment, before anyone flips it.
  function defaultClientPaid(adj) {
    if (adj.kind === 'partial') return false;               // pay on the reduced price
    const r = REASONS[adj.reason];
    return r ? r.paid : null;                                // null = not decided yet
  }
  function clientPaid(adj) {
    if (adj.clientPaid !== '' && adj.clientPaid != null) return truthy(adj.clientPaid);
    return defaultClientPaid(adj);
  }
  function adjAmount(adj) {
    const o = num(adj.origPrice) || 0, n = num(adj.newPrice) || 0;
    return r2(o - n);
  }

  // Which payee a lot belongs to.
  function payeeKeyFor(sale, lot) {
    if (lot.payeeOverride) return String(lot.payeeOverride).trim();
    if (sale.type !== 'consignment') return 'CLIENT';
    const email = String(lot.consignorEmail || '').trim().toLowerCase();
    if (email) return email;
    const init = String(lot.initials || '').trim().toUpperCase();
    return init || 'UNASSIGNED';
  }

  // Lot rate classes. lotRate: '' (automatic), 'gs', 'general', 'vehicle', or a number = client's percent.
  // Older rows used gsOverride yes/no; those still work.
  function lotClass(lot) {
    const r = String(lot.lotRate == null ? '' : lot.lotRate).trim();
    if (r === 'gs' || r === 'general' || r === 'vehicle') return r;
    if (r !== '' && !isNaN(Number(r))) return 'custom';
    if (lot.gsOverride === 'yes') return 'gs';
    if (lot.gsOverride === 'no') return 'general';
    return lot.category === GS_CATEGORY ? 'gs' : 'general';
  }
  function customRate(lot) { return Math.max(0, Math.min(100, Number(lot.lotRate))) / 100; }
  function isGS(lot) { return lotClass(lot) === 'gs'; }
  const CLASS_RATE = { gs: 0.65, vehicle: 0.90 };
  const CLASS_NAME = { general: 'General', gs: 'Gold & Silver', vehicle: 'Vehicle or equipment', custom: 'Special rate' };

  // Contract fees
  const FEES = {
    sort:     { name: 'Sorting fee', unit: 800, qtyLabel: 'days' },
    removal:  { name: 'Item removal fee', qtyLabel: 'items removed' },
    reserve:  { name: 'Reserve item fee' },
    access:   { name: 'Access/schedule fee', unit: 250, qtyLabel: 'missed appointments' },
    cancel:   { name: 'Cancellation fee' },
    perLot:   { name: 'Consignment lot fee', unit: 3, qtyLabel: 'lots' },
    other:    { name: 'Other fee' },
  };
  // The daily sorting rate on a fee: whatever was agreed, or the usual one.
  // Consignment terms that started on January 1, 2027. Goes by the day the auction closes, Eastern time.
  const NEW_TERMS = '2027-01-01';
  function newTerms(sale) {
    if (!sale || !sale.closeDate) return false;
    if (/^\d{4}-\d{2}-\d{2}$/.test(sale.closeDate)) return sale.closeDate >= NEW_TERMS;
    const c = new Date(sale.closeDate);
    return !isNaN(c) && new Intl.DateTimeFormat('en-CA', { timeZone: 'America/New_York' }).format(c) >= NEW_TERMS;
  }
  const staffRate = sale => newTerms(sale) ? 0.70 : 1;
  // Each consignor has one per-lot fee row at most, so two people waiving it can't make two.
  const lotFeeId = (sale, key) => `perlot-${sale.auctionId}-${key}`;
  function sortRate(f) { const n = num((f || {}).amount); return n > 0 ? n : FEES.sort.unit; }
  // A waived fee with no reason is still open: nobody has explained it yet.
  function feeStatus(f) {
    const s = String((f && f.status) || '').trim().toLowerCase();
    if (s === 'waived') return String(f.waiveReason || '').trim() ? 'waived' : 'open';
    return s === 'open' ? 'open' : 'charged';
  }
  // Removal reports share one fee, so they share one decision. If they disagree, someone has to decide again.
  function groupStatus(rows) {
    const all = rows.map(feeStatus);
    return all.every(s => s === all[0]) ? all[0] : 'open';
  }
  function removalFee(n) { return n >= 30 ? 500 : n >= 20 ? 300 : n >= 10 ? 150 : 0; }

  // The price the payout is calculated on, plus the adjustment that set it.
  function effectiveLot(lot, adjByLot) {
    const adj = adjByLot[String(lot.lotNo)];
    const sold = String(lot.status).toUpperCase() === 'SOLD';
    const current = sold ? (num(lot.price) || 0) : 0;
    if (!adj) return { price: current, adj: null, counted: sold };
    if (adj.status !== 'classified') return { price: current, adj, counted: sold, pending: true };
    const paid = clientPaid(adj);
    const orig = num(adj.origPrice) || 0, now = num(adj.newPrice) || 0;
    if (adj.kind === 'partial') return { price: paid ? orig : now, adj, counted: true };
    return { price: paid ? orig : 0, adj, counted: paid };
  }

  function rateFor(payee) {
    const r = payee && payee.rate;
    return r === 'staff' || r === 'house' ? r : 'client';
  }

  // A deposit the client already paid us. 'waiting' = asked for, not here yet. 'open' = here, nobody has decided what
  // it goes toward. 'applied' = credited on the payout. 'other' = used some other way, with a reason.
  function depositStatus(d) {
    if (!d.receivedOn) return 'waiting';
    if (d.use === 'applied') return 'applied';
    return d.use === 'other' && String(d.reason || '').trim() ? 'other' : 'open';
  }

  // Main entry. data = { sale, lots, fees, adjustments, payees, deposits }
  function compute(data) {
    const sale = data.sale || {};
    const lots = data.lots || [];
    const feeRows = data.fees || [];
    const adjs = (data.adjustments || []).filter(a => a.status !== 'void');
    const payeeRows = data.payees || [];
    const closed = sale.bidpathStatus ? sale.bidpathStatus === 'CLOSED' : lots.length > 0;

    const adjByLot = {};
    adjs.forEach(a => { adjByLot[String(a.lotNo)] = a; });
    const lotByNo = {};
    lots.forEach(l => { lotByNo[String(l.lotNo)] = l; });

    const payees = {};
    const ensure = key => {
      if (!payees[key]) {
        const row = payeeRows.find(p => String(p.payeeKey) === key) || {};
        payees[key] = {
          key, row,
          name: key === 'CLIENT' ? (sale.clientName || row.name || 'Client') : (row.name || key),
          email: key === 'CLIENT' ? (sale.clientEmail || row.email || '') : (row.email || (key.includes('@') ? key : '')),
          rate: row.rate || (key === 'BNA' ? 'house' : 'client'),
          lots: [], general: 0, gs: 0, vehicle: 0, custom: 0, customShare: 0, vehicleLots: [],
          generalShare: 0, gsShare: 0, vehicleShare: 0, share: 0,
          fees: [], feeTotal: 0, adjustments: [], payout: 0, soldCount: 0, removed: 0, removals: [],
        };
      }
      return payees[key];
    };
    if (sale.type !== 'consignment') ensure('CLIENT');
    // On a consignment, an unpaid row for the single client (or for lots nobody had claimed yet) is left over from before.
    const leftover = p => sale.type === 'consignment' && !p.paidAt && ['CLIENT', 'UNASSIGNED'].includes(String(p.payeeKey));
    payeeRows.forEach(p => p.payeeKey && !leftover(p) && ensure(String(p.payeeKey)));

    lots.forEach(lot => {
      const p = ensure(payeeKeyFor(sale, lot));
      const eff = effectiveLot(lot, adjByLot);
      const cls = lotClass(lot);
      const line = { lot, price: r2(eff.price), cls, gs: cls === 'gs', adj: eff.adj, pending: !!eff.pending, counted: eff.counted };
      p.lots.push(line);
      if (eff.counted) p.soldCount++;
      if (cls === 'gs') p.gs += eff.price;
      else if (cls === 'vehicle') { p.vehicle += eff.price; p.vehicleLots.push(lot); }
      else if (cls === 'custom') { p.custom += eff.price; p.customShare += eff.price * customRate(lot); }
      else p.general += eff.price;
      if (eff.adj) p.adjustments.push(eff.adj);
    });

    Object.values(payees).forEach(p => {
      const rate = rateFor(p);
      p.rate = rate;
      ['general', 'gs', 'vehicle', 'custom', 'customShare'].forEach(k => { p[k] = r2(p[k]); });
      p.special = r2(p.gs + p.vehicle + p.custom);
      if (rate === 'house') { p.generalShare = p.gsShare = p.vehicleShare = p.customShare = 0; }
      else if (rate === 'staff') { const s = staffRate(sale); p.generalShare = r2(p.general * s); p.gsShare = r2(p.gs * s); p.vehicleShare = r2(p.vehicle * s); p.customShare = r2(p.custom * s); }
      else {
        p.gsShare = r2(p.gs * CLASS_RATE.gs);
        p.vehicleShare = r2(p.vehicle * CLASS_RATE.vehicle);
        if (sale.type === 'consignment') p.generalShare = r2(p.general * 0.5);
        else {
          // Every sold item counts toward the $10,000 mark. Special-rate items are paid on their own lines,
          // so they use up the 50% band first and more of the general sales reach 65%.
          const room = Math.max(0, TIER_LIMIT - p.special);
          const low = Math.min(p.general, room), high = Math.max(0, p.general - room);
          p.generalShare = r2(low * 0.5 + high * 0.65);
          p.tierLow = r2(low); p.tierHigh = r2(high);
        }
      }
      p.share = r2(p.generalShare + p.gsShare + p.vehicleShare + p.customShare);
      let off = 0;
      p.lots.forEach(l => { if (l.adj && !l.pending) off += (num(l.adj.origPrice) || 0) - l.price; });
      p.adjustedOff = r2(off);
    });

    // Fees: each stored row becomes a fee line; removal counts are totalled into one tiered fee.
    const pending = [];
    feeRows.forEach(f => {
      if (f.kind === 'perLot') return; // read below, from the lots themselves
      const key = f.payeeKey ? String(f.payeeKey) : (sale.type === 'consignment' ? 'UNASSIGNED' : 'CLIENT');
      const p = ensure(key);
      const kind = FEES[f.kind] ? f.kind : 'other';
      const qty = num(f.qty) || 0;
      if (kind === 'removal') { p.removals.push(f); p.removed += qty; return; }
      let amount, label = f.label || FEES[kind].name, detail = '';
      if (kind === 'sort') { const day = sortRate(f); amount = qty * day; detail = `${qty} day${qty === 1 ? '' : 's'} × $${day.toLocaleString('en-US')}`; }
      else if (kind === 'access') { amount = qty * 250; detail = `${qty} missed appointment${qty === 1 ? '' : 's'} × $250`; }
      else if (kind === 'reserve') {
        const lot = lotByNo[String(f.lotNo)];
        const min = num(f.minimum) || 0;
        const what = `Lot ${f.lotNo}${f.itemName || (lot && lot.name) ? ` ${f.itemName || lot.name}` : ''}, minimum ${money(min)}`;
        if (!lot || !closed) { pending.push({ payee: key, text: `Reserve on ${what}: fee applies only if it doesn’t sell` }); amount = 0; detail = `${what}, waiting for the sale to close`; }
        else if (String(lot.status).toUpperCase() === 'SOLD') { amount = 0; detail = `${what}, sold, no fee`; }
        else { amount = r2(Math.min(min * 0.10, 250)); detail = `${what}, did not sell`; }
      } else amount = num(f.amount) || 0;
      p.fees.push({ row: f, ids: [f.id], kind, label, detail, amount: r2(amount), note: f.note || '', status: feeStatus(f) });
    });
    Object.values(payees).forEach(p => { p.deposits = []; });
    (data.deposits || []).filter(d => d.removed !== 'yes').forEach(d => {
      const p = ensure(d.payeeKey ? String(d.payeeKey) : (sale.type === 'consignment' ? 'UNASSIGNED' : 'CLIENT'));
      (p.deposits = p.deposits || []).push({ row: d, id: d.id, amount: r2(num(d.amount) || 0), status: depositStatus(d) });
    });
    Object.values(payees).forEach(p => {
      p.deposits = p.deposits || [];
      if (p.removed > 0) {
        const fee = removalFee(p.removed);
        p.fees.push({ kind: 'removal', row: p.removals[0], ids: p.removals.map(f => f.id), label: FEES.removal.name, amount: fee, status: groupStatus(p.removals),
          detail: `${p.removed} item${p.removed === 1 ? '' : 's'} removed${fee ? '' : ', under 10 so no fee'}` });
      }
      if (sale.type === 'consignment' && newTerms(sale) && p.lots.length && p.key !== 'UNASSIGNED' && p.rate !== 'house') {
        const n = p.lots.length, id = lotFeeId(sale, p.key), row = feeRows.find(f => String(f.id) === id) || {};
        if (p.rate !== 'staff' || row.status === 'charged') p.fees.push({ kind: 'perLot', row, ids: [id], label: FEES.perLot.name, amount: n * FEES.perLot.unit, status: feeStatus(row) === 'waived' ? 'waived' : 'charged',
          detail: `${n} lot${n === 1 ? '' : 's'} × $${FEES.perLot.unit}, sold or not` });
      }
      p.vehicleLots.forEach(l => p.fees.push({ kind: 'vehicleListing', label: 'Vehicle listing fee', detail: `Lot ${l.lotNo} ${l.name || ''}`.trim(), amount: 250, auto: true, status: 'charged' }));
      p.fees.forEach(f => {
        if (f.status !== 'waived') return;
        f.waivedAmount = f.amount; f.waiveReason = String(f.row.waiveReason).trim(); f.amount = 0;
      });
      p.fees = p.fees.filter(f => f.amount > 0 || f.detail);
      p.feeTotal = r2(p.fees.reduce((s, f) => s + f.amount, 0));
      p.depositTotal = r2(p.deposits.filter(d => d.status === 'applied').reduce((s, d) => s + d.amount, 0));
      p.payout = p.rate === 'house' ? 0 : r2(p.share - p.feeTotal + p.depositTotal);
    });

    const list = Object.values(payees)
      .filter(p => p.lots.length || p.fees.length || p.deposits.length || p.key === 'CLIENT' || p.row.payeeKey)
      .sort((a, b) => (a.key === 'BNA') - (b.key === 'BNA') || a.name.localeCompare(b.name));

    const flags = buildFlags(sale, lots, list, adjs);
    list.forEach(p => { p.holds = holdsFor(sale, list, flags, p.key); });
    const soldTotal = r2(list.reduce((s, p) => s + p.general + p.special, 0));
    const payoutTotal = r2(list.reduce((s, p) => s + Math.max(0, p.payout), 0));
    const feeTotal = r2(list.reduce((s, p) => s + p.feeTotal, 0));
    const checks = list.filter(p => p.rate !== 'house' && p.payout > 0).length;
    return { payees: list, flags, pending, soldTotal, payoutTotal, feeTotal, checks, closed, openCount: flags.filter(f => f.blocking).length };
  }

  // Gold & Silver per the contract: sterling, 10K/12K/14K/18K gold including gold-filled. Plated items are excluded.
  const STERLING = /\bsterling\b(?!\s+(mocha|coffee))|\b925\b/i;
  const KARAT = /\b(10|12|14|18|22|24)\s?(k|kt|karat|carat)\b|gold[- ]filled|\bgf\b/i;
  const PLATED = /\bplated\b|\bplate\b|silverplate/i;
  const METAL = { test: s => STERLING.test(s) || (KARAT.test(s) && !(PLATED.test(s) && !/gold[- ]filled/i.test(s))) };
  const VEHICLE = /\b(car|truck|boat|tractor|trailer|motorcycle|atv|snowmobile|jeep|mower|camper|rv|forklift|excavator|vehicle)\b/i;

  // The open questions one person's check has to wait for. On an estate that's all of them. On a consignment it's the ones
  // about their own lots, fees and deposits, plus anything that could affect everyone: setup, and lots or fees with no consignor.
  function holdsFor(sale, payees, flags, key) {
    if (sale.type !== 'consignment') return flags;
    const owner = {};
    payees.forEach(p => p.lots.forEach(l => { owner[String(l.lot.lotNo)] = p.key; }));
    return flags.filter(f => { const who = f.payee || owner[String(f.lotNo)]; return !who || who === 'UNASSIGNED' || who === key; });
  }

  function buildFlags(sale, lots, payees, adjs) {
    const flags = [];
    payees.filter(p => p.rate !== 'house').forEach(p => p.fees.filter(f => f.status === 'open' && f.amount > 0).forEach(f => flags.push({
      kind: 'fee', blocking: true, payee: p.key,
      text: `${f.label}, ${money(f.amount)}${sale.type === 'consignment' ? ` for ${p.name}` : ''}: charge it or waive it`,
    })));
    payees.forEach(p => p.deposits.filter(d => d.status === 'open').forEach(d => flags.push({
      kind: 'deposit', blocking: true, payee: p.key, id: d.id,
      text: `${money(d.amount)} deposit received${sale.type === 'consignment' ? ` from ${p.name}` : ''}: apply it to the payout, or say how it was used`,
    })));
    if (sale.needsSetup === 'yes') flags.push({ kind: 'setup', blocking: true,
      text: 'Added automatically when the auction closed. Confirm the sale type and the client before paying out.' });
    adjs.filter(a => a.status !== 'classified').forEach(a => flags.push({
      kind: 'refund', blocking: true, lotNo: a.lotNo,
      text: `Lot ${a.lotNo}: ${a.kind === 'partial' ? 'price lowered' : 'refunded in full'}, needs a reason`,
    }));
    adjs.filter(a => a.status === 'classified' && a.reason !== 'unpaid' && adjAmount(a) >= HIGH_VALUE && !truthy(a.highValueOk)).forEach(a => flags.push({
      kind: 'highValue', blocking: true, lotNo: a.lotNo,
      text: `Lot ${a.lotNo}: ${money(adjAmount(a))} refund, confirm who gets paid`,
    }));
    if (sale.type === 'consignment') {
      const un = payees.find(p => p.key === 'UNASSIGNED' && p.lots.some(l => l.counted));
      if (un) flags.push({ kind: 'unassigned', blocking: true, text: `${un.lots.length} lot${un.lots.length === 1 ? '' : 's'} with no consignor` });
    }
    // House lots sitting inside a client's run of lot numbers.
    const byNum = lots.map(l => ({ l, n: lotNum(l.lotNo), key: payeeKeyFor(sale, l) })).filter(x => !isNaN(x.n)).sort((a, b) => a.n - b.n);
    byNum.forEach((x, i) => {
      if (x.key !== 'BNA' || x.l.payeeOverride) return;
      const prev = byNum[i - 1], next = byNum[i + 1];
      if (prev && next && prev.key === next.key && prev.key !== 'BNA' && next.n - prev.n <= 3) {
        flags.push({ kind: 'houseInRun', blocking: true, lotNo: x.l.lotNo, payee: prev.key,
          text: `Lot ${x.l.lotNo} is tagged BNA but sits inside ${prev.key}’s run of lots` });
      }
    });
    // Possible gold or sterling filed elsewhere.
    lots.forEach(l => {
      if (l.gsOverride || l.lotRate || l.category === GS_CATEGORY) return;
      if (String(l.status).toUpperCase() !== 'SOLD') return;
      if (METAL.test(l.name || '')) {
        flags.push({ kind: 'metal', blocking: true, lotNo: l.lotNo,
          text: `Lot ${l.lotNo} mentions gold or sterling but is filed under ${l.category || 'no category'}` });
      }
    });
    // Possible vehicle or equipment (90% to the client plus a $250 listing fee) not marked yet.
    lots.forEach(l => {
      if (l.lotRate || l.gsOverride) return;
      if ((num(l.closePrice) || num(l.price) || 0) >= 500 && VEHICLE.test(`${l.name || ''} ${l.category || ''}`)) {
        flags.push({ kind: 'vehicle', blocking: true, lotNo: l.lotNo,
          text: `Lot ${l.lotNo} may be a vehicle or equipment, which pays 90% plus a $250 listing fee` });
      }
    });
    return flags;
  }

  function money(n) {
    const v = Number(n) || 0;
    return (v < 0 ? '−' : '') + '$' + Math.abs(v).toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
  }

  // "Refund lot 1017 $100. ..." -> { lotNo: '1017', amount: 100 }
  function parseRefundNotes(text) {
    const out = [];
    String(text || '').split(/\n+/).forEach(line => {
      const m = line.match(/refund\s+lot\s*#?\s*([A-Za-z0-9-]+)\s*\$?\s*([\d,]+(?:\.\d+)?)?/i);
      if (m) out.push({ lotNo: m[1], amount: m[2] ? Number(m[2].replace(/,/g, '')) : null, note: line.trim() });
    });
    return out;
  }

  // Suggest a reason from the words in a refund note.
  function suggestReason(note) {
    const t = String(note || '').toLowerCase();
    if (/cancel+ed invoice|invoice cancel|never paid|didn.t pay|did not pay|non-?pay|unpaid/.test(t)) return 'unpaid';
    if (/duplicate/.test(t)) return 'dup';
    if (/ship|transit|arrived/.test(t)) return 'ship';
    if (/pack|wrap/.test(t)) return 'pack';
    if (/missing|wrong item|not found|couldn.t find|pickup/.test(t)) return 'pickup';
    if (/client (took|removed|kept)|removed .*after/.test(t)) return 'removed';
    if (/not working|doesn.t work|does not work|won.t turn|broken/.test(t)) return 'broken';
    if (/hidden|couldn.t see|inside/.test(t)) return 'hidden';
    if (/goodwill|changed (their|his|her) mind/.test(t)) return 'goodwill';
    if (/description|not disclosed|actually|mismarked|wrong size|karat|carat|\b\d+k\b/.test(t)) return 'catalog';
    return '';
  }

  return { depositStatus, compute, REASONS, GROUPS, HIGH_VALUE, FEES, CLASS_NAME, removalFee, newTerms, staffRate, lotFeeId, sortRate, feeStatus, lotClass, defaultClientPaid, clientPaid, adjAmount, payeeKeyFor, isGS,
    money, parseRefundNotes, suggestReason, r2, truthy };
});
