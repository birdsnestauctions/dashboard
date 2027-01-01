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
//   Since 12/31/2026 a person picks one of three for every refund: client paid, not paid, or partly, with the price to pay on (payOn).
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
  // What a person decided about the client: 'yes' (the original price), 'no' (nothing) or 'part', and the price they're paid on.
  // Decisions made before payOn existed still read the way they were made.
  function clientChoice(adj) {
    if (adj.status !== 'classified') return { pick: '', price: null };
    const orig = num(adj.origPrice) || 0, on = num(adj.payOn), paid = clientPaid(adj);
    if (on !== null && !isNaN(on)) return { pick: on > 0 ? 'part' : 'no', price: r2(Math.max(0, on)) };
    if (paid) return { pick: 'yes', price: orig };
    return adj.kind === 'partial' ? { pick: 'part', price: num(adj.newPrice) || 0 } : { pick: 'no', price: 0 };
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
    const c = clientChoice(adj);
    return { price: c.price, adj, counted: c.pick !== 'no' };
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

  // Most estate sales have a sorting fee, and a forgotten one overpays the client. So someone adds it, or says why there isn't one.
  function needsSort(sale, fees) {
    if (sale.type === 'consignment' || sale.stage === 'paid' || String(sale.noSortWhy || '').trim()) return false;
    return !fees.some(f => f.kind === 'sort' || (/\bsort/i.test(f.label || '') && (num(f.amount) > 0 || feeStatus(f) === 'waived')));
  }

  // Main entry. data = { sale, lots, fees, adjustments, payees, deposits }
  function compute(data) {
    const sale = data.sale || {};
    const lots = (data.lots || []).filter(l => l.removed !== 'yes'); // only an item added by hand can be taken back off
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
        const n = p.lots.length, id = lotFeeId(sale, p.key), own = feeRows.find(f => String(f.id) === id), free = String(sale.lotFeeWhy || '').trim(); // the whole auction can have a grace period
        const row = own || (free ? { status: 'waived', waiveReason: free, decidedBy: sale.lotFeeBy } : {});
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

    const flags = buildFlags(sale, lots, list, adjs), looks = buildLooks(sale, lots);
    if (closed && lots.length && needsSort(sale, feeRows)) flags.push({ kind: 'noSort', blocking: true, text: 'No sorting fee is entered for this sale' });
    list.forEach(p => { p.holds = holdsFor(sale, list, flags, p.key); });
    const soldTotal = r2(list.reduce((s, p) => s + p.general + p.special, 0));
    const payoutTotal = r2(list.reduce((s, p) => s + Math.max(0, p.payout), 0));
    const feeTotal = r2(list.reduce((s, p) => s + p.feeTotal, 0));
    const checks = list.filter(p => p.rate !== 'house' && p.payout > 0).length;
    return { payees: list, flags, looks, pending, soldTotal, payoutTotal, feeTotal, checks, closed, openCount: flags.filter(f => f.blocking).length };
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
    return flags.filter(f => { if (f.payees) return f.payees.includes(key); const who = f.payee || owner[String(f.lotNo)]; return !who || who === 'UNASSIGNED' || who === key; });
  }

  // Codes that are the same person.
  const SAME = [['CB', 'CSB']];
  const plainCode = v => String(v || '').trim().toUpperCase();
  // Initials get reused. When both codes are on one sale, they're two different people there.
  const codesFor = lots => { const seen = new Set(lots.flatMap(l => [l.initials, l.payeeOverride]).map(plainCode)), same = SAME.filter(x => !x.every(c => seen.has(c))); return v => { const c = plainCode(v), g = same.find(x => x.includes(c)); return g ? g[0] : c; }; };
  // "300 to 345", or "4, 9 and 12": lot numbers in order, with runs joined up.
  function lotRange(nos) {
    const n = nos.map(String).sort((a, b) => lotNum(a) - lotNum(b) || a.localeCompare(b)), runs = [];
    n.forEach(x => { const last = runs[runs.length - 1]; if (last && lotNum(x) === lotNum(last[1]) + 1) last[1] = x; else runs.push([x, x]); });
    const t = runs.flatMap(([a, b]) => a === b ? [a] : lotNum(b) === lotNum(a) + 1 ? [a, b] : [`${a} to ${b}`]);
    return t.length > 6 ? `${t.slice(0, 5).join(', ')} and more` : t.length > 1 ? `${t.slice(0, -1).join(', ')} and ${t[t.length - 1]}` : t[0] || '';
  }
  // BidPath links each lot to an account, and Sue's initials sit in Consignor #. When they name two different people, someone
  // could be paid for someone else's lots. An account that goes by email is compared by the initials most of its lots carry.
  function mismatches(sale, lots) {
    if (sale.type !== 'consignment') return [];
    const codeOf = codesFor(lots);
    const rows = lots.filter(l => !l.payeeOverride && String(l.consignorNo || '').trim()).map(l => ({ l, key: payeeKeyFor(sale, l), no: codeOf(l.consignorNo) })).filter(x => x.key !== 'UNASSIGNED');
    const count = {}; rows.forEach(x => { const c = count[x.no] = count[x.no] || {}; c[x.key] = (c[x.key] || 0) + 1; });
    const home = {}; // which payee each set of initials belongs to
    Object.keys(count).forEach(no => { const keys = Object.keys(count[no]); home[no] = keys.find(k => codeOf(k) === no) || keys.filter(k => k.includes('@')).sort((a, b) => count[no][b] - count[no][a])[0] || no; });
    const groups = {};
    rows.forEach(x => { if (codeOf(x.key) === x.no || home[x.no] === x.key) return; const g = `${x.key}|${home[x.no]}`; (groups[g] = groups[g] || { from: x.key, to: home[x.no], no: String(x.l.consignorNo).trim().toUpperCase(), lots: [] }).lots.push(x.l); });
    return Object.values(groups);
  }
  const fromJson = (t, or) => { try { return JSON.parse(t) || or; } catch (e) { return or; } };
  // Refunds the team wrote in an invoice's internal notes. A note says someone meant to send the money, not that it went,
  // so each one waits until a person confirms it. sent = { by, at } once they have; a changed amount asks again.
  function refundNoteList(sale, lots) {
    const sent = fromJson(sale.refundsSent, {}), out = [];
    fromJson(sale.refundNotes, []).forEach(v => {
      const noted = r2(v.n.reduce((t, x) => t + (num(x[2]) || 0), 0)), short = r2(noted - v.off), ok = k => sent[k] && num(sent[k].amount) === (k[0] === 'u' ? (v.u || []).join().length : k === v.i ? noted : v.h) ? sent[k] : null; // the length changes if the note does
      if (v.n.length) {
        const names = ['lot', 'item'].map(k => [k, v.n.filter(x => x[0] === k).map(x => x[1])]).filter(x => x[1].length).map(([k, nos]) => `${k}${nos.length === 1 ? '' : 's'} ${lotRange(nos)}`).join(' and ');
        const by = [...new Set(v.n.map(x => x[4]).filter(Boolean))].join(', '), why = [...new Set(v.n.map(x => x[3]).filter(Boolean))].join('; ');
        const billed = v.l && short > 0.01 ? Math.min(short, noted) : 0;
        out.push({ kind: 'refundNote', key: v.i, invoiceNo: v.i, amount: noted, why, by, notes: [...new Set(v.n.map(x => x[5]).filter(Boolean))], sent: ok(v.i), billed,
          text: `Invoice ${v.i}: ${noted ? money(noted) + ' refund' : 'refund'} noted for ${names}${by ? ` (${by})` : ''}. Confirm the refund was sent${billed ? `. ${billed === noted ? 'It’s' : money(billed) + ' of it is'} still on the bill in BidPath` : ''}` });
      }
      if ((v.u || []).length) out.push({ kind: 'unread', key: 'u' + v.i, invoiceNo: v.i, amount: 0, stamp: v.u.join().length, notes: v.u, sent: ok('u' + v.i),
        text: `Invoice ${v.i}: a staff note mentions a refund, but doesn’t say which lot in a way the tool can read. Check whether it changes what a client is paid` });
      // Once those items are added to a consignor by hand, there's nothing left to ask.
      const added = (lots || []).filter(l => l.source === 'hand' && String(l.billNo) === v.i).reduce((t, l) => t + (num(l.price) || 0), 0);
      if (v.l && short <= 0.01 && added < v.h - 0.005) out.push({ kind: 'loose', key: 'x' + v.i, invoiceNo: v.i, amount: v.h, sent: ok('x' + v.i),
        text: `Invoice ${v.i}: the buyer was billed ${money(v.h)} for ${v.l === 1 ? 'an item that isn’t' : v.l + ' items that aren’t'} in this sale’s lot list, so no consignor is being paid for ${v.l === 1 ? 'it' : 'them'}` });
    });
    return out;
  }
  // Worth a look, but they don't change what the client is paid, so they don't hold up a check.
  function buildLooks(sale, lots) {
    const over = !sale.overpaid || sale.overpaid === sale.overpaidOk ? [] : fromJson(sale.overpaid, []);
    return [...refundNoteList(sale, lots).filter(x => !x.sent), ...over.map(([no, extra]) => ({ kind: 'overpaid', amount: num(extra) || 0, text: `Invoice ${no}: the buyer paid ${money(extra)} more than they were billed, and no refund note explains it. They may be owed a refund` }))];
  }

  function buildFlags(sale, lots, payees, adjs) {
    const flags = [], nameOf = k => (payees.find(p => p.key === k) || {}).name || k;
    mismatches(sale, lots).forEach(g => {
      const sold = r2(g.lots.filter(l => String(l.status).toUpperCase() === 'SOLD').reduce((t, l) => t + (num(l.price) || 0), 0)), one = g.lots.length === 1;
      flags.push({ kind: 'mismatch', blocking: true, payees: [g.from, g.to], from: g.from, to: g.to, lots: g.lots.map(l => String(l.lotNo)), amount: sold,
        text: `${one ? 'Lot' : 'Lots'} ${lotRange(g.lots.map(l => l.lotNo))}: BidPath has ${one ? 'it' : 'them'} under ${nameOf(g.from)}, but Consignor # says ${g.no}` });
    });
    // Every sold lot should be on a buyer's bill, and every billed lot should be marked sold.
    if (sale.checkedAt && sale.invoiceAccess !== 'no') {
      const has = {}; adjs.forEach(a => { has[String(a.lotNo)] = true; });
      const sold = lots.filter(l => String(l.status).toUpperCase() === 'SOLD' && (num(l.price) || 0) > 0);
      const loose = sold.filter(l => !l.billOk && !has[String(l.lotNo)] && (!l.invoiceStatus || l.invoiceStatus === 'CANCELED'));
      if (loose.length > 5 && loose.length > sold.length / 10) flags.push({ kind: 'notBilled', many: true, blocking: true, payees: null, lots: loose.map(l => String(l.lotNo)), amount: r2(loose.reduce((t, l) => t + num(l.price), 0)),
        text: `${loose.length} of ${sold.length} sold lots aren’t on a buyer’s bill. BidPath may still be making the bills` });
      else loose.forEach(l => flags.push({ kind: 'notBilled', blocking: true, lotNo: l.lotNo, lots: [String(l.lotNo)], amount: num(l.price),
        text: `Lot ${l.lotNo} is marked sold for ${money(l.price)}, but ${l.invoiceStatus ? 'the buyer’s bill was canceled' : 'it isn’t on any buyer’s bill'}` }));
      // A refund is written down, but the lot is still on the bill and still sold, so the client would be paid for it.
      const byNo = {}; lots.forEach(l => { byNo[String(l.lotNo)] = l; });
      fromJson(sale.refundNotes, []).forEach(v => { if (v.n.reduce((t, x) => t + (num(x[2]) || 0), 0) - v.off <= 0.01 && v.n.every(x => x[2])) return;
        v.n.forEach(([kind, no, amount, why, by]) => { const l = kind === 'lot' && byNo[String(no)];
          if (!l || l.billOk || has[String(l.lotNo)] || String(l.status).toUpperCase() !== 'SOLD') return;
          flags.push({ kind: 'notedBilled', blocking: true, lotNo: l.lotNo, lots: [String(l.lotNo)], amount: num(amount) || num(l.price), why, text: `Lot ${l.lotNo}: a ${amount ? money(amount) + ' ' : ''}refund is noted on invoice ${v.i}${by ? ` (${by})` : ''}, but the lot is still on the bill and the client is still being paid for it` }); }); });
      // $1 lines are placeholders, not sales.
      lots.filter(l => !l.billOk && !has[String(l.lotNo)] && String(l.status).toUpperCase() !== 'SOLD' && l.invoiceStatus && l.invoiceStatus !== 'CANCELED' && num(l.invoicePrice) > 1).forEach(l => flags.push({
        kind: 'billedUnsold', blocking: true, lotNo: l.lotNo, lots: [String(l.lotNo)], amount: num(l.invoicePrice),
        text: `Lot ${l.lotNo} was billed to a buyer for ${money(l.invoicePrice)}, but BidPath doesn’t have it marked sold` }));
    }
    payees.filter(p => p.rate !== 'house').forEach(p => p.fees.filter(f => f.status === 'open' && f.amount > 0).forEach(f => flags.push({
      kind: 'fee', blocking: true, payee: p.key, amount: f.amount,
      text: `${f.label}, ${money(f.amount)}${sale.type === 'consignment' ? ` for ${p.name}` : ''}: charge it or waive it`,
    })));
    payees.forEach(p => p.deposits.filter(d => d.status === 'open').forEach(d => flags.push({
      kind: 'deposit', blocking: true, payee: p.key, id: d.id, amount: num(d.amount),
      text: `${money(d.amount)} deposit received${sale.type === 'consignment' ? ` from ${p.name}` : ''}: apply it to the payout, or say how it was used`,
    })));
    if (sale.needsSetup === 'yes') flags.push({ kind: 'setup', blocking: true,
      text: 'Added automatically when the auction closed. Confirm the sale type and the client before paying out.' });
    adjs.filter(a => a.status !== 'classified').forEach(a => flags.push({
      kind: 'refund', blocking: true, lotNo: a.lotNo, amount: adjAmount(a),
      text: `Lot ${a.lotNo}: ${a.kind === 'partial' ? 'price lowered' : 'refunded in full'}. Is the client still paid?`,
    }));
    adjs.filter(a => a.status === 'classified' && a.reason !== 'unpaid' && adjAmount(a) >= HIGH_VALUE && !truthy(a.highValueOk)).forEach(a => flags.push({
      kind: 'highValue', blocking: true, lotNo: a.lotNo, amount: adjAmount(a),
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

  // How the team writes refunds on an invoice: "Refund lot #1017 $100. Broken. Refund. MY 12/9/26", or "item #" for an
  // item with no lot. Item numbers and lot numbers are different things, so they're kept apart. Card details are never kept.
  const NOTE_LINES = /[\r\n]+|<br\s*\/?>/i, plainNote = line => line.replace(/\b(Trans\.?|CC)\s*:.*$/i, '').trim().slice(0, 300); // never the card details
  // Lines that talk about a refund but aren't written the usual way, so nobody can tell from them which lot it was.
  function unreadRefundNotes(text) {
    return String(text || '').split(NOTE_LINES).map(plainNote).filter(l => /\brefund|reimburs|money back|\bcredited|store credit|charge\s?back/i.test(l) && !parseRefundNotes(l).length);
  }
  // Every note the team wrote about one lot, word for word.
  function staffNote(sale, lotNo) {
    return fromJson(sale.refundNotes, []).flatMap(v => v.n).filter(x => x[0] === 'lot' && String(x[1]) === String(lotNo)).map(x => x[5]).filter(Boolean).join('\n');
  }
  function parseRefundNotes(text) {
    const out = [];
    String(text || '').split(NOTE_LINES).forEach(line => { // BidPath sends Windows line endings
      const m = line.match(/refund\s+(lot|item)\s*#?\s*([A-Za-z0-9-]+)\s*(?:\$\s*([\d,]+(?:\.\d+)?))?(.*)$/i); if (!m) return;
      const rest = m[4].replace(/\b(Trans\.?|CC)\s*:.*$/i, ''), by = (rest.match(/\b([A-Z]{2,3}\s+\d{1,2}\/\d{1,2}\/\d{2,4})\s*$/) || [])[1] || '';
      const why = rest.replace(by, '').replace(/\brefund\b\.?\s*$/i, '').replace(/^[\s.,:-]+|[\s.,]+$/g, '').slice(0, 120);
      out.push({ kind: m[1].toLowerCase(), lotNo: m[2], amount: m[3] ? Number(m[3].replace(/,/g, '')) : null, why, by, full: plainNote(line) });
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

  return { depositStatus, compute, REASONS, GROUPS, HIGH_VALUE, FEES, CLASS_NAME, removalFee, newTerms, staffRate, lotFeeId, sortRate, feeStatus, lotClass, defaultClientPaid, clientPaid, clientChoice, adjAmount, payeeKeyFor, isGS,
    money, parseRefundNotes, unreadRefundNotes, staffNote, refundNoteList, suggestReason, r2, truthy };
});
