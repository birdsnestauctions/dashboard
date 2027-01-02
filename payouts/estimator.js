// Works out a suggested quote from what the site visit found and what past auctions brought.
// No figures of ours live in this file. Past sales, costs and overhead are read from the payout sheet
// (tabs PastJobs and Settings). Overhead is typed in on the quote page. Until someone does, it isn't treated as
// zero: everything is worked out and worded as "before overhead".
(function (root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory();
  else root.Estimator = factory();
})(typeof self !== 'undefined' ? self : this, function () {
  'use strict';
  const NEEDS = ['typical', 'lotsLow', 'lotsHigh', 'priceLow', 'priceHigh', 'hoursBase', 'hoursPerLot', 'hoursSlow', 'hoursStrong', 'goldShare', 'rate', 'travel', 'premium', 'minFee', 'sortFee', 'cleanoutMin'];
  const TIER = 10000, LOW = 0.50, HIGH = 0.35, GOLD = 0.35, CAR_FLAT = 250, CAR = 0.10; // our share, as in payout-math.js
  const num = v => { const n = parseFloat(String(v == null ? '' : v).replace(/[$,%\s]/g, '')); return isFinite(n) ? n : 0; };
  const mid = list => { const a = [...list].sort((x, y) => x - y), n = a.length; return n ? (n % 2 ? a[n >> 1] : (a[n / 2 - 1] + a[n / 2]) / 2) : 0; };
  const tenth = n => Math.round(n * 10) / 10;
  const up50 = n => Math.ceil(n / 50) * 50;
  // The amount in "2014 truck, about $4,000". Years are not amounts.
  function amountIn(text) {
    const t = String(text || ''), cash = t.match(/\$\s*(\d[\d,]*)/); if (cash) return num(cash[1]);
    const n = (t.match(/\d[\d,]*/g) || []).map(num).filter(x => x >= 50 && !(x >= 1900 && x <= 2035)); return n.length ? Math.max(...n) : 0;
  }
  const settingsOf = rows => Object.fromEntries((rows || []).filter(r => r.key).map(r => [r.key, num(r.value)]));
  const missingSettings = rows => NEEDS.filter(k => !(rows || []).some(r => r.key === k && String(r.value).trim() !== ''));

  // What a cleanout costs us: our people's hours, dump loads, a junk removal company, and anything else like movers.
  // An older project has one total for hours and one for hauling. Each is used until its new questions are answered.
  // perLoad is the dumpLoad row in the Settings tab.
  function cleanout(answers, perLoad) {
    const note = k => String(((answers || []).find(x => x.key === k) || {}).note || '').trim(), one = (n, t) => `${n} ${n === 1 ? t : t + 's'}`, usd = n => '$' + n.toLocaleString('en-US', { maximumFractionDigits: 2 });
    const people = num(note('cleanPeople')), each = num(note('cleanEach')), crew = !!(note('cleanPeople') || note('cleanEach')), parts = ['dumpLoads', 'junkCost', 'cleanOther'].some(note);
    const loads = num(note('dumpLoads')), junk = num(note('junkCost')), other = num(note('cleanOther'));
    const says = [loads && (perLoad ? `${one(loads, 'dump load')} at ${usd(perLoad)}` : one(loads, 'dump load')), junk && `${usd(junk)} junk removal`, other && `${usd(other)} other`].filter(Boolean).join(', ');
    return { hours: crew ? tenth(people * each) : num(note('cleanHours')), haul: parts ? loads * (perLoad || 0) + junk + other : num(note('haul')), hoursSays: crew && people && each ? `${people} ${people === 1 ? 'person' : 'people'}, ${one(each, 'hour')} each` : '', haulSays: parts ? says : '',
      noHours: !(crew ? note('cleanPeople') && note('cleanEach') : note('cleanHours')), noHaul: !(parts || note('haul')), noPrice: loads > 0 && !perLoad };
  }

  function readAnswers(answers, sale, perLoad) {
    const a = k => (answers || []).find(x => x.key === k) || {}, assumed = [];
    const named = String(a('highEnd').note || '').split('\n').filter(x => x.trim()).length;
    let big = num(a('bigPieces').answer);
    if (!big && named) { big = named >= 10 ? 15 : named >= 5 ? 7 : named >= 2 ? 3 : 1; assumed.push(`Counted the ${named} key item${named === 1 ? '' : 's'} you named as the pieces worth $200 or more`); }
    if (!big) { big = 3; assumed.push('Assumed 2 to 4 pieces worth $200 or more'); }
    let sort = a('needsSort').answer;
    if (!sort) { sort = 'yes'; assumed.push(a('propertyType').answer === 'cluttered' ? 'Included a sorting day, since it’s cluttered' : 'Assumed it needs a sorting day'); }
    const clean = (sale || {}).cleanout === 'yes' ? cleanout(answers, perLoad) : null, car = a('vehicle').answer === 'yes', carValue = car ? amountIn(a('vehicle').note) : 0;
    return { lots: num(a('lots').note) || num((sale || {}).estLots), big, sort: sort === 'yes', cleanout: !!clean, clean, haul: clean ? clean.haul : 0, hours: clean ? clean.hours : 0, car, carValue, assumed };
  }

  function similar(f, past) {
    return past.map(p => ({ p, d: (Math.sqrt(f.big) - Math.sqrt(p.big)) ** 2 + 0.1 * (Math.log(f.lots / p.lots) / 0.4) ** 2 })).sort((a, b) => a.d - b.d).slice(0, 5).map(x => x.p);
  }

  // Everyone's hours on photo day, when the plan has all three parts: people, days and hours a day.
  function planHours(answers) {
    const a = k => (answers || []).find(x => x.key === k) || {}, people = num(a('crew').answer), days = a('siteDays').answer === 'Half' ? 0.5 : num(a('siteDays').answer), hours = num(a('siteHours').note);
    return people && days && hours ? { hours: people * days * hours, says: `Your plan: ${people} ${people === 1 ? 'person' : 'people'}, ${days === 0.5 ? 'half a day' : days === 1 ? '1 day' : days + ' days'}, ${hours} hours a day` } : null;
  }

  // Everything the page needs to work the quote out, and rework it as someone changes a line.
  // overhead is per auction. Blank or 0 means nobody has worked it out yet, whatever an old Settings row says.
  function estimate(answers, sale, pastRows, settingRows, overhead) {
    const set = settingsOf(settingRows), f = readAnswers(answers, sale, set.dumpLoad);
    const past = (pastRows || []).map(p => ({ town: p.town, month: p.month, lots: num(p.lots), hammer: num(p.hammer), big: num(p.big), notes: p.notes || '' })).filter(p => p.lots > 0 && p.hammer > 0);
    if (!past.length || missingSettings(settingRows).length) return { state: 'off' };
    if (!f.lots) return { state: 'lots', assumed: f.assumed };
    const near = similar(f, past), perLot = 0.6 * mid(near.map(p => p.hammer / p.lots)) + 0.4 * set.typical, three = g => [0, 1, 2].map(g);
    const lots = three(c => f.lots * [set.lotsLow, 1, set.lotsHigh][c]), hours = three(c => (set.hoursBase + set.hoursPerLot * lots[c]) * [set.hoursSlow, 1, set.hoursStrong][c]);
    // Past hours cover the house from photos through pickup. pickupShare is how much of that was pickup, from the time clock.
    // Without it the two can't be told apart, so they stay one line and the plan isn't used, or pickup would be lost.
    const share = set.pickupShare > 0 && set.pickupShare < 1 ? set.pickupShare : 0, plan = share ? planHours(answers) : null;
    const m = { lots, normal: three(c => lots[c] * perLot * [set.priceLow, 1, set.priceHigh][c]), car: three(c => f.carValue * [0.5, 1, 1][c]), goldShare: set.goldShare, premium: set.premium, swing: three(c => hours[c] / hours[1]), split: !!share, cleanout: f.cleanout, planned: !!plan, plan: plan ? plan.says : '', cleanSays: f.clean ? f.clean.hoursSays : '', haulSays: f.clean ? f.clean.haulSays : '' };
    const costs = { photo: tenth(plan ? plan.hours : hours[1] * (1 - share)), pickup: tenth(hours[1] * share), admin: set.adminHours || 0, clean: f.hours, rate: set.rate, travel: set.travel, haul: f.haul, overhead: Math.max(0, num(overhead)) };
    const fees = [];
    if (f.sort) fees.push({ key: 'sort', kind: 'sort', label: 'Sorting fee', qty: 1, amount: set.sortFee, why: 'One day of sorting before photos' });
    if (f.cleanout) {
      const crew = f.hours * set.rate, cost = crew + f.haul, usd = n => '$' + Math.round(n).toLocaleString('en-US');
      fees.push({ key: 'cleanout', kind: 'other', label: 'Cleanout', amount: up50(Math.max(set.cleanoutMin, cost)), why: `${cost > set.cleanoutMin ? 'Covers our cost, rounded up to the next $50' : 'Our usual starting price'}, donations included${cost ? `. Our cost is ${usd(cost)}: ${usd(crew)} crew and ${usd(f.haul)} hauling and other` : ''}` });
    }
    const warnings = [];
    const gaps = f.clean ? [f.clean.noHours && 'people and hours', f.clean.noHaul && 'dump loads or junk removal'].filter(Boolean) : [];
    if (gaps.length) warnings.push(`The cleanout’s ${gaps.join(', and ')} aren’t entered, so its price could be too low.`);
    if (f.clean && f.clean.noPrice) warnings.push('The price of a dump load isn’t set up yet, so the loads aren’t counted.');
    if (f.car && !f.carValue) warnings.push('The car or boat isn’t counted yet. Add about what it could bring.');
    return { state: 'ok', model: m, costs, fees, min: f.cleanout ? 0 : set.minFee, warnings, assumed: f.assumed, basis: past.length, similar: near.map(p => ({ town: p.town, month: p.month, lots: p.lots, hammer: p.hammer, notes: String(p.notes).slice(0, 120) })) };
  }

  // The quote in three cases: 0 slow, 1 expected, 2 strong. Nothing here is saved, so any line can be tried.
  //   lines.fees   [{ kind, amount, qty }] what the client pays on top of commission. Sorting is qty days at amount a day.
  //   lines.min    minimum service fee, only charged when commission and sorting come to less
  //   lines.costs  hours, rate and dollars, as estimate() returns them
  //   lines.sale   an expected sale total typed in by hand. Slow and strong move with it.
  //   lines.typed  { photo, pickup } true when a person set those hours, so they don't swing with the size of the sale
  function work(m, lines) {
    const c = lines.costs, typed = lines.typed || {}, was = m.normal[1] + m.car[1], scale = lines.sale > 0 && was > 0 ? lines.sale / was : 1;
    const sort = lines.fees.filter(x => x.kind === 'sort').reduce((t, x) => t + num(x.qty) * num(x.amount), 0), other = lines.fees.filter(x => x.kind !== 'sort').reduce((t, x) => t + num(x.amount), 0);
    return [0, 1, 2].map(i => {
      const normal = m.normal[i] * scale, car = m.car[i] * scale, gold = normal * m.goldShare, rest = normal - gold, hammer = normal + car;
      const commission = gold * GOLD + (car ? CAR_FLAT + car * CAR : 0) + Math.min(rest, TIER) * LOW + Math.max(0, rest - TIER) * HIGH;
      const topUp = Math.max(0, num(lines.min) - commission - sort), fees = sort + other + topUp, premium = hammer * m.premium / 100;
      const hours = num(c.photo) * (m.planned || typed.photo ? 1 : m.swing[i]) + num(c.pickup) * (typed.pickup ? 1 : m.swing[i]) + num(c.admin) + num(c.clean), crew = hours * num(c.rate);
      const costs = crew + num(c.travel) + num(c.haul) + num(c.overhead);
      return { hammer, commission, premium, fees, topUp, hours, crew, costs, client: hammer - commission - fees, left: commission + fees + premium - costs };
    });
  }
  // The service fee that would make an expected sale pay for itself, on top of the other lines.
  const serviceNeeded = (m, lines) => up50(Math.max(0, -work(m, lines)[1].left - 5));

  // The headline. Says who comes up short first, with or without a cleanout.
  function verdict(m, r, before) {
    const usd = n => '$' + (Math.round(Math.abs(n) / 10) * 10).toLocaleString('en-US'), end = before ? ', before overhead' : '', short = i => r[i].left < -5, owes = i => r[i].client < -5;
    if (short(1) && owes(1)) return `We’d be ${usd(r[1].left)} short, and the client would owe us ${usd(r[1].client)}`;
    if (short(1)) return `We’d be ${usd(r[1].left)} short if it sells as expected${end}`;
    if (owes(1)) return m.cleanout ? `We’re covered${end}, but the client would owe us ${usd(r[1].client)}` : `Hard to make work: the client would owe us ${usd(r[1].client)}`;
    if (owes(0)) return `Works if it sells as expected${end}. In a slow sale the client would owe us ${usd(r[0].client)}`;
    return short(0) ? `Works if the sale goes as expected${end}` : `Good job to take, even if the sale is slow${end}`;
  }
  return { NEEDS, amountIn, cleanout, readAnswers, missingSettings, estimate, planHours, work, serviceNeeded, verdict, settingsOf };
});
