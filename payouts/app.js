/* Bird's Nest Auctions — Payout Portal */
(function () {
  'use strict';
  const Pager = window.Pager; // pager.js
  let checks = null; // check-tracking.js: what was really paid, and the commission account
  const M = window.PayoutMath, Steps = window.PayoutSteps, Mail = window.ClientEmails, Saved = window.SaveNote; // save-note.js: the "All changes saved" note
  const qs = new URLSearchParams(location.search);
  // Another server can only be named while testing on this computer, so a link can never send someone's password elsewhere.
  const API = (/^(localhost|127\.0\.0\.1)$/.test(location.hostname) && qs.get('api')) || 'https://bna-proxy.onrender.com/payouts/api';
  const WEBSITE = 'www.birdsnestauctions.com';
  const CONTACT = 'thenest@birdsnestauctions.com', PHONE = '603-556-8295'; // the number on the website
  const DAY = 86400000;
  const app = document.getElementById('app');

  // ---------- small helpers ----------
  const esc = s => String(s == null ? '' : s).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const money = M.money;
  const truthy = M.truthy;
  const nowIso = () => new Date().toISOString();
  const fmtDate = d => { const x = new Date(d); return isNaN(x) ? '—' : x.toLocaleDateString('en-US', { month: 'short', day: 'numeric', year: 'numeric' }); };
  const fmtShort = d => { const x = new Date(d); return isNaN(x) ? '—' : x.toLocaleDateString('en-US', { month: 'short', day: 'numeric' }); };
  const store = {
    get(k) { try { return sessionStorage.getItem(k); } catch (e) { return null; } },
    set(k, v) { try { v == null ? sessionStorage.removeItem(k) : sessionStorage.setItem(k, v); } catch (e) {} },
  };
  let session = store.get('bna_payout_session');
  let me = JSON.parse(store.get('bna_payout_user') || 'null');

  function toast(msg, err) {
    document.querySelectorAll('.toast').forEach(t => t.remove());
    const t = document.createElement('div');
    t.className = 'toast' + (err ? ' err' : ''); t.setAttribute('role', 'status'); t.textContent = msg;
    document.body.appendChild(t); setTimeout(() => t.remove(), err ? 7000 : 2500);
  }
  async function api(path, body) {
    const done = body ? Saved.sending(path) : () => {};
    try { const json = await ask(path, body); done(true); return json; } catch (e) { done(false); throw e; }
  }
  async function ask(path, body) {
    const r = await fetch(API + path, {
      method: body ? 'POST' : 'GET',
      headers: { 'Content-Type': 'application/json', ...(session ? { Authorization: 'Bearer ' + session } : {}) },
      body: body ? JSON.stringify(body) : undefined,
    }).catch(() => { throw new Error('Can’t reach the portal server. It may be waking up; try again in a minute.'); });
    const json = await r.json().catch(() => ({}));
    if (r.status === 401 && json.bidpath && session) { bidpathBar(); throw new Error('BidPath needs you to sign in again.'); }
    if (r.status === 401 && path === '/login') throw new Error(json.error || 'BidPath did not accept that username and password.');
    if (r.status === 401) { signOut(json.error || 'Please sign in again.'); throw Object.assign(new Error(json.error || 'Signed out'), { status: 401 }); }
    if (!r.ok) throw Object.assign(new Error(json.error || `Request failed (${r.status})`), { status: r.status });
    return json;
  }
  const save = (tab, rows) => api('/save', { tab, rows });
  function signOut(msg) { document.querySelectorAll('.bp-bar,.bp-again').forEach(x => x.remove()); session = null; me = null; P = null; if (profitPage) profitPage.clear(); if (consPage) consPage.clear(); store.set('bna_payout_session', null); store.set('bna_payout_user', null); renderLogin(msg); }
  function loading(text) { app.innerHTML = nav() + `<div class="wrap"><p class="sub">${esc(text || 'Loading…')}</p></div>`; }
  function fail(e) { if (e.status === 401 && !session) return; // the sign-in form is already showing
    app.innerHTML = nav() + `<div class="wrap"><div class="badbox">${esc(e.message)}</div><p><button class="btn" data-act="reload">Try again</button></p></div>`; }

  const TABS = [['', 'Home'], ['quotes', 'Quotes'], ['consignment', 'Consignment'], ['cards', 'Projects'], ['cleanout', 'Cleanout'], ['payout', 'Payout']];
  // Example walkthrough items never show in the live tool, only in the practice copy. The real lists turn them on.
  const walksOn = k => !window.Scorecard.WALKS[k].example || !!window.PRACTICE;
  const FORMS = ['visit', 'walkphoto', 'walkpickup', 'walkcleanout'];
  const tabOf = s => { if (s.type === 'consignment') return TABS.find(t => t[0] === 'consignment'); const k = window.Scorecard.phaseOf(s); return TABS.find(t => t[0] === k) || TABS[2]; };
  function nav() {
    const at = decodeURIComponent(location.hash.slice(1)).split('/')[0];
    const on = ['card', 'sale', 'statement', 'pickup', ...FORMS].includes(at) ? (S ? tabOf(S.data.Sales[0])[0] : '-') : at === 'refunds' || at === 'paid' ? 'payout' : at === 'prep' || at === 'live' ? 'cards' : at === 'checkin' ? 'consignment' : at;
    return `<nav class="top noprint"><div class="in"><a href="#"><img src="logo.webp" alt="Bird’s Nest Auctions home"></a>
      <div class="links">${[...TABS, ...(me && me.profit ? [['profit', 'Profit']] : [])].map(([k, t]) => `<a href="#${k}"${on === k ? ' class="on"' : ''}>${t}</a>`).join('')}</div>
      <div class="who">${esc(me ? me.name : '')} <button class="btn small" data-act="signout">Sign out</button></div></div></nav>`;
  }

  // ---------- login ----------
  function renderLogin(msg) {
    app.innerHTML = `<div class="wrap"><div class="login panel"><img src="logo.webp" alt="Bird’s Nest Auctions">
      <h1>Bird’s Nest Project Tracker</h1><p class="sub">Sign in with your BidPath login.</p>
      ${msg ? `<div class="warnbox">${esc(msg)}</div>` : ''}
      ${loginForm}</div></div>`;
    wireLogin(app, () => route());
  }
  const loginForm = `<form class="login-form" id="login-form"><label class="field" for="lg-user">BidPath username<input type="text" id="lg-user" autocomplete="username" required></label>
      <label class="field" for="lg-pass">Password<input type="password" id="lg-pass" autocomplete="current-password" required></label>
      <button class="btn primary" type="submit" id="lg-btn">Sign in</button></form>`;
  function wireLogin(box, then) {
    const find = id => box.querySelector('#' + id);
    box.querySelector('.login-form').addEventListener('submit', async e => {
      e.preventDefault();
      const btn = find('lg-btn'); btn.disabled = true; btn.textContent = 'Signing in…';
      try {
        const r = await api('/login', { username: find('lg-user').value.trim(), password: find('lg-pass').value });
        session = r.session; me = r.user;
        store.set('bna_payout_session', session); store.set('bna_payout_user', JSON.stringify(me));
        then();
      } catch (err) { btn.disabled = false; btn.textContent = 'Sign in'; toast(err.message, true); }
    });
  }
  // Only BidPath's part ran out. The page stays as it is, so nothing typed on it is lost.
  function bidpathBar() {
    if (document.querySelector('.bp-bar')) return;
    const bar = document.createElement('div'); bar.className = 'bp-bar noprint'; bar.setAttribute('role', 'status');
    bar.innerHTML = '<span>BidPath needs you to sign in again. Notes, checklists and fees still work.</span> <button type="button" class="btn small">Sign in to BidPath</button>';
    bar.querySelector('button').addEventListener('click', () => {
      const d = document.createElement('dialog'); d.className = 'bp-again'; d.setAttribute('aria-label', 'Sign in to BidPath');
      d.innerHTML = `<h2>Sign in to BidPath</h2><p class="sub">Your page stays the way you left it.</p>${loginForm}<button type="button" class="btn small link" data-close>Not now</button>`;
      const was = me && me.name;
      d.addEventListener('close', () => d.remove());
      d.querySelector('[data-close]').addEventListener('click', () => d.close());
      document.body.appendChild(d); d.showModal();
      wireLogin(d, () => {
        d.close(); bar.remove();
        if (me.name !== was) return route(); // someone else took over, so show their page
        toast('You’re signed in.');
        if (document.getElementById('auc-list')) showAuctions();
      });
    });
    document.body.prepend(bar);
  }

  // ---------- shared: sale state ----------
  function dueInfo(sale) {
    const d = window.Scorecard.payoutDue(sale);
    if (!d) return { chip: '<span class="chip plain">No close date</span>', days: 9999, why: '' };
    const target = new Date(d.day + 'T12:00:00'), days = Math.round((target - new Date(new Date().setHours(12, 0, 0, 0))) / DAY);
    const chip = days < 0 ? `<span class="chip bad">${-days} day${days === -1 ? '' : 's'} late</span>` : days <= 7 ? `<span class="chip warn">${days === 0 ? 'Due today' : `In ${days} day${days === 1 ? '' : 's'}`}</span>` : `<span class="chip ok">In ${days} days</span>`;
    return { chip, days, target, why: d.why };
  }
  function stageOf(sale, payees) {
    if (sale.stage === 'paid') return { n: 4, text: 'Paid' };
    const open = Number(sale.openCount) || 0;
    const due = payees.filter(p => p.rate !== 'house' && Number(p.payout) > 0);
    const paid = due.filter(p => p.paidAt).length;
    if (open) return { n: 1, text: `${open} decision${open === 1 ? '' : 's'} needed` };
    if (paid) return { n: 3, text: `${paid} of ${due.length} paid` };
    if (due.length !== 1 || sale.type === 'consignment') return due.some(p => Steps.recorded(p)) ? { n: 3, text: 'Closing out' } : { n: 2, text: 'Ready to close out' };
    const at = Steps.stepOf(due[0]);
    return { n: ['confirm', 'wait', 'bank'].includes(at.step) ? 2 : 3, text: at.text };
  }

  // ---------- sales dashboard ----------
  const isPresale = s => /^P/.test(String(s.auctionId));
  const isClosedSale = s => !isPresale(s) && (s.bidpathStatus ? s.bidpathStatus === 'CLOSED' : true);
  const hasCleanout = s => s.cleanout === 'yes';
  const cleanoutDay = s => String(s.cleanoutDate || '').slice(0, 10);
  const cleanoutChip = s => hasCleanout(s) ? ` <span class="chip warn">Cleanout${cleanoutDay(s) ? ' ' + fmtShort(cleanoutDay(s) + 'T12:00:00') : ''}</span>` : '';
  const payeeHref = (id, key) => `#sale/${esc(id)}/${encodeURIComponent(key)}`;
  // What the check found on one auction, in words, and when it last ran.
  const many = n => `${n} thing${n === 1 ? '' : 's'} to look at`;
  function checkLine(at, missed, n) {
    if (!at) return `<span class="chip plain">${n ? many(n) + ', not fully checked yet' : 'Not checked yet'}</span> <span class="meta">Use Refresh from BidPath to run the check.</span>`;
    const gap = String(missed || '').split(',').map(k => ({ bills: 'the buyers’ bills', initials: 'the Consignor # on each lot' })[k]).filter(Boolean).join(' or ');
    return `<span class="chip ${n || gap ? 'warn' : 'ok'}">${n ? many(n) : gap ? 'Partly checked' : 'Checked, all clear'}</span> <span class="meta">Checked ${stampAt(at)}.${gap ? ` BidPath wouldn’t show ${gap}, so that part wasn’t checked.` : ''}</span>`;
  }
  // Everything to settle, across every auction waiting to be paid out.
  // one: just this auction's, for its own page.
  function decisionsHtml(list, one) {
    if (!list) return '';
    const busy = list.filter(d => d.items.length), clear = list.filter(d => !d.items.length && d.checkedAt && !d.missed), rest = list.filter(d => !d.items.length && !clear.includes(d)), n = busy.reduce((t, d) => t + d.items.length, 0);
    const line = d => f => `<li><div><b>${esc(f.text)}</b>${f.payeeName && f.kind !== 'mismatch' ? `<div class="meta">${esc(f.payeeName)}</div>` : ''}${f.holds ? '' : '<div class="meta">Doesn’t hold up the payout</div>'}</div>
      <div class="amt">${f.amount === '' ? '' : money(f.amount)}</div><a class="btn small" href="${f.payee && f.kind !== 'mismatch' && f.holds ? payeeHref(d.auctionId, f.payee) : `#sale/${esc(d.auctionId)}`}" data-jump="decide">Open</a></li>`;
    return `<section class="panel" id="needs"><div class="head"><h2 style="margin:0">${one ? 'Refunds and questions' : 'Needs a decision'}${n ? ` (${n})` : ''}</h2>${list.length && !one ? '<button class="btn small" data-act="check-all">Check every auction now</button>' : ''}</div>
      <p class="meta" style="margin:4px 0 0">Refunds and anything that looks off, ${one ? 'on this auction' : 'from every auction waiting to be paid'}. Checked each morning.</p>
      ${busy.map(d => `<div class="needs"><div class="row"><a href="#sale/${esc(d.auctionId)}"><b>${esc(d.name)}</b></a>${checkLine(d.checkedAt, d.missed, d.items.length)}</div>
        <ul>${d.items.slice(0, 6).map(line(d)).join('')}</ul>${d.items.length > 6 ? `<details><summary>${d.items.length - 6} more</summary><ul>${d.items.slice(6).map(line(d)).join('')}</ul></details>` : ''}</div>`).join('')}
      ${rest.map(d => `<div class="needs"><div class="row"><a href="#sale/${esc(d.auctionId)}"><b>${esc(d.name)}</b></a>${checkLine(d.checkedAt, d.missed, 0)}</div></div>`).join('')}
      ${clear.length ? `<div class="needs"><span class="chip ok">Checked, all clear</span> ${clear.map(d => `<a href="#sale/${esc(d.auctionId)}">${esc(d.name)}</a> <span class="meta">${stampAt(d.checkedAt)}</span>`).join(', ')}</div>` : ''}
      ${list.length ? '' : '<p class="empty">No auctions are waiting on a payout.</p>'}</section>`;
  }
  // The table of what's waiting to be paid. Payout shows the estate sales in it, and Consignment shows the consignments.
  function payoutTable(data, sales) {
    let total = 0, late = 0, lateN = 0, soon = 0, soonN = 0, owed = 0, open = 0, checks = 0;
    // One line for each consignor on a consignment auction. BNA's own items don't get one.
    const consignorRow = (s, p) => {
      const n = Number(p.openCount) || 0, amt = Number(p.payout) || 0;
      const st = p.paidAt ? `<span class="chip ok">Paid ${fmtShort(p.paidAt)}</span>` : amt < 0 ? '<span class="chip bad">Owes us</span>' : n ? `<span class="chip warn">${n} decision${n === 1 ? '' : 's'} needed</span>` : String(p.openCount ?? '') === '' ? '<span class="chip plain">Open to check</span>' : `<span class="chip ${Steps.stepOf(p).act ? 'warn' : 'plain'}">${esc(Steps.stepOf(p).text)}</span>`;
      return `<tr class="click payee-row" data-go="${payeeHref(s.auctionId, p.payeeKey)}"><td colspan="4"><a href="${payeeHref(s.auctionId, p.payeeKey)}"><b>${esc(p.name || p.payeeKey)}</b></a><div class="meta">${esc(s.name)}</div></td>
        <td class="r"><b>${money(amt)}</b></td><td></td><td></td><td>${st}</td></tr>`;
    };
    const rows = sales.map(s => {
      const payees = data.Payees.filter(p => String(p.auctionId) === String(s.auctionId));
      const d = dueInfo(s), est = Number(s.estPayout) || 0;
      total += est; checks += Number(s.checks) || 0; open += Number(s.openCount) || 0; owed += Math.max(0, Number(s.owedByBuyers) || 0);
      if (d.days < 0) { late += est; lateN++; } else if (d.days <= 7) { soon += est; soonN++; }
      const st = stageOf(s, payees), cons = s.type === 'consignment' ? payees.filter(p => p.rate !== 'house' && !['CLIENT', 'UNASSIGNED', 'BNA'].includes(String(p.payeeKey)) && (Number(p.payout) || p.paidAt)).sort((a, b) => !!a.paidAt - !!b.paidAt || String(a.name).localeCompare(String(b.name))) : [];
      const dueN = cons.filter(p => Number(p.payout) > 0), paidN = dueN.filter(p => p.paidAt).length;
      const owedCell = s.invoiceAccess === 'no' ? '<span class="meta">No invoice access</span>'
        : Number(s.owedByBuyers) > 0 ? `<b style="color:var(--bad)">${money(s.owedByBuyers)}</b>` : '<span class="meta">$0.00</span>';
      return { days: d.days, html: `<tr class="click" data-go="#sale/${esc(s.auctionId)}">
        <td><b>${esc(s.name)}</b>${s.needsSetup === 'yes' ? ' <span class="chip warn">Needs setup</span>' : ''}${cleanoutChip(s)}<div class="meta">${s.type === 'consignment' ? 'Consignment' : 'Estate sale'}${s.clientName ? ' · ' + esc(s.clientName) : ''}${s.saleNo ? ' · Sale ' + esc(s.saleNo) : ''}</div></td>
        <td>${fmtShort(s.closeDate)}</td><td class="r">${money(s.soldTotal)}</td><td class="r">${owedCell}</td>
        <td class="r"><b>${money(est)}</b></td><td class="r">${esc(s.checks || 0)}</td>
        <td style="white-space:nowrap">${d.target ? fmtShort(d.target) : '—'}<br>${d.chip}<div class="meta">${esc(d.why)}</div></td>
        <td><div style="font-weight:500">${cons.length ? `${paidN} of ${dueN.length} paid` : esc(st.text)}</div>${cons.length ? (Number(s.openCount) ? `<div class="meta">${esc(st.text)}</div>` : '') : `<div class="steps">${[1, 2, 3].map(i => `<i class="${i < st.n ? 'on' : ''}"></i>`).join('')}</div>`}</td></tr>${cons.map(p => consignorRow(s, p)).join('')}` };
    }).sort((a, b) => a.days - b.days);
    return { total, late, lateN, soon, soonN, owed, open, checks, html: `<div class="tbl"><table>
        <thead><tr><th>Sale</th><th>Closed</th><th class="r">Sold for</th><th class="r">Owed by buyers</th><th class="r">Est. payout</th><th class="r">Checks</th><th>Mail by</th><th>Stage</th></tr></thead>
        <tbody>${rows.map(r => r.html).join('') || '<tr><td colspan="8" class="empty" style="padding:16px">No closed sales waiting on a payout.</td></tr>'}</tbody>
      </table></div>` };
  }
  async function renderPayouts() {
    loading('Loading payouts…');
    let data, asks;
    try { [data, asks] = await Promise.all([api('/overview'), api('/decisions').catch(e => { if (e.status === 401) throw e; return null; })]); } catch (e) { return fail(e); }
    // The totals cover everything we have to pay, so the cash set aside is right. Consignments are listed on their own page.
    const sales = data.Sales.filter(s => C.phaseOf(s) === 'payout'), cons = sales.filter(s => s.type === 'consignment'), { total, late, lateN, soon, soonN, owed, open, checks } = payoutTable(data, sales);
    const theirs = new Set(cons.map(s => String(s.auctionId))), consAsks = (asks || []).filter(d => theirs.has(String(d.auctionId))).reduce((n, d) => n + d.items.length, 0);
    app.innerHTML = nav() + `<div class="wrap">
      <div class="head"><div><h1>Payout</h1><div class="sub">Checks are due 28 days after pickup, or 28 days after the auction for consignors.</div></div>
        <div class="row"><a class="btn" href="#refunds">Refunds</a><a class="btn" href="#paid">Finished payouts</a><button class="btn" data-act="add-sale">Add from BidPath</button></div></div>
      <section class="stats">
        <div class="stat lead"><div class="label">Set aside for payouts</div><div class="v">${money(total)}</div><div class="n">${sales.length} closed sale${sales.length === 1 ? '' : 's'}, ${checks} checks · estimate</div></div>
        <div class="stat ${late ? 'bad' : ''}"><div class="label">Past due</div><div class="v">${money(late)}</div><div class="n">${lateN} sale${lateN === 1 ? '' : 's'}</div></div>
        <div class="stat"><div class="label">Due in 7 days</div><div class="v">${money(soon)}</div><div class="n">${soonN} sale${soonN === 1 ? '' : 's'}</div></div>
        <div class="stat ${owed ? 'bad' : ''}"><div class="label">Still owed by buyers</div><div class="v">${money(owed)}</div><div class="n">Collect before paying out</div></div>
        <div class="stat"><div class="label">Decisions to make</div><div class="v">${open}</div><div class="n">Holding up a payout</div></div>
      </section>
      ${cons.length ? `<a class="todo cg-link" href="#consignment/closed"><b>Consignment</b><span>${cons.length} closed auction${cons.length === 1 ? '' : 's'}, about ${money(cons.reduce((n, s) => n + (Number(s.estPayout) || 0), 0))} to pay out${consAsks ? `, ${consAsks} decision${consAsks === 1 ? '' : 's'} to make` : ''}. Counted in the totals above.</span><span class="btn small">Open Consignment</span></a>` : ''}
      ${decisionsHtml(asks && asks.filter(d => !theirs.has(String(d.auctionId))))}
      <section class="panel" style="padding:12px 0 0"><h2 style="padding:0 16px">Pending payouts</h2>${payoutTable(data, sales.filter(s => s.type !== 'consignment')).html}</section>
      <p class="meta">Looking for one that’s already paid? See <a href="#paid">Finished payouts</a>.</p>
      <p class="meta">Estimates update each time a sale is opened, and every morning.</p></div>`;
  }

  function newProjectModal() {
    const bg = document.createElement('div'); bg.className = 'modal-bg';
    bg.innerHTML = `<div class="modal" role="dialog" aria-modal="true" aria-labelledby="ns-title"><h2 id="ns-title">New project</h2>
      <p class="sub">Start it at the quote or once the contract is signed. You can add the rest later.</p>
      <form id="ns-form" style="display:grid;gap:12px">
        <fieldset style="border:none;padding:0;margin:0;display:flex;gap:16px;flex-wrap:wrap"><legend class="label" style="margin-bottom:4px">Where is it now?</legend>
          <label><input type="radio" name="ns-stage" value="estimate" checked> Quote</label><label><input type="radio" name="ns-stage" value="prep"> Contract signed</label></fieldset>
        <label class="field" for="ns-name">Street and town<input type="text" id="ns-name" required placeholder="e.g. 12 Oak St, Derry"></label>
        <p class="meta" style="margin:0">For an estate sale. Consignors and consignment auctions start on the <a href="#consignment" data-close>Consignment</a> page.</p>
        <div class="row"><label class="field" for="ns-client">Client name<input type="text" id="ns-client"></label><label class="field" for="ns-email">Client email<input type="email" id="ns-email"></label><label class="field" for="ns-phone">Client phone<input type="tel" id="ns-phone"></label></div>
        <div class="row"><label class="field" for="ns-photo">Photo day<input type="date" id="ns-photo"></label></div>
        <div class="row" style="align-items:center"><label><input type="checkbox" id="ns-clean"> This job includes a cleanout</label>
          <label class="field" for="ns-cday" id="ns-cday-wrap" hidden>Cleanout day<input type="date" id="ns-cday"></label></div>
        <div class="row"><button class="btn primary" type="submit" id="ns-go">Start project</button><button class="btn" type="button" data-close>Cancel</button></div>
      </form></div>`;
    document.body.appendChild(bg);
    bg.addEventListener('click', e => { if (e.target === bg || e.target.closest('[data-close]')) bg.remove(); });
    document.getElementById('ns-clean').addEventListener('change', e => { document.getElementById('ns-cday-wrap').hidden = !e.target.checked; });
    document.getElementById('ns-form').addEventListener('submit', async e => {
      e.preventDefault();
      const b = document.getElementById('ns-go'); b.disabled = true;
      try {
        const day = document.getElementById('ns-photo').value, talk = day && bg.querySelector('input[name=ns-stage]:checked').value === 'estimate';
        const r = await api('/create', { name: document.getElementById('ns-name').value.trim(), type: 'estate',
          clientName: document.getElementById('ns-client').value.trim(), clientEmail: document.getElementById('ns-email').value.trim(),
          photoDate: talk ? '' : document.getElementById('ns-photo').value,
          stage: bg.querySelector('input[name=ns-stage]:checked').value, address: document.getElementById('ns-name').value.trim(), clientPhone: document.getElementById('ns-phone').value.trim(),
          ...(document.getElementById('ns-clean').checked ? { cleanout: 'yes', cleanoutDate: document.getElementById('ns-cday').value } : {}) });
        if (talk) await api('/answer', { auctionId: r.id, key: 'talkPhotos', note: day });
        bg.remove(); toast('Project started.'); location.hash = '#card/' + r.id;
      } catch (err) { b.disabled = false; toast(err.message, true); }
    });
    document.getElementById('ns-name').focus();
  }

  async function addSaleModal() {
    const bg = document.createElement('div'); bg.className = 'modal-bg';
    bg.innerHTML = `<div class="modal" role="dialog" aria-modal="true" aria-labelledby="add-title"><h2 id="add-title">Add from BidPath</h2><p class="sub">Loading auctions from BidPath…</p></div>`;
    document.body.appendChild(bg);
    const close = () => bg.remove();
    bg.addEventListener('click', e => { if (e.target === bg || e.target.closest('[data-close]')) close(); });
    let list, have;
    try { [list, have] = await Promise.all([api('/auctions'), api('/overview')]); }
    catch (e) { bg.querySelector('.modal').innerHTML = `<div class="badbox">${esc(e.message)}</div><button class="btn" data-close>Close</button>`; return; }
    const known = new Set(have.Sales.map(s => String(s.auctionId)));
    const fresh = list.filter(a => !known.has(String(a.id)));
    bg.querySelector('.modal').innerHTML = `<h2 id="add-title">Add from BidPath</h2><p class="sub">For a sale with no record yet. If it already has a project page, open that and use Link instead, so its notes and fees come along.</p>
      <form id="add-form" style="display:grid;gap:12px">
      <label class="field" for="add-auction">Auction<select id="add-auction" required><option value="">Choose a sale…</option>
        ${fresh.map(a => `<option value="${esc(a.id)}">${esc(a.name)} · ${a.status === 'CLOSED' ? 'closed' : a.status === 'UPCOMING' ? 'upcoming, closes' : 'live, closes'} ${fmtShort(a.closeDate)}</option>`).join('')}</select></label>
      <fieldset style="border:none;padding:0;margin:0;display:flex;gap:16px"><legend class="label" style="margin-bottom:4px">Type</legend>
        <label><input type="radio" name="add-type" value="estate" checked> Estate sale (one client)</label>
        <label><input type="radio" name="add-type" value="consignment"> Consignment (several consignors)</label></fieldset>
      <div class="row" id="add-client"><label class="field" for="add-name">Client name<input type="text" id="add-name"></label>
        <label class="field" for="add-email">Client email<input type="email" id="add-email"></label></div>
      <div class="row"><button class="btn primary" type="submit" id="add-go">Add and pull lots</button><button class="btn" type="button" data-close>Cancel</button></div>
      </form><p class="meta">Once the auction closes, the portal saves each lot’s sold price. Any later drop in price, or a lot changing to unsold, shows up as a refund to review.</p>`;
    bg.querySelectorAll('input[name=add-type]').forEach(r => r.addEventListener('change', () => {
      document.getElementById('add-client').hidden = bg.querySelector('input[name=add-type]:checked').value !== 'estate';
    }));
    document.getElementById('add-form').addEventListener('submit', async e => {
      e.preventDefault();
      const id = document.getElementById('add-auction').value; if (!id) return;
      const type = bg.querySelector('input[name=add-type]:checked').value;
      const btn = document.getElementById('add-go'); btn.disabled = true; btn.textContent = 'Pulling lots from BidPath…';
      try {
        const r = await api('/sync', { auctionId: id, type, clientName: document.getElementById('add-name').value.trim(), clientEmail: document.getElementById('add-email').value.trim() });
        close(); toast(`Pulled ${r.synced} lots.`); location.hash = (type === 'consignment' ? '#card/' : '#sale/') + id;
      } catch (err) { btn.disabled = false; btn.textContent = 'Add and pull lots'; toast(err.message, true); }
    });
  }

  // ---------- sale page ----------
  let S = null; // { id, data, result, base, selected }
  async function loadSale(id) {
    const [data] = await Promise.all([api('/sale/' + id), loadMailSetup()]);
    if (!data.Sales.length) throw new Error('This sale isn’t in the portal yet.');
    if (!S || S.id !== String(id)) { feeKind = 'sort'; waiving = null; }
    ['Notes', 'Deposits', 'Contacts', 'Answers'].forEach(t => { data[t] = data[t] || []; });
    S = { id: String(id), data, selected: S && S.id === String(id) ? S.selected : null };
    unsent();
    recompute();
  }
  function baselineLots() {
    const adj = {}; S.data.Adjustments.filter(a => a.status !== 'void').forEach(a => { adj[String(a.lotNo)] = a; });
    return S.data.Lots.map(l => adj[String(l.lotNo)] ? { ...l, price: adj[String(l.lotNo)].origPrice, status: 'SOLD' } : l);
  }
  function recompute() {
    const d = S.data, sale = d.Sales[0];
    const input = { sale, lots: d.Lots, fees: d.Fees, adjustments: d.Adjustments, payees: d.Payees, deposits: d.Deposits };
    S.result = M.compute(input);
    S.base = M.compute({ ...input, lots: baselineLots(), adjustments: [] });
    persistSummary();
  }
  let persistTimer = null;
  function persistSummary() {
    clearTimeout(persistTimer);
    const cur = S; // keep this sale even if the page changes before the save runs
    persistTimer = setTimeout(async () => {
      const S = cur;
      const sale = S.data.Sales[0], r = S.result;
      const want = { soldTotal: r.soldTotal, estPayout: r.payoutTotal, feeTotal: r.feeTotal, checks: r.checks, openCount: r.openCount };
      const changed = Object.keys(want).some(k => String(sale[k]) !== String(want[k]));
      const cons = sale.type === 'consignment';
      const payeeRows = r.payees.filter(p => String((p.row || {}).payout) !== String(p.payout) || (cons && String((p.row || {}).openCount) !== String(p.holds.length)))
        .map(p => ({ auctionId: S.id, payeeKey: p.key, name: p.name, email: p.email, rate: p.rate, payout: p.payout, ...(cons ? { openCount: p.holds.length } : {}) }));
      try {
        if (changed) { await save('Sales', [{ auctionId: S.id, ...want }]); Object.assign(sale, want); }
        if (payeeRows.length) {
          await save('Payees', payeeRows);
          payeeRows.forEach(pr => { const row = S.data.Payees.find(p => String(p.payeeKey) === pr.payeeKey); row ? Object.assign(row, pr) : S.data.Payees.push(pr); });
        }
      } catch (e) { toast('Couldn’t save the payout estimate: ' + e.message, true); }
    }, 600);
  }

  async function renderSale(id, key) {
    if (!S || S.id !== String(id)) { loading('Loading sale…'); try { await Promise.all([loadSale(id), loadMailSetup()]); } catch (e) { return fail(e); } }
    else recompute();
    let sale = S.data.Sales[0];
    // A live auction whose close date has passed: pull it once so the snapshot happens.
    if (!isPresale(sale) && sale.bidpathStatus && sale.bidpathStatus !== 'CLOSED' && sale.closeDate && new Date(sale.closeDate) < new Date() && !S.autoSynced) {
      S.autoSynced = true;
      try { await api('/sync', { auctionId: S.id }); S = null; await loadSale(id); S.autoSynced = true; sale = S.data.Sales[0]; } catch (e) { toast(e.message, true); }
    }
    const r = S.result, d = dueInfo(sale), pre = isPresale(sale), closed = isClosedSale(sale);
    const cons = sale.type === 'consignment' && closed;
    if (cons && key) return renderConsignor(key, d);
    if (cons) S.selected = null; // each consignor is closed out on their own page
    else if (closed && !S.selected) S.selected = onlyPayee(); // one client, so the payment steps are always showing
    const blocking = r.flags.length;
    const sub = pre ? `Not in BidPath yet${sale.photoDate ? ' · photo day ' + fmtDate(sale.photoDate + 'T12:00:00') : ''}`
      : !closed ? `Sale ${esc(sale.saleNo)} · ${sale.bidpathStatus === 'UPCOMING' ? 'upcoming' : 'live'} in BidPath · closes ${fmtDate(sale.closeDate)}`
      : `Sale ${esc(sale.saleNo)} · closed ${fmtDate(sale.closeDate)} · mail by ${d.target ? fmtDate(d.target) : '—'} ${d.chip}${d.why ? ` · ${d.why}` : ''}`;
    app.innerHTML = nav() + `<div class="wrap">
      <div class="head"><div><a href="#${sale.type === 'consignment' ? 'consignment' : 'payout'}" class="meta">← ${sale.type === 'consignment' ? 'Consignment' : 'Payout'}</a><h1>${esc(sale.name)}</h1>
        ${sale.presaleName && sale.presaleName !== sale.name ? `<div class="meta">${esc(sale.presaleName)}</div>` : ''}<div class="sub">${sub}</div></div>
        <div class="row"><a class="btn" href="#card/${esc(S.id)}">${sale.type === 'consignment' ? 'Auction page' : 'Project page'}</a>${closed ? `<a class="btn" href="#pickup/${esc(S.id)}">Pickup</a>` : ''}${pre ? '' : `<button class="btn" data-act="sync">Refresh from BidPath</button>${closed && sale.stage !== 'paid' ? '<button class="btn" data-act="paid-outside">Paid outside the portal</button>' : ''}`}${closed && !cons ? `<a class="btn primary" href="#statement/${esc(S.id)}/CLIENT">Print payout summary</a>` : ''}</div></div>
      ${sale.stage === 'paid' && sale.paidOutside === 'yes' ? `<div class="warnbox" style="background:var(--ok-bg);color:var(--ok)">Paid outside the portal${sale.paidOutsideNote ? ': ' + esc(sale.paidOutsideNote) : ''}. Kept here for reference.</div>` : ''}
      <div id="paid-outside"></div>
      ${hasCleanout(sale) ? cleanoutHtml(sale) : ''}
      ${pre ? linkHtml() : `<div class="meta">Last pulled from BidPath ${sale.lastSync ? new Date(sale.lastSync).toLocaleString() : 'never'}${sale.invoiceAccess === 'no' ? ' · <b>Invoices are blocked for your BidPath login</b>, so buyer balances and refunds made before this sale was added can’t be checked.' : ''}</div>`}
      ${closed && !cons ? nextStepHtml(S.selected) : ''}
      ${saleSettings(sale)}
      ${closed ? `<section class="stats">
        <div class="stat lead"><div class="label">Estimated payout</div><div class="v">${money(r.payoutTotal)}</div><div class="n">${r.checks} check${r.checks === 1 ? '' : 's'}${blocking ? ' · not final yet' : ''}</div></div>
        <div class="stat"><div class="label">Sold for</div><div class="v">${money(r.soldTotal)}</div><div class="n">After refunds</div></div>
        <div class="stat ${Number(sale.owedByBuyers) > 0 ? 'bad' : ''}"><div class="label">Still owed by buyers</div><div class="v">${sale.invoiceAccess === 'no' ? '—' : money(Math.max(0, Number(sale.owedByBuyers) || 0))}</div><div class="n">Unpaid invoices</div></div>
        <div class="stat ${blocking ? 'bad' : ''}"><div class="label">Needs a decision</div><div class="v">${blocking}</div><div class="n">${blocking ? 'Resolve before close-out' : 'All clear'}</div></div>
      </section>
      ${sale.type !== 'consignment' ? `<section class="panel" id="client-check">${clientCheckHtml(sale)}</section>` : ''}
      <section class="panel" id="decide"><div class="row" style="margin-bottom:8px"><h2 style="margin:0">Needs a decision</h2>${S.only ? '' : checkLine(sale.checkedAt, sale.checksMissed, S.result.flags.length + S.result.looks.length)}</div>${flagsHtml()}</section>
      ${cons ? '' : `<section class="panel" id="fees">${feePanelHtml()}</section>`}
      <section class="panel" id="who"><h2>${cons ? 'Consignors' : 'Who gets paid'}</h2>${cons ? consignorsDone() : ''}${payeesHtml()}</section>
      ${S.selected ? `<section class="panel" id="closeout">${closeoutHtml(S.selected)}</section>` : ''}
      <section class="panel" id="money">${checks.panelHtml()}</section>` : `<section class="stats">
        <div class="stat"><div class="label">Fees logged</div><div class="v">${money(r.feeTotal)}</div><div class="n">Deducted from the payout</div></div>
        ${pre ? '' : `<div class="stat"><div class="label">Current bids</div><div class="v">${money(r.soldTotal)}</div><div class="n">Not final until the auction closes</div></div>`}
      </section>
      <section class="panel" id="fees"><h2>Fees</h2>${feesHtml()}</section>`}
      ${closed ? `<section class="panel"><h2>Refunds on this sale</h2>${saleRefundsHtml()}</section>` : ''}
      ${pre ? '' : `<section class="panel"><h2>Lots</h2>${lotsHtml()}</section>`}
    </div>`;
    land();
  }

  // What still has to be settled before this person's total is final, in words. Empty when it is.
  function unsettled(p) {
    const sale = S.data.Sales[0], fees = sale.type === 'consignment' ? C.payeeFeeCheck(p) : C.feeCheck(sale, S.result), n = p.holds.length;
    return n ? `First settle the ${n === 1 ? 'open decision' : `${n} open decisions`} below.` : C.cleanoutLeft(sale) ? 'First finish the cleanout.' : fees !== 'ok' ? 'First sign off on the fees below.' : '';
  }
  const onlyPayee = () => { const due = S.result.payees.filter(p => p.rate !== 'house' && p.key !== 'UNASSIGNED' && p.payout > 0); return due.length === 1 ? due[0].key : null; };
  // The next step to get this person paid, at the top of the page. The full list of steps is further down.
  function nextStepHtml(key) {
    const p = key && S.result.payees.find(x => x.key === key), row = (p && p.row) || {}, sale = S.data.Sales[0], cons = sale.type === 'consignment';
    if (!p || row.paidAt || !(p.payout > 0) || (sale.stage === 'paid' && !cons)) return '';
    const at = Steps.stepOf({ ...row, payout: p.payout }), ach = Steps.byAch(row), left = unsettled(p), n = (ach ? { confirm: 0, wait: 0, bank: 1, pay: 2, post: 3, tell: 4 } : { confirm: 0, wait: 0, pay: 1, print: 2, tell: 3 })[at.step], pays = cons ? row : sale, hasTo = !!(pays.checkTo && pays.checkAddress), ask = at.step === 'confirm' && (!row.confirmAt || at.moved);
    const names = ach ? ['Email the client to confirm', 'Get their bank details through Stripe', 'Send the ACH payment', 'Check that it went through', 'Email the client that it was sent'] : ['Email the client to confirm the check', 'Send the payment', 'Print a copy for the envelope', 'Email the client that it was sent'];
    const why = !ask ? '' : left ? `${left} The client will see the total, so this email waits until it’s final.` : !hasTo && !ach ? 'First enter who the check goes to, in the next box down.' : !p.email ? 'There’s no email on file, so confirm by phone.' : '';
    return `<section class="panel" id="next-step"><h2>Getting ${esc(p.name)} paid</h2>
      <ol class="pay-path">${names.map((t, i) => `<li${i === n ? ' aria-current="step"' : ''}><span class="chip ${i < n ? 'ok' : i === n ? 'warn' : 'plain'}">${i < n ? 'Done' : i + 1}</span> ${t}</li>`).join('')}</ol>
      ${ask && !at.moved ? '' : `<p style="margin:0 0 10px"><b>${esc(at.text)}.</b>${at.moved ? ` They were shown ${money(Number(row.confirmPayout))}, and it’s now ${money(p.payout)}.` : ''}</p>`}${why ? `<p class="meta" style="margin:0 0 10px">${why}</p>` : ''}
      <div class="row">${ask ? `<button class="btn primary" data-mail="confirm" ${why ? 'disabled' : ''}>Look over the email</button>` : ''}<button class="btn ${ask ? '' : 'primary'}" data-select="${esc(key)}">${ask ? 'See all the steps' : 'Go to this step'}</button></div></section>`;
  }

  // Their fees came to more than their items sold for, so the money goes the other way. Due 14 days after the close, per the contract.
  function owedHtml(p) {
    const row = p.row || {}, due = Steps.owedBy(S.data.Sales[0]); if (!(p.payout < 0) || row.paidAt) return '';
    return `<section class="panel" id="owed"><h2>${row.settledOn ? `${esc(p.name)} paid what they owed` : `${esc(p.name)} owes us ${money(-p.payout)}`}</h2><p style="margin:0 0 10px">${row.settledOn ? `Received ${weekday(row.settledOn)}.` : `Their fees came to more than their items sold for, so there’s no check to send.${due ? ` It’s due by ${weekday(due)}, 14 days after the close.` : ''}`}</p>
      <label class="field" style="max-width:220px">They paid us on<input type="date" data-settled="${esc(p.key)}" value="${esc(row.settledOn || '')}"></label></section>`;
  }
  // Who's been paid on this auction and who hasn't, so nobody gets missed.
  function consignorsDone() {
    const due = S.result.payees.filter(p => p.rate !== 'house' && p.key !== 'UNASSIGNED' && p.payout > 0), left = due.filter(p => !(p.row || {}).paidAt);
    return `<p style="margin:0 0 10px"><b>${due.length - left.length} of ${due.length} paid.</b> ${left.length ? `Still to pay: ${left.map(p => `<a href="${payeeHref(S.id, p.key)}">${esc(p.name)}</a>`).join(', ')}.` : due.length ? 'Everyone has been paid.' : ''} <span class="meta">Open a consignor for their lots, fees, statement and check.</span></p>`;
  }
  // One consignor's payout: only their lots, fees, statement and check.
  function renderConsignor(key, d) {
    const sale = S.data.Sales[0], p = S.result.payees.find(x => x.key === key);
    const back = `<a href="#sale/${esc(S.id)}" class="meta">← ${esc(sale.name)}</a>`;
    if (!p) { app.innerHTML = nav() + `<div class="wrap">${back}<h1>${esc(key)}</h1><p class="empty">Nobody with this code is on the auction any more. Their lots may have moved to someone else.</p></div>`; return; }
    S.only = S.selected = key;
    const row = p.row || {}, nobody = key === 'UNASSIGNED', house = p.rate === 'house', n = p.holds.length;
    app.innerHTML = nav() + `<div class="wrap">
      <div class="head"><div>${back}<h1>${nobody ? 'No consignor yet' : esc(p.name)}</h1><div class="sub">${esc(sale.name)} · Sale ${esc(sale.saleNo)} · closed ${fmtDate(sale.closeDate)}${row.paidAt ? '' : ` · mail by ${d.target ? fmtDate(d.target) : '—'} ${d.chip}`}</div></div>
        <div class="row">${nobody || house ? '' : `<a class="btn" href="#statement/${esc(S.id)}/${encodeURIComponent(key)}">Print payout summary</a>`}<button class="btn" data-act="sync">Refresh from BidPath</button></div></div>
      ${row.paidAt ? `<div class="warnbox" style="background:var(--ok-bg);color:var(--ok)">Paid ${fmtDate(row.paidAt)} by ${esc(row.paidBy)}${Steps.describe(row) ? `. ${esc(Steps.describe(row))}` : ''}.</div>` : ''}
      ${house ? '<div class="warnbox">These are BNA’s own items, so nobody gets paid for them.</div>' : ''}
      ${nobody || house ? '' : owedHtml(p)}${nobody || house ? '' : nextStepHtml(key)}
      <section class="stats">
        <div class="stat lead"><div class="label">Payout</div><div class="v">${money(p.payout)}</div><div class="n">${p.payout < 0 ? 'They owe us' : n ? 'Not final yet' : 'After fees'}</div></div>
        <div class="stat"><div class="label">Sold for</div><div class="v">${money(p.general + p.special)}</div><div class="n">${p.soldCount} of ${p.lots.length} lots, after refunds</div></div>
        <div class="stat"><div class="label">Fees</div><div class="v">${money(p.feeTotal)}</div><div class="n">Taken out of the payout</div></div>
        <div class="stat ${n ? 'bad' : ''}"><div class="label">Needs a decision</div><div class="v">${n}</div><div class="n">${n ? 'Before this check goes out' : 'All clear'}</div></div>
      </section>
      ${nobody || house ? '' : `<section class="panel" id="client-check">${consignorCheckHtml(p)}</section>`}
      <section class="panel" id="decide"><div class="row" style="margin-bottom:8px"><h2 style="margin:0">Needs a decision</h2>${S.only ? '' : checkLine(sale.checkedAt, sale.checksMissed, S.result.flags.length + S.result.looks.length)}</div>${flagsHtml()}</section>
      <section class="panel" id="fees">${nobody || house ? `<h2>Fees</h2>${feesHtml()}` : feePanelHtml()}</section>
      ${nobody || house || (p.payout < 0 && !row.paidAt) ? '' : `<section class="panel" id="closeout">${closeoutHtml(key)}</section>`}
      <section class="panel"><h2>Refunds on their lots</h2>${saleRefundsHtml()}</section>
      <section class="panel"><h2>${nobody ? 'Lots with no consignor' : 'Their lots'}</h2>${lotsHtml()}</section></div>`;
    if (!nobody && !house && !row.paidAt && !(row.checkTo && row.checkAddress)) offerLast(key);
    land();
  }
  const myPayees = () => S.only ? S.result.payees.filter(p => p.key === S.only) : S.result.payees;
  function consignorCheckHtml(p) {
    const row = p.row || {}, field = (id, l, t, v) => `<label class="field">${l}<input type="${t}" id="${id}" value="${esc(v)}" autocomplete="off"></label>`;
    return `<h2>Consignor and check</h2><form id="consignor-form" style="display:grid;gap:12px"><div class="grid" style="align-items:start">
      ${field('cn-name', 'Name', 'text', p.name)}${field('cn-email', 'Email', 'email', p.email)}${field('ck-to', 'Make check payable to', 'text', row.checkTo)}
      <label class="field">Mail the check to<textarea id="ck-addr" rows="3" autocomplete="off">${esc(row.checkAddress)}</textarea></label></div>
      ${calledTick(row, 'cn-called', '')}<div id="last-time"></div>
      <div class="row"><button class="btn primary" type="submit">Save</button><span class="meta">${p.key.includes('@') ? 'Matched to BidPath by email' : `Matched to BidPath by initials: ${esc(p.key)}`}.${row.checkToBy ? ` Check details entered by ${esc(row.checkToBy)}, ${stampAt(row.checkToAt)}.` : ''}</span></div></form>
      <div class="row" style="margin-top:12px"><span class="meta">Paid as</span>${payAsHtml(p)}</div>`;
  }
  // Offered, never filled in by itself: a code isn't always the same person.
  async function offerLast(key) {
    const at = S; let last;
    if (at.last && at.last.key === key) last = at.last.was;
    else { try { last = (await api(`/consignor/${encodeURIComponent(at.id)}/${encodeURIComponent(key)}`)).last; } catch (e) { return; } at.last = { key, was: last }; }
    const box = document.getElementById('last-time');
    if (!last || S !== at || S.only !== key || !box) return;
    box.innerHTML = `<div class="flag"><div class="t">${last.sameEmail ? 'Paid before, with the same email' : `Is this the same ${esc(key)} as last time?`}</div><div class="meta" style="white-space:pre-line">${[last.name, last.email].filter(Boolean).map(esc).join(', ')}\nCheck to ${esc(last.checkTo)}, ${esc(String(last.checkAddress).replace(/\s*\n\s*/g, ', '))}\n${last.sale ? `From ${esc(last.sale)}, e` : 'E'}ntered by ${esc(last.by)}</div>
      <div class="row"><button type="button" class="btn small primary" data-act="use-last">Yes, use these</button></div></div>`;
  }

  function linkHtml() {
    return `<section class="panel"><h2>Link to BidPath</h2><p class="meta">Once this sale is in BidPath, choose its auction. Fees and details move over, and lots start syncing.</p>
      <div class="row" id="link-row"><button class="btn" data-act="load-link">Find the BidPath auction</button></div></section>`;
  }

  const staffPct = sale => Math.round(M.staffRate(sale) * 100);
  function saleSettings(sale) {
    const est = sale.type !== 'consignment';
    return `<section class="panel"><div class="row">
      <label class="field" for="st-type">Type<select id="st-type" data-sale="type"><option value="estate" ${est ? 'selected' : ''}>Estate sale</option><option value="consignment" ${!est ? 'selected' : ''}>Consignment</option></select></label>
      ${est ? `<label class="field" for="st-name">Client name<input type="text" id="st-name" data-sale="clientName" value="${esc(sale.clientName)}"></label>
      <label class="field" for="st-email">Client email<input type="email" id="st-email" data-sale="clientEmail" value="${esc(sale.clientEmail)}"></label>` : ''}
      <label class="field" for="st-sname">Sale name<input type="text" id="st-sname" data-sale="name" value="${esc(sale.name)}"></label>
      ${hasCleanout(sale) ? '' : '<button class="btn" data-act="add-cleanout">Add a cleanout</button>'}
      <span class="meta">${est ? 'Client gets 50% up to $10,000 of sales and 65% above. Gold & Silver 65%, vehicles 90%; both count toward the $10,000.' : `50% to each consignor, Gold & Silver 65%, vehicles 90%, staff ${staffPct({ closeDate: C.closeDay(sale) })}%.${M.newTerms({ closeDate: C.closeDay(sale) }) ? ` $${M.FEES.perLot.unit} for every lot, sold or not, unless it’s waived for that consignor. Staff pay it only if we list their items for them.` : ''}`}</span></div></section>`;
  }

  // ----- cleanout -----
  const isCleanoutFee = f => /clean\s*-?\s*out/i.test(f.label || '');
  function cleanoutHtml(sale) {
    const lines = S.result.payees.flatMap(p => p.fees).filter(f => f.row && isCleanoutFee(f.row));
    const isEst = sale.type !== 'consignment';
    const price = lines.length
      ? `<p style="margin:0">Fee logged: ${lines.map(f => f.status === 'waived' ? `${money(f.waivedAmount)}, waived` : `<b>${money(f.amount)}</b>, ${f.status === 'open' ? 'not charged yet' : 'charged'}`).join('; ')}</p>`
      : isEst ? `<form id="cleanout-fee" class="row"><label class="field" for="co-fee">Cleanout price<input type="number" id="co-fee" min="0.01" step="0.01" required style="width:130px"></label>
          <button class="btn primary" type="submit">Log the fee</button><span class="meta">No cleanout fee is logged on this sale yet, so nothing will be deducted for it.</span></form>`
      : '<p class="meta" style="margin:0">No cleanout fee is logged yet. Add it under Fees so you can choose the consignor.</p>';
    return `<section class="clean"><div class="head"><h2 style="margin:0">This job includes a cleanout</h2><button class="btn small link" data-act="remove-cleanout">No cleanout after all</button></div>
      <div class="row"><label class="field" for="co-day">Cleanout day<input type="date" id="co-day" data-sale="cleanoutDate" value="${esc(cleanoutDay(sale))}"></label></div>${price}</section>`;
  }

  // ----- flags -----
  function adjFor(lotNo) { return S.data.Adjustments.find(a => String(a.lotNo) === String(lotNo) && a.status !== 'void'); }
  function lotRow(lotNo) { return S.data.Lots.find(l => String(l.lotNo) === String(lotNo)); }
  const okForm = (at, label) => `<form class="row" data-bill-ok="${at}"><label class="field" for="ok-${at}" style="flex:1;min-width:220px">What you found<input type="text" id="ok-${at}" required maxlength="500"></label><button class="btn small" type="submit">${label}</button></form>`;
  function flagsHtml() {
    const mine = S.only && myPayees()[0], fl = mine ? (mine.key === 'UNASSIGNED' ? S.result.flags.filter(f => mine.holds.includes(f)) : mine.holds) : S.result.flags;
    const apart = !S.only && S.data.Sales[0].type === 'consignment' && isClosedSale(S.data.Sales[0]); // fees are decided on each consignor's page
    const info = S.result.pending.filter(x => !S.only || x.payee === S.only).map(x => `<div class="warnbox">${esc(x.text)}</div>`).join('');
    // The buyer paid too much. The client's payout is the same either way, so it doesn't hold the check.
    const noted = S.only ? [] : S.result.looks.filter(f => f.kind !== 'overpaid'), over = S.only ? [] : S.result.looks.filter(f => f.kind === 'overpaid');
    const looks = (noted.length ? `<div class="flag" style="border-left-color:var(--rule);margin-top:10px"><div class="t">Refunds to confirm and bills to look at</div><div class="meta">A note means someone wrote the refund down. Look the buyer up in the card processor to see that the money went back. These don’t hold up the payout.</div>
      ${noted.map(f => `<div class="row sent-line"><span style="flex:1;min-width:220px">${esc(f.text)}${noteHtml(f.notes || (f.why ? [f.why] : []))}</span><button class="btn small" data-sent="${esc(f.key)}">${f.kind !== 'refundNote' ? 'Mark looked at' : 'Refund was sent'}</button>${f.kind === 'loose' ? `<button class="btn small" data-extra-fill="${esc(f.invoiceNo)}">Pay a consignor for ${f.text.includes('an item') ? 'it' : 'them'}</button>` : ''}</div>`).join('')}</div>` : '') + (!over.length ? '' : `<div class="flag" style="border-left-color:var(--rule);margin-top:10px">${over.map(f => `<div class="t">${esc(f.text)}</div>`).join('')}<div class="meta">This doesn’t hold up the payout. If one was a refund on an item, add it under Refunds on this sale. Otherwise note what you found.</div>
      <form id="overpaid-form" class="row"><label class="field" for="op-note" style="flex:1;min-width:200px">What you found<input type="text" id="op-note" required placeholder="e.g. Paid twice, second payment sent back"></label><button class="btn small primary" type="submit">Mark looked at</button></form></div>`);
    if (!fl.length) return info + looks + `<p class="empty">${S.only ? 'Nothing to decide for this consignor.' : 'Nothing to decide. This sale is ready to close out.'}</p>`;
    return info + `<div class="flags">${fl.map((f, i) => {
      if (f.kind === 'refund' || f.kind === 'highValue') return refundEditor(adjFor(f.lotNo), 'sale');
      if (f.kind === 'setup') return `<div class="flag"><div class="t">Needs setup</div><div class="meta">${esc(f.text)} Check the type, client name and email in the box above, and switch to Consignment if it was a consignment sale.</div>
        <div class="row"><button class="btn small primary" data-act="confirm-setup">Type and client are right</button></div></div>`;
      if (f.payee && f.payee !== S.only && ['deposit', 'fee'].includes(f.kind) && (apart || S.only)) return `<div class="flag"><div class="t">${esc(f.text)}</div><div class="row"><a class="btn small primary" href="${payeeHref(S.id, f.payee)}" data-jump="${f.kind === 'fee' ? 'fees' : 'fee-deposit'}">Decide on their page</a></div></div>`;
      if (f.kind === 'noSort') return checks.noSortHtml();
      if (f.kind === 'deposit') return `<div class="flag"><div class="t">${esc(f.text)}</div><div class="row"><button class="btn small primary" data-act="go-deposit">Decide under Fees</button></div></div>`;
      if (f.kind === 'fee') return `<div class="flag"><div class="t">${esc(f.text)}</div><div class="row"><button class="btn small primary" data-act="go-fees">Decide under Fees</button></div></div>`;
      const l = lotRow(f.lotNo) || {}, at = S.result.flags.indexOf(f);
      if (f.kind === 'mismatch') { const who = k => esc((S.result.payees.find(p => p.key === k) || {}).name || k); return `<div class="flag"><div class="t">${esc(f.text)}</div><div class="meta">${f.lots.length} lot${f.lots.length === 1 ? '' : 's'}, sold for ${money(f.amount)}. Whoever you pick gets paid for ${f.lots.length === 1 ? 'it' : 'them'}. This changes the payout here, not BidPath.</div>
        <div class="row"><button class="btn small" data-mm="${at}" data-to="${esc(f.to)}">They belong to ${who(f.to)}</button><button class="btn small" data-mm="${at}" data-to="${esc(f.from)}">They belong to ${who(f.from)}</button></div></div>`; }
      if (f.kind === 'notedBilled') return `<div class="flag" data-noted="${at}"><div class="t">${esc(f.text)}</div><div class="meta">${esc(l.name)}. If the buyer was refunded, choose below and it’s recorded.</div>${noteHtml(M.staffNote(S.data.Sales[0], f.lotNo).split('\n').filter(Boolean))}
        ${choiceHtml(Number(l.price) || 0, { pick: '' }, '')}
        <div class="row"><button class="btn small link" data-no-refund="${at}">No refund was given</button><button class="btn small link" data-act="sync">It’s off the bill now, refresh</button></div></div>`;
      if (f.kind === 'billedUnsold' || f.kind === 'notBilled') return `<div class="flag"><div class="t">${esc(f.text)}</div><div class="meta">${f.many ? 'Give BidPath time to finish, then refresh.' : `${esc(l.name)}. ${f.kind === 'billedUnsold' ? 'The client isn’t being paid for it. If it sold, mark it sold in BidPath, then refresh.' : 'The client is being paid for it. If the sale fell through, fix it in BidPath, then refresh.'}`}</div>
        <div class="row"><button class="btn small primary" data-act="sync">Refresh from BidPath</button></div>${okForm(at, 'It’s right as it is')}</div>`;
      if (f.kind === 'metal') return `<div class="flag"><div class="t">${esc(f.text)}</div><div class="meta">${esc(l.name)} · ${money(l.price)}</div>
        <div class="row"><button class="btn small primary" data-lot-set="${esc(f.lotNo)}" data-field="lotRate" data-val="gs">Pay at 65% (Gold & Silver)</button>
        <button class="btn small" data-lot-set="${esc(f.lotNo)}" data-field="lotRate" data-val="general">Not gold or sterling, regular rate</button></div></div>`;
      if (f.kind === 'vehicle') return `<div class="flag"><div class="t">${esc(f.text)}</div><div class="meta">${esc(l.name)} · ${esc(l.category)} · ${money(l.closePrice || l.price)}</div>
        <div class="row"><button class="btn small primary" data-lot-set="${esc(f.lotNo)}" data-field="lotRate" data-val="vehicle">Vehicle or equipment, 90%</button>
        <button class="btn small" data-lot-set="${esc(f.lotNo)}" data-field="lotRate" data-val="general">Not a vehicle, regular rate</button></div></div>`;
      if (f.kind === 'houseInRun') return `<div class="flag"><div class="t">${esc(f.text)}</div><div class="meta">${esc(l.name)} · ${money(l.price)}</div>
        <div class="row"><button class="btn small primary" data-lot-set="${esc(f.lotNo)}" data-field="payeeOverride" data-val="${esc(f.payee)}">Move to ${esc(f.payee)}</button>
        <button class="btn small" data-lot-set="${esc(f.lotNo)}" data-field="payeeOverride" data-val="BNA">It’s ours, keep as BNA</button></div></div>`;
      if (f.kind === 'unassigned') {
        const un = S.result.payees.find(p => p.key === 'UNASSIGNED');
        const keys = S.result.payees.filter(p => p.key !== 'UNASSIGNED').map(p => p.key);
        return `<div class="flag"><div class="t">${esc(f.text)}</div><div class="meta">Give each lot a consignor. Use initials or the consignor’s email.</div>
          ${un.lots.map(x => `<div class="row"><span style="min-width:0;flex:1">Lot ${esc(x.lot.lotNo)} · ${esc(x.lot.name)} · ${money(x.price)}</span>
            <input type="text" list="payee-keys" id="un-${esc(x.lot.lotNo)}" placeholder="Initials or email" style="width:170px">
            <button class="btn small" data-assign="${esc(x.lot.lotNo)}">Assign</button></div>`).join('')}
          <datalist id="payee-keys">${keys.map(k => `<option value="${esc(k)}">`).join('')}</datalist></div>`;
      }
      return `<div class="flag"><div class="t">${esc(f.text)}</div></div>`;
    }).join('')}</div>` + looks;
  }

  // What the team wrote on the bill, word for word. Several notes on one bill fold up.
  const noteHtml = list => !list.length ? '' : list.length > 2 ? `<details class="note"><summary>Staff notes, word for word (${list.length})</summary>${list.map(x => `<div>${esc(x)}</div>`).join('')}</details>` : `<div class="note">Staff note: ${list.map(esc).join('<br>')}</div>`;
  let fixing = null; // the decided refund someone is changing
  const checkedNote = l => { try { const c = JSON.parse(l.billOk); return c && c.why ? `<div class="meta">Checked by ${esc(c.by)}, ${stampAt(c.at)}: ${esc(c.why)}</div>` : ''; } catch (e) { return ''; } };
  // What was decided, in a few words.
  const payWord = a => { const c = M.clientChoice(a); return { yes: 'Client paid', no: 'Client not paid', part: `Client paid on ${money(c.price)}` }[c.pick] || 'Not decided'; };
  // One choice and it's saved: the client is paid, not paid, or paid on part of the price. Nothing is picked ahead of time.
  function choiceHtml(orig, c, start) {
    const b = (k, t) => `<button type="button" class="btn small" data-refund-pick="${k}" aria-pressed="${c.pick === k}">${t}</button>`;
    return `<div class="row refund-pick" role="group" aria-label="Is the client still paid?"><b>Is the client still paid?</b>${orig ? b('yes', `Yes, on ${money(orig)}`) : ''}${b('no', 'No')}${b('part', orig ? 'Partly' : 'Yes, on a price I’ll enter')}</div>
      <form class="row" data-refund-part ${c.pick === 'part' ? '' : 'hidden'}><label class="field">Pay the client on this price${orig ? `, out of ${money(orig)}` : ''}<input type="number" min="0.01" ${orig ? `max="${orig}"` : ''} step="0.01" required value="${c.pick === 'part' ? c.price : start || ''}" style="width:130px"></label><button class="btn small primary" type="submit">Save</button><span class="meta">Their usual share comes out of this price.</span></form>`;
  }
  const choiceOf = (pick, price) => pick === 'yes' ? { clientPaid: 'true', payOn: '' } : pick === 'no' ? { clientPaid: 'false', payOn: '0' } : { clientPaid: 'true', payOn: String(price) };
  const auctionOf = a => S && S.data.Sales[0] && String(S.data.Sales[0].auctionId) === String(a.auctionId) ? S.data.Sales[0] : ((R && R.sales) || []).find(s => String(s.auctionId) === String(a.auctionId)) || {};
  const refundNote = a => M.staffNote(auctionOf(a), a.lotNo) || a.invoiceNote || '';
  // Shared refund editor. where = 'sale' | 'refunds'
  function refundEditor(a, where) {
    if (!a) return '';
    const amt = M.adjAmount(a), decided = a.status === 'classified', c = M.clientChoice(a), orig = Number(a.origPrice) || 0, note = refundNote(a), id = esc(a.id);
    return `<div class="flag ${decided ? 'done' : ''}" data-adj="${id}">
      <div class="t">Lot ${esc(a.lotNo)} · ${esc(a.itemName)}${where === 'refunds' ? ` <span class="meta">· ${esc(a.saleName)}</span>` : ''}</div>
      <div class="meta">${a.kind === 'partial' ? `Price lowered from ${money(orig)} to ${money(a.newPrice)}` : orig ? `Refunded in full, sold for ${money(orig)}` : 'Refunded in full'} · ${orig ? money(amt) + ' refunded' : 'the original price isn’t known here'}${a.source === 'hand' ? ` · added by ${esc(a.addedBy)}, not in BidPath` : ''}${decided ? ` · decided by ${esc(a.decidedBy)}${a.decidedAt ? ', ' + stampAt(a.decidedAt) : ''}` : ''}</div>
      ${noteHtml(note ? note.split('\n') : [])}${a.source === 'hand' && a.text ? `<div class="note">Note when it was added: ${esc(a.text)}</div>` : ''}${orig ? '' : '<div class="warnbox">BidPath had already cleared the price when this was found. If the client is still paid, look the price up and enter it.</div>'}
      ${choiceHtml(orig, c, a.kind === 'partial' ? Number(a.newPrice) || '' : '')}
      ${decided && fixing === a.id || (a.source === 'hand' && where === 'sale' && !decided) ? `<div class="row">${decided ? '<button class="btn small link" data-adj-stop>Never mind</button>' : `<button class="btn small link" data-refund-remove="${esc(a.lotNo)}">Added by mistake</button>`}</div>` : ''}
    </div>`;
  }
  async function saveChoice(box, pick, price) {
    box.querySelectorAll('button').forEach(b => { b.disabled = true; });
    try {
      if (box.dataset.noted !== undefined) { // noted on the bill, but still billed: record the refund and the decision together
        const f = S.result.flags[box.dataset.noted], l = lotRow(f.lotNo), sold = Number(l.price) || 0;
        const row = await api('/refund', { auctionId: S.id, lotNo: f.lotNo, amount: Math.min(f.amount, sold), note: f.why || 'From the staff note', ...choiceOf(pick, price) });
        S.data.Adjustments = S.data.Adjustments.filter(a => a.id !== row.id).concat(row); toast(`Saved. Lot ${row.lotNo}: ${payWord(row).toLowerCase()}.`);
      } else {
        const list = (S && S.data.Adjustments.some(a => a.id === box.dataset.adj)) ? S.data.Adjustments : (R && R.adjs) || [], a = list.find(x => x.id === box.dataset.adj);
        const row = { id: a.id, auctionId: a.auctionId, ...choiceOf(pick, price), status: 'classified' };
        await save('Adjustments', [row]); Object.assign(a, row, { reason: '', highValueOk: 'TRUE', decidedBy: me.name, decidedAt: nowIso() }); toast(`Saved. Lot ${a.lotNo}: ${payWord(a).toLowerCase()}.`);
      }
      fixing = null; rerender();
    } catch (e) { box.querySelectorAll('button').forEach(b => { b.disabled = false; }); toast(e.message, true); }
  }
  app.addEventListener('click', e => {
    const b = e.target.closest('[data-refund-pick]'); if (!b) return;
    const box = b.closest('[data-adj],[data-noted]'), pick = b.dataset.refundPick;
    if (pick !== 'part') return saveChoice(box, pick);
    const form = box.querySelector('[data-refund-part]'); form.hidden = false; box.querySelectorAll('[data-refund-pick]').forEach(x => x.setAttribute('aria-pressed', String(x === b))); form.querySelector('input').select();
  });
  app.addEventListener('submit', e => { if (!e.target.matches('[data-refund-part]')) return; e.preventDefault(); saveChoice(e.target.closest('[data-adj],[data-noted]'), 'part', e.target.querySelector('input').value); });

  // ----- payees -----
  const payAsHtml = p => { const row = p.row || {}; return `<select id="rate-${esc(p.key)}" data-rate="${esc(p.key)}" aria-label="Pay ${esc(p.name)} as">
          <option value="client" ${p.rate === 'client' ? 'selected' : ''}>Consignor 50/50</option><option value="staff" ${p.rate === 'staff' ? 'selected' : ''}>Staff ${staffPct(S.data.Sales[0])}%</option><option value="house" ${p.rate === 'house' ? 'selected' : ''}>BNA house</option></select>${p.rate === 'staff' && p.lots.length && M.newTerms(S.data.Sales[0]) ? `<label class="tick" style="margin-top:4px"><input type="checkbox" data-lotfee="${esc(p.key)}" ${p.fees.some(f => f.kind === 'perLot') ? 'checked' : ''} ${row.paidAt ? 'disabled' : ''}> We list it for them ($${M.FEES.perLot.unit} a lot)</label>` : ''}`; };
  function payeesHtml() {
    const r = S.result;
    const rows = r.payees.map(p => {
      const row = p.row || {};
      const status = row.paidAt ? `<span class="chip ok">Paid ${fmtShort(row.paidAt)}</span>` : `<span class="chip ${Steps.stepOf({ ...row, payout: p.payout }).act ? 'warn' : 'plain'}">${esc(Steps.stepOf({ ...row, payout: p.payout }).text)}</span>`;
      return `<tr><td><b>${esc(p.name)}</b>${p.email && p.email !== p.name ? `<div class="meta">${esc(p.email)}</div>` : ''}${p.key !== p.name && p.key !== 'CLIENT' && p.key !== String(p.email).toLowerCase() ? `<div class="meta">${esc(p.key)}</div>` : ''}</td>
        <td class="r">${p.soldCount}</td><td class="r">${money(p.general)}</td><td class="r">${p.special ? money(p.special) : '—'}</td>
        <td>${p.key === 'CLIENT' ? '<span class="meta">Estate rates</span>' : payAsHtml(p)}</td>
        <td class="r">${p.feeTotal ? '−' + money(p.feeTotal) : '—'}${p.depositTotal ? `<div class="meta">+${money(p.depositTotal)} deposit</div>` : ''}</td><td class="r"><b>${money(p.payout)}</b></td><td>${p.rate === 'house' ? '' : status}</td>
        <td>${p.rate === 'house' || p.key === 'UNASSIGNED' ? '' : S.data.Sales[0].type === 'consignment' ? `<div class="row" style="flex-wrap:nowrap"><a class="btn small" href="${payeeHref(S.id, p.key)}">Open</a><a class="btn small" href="#statement/${esc(S.id)}/${encodeURIComponent(p.key)}">Print summary</a></div>` : `<button class="btn small ${S.selected === p.key ? 'primary' : ''}" data-select="${esc(p.key)}">Payment steps</button>`}</td></tr>`;
    }).join('');
    return `<div class="tbl"><table><thead><tr><th>Payee</th><th class="r">Lots</th><th class="r">General</th><th class="r">Gold, silver, vehicles</th><th>Pay as</th><th class="r">Fees</th><th class="r">Payout</th><th>Status</th><th></th></tr></thead>
      <tbody>${rows}</tbody><tfoot><tr><td colspan="6"><b>Total</b></td><td class="r"><b>${money(r.payoutTotal)}</b></td><td colspan="2"></td></tr></tfoot></table></div>`;
  }

  // ----- fees -----
  const FEE_FORM = {
    sort: { label: 'Sorting fee', fields: ['qty', 'rate'], qty: 'Sort days', help: `$${M.FEES.sort.unit} per day worked, unless you agreed on something else.` },
    pickup: { label: 'Pickup fee', as: 'other', fields: ['amount', 'note'], help: 'A dollar amount for picking up items, taken out of the payout.' },
    cancel: { label: 'Cancellation fee', fields: ['amount', 'note'], help: 'Per the contract’s cancellation terms.' },
    other: { label: 'Other fee', fields: ['label', 'amount', 'note'], help: 'For anything else, in the contract or agreed along the way. Name the fee so the client knows what it’s for.' },
  };
  // A consignment has its own contract, with its own fees. Those come first, at the contract's amounts.
  const feeForms = () => S.data.Sales[0].type !== 'consignment' ? FEE_FORM : { ...Object.fromEntries(Object.entries(window.Consignment.FEES).map(([k, f]) => [k, { label: f.label, as: 'other', fields: f.qty ? ['qty', 'amount', 'note'] : ['amount', 'note'], qty: f.qty, help: f.help, cost: f.cost }])), pickup: FEE_FORM.pickup, other: FEE_FORM.other };
  let feeKind = 'sort';
  const MANY_REMOVED = 100;
  let waiving = null, gracing = false; // the fee whose waive form is open, and whether it's the grace period form
  const feeKey = f => f.kind === 'removal' ? 'removal:' + f.payee.key : f.ids[0];
  const feeLines = () => myPayees().flatMap(p => p.fees.map(f => ({ ...f, payee: p })));

  // The contract's removal fee chart, with this job's row marked.
  function removalChart() {
    const most = Math.max(0, ...myPayees().map(p => p.removed || 0)), now = M.removalFee(most);
    const rows = [['Under 10', 0], ['10 to 19', 10], ['20 to 29', 20], ['30 or more', 30]].map(([l, n]) => [l, M.removalFee(n)]);
    return `<div class="chart"><b>Removal fee chart</b><table><thead><tr><th>Items removed</th><th class="r">Fee</th></tr></thead><tbody>${rows.map(([l, f]) => `<tr class="${most && f === now ? 'on' : ''}"><td>${l}${most && f === now ? ' <span class="meta">this job</span>' : ''}</td><td class="r">${f ? money(f) : 'None'}</td></tr>`).join('')}</tbody></table></div>`;
  }
  // Staff decide how many removed items count and type the number in. The chart turns it into the fee.
  function removedHtml() {
    const isEst = S.data.Sales[0].type !== 'consignment', list = myPayees().filter(p => S.only || p.rate !== 'house');
    const now = list.filter(p => p.removals.length).map(p => {
      const last = p.removals[p.removals.length - 1];
      return `<p style="margin:0 0 8px">${isEst || S.only ? '' : `<b>${esc(p.name)}:</b> `}<b>${p.removed} item${p.removed === 1 ? '' : 's'}</b> to charge for, so the fee is <b>${money(M.removalFee(p.removed))}</b>.
        <span class="meta">Entered by ${esc(last.addedBy)}, ${stampAt(last.addedAt)}.${last.note ? ' ' + esc(last.note) : ''}</span></p>`;
    }).join('');
    const only = isEst ? list.find(p => p.key === 'CLIENT') : S.only ? list[0] : null, row = only && only.removals[only.removals.length - 1];
    return `${now || '<p class="empty">No removed items entered.</p>'}
      <form id="removal-form" style="margin-top:8px;display:grid;gap:8px"><div class="row">
        ${isEst || S.only ? '' : `<label class="field" for="rm-payee">Consignor<select id="rm-payee">${list.map(p => `<option>${esc(p.key)}</option>`).join('')}</select></label>`}
        <label class="field" for="rm-qty">How many items were removed?<input type="number" id="rm-qty" min="0" step="1" required inputmode="numeric" placeholder="Number of items" value="${row ? esc(only.removed) : ''}" style="width:170px"></label>
        <label class="field" for="rm-note" style="flex:1;min-width:200px">Note<input type="text" id="rm-note" value="${row ? esc(row.note) : ''}" placeholder="Optional"></label>
        <button class="btn" type="submit">${now ? 'Update' : 'Save'}</button></div>
        <span class="meta">This is a count of items, not dollars. The chart sets the fee. To take off a dollar amount, use <button type="button" class="btn small link" data-act="add-fee" style="padding:0">Add another fee</button> below.<br>Enter the total for ${S.only ? 'this consignor' : 'the whole job'}. You decide which items count. Saving a new number replaces the old one, and 0 clears it.</span>
        <div id="rm-sure"></div></form>`;
  }

  // Charge, waive or undo. Automatic lines (vehicle listing) and fees with nothing to charge have no buttons.
  function feeActions(f) {
    if (f.auto || !(f.amount || f.waivedAmount)) return '';
    const k = esc(feeKey(f)), lotFee = f.kind === 'perLot', paid = (f.payee.row || {}).paidAt;
    // The per-lot fee is charged unless someone waives it, so there is no "open" step.
    if (lotFee && !paid && waiving !== feeKey(f)) return `<div class="row" style="align-items:center"><span class="chip ${f.status === 'charged' ? 'ok' : 'plain'}">${f.status === 'charged' ? 'Charged' : 'Waived'}</span>${f.status === 'charged' ? `<button class="btn small" data-fee-waive="${k}">Waive</button>${S.only ? `<button class="btn small" data-fee-waive="${k}" data-grace="1">Give a grace period</button>` : ''}` : /^Grace period/.test(f.waiveReason || '') ? `<button class="btn small link" data-act="grace-end">End the grace period</button>` : `<button class="btn small link" data-fee-set="charged" data-fee-key="${k}">Undo</button>`}</div>`;
    if (lotFee && !paid && gracing) return `<form class="row" id="grace-form"><label class="field" for="grace-until">Start charging them on<input type="date" id="grace-until" required></label><label class="field" for="waive-why">Why?<input type="text" id="waive-why" required maxlength="300"></label><button class="btn small primary" type="submit">Save</button><button class="btn small link" type="button" data-act="waive-cancel">Cancel</button><span class="meta" style="flex-basis:100%">Every auction of theirs that closes before that day has no $3 lot fee.</span></form>`;
    if (f.status === 'open' || (lotFee && !paid)) return waiving === feeKey(f)
      ? `<form class="row" data-waive-form="${k}"><label class="field" for="waive-why">Why waive it?<input type="text" id="waive-why" required></label><button class="btn small primary" type="submit">Waive</button><button class="btn small link" type="button" data-act="waive-cancel">Cancel</button></form>`
      : `<div class="row"><button class="btn small primary" data-fee-set="charged" data-fee-key="${k}">Charge</button><button class="btn small" data-fee-waive="${k}">Waive</button></div>`;
    return `<div class="row" style="align-items:center"><span class="chip ${f.status === 'charged' ? 'ok' : 'plain'}">${f.status === 'charged' ? 'Charged' : 'Waived'}</span>${(f.payee.row || {}).paidAt ? '' : `<button class="btn small link" data-fee-set="open" data-fee-key="${k}">Undo</button>${f.kind === 'removal' && f.status === 'waived' ? `<button class="btn small link" data-removal-del="${esc(f.payee.key)}">Remove</button>` : ''}`}</div>`;
  }
  async function decideFee(key, status, waiveReason) {
    const line = feeLines().find(f => !f.auto && feeKey(f) === key); if (!line) return;
    const extra = line.kind === 'perLot' ? { payeeKey: line.payee.key, kind: 'perLot', label: line.label, ...(line.row.id ? {} : { addedBy: me.name, addedAt: nowIso() }) } : {};
    const rows = line.ids.map(id => ({ id, auctionId: S.id, ...extra, status, waiveReason: waiveReason || '', decidedBy: status === 'open' ? '' : me.name, decidedAt: status === 'open' ? '' : nowIso() }));
    try {
      await save('Fees', rows);
      rows.forEach(r => { const old = S.data.Fees.find(f => f.id === r.id); old ? Object.assign(old, r) : S.data.Fees.push(r); });
      waiving = null; toast({ charged: 'Fee charged.', waived: 'Fee waived.', open: 'Fee reopened.' }[status]); rerender();
    } catch (err) { toast(err.message, true); }
  }
  // No $3 lot fee for this consignor until a day, on this auction and any others of theirs that close before it.
  async function setGrace(row) {
    try { const id = S.id, only = S.only; await api('/lot-fee', { auctionId: id, key: only, ...row }); waiving = null; gracing = false; await loadSale(id); S.only = only; toast(row.end ? 'Grace period ended. The lot fee is back on.' : 'Grace period saved.'); } catch (err) { toast(err.message, true); }
    rerender();
  }
  function addFeeHtml() {
    const isEst = S.data.Sales[0].type !== 'consignment', keys = payeeKeys();
    const forms = feeForms(); if (!forms[feeKind]) feeKind = Object.keys(forms)[0]; const ff = forms[feeKind];
    const field = (n) => ({
      qty: `<label class="field" for="fee-qty">${ff.qty}<input type="number" id="fee-qty" min="1" step="1" required style="width:110px"></label>`,
      rate: `<label class="field" for="fee-rate">Fee per day ($)<input type="number" id="fee-rate" min="0" step="0.01" required value="${M.FEES.sort.unit}" style="width:120px"></label>`,
      note: `<label class="field" for="fee-note" style="flex:1;min-width:200px">Note<input type="text" id="fee-note" placeholder="Optional"></label>`,
      amount: `<label class="field" for="fee-amt">Amount<input type="number" id="fee-amt" min="0" step="0.01" required value="${ff.cost && !ff.qty ? ff.cost() : ''}" style="width:120px"></label>`,
      label: `<label class="field" for="fee-label">Fee name<input type="text" id="fee-label" required></label>`,
    }[n]);
    return `<form id="fee-form" style="display:grid;gap:8px">
        <div class="row"><label class="field" for="fee-kind">Add<select id="fee-kind">${Object.entries(forms).map(([k, v]) => `<option value="${k}" ${k === feeKind ? 'selected' : ''}>${v.label}</option>`).join('')}</select></label>
        ${isEst || S.only ? '' : `<label class="field" for="fee-payee">Payee<select id="fee-payee">${keys.map(k => `<option>${esc(k)}</option>`).join('')}</select></label>`}
        ${ff.fields.map(field).join('')}<label class="tick"><input type="checkbox" id="fee-agreed"> Agreed in the contract</label><button class="btn" type="submit">Add</button></div>
        <span class="meta">${esc(ff.help)}</span></form>`;
  }
  // Everything about fees in one place: one list to charge or waive, the removed items next to the one chart, and any other fee.
  const feeWho = f => { const rows = f.kind === 'removal' ? S.data.Fees.filter(x => (f.ids || []).includes(x.id)) : [f.row || {}]; return f.auto || f.kind === 'perLot' ? 'Added automatically' : [...new Set(rows.filter(x => x.addedBy).map(x => `Added by ${x.addedBy}, ${stampAt(x.addedAt)}`))].map(esc).join('; '); };
  function feesHtml(since) { // since: when someone last signed off, so what changed after that stands out
    const isEst = S.data.Sales[0].type !== 'consignment' || !!S.only; // no need to name the consignor on their own page
    const lines = feeLines(), shown = new Set(lines.flatMap(f => f.ids || [])), stray = S.data.Fees.filter(f => !['removal', 'perLot'].includes(f.kind) && !shown.has(f.id) && (!S.only || String(f.payeeKey || 'UNASSIGNED') === S.only));
    const one = f => {
      const r = f.row || {}, paid = (f.payee.row || {}).paidAt, own = !f.auto && !['removal', 'perLot'].includes(f.kind), late = since && [r.addedAt, r.decidedAt].some(d => d && new Date(d) > new Date(since));
      return `<div class="fee-line"><div><b>${esc(f.label)}</b>${isEst ? '' : ` <span class="meta">${esc(f.payee.name)}</span>`}${r.agreed === 'yes' ? ' <span class="chip plain">In the contract</span>' : ''}${late ? ' <span class="chip warn">Changed since</span>' : ''}
          ${[f.detail, f.note].filter(Boolean).map(x => `<div class="meta">${esc(x)}</div>`).join('')}${f.status === 'waived' ? `<div class="meta">Waived by ${esc(r.decidedBy)}: ${esc(f.waiveReason)}</div>` : ''}<div class="meta">${feeWho(f)}</div></div>
        <div class="row" style="align-items:center;justify-content:flex-end"><b>${f.status === 'waived' ? `<s>${money(f.waivedAmount)}</s>` : f.amount ? money(f.amount) : 'None'}</b>${feeActions(f)}${own && !paid ? `<button class="btn small link" data-fee-del="${esc(f.ids[0])}">Remove</button>` : ''}</div></div>`;
    };
    return `<p class="meta" style="margin:0 0 4px">Charge or waive each one. Waived fees stay off the client’s statement.</p>
      <div id="fee-list">${lines.map(one).join('') || '<p class="empty">No fees yet.</p>'}
      ${stray.map(f => `<div class="fee-line"><div><b>${esc(f.label || (M.FEES[f.kind] || {}).name || 'Fee')}</b> <span class="meta">${esc(f.payeeKey || '')}</span><div class="meta">Not in anyone’s payout. Remove it, or add it again for the right person.</div></div><button class="btn small link" data-fee-del="${esc(f.id)}">Remove</button></div>`).join('')}</div>
      ${S.data.Sales[0].type === 'consignment' && !myPayees().some(p => p.removals.length) ? '' : `<div class="with-chart" data-part="removed" style="margin-top:14px;border-top:1px solid var(--rule);padding-top:12px"><div><h3>Removed items</h3>${removedHtml()}</div>${removalChart()}</div>`}
      <div style="margin-top:14px;border-top:1px solid var(--rule);padding-top:12px"><h3>Add another fee</h3><div id="fee-add">${addFeeHtml()}</div></div>`;
  }

  function saleRefundsHtml() {
    const nos = S.only && new Set(myPayees().flatMap(p => p.lots.map(l => String(l.lot.lotNo))));
    const adjs = S.data.Adjustments.filter(a => a.status === 'classified' && (!nos || nos.has(String(a.lotNo))));
    const sent = S.only ? [] : M.refundNoteList(S.data.Sales[0]).filter(x => x.sent);
    const add = (sent.length ? `<details class="add-refund"><summary>${sent.length} confirmed or looked at</summary>${sent.map(x => `<div class="row sent-line"><span style="flex:1;min-width:220px">Invoice ${esc(x.invoiceNo)}${x.amount ? ', ' + money(x.amount) : ''}<span class="meta" style="display:block">${x.kind !== 'refundNote' ? 'Looked at' : 'Refund confirmed sent'} by ${esc(x.sent.by)}, ${stampAt(x.sent.at)}</span></span><button class="btn small link" data-sent="${esc(x.key)}" data-undo="1">Undo</button></div>`).join('')}</details>` : '') + `<details class="add-refund" id="add-refund"><summary>Add a refund BidPath doesn’t show</summary>
      <p class="meta">For money given back another way, like cash or a card refund that never changed the invoice. It goes to Needs a decision, where you choose whether the client is still paid.</p>
      <form id="refund-form" class="row"><label class="field" for="rf-lot">Lot number<input type="text" id="rf-lot" required style="width:110px"></label>
        <label class="field" for="rf-amt">Refunded, before premium and tax<input type="number" id="rf-amt" min="0.01" step="0.01" required style="width:150px"></label>
        <label class="field" for="rf-note" style="flex:1;min-width:200px">What happened<input type="text" id="rf-note" required maxlength="500"></label><button class="btn primary" type="submit">Add refund</button></form></details>`;
    if (!adjs.length) return '<p class="empty">No decided refunds. Open ones appear under Needs a decision.</p>' + add;
    const paidOut = a => S.data.Sales[0].stage === 'paid' || S.result.payees.some(p => (p.row || {}).paidAt && p.lots.some(l => String(l.lot.lotNo) === String(a.lotNo)));
    return `<div class="tbl"><table><tbody>${adjs.map(a => {
      const r = M.REASONS[a.reason] || {};
      if (fixing === a.id) return `<tr><td colspan="4">${refundEditor(a, 'sale')}</td></tr>`;
      const full = refundNote(a), said = [r.name, a.text].filter(Boolean).join(': ');
      return `<tr><td>Lot ${esc(a.lotNo)} · ${esc(a.itemName)}${said ? `<div class="meta">${esc(said)}</div>` : ''}${full ? `<div class="meta">Staff note: ${esc(full)}</div>` : ''}<div class="meta">${/^Auto/.test(a.decidedBy) ? 'Filled in by the tool: the bill was canceled and no money came in' : `Decided by ${esc(a.decidedBy)}`}${a.decidedAt ? ', ' + stampAt(a.decidedAt) : ''}</div></td><td class="r">${money(M.adjAmount(a))}</td>
        <td>${payWord(a)}</td><td class="r">${paidOut(a) ? '' : `<button class="btn small link" data-adj-change="${esc(a.id)}">Change</button>`}</td></tr>`;
    }).join('')}</tbody></table></div>` + add;
  }

  // ----- lots -----
  let lotFilter = '';
  function lotsHtml() {
    const r = S.result, isEst = S.data.Sales[0].type !== 'consignment';
    const all = myPayees().flatMap(p => p.lots.map(l => ({ ...l, payee: p })));
    const q = lotFilter.toLowerCase();
    const shown = all.filter(x => !q || String(x.lot.lotNo).toLowerCase() === q || (x.lot.name || '').toLowerCase().includes(q) || x.payee.key.toLowerCase() === q)
      .sort((a, b) => (parseInt(a.lot.lotNo, 10) || 0) - (parseInt(b.lot.lotNo, 10) || 0));
    const rows = shown.slice(0, 400).map(x => {
      const l = x.lot, rate = x.payee.rate === 'staff' ? M.staffRate(S.data.Sales[0]) : x.payee.rate === 'house' ? 0 : x.cls === 'gs' ? 0.65 : x.cls === 'vehicle' ? 0.9 : x.cls === 'custom' ? Number(l.lotRate) / 100 : 0.5;
      const snap = l.closeStatus !== '' && l.closeStatus != null;
      const changed = snap && (Number(l.closePrice) !== Number(l.price) || l.closeStatus !== l.status);
      return `<tr><td>${esc(l.lotNo)}</td><td>${esc(l.name)}${l.source === 'hand' ? `<div class="meta">Added by ${esc(l.addedBy)}, ${stampAt(l.addedAt)}: ${esc(l.note)} <button class="btn small link" data-extra-remove="${esc(l.lotNo)}">Remove</button></div>` : checkedNote(l)}${x.pending ? ' <span class="chip warn">Refund to review</span>' : ''}</td>
        <td>${esc(l.category)}<div>${rateSelect(l, x.cls)}</div></td>
        <td>${esc(x.payee.key === 'CLIENT' ? 'Client' : x.payee.key)}</td>
        <td class="r">${snap ? money(l.closePrice) : (l.status === 'SOLD' ? money(l.price) : '<span class="meta">no bid</span>')}${changed ? `<div class="meta">now ${l.status === 'SOLD' ? money(l.price) : 'unsold'}</div>` : ''}</td>
        ${isEst ? '' : `<td class="r">${x.counted ? money(x.price * rate) : '—'}</td>`}</tr>`;
    }).join('');
    return `<div class="row" style="margin-bottom:10px"><label class="field" for="lot-q">Find a lot<input type="text" id="lot-q" value="${esc(lotFilter)}" placeholder="Lot number, words, or initials"></label>
      <span class="meta">${shown.length} of ${all.length} lots${shown.length > 400 ? ' · showing first 400' : ''}</span></div>
      <div class="tbl"><table><thead><tr><th>Lot</th><th>Item</th><th>Category</th><th>Payee</th><th class="r">Sold for</th>${isEst ? '' : '<th class="r">Pays payee</th>'}</tr></thead><tbody>${rows}</tbody></table></div>
      <p class="meta">${isEst ? 'Estate payouts use the $10,000 tier across the whole sale; see the statement for the full calculation.' : 'Pays payee is before fees.'} Change a lot’s rate with the menu under its category; “Special %” is for categories agreed in the proposal.</p>${isClosedSale(S.data.Sales[0]) ? extraItemForm(isEst) : ''}`;
  }
  // For something a buyer was billed for that isn't a lot in this sale.
  function extraItemForm(isEst) {
    const who = S.result.payees.filter(p => p.key !== 'UNASSIGNED' && p.rate !== 'house' && !(p.row || {}).paidAt && (!S.only || p.key === S.only));
    return `<details class="add-refund" id="extra-item"><summary>Add an item that was billed but isn’t in the lot list</summary>
      <p class="meta">This pays the ${isEst ? 'client' : 'consignor'} for it at their usual rate and lists it on their statement. It changes the payout here, not BidPath.</p>
      <form id="billed-form" class="row"><label class="field" for="xi-bill">Invoice number<input type="text" id="xi-bill" inputmode="numeric" required style="width:110px"></label>
        <label class="field" for="xi-name" style="flex:1;min-width:180px">Item<input type="text" id="xi-name" required maxlength="200"></label>
        <label class="field" for="xi-price">Sold for, before premium<input type="number" id="xi-price" min="0.01" step="0.01" required style="width:140px"></label>
        ${isEst ? '' : `<label class="field" for="xi-who">Consignor<select id="xi-who" required><option value="">Choose…</option>${who.map(p => `<option value="${esc(p.key)}" ${S.only === p.key ? 'selected' : ''}>${esc(p.name)}</option>`).join('')}</select></label>`}
        <label class="field" for="xi-note" style="flex:1;min-width:200px">Why<input type="text" id="xi-note" required maxlength="500"></label><button class="btn primary" type="submit">Add item</button></form></details>`;
  }
  function rateSelect(l, cls) {
    const v = String(l.lotRate || '');
    const opt = (val, txt) => `<option value="${val}" ${v === val || (val === 'custom' && cls === 'custom') ? 'selected' : ''}>${txt}</option>`;
    return `<select data-lotrate="${esc(l.lotNo)}" aria-label="Rate for lot ${esc(l.lotNo)}" style="font-size:12.5px;padding:2px 4px;margin-top:3px">
      ${opt('', 'Automatic' + (cls === 'gs' && !v ? ' (Gold & Silver)' : ''))}${opt('general', 'Regular rate')}${opt('gs', 'Gold & Silver 65%')}${opt('vehicle', 'Vehicle/equipment 90%')}${opt('custom', cls === 'custom' ? `Special ${Number(v)}%` : 'Special %…')}</select>`;
  }

  // ----- close-out -----
  let paying = null, asking = ''; // what's typed in the payment form, and a question open under a step. Both belong to one payee
  const payeeId = () => `${S.id}|${S.selected}`;
  function payFormHtml(row) {
    const was = { payMethod: Steps.methodOf(row) || (row.payBy === 'ach' ? 'ach' : ''), checkNo: row.checkNo || '', mailedOn: String(row.mailedOn || '').slice(0, 10) || Steps.eastern(new Date()), payNote: row.payNote || '' }, v = paying && paying.of === payeeId() ? paying : was, m = Steps.METHODS[v.payMethod];
    return `<form id="pay-form" style="display:grid;gap:10px"><div class="row"><label class="field">How it was sent<select id="pay-how" data-pay="payMethod" data-was="${esc(was.payMethod)}"><option value="">Choose…</option>${Object.entries(Steps.METHODS).filter(([k]) => k !== 'ach' || row.payBy === 'ach' || was.payMethod === 'ach').map(([k, x]) => `<option value="${k}"${k === v.payMethod ? ' selected' : ''}>${x.name}</option>`).join('')}</select></label>
        ${m && m.number ? `<label class="field">${m.number}${m.needed || v.payMethod === 'other' ? '' : ' (if you have it)'}<input type="text" data-pay="checkNo" data-was="${esc(was.checkNo)}" value="${esc(v.checkNo)}" autocomplete="off" style="width:190px"></label>` : ''}
        <label class="field">${v.payMethod === 'ach' ? 'Date sent' : 'Date mailed'}<input type="date" data-pay="mailedOn" data-was="${esc(was.mailedOn)}" value="${esc(v.mailedOn)}"></label></div>
      <label class="field">Notes<textarea data-pay="payNote" data-was="${esc(was.payNote)}" rows="2" placeholder="Anything worth remembering about this payment">${esc(v.payNote)}</textarea></label>
      ${v.payMethod === 'ach' ? '<p class="meta" style="margin:0">Bank account and routing numbers stay in Stripe. Never type them here.</p>' : ''}
      <div class="row"><button class="btn primary" type="submit">Save payment</button></div></form>`;
  }
  function closeoutHtml(key) {
    const p = S.result.payees.find(x => x.key === key); if (!p) return '';
    const row = p.row || {}, sale = S.data.Sales[0], cons = sale.type === 'consignment', blocking = p.holds.length, at = Steps.stepOf({ ...row, payout: p.payout }), ach = Steps.byAch(row), sent = Steps.recorded(row), printed = truthy(row.printed);
    const feeState = cons ? C.payeeFeeCheck(p) : C.feeCheck(sale, S.result), cleaning = C.cleanoutLeft(sale), pays = cons ? row : sale, hasTo = !!(pays.checkTo && pays.checkAddress), panel = cons ? 'Consignor and check' : 'Client and check';
    const moved = sent && String(row.payAmount || '') !== '' && Math.abs(Number(row.payAmount) - p.payout) > 0.004, stop = blocking || cleaning || feeState !== 'ok' || moved || !(p.payout > 0);
    const head = `<div class="head"><div><h2 style="margin:0">Payment steps: ${esc(p.name)}</h2><div class="sub">${money(p.payout)} · ${p.soldCount} lots${p.email ? ' · ' + esc(p.email) : ''}</div></div>${cons || onlyPayee() === key ? '' : '<button class="btn small" data-select="">Close</button>'}</div>`;
    const stamp = (by, when) => `${by ? ` by ${esc(by)}` : ''}${when ? `, ${stampAt(when)}` : ''}`;
    if (row.paidAt) return `<div class="closeout">${head}<div class="warnbox" style="background:var(--ok-bg);color:var(--ok)">Finished ${fmtDate(row.paidAt)}${row.paidBy ? ` by ${esc(row.paidBy)}` : ''}.${Steps.describe(row) ? ` ${esc(Steps.describe(row))}.` : ''}</div>
      ${[row.payNote && `Notes: ${esc(row.payNote)}`, row.sentTo && `The client was emailed at ${esc(row.sentTo)}${stamp(row.sentBy, row.sentAt)}.`, row.noEmailWhy && `No email was sent: ${esc(row.noEmailWhy)}`].filter(Boolean).map(t => `<p class="meta" style="margin:0">${t}</p>`).join('')}</div>`;
    const noted = row.replyAt ? ` Noted${stamp(row.replyBy, row.replyAt)}.` : '';
    const step = (n, done, title, body) => `<div class="step ${done ? 'done' : ''}"><div class="num">${done ? '✓' : n}</div><div><h3>${title}</h3>${body}</div></div>`;
    const later = t => `<p class="meta" style="margin:0">${t}</p>`;

    const okd = row.clientReply === 'confirmed' && !at.moved, agreed = okd || at.step === 'pay' || at.step === 'bank' || sent, toAsk = !!unsettled(p);
    const replies = `<div class="row"><button class="btn small" data-reply="confirmed">${esc(Steps.REPLIES.confirmed)}</button><button class="btn small" data-reply="changed">${esc(Steps.REPLIES.changed)}</button></div>`;
    const first = sent ? later(okd ? `The client confirmed.${noted}` : row.confirmAt ? `Asked ${esc(row.confirmTo)}${stamp(row.confirmBy, row.confirmAt)}.` : 'Not asked.')
      : `${ach ? later(`<b>Paying by ACH.</b> <button class="btn small link" data-ach="check">Pay by check instead</button>`) : hasTo ? `<p class="meta" style="white-space:pre-line">Check to <b>${esc(pays.checkTo)}</b>, mailed to:\n${esc(pays.checkAddress)}</p>` : `<p class="warnbox">The check name or mailing address hasn’t been entered yet. Add it under “${panel}” above.</p>`}
        ${at.moved ? `<div class="warnbox">The payout changed. The client was shown <b>${money(Number(row.confirmPayout))}</b>, and it’s now <b>${money(p.payout)}</b>. Email them the updated summary, or call them and tap “They already confirmed.”</div>`
          : okd ? later(`The client confirmed this.${noted}`)
          : row.clientReply === 'changed' ? `<div class="warnbox">They asked for a change. For the name or address, call them at the number we already have, then update “${panel}” above. For a number, fix it above, and we’ll offer to send the updated summary. When it’s right, tap “${esc(Steps.REPLIES.confirmed)}.”</div>${replies}`
              : row.confirmAt ? `${at.remind ? `<div class="warnbox">It’s been ${Steps.WAIT_DAYS + at.late} days with no answer. Go ahead and send the payment.</div>` : later(`Asked ${esc(row.confirmTo)}${stamp(row.confirmBy, row.confirmAt)}. If they don’t answer by ${fmtShort(at.day + 'T12:00:00')}, go ahead and send the payment.`)}<p style="margin:10px 0 6px"><b>What did they say?</b></p>${replies}`
                : `${later('Send this a few days before the payment goes out. Their payout summary is attached, so there’s time to fix anything before the check is mailed.')}`}
        ${achOn() && !ach ? '<div><button class="btn small link" data-ach="ach">Pay by ACH instead</button></div>' : ''}
        <div class="row" style="margin-top:10px">${okd ? '' : `<button class="btn ${row.confirmAt && !at.moved ? 'small' : 'primary'}" data-mail="confirm" ${(hasTo || ach) && p.email && !toAsk ? '' : 'disabled'}>${at.moved ? 'Look over the updated email' : row.confirmAt ? 'Ask again' : 'Look over the email'}</button>`}${(row.confirmAt || row.clientReply) && !at.moved ? '' : '<button class="btn" data-reply="confirmed">They already confirmed</button>'}</div>
        ${toAsk && !okd && (!row.confirmAt || at.moved) ? later(`${unsettled(p)} The client will see the total, so the email waits until it’s final.`) : ''}${p.email ? '' : later(`There’s no email on file. Add one ${cons ? 'under “Consignor and check”' : 'on the project page'}, or confirm by phone.`)}`;
    // ACH: the client types their bank details into Stripe's page. Here we only keep that the link went out and that they finished.
    const payTo = esc(pays.checkTo || p.name), stripe = (to, text) => `<a class="btn" href="https://dashboard.stripe.com/global-payouts/${to}" target="_blank" rel="noopener">${text}</a>`;
    const bankStep = sent || row.achReadyAt ? later(`Their bank details are in Stripe.${row.achReadyAt ? ` Checked${stamp(row.achReadyBy, row.achReadyAt)}.` : ''}`) : at.step !== 'bank' ? later('Opens when the client confirms.')
      : `${row.achLinkAt ? (at.remind ? '<div class="warnbox">Their link has run out. If Stripe still says their details are missing, send a new one.</div>' : later(`Link sent${stamp(row.achLinkBy, row.achLinkAt)}. It works until ${fmtShort(at.day + 'T12:00:00')}, or until they’ve opened it twice.`))
        : `<p class="meta">In Stripe, add <b>${payTo}</b> as a recipient${p.email ? ` with <b>${esc(p.email)}</b>` : ''} and choose “Pay via email”. Stripe emails them a secure page to enter their own bank details. The link works for ${Steps.LINK_DAYS} days.</p>`}
        <p class="meta">Meanwhile, check that our Stripe balance will cover <b>${money(p.payout)}</b>. Money pulled from our bank takes 3 to 5 business days to get there.</p>
        ${row.achCalledAt ? later(`Called${stamp(row.achCalledBy, row.achCalledAt)}.`) : `<div class="flag"><label class="tick"><input type="checkbox" id="ach-called"> <span>I called them at ${sale.clientPhone && !cons ? `<b>${esc(sale.clientPhone)}</b>, ` : ''}the number we already had, and they want ACH</span></label><p class="meta" style="margin:0">Do this before sending the link, in case someone else got into their email.</p></div>`}
        <div class="row" style="margin-top:10px">${stripe('recipients', 'Open recipients in Stripe')}<button class="btn ${row.achLinkAt && !at.remind ? 'small' : 'primary'}" data-ach="link">${row.achLinkAt ? 'I sent a new link' : 'I sent the link'}</button></div>
        <label class="tick" style="margin-top:12px"><input type="checkbox" id="ach-name"> Stripe shows their bank details are in, and the recipient’s name is <b>${payTo}</b></label><div class="row"><button class="btn small" data-ach="ready">Bank details are in</button></div>
        <p class="meta" style="margin:0">If we’ve paid them by ACH before, they may already be in Stripe. Tick the box and skip the link.</p>`;
    const postStep = !sent ? later('Once the payment is recorded, check that Stripe sent it.') : row.achPostedAt ? later(`Stripe showed it as Posted. Checked${stamp(row.achPostedBy, row.achPostedAt)}.`)
      : `<p class="meta">Stripe usually shows an ACH as Posted by the next business day. It can hold one for up to 2 business days to review it.</p><div class="row">${stripe('payouts', 'Open payouts in Stripe')}<button class="btn primary" data-ach="posted">Stripe shows it as Posted</button><button class="btn small link" data-asking="back">It failed or came back</button></div>
        ${asking === payeeId() + '|back' ? `<form id="ach-back" class="row" style="margin-top:8px"><label class="field" style="flex:1;min-width:200px">What does Stripe say went wrong?<input type="text" id="ach-back-why" required maxlength="300" placeholder="e.g. Account closed"></label><button class="btn" type="submit">Save and start the bank details again</button></form>` : ''}`;
    const second = !agreed || (ach && !sent && at.step !== 'pay') ? later(ach ? 'Opens when their bank details are in Stripe.' : 'Opens when the client confirms, or 3 days after you ask them.')
      : sent && !(paying && paying.of === payeeId()) ? `${later(`<b>${esc(Steps.describe(row))}</b>${row.payAmount ? ` · ${money(Number(row.payAmount))}` : ''}${stamp(row.payRecordedBy, row.payRecordedAt)}`)}${row.payNote ? later(esc(row.payNote)) : ''}<div class="row" style="margin-top:8px"><button class="btn small" data-pay-change>Change</button></div>`
        : `${stop && !moved ? '<p class="warnbox">Hold the payment until everything above is settled, because the amount could still change.</p>' : ach ? `<p class="meta">In Stripe, choose Send money, pick <b>${payTo}</b> and enter <b>${money(p.payout)}</b>. Leave Stripe’s own email to the client off, because ours goes out at the end. Record it here right away, so nobody sends it twice.</p><div class="row" style="margin-bottom:10px">${stripe('payouts', 'Open payouts in Stripe')}<button class="btn small link" data-ach="check">Pay by check instead</button></div>` : `<p class="meta">Pay <b>${money(p.payout)}</b>, made out to <b>${payTo}</b>. Then write down what you sent.</p>`}${payFormHtml(row)}`;
    const third = !sent ? later('Once the payment is recorded, print the payout summary to go in the envelope.')
      : `<p class="meta">Put a copy of the payout summary in the envelope. Refund details stay off the client copy.</p><div class="row"><a class="btn ${printed ? '' : 'primary'}" href="#statement/${esc(S.id)}/${encodeURIComponent(p.key)}">Open and print the summary</a><button class="btn" data-payee-toggle="printed">${printed ? 'It’s in the envelope ✓' : 'It’s in the envelope'}</button></div>`;
    const withIt = cons ? 'with their payout summary and a review link. Staff consignors aren’t asked for a review.' : 'with their payout summary, a review link and our thank-you card.';
    const last = at.step !== 'tell' ? later(`Tells the client it was sent, ${withIt} Then the payout is finished.`)
      : stop ? '<p class="warnbox">This can go out once everything above is settled.</p>'
        : `<p class="meta">Tells the client it was sent, ${withIt} Then the payout is finished and moves out of your way.</p><div class="row"><button class="btn primary" data-mail="sent" ${p.email ? '' : 'disabled'}>Look over the email</button><button class="btn small link" data-asking="none">Finish without an email</button></div>
          ${asking === payeeId() + '|none' ? `<form id="no-mail" class="row" style="margin-top:8px"><label class="field" style="flex:1;min-width:200px">Why is there no email?<input type="text" id="no-mail-why" required placeholder="e.g. No email address, told them by phone"></label><button class="btn" type="submit">Finish</button></form>` : ''}`;
    return `<div class="closeout">${head}
      ${blocking ? `<div class="badbox">${blocking} decision${blocking === 1 ? '' : 's'} still open ${cons ? 'for this consignor' : 'on this sale'}. Settle them first, then ask the client to confirm.</div>` : ''}
      ${cleaning ? '<div class="badbox">The payout has to wait until the cleanout is finished. <button class="btn small" data-act="cleanout-done">Cleanout finished</button></div>' : ''}
      ${feeState !== 'ok' ? `<div class="badbox">${feeState === 'changed' ? 'A fee or deposit changed after someone signed off, so the fees need another look.' : 'Nobody has signed off on the fees yet.'} <button class="btn small" data-act="go-check">Go to the sign-off</button></div>` : ''}
      ${moved ? `<div class="badbox">The payout is now ${money(p.payout)}, but ${money(Number(row.payAmount))} was recorded as sent. Find out why, then use Change to record what was really sent.</div>` : ''}
      ${step(1, agreed, ach ? 'Email the client to confirm' : 'Email the client to confirm the check', first)}
      ${ach ? step(2, sent || !!row.achReadyAt, 'Get their bank details through Stripe', bankStep) : ''}
      ${step(ach ? 3 : 2, sent, ach ? 'Send the ACH payment and write it down' : 'Send the payment and write it down', second)}
      ${ach ? step(4, sent && !!row.achPostedAt, 'Check that it went through', postStep) : step(3, sent && printed, 'Print a copy for the envelope', third)}
      ${step(ach ? 5 : 4, false, 'Email the client that it was sent, and finish', last)}</div>`;
  }

  // ----- looking over a client email before it goes -----
  let mailSetup = null; // whether emails go to clients, only tests go out, or they're copied by hand
  const achOn = () => !!(mailSetup && mailSetup.ach);
  async function loadMailSetup() { if (!mailSetup) { try { mailSetup = await api('/client-email'); } catch (e) { if (e.status === 401) throw e; } } }
  function saveFile(name, base64, type) {
    const a = document.createElement('a'); a.href = URL.createObjectURL(new Blob([Uint8Array.from(atob(base64), c => c.charCodeAt(0))], { type })); a.download = name; document.body.appendChild(a); a.click(); a.remove(); setTimeout(() => URL.revokeObjectURL(a.href), 60000);
  }
  async function mailModal(kind) {
    const sid = S.id, key = S.selected, at = S, end = kind === 'sent';
    try { await loadMailSetup(); } catch (e) { return toast(e.message, true); }
    return openMail({ setup: mailSetup, path: `/client-email/${encodeURIComponent(sid)}/${encodeURIComponent(key)}/${kind}`, post: '/client-email', test: '/client-email/test', body: { auctionId: sid, payeeKey: key, kind }, title: end ? 'Tell the client it was sent' : 'Ask the client to confirm',
      send: end ? 'Send and finish' : 'Send', did: end ? 'I sent it, finish' : 'I sent it', attached: true,
      files: mail => `<div><dt>Attached</dt><dd><button type="button" class="btn small link" data-m="pdf">Payout summary (PDF)</button>${mail.files[1] ? ` <a class="btn small link" href="thank-you-card.jpg" data-tool download="${esc(mail.files[1] || '')}" target="_blank" rel="noopener">Thank-you card</a>` : ''}</dd></div>`,
      pdf: () => api(`/statement-pdf/${encodeURIComponent(sid)}/${encodeURIComponent(key)}`), done: async r => { if (S === at) await payeeDone(r.row, end ? '' : 'Saved. We’ll remind you in 3 days if they don’t answer.'); } });
  }
  // Every client email is looked at here first, whoever it's for. o says which one it is, and what to do once it's gone.
  async function openMail(o) {
    const was = document.activeElement, url = n => { const q = new URLSearchParams({ ...(n ? { note: n } : {}), ...o.extra }).toString(); return o.path + (q ? '?' + q : ''); };
    let mail; try { mail = await api(url('')); } catch (e) { return toast(e.message, true); }
    if (!o.setup) return toast('Couldn’t check how email is set up. Try again in a minute.', true);
    const mode = o.setup.mode, bg = document.createElement('div'); bg.className = 'modal-bg';
    bg.innerHTML = `<div class="modal mail-look" role="dialog" aria-modal="true" aria-labelledby="ml-title"><h2 id="ml-title">${esc(o.title)}</h2>
      <div class="facts"><div><dt>To</dt><dd>${esc(mail.to)}</dd></div>${mail.cc.length ? `<div><dt>Copy to</dt><dd>${esc(mail.cc.join(', '))}</dd></div>` : ''}<div><dt>From</dt><dd>${esc(mail.from)}</dd></div><div><dt>Subject</dt><dd><b data-edit="subject">${esc(mail.subject)}</b></dd></div>
        ${o.files ? o.files(mail) : ''}</div>
      ${mail.fields ? `<div class="row" style="margin-top:12px;align-items:center"><button type="button" class="btn small" data-m="edit" aria-pressed="false">Edit the wording</button><button type="button" class="btn small link" data-m="undo" hidden>Undo my changes</button></div><p class="meta" data-ml-how hidden style="margin:8px 0 0">Click any outlined line, or the subject, and type. The dates and totals come from the project, so change those there.</p>` : ''}
      <div class="mail-body" tabindex="0" aria-label="The email"></div>
      <label class="field" style="margin-top:12px">Add a note of your own (optional)<textarea id="ml-note" rows="2" maxlength="1500"></textarea></label>
      ${mode === 'send' ? '' : `<p class="meta" style="margin:10px 0 0">${mode === 'test' ? 'Sending to clients isn’t switched on yet, but you can send yourself a test.' : 'Email isn’t connected yet.'} Copy this into a new email, ${o.attached ? `attach the file${mail.files.length > 1 ? 's' : ''}, ` : ''}send it, then tap “I sent it.”</p>`}
      <div class="row" style="margin-top:12px">${mode === 'send' ? `<button class="btn primary" data-m="email">${esc(o.send || 'Send')}</button>` : '<button class="btn primary" data-m="copy">Copy the email</button>'}
        <button class="btn${mode === 'send' ? ' link' : ''}" data-m="hand">${mode === 'send' ? 'I sent it myself' : esc(o.did || 'I sent it')}</button>${mode === 'hand' ? '' : '<button class="btn link" data-m="test">Send me a test</button>'}<button class="btn link" data-m="close">Not yet</button></div></div>`;
    document.body.appendChild(bg);
    const box = bg.querySelector('.mail-body').attachShadow({ mode: 'open' }), note = bg.querySelector('#ml-note'); // on its own, so the page's styles don't change how it looks
    // Rewording: what someone types is kept line by line in edits, and the server writes it into the email.
    const edits = {}; let editing = false;
    const lines = () => mail.fields ? [bg.querySelector('[data-edit=subject]'), ...box.querySelectorAll('[data-edit]')] : [];
    const paint = () => lines().forEach(el => { const k = el.dataset.edit; if (k in edits) el.innerText = edits[k]; el.contentEditable = editing ? 'true' : 'false'; if (editing) { el.setAttribute('role', 'textbox'); el.setAttribute('aria-label', 'Reword this line'); } else { el.removeAttribute('role'); el.removeAttribute('aria-label'); } });
    const changes = () => Object.keys(edits).filter(k => k in mail.fields).map(key => ({ key, was: mail.fields[key], now: edits[key] })), sending = () => ({ ...o.body, note: note.value.trim(), ...(mail.fields ? { edits: changes() } : {}) });
    const undo = () => { const u = bg.querySelector('[data-m=undo]'); if (u) u.hidden = !Object.keys(edits).length; };
    const typed = e => { const el = e.target.closest && e.target.closest('[data-edit]'); if (!el || !editing) return; const k = el.dataset.edit, v = el.innerText.replace(/\u00a0/g, ' ').trim(); if (v === mail.fields[k]) delete edits[k]; else edits[k] = v; undo(); };
    const pasted = e => { if (!editing || !e.target.closest || !e.target.closest('[data-edit]')) return; e.preventDefault(); document.execCommand('insertText', false, e.clipboardData.getData('text/plain')); }; // words only, no formatting
    [box, bg].forEach(x => { x.addEventListener('input', typed); x.addEventListener('paste', pasted); });
    const show = () => { box.innerHTML = (mail.draft || mail.html) + '<style>[contenteditable=true]{outline:2px dashed #8fb3ac;outline-offset:3px;border-radius:3px;cursor:text}[contenteditable=true]:focus{outline:2px solid #b4553f}[contenteditable=true]:empty{display:inline-block;min-width:120px;min-height:1em}</style>'; box.querySelectorAll('a').forEach(a => { a.target = '_blank'; a.rel = 'noopener'; }); paint(); }; show();
    let asked = Promise.resolve(), told = '';
    const refresh = () => { const n = note.value.trim(); if (n === told) return asked; told = n; asked = api(url(n)).then(m => { if (told === n) { mail = m; show(); } }).catch(e => { told = null; throw e; }); return asked; };
    let timer; note.addEventListener('input', () => { clearTimeout(timer); timer = setTimeout(() => refresh().catch(() => {}), 500); });
    const close = () => { clearTimeout(timer); document.removeEventListener('keydown', esc1); bg.remove(); if (was && document.contains(was)) was.focus(); }, safe = () => { if (!Object.keys(edits).length) return close(); toast('You have changes in this email. Tap “Not yet” to close it without them.'); }, esc1 = e => { if (e.key === 'Escape') safe(); }; // a stray click doesn't lose what they typed
    document.addEventListener('keydown', esc1); bg.querySelector('[data-m=close]').focus();
    bg.addEventListener('click', async e => {
      if (e.target === bg) return safe();
      const b = e.target.closest('[data-m]'), what = b && b.dataset.m; if (!what) return; if (what === 'close') return close();
      b.disabled = true;
      try {
        if (what === 'pdf') { const f = await o.pdf(); saveFile(f.name, f.base64, 'application/pdf'); b.disabled = false; return; }
        if (what === 'edit') { editing = !editing; b.disabled = false; b.textContent = editing ? 'Done editing' : 'Edit the wording'; b.setAttribute('aria-pressed', editing); bg.querySelector('[data-ml-how]').hidden = !editing; paint(); const at = editing && box.querySelector('[data-edit]'); if (at) at.focus(); return; }
        if (what === 'undo') { Object.keys(edits).forEach(k => delete edits[k]); b.disabled = false; bg.querySelector('[data-edit=subject]').textContent = mail.subject; show(); undo(); return; }
        if (what === 'copy') {
          await refresh();
          let mail_ = mail; if (o.preview && changes().length) mail_ = await api(o.preview, sending());
          try { await navigator.clipboard.write([new ClipboardItem({ 'text/html': new Blob([mail_.html], { type: 'text/html' }), 'text/plain': new Blob([mail_.text], { type: 'text/plain' }) })]); } catch (err) { await navigator.clipboard.writeText(mail_.text); }
          b.disabled = false; return toast(`Copied. Send it to ${mail.to}${mail.cc.length ? ', with a copy to ' + mail.cc.join(', ') : ''}. Subject: ${mail_.subject}`);
        }
        if (what === 'test') { const t = await api(o.test, sending()); b.disabled = false; return toast(`Test sent to ${t.to}. The client didn’t get anything.`); }
        const r = await api(o.post, { ...sending(), how: what });
        close(); await o.done(r);
      } catch (err) { b.disabled = false; toast(err.message, true); }
    });
  }
  // The server saved it. Catch the page up, and finish the auction if this was the last one.
  async function payeeDone(row, said) {
    const had = S.data.Payees.find(x => String(x.payeeKey) === row.payeeKey); had ? Object.assign(had, row) : S.data.Payees.push(row);
    recompute(); let all = false;
    try { all = row.paidAt && await finishSale(); } catch (e) { toast(e.message, true); return rerender(); }
    toast(said || (all ? 'Finished. It’s under Finished payouts now.' : S.data.Sales[0].type === 'consignment' && !S.result.payees.some(x => x.rate !== 'house' && x.payout > 0 && !(x.row || {}).paidAt) ? 'Finished. The auction stays open until its last questions are answered.' : 'Finished.')); rerender();
  }
  async function savePayee(fields) {
    const p = S.result.payees.find(x => x.key === S.selected);
    const row = { auctionId: S.id, payeeKey: p.key, name: p.name, email: p.email, rate: p.rate, payout: p.payout, ...fields };
    await save('Payees', [row]);
    const existing = S.data.Payees.find(x => String(x.payeeKey) === p.key);
    existing ? Object.assign(existing, row) : S.data.Payees.push(row);
    recompute();
    return finishSale();
  }
  async function finishSale() { // once everyone owed has been paid
    const due = S.result.payees.filter(x => x.rate !== 'house' && x.payout > 0);
    if (due.length && S.data.Sales[0].stage !== 'paid' && due.every(x => (x.row || {}).paidAt) && !(S.data.Sales[0].type === 'consignment' && S.result.flags.length)) { await save('Sales', [{ auctionId: S.id, stage: 'paid' }]); S.data.Sales[0].stage = 'paid'; return true; }
    return false;
  }

  // ---------- statement ----------
  async function renderStatement(id, key, internal) {
    if (!S || S.id !== String(id)) { loading('Loading statement…'); try { await loadSale(id); } catch (e) { return fail(e); } }
    else recompute();
    const sale = S.data.Sales[0];
    const p = S.result.payees.find(x => x.key === key);
    const b = S.base.payees.find(x => x.key === key);
    if (!p || !b) return fail(new Error('No payee ' + key + ' on this sale.'));
    const isEst = sale.type !== 'consignment', { calc: lines, lots, owes, soldFor, note } = Steps.summary(sale, p, b); // the PDF the client gets is made from the same lines
    const calc = lines.map(c => `<tr${c.kind ? ` class="${c.kind}"` : ''}><td>${esc(c.text)}${c.detail ? `<div style="font-size:12px;color:#5d6b67">${esc(c.detail)}</div>` : ''}</td><td>${esc(c.amount)}</td></tr>`);
    const adjRows = p.lots.filter(l => l.adj).map(l => {
      const a = l.adj, r = M.REASONS[a.reason] || {}, said = [r.name, a.text].filter(Boolean).join(': ') || refundNote(a);
      return `<tr><td>${esc(a.lotNo)}</td><td>${esc(a.itemName)}<div style="font-size:12px;color:#5d6b67">${a.status === 'classified' ? esc(said) : '<b>Not decided yet</b>'}</div></td>
        <td>${a.kind === 'partial' ? `${money(a.origPrice)} → ${money(a.newPrice)}` : 'Full refund'}</td><td>${a.status === 'classified' ? payWord(a) : '—'}</td></tr>`;
    }).join('');
    const pending = p.holds.length;
    document.title = `Settlement Statement, ${sale.name}${isEst ? '' : ', ' + p.name}${internal ? ' (internal)' : ''}`; // the browser names the saved PDF after this
    app.innerHTML = nav() + `<div class="wrap">
      <div class="stmt-bar noprint"><a href="${isEst ? `#sale/${esc(S.id)}` : payeeHref(S.id, key)}" data-jump="closeout" class="meta">← Back to the ${isEst ? 'sale' : 'consignor'}</a>
        <div class="row"><a class="btn ${internal ? '' : 'primary'}" href="#statement/${esc(S.id)}/${encodeURIComponent(key)}">Client copy</a>
        <a class="btn ${internal ? 'primary' : ''}" href="#statement/${esc(S.id)}/${encodeURIComponent(key)}/internal">Internal view</a>
        <button class="btn primary" data-act="print">Print or save as PDF</button></div></div>
      ${pending ? `<div class="badbox noprint">${pending} decision${pending === 1 ? '' : 's'} still open${isEst ? ' on this sale' : ' for this consignor'}, so this statement is a draft.</div>` : ''}
      <div class="sheet">
        <header class="band"><div class="from"><img src="logo.webp" alt="Bird’s Nest Auctions"><div>${PHONE}<br>${CONTACT}<br>${WEBSITE}</div></div>
          <div style="text-align:right"><h1>Settlement Statement</h1>${internal ? '<span class="tag">Internal view</span>' : ''}${pending ? '<span class="tag" style="margin-left:6px">Draft</span>' : ''}</div></header>
        <div class="inner">
          <section class="meta4">
            <div><div class="label">${isEst ? 'Client' : 'Consignor'}</div><div>${esc(p.name)}</div></div>
            <div><div class="label">Sale</div><div>${esc(sale.name)}</div></div>
            <div><div class="label">Auction closed</div><div>${fmtDate(sale.closeDate)}</div></div>
          </section>
          <section class="top">
            <div class="bal"><div class="label">${owes ? 'Balance you owe' : 'Balance due to you'}</div><div class="big">${money(Math.abs(p.payout))}</div></div>
            <div><h2>Payout summary</h2><table class="calc">${calc.join('')}</table>
              <p class="note2">${esc(note)}</p></div>
          </section>
          ${internal ? `<section class="int"><h2 style="margin:0 0 8px;color:#8a4b12">Refunds &amp; adjustments (internal only)</h2>
            ${adjRows ? `<table class="ledger"><thead><tr><th>Lot</th><th>Item</th><th>Change</th><th>Payout</th></tr></thead><tbody>${adjRows}</tbody></table>` : '<p style="margin:0">No refunds or adjustments on these lots.</p>'}
            ${S.data.Fees.length ? `<p style="margin:10px 0 0">Fees logged: ${S.data.Fees.filter(f => f.kind !== 'perLot' && (!f.payeeKey || f.payeeKey === key)).map(f => `${esc(M.FEES[f.kind] ? M.FEES[f.kind].name : (f.label || 'Fee'))}${f.qty ? ' ×' + esc(f.qty) : ''}${f.note ? ' (' + esc(f.note) + ')' : ''}, ${esc(f.addedBy)} ${fmtShort(f.addedAt)}`).join('; ')}</p>` : ''}
            ${p.fees.some(f => f.status === 'waived') ? `<p style="margin:10px 0 0">Fees waived: ${p.fees.filter(f => f.status === 'waived').map(f => `${esc(f.label)} ${money(f.waivedAmount)}, ${esc(f.waiveReason)} (${esc(f.row.decidedBy)})`).join('; ')}</p>` : ''}</section>` : ''}
          <section><h2>Lots sold</h2><div class="tbl"><table class="ledger"><thead><tr><th>Lot</th><th>Title</th><th class="r">Sold for</th></tr></thead>
            <tbody>${lots.map(l => `<tr><td>${esc(l.lot.lotNo)}</td><td>${esc(l.lot.name)}${l.cls !== 'general' ? ` <span style="font-size:11px;color:#3d6061;font-weight:600">· ${esc(M.CLASS_NAME[l.cls])}</span>` : ''}</td><td class="r">${money(l.price)}</td></tr>`).join('')}</tbody>
            <tfoot><tr><td></td><td>Total, ${lots.length} lots</td><td class="r">${money(soldFor)}</td></tr></tfoot></table></div></section>
          <footer><p class="bye">We are delighted you chose us to help - thank you for your trust.<br>Please don’t hesitate to reach out if you need us for anything!</p>
            <div class="contact"><div class="ask-us">Questions about your statement?</div><div>Call or text <b>${PHONE}</b></div><div>Email <b>${CONTACT}</b></div></div></footer>
        </div></div></div>`;
  }

  // ---------- refunds page ----------
  let R = null, refundFilter = 'all';
  async function renderRefunds() {
    loading('Loading refunds…');
    let data; try { data = await api('/overview'); } catch (e) { return fail(e); }
    R = { adjs: data.Adjustments.filter(a => a.status !== 'void'), sales: data.Sales };
    drawRefunds();
  }
  const REFUND_GROUPS = { wait: 'Waiting for a decision', yes: 'Client paid', part: 'Partly paid', no: 'Client not paid', unpaid: 'Buyer never paid' };
  const refundGroup = a => a.status !== 'classified' ? 'wait' : a.reason === 'unpaid' ? 'unpaid' : M.clientChoice(a).pick;
  function drawRefunds() {
    const adjs = R.adjs, open = adjs.filter(a => refundGroup(a) === 'wait'), inG = g => adjs.filter(a => refundGroup(a) === g), sum = list => money(list.reduce((s, a) => s + M.adjAmount(a), 0)), many = n => `${n} refund${n === 1 ? '' : 's'}`;
    const real = adjs.filter(a => refundGroup(a) !== 'unpaid'), fixes = adjs.filter(a => a.fix), shown = adjs.filter(a => refundFilter === 'all' || refundGroup(a) === refundFilter).sort((a, b) => String(b.detectedAt).localeCompare(String(a.detectedAt)));
    app.innerHTML = nav() + `<div class="wrap">
      <div class="head"><div><a href="#payout" class="meta">← Payout</a><h1>Refunds</h1><div class="sub">Every refund the portal has found, with the staff note and whether the client was paid.</div></div>${adjs.length ? '<div class="row"><button class="btn" data-act="refunds-file">Download the list</button></div>' : ''}</div>
      ${open.length ? `<section class="panel"><h2>Waiting for a decision (${open.length})</h2><p class="meta">Their sales can’t close out until each one is decided.</p><div class="flags">${open.map(a => refundEditor(a, 'refunds')).join('')}</div></section>` : ''}
      <section class="stats">
        <div class="stat lead"><div class="label">Refunded to buyers</div><div class="v">${sum(real)}</div><div class="n">${many(real.length)}, not counting buyers who never paid</div></div>
        ${['yes', 'part', 'no', 'unpaid'].map(g => `<div class="stat"><div class="label">${REFUND_GROUPS[g]}</div><div class="v">${sum(inG(g))}</div><div class="n">${many(inG(g).length)}</div></div>`).join('')}
      </section>
      ${fixes.length ? `<section class="panel"><h2>Fixes on our end</h2>${fixes.map(a => `<label style="display:grid;grid-template-columns:auto 1fr;gap:10px;padding:8px 0;border-top:1px solid var(--rule)"><input type="checkbox" data-fixdone="${esc(a.id)}" ${truthy(a.fixDone) ? 'checked' : ''}>
          <span><span style="${truthy(a.fixDone) ? 'text-decoration:line-through;color:var(--muted)' : 'font-weight:500'}">${esc(a.fix)}</span><div class="meta">Lot ${esc(a.lotNo)}, ${esc(a.saleName)}</div></span></label>`).join('')}</section>` : ''}
      <section class="panel"><h2>Refund log</h2>
        <div class="row" style="margin-bottom:10px">${['all', ...Object.keys(REFUND_GROUPS)].map(g => `<button class="btn small ${refundFilter === g ? 'primary' : ''}" data-rfilter="${g}">${g === 'all' ? 'All' : REFUND_GROUPS[g]} (${g === 'all' ? adjs.length : inG(g).length})</button>`).join('')}</div>
        <div class="tbl"><table><thead><tr><th>Found</th><th>Sale · Lot</th><th>Item</th><th class="r">Refunded</th><th>Notes</th><th>Client</th><th>Decided by</th></tr></thead><tbody>
        ${shown.map(a => `<tr><td>${fmtShort(a.detectedAt)}</td>
          <td><a href="#sale/${esc(a.auctionId)}">${esc(a.saleName)}</a><div class="meta">Lot ${esc(a.lotNo)}</div></td><td>${esc(a.itemName)}</td>
          <td class="r">${money(M.adjAmount(a))}${a.kind === 'partial' ? `<div class="meta">${money(a.origPrice)} → ${money(a.newPrice)}</div>` : ''}</td>
          <td class="meta">${esc(refundSays(a))}</td>
          <td>${a.status === 'classified' ? payWord(a) : '<span class="chip warn">Waiting</span>'}</td><td class="meta">${esc(a.decidedBy)}${a.status === 'classified' && a.decidedAt ? `<br>${stampAt(a.decidedAt)}` : ''}</td></tr>`).join('') || '<tr><td colspan="7" class="empty" style="padding:14px">No refunds yet.</td></tr>'}
        </tbody></table></div><p class="meta">To change a decision, open the sale and update it under Refunds on this sale, where Change is next to each one.</p></section></div>`;
  }
  const refundSays = a => [(M.REASONS[a.reason] || {}).name, a.text, refundNote(a)].filter(Boolean).join('. ');
  // The whole list as a spreadsheet, notes included. A cell that starts like a formula gets a quote in front so it stays words.
  function refundsFile() {
    const cell = v => { const t = String(v == null ? '' : v); return `"${(/^[=+\-@\t\r]/.test(t) && isNaN(Number(t)) ? "'" + t : t).replace(/"/g, '""')}"`; };
    const rows = [['Found', 'Sale', 'Lot', 'Item', 'Sold for', 'Refunded', 'Client', 'Client paid on', 'Decided by', 'Decided', 'Notes'], ...R.adjs.map(a => [String(a.detectedAt || '').slice(0, 10), a.saleName, a.lotNo, a.itemName, a.origPrice, M.adjAmount(a), REFUND_GROUPS[refundGroup(a)], a.status === 'classified' ? M.clientChoice(a).price : '', a.decidedBy, String(a.decidedAt || '').slice(0, 10), refundSays(a)])];
    const l = document.createElement('a'); l.href = URL.createObjectURL(new Blob(['\ufeff' + rows.map(r => r.map(cell).join(',')).join('\r\n')], { type: 'text/csv' })); l.download = `Refunds ${today()}.csv`; l.click(); setTimeout(() => URL.revokeObjectURL(l.href), 5000);
  }

  // ---------- paid ----------
  let paidPage = 1, paidData = null;
  async function renderPaid() {
    loading('Loading paid sales…');
    let data; try { data = await api('/overview'); } catch (e) { return fail(e); }
    paidData = data; paidPage = 1;
    app.innerHTML = nav() + `<div class="wrap"><div class="head"><div><a href="#payout" class="meta">← Payout</a><h1>Finished payouts</h1><div class="sub">A sale moves here once everyone on it is marked paid.</div></div></div>
      <section class="panel" id="paid-list" style="padding:4px 0 0"></section></div>`;
    drawPaid();
  }
  function drawPaid() {
    const data = paidData, all = data.Sales.filter(s => s.stage === 'paid').sort((x, y) => String(y.closeDate).localeCompare(String(x.closeDate))), sales = Pager.slice(all, paidPage), pages = Pager.html('paid', paidPage, all.length);
    document.getElementById('paid-list').innerHTML = `<div class="tbl"><table><thead><tr><th>Sale</th><th>Closed</th><th class="r">Paid out</th><th>Checks</th></tr></thead><tbody>
      ${sales.map(s => { const ps = data.Payees.filter(p => String(p.auctionId) === String(s.auctionId) && p.paidAt);
        return `<tr class="click" data-go="#sale/${esc(s.auctionId)}"><td><b>${esc(s.name)}</b><div class="meta">Sale ${esc(s.saleNo)}</div></td><td>${fmtShort(s.closeDate)}</td>
        <td class="r">${money(ps.length ? ps.reduce((t, p) => t + Steps.paidAmount(p), 0) : s.estPayout)}</td><td class="meta">${s.paidOutside === 'yes' ? '<span class="chip plain">Paid outside the portal</span><br>' : ''}${ps.map(p => `<a href="#statement/${esc(s.auctionId)}/${encodeURIComponent(p.payeeKey)}" title="Print ${esc(p.name)}’s payout summary">${esc(p.name)}</a>: ${esc(Steps.describe(p)) || (p.checkNo ? '#' + esc(p.checkNo) : 'no check # recorded')}${checks.shortLine(p)}${p.payNote ? `<br><i>${esc(p.payNote)}</i>` : ''}`).join('<br>')}</td></tr>`; }).join('') || '<tr><td colspan="4" class="empty" style="padding:14px">Nothing marked paid yet.</td></tr>'}
      </tbody></table></div>${pages && `<div style="padding:0 14px 14px">${pages}</div>`}`;
  }

  // ---------- scorecards: one page per project, from the estimate to the payout ----------
  const C = window.Scorecard;
  const day = d => fmtDate(d + 'T12:00:00'), weekday = d => new Date(d + 'T12:00:00').toLocaleDateString('en-US', { weekday: 'short', month: 'short', day: 'numeric' });
  const stampAt = d => { const x = new Date(d); return isNaN(x) ? '' : x.toLocaleString('en-US', { month: 'short', day: 'numeric', year: 'numeric', hour: 'numeric', minute: '2-digit' }); };
  const today = () => C.isoDay(new Date());
  const safeLink = u => /^https:\/\//i.test(u || '') ? u : '';
  const stepText = s => s.stage === 'paid' ? 'Paid' : s.stage === 'lost' ? 'Deleted quote' : C.STEPS[C.stepOf(s)];
  const CARD_DATES = ['photoDate', 'previewDue', 'closePlan', 'pickupDate', 'cleanoutDate'];
  const cardDate = (s, k) => k === 'closePlan' ? C.closeDay(s) : k === 'pickupDate' ? C.pickupDay(s) : k === 'cleanoutDate' && !hasCleanout(s) ? '' : C.dayOf(s[k]);
  function nextDate(s) {
    const t = today();
    return CARD_DATES.map(k => [k, cardDate(s, k)]).filter(([, d]) => C.isDay(d) && d >= t).sort((a, b) => a[1].localeCompare(b[1]))[0];
  }

  const isDone = s => s.stage === 'paid' || s.stage === 'lost';
  const contractChip = s => { const c = C.contractState(s); return !c || c.state === 'reviewed' ? '' : c.state === 'unsigned' ? `<span class="chip ${c.late ? 'bad' : 'warn'}">Contract not signed${c.days ? `, ${c.days} day${c.days === 1 ? '' : 's'}` : ''}</span>` : '<span class="chip bad">Contract needs review</span>'; };
  function cardLine(s, data, tucked) {
    const mine = x => String(x.auctionId) === String(s.auctionId), done = isDone(s), hide = tucked === undefined ? done : tucked; // tucked away until someone searches
    const open = (data.Fees || []).filter(f => mine(f) && M.feeStatus(f) === 'open').length, n = nextDate(s);
    const issues = C.openItems((data.Notes || []).filter(mine)).length, deps = (data.Deposits || []).filter(x => mine(x) && x.removed !== 'yes').map(M.depositStatus), people = C.liveContacts(data.Contacts).filter(mine);
    const hay = [s.name, s.presaleName, s.address, s.clientName, s.clientEmail, s.clientPhone, String(s.clientPhone || '').replace(/\D/g, ''), s.manager, s.saleNo && 'sale ' + s.saleNo, ...people.flatMap(c => [c.name, c.email, String(c.phone || '').replace(/\D/g, '')])].filter(Boolean).join(' ').toLowerCase();
    return `<a class="card-row" href="#card/${esc(s.auctionId)}" data-hay="${esc(hay)}" data-done="${hide ? 1 : ''}" ${hide ? 'hidden' : ''}>
      <div><b>${esc(s.name)}</b><div class="meta">${esc([s.clientName, s.manager && 'run by ' + s.manager].filter(Boolean).join(', ') || (s.type === 'consignment' ? 'Consignment' : 'No client name yet'))}</div></div>
      <div><b>${esc(isClosed(s) && !done ? 'In ' + C.PHASES[C.phaseOf(s)] : stepText(s))}</b><div class="meta">${n ? `${C.DATES[n[0]]} ${weekday(n[1])}` : done ? '' : 'No upcoming date'}</div></div>
      <div class="chips">${done ? '' : `${contractChip(s)}${issues ? `<span class="chip bad">${issues} to follow up</span>` : ''}${deps.includes('waiting') ? '<span class="chip warn">Waiting on deposit</span>' : deps.some(d => d === 'open' || d === 'applied') ? '<span class="chip ok">Deposit received</span>' : ''}`}${hasCleanout(s) ? '<span class="chip warn">Cleanout</span>' : ''}${!done && open ? `<span class="chip plain">${open} open fee${open === 1 ? '' : 's'}</span>` : ''}</div></a>`;
  }
  const isClosed = s => ['cleanout', 'payout'].includes(C.phaseOf(s)); // the auction is over, so it's under Cleanout or Payout now
  const isActive = s => !isDone(s) && s.stage !== 'estimate' && !isClosed(s);
  const bySoonest = list => list.slice().sort((a, b) => (nextDate(a) || ['', '9999'])[1].localeCompare((nextDate(b) || ['', '9999'])[1]));
  const byOldest = list => list.slice().sort((a, b) => String(a.createdAt).localeCompare(String(b.createdAt)));
  const inPhase = (sales, k) => sales.filter(s => s.stage !== 'lost' && C.phaseOf(s) === k);
  let waiting = []; // projects with no Slack channel yet, so a new channel can pick up where one left off
  const setWaiting = sales => { waiting = sales.filter(s => s.type !== 'consignment' && (s.stage === 'estimate' || (s.stage === 'prep' && !s.slackFile && isPresale(s)))); };
  const estates = sales => sales.filter(s => s.type !== 'consignment'); // consignments have a page of their own
  const NEW_BUTTONS = '<div class="row"><button class="btn primary" data-act="new-card">New project</button><button class="btn" data-act="card-slack-new">Start from Slack</button></div>';

  async function renderCards() {
    loading('Loading projects…');
    let data; try { data = await api('/overview'); } catch (e) { return fail(e); }
    const line = s => cardLine(s, data), all = estates(data.Sales);
    const active = bySoonest(all.filter(isActive)), closed = all.filter(s => s.stage === 'paid' || (!isDone(s) && isClosed(s))).sort((x, y) => String(C.closeDay(y)).localeCompare(String(C.closeDay(x)))), gone = all.filter(s => s.stage === 'lost'), ests = byOldest(inPhase(all, 'quotes'));
    setWaiting(all);
    app.innerHTML = nav() + `<div class="wrap">
      <div class="head"><div><h1>Projects</h1><div class="sub">Everything about a project in one place, from the signed contract to the payout.</div></div>${NEW_BUTTONS}</div>
      <label class="field" for="card-q">Find any project, open or closed<input type="text" id="card-q" placeholder="Street, town, client or phone" autocomplete="off" style="font-size:16px;padding:11px 12px"></label>
      <section class="panel" id="slack-new" hidden></section>
      <section class="panel" data-group><h2>Active projects</h2>${active.map(line).join('') || '<p class="empty">No active projects.</p>'}</section>
      ${closed.length ? `<details class="panel fold" id="closed-list" data-group><summary>Closed auctions (${closed.length})</summary><div><p class="meta" style="margin-top:0">Every project whose auction is over, from cleanout and payout through paid. Newest first.</p><label class="field" for="closed-q" style="margin-bottom:8px">Search closed auctions<input type="search" id="closed-q" placeholder="Street, town, client, phone or sale number" autocomplete="off"></label>${closed.map(s => cardLine(s, data, false)).join('')}<div id="closed-pages"></div><p class="empty" id="closed-none" hidden>No closed auction matches that.</p></div></details>` : ''}
      <section class="panel" data-group hidden><h2>Quotes</h2>${ests.map(s => cardLine(s, data, true)).join('')}</section>
      <section class="panel" data-group hidden><h2>Deleted quotes</h2>${gone.map(line).join('')}</section>
      <p class="meta" id="card-none" hidden>Nothing matches that. Try the street name or the client’s last name. Consignors are on the <a href="#consignment">Consignment</a> page.</p>
      ${ests.length ? `<p class="meta">${ests.length} open quote${ests.length === 1 ? ' is' : 's are'} under <a href="#quotes">Quotes</a>. A quote joins this list once the contract is signed.</p>` : ''}</div>`;
    projPage = 1; pageClosed(); showNewSlack();
    // Bring linked projects up to date with Slack, then show the new dates unless someone is already searching.
    api('/slack-follow', { all: true }).then(r => { const q = document.getElementById('card-q'); if (r.changed && q && !q.value && !document.querySelector('.modal-bg')) route(); }).catch(() => {});
  }
  // Slack channels that have no project yet. Shown once it answers, so the page never waits on Slack.
  function showNewSlack() {
    api('/slack-jobs').then(r => {
      const box = document.getElementById('slack-new'), fresh = r.jobs.filter(j => !j.used && Date.now() - new Date(j.created) < 30 * DAY);
      if (!box || !fresh.length) return;
      box.innerHTML = `<h2>New in Slack</h2>${fresh.slice(0, 6).map(j => { const q = C.matchQuote(waiting, C.parseSlack('', { title: 'Auction - ' + j.title }).fields);
        return `<div class="fee-line"><div><b>${esc(j.title)}</b><div class="meta">Channel made ${fmtShort(j.created)}${q ? `. Looks like your ${q.stage === 'estimate' ? 'quote' : 'project'} for ${esc(q.name)}` : ''}</div></div><button class="btn small" data-slack-start="${esc(j.file)}">Start project</button></div>`; }).join('')}`;
      box.hidden = false;
    }).catch(() => {});
  }

  // ----- the Quotes and Cleanout tabs -----
  const PHASE_TEXT = {
    quotes: ['Jobs we’ve quoted. A quote moves on when the contract is signed.', 'No open quotes.'],
    cleanout: ['The auction is over and the cleanout comes next. Mark it finished and the project moves to payout.', 'No cleanouts waiting.'],
  };
  async function renderPhase(k) {
    loading('Loading projects…');
    let data; try { data = await api('/overview'); } catch (e) { return fail(e); }
    const list = inPhase(estates(data.Sales), k), gone = k === 'quotes' ? estates(data.Sales).filter(s => s.stage === 'lost') : [];
    setWaiting(data.Sales);
    app.innerHTML = nav() + `<div class="wrap"><div class="head"><div><h1>${C.PHASES[k]}</h1><div class="sub">${PHASE_TEXT[k][0]}</div></div>${k === 'cleanout' ? '' : NEW_BUTTONS}</div>
      <section class="panel"><h2>${list.length} project${list.length === 1 ? '' : 's'}</h2>${(k === 'quotes' ? byOldest(list) : bySoonest(list)).map(s => cardLine(s, data)).join('') || `<p class="empty">${PHASE_TEXT[k][1]}</p>`}</section>
      ${gone.length ? `<details class="panel fold"><summary>Deleted quotes (${gone.length})</summary><div>${gone.map(s => `<div class="fee-line"><div><b>${esc(s.name)}</b><div class="meta">${esc(s.clientName)}</div></div><div class="row"><a class="btn small" href="#card/${esc(s.auctionId)}">Open</a><button class="btn small" data-quote-back="${esc(s.auctionId)}">Put it back</button></div></div>`).join('')}</div></details>` : ''}</div>`;
  }
  // Closed auctions move to cleanout or payout by themselves. Each list asks as it opens, then shows the change.
  let stuck = {}; // linked auctions past their close date that BidPath hasn't let through, and why
  const STUCK = { open: 'The close date has passed, but BidPath still shows this auction as open', invoices: 'The auction is over. Someone whose BidPath login can see invoices needs to open it', error: 'The auction is over, but BidPath didn’t answer. Open it to try again' };
  async function moveClosed() {
    const at = location.hash;
    let r; try { r = await api('/move-closed', {}); } catch (e) { return; }
    const was = JSON.stringify(stuck); stuck = Object.fromEntries(r.waiting.map(x => [x.id, x.why]));
    if (r.moved.length) toast(r.moved.length === 1 ? `${r.moved[0].name} closed and moved to ${r.moved[0].to}.` : `${r.moved.length} auctions closed and moved on.`);
    const q = document.getElementById('card-q'), busy = document.querySelector('.modal-bg') || (q && q.value) || document.getElementById('link-form');
    if ((r.moved.length || JSON.stringify(stuck) !== was) && location.hash === at && !busy) { movedNow = true; route(); }
  }
  let movedNow = false; // the redraw after a move doesn't need to ask again
  // When lots start to close, which is what the team means by the end of the auction. BidPath's own end time is when the last
  // lot closes, so it's only used for the day, never the time.
  const closesAt = a => {
    const day = { timeZone: 'America/New_York', weekday: 'short', month: 'short', day: 'numeric' }, ok = d => d && !isNaN(new Date(d));
    return ok(a.closingStart) ? `starts closing ${new Date(a.closingStart).toLocaleString('en-US', { ...day, hour: 'numeric', minute: '2-digit' })}` : ok(a.closeDate) ? `closes ${new Date(a.closeDate).toLocaleDateString('en-US', day)}` : 'closes on a date BidPath didn’t give';
  };
  // Auctions on Home, straight from BidPath: running ones with their bids, closed ones with what they brought in.
  let aucTab = 'active', closedPage = 1, homeSales = [];
  const closedTotals = {}; // by auction id: totals, or { error }. Kept while the page is open
  const fromBidPath = at => `<p class="meta" style="margin:8px 0 0">From BidPath at ${new Date(at).toLocaleTimeString('en-US', { hour: 'numeric', minute: '2-digit' })}.</p>`;
  const aucName = a => homeSales.some(s => String(s.auctionId) === String(a.id)) ? `<a href="#card/${esc(a.id)}"><b>${esc(a.name)}</b></a>` : `<b>${esc(a.name)}</b>`;
  function showAuctions() {
    const el = document.getElementById('live-now'); if (!el) return;
    el.innerHTML = `<div class="head" style="margin-bottom:10px"><h2 style="margin:0">Auctions</h2><div class="taps" role="group" aria-label="Which auctions" style="margin:0">${[['active', 'Active'], ['closed', 'Closed']].map(([k, t]) => `<button type="button" data-auc-tab="${k}" aria-pressed="${aucTab === k}">${t}</button>`).join('')}</div></div><div id="auc-list"><p class="empty">Checking BidPath…</p></div>`;
    return aucTab === 'closed' ? showClosed() : showLive();
  }
  async function showLive() {
    let r, err; try { r = await api('/live'); } catch (e) { err = e.message; }
    const el = document.getElementById('auc-list'); if (!el || aucTab !== 'active') return;
    if (err) { el.innerHTML = `<p class="empty">${esc(err)}</p>`; return; }
    const total = r.auctions.reduce((t, a) => t + (a.bids || 0), 0);
    el.innerHTML = r.auctions.length ? `<p style="margin:0 0 6px"><b>${money(total)}</b> in current bids across ${r.auctions.length} auction${r.auctions.length === 1 ? '' : 's'}.</p>${r.auctions.map(a => `<div class="fee-line"><div>${aucName(a)}<div class="meta">${esc(a.lots)} lots, ${closesAt(a)}</div>${a.registered == null ? '' : `<div class="meta">${esc(a.registered)} registered, ${esc(a.bidding)} bidding</div>`}</div><div class="r"><b>${a.bids == null ? '—' : money(a.bids)}</b></div></div>`).join('')}
      ${fromBidPath(r.at)}` : '<p class="empty">No auctions are live right now.</p>';
  }
  function closedRow(a) {
    const t = closedTotals[a.id], day = a.closeDate && !isNaN(new Date(a.closeDate)) ? 'Closed ' + new Date(a.closeDate).toLocaleDateString('en-US', { timeZone: 'America/New_York', month: 'short', day: 'numeric', year: 'numeric' }) : '';
    const n = (k, v, bad) => `<div><span class="meta">${k}</span><b${bad ? ' class="short"' : ''}>${v}</b></div>`;
    const crowd = t && t.registered != null ? n('Registered', esc(t.registered)) + n('Placed bids', esc(t.bidding)) : '';
    const more = !t ? '<p class="meta">Adding it up…</p>' : t.error ? `<p class="meta">${esc(t.error)} <button type="button" class="btn small link" data-auc-again="${esc(a.id)}">Try again</button></p>`
      : t.noInvoices ? `<p class="meta">${t.noInvoices === 'denied' ? 'Your BidPath login can’t see invoices, so what buyers paid isn’t shown.' : 'BidPath didn’t send the invoices, so what buyers paid isn’t shown.'}</p>${crowd && `<div class="auc-nums">${crowd}</div>`}`
      : !t.invoices ? `<p class="meta">No invoices in BidPath yet.</p>${crowd && `<div class="auc-nums">${crowd}</div>`}`
      : `<div class="auc-nums">${n('Billed to buyers', money(t.billed))}${n('Paid', money(t.paid))}${n('Still owed', money(t.owed), t.owed > 0)}${crowd}${n('Buyers', esc(t.buyers))}</div>`;
    return `<div class="auc" data-auc="${esc(a.id)}"><div class="auc-top"><div>${aucName(a)}<div class="meta">${[day, t && !t.error ? `${t.soldLots} of ${t.lots} lots sold` : ''].filter(Boolean).join(', ')}</div></div><div class="r">${t && !t.error ? `<b class="auc-sold">${money(t.soldFor)}</b><div class="meta">Sold for</div>` : ''}</div></div>${more}</div>`;
  }
  let closedTurn = 0;
  async function closedNumbers(list) {
    const turn = ++closedTurn, todo = list.filter(a => !closedTotals[a.id]);
    const next = async () => {
      for (let a; (a = todo.shift());) {
        if (turn !== closedTurn || aucTab !== 'closed' || !document.getElementById('auc-list')) return; // they moved on, so stop asking BidPath
        try { closedTotals[a.id] = await api('/closed/' + a.id); } catch (e) { closedTotals[a.id] = { error: e.message }; }
        const row = document.querySelector(`[data-auc="${CSS.escape(String(a.id))}"]`); if (row) row.outerHTML = closedRow(a);
      }
    };
    await Promise.all([next(), next()]);
  }
  let closedAll = [], closedQ = '', closedTimer = 0;
  // Name, sale number or month from BidPath, plus the client's name when the auction has a project here.
  const closedHay = a => { const s = homeSales.find(x => String(x.auctionId) === String(a.id)) || {}, d = new Date(a.closeDate); return [a.name, a.saleNo && 'sale ' + a.saleNo, !isNaN(d) && d.toLocaleDateString('en-US', { timeZone: 'America/New_York', month: 'long', day: 'numeric', year: 'numeric' }), s.name, s.clientName, s.address].filter(Boolean).join(' ').toLowerCase(); };
  function drawClosed() {
    const words = closedQ.toLowerCase().split(/\s+/).filter(Boolean), list = closedAll.filter(a => words.every(w => closedHay(a).includes(w)));
    const el = document.getElementById('auc-rows'), shown = Pager.slice(list, closedPage); if (!el) return;
    el.innerHTML = shown.length ? `${shown.map(closedRow).join('')}${Pager.html('auc', closedPage, list.length)}
      <p class="meta" style="margin:10px 0 0">Sold for is the total of winning bids, after refunds. Billed adds the buyer’s premium, tax and any shipping.</p>` : `<p class="empty">${words.length ? 'No closed auction matches that. Try the street, town or sale number.' : 'No closed auctions in BidPath.'}</p>`;
    closedNumbers(shown);
  }
  async function showClosed() {
    let r, err; try { r = await api('/closed'); } catch (e) { err = e.message; }
    const el = document.getElementById('auc-list'); if (!el || aucTab !== 'closed') return;
    if (err) { el.innerHTML = `<p class="empty">${esc(err)}</p>`; return; }
    closedAll = r; Object.keys(closedTotals).forEach(k => { const t = closedTotals[k]; if (t.error || t.noInvoices || Date.now() - Date.parse(t.at) > 600000) delete closedTotals[k]; });
    el.innerHTML = `<label class="field" for="closed-find">Search closed auctions<input type="search" id="closed-find" placeholder="Street, town, client, month or sale number" autocomplete="off" value="${esc(closedQ)}"></label><div id="auc-rows"></div>`;
    drawClosed();
  }
  app.addEventListener('click', e => {
    const tab = e.target.closest('[data-auc-tab]'), again = e.target.closest('[data-auc-again]');
    if (tab) { aucTab = tab.dataset.aucTab; closedPage = 1; closedQ = ''; showAuctions(); const on = document.querySelector(`[data-auc-tab=${aucTab}]`); if (on) on.focus(); }
    else if (again) { delete closedTotals[again.dataset.aucAgain]; drawClosed(); }
  });

  app.addEventListener('input', e => { if (e.target.id === 'closed-find') { closedQ = e.target.value; closedPage = 1; clearTimeout(closedTimer); closedTimer = setTimeout(drawClosed, 250); } });

  // The page buttons under every long list.
  app.addEventListener('click', e => {
    const b = e.target.closest('[data-pager]'); if (!b) return;
    const n = Number(b.dataset.page), turn = { auc: () => { closedPage = n; drawClosed(); return 'auc-list'; }, proj: () => { projPage = n; pageClosed(); return 'closed-list'; }, paid: () => { paidPage = n; drawPaid(); return 'paid-list'; } }[b.dataset.pager];
    if (!turn) return; const el = document.getElementById(turn()); if (el && el.getBoundingClientRect().top < 0) el.scrollIntoView({ block: 'start' });
    const again = document.querySelector(`[data-pager="${b.dataset.pager}"]:not([disabled])`); if (again) again.focus({ preventScroll: true });
  });
  // Closed auctions on Projects: whatever is being searched for, one page at a time.
  let projPage = 1;
  function pageClosed() {
    const box = document.getElementById('closed-list'); if (!box) return 0;
    const q = document.getElementById('closed-q').value || document.getElementById('card-q').value, words = q.toLowerCase().split(/\s+/).filter(Boolean);
    const hits = [...box.querySelectorAll('[data-hay]')].filter(r => { r.hidden = true; return words.every(w => r.dataset.hay.includes(w)); });
    Pager.slice(hits, projPage).forEach(r => { r.hidden = false; }); document.getElementById('closed-pages').innerHTML = Pager.html('proj', projPage, hits.length);
    return hits.length;
  }

  // ---------- home ----------
  // Links anyone may see. Private ones, like the SOP notebook, are added on the page and kept in the payout sheet, because this file is public.
  const TOOLS = [
    { title: 'Auction namer', url: 'https://birdsnestauctions.github.io/auctionnamer/', note: 'Name a new auction' },
    { title: 'Catalog check', url: 'https://birdsnestauctions.github.io/qc-tool/', note: 'Check a catalog before it goes live' },
  ];
  let homeLinks = [], addingLink = false;
  function toolsHtml() {
    return `<div class="tools">${[...homeLinks, ...TOOLS].map(l => `<div class="tool"><a href="${esc(safeLink(l.url))}" target="_blank" rel="noopener" data-tool><b>${esc(l.title)}</b>${l.note ? `<span class="meta">${esc(l.note)}</span>` : ''}</a>${l.id ? `<button class="btn small link" data-link-del="${esc(l.id)}" aria-label="Remove ${esc(l.title)}">Remove</button>` : ''}</div>`).join('')}</div>
      ${addingLink ? `<form id="link-form" class="row" style="margin-top:12px"><label class="field">Name<input type="text" id="lk-name" required></label><label class="field" style="flex:1;min-width:200px">Address<input type="url" id="lk-url" placeholder="https://" required></label><label class="field">What it’s for<input type="text" id="lk-note" placeholder="Optional"></label><button class="btn primary" type="submit">Add link</button><button class="btn link" type="button" data-act="link-cancel">Cancel</button></form>`
        : '<div class="row" style="margin-top:12px"><button class="btn small" data-act="link-add">Add a link</button></div>'}`;
  }
  // From 4 PM on the day, an unfinished checklist is late. The Slack reminder goes out at the same time (reminders.js in bna-proxy).
  const DUE_HOUR = 16, cap = x => x[0].toUpperCase() + x.slice(1);
  const easternHour = () => Number(new Date().toLocaleString('en-US', { timeZone: 'America/New_York', hour: 'numeric', hourCycle: 'h23' }));
  // What a person should do next, most urgent first.
  function toDo(data) {
    const out = [], add = (rank, s, text, to, fix) => out.push({ rank, s, text, fix, to: to || '#card/' + s.auctionId });
    data.Sales.filter(s => !isDone(s)).forEach(s => {
      const mine = x => String(x.auctionId) === String(s.auctionId), c = C.contractState(s), ph = C.phaseOf(s);
      if (C.auctionOver(s) && !linked(s)) add(0.5, s, 'The auction is over, but it isn’t linked to BidPath', '#sale/' + s.auctionId, 'Choose the auction');
      else if (stuck[s.auctionId] && C.auctionOver(s)) add(1, s, STUCK[stuck[s.auctionId]], '#sale/' + s.auctionId, 'Open it');
      if (ph === 'payout') {
        const d = dueInfo(s).days, n = Number(s.openCount) || 0;
        if (d < 0) add(0, s, `The payout is ${-d} day${d === -1 ? '' : 's'} late`, '#sale/' + s.auctionId);
        else if (d <= 7) add(2, s, d ? `The payout is due in ${d} day${d === 1 ? '' : 's'}` : 'The payout is due today', '#sale/' + s.auctionId);
        (data.Payees || []).filter(p => mine(p) && p.rate !== 'house' && Number(p.payout) > 0 && (s.type === 'consignment' ? !['CLIENT', 'UNASSIGNED', 'BNA'].includes(String(p.payeeKey)) : p.payeeKey === 'CLIENT')).forEach(p => {
          const at = Steps.stepOf(p); if (at.act) add(2, s, (s.type === 'consignment' ? `${p.name || p.payeeKey}: ` : '') + at.text, s.type === 'consignment' ? `#sale/${s.auctionId}/${encodeURIComponent(p.payeeKey)}` : '#sale/' + s.auctionId);
        });
        if (n) add(3, s, `${n} payout decision${n === 1 ? '' : 's'} to make`, '#sale/' + s.auctionId);
      }
      const n = C.openItems((data.Notes || []).filter(mine)).length;
      if (n) add(1, s, `${n} problem${n === 1 ? '' : 's'} or request${n === 1 ? '' : 's'} to follow up`);
      if (ph === 'cleanout') {
        const d = dueInfo(s).days;
        add(d < 0 ? 0 : d <= 7 ? 2 : 6, s, `Finish the cleanout. The payout is ${d < 0 ? `${-d} day${d === -1 ? '' : 's'} late` : `due in ${d} day${d === 1 ? '' : 's'}`}`);
      }
      // The walkthroughs. Ones from more than two weeks ago stop asking here, but still say so on the project.
      if (s.type !== 'consignment' && ph !== 'quotes') [['walkphoto', C.dayOf(s.photoDate)], ['walkpickup', C.pickupDay(s)]].forEach(([k, day]) => {
        if (!walksOn(k)) return;
        const w = C.walkState((data.Answers || []).filter(mine), k), t = today(), name = C.WALKS[k].day, lead = C.leadOf(s, (data.Answers || []).filter(mine), k), whose = lead ? `. Assigned to ${lead}` : '. Nobody is assigned', to = `#${k}/` + s.auctionId;
        if (!lead && C.isDay(day) && day > t && day <= C.isoDay(new Date(Date.now() + 7 * DAY))) add(4, s, `${cap(name)} is ${weekday(day)}, and there’s no ${k === 'walkphoto' ? 'project' : 'pickup'} manager yet`);
        const last = k === 'walkphoto' ? photoLast(s) : day, what = `the ${name} checklist`; if (!C.isDay(day) || day > t) return;
        // Once someone is assigned or has begun, it keeps asking until it's finished. Otherwise it drops off after two weeks.
        if (last < C.isoDay(new Date(Date.now() - 14 * DAY)) && (w.done || !(lead || w.started))) return;
        const late = last < t || (last === t && easternHour() >= DUE_HOUR), left = `${w.left} item${w.left === 1 ? '' : 's'} open`;
        if (!w.done && !late) { if (k === 'walkphoto' || !linked(s)) add(3, s, `It’s ${name}. Finish the checklist before anyone leaves${whose}`, to); } // on pickup day, the button at the top of Home has it
        else if (!w.done) add(0.5, s, w.ready ? `${cap(what)} was never signed off${whose}` : lead ? `${lead} hasn’t ${w.started ? `finished ${what}. ${cap(left)}` : `started ${what}`}` : `${cap(what)} ${w.started ? `isn’t finished. ${cap(left)}` : 'was never started'}${whose}`, to);
        else if (w.notDone) add(3, s, `${w.notDone} thing${w.notDone === 1 ? '' : 's'} marked not done on ${what}`, to);
      });
      // Calls to make, and emails the client is waiting on.
      if (s.type !== 'consignment' && ph !== 'quotes') {
        const mine_ = (data.Answers || []).filter(mine), t = today(), at = Mail.callState(s, mine_, t), f = Mail.facts(s, mine_), done = Mail.mark(mine_, 'closed'), since = n => C.isoDay(new Date(Date.now() - n * DAY));
        if (at.due) add(2, s, `Call the client before photo day on ${weekday(at.photo)}${s.manager ? `. Assigned to ${s.manager}` : ''}`, '', 'Log the call');
        if (at.email) add(1.5, s, `Photo day is ${weekday(at.photo)}. The what to expect email is ready to send`, '', 'Open it');
        if (Mail.outOfDate(s, mine_, t).length) add(1.5, s, 'A date changed since we last emailed the client', '', 'Send the new dates');
        if (ph === 'prep' && linked(s) && f.catalog && f.catalog <= t && f.catalog >= since(2) && !Mail.wasSent(Mail.mark(mine_, 'catalog'))) add(2, s, `The catalog ${f.catalog === t ? 'is due to the client today' : 'was due to the client ' + weekday(f.catalog)}`, '', 'Email it');
        const eve = Mail.mark(mine_, 'pickup'); if (Mail.wantsReminder(s, mine_) && f.pickup === C.isoDay(new Date(Date.now() + DAY)) && C.answerOf(mine_, 'pickupMail').answer !== 'hold' && !(Mail.wasSent(eve) && (eve.card || {}).pickup === f.pickup)) add(eve && !Mail.wasSent(eve) ? 0.5 : 2, s, eve && !Mail.wasSent(eve) ? 'The pickup reminder email didn’t go out' : 'Pickup is tomorrow, and the client hasn’t had their reminder', '', 'Open it');
        if (s.bidpathStatus === 'CLOSED' && f.close && f.close < t && f.close >= since(3) && !Mail.wasSent(done)) add(done ? 0.5 : 2, s, done ? 'The auction results email didn’t go out' : 'The client hasn’t been emailed their auction results', '', 'Open it');
      }
      if (s.type !== 'consignment' && ph !== 'quotes' && ph !== 'payout') {
        const answers = (data.Answers || []).filter(mine), pd = C.dayOf(s.photoDate), t = today();
        if (C.isDay(pd) && pd > t && pd <= C.isoDay(new Date(Date.now() + 7 * DAY)) && !C.anyAnswer(answers, 'planning')) add(4, s, `Photo day is ${weekday(pd)}, and there are no planning notes yet`);
        else if (!C.isDay(pd) && /photo day/.test(C.stalled(s))) add(4, s, C.stalled(s));
        if (ph === 'prep' && !s.slackFile) add(5, s, 'No Slack channel linked yet. The deal in HubSpot is what creates it');
      }
      if (c && c.state === 'review') add(4, s, 'The contract is signed, but nobody has checked the agreed fees');
      if (c && c.late) add(5, s, `The contract hasn’t been signed after ${c.days} days. Follow up, or delete the quote`);
      if ((data.Deposits || []).some(x => mine(x) && x.removed !== 'yes' && M.depositStatus(x) === 'waiting')) add(6, s, 'Waiting on a deposit');
    });
    return out.sort((a, b) => a.rank - b.rank);
  }
  let allToDo = false;
  // Pickup day goes first on Home, whatever stage the project has moved on to. Afterward it's found from the project page.
  const linked = s => /^\d+$/.test(s.auctionId);
  function pickupsHtml(data) {
    const t = today(), line = s => [s.name, s.type === 'consignment' ? 'Consignment' : s.clientName].filter(Boolean);
    const all = data.Sales.filter(s => !['estimate', 'lost'].includes(s.stage) && C.isDay(C.pickupDay(s))).sort((a, b) => C.pickupDay(b).localeCompare(C.pickupDay(a)) || a.name.localeCompare(b.name));
    const now = all.filter(s => C.pickupDay(s) === t);
    return now.length ? `<section class="pickups" id="pickups"><h2>Pickup today</h2>${now.map(s => `<a class="pickup-go" href="${linked(s) ? '#pickup/' : '#card/'}${esc(s.auctionId)}"><span><b>${esc(line(s)[0])}</b><span>${esc([line(s)[1], C.leadOf(s, (data.Answers || []).filter(a => String(a.auctionId) === String(s.auctionId)), 'walkpickup') && 'Pickup manager: ' + C.leadOf(s, (data.Answers || []).filter(a => String(a.auctionId) === String(s.auctionId)), 'walkpickup'), linked(s) ? '' : 'Not linked to BidPath yet, so there’s no item search'].filter(Boolean).join('. '))}</span></span><span class="go">${linked(s) ? 'Open pickup' : 'Open project'}</span></a>`).join('')}</section>` : '';
  }
  async function renderHome() {
    loading('Loading…');
    let data; try { data = await api('/overview'); } catch (e) { return fail(e); }
    homeLinks = (data.Links || []).filter(l => l.removed !== 'yes');
    const jobs = estates(data.Sales), people = window.Consignment.people(data), todo = [...toDo(data), ...window.Consignment.toDo(data, weekday)].sort((a, b) => a.rank - b.rank), t = today(), week = C.isoDay(new Date(Date.now() + 7 * DAY)), shown = allToDo ? todo : todo.slice(0, 6);
    const soon = data.Sales.filter(s => !isDone(s) && s.stage !== 'estimate').flatMap(s => CARD_DATES.map(k => [cardDate(s, k), k, s])).filter(([d]) => C.isDay(d) && d >= t && d <= week).sort((a, b) => a[0].localeCompare(b[0]));
    const unsigned = inPhase(jobs, 'quotes').filter(s => (C.contractState(s) || {}).state === 'unsigned').length;
    const pay = inPhase(jobs, 'payout'), owed = pay.reduce((a, s) => a + (Number(s.estPayout) || 0), 0);
    const count = k => inPhase(jobs, k).length, active = jobs.filter(isActive).length, consOn = window.Consignment.auctions(data).filter(isActive).length, consAt = people.filter(p => window.Consignment.stepOf(p, data) !== 'done').length;
    const tile = (k, v, n) => `<a class="stat" href="#${k}"><div class="label">${TABS.find(t => t[0] === k)[1]}</div><div class="v">${v}</div><div class="n">${n}</div></a>`;
    const pickNow = pickupsHtml(data);
    app.innerHTML = nav() + `<div class="wrap">${pickNow}
      <div class="head"><div><h1>Home</h1><div class="script">${new Date().toLocaleDateString('en-US', { weekday: 'long', month: 'long', day: 'numeric' })}</div></div><div class="row"><a class="btn" href="#cards">Find a project</a><button class="btn primary" data-act="new-card">New project</button></div></div>
      <section class="stats phases">${tile('quotes', count('quotes'), unsigned ? `${unsigned} waiting on a signature` : 'None waiting')}${tile('cards', active, `Active, ${count('live')} live now`)}${tile('cleanout', count('cleanout'), 'After the auction closes')}${tile('consignment', consAt, `Consignors, ${consOn} auction${consOn === 1 ? '' : 's'} coming up`)}${tile('payout', count('payout'), pay.length ? `About ${money(owed)} to pay out` : 'Nothing to pay out')}</section>
      <div class="two"><section class="panel" id="todo"><h2>Needs attention</h2>${shown.map(x => `<a class="todo" href="${esc(x.to)}"><b>${esc(x.s.name)}</b><span class="${x.rank < 2 ? 'late' : ''}">${esc(x.text)}</span>${x.fix ? `<span class="btn small">${x.fix}</span>` : ''}</a>`).join('') || '<p class="empty">Nothing right now.</p>'}${todo.length > shown.length ? `<button class="btn small" data-act="all-todo" style="margin-top:10px">Show ${todo.length - shown.length} more</button>` : ''}</section>
        <div style="display:grid;gap:18px;align-content:start"><section class="panel" id="live-now"><h2>Auctions</h2><p class="empty">Checking BidPath…</p></section>
        <section class="panel"><h2>Next 7 days</h2>${soon.map(([d, k, s]) => `<a class="todo" href="#card/${esc(s.auctionId)}"><b>${weekday(d)}</b><span>${C.DATES[k]}, ${esc(s.name)}</span></a>`).join('') || '<p class="empty">Nothing scheduled.</p>'}</section></div></div>
      <section class="panel" id="tools"><h2>Tools and links</h2><div id="tool-list">${toolsHtml()}</div></section></div>`;
    homeSales = data.Sales; showAuctions();
  }
  function filterCards(q) {
    const words = q.toLowerCase().split(/\s+/).filter(Boolean);
    let any = false;
    const shuts = ['closed-list', 'cons-closed', 'cons-people'].map(x => document.getElementById(x)).filter(Boolean); // these open themselves while someone is searching
    shuts.forEach(shut => { if (words.length && shut.dataset.was === undefined) shut.dataset.was = shut.open ? 1 : ''; });
    app.querySelectorAll('[data-quiet]').forEach(x => { x.hidden = !!words.length; }); // out of the way while someone is searching
    app.querySelectorAll('[data-group]').forEach(g => {
      let n = 0;
      if (g.dataset.pages !== undefined) { n = consignment().list(g.id, q); g.hidden = !n && !!words.length; if (n) any = true; return; } // these have pages, so they look things up themselves
      g.querySelectorAll('[data-hay]').forEach(r => { const hit = words.every(w => r.dataset.hay.includes(w)) && (words.length || !r.dataset.done); r.hidden = !hit; if (hit) n++; });
      if (words.length || g.querySelector('[data-hay]')) g.hidden = !n && !(g.dataset.keep !== undefined && !words.length);
      if (n) any = true;
    });
    shuts.forEach(shut => { if (words.length) shut.open = true; else if (shut.dataset.was !== undefined) { shut.open = !!shut.dataset.was; delete shut.dataset.was; } });
    projPage = 1; pageClosed();
    document.getElementById('card-none').hidden = any || !words.length;
  }

  let noteDraft = { id: '', text: '', kind: '' }, editingNote = null, cardOpen = {};
  // What the Consignment tab (consignment.js) borrows from here, so there's one copy of each.
  let consPage = null;
  const consignment = () => consPage = consPage || window.Consignment.page({ api, save, esc, app, nav, toast, money, weekday, today, loading, fail, stampAt, payoutTable, decisions: decisionsHtml, saleToDo: toDo, payStep: p => Steps.stepOf(p).text.toLowerCase(), choices: () => achOn() ? Steps.CHOICES : null, payoutSetup: loadMailSetup,
    current: () => S, redraw: () => rerender(), me: () => (me ? me.name : ''), notes: notesHtml, followUp: followUpHtml, after: () => { loadPeople(); land(); } });
  async function renderCard(id, keep) {
    if (!S || S.id !== String(id)) { loading('Loading project…'); try { await loadSale(id); } catch (e) { return fail(e); } }
    else recompute();
    if (noteDraft.id !== S.id) { noteDraft = { id: S.id, text: '', kind: '' }; sorting = usingDeposit = null; editingNote = null; editContact = null; newSigner = false; cardOpen = {}; }
    if (window.Consignment.isPerson(S.data.Sales[0])) return consignment().person(S, keep);
    const s = S.data.Sales[0], est = s.stage === 'estimate', lost = s.stage === 'lost', step = C.stepOf(s), job = !est && !lost && s.type !== 'consignment';
    app.innerHTML = nav() + `<div class="wrap">
      <div><a href="#${(cameFrom || tabOf(s))[0]}" class="meta">← ${(cameFrom || tabOf(s))[1]}</a>
        <div class="head"><div><h1>${esc(s.name)}</h1><div class="sub" id="card-sub">${cardSub(s)}</div></div>
        <div class="row">${est && s.type !== 'consignment' ? `<a class="btn" href="#visit/${esc(S.id)}">Site visit form</a>` : ''}${s.type === 'consignment' || est ? '' : '<button class="btn small" data-act="questionnaire">Questionnaire</button>'}${safeLink(s.photosLink) ? `<a class="btn small" href="${esc(s.photosLink)}" target="_blank" rel="noopener">Site photos</a>` : ''}${est || lost ? '' : `<a class="btn small" href="#sale/${esc(S.id)}">Payout page</a>`}${s.type === 'consignment' && /^\d+$/.test(S.id) ? `<a class="btn small" href="#pickup/${esc(S.id)}">Pickup search</a>` : ''}</div></div>
        <div id="progress">${progressHtml(s)}</div></div>
      ${contractHtml(s)}
      ${lost ? '<div class="warnbox head" style="align-items:center"><span>This quote was deleted.</span><button class="btn small" data-act="card-reopen">Put it back</button></div>' : ''}
      <div class="top-two"><section class="panel"><div id="glance">${glanceHtml(s)}</div>${job ? `<div id="leads" class="leads">${leadsHtml(s)}</div>` : ''}
        ${s.type === 'consignment' ? '' : inner('messages', 'Emails, texts and calls', `<div id="message-list">${messagesHtml()}</div>`) + inner('contacts', 'Contacts', contactsHtml())}${inner('details', s.type === 'consignment' ? 'Edit auction details' : 'Edit project details or primary contact', `<div id="details-box">${detailsHtml(s)}</div>`)}${s.type !== 'consignment' && s.stage !== 'estimate' ? inner('check', `Who the check goes to${s.checkTo && s.checkAddress ? '' : ' <span class="chip plain">Not entered</span>'}`, checkHtml(s)) : ''}</section>
        <section class="panel" id="notes"><h2>${s.type === 'consignment' ? 'Notes' : 'Project notes'}</h2>${s.type === 'consignment' ? '' : `<p class="meta">For anything worth knowing.${job ? ' If it changes what we agreed to or what we charge, it goes under Photo day instead, in <button type="button" class="btn small link" data-go-scope>Scope changes</button>' : ''}</p>`}${notesHtml()}</section></div>
      <div id="follow-up">${followUpHtml()}</div>
      ${s.type === 'consignment' ? '<div id="cg-on" style="display:grid;gap:18px"></div>' : ''}
      ${est || lost ? '' : clientMailHtml(s)}
      ${est && s.type !== 'consignment' ? `<section class="panel" id="property"><h2>About the property</h2>${visitHtml(true)}${profileHtml()}</section>${estimateHtml()}` : ''}
      ${job ? stage('planning', planTitle(), visitHtml() + profileHtml() + planHtml() + askHtml('planning'), ['planning', 'photos'].includes(step) || C.anyAnswer(S.data.Answers, 'planning') || C.anyAnswer(S.data.Answers, 'prep')) + stage('house', 'Photo day', `${walkHtml('walkphoto')}${askHtml('house')}<div class="part" id="scope"><h3>Scope changes</h3><p class="meta">Only for something that changes what we agreed to or what we charge, like items the client took out or an added day. Everything else goes in Project notes.</p>${askHtml('scope')}</div>`, step !== 'planning' || C.anyAnswer(S.data.Answers, 'house') || C.anyAnswer(S.data.Answers, 'scope')) + stage('pickup', 'Pickup day', lookupHtml(s) + walkHtml('walkpickup'), C.isDay(C.pickupDay(s)) && C.pickupDay(s) <= today()) : ''}
      ${job && hasCleanout(s) ? stage('cleanout', 'Cleanout', cleanStageHtml(s), true) : ''}
      ${stage('card-fees', feesTitle(s, est || lost), `${cardFeesHtml(s, est)}
        ${est || lost ? '' : `<div class="part" data-part="fees"><h3>All fees</h3><div>${feesHtml()}</div></div>`}
        ${lost ? '' : `<div class="part" data-part="deposit"><h3>Deposit</h3><div id="deposits">${depositHtml(s)}</div></div>`}${est && s.type !== 'consignment' ? '<div class="part row" style="align-items:center"><button class="btn primary" data-act="card-signed">Contract signed</button><span class="meta">Moves this to Projects, with everything carried over.</span></div>' : ''}`, est || lost || ['payout', 'paid'].includes(C.phaseOf(s)))}
    </div>`;
    const old = S.follow && S.follow.at && Date.now() - new Date(S.follow.at) > 300000;
    if (s.slackFile && s.stage !== 'paid' && (!S.follow || old)) followSlack();
    if (cardOpen.messages && !S.msgs) loadMessages();
    if (document.getElementById('est-out')) loadEstimate();
    if (document.getElementById('cg-on')) consignment().onAuction(S);
    loadPeople(); land();
  }
  function land() { if (!jump) return; const to = document.getElementById(jump); jump = ''; if (to) { if (to.tagName === 'DETAILS') to.open = true; to.scrollIntoView(); } }
  let jump = ''; // where to land on the page that opens next, so nobody has to scroll back to where they were
  app.addEventListener('click', e => { const j = e.target.closest('[data-jump]'); if (j) jump = j.dataset.jump; }, true);

  // ---------- the estimate behind a quote ----------
  // Cleanout costs: the questions, then the two older ones they replaced, which only show where they were answered and the new ones weren't.
  const CLEAN_COSTS = ['cleanPeople', 'cleanEach', 'dumpLoads', 'junkCost', 'cleanOther', 'haul', 'cleanHours'];
  const wrote = k => !!String(C.answerOf(S.data.Answers, k).note || '').trim();
  const cleanAsks = () => C.QUESTIONS.quote.filter(q => CLEAN_COSTS.includes(q[0]) && (q[0] === 'haul' ? wrote('haul') && !['dumpLoads', 'junkCost', 'cleanOther'].some(wrote) : q[0] === 'cleanHours' ? wrote('cleanHours') && !wrote('cleanPeople') && !wrote('cleanEach') : true));
  const EST_KEYS = ['lots', 'bigPieces', 'vehicle', 'needsSort', 'wantsCleanout', ...CLEAN_COSTS, 'highEnd', 'propertyType', 'crew', 'siteDays', 'siteHours'];
  const estAsks = () => { const clean = cleanAsks(); return C.QUESTIONS.quote.filter(q => !['estimate', 'costs'].includes(q[0]) && (!CLEAN_COSTS.includes(q[0]) || clean.includes(q))); };
  function estimateHtml() {
    const gap = q => { const a = ans(q[0]); return !a.answer && !String(a.note || '').trim() && !(q[0] === 'bigPieces' && highEnd().length) && !(CLEAN_COSTS.includes(q[0]) && !hasCleanout(S.data.Sales[0])); };
    const ask = estAsks().filter(gap), have = estAsks().filter(q => !gap(q)), done = C.answerOf(S.data.Answers, 'estimate');
    return `<section class="panel" id="estimate"><h2>Work out the quote</h2>${done.note ? `<p class="meta">${esc(done.note)}<br>${askStamp(done)}</p>` : ''}
      ${ask.length ? `<p class="meta">${have.length ? 'Still missing from the site visit. Skip what you don’t know.' : 'A few questions, or fill in the site visit form and these fill themselves in.'}</p>${askList(ask)}` : ''}
      <div id="est-out" aria-live="polite"></div>
      ${have.length ? inner('est-have', 'Change what this is based on', askList(have)) : ''}</section>`;
  }
  let estTurn = 0;
  async function loadEstimate() {
    const at = S, turn = ++estTurn, box = () => S === at && turn === estTurn && document.getElementById('est-out'); if (!box()) return;
    if (!at.est) box().innerHTML = '<p class="meta">Working it out…</p>';
    try { const e = await api('/estimate/' + at.id); if (box()) { at.est = e; drawEstimate(); } } catch (err) { if (box()) box().innerHTML = `<div class="badbox">${esc(err.message)}</div>`; }
  }
  const whole = n => (n < 0 ? '-$' : '$') + Math.abs(Math.round(n)).toLocaleString('en-US');
  const sameFee = x => S.data.Fees.find(f => x.kind === 'sort' ? f.kind === 'sort' : x.key === 'cleanout' ? C.isCleanoutFee(f) : f.kind === 'other' && String(f.label).trim().toLowerCase() === x.label.toLowerCase());
  // ----- the quote's lines. Trying numbers only changes S.trial, on this screen, until someone puts them on the quote. -----
  const E = window.Estimator, plainNum = v => { const n = parseFloat(String(v == null ? '' : v).replace(/[$,\s]/g, '')); return isFinite(n) && n > 0 ? n : 0; };
  const COSTS = ['photo', 'pickup', 'admin', 'clean', 'rate', 'travel', 'haul', 'sale']; // kept with the quote as "admin 10; travel 350"
  const savedCosts = () => Object.fromEntries(String(C.answerOf(S.data.Answers, 'costs').note || '').split(';').map(x => x.trim().split(' ')).filter(([k, v]) => COSTS.includes(k) && isFinite(Number(v)) && v !== undefined));
  const trial = () => (S.trial = S.trial || { fees: {}, costs: {} });
  const costOf = k => { const t = trial().costs, kept = savedCosts(); return k in t ? plainNum(t[k]) : k in kept ? Number(kept[k]) : k === 'sale' ? 0 : S.est.costs[k]; };
  const costTyped = k => k in trial().costs || k in savedCosts();
  const costLines = () => ({ costs: Object.fromEntries(Object.keys(S.est.costs).map(k => [k, costOf(k)])), sale: costOf('sale'), typed: { photo: costTyped('photo'), pickup: costTyped('pickup') } });
  // Every fee line: what's suggested, what's on the quote already, and what someone is trying.
  function feeRows() {
    const e = S.est, used = !!C.answerOf(S.data.Answers, 'estimate').note, had = Number(S.data.Sales[0].minFee) || 0;
    const make = (id, x, f, on, why) => { const sort = x.kind === 'sort', was = f ? { amount: sort ? M.sortRate(f) : Number(f.amount) || '', qty: Number(f.qty) || 1 } : { amount: x.amount || '', qty: x.qty || 1 }, t = trial().fees[id] || {}; return { id, sort, kind: x.kind, label: x.label, f, on: t.on === undefined ? on : t.on, amount: t.amount === undefined ? was.amount : t.amount, qty: t.qty === undefined ? was.qty : t.qty, why }; };
    const rows = e.fees.map(x => { const f = sameFee(x), sort = x.kind === 'sort', off = f && (sort ? Number(f.qty) !== x.qty || M.sortRate(f) !== x.amount : Number(f.amount) !== x.amount); return make(x.key, x, f, !used || !!f, off ? `On the quote now. We’d suggest ${sort ? `${x.qty} day${x.qty === 1 ? '' : 's'} at ${whole(x.amount)}` : whole(x.amount)}` : used && !f ? `${x.why}. Not on the quote` : x.why); });
    const min = make('min', { kind: 'min', label: 'Minimum service fee', amount: had || e.min }, null, used ? !!had : !!(had || e.min), e.min || had ? 'Only charged if commission and sorting come to less' : 'Not usual with a cleanout');
    const service = { key: 'service', kind: 'other', label: 'Service fee' }, on = sameFee(service);
    const extra = S.data.Fees.filter(f => f.agreed === 'yes' && ['other', 'sort'].includes(f.kind) && f !== on && !rows.some(r => r.f === f)).map(f => make('id:' + f.id, { kind: f.kind, label: f.label || 'Sorting fee' }, f, true, 'Already on the quote. Untick to take it off'));
    // The suggested service fee covers what the other suggested lines don't, so it holds still while someone tries numbers.
    const plain = r => ({ kind: r.kind, amount: r.f ? (r.sort ? M.sortRate(r.f) : r.f.amount) : (e.fees.find(x => x.key === r.id) || {}).amount, qty: r.f ? r.f.qty : (e.fees.find(x => x.key === r.id) || {}).qty });
    const need = on ? 0 : E.serviceNeeded(e.model, { fees: [...rows, ...extra].map(plain), min: had || e.min, costs: { ...e.costs, ...Object.fromEntries(Object.entries(savedCosts()).filter(([k]) => k !== 'sale').map(([k, v]) => [k, Number(v)])) }, sale: Number(savedCosts().sale) || 0 });
    return [...rows, min, make('service', { ...service, amount: need }, on, on ? true : !used && need > 0, need ? 'Covers what commission and the other fees don’t' : 'Anything extra to cover our costs'), ...extra];
  }
  const linesNow = rows => { const on = rows.filter(r => r.on); return { fees: on.filter(r => r.kind !== 'min').map(r => ({ kind: r.kind, amount: plainNum(r.amount), qty: plainNum(r.qty) })), min: plainNum((on.find(r => r.kind === 'min') || {}).amount), ...costLines() }; };
  const makes = n => n < -5 ? `<span class="short">We’re short ${whole(-n)}</span>` : `We make ${whole(Math.max(0, n))}`, gets = n => n < -5 ? `<span class="short">Client owes ${whole(-n)}</span>` : `Client gets ${whole(Math.max(0, n))}`;
  const inHours = [['photo', 'Photo day'], ['pickup', 'Pickup day'], ['admin', 'Admin time'], ['clean', 'Cleanout crew']];
  function estTop(rows) {
    const e = S.est, m = e.model, l = linesNow(rows), r = E.work(m, l), before = !l.costs.overhead, need = E.serviceNeeded(m, l), x = r[1], has = rows.find(q => q.id === 'service');
    const li = (t, n, minus) => `<li><span>${t}</span><b>${minus ? '−' : ''}${whole(n)}</b></li>`;
    return { top: `<div class="verdict">${esc(E.verdict(m, r, before))}</div>
      <div class="three">${['Slow sale', 'Expected', 'Strong sale'].map((t, i) => `<div class="${i === 1 ? 'mid' : ''}"><span class="label">${t}</span><b>${whole(r[i].hammer)}</b><span class="est-who">${makes(r[i].left)}</span><span class="est-who">${gets(r[i].client)}</span></div>`).join('')}</div>
      ${need ? `<div class="warnbox est-gap"><span>${has.on && plainNum(has.amount) ? `Raising the service fee to ${whole(plainNum(has.amount) + need)}` : `A ${whole(need)} service fee`} would cover our costs on an expected sale. The client would then ${x.client - need < -5 ? `owe ${whole(need - x.client)}` : `get ${whole(Math.max(0, x.client - need))}`}.</span><button type="button" class="btn small" data-act="est-cover" data-to="${(has.on ? plainNum(has.amount) : 0) + need}">Try it</button></div>` : ''}`,
      sum: `<div class="two"><div><b>What we make</b><ul class="items">${li('Commission', x.commission)}${li(`Buyer’s premium, ${m.premium}%`, x.premium)}${li('Fees', x.fees)}${li('Our costs', x.costs, 1)}${li(before ? 'We make, before overhead' : 'We make', x.left)}</ul></div>
        <div><b>What the client gets</b><ul class="items">${li('Sale total', x.hammer)}${li('Commission', x.commission, 1)}${li('Fees', x.fees, 1)}${li(x.client < 0 ? 'Client owes' : 'Client gets', Math.abs(x.client))}</ul></div></div><p class="meta">Commission is 50% of the first $10,000 and 35% above it.${x.topUp ? ` The minimum service fee adds ${whole(x.topUp)}.` : ''}</p>`,
      cost: k => whole(['photo', 'pickup', 'admin', 'clean'].includes(k) ? l.costs[k] * l.costs.rate : l.costs[k]), total: whole(x.costs) };
  }
  // Only the results change while someone types, so the box they're in stays put.
  function estLive() {
    const box = document.getElementById('est-out'), rows = feeRows(), o = estTop(rows); if (!box || !document.getElementById('est-top')) return;
    document.getElementById('est-top').innerHTML = o.top; document.getElementById('est-sum').innerHTML = o.sum; document.getElementById('est-total').textContent = o.total;
    box.querySelectorAll('[data-est-is]').forEach(x => { x.textContent = o.cost(x.dataset.estIs); });
    document.getElementById('est-reset').hidden = !tried();
  }
  const tried = () => !!(Object.keys(trial().fees).length || Object.keys(trial().costs).length);
  function drawEstimate() {
    const box = document.getElementById('est-out'), e = S.est; if (!box || !e) return;
    if (e.state === 'off') { box.innerHTML = '<div class="warnbox">The past sales behind the estimate aren’t loaded yet, so it can’t suggest a price. You can still type the quote in below.</div>'; const hand = document.querySelector('[data-fold=by-hand]'); if (hand) hand.open = true; return; }
    if (e.state === 'lots') { box.innerHTML = '<p class="empty">Add about how many lots, and a suggested quote shows up here.</p>'; return; }
    const m = e.model, rows = feeRows(), o = estTop(rows), c = costLines().costs;
    const feeLine = r => `<li><label class="tick"><input type="checkbox" data-est-fee="${esc(r.id)}" ${r.on ? 'checked' : ''}> <span><b>${esc(r.label)}</b><span class="meta">${esc(r.why)}</span></span></label><span class="est-amt">${r.sort ? `Days <input type="text" inputmode="numeric" data-est-amt="${esc(r.id)}" aria-label="${esc(r.label)} days" value="${esc(r.qty)}"><span class="est-day">$<input type="text" inputmode="numeric" data-est-rate="${esc(r.id)}" aria-label="${esc(r.label)} per day" value="${esc(r.amount)}"> a day</span>` : `$<input type="text" inputmode="numeric" data-est-amt="${esc(r.id)}" aria-label="${esc(r.label)} amount" value="${esc(r.amount)}">`}</span></li>`;
    const why = { photo: costTyped('photo') ? 'Changed on this quote' : m.planned ? m.plan : m.split ? 'Average from past jobs. Fill in people, days and hours on the site visit form to use your plan' : '', pickup: costTyped('pickup') ? 'Changed on this quote' : 'Average from past jobs this size', admin: 'Catalog edits, posting, customer service, invoices and pickup supplies', clean: costTyped('clean') ? 'Changed on this quote' : m.cleanSays || 'Everyone added together', rate: 'Per person, payroll taxes included', travel: 'Average for a job', haul: costTyped('haul') ? 'Changed on this quote' : m.haulSays || 'For the cleanout' };
    const costLine = (k, name, hours) => `<li><label for="est-c-${k}"><b>${name}</b><span class="meta">${esc(why[k])}</span></label><span class="est-amt">${hours ? '' : '$'}<input type="text" inputmode="decimal" id="est-c-${k}" data-est-cost="${k}" value="${esc(c[k] || '')}" placeholder="0">${hours ? ` hours<span class="est-day" data-est-is="${k}">${o.cost(k)}</span>` : k === 'rate' ? ' an hour' : ''}</span></li>`;
    box.innerHTML = `<div id="est-top">${o.top}</div>
      <p class="meta">These are guesses from about ${Math.round(m.lots[1])} lots. Past guesses were often off by about a third, so use this to set the price, not to decide on its own.</p>
      ${e.warnings.map(w => `<div class="warnbox" style="margin-bottom:8px">${esc(w)}</div>`).join('')}
      ${e.assumed.length ? `<p class="meta">${e.assumed.map(x => esc(x) + '.').join(' ')}</p>` : ''}
      <p class="meta"><b>Try any number below.</b> Nothing changes on the quote until you press the button. <button type="button" class="btn small link" id="est-reset" data-act="est-reset" ${tried() ? '' : 'hidden'}>Undo what I tried</button></p>
      <ul class="items est-fees"><li><label for="est-c-sale"><b>Expected sale total</b><span class="meta">${costTyped('sale') ? 'Changed on this quote' : 'From the most similar past sales'}. Slow and strong move with it</span></label><span class="est-amt">$<input type="text" inputmode="numeric" id="est-c-sale" data-est-cost="sale" value="${esc(costOf('sale') || Math.round((m.normal[1] + m.car[1]) / 10) * 10)}"></span></li></ul>
      <h3>What the client pays</h3><p class="meta">Commission, plus what’s ticked here.</p>
      <ul class="items est-fees">${rows.map(feeLine).join('')}</ul>
      <h3>What it costs us: <span id="est-total">${o.total}</span></h3>
      <ul class="items est-fees">${inHours.filter(([k]) => (k !== 'pickup' || m.split) && (k !== 'clean' || m.cleanout)).map(([k, n]) => costLine(k, k === 'photo' && !m.split ? 'Photo and pickup days' : n, true)).join('')}${costLine('rate', 'Crew pay')}${costLine('travel', 'Travel and supplies')}${m.cleanout ? costLine('haul', 'Hauling, dump and other') : ''}
        <li><label for="overhead"><b>Overhead for one auction</b><span class="meta">Rent, software and insurance, split across your auctions. Leave out admin hours and any pay already covered by the crew pay above, so nothing is counted twice.${e.overheadBy ? ` ${e.costs.overhead ? 'Set' : 'Cleared'} by ${esc(e.overheadBy)}, ${fmtShort(e.overheadAt)}.` : ''}</span></label><span class="est-amt">$<input type="text" id="overhead" data-est-cost="overhead" inputmode="decimal" value="${esc(c.overhead || '')}" placeholder="Blank"><span class="est-day"><button type="button" class="btn small" data-act="overhead-save">Save for all quotes</button></span></span></li></ul>
      <button class="btn primary" data-act="est-use" style="min-height:48px">Put these on the quote</button>
      ${inner('est-math', 'How the expected sale adds up', `<div id="est-sum">${o.sum}</div>`)}
      ${inner('est-like', `Similar past auctions, out of ${e.basis}`, `<ul class="items">${e.similar.map(p => `<li><span>${esc(p.town)}, ${esc(p.month)}<span class="meta" style="display:block">${esc(p.lots)} lots${p.notes ? '. ' + esc(p.notes) : ''}</span></span><b>${whole(p.hammer)}</b></li>`).join('')}</ul>`)}`;
  }
  async function useEstimate(btn) {
    const at = S, rows = feeRows(), l = linesNow(rows), r = E.work(S.est.model, l), fresh = { status: 'open', waiveReason: '', decidedBy: '', decidedAt: '' };
    const bad = rows.find(x => x.on && !(plainNum(x.amount) && (!x.sort || plainNum(x.qty))));
    if (bad) { document.querySelector(`[data-est-${bad.sort && plainNum(bad.qty) ? 'rate' : 'amt'}="${CSS.escape(bad.id)}"]`).focus(); return toast(bad.sort && plainNum(bad.qty) ? 'Enter the sorting fee per day, or untick it.' : 'Enter an amount, or untick that fee.', true); }
    const put = [], gone = [], min = rows.find(x => x.kind === 'min'), minFee = min.on ? String(plainNum(min.amount)) : '';
    rows.filter(x => x.kind !== 'min').forEach((x, i) => {
      if (!x.on) { if (x.f) gone.push(x.f.id); return; }
      const v = { amount: String(plainNum(x.amount)), ...(x.sort ? { qty: String(plainNum(x.qty)) } : {}) };
      if (!x.f) put.push({ id: `${at.id}-${Date.now().toString(36)}e${i}`, payeeKey: 'CLIENT', kind: x.kind, label: x.label, addedBy: me.name, addedAt: nowIso(), auctionId: at.id, agreed: 'yes', ...v, ...fresh });
      else put.push({ id: x.f.id, auctionId: at.id, agreed: 'yes', ...v, ...((x.sort ? M.sortRate(x.f) === Number(v.amount) && Number(x.f.qty) === Number(v.qty) : Number(x.f.amount) === Number(v.amount)) ? {} : fresh) });
    });
    const kept = COSTS.filter(k => costTyped(k) && (k === 'sale' ? costOf(k) : costOf(k) !== at.est.costs[k])).map(k => `${k} ${costOf(k)}`).join('; ');
    btn.disabled = true; btn.textContent = 'Saving…';
    try {
      if (put.length) await save('Fees', put);
      put.forEach(x => { const old = at.data.Fees.find(f => f.id === x.id); old ? Object.assign(old, x) : at.data.Fees.push(x); });
      for (const id of gone) { await api('/remove', { tab: 'Fees', row: { id } }); at.data.Fees = at.data.Fees.filter(x => x.id !== id); }
      await save('Sales', [{ auctionId: at.id, minFee }]); at.data.Sales[0].minFee = minFee; at.trial = null;
      if (S !== at) return;
      saveAnswer('costs', { note: kept });
      saveAnswer('estimate', { note: `Estimated ${whole(r[0].hammer)} to ${whole(r[2].hammer)}, expected ${whole(r[1].hammer)}, from about ${Math.round(at.est.model.lots[1])} lots.` });
      cardOpen['card-fees'] = true; jump = 'card-fees'; toast('On the quote.'); rerender();
    } catch (err) { btn.disabled = false; btn.textContent = 'Put these on the quote'; toast(err.message, true); }
  }
  app.addEventListener('input', e => {
    const d = e.target.dataset, t = e.target; if (!t.closest('#est-out')) return;
    if (d.estCost) trial().costs[d.estCost] = t.value;
    else if (d.estFee || d.estAmt || d.estRate) {
      const id = d.estFee || d.estAmt || d.estRate, x = trial().fees[id] = trial().fees[id] || {}, tick = app.querySelector(`[data-est-fee="${CSS.escape(id)}"]`);
      if (d.estFee) x.on = t.checked; else { x[d.estAmt && app.querySelector(`[data-est-rate="${CSS.escape(id)}"]`) ? 'qty' : 'amount'] = t.value; if (plainNum(t.value) && !tick.checked) { tick.checked = true; x.on = true; } }
    } else return;
    estLive();
  });
  app.addEventListener('click', e => {
    const go = e.target.closest('[data-act=est-use]'), cover = e.target.closest('[data-act=est-cover]');
    if (go) useEstimate(go);
    else if (cover) { trial().fees.service = { on: true, amount: cover.dataset.to }; drawEstimate(); }
    else if (e.target.closest('[data-act=est-reset]')) { S.trial = null; drawEstimate(); }
  });
  // One bar for the whole job. It turns red, and says why, when something is holding the project up.
  function progressHtml(s) {
    if (s.stage === 'lost') return '';
    const cons = s.type === 'consignment', now = C.stepOf(s), steps = cons ? ['planning', 'live', 'pickup', 'payout'] : Object.keys(C.STEPS).filter(k => k !== 'cleanout' || hasCleanout(s)), at = Math.max(0, steps.indexOf(now)), paid = s.stage === 'paid', why = C.stalled(s);
    return `<div class="bar-row ${why ? 'stuck' : ''}"><div class="track-bar" aria-hidden="true">${steps.map((k, i) => `<i class="${paid || i < at ? 'on' : i === at ? 'now' : ''}"></i>`).join('')}</div>
      <div class="meta">Now: <b id="card-now">${esc(cons && ['planning', 'photos', 'catalog'].includes(now) && !paid ? 'Getting ready' : stepText(s))}</b>${why ? ` <span class="why">Stalled. ${esc(why)}.</span>` : ''}${C.auctionOver(s) && isPresale(s) ? ` <a class="btn small" href="#sale/${esc(S.id)}">Choose the auction</a>` : ''}</div></div>`;
  }
  const inner = (k, title, body) => `<details class="inner" data-fold="${k}" ${cardOpen[k] ? 'open' : ''}><summary>${title}</summary><div>${body}</div></details>`;
  const stage = (k, title, body, open) => `<details class="panel fold" id="${k}" data-fold="${k}" ${(cardOpen[k] === undefined ? open : cardOpen[k]) ? 'open' : ''}><summary>${title}</summary><div>${body}</div></details>`;
  const askStamp = a => a.addedAt ? `${esc(a.addedBy)}, ${stampAt(a.addedAt)}` : '';
  // Saves each answer as soon as you leave the box, so nothing is lost on a phone in someone's driveway.
  // The cleanout and the lot count are also project details, so those win over an older answer.
  function ans(k) {
    const a = C.answerOf(S.data.Answers, k), s = S.data.Sales[0];
    if (k === 'wantsCleanout') return { ...a, answer: hasCleanout(s) ? 'yes' : a.answer === 'no' ? 'no' : '' };
    if (k === 'lots') return { ...a, note: s.stage === 'estimate' && s.estLots ? String(s.estLots) : a.note || String(s.estLots || '') };
    return a;
  }
  function askOne([k, q, hint, kind, help], label) {
    const a = ans(k), name = label || q, stamp = `<div class="meta" data-ask-stamp>${askStamp(a)}</div>`;
    if (hint === 'date') return `<div class="ask" data-ask="${k}"><b id="lab-${k}">${name}</b><div class="row" style="align-items:center"><input type="date" aria-labelledby="lab-${k}" value="${esc(a.note)}">${k === 'visitDate' ? '<button type="button" class="btn small" data-today>Today</button>' : ''}</div>${stamp}</div>`;
    if (hint === 'number' || hint === 'money') return `<div class="ask" data-ask="${k}" ${CLEAN_COSTS.includes(k) ? 'data-clean' : ''} ${CLEAN_COSTS.includes(k) && !hasCleanout(S.data.Sales[0]) ? 'hidden' : ''}><b id="lab-${k}">${name}</b><div class="row" style="align-items:center">${hint === 'money' ? '$' : ''}<input type="text" inputmode="numeric" data-number aria-labelledby="lab-${k}" value="${esc(a.note)}" style="width:140px"></div>${stamp}</div>`;
    if (Array.isArray(kind)) return `<div class="ask" data-ask="${k}" role="group" aria-label="${name}"><b>${name}</b>${help ? `<span class="meta">${help}</span>` : ''}${k === 'wu2-remaining' && /^\d+$/.test(S.id) ? `<a class="btn small" style="justify-self:start" href="#pickup/${esc(S.id)}">Look up items</a>` : ''}${tapsHtml(kind, a)}${hint ? `<textarea rows="2" data-when="no" aria-label="${name} ${hint}" placeholder="${hint}" ${a.answer === 'no' || a.note ? '' : 'hidden'}>${esc(a.note)}</textarea>` : ''}${stamp}</div>`;
    return `<div class="ask" data-ask="${k}">${kind ? `<fieldset><legend>${name}</legend><div class="yn">${['yes', 'no'].map(v => `<label><input type="radio" name="ask-${k}" value="${v}" ${a.answer === v ? 'checked' : ''}><span>${v === 'yes' ? 'Yes' : 'No'}</span></label>`).join('')}</div></fieldset>` : `<b id="lab-${k}">${name}</b>`}
        <textarea rows="2" ${kind ? `aria-label="${name} Details"` : `aria-labelledby="lab-${k}"`} placeholder="${hint}" ${kind && a.answer !== 'yes' && !a.note ? 'hidden' : ''}>${esc(a.note)}</textarea>${tipBox(k, a.note)}${stamp}</div>`;
  }
  // Buyers read about getting in and out on the invoice and on the website, not here.
  const tipHtml = (k, note) => C.accessNote(k, note) ? 'If buyers need to know this, add it to the pickup notes on the invoice and the website (Pickups tab).'
    : k === 'scope' && String(note || '').trim() && formOpen === '' ? 'This is sent for review. If the client took items out, <button type="button" class="btn small link" data-scope-fee>add a removal fee</button>.' : '';
  const tipBox = (k, note) => ['levels', 'driveway', 'condition', 'basement', 'photoNotes', 'property', 'scope'].includes(k) ? `<div class="warnbox" data-tip ${tipHtml(k, note) ? '' : 'hidden'}>${tipHtml(k, note)}</div>` : '';
  const tapsHtml = (list, a) => `<div class="taps">${list.map(([v, label]) => `<button type="button" data-pick="${v}" aria-pressed="${a.answer === v}">${label}</button>`).join('')}</div>`;
  const askList = (list, label) => `<div class="asks">${list.map(q => askOne(q, label)).join('')}</div>`;
  const askHtml = group => `<div class="asks">${C.QUESTIONS[group].map(q => askOne(q)).join('')}</div>`;
  const strategy = () => { const t = C.QUESTIONS.profile[0][3].find(x => x[0] === C.answerOf(S.data.Answers, 'propertyType').answer); return t && t[2] ? `<b>Strategy:</b> ${t[2]}` : ''; };
  const profileHtml = () => `<div class="picks">${C.QUESTIONS.profile.map(([k, q, , list]) => { const a = C.answerOf(S.data.Answers, k);
    return `<div data-ask="${k}" role="group" aria-label="${q}"><b>${q}</b>${tapsHtml(list, a)}${k === 'propertyType' ? `<p class="plan" aria-live="polite" id="strategy">${strategy()}</p><textarea rows="2" id="type-other" data-when="other" aria-label="Describe the property" placeholder="Describe the property in a few words" ${a.answer === 'other' ? '' : 'hidden'}>${esc(a.note)}</textarea>` : ''}<div class="meta" data-ask-stamp>${askStamp(a)}</div></div>`; }).join('')}</div>`;
  const planTitle = () => { const p = C.picked(S.data.Answers); return `Planning notes${p.length ? ` <span class="meta">${esc(p.map(x => x.length > 60 ? x.slice(0, 57).trim() + '…' : x).join(', '))}</span>` : ''}`; };
  function afterHtml(typed) {
    const u = String(typed === undefined ? C.answerOf(S.data.Answers, 'cleanoutAfter').note || '' : typed).trim(), ok = /^https:\/\/\S+$/i.test(u);
    return ok ? `<a class="btn small" href="${esc(u)}" target="_blank" rel="noopener">Open the after photos</a>` : `<span class="meta">${u ? 'That isn’t a full link yet. It needs to start with https://' : 'Videos are too big to keep here, so put them in the shared folder and paste the link.'}</span>`;
  }
  app.addEventListener('input', e => { const b = e.target.closest('[data-ask="cleanoutAfter"]'), to = document.getElementById('after-open'); if (b && to) to.innerHTML = afterHtml(e.target.value); });
  app.addEventListener('click', e => { if (!e.target.closest('[data-go-scope]')) return; const to = document.getElementById('scope'), fold = to && to.closest('details'); if (fold) fold.open = true; if (to) { to.scrollIntoView({ behavior: 'smooth', block: 'center' }); const t = to.querySelector('textarea'); if (t) t.focus({ preventScroll: true }); } });
  function cleanStageHtml(s) {
    const over = C.phaseOf(s) === 'cleanout', fee = C.feeLines(S.result).filter(f => f.row && C.isCleanoutFee(f.row));
    return `<div class="row" style="align-items:end"><label class="field" for="cl-day">Cleanout day<input type="date" id="cl-day" value="${esc(cleanoutDay(s))}"></label>
        <span class="meta">${fee.length ? `Fee: ${fee.map(f => f.status === 'waived' ? 'waived' : money(f.amount)).join(', ')}.` : 'No cleanout fee entered yet. Add it under “Contract and fees” below.'}</span></div>
      <div style="margin-top:14px">${walkHtml('walkcleanout')}</div>${askHtml('cleanout')}
      <div class="part">${askHtml('cleanoutafter')}<div class="row" id="after-open" style="margin-top:8px">${afterHtml()}</div></div>
      ${s.stage === 'paid' ? '' : `<form id="extra-form" class="row" style="margin-top:12px"><label class="field" for="cl-extra">Extra cost to charge the client ($)<input type="number" id="cl-extra" min="0.01" step="0.01" required style="width:140px"></label><label class="field" for="cl-what" style="flex:1;min-width:160px">What for<input type="text" id="cl-what" placeholder="e.g. Second truck"></label><button class="btn" type="submit">Add to fees</button></form>`}
      <div class="row" style="margin-top:12px;align-items:center">${s.cleanoutDoneAt ? `<span class="chip ok">Finished</span><span class="meta">Marked by ${esc(s.cleanoutDoneBy)}, ${stampAt(s.cleanoutDoneAt)}</span>${s.stage === 'paid' ? '' : '<button class="btn small link" data-act="cleanout-undo">Not finished after all</button>'}`
        : `<button class="btn ${over ? 'primary' : ''}" data-act="cleanout-done">Cleanout finished</button><span class="meta">${over ? 'Moves this project to payout.' : 'After the auction closes, the project waits here until this is marked.'}</span>`}
        ${s.cleanoutDoneAt ? '' : '<button class="btn small link" data-act="remove-cleanout">No cleanout after all</button>'}</div>`;
  }
  // Closed until payout, so the line itself says when something in there is waiting.
  function feesTitle(s, quote) {
    const waiting = S.result.payees.flatMap(p => p.deposits).some(d => d.status === 'waiting'), says = [!quote && s.type !== 'consignment' && !s.feesConfirmedAt && 'agreed fees not entered yet', waiting && 'deposit not received yet'].filter(Boolean).join(', ');
    return `${quote ? 'What we quoted' : 'Contract and fees'}${says ? ` <span class="meta">${says[0].toUpperCase() + says.slice(1)}</span>` : ''}`;
  }
  const openFees = () => { cardOpen['card-fees'] = true; const d = document.getElementById('card-fees'); d.open = true; d.scrollIntoView({ behavior: 'smooth' }); };
  // Every tap and every word is kept on this device first, then sent. So a dead spot in a basement, or the iPad closing the
  // page while someone takes photos, loses nothing. What hasn't been sent goes out under the name of whoever wrote it.
  const PENDING = 'bna_payout_unsent';
  let pending = {}, sendTimer = 0, sending = false, sendTrouble = false;
  try { pending = JSON.parse(localStorage.getItem(PENDING)) || {}; } catch (e) {}
  const keepPending = () => { try { localStorage.setItem(PENDING, JSON.stringify(Object.fromEntries(Object.entries(pending).filter(([, p]) => !C.hasCode(p.note)).map(([k, { was, ...p }]) => [k, p])))); } catch (e) {} };
  const myPending = () => Object.values(pending).filter(p => me && p.by === me.name);
  const putAnswer = (id, k, row) => { if (S && S.id === id) S.data.Answers = [...S.data.Answers.filter(a => a.key !== k), ...(row ? [row] : [])]; };
  const stampBox = (id, k, text) => { const b = S && S.id === id && document.querySelector(`[data-ask="${k}"] [data-ask-stamp]`); if (b) b.textContent = text; };
  function unsent() { myPending().filter(p => p.auctionId === S.id).forEach(p => { p.was = p.was || C.answerOf(S.data.Answers, p.key); putAnswer(S.id, p.key, { ...p.was, key: p.key, answer: p.answer, note: p.note }); }); if (myPending().length) sendSoon(0); }
  const saveLine = () => Saved.now();
  function sendSoon(ms) { clearTimeout(sendTimer); sendTimer = setTimeout(sendAnswers, ms); }
  function saveAnswer(k, change, wait) {
    if (!S) return; // the page is closing, and every keystroke was already kept
    const old = ans(k), next = { answer: old.answer || '', note: old.note || '', ...change }, id = S.id + '|' + k;
    if (next.answer === (old.answer || '') && next.note.trim() === (old.note || '').trim()) { if (pending[id] && !wait) sendSoon(0); return; }
    pending[id] = { auctionId: S.id, key: k, ...next, by: me.name, was: (pending[id] || {}).was || old };
    putAnswer(S.id, k, { ...old, key: k, ...next }); keepPending(); saveLine();
    const tip = document.querySelector(`[data-ask="${k}"] [data-tip]`); if (tip && tip.hidden === !!tipHtml(k, next.note)) { tip.innerHTML = tipHtml(k, next.note); tip.hidden = !tip.innerHTML; }
    if (k === 'wantsCleanout') { S.data.Sales[0].cleanout = next.answer === 'yes' ? 'yes' : ''; document.querySelectorAll('[data-clean]').forEach(x => { x.hidden = next.answer !== 'yes'; }); }
    if (k === 'lots' && S.data.Sales[0].stage === 'estimate') S.data.Sales[0].estLots = next.note.replace(/[^\d]/g, '');
    if (!wait) stampBox(S.id, k, 'Saving…');
    sendSoon(wait || 0);
  }
  async function sendAnswers() {
    const mine = myPending(); if (sending || !session || !mine.length) return;
    const id = mine[0].auctionId, batch = mine.filter(p => p.auctionId === id).slice(0, 100), slot = p => id + '|' + p.key, still = p => pending[slot(p)] === p;
    sending = true;
    try {
      const { saved, refused, sale } = await api('/answer', { auctionId: id, answers: batch.map(({ key, answer, note }) => ({ key, answer, note })) });
      sendTrouble = false;
      if (sale && S && S.id === id && !batch.some(p => !still(p) && ['lots', 'wantsCleanout'].includes(p.key))) Object.assign(S.data.Sales[0], sale);
      if (S && S.id === id && saved.some(r => EST_KEYS.includes(r.key))) loadEstimate();
      batch.forEach(p => {
        const row = saved.find(r => r.key === p.key), no = refused.find(r => r.key === p.key);
        if (row && still(p)) { delete pending[slot(p)]; putAnswer(id, p.key, row); stampBox(id, p.key, `Saved. ${row.addedBy}, ${stampAt(row.addedAt)}`); }
        else if (row) pending[slot(p)].was = row;
        else if (no && still(p)) { delete pending[slot(p)]; putAnswer(id, p.key, p.was && p.was.key ? p.was : null); stampBox(id, p.key, 'Not saved. Your words are still in the box.'); toast(no.error, true); }
      });
    } catch (err) {
      if (err.status >= 400 && err.status < 500 && err.status !== 401 && err.status !== 429) {
        batch.filter(still).forEach(p => { delete pending[slot(p)]; putAnswer(id, p.key, p.was && p.was.key ? p.was : null); stampBox(id, p.key, 'Not saved. Your words are still in the box.'); }); toast(err.message, true);
      } else { sendTrouble = true; batch.forEach(p => stampBox(id, p.key, 'Not sent yet. It’s kept on this device.')); }
    }
    sending = false; keepPending(); saveLine();
    if (myPending().length) sendSoon(sendTrouble ? 15000 : 0);
    if (FORMS.includes(formOpen)) walkLine();
  }
  window.addEventListener('online', () => sendSoon(0));
  document.addEventListener('visibilitychange', () => { if (myPending().length) sendSoon(0); });
  app.addEventListener('input', e => {
    const box = e.target.closest('[data-ask]');
    if (box && (e.target.matches('textarea') || e.target.matches('[data-room-name],[data-number]'))) saveAnswer(box.dataset.ask, { note: e.target.value }, 1500);
    if (box && formOpen === 'walkphoto') walkLine();
  });

  // ---------- filled in on site: the site visit form and the end-of-day walkthroughs ----------
  const highEnd = () => C.itemList(C.answerOf(S.data.Answers, 'highEnd').note);
  const itemsHtml = () => highEnd().map((x, i) => `<li><span>${esc(x)}</span><button type="button" class="btn small link" data-item-off="${i}" aria-label="Remove ${esc(x)}">Remove</button></li>`).join('');
  let formOpen = '';
  async function renderForm(kind, id) {
    formOpen = '';
    if (!S || S.id !== String(id)) { loading('Opening the form…'); try { await loadSale(id); } catch (e) { return fail(e); } }
    formOpen = kind;
    const s = S.data.Sales[0], Q = C.QUESTIONS, find = k => C.ASKED[k], A = S.data.Answers;
    const part = (title, body, sub) => `<section class="panel"><h2>${title}</h2>${sub ? `<p class="meta">${sub}</p>` : ''}${body}</section>`, asks = list => `<div class="asks">${list.join('')}</div>`;
    const room = ([k, t, hint, list]) => { const a = C.answerOf(A, k); return `<div class="room" data-ask="${k}" role="group" aria-label="${t}">${hint ? `<input type="text" data-room-name aria-label="${hint}" placeholder="${hint}" value="${esc(a.note)}">` : `<b>${t}</b>`}${tapsHtml(list, a)}${hint ? '' : `<input type="text" class="room-note" data-room-name aria-label="${t}: notable items or notes" placeholder="Notable items or notes" value="${esc(a.note)}">`}</div>`; };
    const visit = () => part('The property', `${asks([askOne(find('visitDate'))])}${profileHtml()}`)
      + part('Value', asks([askOne(find('valueLevel')), askOne(find('bigPieces')), `<div class="ask" data-ask="highEnd"><b id="lab-highEnd">Key items</b><span class="meta">Name each one, so we know if it’s removed later.</span><ul class="items">${itemsHtml()}</ul>
          <div class="row"><input type="text" id="item-new" aria-labelledby="lab-highEnd" placeholder="${find('highEnd')[2]}" maxlength="200"><button type="button" class="btn" data-item-add>Add</button></div><div class="meta" data-ask-stamp>${askStamp(C.answerOf(A, 'highEnd'))}</div></div>`, askOne(find('vehicle'))]))
      + part('Rooms', `<div class="rooms">${Q.rooms.filter(q => !/^room-other[4-8]/.test(q[0]) || C.answerOf(A, q[0]).note).map(room).join('')}</div>${asks([askOne(find('lots'))])}`, 'How much is in each one. Packed means it needs heavy sorting. Skip any the home doesn’t have.')
      + part('Getting in and working there', asks([askOne(find('needsSort')), askOne(find('condition')), askOne(find('lighting'), 'Lighting concerns'), askOne(find('driveway'), 'Any driveway access or pickup problems?')]))
      + part('Cleanout', `${asks([askOne(find('wantsCleanout'))])}<div data-clean ${hasCleanout(s) ? '' : 'hidden'}>${asks([askOne(find('cleanoutScope'))])}</div>${asks(cleanAsks().map(q => askOne(q)))}`)
      + part('Team and time', asks(planAsks()))
      + part('Dates discussed', `<div class="pair">${askOne(find('talkPhotos'))}${askOne(find('talkPickup'))}</div>`, 'Just what you talked about. The real dates still come from Slack.')
      + part('Additional comments', asks([askOne(find('visitNotes'), 'Comments')]));
    const w = C.WALKS[kind], day = kind === 'walkphoto' ? C.dayOf(s.photoDate) : kind === 'walkcleanout' ? cleanoutDay(s) : C.pickupDay(s);
    const back = kind === 'walkpickup' && fromPickup === S.id;
    const walk = () => `${w.example ? '<div class="warnbox"><b>Example list.</b> These items are placeholders until the real checklist goes in.</div>' : ''}${highEnd().length ? `<section class="panel"><h2>Key items from the site visit</h2><ul class="items">${highEnd().map(x => `<li>${esc(x)}</li>`).join('')}</ul></section>` : ''}
      <section class="panel">${w.lead ? `<h2>${w.lead}</h2>` : ''}${askHtml(kind)}</section><div class="panel" id="walk-end" role="status"></div>`;
    const photo = () => part('During the day', asks([askOne(find('pd-plan')), askOne(find('pd-sort')), askOne(find('pd-progress'))]))
      + `<section class="panel"><h2>Photo Day Final Walkthrough</h2><p>A room is finished when all eligible lots have been photographed, the space has been returned to an orderly condition, and the final walkthrough has been completed. This verifies that all items have been photographed and nothing was missed.</p>
        <details class="inner" ${Q.photocheck.every(q => C.answerOf(A, q[0]).answer === 'done') ? '' : 'open'}><summary>What to check in every room</summary><div>${C.ROOM_DONE.map(([t, list, k]) => `<h3>${t}</h3><ul class="checks">${list.map(x => `<li>${x}</li>`).join('')}</ul>
          <div class="reviewed" data-ask="${k}"><label class="tick"><input type="checkbox" data-reviewed ${C.answerOf(A, k).answer === 'done' ? 'checked' : ''}> <b>Yes, I reviewed these items</b></label><div class="meta" data-ask-stamp>${askStamp(C.answerOf(A, k))}</div></div>`).join('')}</div></details>
        ${highEnd().length ? `<h3>Key items to account for</h3><ul class="items">${highEnd().map(x => `<li>${esc(x)}</li>`).join('')}</ul>` : ''}<div id="pd-rooms">${photoRoomsHtml()}</div></section>`
      + part('Before you leave', askHtml('photoleave')) + `<section class="panel" data-ask="pd-notes"><h2 id="lab-pd-notes">Exceptions and Follow-up</h2><textarea rows="5" aria-labelledby="lab-pd-notes">${esc(C.answerOf(A, 'pd-notes').note)}</textarea><div class="meta" data-ask-stamp>${askStamp(C.answerOf(A, 'pd-notes'))}</div></section>`
      + '<div class="panel" id="walk-end" role="status"></div>';
    app.innerHTML = nav() + `<div class="wrap form-page"><div><a href="${back ? '#pickup/' : '#card/'}${esc(S.id)}" class="meta">← Back to ${back ? 'pickup' : 'the project'}</a><h1>${w ? w.title : 'Site visit'}</h1><div class="sub">${esc([s.clientName, s.address || s.name, w && C.isDay(day) ? weekday(day) : '', w && C.leadOf(s, A, kind) ? `${kind === 'walkphoto' ? 'Project' : 'Pickup'} manager: ${C.leadOf(s, A, kind)}` : ''].filter(Boolean).join(', '))}</div></div>
      ${kind === 'walkphoto' ? photo() : w ? walk() : visit()}<div class="row">${back ? `<a class="btn primary" href="#pickup/${esc(S.id)}">Done</a>` : w ? `<a class="btn primary" href="#card/${esc(S.id)}" data-jump="${{ walkphoto: 'house', walkcleanout: 'cleanout' }[kind] || 'pickup'}">Done</a>` : s.stage === 'estimate' ? `<a class="btn primary" href="#card/${esc(S.id)}" data-jump="estimate">Next: work out the quote</a><a class="btn" href="#card/${esc(S.id)}">Done for now</a>` : `<a class="btn primary" href="#card/${esc(S.id)}" data-jump="planning">Done</a>`}</div></div>`;
    saveLine(); walkLine();
    const y = String(store.get('bna_form_at') || '').split('|'); if (y[0] === location.hash) window.scrollTo(0, Number(y[1]) || 0);
  }
  // Coming back from the camera, even if the iPad closed the page, lands in the same spot.
  window.addEventListener('scroll', () => { if (FORMS.includes(formOpen) && document.querySelector('.form-page')) store.set('bna_form_at', location.hash + '|' + Math.round(scrollY)); }, { passive: true });
  const isLate = day => C.isDay(day) && (day < today() || (day === today() && easternHour() >= DUE_HOUR));
  const photoLast = s => { const a = C.dayOf(s.photoDate), b = C.dayOf(s.photoEnd); return C.isDay(b) && b > a ? b : a; };
  const walkSays = w => w.done ? `Finished by ${esc(w.by || (me && me.name))}${w.at ? `, ${stampAt(w.at)}` : ''}${w.notDone ? `. ${w.notDone} marked not done` : ''}` : w.ready ? 'Everything is checked. It still needs a sign-off' : w.started ? `Not finished. ${w.left} of ${w.total} ${w.open ? 'left to do' : 'not checked'}` : 'Not started';
  function walkLine() { const el = document.getElementById('walk-end'); if (el && S) { const w = C.walkState(S.data.Answers, formOpen); el.innerHTML = `<b>${walkSays(w)}</b>${formOpen === 'walkphoto' ? signHtml(w) : ''}`; } }
  // The end of the photo day checklist: what's still open, what wasn't done, and one sign-off that only works when nothing is open.
  const signHtml = w => `${w.missed.length ? `<ul class="checks">${w.missed.map(x => `<li>Not done: ${esc(x.name)}${x.a.note ? `. ${esc(x.a.note)}` : ''}</li>`).join('')}</ul>` : ''}${w.left ? `<div class="open-list">${w.open.slice(0, 6).map(x => `<button type="button" class="btn small" data-go-ask="${x.key}">${esc(x.name.replace(/^[\d:]+ [AP]M: /, '').slice(0, 44))}${x.name.length > 58 ? '…' : ''}: ${x.open}</button>`).join('')}${w.left > 6 ? `<span class="meta">and ${w.left - 6} more</span>` : ''}</div>` : ''}
    ${w.done ? '' : `<div class="row" style="align-items:center;margin-top:12px" data-ask="pd-sign"><button type="button" class="btn primary" data-sign ${w.left ? 'aria-disabled="true"' : ''}>Sign off on photo day</button><span class="meta" data-ask-stamp>${w.left ? 'Opens up when everything above has an answer.' : 'Puts your name and the time on it.'}</span></div>`}`;
  let extra = []; // photographers typed in on this page
  const teamNames = () => { const at = k => C.answerOf(S.data.Answers, k).note; return [...new Set([at('siteManager'), ...String(at('siteTeam') || '').split(/[,;\n]| and /), ...C.QUESTIONS.rooms.flatMap(q => C.namesIn(at('pw-' + q[0]))), ...extra].map(x => String(x || '').trim()).filter(x => x && x.length < 40))]; };
  const drawRooms = () => { document.getElementById('pd-rooms').innerHTML = photoRoomsHtml(); walkLine(); };
  // Who photographed a room: a dropdown where several people can be ticked. The names fill in when it opens, so one added on another room is there too.
  const whoSays = key => C.namesIn(C.answerOf(S.data.Answers, 'pw-' + key).note).join(', ') || 'Photographers';
  function whoList(key) {
    const on = C.namesIn(C.answerOf(S.data.Answers, 'pw-' + key).note), team = teamNames(), all = [...team, ...(people || []).filter(n => !team.includes(n))];
    return `<div class="names">${all.map(n => `<label><input type="checkbox" data-who value="${esc(n)}" ${on.includes(n) ? 'checked' : ''}> ${esc(n)}</label>`).join('')}</div><div class="row"><input type="text" data-who-new maxlength="39" aria-label="Someone else" placeholder="Someone else"><button type="button" class="btn small" data-who-add>Add</button></div>`;
  }
  const setWho = (box, names) => { const key = box.dataset.whoFor; saveAnswer('pw-' + key, { note: names.join(', ') }); box.querySelector('summary').textContent = whoSays(key); walkLine(); };
  app.addEventListener('toggle', e => { const box = e.target.closest && e.target.closest('[data-who-for]'); if (!box || !box.open) return; box.querySelector('.menu').innerHTML = whoList(box.dataset.whoFor); app.querySelectorAll('[data-who-for][open]').forEach(x => { if (x !== box) x.open = false; }); }, true);
  app.addEventListener('change', e => { if (e.target.matches('[data-reviewed]')) { saveAnswer(e.target.closest('[data-ask]').dataset.ask, { answer: e.target.checked ? 'done' : '' }); walkLine(); } });
  app.addEventListener('change', e => { const box = e.target.matches('[data-who]') && e.target.closest('[data-who-for]'); if (box) setWho(box, [...box.querySelectorAll('[data-who]:checked')].map(x => x.value)); });
  document.addEventListener('click', e => { const add = e.target.closest('[data-who-add]'), at = e.target.closest('[data-who-for]');
    if (add) { const box = at.querySelector('[data-who-new]'), n = box.value.replace(/,/g, ' ').trim(); if (!n) return box.focus(); extra.push(n); setWho(at, [...new Set([...C.namesIn(C.answerOf(S.data.Answers, 'pw-' + at.dataset.whoFor).note), n])]); at.querySelector('.menu').innerHTML = whoList(at.dataset.whoFor); }
    document.querySelectorAll('[data-who-for][open]').forEach(x => { if (!at && document.contains(e.target)) x.open = false; }); });
  function photoRoomsHtml() {
    const A = S.data.Answers, at = k => C.answerOf(A, k), rooms = C.photoRooms(A), on = rooms.map(r => r.key);
    const who = r => `<details class="multi" data-who-for="${r.key}"><summary aria-label="Photographers, ${esc(r.name)}">${esc(whoSays(r.key))}</summary><div class="menu"></div></details>`;
    loadPeople();
    const add = C.QUESTIONS.rooms.filter(q => !q[2] && !on.includes(q[0]));
    return `<div class="rooms">${rooms.map(r => { const k = 'pd-' + r.key, q = C.ASKED[k], a = at(k); return `<div class="room pd"><div><b>${esc(r.name)}</b>${r.about ? `<div class="meta">${esc(r.about)}</div>` : ''}</div><div class="who" data-ask="pw-${r.key}">${who(r)}</div>
      <div class="fin" data-ask="${k}" role="group" aria-label="${esc(r.name)}">${tapsHtml(q[3], a)}<textarea rows="2" data-when="no" aria-label="${esc(r.name)}: ${q[2]}" placeholder="${q[2]}" ${a.answer === 'no' || a.note ? '' : 'hidden'}>${esc(a.note)}</textarea><div class="meta" data-ask-stamp>${askStamp(a)}</div></div></div>`; }).join('')}</div>
      <div class="add-room"><b>Missing a room?</b>${add.length ? `<div class="taps">${add.map(q => `<button type="button" data-room-add="${q[0]}">${q[1]}</button>`).join('')}</div>` : ''}<div class="row"><input type="text" id="room-new" maxlength="60" aria-label="Name another room or area" placeholder="Bedroom 3, shed, barn…"><button type="button" class="btn" data-room-add="">Add</button></div></div>`;
  }
  function addRoom(key) {
    if (!key) {
      const box = document.getElementById('room-new'), name = box.value.trim(); if (!name) return box.focus();
      const free = C.QUESTIONS.rooms.find(q => q[2] && !C.photoRooms(S.data.Answers).some(r => r.key === q[0])); if (!free) return toast('That’s as many extra rooms as the list holds. Put the rest under exceptions.', true);
      key = free[0]; saveAnswer(key, { note: name });
    }
    saveAnswer('pw-' + key, { answer: 'on' });
    drawRooms();
  }
  app.addEventListener('click', e => {
    const add = e.target.closest('[data-room-add]'); if (add) return addRoom(add.dataset.roomAdd);
    const go = e.target.closest('[data-go-ask]'), sign = e.target.closest('[data-sign]'), jump = k => { const b = document.querySelector(`[data-ask="${k}"]`), fold = b && b.closest('details'); if (fold) fold.open = true; if (b) (b.closest('.room') || b).scrollIntoView({ behavior: 'smooth', block: 'center' }); };
    if (go) return jump(go.dataset.goAsk);
    if (sign) { const w = C.walkState(S.data.Answers, 'walkphoto'); if (w.left) return jump(w.open[0].key); saveAnswer('pd-sign', { answer: 'done' }); walkLine(); }
  });
  function walkHtml(k) {
    if (!walksOn(k)) return '';
    const s = S.data.Sales[0], w = C.walkState(S.data.Answers, k), day = k === 'walkphoto' ? photoLast(s) : k === 'walkcleanout' ? cleanoutDay(s) : C.pickupDay(s), late = isLate(day) && !w.done;
    const word = k === 'walkpickup' ? 'walkthrough' : 'checklist', extra = k === 'walkphoto' && C.answerOf(S.data.Answers, 'pd-notes');
    return `<div class="on-site"><div><b>${{ walkphoto: 'Photo day checklist', walkcleanout: 'Cleanout checklist' }[k] || 'End-of-day walkthrough'}</b>${C.leadOf(s, S.data.Answers, k) ? `<div class="meta">${esc(C.leadOf(s, S.data.Answers, k))}’s to finish</div>` : ''}<div class="${late ? 'why' : 'meta'}">${walkSays(w)}</div>${w.missed.map(({ name, a }) => `<div class="meta">Not done: ${esc(name)}${a.note ? `. ${esc(a.note)}` : ''} (${esc(a.addedBy)})</div>`).join('')}${extra && extra.note ? `<div class="meta">Follow-up: ${esc(extra.note)} (${esc(extra.addedBy)})</div>` : ''}</div><a class="btn ${w.done ? '' : 'primary'}" href="#${k}/${esc(S.id)}">${w.done ? 'See the ' + word : w.started ? 'Keep going' : 'Start the ' + word}</a></div>`;
  }
  const planAsks = who => ['dayType', 'crew', 'siteDays', 'siteHours', ...(who ? ['siteManager', 'siteTeam', 'marketing'] : [])].map(k => askOne(C.ASKED[k]));
  const planHtml = () => `<div class="part"><h3>Photo day plan</h3><div class="asks">${planAsks(true).join('')}</div></div>`;
  function cleanSays() {
    const at = k => String(C.answerOf(S.data.Answers, k).note || '').trim(), c = E.cleanout(S.data.Answers), usd = k => '$' + at(k).replace(/^\$/, '');
    const parts = [Number(at('dumpLoads')) > 0 && `${at('dumpLoads')} dump load${at('dumpLoads') === '1' ? '' : 's'}`, at('junkCost') && at('junkCost') !== '0' && usd('junkCost') + ' junk removal', at('cleanOther') && at('cleanOther') !== '0' && usd('cleanOther') + ' other costs'].filter(Boolean);
    return [c.hoursSays || (c.hours ? c.hours + ' crew hours' : ''), ...(['dumpLoads', 'junkCost', 'cleanOther'].some(wrote) ? parts : at('haul') ? [usd('haul') + ' hauling'] : [])];
  }
  function visitHtml(quote) {
    const A = S.data.Answers, at = k => C.answerOf(A, k), says = k => { const q = C.ASKED[k], a = at(k); return Array.isArray(q[3]) ? (q[3].find(x => x[0] === a.answer) || [])[1] : q[2] === 'date' && C.isDay(a.note) ? weekday(a.note) : a.note; };
    const rooms = C.ASKED['room-living'][3].map(([v, word]) => { const r = C.QUESTIONS.rooms.filter(q => at(q[0]).answer === v).map(q => /^room-other/.test(q[0]) ? at(q[0]).note || q[1] : q[1]); return r.length ? `${word}: ${r.join(', ')}` : ''; }).filter(Boolean).join('. ');
    const lines = [['Visited', says('visitDate')], ['Overall value', says('valueLevel')], ['Key items', highEnd().join('; ')], ['Rooms', rooms], ['Room notes', C.QUESTIONS.rooms.filter(q => !/^room-other/.test(q[0]) && String(at(q[0]).note || '').trim()).map(q => `${q[1]}: ${at(q[0]).note.trim()}`).join('; ')], ['Lots', ans('lots').note && 'About ' + ans('lots').note], ['Pieces over $200', says('bigPieces')], ['Car or boat', at('vehicle').answer === 'yes' ? at('vehicle').note || 'Yes' : ''], ['Sorting', at('needsSort').answer === 'yes' ? 'Needed. ' + (at('needsSort').note || '') : at('needsSort').answer === 'no' ? 'Not needed' : ''], ['Cleanout', ans('wantsCleanout').answer === 'yes' ? ['Yes', at('wantsCleanout').note, ...cleanSays()].filter(Boolean).join(', ') : ''], ['Condition', says('condition')], ...(quote ? [['Photo day', says('dayType')], ['Team for photo day', says('crew')], ['Days on site', says('siteDays')], ['Hours each day', says('siteHours')]] : []), ['Dates discussed', [says('talkPhotos') && 'photos ' + says('talkPhotos'), says('talkPickup') && 'pickup ' + says('talkPickup')].filter(Boolean).join(', ')], ['Comments', says('visitNotes')]].filter(x => x[1]);
    return `<div class="on-site"><div><b>Site visit</b>${lines.length ? `<dl class="facts">${lines.map(([k, v]) => `<div><dt>${k}</dt><dd>${esc(v)}</dd></div>`).join('')}</dl>` : `<div class="meta">${quote ? 'Fill this in while you’re there. It carries over once the contract is signed.' : 'No site visit form for this one yet.'}</div>`}</div><a class="btn ${quote && !lines.length ? 'primary' : ''}" href="#visit/${esc(S.id)}">${lines.length ? 'Open the form' : 'Fill in the form'}</a></div>`;
  }
  // ---------- pickup day search: view only, straight from BidPath, and nothing is kept on the device ----------
  const lookupHtml = s => `<div class="on-site"><div><b>Items, buyers and payments</b><div class="meta">${/^\d+$/.test(S.id) ? 'Find an item by its photos, see who bought it, and check that it’s paid.' : 'Opens up once this project is linked to its BidPath auction.'}</div></div>${/^\d+$/.test(S.id) ? `<a class="btn primary" href="#pickup/${esc(S.id)}">Pickup search</a>` : ''}</div>`;
  let P = null; // { id, data, q, show, buyer, open }
  const photo = u => /^(https:\/\/|data:image\/)/i.test(u || '') ? u : '';
  const sized = (u, size) => u.replace(/(\/images\/lot\/\d+\/\d+)_[a-z]+(\.\w+)/i, `$1_${size}$2`); // BidPath keeps the same photo in several sizes
  async function renderPickup(id) {
    if (!S || S.id !== String(id)) { loading('Opening the pickup list…'); try { await loadSale(id); } catch (e) { return fail(e); } }
    const s = S.data.Sales[0];
    if (!P || P.id !== S.id) P = { id: S.id, data: null, q: '', show: 'all', buyer: null, open: '' };
    const day = C.pickupDay(s);
    app.innerHTML = nav() + `<div class="wrap form-page"><div><a href="#card/${esc(S.id)}" class="meta">← Back to the project</a><h1>Pickup</h1><div class="sub">${esc([s.address || s.name, C.isDay(day) ? weekday(day) : ''].filter(Boolean).join(', '))}</div></div>
      ${s.type === 'consignment' || !walksOn('walkpickup') ? '' : pickupWalk()}
      <div class="look-bar"><input type="search" id="pk-q" aria-label="Lot number, item, room or buyer" placeholder="Lot number, item, room or buyer" value="${esc(P.q)}" autocomplete="off" enterkeyhint="search">
        <div class="taps" role="group" aria-label="Show">${[['all', 'Everything'], ['owed', 'Not paid'], ['unsold', 'Not sold']].map(([k, t]) => `<button type="button" data-pk-show="${k}" aria-pressed="${P.show === k}">${t}</button>`).join('')}</div></div>
      <div id="pk-list" aria-live="polite"><p class="sub">Getting the latest from BidPath…</p></div></div>`;
    if (P.data) drawPickup(); else loadPickup();
  }
  // Short on purpose, so the search stays on the first screen of a phone.
  let fromPickup = '';
  function pickupWalk() {
    const w = C.walkState(S.data.Answers, 'walkpickup');
    return `<a class="walk-line" href="#walkpickup/${esc(S.id)}" data-from-pickup><span><b>End-of-day walkthrough</b><span class="meta">${walkSays(w)}</span></span><span class="btn small">${w.done ? 'See it' : w.started ? 'Keep going' : 'Start'}</span></a>`;
  }
  app.addEventListener('click', e => { const l = e.target.closest('a[href^="#walkpickup"]'); if (l) fromPickup = l.dataset.fromPickup === undefined ? '' : S.id; }, true);
  async function loadPickup() {
    const at = P, box = () => P === at && document.getElementById('pk-list');
    try { const d = await api('/pickup/' + at.id), was = at.buyer == null ? null : at.data.buyers[at.buyer]; if (was) { const i = d.buyers.findIndex(x => x.name === was.name && x.invoices.join() === was.invoices.join()); at.buyer = i < 0 ? null : i; } at.data = d; if (box()) drawPickup(); }
    catch (err) { if (box()) { if (at.data) { drawPickup(); toast(err.message, true); } else box().innerHTML = `<div class="badbox">${esc(err.message)}</div><div class="row" style="margin-top:12px"><button class="btn" data-pk="again">Try again</button></div>`; } }
  }
  const PAID = { yes: ['ok', 'Paid'], part: ['warn', 'Partly paid'], no: ['bad', 'Not paid'], canceled: ['bad', 'Invoice canceled'] };
  const paidChip = p => PAID[p] ? `<span class="chip ${PAID[p][0]}">${PAID[p][1]}</span>` : '';
  const lotState = l => !l.sold && l.paid !== 'yes' ? '<span class="chip plain">Not sold</span>' : l.paid ? paidChip(l.paid) : P.data.noInvoices ? '' : '<span class="chip warn">No invoice yet</span>';
  function lotHtml(l) {
    const d = P.data, b = l.buyer == null ? null : d.buyers[l.buyer], pics = l.photos.map(photo).filter(Boolean), open = P.open === l.lotNo;
    return `<article class="lot ${open ? 'open' : ''}"><button type="button" class="lot-top" data-pk-lot="${esc(l.lotNo)}" aria-expanded="${open}">${pics[0] ? `<img src="${esc(sized(pics[0], 's'))}" data-full="${esc(pics[0])}" alt="" loading="lazy">` : '<span class="no-pic">No photo</span>'}
        <span class="lot-text"><b>Lot ${esc(l.lotNo)}. ${esc(l.name)}</b><span class="meta">${esc([b ? b.name : '', l.room].filter(Boolean).join(', '))}</span><span class="chips">${lotState(l)}${/ship/i.test(l.handoff) ? '<span class="chip plain">Shipping</span>' : ''}${pics.length > 1 ? `<span class="chip plain">${pics.length} photos</span>` : ''}</span></span></button>
      ${open ? `<div class="lot-more">${pics.length ? `<div class="pics">${pics.map((u, i) => `<button type="button" data-pk-pic="${i}" aria-label="Photo ${i + 1} of ${pics.length}, bigger"><img src="${esc(sized(u, 'l'))}" data-full="${esc(u)}" alt="Photo ${i + 1} of ${esc(l.name)}"></button>`).join('')}</div>` : ''}
        <dl class="facts">${[['Bought by', b ? `<button type="button" class="btn small" data-pk-buyer="${l.buyer}">${esc(b.name)}, see all ${count(l.buyer)}</button>` : l.was ? `${esc(l.was)}, but that invoice was canceled` : ''], ['Price', l.price ? `${money(l.price)}${l.withPremium > l.price ? `, ${money(l.withPremium)} with buyer’s premium` : ''}` : ''], ['Payment', b ? payText(b) : ''], ['Room', esc(l.room)], ['Category', esc(l.category)], ['Getting it', esc(l.handoff)], ['Description', esc(l.about).replace(/\n/g, '<br>')]].filter(x => x[1]).map(([k, v]) => `<div><dt>${k}</dt><dd>${v}</dd></div>`).join('')}</dl></div>` : ''}</article>`;
  }
  const count = i => { const n = P.data.lots.filter(l => l.buyer === i).length; return `${n} item${n === 1 ? '' : 's'}`; };
  const payText = b => b.paid === 'yes' ? `Paid in full, ${money(b.total)}` : `${b.paid === 'part' ? 'Partly paid' : 'Not paid'}. ${b.owed ? `${money(b.owed)} ${b.paid === 'part' ? `still owed of ${money(b.total)}` : 'owed'}` : 'BidPath shows no payment'}`;
  function drawPickup() {
    const box = document.getElementById('pk-list'), d = P.data, words = P.q.toLowerCase().split(/\s+/).filter(Boolean); if (!box) return;
    const byNo = (a, b) => a.lotNo.localeCompare(b.lotNo, undefined, { numeric: true }), number = P.q.trim().replace(/^(lot|#)\s*#?/i, '').toLowerCase(), isNo = /^\d+[a-z]?$/.test(number);
    const has = text => words.every(w => text.toLowerCase().includes(w));
    let lots = d.lots.slice().sort(byNo), buyers = [], b = P.buyer == null ? null : d.buyers[P.buyer];
    if (P.show === 'owed') lots = lots.filter(l => (l.sold || l.buyer != null) && l.paid !== 'yes' && !d.noInvoices);
    if (P.show === 'unsold') lots = lots.filter(l => !l.sold && l.paid !== 'yes');
    if (b) lots = lots.filter(l => l.buyer === P.buyer);
    else if (isNo) { const hit = lots.filter(l => l.lotNo.toLowerCase() === number); lots = [...hit, ...lots.filter(l => !hit.includes(l) && l.lotNo.toLowerCase().startsWith(number))]; }
    else if (words.length) lots = lots.filter(l => has([l.name, l.room, l.category, l.about, l.buyer == null ? l.was : d.buyers[l.buyer].name].join(' ')));
    if (!b && !isNo && (words.length || P.show === 'owed')) buyers = d.buyers.map((x, i) => [x, i]).filter(([x]) => has(x.name) && (P.show !== 'owed' || x.paid !== 'yes')).sort((x, y) => x[0].name.localeCompare(y[0].name));
    if (P.show === 'unsold') buyers = [];
    const max = P.more ? 2000 : 60, warn = d.noInvoices === 'denied' ? 'Your BidPath login can’t see invoices, so buyers and payments are missing here. Ask a BidPath admin to turn that on for you.' : d.noInvoices ? 'BidPath didn’t send the invoices, so buyers and payments are missing. Try Refresh.' : '';
    box.innerHTML = `${warn ? `<div class="warnbox">${warn}</div>` : ''}
      <div class="row look-line"><span class="meta">${lots.length} of ${d.lots.length} items. From BidPath at ${new Date(d.at).toLocaleTimeString('en-US', { hour: 'numeric', minute: '2-digit' })}.</span><button class="btn small" data-pk="refresh">Refresh</button></div>
      ${b ? `<section class="panel buyer-on"><div><h2>${esc(b.name)}</h2><div class="pay-${b.paid}">${payText(b)}</div><div class="meta">${count(P.buyer)}${b.invoices.length ? `, invoice ${esc(b.invoices.join(', '))}` : ''}</div></div><button class="btn" data-pk="everyone">Show everyone</button></section>` : ''}
      ${buyers.slice(0, 12).map(([x, i]) => `<button type="button" class="buyer" data-pk-buyer="${i}"><span><b>${esc(x.name)}</b><span class="meta">${count(i)}${x.owed ? `, ${money(x.owed)} owed` : ''}</span></span>${paidChip(x.paid)}</button>`).join('')}${buyers.length > 12 ? `<p class="meta">And ${buyers.length - 12} more buyers. Type more of the name.</p>` : ''}
      ${lots.slice(0, max).map(lotHtml).join('')}${lots.length > max ? `<button class="btn" data-pk="more">Show all ${lots.length}</button>` : ''}${lots.length || buyers.length ? '' : '<p class="empty">Nothing matches that.</p>'}`;
  }
  // If BidPath doesn't have a photo in the size asked for, use the one it gave us.
  app.addEventListener('error', e => { const i = e.target; if (i.tagName === 'IMG' && i.dataset.full && i.src !== i.dataset.full) { i.src = i.dataset.full; } }, true);
  app.addEventListener('input', e => { if (e.target.id === 'pk-q') { P.q = e.target.value; P.buyer = null; P.open = ''; P.more = false; if (P.data) drawPickup(); } });
  function bigPhoto(l, i) {
    const pics = l.photos.map(photo).filter(Boolean), from = document.activeElement, bg = document.createElement('div'); bg.className = 'modal-bg photo-bg';
    const close = () => { bg.remove(); document.removeEventListener('keydown', keys); if (from && from.isConnected) from.focus(); };
    const draw = () => { bg.innerHTML = `<div class="photo-big" role="dialog" aria-modal="true" aria-label="Photos of lot ${esc(l.lotNo)}"><img src="${esc(sized(pics[i], 'xl'))}" alt="Photo ${i + 1} of ${esc(l.name)}"><div class="row"><button class="btn" data-step="-1" ${pics.length < 2 ? 'hidden' : ''}>Back</button><span>${i + 1} of ${pics.length}</span><button class="btn" data-step="1" ${pics.length < 2 ? 'hidden' : ''}>Next</button><button class="btn primary" data-close>Close</button></div></div>`; const img = bg.querySelector('img'); img.onerror = () => { img.onerror = null; img.src = pics[i]; }; };
    const step = n => { i = (i + n + pics.length) % pics.length; draw(); bg.querySelector(`[data-step="${n}"]`).focus(); };
    const keys = e => { if (e.key === 'Escape') close(); else if (e.key === 'ArrowRight') step(1); else if (e.key === 'ArrowLeft') step(-1); };
    bg.addEventListener('click', e => { const t = e.target.closest('[data-step]'); if (t) step(Number(t.dataset.step)); else if (e.target === bg || e.target.closest('[data-close]')) close(); });
    draw(); document.body.appendChild(bg); document.addEventListener('keydown', keys); bg.querySelector('[data-close]').focus();
    addEventListener('hashchange', close, { once: true });
  }
  app.addEventListener('click', e => {
    const at = sel => e.target.closest(sel), show = at('[data-pk-show]'), lot = at('[data-pk-lot]'), who = at('[data-pk-buyer]'), pic = at('[data-pk-pic]'), act = at('[data-pk]')?.dataset.pk;
    if (show) { P.show = show.dataset.pkShow; P.more = false; document.querySelectorAll('[data-pk-show]').forEach(x => x.setAttribute('aria-pressed', String(x === show))); if (P.data) drawPickup(); }
    else if (pic) bigPhoto(P.data.lots.find(l => l.lotNo === P.open), Number(pic.dataset.pkPic));
    else if (who) { P.buyer = Number(who.dataset.pkBuyer); P.open = ''; P.show = 'all'; document.querySelectorAll('[data-pk-show]').forEach(x => x.setAttribute('aria-pressed', String(x.dataset.pkShow === 'all'))); drawPickup(); window.scrollTo(0, 0); }
    else if (lot) { const n = lot.dataset.pkLot; P.open = P.open === n ? '' : n; drawPickup(); document.querySelector(`[data-pk-lot="${CSS.escape(n)}"]`).focus({ preventScroll: true }); }
    else if (act === 'everyone') { P.buyer = null; drawPickup(); }
    else if (act === 'more') { P.more = true; drawPickup(); }
    else if (act === 'refresh' || act === 'again') { e.target.disabled = true; e.target.textContent = 'Refreshing…'; loadPickup(); }
  });
  function saveItems(list) { saveAnswer('highEnd', { note: list.join('\n') }); document.querySelector('[data-ask=highEnd] .items').innerHTML = itemsHtml(); }
  function addItem() { const el = document.getElementById('item-new'), v = el.value.replace(/\s+/g, ' ').trim(); if (!v) return; el.value = ''; saveItems([...highEnd(), v]); }
  app.addEventListener('keydown', e => { if (e.target.id === 'item-new' && e.key === 'Enter') { e.preventDefault(); addItem(); } });
  app.addEventListener('change', e => {
    if (e.target.id === 'cl-day') return saveSale({ cleanoutDate: e.target.value });
    if (e.target.id === 'item-new') return addItem();
    const box = e.target.closest('[data-ask]'); if (!box || e.target.closest('[data-who-for]')) return; // the photographer dropdown saves itself
    const k = box.dataset.ask;
    if (e.target.type !== 'radio') { saveAnswer(k, { note: e.target.value }); const line = document.querySelector('#planning > summary'); if (k === 'propertyType' && line) line.innerHTML = planTitle(); return; }
    const more = box.querySelector('textarea'), yes = e.target.value === 'yes';
    if (more) { more.hidden = !yes && !(more.value || ''); }
    saveAnswer(k, { answer: e.target.value });
  });
  app.addEventListener('click', async e => {
    if (e.target.closest('[data-item-add]')) { addItem(); return document.getElementById('item-new').focus(); }
    const off = e.target.closest('[data-item-off]'); if (off) return saveItems(highEnd().filter((x, i) => i !== Number(off.dataset.itemOff)));
    if (e.target.closest('[data-today]')) { const d = e.target.parentElement.querySelector('input'); d.value = today(); return saveAnswer('visitDate', { note: d.value }); }
    if (e.target.closest('[data-scope-fee]')) { const f = document.getElementById('card-fees'); f.open = true; const q = document.getElementById('rm-qty'); (q || f).scrollIntoView({ behavior: 'smooth', block: 'center' }); if (q) q.focus({ preventScroll: true }); return; }
    const pick = e.target.closest('[data-pick]');
    if (pick) {
      const on = pick.getAttribute('aria-pressed') !== 'true';
      pick.parentElement.querySelectorAll('[data-pick]').forEach(b => b.setAttribute('aria-pressed', String(on && b === pick)));
      saveAnswer(pick.closest('[data-ask]').dataset.ask, { answer: on ? pick.dataset.pick : '' });
      if (pick.closest('[data-ask=photoCall]')) return redrawNews();
      const line = document.querySelector('#planning > summary'); if (line) line.innerHTML = planTitle();
      const how = document.getElementById('strategy'); if (how) how.innerHTML = strategy();
      const more = pick.closest('[data-ask]').querySelector('[data-when]');
      if (more) { const wants = on && pick.dataset.pick === more.dataset.when; more.hidden = !wants && !(more.dataset.when === 'no' && more.value); if (wants) more.focus(); }
      walkLine();
      return;
    }
    const act = e.target.closest('[data-act]')?.dataset.act;
    if (act === 'cleanout-done') {
      const on = C.phaseOf(S.data.Sales[0]) === 'cleanout' && location.hash.startsWith('#card'), id = S.id, el = document.getElementById('cl-extra');
      if (el && el.value) { toast('Add the extra cost first, or clear that box.', true); return el.focus(); }
      const saved = await saveSale({ cleanoutDoneBy: me.name, cleanoutDoneAt: nowIso() }, on ? 'Cleanout finished. This project is in payout now.' : 'Cleanout marked finished.');
      if (saved && on) location.hash = '#sale/' + id; return;
    }
    if (act === 'cleanout-undo') return saveSale({ cleanoutDoneBy: '', cleanoutDoneAt: '' }, 'Marked as not finished.');
  });
  function contractHtml(s) {
    const c = C.contractState(s);
    if (c && c.state === 'unsigned') return `<div class="${c.late ? 'badbox' : 'warnbox'} head" id="contract" style="align-items:center"><span><b>The contract hasn’t been signed yet.</b> ${c.days ? `This quote has been open ${c.days} day${c.days === 1 ? '' : 's'}.${c.late ? ' Time to follow up with the client.' : ''}` : 'This quote was started today.'} Once it’s signed, everything here carries over.</span><span class="row"><button class="btn small primary" data-act="card-signed">Contract signed</button><button class="btn small" data-act="quote-delete">Delete quote</button></span></div>`;
    if (c && c.state === 'review') return `<div class="warnbox head" id="contract" style="align-items:center"><span><b>Contract signed${C.isDay(C.dayOf(s.contractDate)) ? ' ' + weekday(C.dayOf(s.contractDate)) : ''}, not reviewed yet.</b> Check the agreed fees against it.</span><button class="btn small" data-act="go-agreed">Review the fees</button></div>`;
    return '';
  }
  // The client's answers, read from the channel's questionnaire tab each time and never saved here.
  async function questionnaireModal() {
    const at = S, bg = document.createElement('div'); bg.className = 'modal-bg';
    const draw = html => { bg.innerHTML = `<div class="modal" role="dialog" aria-modal="true" aria-labelledby="qn-title"><div class="head"><h2 id="qn-title" style="margin:0">Client questionnaire</h2><button class="btn small" data-close>Close</button></div>${html}</div>`; };
    draw('<p class="sub">Reading it from Slack…</p>'); document.body.appendChild(bg);
    bg.querySelector('[data-close]').focus();
    let r; try { r = await api('/questionnaire/' + at.id); } catch (err) { return draw(`<div class="badbox">${esc(err.message)}</div>`); }
    const why = { off: 'Slack isn’t connected yet. Once it is, the client’s answers show up here.', unlinked: 'This project isn’t linked to its Slack channel yet. Use “Fill in from Slack” on this page first.', none: 'There’s no questionnaire tab in this project’s Slack channel yet.' }[r.state];
    if (why) return draw(`<p class="empty">${why}</p>`);
    const tail = p => String(p || '').replace(/\D/g, '').slice(-10), known = () => [{ email: at.data.Sales[0].clientEmail, phone: at.data.Sales[0].clientPhone }, ...C.liveContacts(at.data.Contacts)];
    const show = () => {
      const has = p => known().some(k => (p.email && String(k.email || '').toLowerCase() === p.email) || (p.phone && tail(k.phone) === tail(p.phone)) || (!p.email && !p.phone && k.name === p.name));
      draw(`${r.people.length ? `<section class="agreed" style="margin:0"><h3>People the client wants included</h3>${r.people.map((p, i) => `<div class="fee-line"><div><b>${esc(p.name || 'No name given')}</b><div class="meta">${esc([p.email, p.phone].filter(Boolean).join(', ') || 'No email or phone given')}</div></div>${has(p) ? '<span class="chip ok">On this project</span>' : p.email || p.phone ? `<button class="btn small primary" data-add-person="${i}">Add to extra contacts</button>` : ''}</div>`).join('')}</section>` : ''}
        <div>${r.answers.map(x => `<div class="entry"><div class="meta">${esc(x.q)}</div>${x.a ? `<div class="entry-text">${esc(x.a)}</div>` : ''}${x.inSlack ? '<div class="meta"><span class="chip plain">Kept in Slack</span> This may have a code or password in it.</div>' : x.a ? '' : '<div class="meta">No answer.</div>'}</div>`).join('') || '<p class="empty">The questionnaire tab is empty.</p>'}</div>
        ${safeLink(r.link) ? `<div class="row"><a class="btn small" href="${esc(r.link)}" target="_blank" rel="noopener">Open it in Slack</a></div>` : ''}`);
    };
    bg.addEventListener('click', async e => {
      const b = e.target.closest('[data-add-person]'); if (!b) return;
      b.disabled = true; const p = r.people[b.dataset.addPerson];
      const row = { id: `K${Date.now().toString(36)}${Math.random().toString(36).slice(2, 6)}`, auctionId: at.id, name: p.name || p.email || p.phone, relation: 'From the questionnaire', email: p.email, phone: p.phone, cc: p.email ? 'yes' : '', addedBy: me.name, addedAt: nowIso() };
      try { await save('Contacts', [row]); at.data.Contacts.push(row); at.msgs = null; toast('Added to extra contacts.'); show(); if (S === at) rerender(); } catch (err) { b.disabled = false; toast(err.message, true); }
    });
    show();
  }
  document.addEventListener('click', e => { const m = e.target.closest('.modal-bg'); if (m && m.querySelector('#qn-title') && (e.target === m || e.target.closest('[data-close]'))) m.remove(); });
  document.addEventListener('keydown', e => { if (e.key === 'Escape') { const m = document.getElementById('qn-title'); if (m) m.closest('.modal-bg').remove(); } });
  const roleChips = (p, all) => `${p.signer ? ' <span class="chip ok">Signed the contract</span>' : ''}${p.main && all.length > 1 ? ' <span class="chip ok">Main contact</span>' : ''}`;
  // The signer's email is the one that goes in BidPath and the naming tool, so there's never a question about which to use.
  function signerHtml(s) {
    if (s.type === 'consignment' || s.stage === 'estimate' || s.stage === 'lost') return '';
    const all = C.people(s, S.data.Contacts), who = all.find(p => p.signer);
    if (!who) return `<div class="signer"><b>Who signed the contract?</b><div class="row">${all.filter(p => p.name || p.email).map(p => `<button class="btn small" data-role-signer="${esc(p.id)}">${esc(p.name || p.email)}</button>`).join('')}<button class="btn small link" data-act="signer-new">Someone else</button></div></div>`;
    return `<div class="signer"><span class="label">Email for BidPath and the naming tool</span>${who.email ? `<div class="row" style="align-items:center"><b style="overflow-wrap:anywhere">${esc(who.email)}</b><button class="btn small" data-copy-text="${esc(who.email)}">Copy</button></div>` : `<div><b>No email for ${esc(who.name || 'the signer')} yet.</b> <button class="btn small link" data-act="signer-email">Add it</button></div>`}<div class="meta">${esc(who.name)} signed the contract. Marked by ${esc(s.signerBy)}, ${stampAt(s.signerAt)}. <button class="btn small link" data-act="signer-change">Change</button></div></div>`;
  }
  function glanceHtml(s) {
    if (s.type === 'consignment') return `<div class="cg-dates" style="margin-top:0">${[['Goes live', C.dayOf(s.liveDate)], ['Closes', C.closeDay(s)], ['Pickup', C.pickupDay(s), !C.dayOf(s.pickupDate)]].map(([t, d, usual]) => `<div><span class="label">${t}</span><b>${C.isDay(d) ? weekday(d) : '<span class="meta">Not set</span>'}</b>${usual && C.isDay(d) ? '<span class="meta">Usual day</span>' : ''}</div>`).join('')}</div>`;
    const folks = C.people(s, S.data.Contacts);
    const tel = String(s.clientPhone || '').replace(/[^\d+]/g, ''), map = s.address ? 'https://www.google.com/maps/search/?api=1&query=' + encodeURIComponent(s.address) : '';
    const next = nextDate(s), slackDay = C.dayOf(s.closePlan), realDay = C.closeDay(s);
    const show = CARD_DATES.filter(k => k !== 'cleanoutDate' || hasCleanout(s));
    return `<div class="glance">
        <div><div class="label">Client</div><b>${esc(s.clientName) || '<span class="meta">Not entered</span>'}</b>${roleChips(folks[0], folks)}
          ${tel ? `<div><a href="tel:${esc(tel)}">${esc(s.clientPhone)}</a></div>` : ''}${s.clientEmail ? `<div style="overflow-wrap:anywhere"><a href="mailto:${esc(s.clientEmail)}">${esc(s.clientEmail)}</a></div>` : ''}
          ${map ? `<div style="margin-top:6px"><a href="${esc(map)}" target="_blank" rel="noopener">${esc(s.address)}</a></div>` : '<div class="meta">No address yet</div>'}
          ${folks.slice(1).map(c => `<div class="also"><b>${esc(c.name)}</b>${c.relation ? ` <span class="meta">${esc(c.relation)}</span>` : ''}${roleChips(c, folks)}${c.cc === 'yes' && c.email ? ' <span class="chip plain">CC</span>' : ''}${c.phone ? `<div><a href="tel:${esc(String(c.phone).replace(/[^\d+]/g, ''))}">${esc(c.phone)}</a></div>` : ''}${c.email ? `<div style="overflow-wrap:anywhere"><a href="mailto:${esc(c.email)}">${esc(c.email)}</a></div>` : ''}</div>`).join('')}
          ${C.ccList(S.data.Contacts).length ? '<button class="btn small link" style="padding-left:0" data-act="copy-emails">Copy all emails</button>' : ''}${signerHtml(s)}</div>
        <div class="dates">${show.map(k => { const d = cardDate(s, k), n = next && next[0] === k;
          const end = k === 'photoDate' && C.isDay(C.dayOf(s.photoEnd)) && C.dayOf(s.photoEnd) !== d ? ' to ' + weekday(C.dayOf(s.photoEnd)) : '';
          const said = { photoDate: 'talkPhotos', pickupDate: 'talkPickup' }[k], talk = !C.isDay(d) && said ? C.answerOf(S.data.Answers, said).note : '';
          return `<div class="${n ? 'next' : ''}"><span class="label">${C.DATES[k]}</span><b>${C.isDay(d) ? weekday(d) + end : C.isDay(talk) ? `${weekday(talk)}</b><span class="meta">Discussed, not set</span><b>` : '<span class="meta">Not set</span>'}</b>${n ? '<span class="meta">Next up</span>' : ''}${k === 'pickupDate' && d && !C.dayOf(s.pickupDate) ? '<span class="meta"> Usual day</span>' : ''}</div>`; }).join('')}</div></div>
        ${slackDay && realDay && slackDay !== realDay ? `<div class="warnbox" style="margin-top:12px">BidPath says this auction closes ${weekday(realDay)}, but this page has ${weekday(slackDay)}. The date shown is BidPath’s, so check which is right.</div>` : ''}
        ${s.type !== 'consignment' && s.estLots ? `<p class="meta" style="margin:10px 0 0">About ${esc(s.estLots)} stickers estimated.</p>` : ''}
        ${slackHtml(s)}`;
  }
  // Where the contact info and dates come from, and what to do when Slack has something odd in it.
  function slackHtml(s) {
    const f = S.follow || {};
    if (!s.slackFile || f.state === 'off') return `<div class="row" style="margin-top:14px"><button class="btn small" data-act="card-slack">${s.slackFile ? 'Check Slack for changes' : 'Fill in from Slack'}</button></div>`;
    if (s.stage === 'paid') return '';
    const link = safeLink(s.slackLink) ? `<a href="${esc(s.slackLink)}" target="_blank" rel="noopener">Auction tab in Slack</a>` : 'Auction tab in Slack';
    const again = '<button class="btn small link" data-act="slack-again">Check again</button>';
    if (f.state === 'error') return `<div class="warnbox" style="margin-top:12px">Couldn’t read Slack just now, so this is what was saved last. ${esc(f.msg)} ${again}</div>`;
    return `${f.state === 'ok' && f.warnings.length ? `<div class="warnbox" style="margin-top:12px">Something in the ${link} needs a look. Dates that seem wrong aren’t copied over.<br>${f.warnings.map(esc).join('<br>')}</div>` : ''}
      <p class="meta" style="margin:12px 0 0">Contact info, address and dates follow the ${link}. Change them there. ${f.state === 'ok' ? `Checked ${stampAt(f.at)}. ${again}` : 'Checking now…'}</p>`;
  }
  // Runs after the card is on screen, so opening it never waits on Slack. Only the parts Slack fills are redrawn,
  // so anything half typed stays put.
  async function followSlack() {
    const at = S; at.follow = { state: 'checking' };
    let r;
    try { r = await api('/slack-follow', { auctionId: at.id }); } catch (err) { r = { state: 'error', msg: err.message }; }
    at.follow = r;
    Object.assign(at.data.Sales[0], r.row || {});
    (r.notes || []).forEach(n => { if (!at.data.Notes.some(x => x.id === n.id)) at.data.Notes.push(n); });
    const el = document.getElementById('glance'); if (S !== at || !el) return;
    const s = at.data.Sales[0], put = (id, html) => { const x = document.getElementById(id); if (x) x.innerHTML = html; };
    el.innerHTML = glanceHtml(s); redrawNews(); put('card-sub', cardSub(s)); put('progress', progressHtml(s));
    if (!editingNote) put('note-list', noteListHtml());
    if (r.row && (r.row.clientEmail || r.row.clientPhone)) { at.msgs = null; if (cardOpen.messages) loadMessages(); }
    if (!app.contains(document.activeElement) || !document.activeElement.closest('#card-details')) Saved.keep(() => put('details-box', detailsHtml(s)));
    if (r.notes && r.notes.length) toast('Updated from Slack.');
  }
  // ---------- the emails a client gets before their payout (client-emails.js has the wording and the rules) ----------
  let newsSetup = null, newsPeople = null;
  const autoLine = on => on ? 'This sends itself the evening the auction closes, once every item has closed.' : 'This doesn’t send itself yet. After the auction closes, come back here to send it.';
  const eveLine = on => on ? 'This sends itself at 9 a.m. the day before pickup.' : 'This doesn’t send itself yet. Come back here the day before pickup to send it.';
  async function loadNews() { if (!newsSetup) newsSetup = await api('/client-mail'); return newsSetup; }
  const sentLine = m => !m ? '' : Mail.wasSent(m) ? `<span class="chip ok">Sent</span> <span class="meta">To ${esc(m.to)}, ${stampAt(m.at)}${m.by === 'Automatic' ? ', by itself' : ` by ${esc(m.by)}`}</span>` : m.unsure ? '<span class="chip bad">Not sure it went out</span> <span class="meta">Look in Missive first. If it isn’t there, send it again.</span>' : '<span class="chip bad">Didn’t go out</span> <span class="meta">You can send it again.</span>';
  function clientMailHtml(s) {
    const A = S.data.Answers, t = today(), cons = s.type === 'consignment', over = s.bidpathStatus === 'CLOSED', call = Mail.callState(s, A, t), f = Mail.facts(s, A), m = k => Mail.mark(A, k), sent = k => Mail.wasSent(m(k)), changed = cons ? [] : Mail.outOfDate(s, A, t);
    const button = (kind, label, main, more = '') => `<button type="button" class="btn ${main ? 'primary' : ''}" data-news="${kind}" ${more}>${label}</button>`, step = (title, body) => body ? `<li><b>${title}</b>${body}</li>` : '', line = (...x) => x.join('') && `<div class="row" style="align-items:center">${x.join('')}</div>`; // a step that's behind us with nothing sent drops off
    const next = changed.length ? 'The client has old dates' : call.due ? 'Call the client before photo day' : call.email ? 'The photo day email is ready to send' : over && !cons && !sent('closed') && f.pickup >= t ? 'Auction results not sent yet' : '';
    const asked = C.answerOf(A, 'photoCall'), hour = (k, name, v) => `<label class="field" data-ask="${k}">${name}<input type="time" data-pickup-hour="${k}" value="${v}"></label>`, h = Mail.hours(A);
    const photo = !f.photo ? '<p class="meta">There’s no photo day yet.</p>' : (f.photo >= t || asked.answer ? `<div data-ask="photoCall" role="group" aria-label="${C.ASKED.photoCall[1]}"><p class="meta">${C.ASKED.photoCall[1]} Photo day is ${weekday(f.photo)}.</p>${tapsHtml(C.ASKED.photoCall[3], asked)}<div class="meta" data-ask-stamp>${askStamp(asked)}</div></div>` : '')
      + line(sentLine(m('photo')), f.photo >= t ? button('photo', sent('photo') ? 'Send it again' : 'See the what to expect email', call.email) : '') + (f.photo > t && !sent('photo') ? '<p class="meta">Send it about a week before photo day, so they have time to get ready.</p>' : '');
    const why = Mail.problem('catalog', { sale: s, answers: A, today: t });
    const catalog = why && !m('catalog') ? `<p class="meta">${why}</p>` : line(sentLine(m('catalog')), over || why ? '' : button('catalog', sent('catalog') ? 'Send it again' : 'Email the catalog', !sent('catalog') && f.catalog && f.catalog <= t) + button('catalog', 'Email an early look', false, 'data-still="1"')) + (over || why ? '' : '<p class="meta">Choose the early look when we’re still checking titles and descriptions.</p>');
    const results = (cons ? `<div id="news-people">${peopleHtml()}</div>` : line(sentLine(m('closed')), over ? button('closed', sent('closed') ? 'See it again' : 'See the results email', !sent('closed')) : ''))
      + (over ? '' : `<p class="meta" id="news-auto">${newsSetup ? autoLine(newsSetup.auto) : ''}</p><label class="tick"><input type="checkbox" data-news-hold ${C.answerOf(A, 'closedMail').answer === 'hold' ? 'checked' : ''}> Don’t send this one automatically</label>`);
    const reminder = (!Mail.wantsReminder(s, A) && !m('pickup')) || (f.pickup < t && !m('pickup')) ? '' : line(sentLine(m('pickup')), f.pickup >= t ? button('pickup', sent('pickup') ? 'Send it again' : 'See the pickup reminder', false) : '')
      + (f.pickup > t && !sent('pickup') ? `<p class="meta" id="news-eve">${newsSetup ? eveLine(newsSetup.pickup) : ''}</p><label class="tick"><input type="checkbox" data-news-hold="pickupMail" ${C.answerOf(A, 'pickupMail').answer === 'hold' ? 'checked' : ''}> Don’t send this one automatically</label>` : '');
    if (!newsSetup) loadNews().then(n => { const el = document.getElementById('news-auto'); if (el) el.textContent = autoLine(n.auto); const eve = document.getElementById('news-eve'); if (eve) eve.textContent = eveLine(n.pickup); }).catch(() => {});
    return stage('client-mail', `Client updates${next ? ` <span class="meta">${next}</span>` : ''}`, `${changed.length ? `<div class="warnbox" style="margin-bottom:14px">${changed.map(c => `${esc(c.name)} is now ${esc(c.now)}. ${c.was ? `We told the client ${esc(c.was)}.` : 'The client hasn’t been told yet.'}`).join('<br>')}<div class="row" style="margin-top:8px">${button('card', 'Send the updated project card', true)}</div></div>` : ''}
      ${cons ? '' : '<p class="meta" style="margin:0 0 14px">Emails to the client, and the call before photo day. Any other call goes in Project notes.</p>'}<ol class="news">${cons ? '' : step('Before photo day', photo) + step('When the catalog is ready', catalog)}${step(cons ? 'Each consignor’s results, after the auction closes' : 'After the auction closes', results)}${step('The day before pickup', reminder)}</ol>
      ${cons || (f.pickup && f.pickup < t) ? '' : `<div class="part"><h3>Pickup times on the project card</h3><div class="row">${hour('pickupFrom', 'Buyers arrive from', h.from)}${hour('pickupTo', 'Until', h.to)}</div><p class="meta">${h.set ? 'Set for this project.' : 'These are the usual times. Change them if this pickup is different.'} The card says our team arrives an hour before.</p></div>`}`, !!next);
  }
  function peopleHtml() {
    const s = S.data.Sales[0], p = newsPeople && newsPeople.id === S.id ? newsPeople : null;
    if (s.bidpathStatus !== 'CLOSED') return '';
    if (!p) return '<button type="button" class="btn" data-act="news-people">Show each consignor’s results</button>';
    return `${p.why ? `<div class="warnbox">${esc(p.why)}</div>` : ''}<ul class="items">${p.people.map(x => `<li><span><b>${esc(x.name)}</b> <span class="meta">${x.sold} of ${x.of} sold, ${money(x.total)}. ${x.email ? esc(x.email) : 'No email address on file'}</span></span><span class="row" style="align-items:center">${sentLine(Mail.mark(S.data.Answers, 'closed', x.key))}${x.email && x.sold && !p.why ? `<button type="button" class="btn small" data-news="closed" data-who="${esc(x.key)}">See the email</button>` : ''}</span></li>`).join('')}</ul>`;
  }
  function redrawNews() { const el = document.getElementById('client-mail'); if (!el || !S) return; const open = el.open; el.outerHTML = clientMailHtml(S.data.Sales[0]); document.getElementById('client-mail').open = open; }
  async function newsModal(kind, who, still) {
    const at = S, had = Mail.mark(S.data.Answers, kind, who), more = { ...(who ? { who } : {}), ...(still ? { still: '1' } : {}) };
    try { await loadNews(); if (myPending().length) await sendAnswers(); } catch (e) { return toast(e.message, true); } // the email is written from what's saved
    return openMail({ setup: newsSetup, path: `/client-mail/${encodeURIComponent(S.id)}/${kind}`, extra: more, post: '/client-mail', test: '/client-mail/test', preview: '/client-mail/preview', body: { auctionId: S.id, kind, ...more, ...(kind === 'closed' && had ? { again: true } : {}) }, title: Mail.KINDS[kind],
      files: m => `${had && Mail.wasSent(had) ? `<div><dt>Heads up</dt><dd>This already went to ${esc(had.to)}, ${stampAt(had.at)}.</dd></div>` : ''}${m.link ? `<div><dt>Check first</dt><dd><a href="${esc(m.link)}" target="_blank" rel="noopener">Open the catalog the client will see</a></dd></div>` : ''}${(kind === 'pickup' || (kind === 'closed' && !who && Mail.facts(at.data.Sales[0], at.data.Answers).pickup >= today())) && !C.leadOf(at.data.Sales[0], at.data.Answers, 'walkpickup') ? '<div><dt>Heads up</dt><dd>No pickup manager is chosen on this project yet, so the email doesn’t name one.</dd></div>' : ''}`,
      done: async r => { at.data.Answers = [...at.data.Answers.filter(a => a.key !== r.answer.key), r.answer]; toast('Saved.'); if (S === at) redrawNews(); } });
  }
  app.addEventListener('click', async e => {
    const b = e.target.closest('[data-news]'); if (b) { b.disabled = true; await newsModal(b.dataset.news, b.dataset.who || '', !!b.dataset.still); b.disabled = false; return; }
    const p = e.target.closest('[data-act=news-people]'); if (!p) return;
    const at = S; p.disabled = true;
    try { const r = await api(`/client-mail/${encodeURIComponent(at.id)}/people`); if (S !== at) return; newsPeople = { id: at.id, ...r }; const el = document.getElementById('news-people'); if (el) el.innerHTML = peopleHtml(); } catch (err) { p.disabled = false; toast(err.message, true); }
  });
  app.addEventListener('change', e => {
    if (e.target.matches('[data-news-hold]')) return saveAnswer(e.target.dataset.newsHold || 'closedMail', { answer: e.target.checked ? 'hold' : '' });
    if (!e.target.matches('[data-pickup-hour]')) return;
    const [a, b] = ['pickupFrom', 'pickupTo'].map(k => document.querySelector(`[data-pickup-hour=${k}]`).value);
    if (!Mail.isTime(a) || !Mail.isTime(b) || b <= a) return toast('Pickup has to end after it starts.', true);
    saveAnswer('pickupFrom', { note: a }); saveAnswer('pickupTo', { note: b }); redrawNews();
  });

  // ---------- who's responsible: picked from the people in Slack, so a reminder can reach them ----------
  let people = null;
  async function loadPeople() { if (people) return; people = []; try { const r = await api('/people'); people = r.people; tellSet = r.tell || null; fillTell(); } catch (e) { people = null; return; }
    const el = document.getElementById('leads'); if (el && S && !el.contains(document.activeElement)) el.innerHTML = leadsHtml(S.data.Sales[0]);
    const list = document.getElementById('people'); if (list) list.innerHTML = peopleOptions(); }
  const peopleOptions = () => (people || []).map(n => `<option value="${esc(n)}">`).join('');
  const personPick = (attr, label, now, names) => names.length ? `<select ${attr} aria-label="${label}"><option value="">Choose a person</option>${[...new Set([...(now ? [now] : []), ...names])].map(n => `<option ${n === now ? 'selected' : ''}>${esc(n)}</option>`).join('')}<option value="+">Someone else</option></select>` : `<input type="text" ${attr} aria-label="${label}" placeholder="Name" value="${esc(now)}">`;
  function leadsHtml(s) {
    loadPeople();
    return [['walkphoto', 'Project manager', 'Photo day checklist'], ['walkpickup', 'Pickup manager', 'Pickup day checklist']].map(([k, t, what]) => `<div><b>${t}</b>${personPick(`data-lead="${k}"`, t, C.leadOf(s, S.data.Answers, k), people || [])}<span class="meta">${what}</span></div>`).join('');
  }
  app.addEventListener('change', async e => {
    const el = e.target.closest('[data-lead]'); if (!el) return;
    const s = S.data.Sales[0], v = el.value.trim();
    if (v === '+') { const p = el.parentElement, l = el.getAttribute('aria-label'); el.outerHTML = `<input type="text" data-lead="${el.dataset.lead}" aria-label="${l}" placeholder="Name">`; p.querySelector('input').focus(); return; }
    if (el.dataset.lead === 'walkpickup') return saveAnswer('pickupManager', { note: v });
    try { await save('Sales', [{ auctionId: S.id, manager: v }]); s.manager = v; const sub = document.getElementById('card-sub'); if (sub) sub.innerHTML = cardSub(s); toast('Saved.'); } catch (err) { toast(err.message, true); }
  });
  const cardSub = s => esc([s.clientName, s.manager && 'run by ' + s.manager, s.saleNo && 'Sale ' + s.saleNo].filter(Boolean).join(' · '));

  function notesHtml() {
    return noteForm('', { text: noteDraft.text, kind: noteDraft.kind }) + `<div id="note-list">${noteListHtml()}</div>`;
  }
  function noteForm(id, n) {
    return `<form class="note-form" data-note-form="${esc(id)}"><textarea aria-label="Note" data-note-text ${id ? '' : 'data-was=""'} rows="2" placeholder="${id ? '' : S.data.Sales[0].type === 'consignment' ? 'Anything worth remembering' : 'Anything going on with this project'}" required>${esc(n.text)}</textarea>
      <div class="row" style="align-items:center"><select data-note-kind ${id ? '' : 'data-was=""'} aria-label="What kind of note" style="width:auto">${Object.entries(C.NOTE_KINDS).map(([k, v]) => `<option value="${k}" ${k === (n.kind || '') ? 'selected' : ''}>${v}</option>`).join('')}</select>
      <label class="tick"><input type="checkbox" data-note-pay ${n.forPayout === 'yes' ? 'checked' : ''}> Commission note</label></div>
      <div data-tell-box>${tellHtml(n)}</div>
      <div class="row" style="align-items:center"><button class="btn primary" type="submit">${id ? 'Save' : 'Add note'}</button>${id ? '<button class="btn link" type="button" data-act="note-cancel">Cancel</button>' : ''}</div></form>`;
  }
  // Who hears about a problem or request in Slack. Only shows once the server has that switched on.
  let tellSet = null;
  const TELL_FIRST = { issue: 'pm', client: 'support', catalog: 'pm' }; // suggested, and the person writing the note can change it
  function tellHtml(n) {
    if (!tellSet) return '';
    const s = S.data.Sales[0], on = String(n.tell || '').split(','), told = toldOf(n), box = (k, name, off) => { const had = told.find(x => x[0] === k); return `<label class="tick"><input type="checkbox" data-note-tell="${k}" ${on.includes(k) ? 'checked' : ''} ${off || had ? 'disabled' : ''}> ${esc(name)}${had ? ' (already told)' : off ? ` <span class="meta">${off}</span>` : ''}</label>`; };
    return `<fieldset class="tell" data-tell ${n.kind ? '' : 'hidden'}><legend class="label">Message in Slack</legend><div class="row" style="align-items:center">${box('pm', s.manager ? `Project manager, ${s.manager}` : 'Project manager', s.manager ? '' : '(nobody chosen yet)')}${box('support', 'Customer support', tellSet.support ? '' : '(not set up yet)')}${tellSet.lead ? box('lead', tellSet.lead.split(' ')[0]) : ''}<label class="tick"><input type="checkbox" data-note-urgent ${n.urgent === 'yes' ? 'checked' : ''}> <b>Urgent</b></label></div></fieldset>`;
  }
  // The names arrive a moment after the page, and someone may already be typing, so only this row is added.
  function fillTell() { if (S) document.querySelectorAll('[data-tell-box]:empty').forEach(b => { const f = b.closest('form'), k = f.querySelector('[data-note-kind]').value; b.innerHTML = tellHtml({ ...S.data.Notes.find(n => n.id === f.dataset.noteForm), kind: k }); }); }
  const toldOf = n => String(n.told || '').split('|').filter(Boolean).map(x => [x.slice(0, x.indexOf(':')), x.slice(x.indexOf(':') + 1)]);
  const toldLine = n => toldOf(n).length ? `. Told in Slack: ${esc(toldOf(n).map(x => x[1]).join(', '))}, ${stampAt(n.toldAt)}.` : '';
  app.addEventListener('change', e => {
    const f = e.target.closest('[data-note-form]'), set = f && f.querySelector('[data-tell]'); if (!set) return;
    const tick = k => { const b = set.querySelector(`[data-note-tell=${k}]`); if (b && !b.disabled) b.checked = true; };
    if (e.target.matches('[data-note-kind]')) {
      set.hidden = !e.target.value; if (set.dataset.touched === undefined) { set.querySelectorAll('[data-note-tell]:not([disabled])').forEach(b => { b.checked = false; }); if (e.target.value) tick(TELL_FIRST[e.target.value]); }
    } else if (e.target.matches('[data-note-tell]')) set.dataset.touched = '';
    else if (e.target.matches('[data-note-urgent]') && e.target.checked) tick('lead');
  });
  // What to say once the note is saved: who was told, or who couldn't be reached and why.
  function saidNote(what, pings = []) {
    const and = l => l.length < 2 ? l.join('') : l.slice(0, -1).join(', ') + ' and ' + l[l.length - 1], ok = pings.filter(p => p.status === 'sent'), no = pings.filter(p => p.status !== 'sent');
    toast(`${what}${ok.length ? ` Told ${and(ok.map(p => p.who))} in Slack.` : ''}${no.map(p => ` Slack didn’t reach ${p.who}: ${p.status}.`).join('')}`, no.length > 0);
  }
  const kindChip = n => n.urgent === 'yes' && !n.resolvedAt && n.kind ? '<span class="chip bad">Urgent</span> ' + kindOnly(n) : kindOnly(n);
  const kindOnly = n => n.kind ? `<span class="chip ${n.resolvedAt ? 'ok' : n.kind === 'issue' ? 'bad' : 'warn'}">${esc(C.NOTE_KINDS[n.kind] || '')}${n.resolvedAt ? ', sorted' : ''}</span> ` : '';
  // Only the newest note shows until someone opens the rest, newest first. The step is worked out when the note is written, so nobody has to pick one.
  function noteListHtml() {
    const list = C.liveNotes(S.data.Notes).slice().sort((a, b) => String(b.addedAt).localeCompare(String(a.addedAt)));
    if (!list.length) return '<p class="empty" style="margin-top:10px">No notes yet.</p>';
    const more = list.length - 1, shown = S.allNotes ? list : list.slice(0, 1);
    return shown.map(n => `<div class="entry">${editingNote === n.id ? noteForm(n.id, n) : `<div class="entry-text">${esc(n.text)}</div>
        ${n.resolvedAt ? `<div class="entry-text meta">Sorted by ${esc(n.resolvedBy)}, ${stampAt(n.resolvedAt)}${n.outcome ? ': ' + esc(n.outcome) : ''} <button class="btn small link" data-note-reopen="${esc(n.id)}">Reopen</button></div>` : ''}
        <div class="meta">${kindChip(n)}${n.step && !window.Consignment.isPerson(S.data.Sales[0]) ? esc(C.STEPS[n.step] || '') + '. ' : ''}${n.forPayout === 'yes' ? '<span class="chip warn">Commission note</span> ' : ''}${noteStamp(n)}${toldLine(n)}
        <button class="btn small link" data-note-edit="${esc(n.id)}">Edit</button><button class="btn small link" data-note-del="${esc(n.id)}">Remove</button></div>`}</div>`).join('') + (more ? `<button class="btn small" data-act="all-notes" aria-expanded="${!!S.allNotes}">${S.allNotes ? 'Hide older notes' : `Show ${more} older note${more === 1 ? '' : 's'}`}</button>` : '');
  }
  let sorting = null; // the problem whose "what happened" box is open
  function followUpHtml() {
    const open = C.openItems(S.data.Notes).slice().sort((a, b) => String(a.addedAt).localeCompare(String(b.addedAt)));
    if (!open.length) return '';
    return `<section class="panel"><h2>Needs follow-up</h2><div class="flags">${open.map(n => `<div class="flag"><div class="entry-text" style="margin:0">${esc(n.text)}</div>
      <div class="meta">${kindChip(n)}${window.Consignment.isPerson(S.data.Sales[0]) ? '' : esc(C.STEPS[n.step] || '') + '. '}${noteStamp(n)}${toldLine(n)}</div>
      ${sorting === n.id ? `<form class="row" data-sort-form="${esc(n.id)}"><label class="field" style="flex:1;min-width:220px">How was it sorted?<input type="text" id="sort-how" required></label><button class="btn small primary" type="submit">Save</button><button class="btn small link" type="button" data-act="sort-cancel">Cancel</button></form>`
        : `<div class="row"><button class="btn small" data-note-sort="${esc(n.id)}">Mark sorted</button></div>`}</div>`).join('')}</div></section>`;
  }

  // ----- deposits -----
  const payeeKeys = () => myPayees().filter(p => p.rate !== 'house').map(p => p.key);
  let usingDeposit = null;
  function depositHtml(s, short) {
    const cons = s.type === 'consignment', list = myPayees().flatMap(p => p.deposits.map(d => ({ ...d, payee: p }))), day = d => C.isDay(C.dayOf(d)) ? weekday(C.dayOf(d)) : '';
    const rows = list.map(d => { const r = d.row, st = d.status, id = esc(d.id), paid = (d.payee.row || {}).paidAt;
      const chip = { waiting: '<span class="chip warn">Not received yet</span>', open: '<span class="chip plain">Received</span>', applied: '<span class="chip ok">Applied to the payout</span>', other: '<span class="chip plain">Used another way</span>' }[st];
      return `<div class="fee-line"><div><b>${money(d.amount)}</b> ${chip}${cons ? ` <span class="meta">${esc(d.payee.name)}</span>` : ''}
          <div class="meta">${[r.askedOn && 'Asked for ' + day(r.askedOn), r.receivedOn && 'Received ' + day(r.receivedOn), r.method].filter(Boolean).map(esc).join(', ')}</div>${r.note ? `<div class="meta">${esc(r.note)}</div>` : ''}${st === 'other' ? `<div class="meta">${esc(r.reason)}</div>` : ''}
          <div class="meta">Added by ${esc(r.addedBy)}, ${stampAt(r.addedAt)}${r.decidedBy ? `. Decided by ${esc(r.decidedBy)}, ${stampAt(r.decidedAt)}` : ''}</div>
          ${st === 'waiting' ? `<form class="row" data-dep-got="${id}" style="margin-top:6px"><label class="field">Received on<input type="date" name="on" value="${today()}" required></label><label class="field">How<input type="text" name="how" placeholder="Check, card…" style="width:130px"></label><button class="btn small primary" type="submit">Mark received</button></form>` : ''}
          ${usingDeposit === d.id ? `<form class="row" data-dep-other="${id}" style="margin-top:6px"><label class="field" style="flex:1;min-width:220px">How was it used?<input type="text" name="why" placeholder="e.g. Refunded by check on Jan 4" required></label><button class="btn small primary" type="submit">Save</button><button class="btn small link" type="button" data-act="dep-cancel">Cancel</button></form>` : ''}</div>
        <div class="row" style="align-content:start;justify-content:flex-end">${paid ? '' : st === 'open' ? (usingDeposit === d.id ? '' : `<button class="btn small primary" data-dep-use="${id}">Apply to the payout</button><button class="btn small" data-dep-why="${id}">Used another way</button>`) : st === 'waiting' ? '' : `<button class="btn small link" data-dep-undo="${id}">Undo</button>`}${paid || st === 'applied' ? '' : `<button class="btn small link" data-dep-del="${id}">Remove</button>`}</div></div>`; }).join('');
    const got = list.filter(d => d.status === 'open' || d.status === 'applied').reduce((a, d) => a + d.amount, 0), fees = S.only ? myPayees()[0].feeTotal : S.result.feeTotal;
    const sum = got ? `<p style="margin:0 0 6px"><b>${money(got)}</b> received toward <b>${money(fees)}</b> in fees so far${fees > got ? `, which leaves <b>${money(fees - got)}</b> to come out of the sale` : fees ? ', so the fees are covered' : ''}. <span class="meta">Applying it adds the deposit back to the client’s payout, since the full fees are deducted there.</span></p>` : '';
    if (short) return list.length ? sum + rows : '<p class="empty">No deposit on this project.</p>';
    return `${sum}${rows || '<p class="empty">No deposit recorded.</p>'}
      <form id="deposit-form" class="row" style="margin-top:12px"><label class="field">Deposit ($)<input type="number" id="dep-amt" min="0.01" step="0.01" required style="width:120px"></label>
        ${cons ? `<label class="field">Consignor<select id="dep-payee">${payeeKeys().map(k => `<option>${esc(k)}</option>`).join('')}</select></label>` : ''}
        <label class="field">Received on<input type="date" id="dep-on"></label><label class="field">How<input type="text" id="dep-how" placeholder="Check, card…" style="width:130px"></label>
        <label class="field" style="flex:1;min-width:160px">Note<input type="text" id="dep-note" placeholder="Optional"></label><button class="btn" type="submit">Add deposit</button></form>
      <p class="meta" style="margin:6px 0 0">Leave “Received on” empty if you’ve asked for it but it hasn’t come in.</p>`;
  }
  async function saveDeposit(id, row, msg) {
    try { await save('Deposits', [{ id, auctionId: S.id, ...row }]); Object.assign(S.data.Deposits.find(d => d.id === id), row); usingDeposit = null; toast(msg); rerender(); } catch (err) { toast(err.message, true); }
  }

  // ----- extra contacts -----
  let editContact = null, newSigner = false;
  function contactsHtml() {
    const s = S.data.Sales[0], all = C.people(s, S.data.Contacts), signs = s.type !== 'consignment', c0 = all.find(p => p.id === editContact) || {};
    return `<p class="meta" style="margin:0 0 6px">Mark who signed the contract and who we talk to most. It can be the same person. People marked CC are copied on the payment email the portal drafts.</p>
      ${all.map(c => `<div class="fee-line"><div><b>${esc(c.name) || 'Client'}</b>${c.id === 'client' ? ' <span class="meta">Client</span>' : c.relation ? ` <span class="meta">${esc(c.relation)}</span>` : ''}<div class="meta">${esc([c.email, c.phone].filter(Boolean).join(', '))}</div>
        <div class="row" style="align-items:center;margin-top:4px">${signs ? `<label class="tick"><input type="radio" name="role-signer" data-role-signer="${esc(c.id)}" ${c.signer ? 'checked' : ''}> Signed the contract</label>` : ''}<label class="tick"><input type="radio" name="role-main" data-role-main="${esc(c.id)}" ${c.main ? 'checked' : ''}> Main contact</label>${c.id !== 'client' && c.email ? `<label class="tick"><input type="checkbox" data-contact-cc="${esc(c.id)}" ${c.cc === 'yes' ? 'checked' : ''}> CC</label>` : ''}</div></div>
        ${c.id === 'client' ? '' : `<div class="row" style="align-items:center"><button class="btn small link" data-contact-edit="${esc(c.id)}">Edit</button><button class="btn small link" data-contact-del="${esc(c.id)}">Remove</button></div>`}</div>`).join('')}
      <form id="contact-form" style="display:grid;gap:10px;margin-top:12px"><b>${c0.id ? `Edit ${esc(c0.name)}` : 'Add someone'}</b><div class="grid"><label class="field">Name<input type="text" id="ct-name" value="${esc(c0.name)}" required></label><label class="field">Who are they?<input type="text" id="ct-rel" value="${esc(c0.relation)}" placeholder="Spouse, sister, attorney…"></label>
        <label class="field">Email<input type="email" id="ct-email" value="${esc(c0.email)}"></label><label class="field">Phone<input type="tel" id="ct-phone" value="${esc(c0.phone)}"></label></div>
        <div class="row" style="align-items:center">${c0.id ? '' : `${signs ? `<label class="tick"><input type="checkbox" id="ct-signer" ${newSigner ? 'checked' : ''}> Signed the contract</label>` : ''}<label class="tick"><input type="checkbox" id="ct-main"> Main contact</label><label class="tick"><input type="checkbox" id="ct-cc" checked> CC on client emails</label>`}<button class="btn primary" type="submit">${c0.id ? 'Save' : 'Add contact'}</button>${c0.id ? '<button class="btn" type="button" data-act="contact-cancel">Cancel</button>' : ''}</div></form>`;
  }
  // Who signed and who the main contact is live on the project, one of each.
  async function saveRole(row, msg) {
    const full = row.signer !== undefined ? { ...row, signerBy: me.name, signerAt: nowIso() } : row;
    try { await save('Sales', [{ auctionId: S.id, ...full }]); Object.assign(S.data.Sales[0], full); newSigner = false; toast(msg); rerender(); } catch (err) { toast(err.message, true); rerender(); }
  }
  function openContacts(focus) {
    cardOpen.contacts = true; rerender(); const el = document.getElementById(focus); if (el) { el.closest('form').scrollIntoView({ block: 'center' }); el.focus(); }
  }

  // ----- emails, texts and calls: read live from the help@ inbox and Quo, never saved here -----
  function messagesHtml() {
    const m = S.msgs;
    if (!m || m.loading) return '<p class="empty">Looking for messages…</p>';
    if (m.error) return `<p class="empty">${esc(m.error)}</p>`;
    if (!m.on.email && !m.on.quo) return '<p class="empty">Email and Quo aren’t connected yet. Once they are, this client’s emails, texts and calls show up here.</p>';
    const icon = { email: 'Email', text: 'Text', call: 'Call' }, all = S.allMsgs, items = all ? m.items : m.items.slice(0, 6);
    const off = [!m.on.email && 'Email', !m.on.quo && 'Quo'].filter(Boolean);
    return `${m.problems.map(p => `<div class="warnbox">${esc(p)}</div>`).join('')}${items.map(x => `<div class="entry"><div class="entry-text">${safeLink(x.link) ? `<a href="${esc(x.link)}" target="_blank" rel="noopener">${esc(x.text)}</a>` : esc(x.text)}</div>
      <div class="meta"><span class="chip plain">${icon[x.kind]}</span> ${esc(x.who)}, ${stampAt(x.at)}${x.count > 1 ? `, ${x.count} messages` : ''}</div></div>`).join('') || `<p class="empty">${m.emails || m.phones ? 'Nothing found for this client’s email or phone.' : 'Add the client’s email or phone to find their messages.'}</p>`}
      ${!all && m.items.length > 6 ? `<button class="btn small" data-act="all-msgs">Show ${m.items.length - 6} more</button>` : ''}
      ${m.items.some(x => x.kind === 'email') ? '<p class="meta">Emails are the ones to and from help@ and thenest@. Open Missive to read them.</p>' : ''}${off.length ? `<p class="meta">${off[0]} isn’t connected yet.</p>` : ''}`;
  }
  async function loadMessages() {
    const at = S; at.msgs = { loading: true };
    try { at.msgs = await api('/messages/' + at.id); } catch (err) { at.msgs = { error: err.message }; }
    const el = document.getElementById('message-list'); if (S === at && el) el.innerHTML = messagesHtml();
  }
  const noteStamp = n => `<b>${esc(n.addedBy)}</b>, ${stampAt(n.addedAt)}${n.source === 'slack' ? ', from the Slack tab' : ''}${n.editedAt ? `. Edited by ${esc(n.editedBy)}, ${stampAt(n.editedAt)}` : ''}`;

  // Agreed fees and fees added since, side by side. Used on quotes and on jobs that didn’t go ahead.
  function feeSplitHtml() {
    const lines = C.feeLines({ payees: myPayees() }), agreed = lines.filter(f => (f.row || {}).agreed === 'yes'), added = lines.filter(f => (f.row || {}).agreed !== 'yes');
    const cons = S.data.Sales[0].type === 'consignment', quote = ['estimate', 'lost'].includes(S.data.Sales[0].stage), min = Number(S.data.Sales[0].minFee);
    const li = f => {
      const rows = f.kind === 'removal' ? S.data.Fees.filter(x => (f.ids || []).includes(x.id)) : [f.row || {}];
      const who = f.auto || f.kind === 'perLot' ? 'Added automatically' : [...new Set(rows.map(x => `${x.addedBy}, ${stampAt(x.addedAt)}`))].map(esc).join('; ');
      return `<div class="fee-line"><div><b>${esc(f.label)}</b>${cons ? ` <span class="meta">${esc(f.payee.name)}</span>` : ''}${f.detail ? `<div class="meta">${esc(f.detail)}</div>` : ''}${f.note ? `<div class="meta">${esc(f.note)}</div>` : ''}${f.status === 'waived' ? `<div class="meta">Waived by ${esc(f.row.decidedBy)}: ${esc(f.waiveReason)}</div>` : ''}<div class="meta">${who}</div></div>
        <div class="r"><b>${f.status === 'waived' ? `<s>${money(f.waivedAmount)}</s>` : money(f.amount)}</b><div>${quote || f.auto || !(f.amount || f.waivedAmount) ? '' : `<span class="chip ${f.status === 'open' ? 'warn' : f.status === 'charged' ? 'ok' : 'plain'}">${f.status === 'open' ? 'Not charged yet' : f.status === 'charged' ? 'Charged' : 'Waived'}</span>`}</div></div></div>`;
    };
    if (quote && !cons) return `<div>${[...agreed, ...added].map(li).join('') || (min ? '' : '<p class="empty">No fees on the quote yet.</p>')}${min ? `<div class="fee-line"><div><b>Minimum service fee</b><div class="meta">Only charged if commission and sorting come to less</div></div><div class="r"><b>${money(min)}</b></div></div>` : ''}</div>`;
    return `<div class="two"><div><h3>Agreed in the contract</h3>${agreed.map(li).join('') || `<p class="empty">${S.data.Sales[0].feesConfirmedAt ? 'No fees were agreed.' : 'Nothing entered yet.'}</p>`}</div>
      <div><h3>Added along the way</h3>${added.map(li).join('') || '<p class="empty">Nothing added.</p>'}</div></div>`;
  }
  const ownAgreed = test => S.data.Fees.find(f => f.agreed === 'yes' && test(f)) || (S.data.Sales[0].feesConfirmedAt ? null : S.data.Fees.find(test)) || null;
  const agreedSort = () => ownAgreed(f => f.kind === 'sort'), agreedClean = () => ownAgreed(C.isCleanoutFee);
  function cardFeesHtml(s, est) {
    const over = s.stage === 'lost'; // everywhere else, the list of fees below shows the same thing
    if (s.type === 'consignment') return est || over ? feeSplitHtml() : '';
    const c = agreedClean(), so = agreedSort(), done = !!s.feesConfirmedAt && !cardOpen.agreed;
    const form = done ? `<p class="meta" style="margin:0 0 10px">Agreed fees entered by <b>${esc(s.feesConfirmedBy)}</b>, ${stampAt(s.feesConfirmedAt)}.${Number(s.minFee) ? ` The contract has a ${money(s.minFee)} minimum service fee.` : ''} <button class="btn small link" data-act="edit-agreed">Change</button></p>`
      : `<form id="agreed-form" class="agreed"><h3>${est ? 'What did we quote?' : 'What did the client agree to?'}</h3><p class="meta" style="margin:0 0 8px">${est ? 'These carry over if the client signs. Anything else can be added after that.' : 'Enter these from the signed contract. Leave a box empty if it doesn’t apply.'}</p>
        <div class="row"><label class="field" for="ag-clean">Cleanout ($)<input type="number" id="ag-clean" min="0" step="0.01" placeholder="None" value="${esc(c ? c.amount : '')}" style="width:130px"></label>
        <label class="field" for="ag-sort">Sort days<input type="number" id="ag-sort" min="0" step="1" placeholder="None" value="${esc(so ? so.qty : '')}" style="width:100px"></label>
        <label class="field" for="ag-rate">Sorting fee per day ($)<input type="number" id="ag-rate" min="0" step="0.01" value="${esc(M.sortRate(so))}" style="width:150px"></label>
        <label class="field" for="ag-min">Minimum service fee ($)<input type="number" id="ag-min" min="0" step="0.01" placeholder="None" value="${esc(s.minFee)}" style="width:160px"></label>
        <button class="btn primary" type="submit">${est ? 'Save the quote' : 'These match the contract'}</button></div>
        ${est ? '' : '<p class="meta" style="margin:8px 0 0">For anything else in the contract, use “Add another fee” below and tick “Agreed in the contract.”</p>'}</form>`;
    return est ? feeSplitHtml() + inner('by-hand', 'Type the quote in by hand', form) : form + (over ? feeSplitHtml() : '');
  }
  const EDIT = [['name', 'Project name', 'text'], ['clientName', 'Client name', 'text'], ['clientPhone', 'Client phone', 'tel'], ['clientEmail', 'Client email', 'email'], ['address', 'Address', 'text'], ['manager', 'Project manager', 'text'],
    ['photoDate', 'Photo day', 'date'], ['photoEnd', 'Last photo day, if more than one', 'date'], ['previewDue', 'Catalog due to client', 'date'],
    ['liveDate', 'Goes live', 'date'], ['closePlan', 'Auction closes', 'date'], ['pickupDate', 'Pickup', 'date'], ['cleanoutDate', 'Cleanout', 'date'], ['contractDate', 'Contract signed', 'date'], ['estLots', 'Estimated stickers', 'text'], ['photosLink', 'Site photos link', 'url']];
  const NOT_CONS = ['clientName', 'clientPhone', 'clientEmail', 'address', 'photoDate', 'photoEnd', 'previewDue', 'contractDate', 'estLots', 'photosLink']; // a consignment auction has no one client or house
  const editInput = ([k, l, t], v, locked) => `<label class="field">${l}<input type="${t}" ${locked ? 'disabled' : `data-card-field="${k}"`} value="${esc(t === 'date' ? C.dayOf(v) : v)}"></label>`;
  function detailsHtml(s) {
    const slack = (S.follow || {}).from || [];
    return `<form id="card-details" style="display:grid;gap:12px">${slack.length ? '<p class="meta" style="margin:0">Grayed-out boxes come from the Auction tab in Slack. Change them there and they update here.</p>' : ''}
      <div class="grid">${EDIT.filter(([k]) => (s.type === 'consignment' ? !NOT_CONS.includes(k) : k !== 'liveDate') && !(k === 'manager' && document.getElementById('leads')) && (k !== 'cleanoutDate' || hasCleanout(s)) && !(s.stage === 'estimate' && s.type !== 'consignment' && ['photoDate', 'photoEnd', 'previewDue', 'closePlan', 'pickupDate', 'contractDate', 'estLots'].includes(k) && !s[k]) && !(k === 'estLots' && s.stage === 'estimate')).map(f => editInput(s.type === 'consignment' && f[0] === 'name' ? ['name', 'Auction name', 'text'] : f, s[f[0]], slack.includes(f[0]))).join('')}</div>
      ${calledTick(clientRow(), 'cd-called', s.clientPhone)}
      <div class="row"><button class="btn primary" type="submit">Save details</button>${hasCleanout(s) ? '' : '<button class="btn" type="button" data-act="add-cleanout">Add a cleanout</button>'}</div></form>`;
  }

  // ----- who the check goes to -----
  // Typed in from the contract. The project address is often the estate, not where the client gets mail.
  function checkHtml(s) {
    return `<form id="check-form" style="display:grid;gap:12px"><p class="meta" style="margin:0">Type these in from the contract. The project address is often the estate, not where the client gets mail.</p>
      <div class="grid" style="align-items:start"><label class="field">Make check payable to<input type="text" id="ck-to" value="${esc(s.checkTo)}" autocomplete="off"></label>
      <label class="field">Mail the check to<textarea id="ck-addr" rows="3" autocomplete="off">${esc(s.checkAddress)}</textarea></label></div>
      ${achOn() ? `<label class="field" style="max-width:260px">How they want to be paid<select id="ck-how"><option value="">Not asked yet</option>${Object.entries(Steps.CHOICES).map(([k, x]) => `<option value="${k}" ${k === s.payChoice ? 'selected' : ''}>${x}</option>`).join('')}</select></label><p class="meta" style="margin:0">Ask when they sign the contract. For ACH, Stripe asks them for their bank details later. Never write those down here.</p>` : ''}
      ${calledTick(clientRow(), 'ck-called', s.clientPhone)}
      <div class="row"><button class="btn primary" type="submit">Save check details</button><button class="btn" type="button" data-act="check-same">Same as the client’s name and project address</button>
      ${s.checkToBy && (s.checkTo || s.checkAddress) ? `<span class="meta">Entered by ${esc(s.checkToBy)}, ${stampAt(s.checkToAt)}</span>` : ''}</div></form>`;
  }
  // Everything needed to write and mail the check, in one place.
  // Once the client has been asked to confirm, a change to where the money goes needs a phone call first. The server checks this too.
  const askedAlready = row => !!(row && (row.confirmAt || row.clientReply) && !row.paidAt);
  const clientRow = () => S.data.Payees.find(p => String(p.payeeKey) === 'CLIENT');
  const calledTick = (row, id, phone) => askedAlready(row) ? `<label class="tick"><input type="checkbox" id="${id}"> If this changes the name, address or email: I called them at ${phone ? `<b>${esc(phone)}</b>, ` : ''}the number we already had, and they confirmed it</label>` : '';
  const called = id => (document.getElementById(id) || {}).checked ? { calledAt: nowIso(), calledBy: me.name } : {};
  function clientCheckHtml(s) {
    const tel = String(s.clientPhone || '').replace(/[^\d+]/g, ''), day = cardDate(s, 'pickupDate'), none = '<span class="meta">Not entered</span>';
    const fact = (k, v) => `<div><span class="label">${k}</span><div style="overflow-wrap:anywhere">${v || none}</div></div>`;
    return `<h2>Client and check</h2><div class="grid" style="margin-bottom:16px">
      ${fact('Client', s.clientName && `<b>${esc(s.clientName)}</b>`)}${fact('Phone', tel && `<a href="tel:${esc(tel)}">${esc(s.clientPhone)}</a>`)}${fact('Email', s.clientEmail && `<a href="mailto:${esc(s.clientEmail)}">${esc(s.clientEmail)}</a>`)}
      ${fact('Project address', esc(s.address))}${fact('Pickup', C.isDay(day) ? weekday(day) : '')}${fact('Auction title', esc(s.name))}${fact('Sold for, after refunds', money(S.result.soldTotal))}</div>${checkHtml(s)}`;
  }

  // ----- fees on a finished auction, and the sign-off that lets the money go out -----
  const oweOrNot = x => x.kind === 'fee' || x.kind === 'deposit';
  function feePanelHtml() {
    const one = S.only && myPayees()[0], sale = S.data.Sales[0], s = one ? one.row || {} : sale, state = one ? C.payeeFeeCheck(one) : C.feeCheck(sale, S.result), gaps = one ? C.feeGaps({ ...sale, cleanout: '' }, { payees: [one] }, money) : C.feeGaps(sale, S.result, money);
    const notes = C.payoutNotes([...S.data.Notes, ...S.data.Answers.filter(x => C.ASKED[x.key]).map(x => ({ ...x, text: x.note, label: x.key === 'scope' ? 'Scope changes' : '', step: [...C.QUESTIONS.profile, ...C.QUESTIONS.planning].some(q => q[0] === x.key) ? 'planning' : C.QUESTIONS.house.some(q => q[0] === x.key) ? 'photos' : 'cleanout' }))]), follow = C.openItems(S.data.Notes);
    const paid = one ? s.paidAt : sale.stage === 'paid', open = (one ? one.holds : S.result.flags).filter(oweOrNot).length, by = `<b>${esc(s.feesCheckedBy)}</b>, ${stampAt(s.feesCheckedAt)}`;
    const part = (title, body, id) => `<div class="part"${id ? ` id="${id}"` : ''}><h3>${title}</h3>${body}</div>`;
    return `<h2>Fees</h2>${feesHtml(state === 'changed' ? s.feesCheckedAt : '')}
      ${part('Deposit', depositHtml(sale, true), 'fee-deposit')}
      ${follow.length ? part('Still needs follow-up', follow.map(n => `<div class="entry"><div class="entry-text">${esc(n.text)}</div><div class="meta">${kindChip(n)}${noteStamp(n)}</div></div>`).join('')) : ''}
      ${notes.length ? part('Notes about fees', notes.map(n => `<div class="entry"><div class="entry-text">${esc(n.text)}</div><div class="meta"><span class="chip plain">${esc(n.label || C.STEPS[n.step] || 'Note')}</span>${n.forPayout === 'yes' ? ' <span class="chip warn">Commission note</span>' : ''} ${noteStamp(n)}</div></div>`).join('')) : ''}
      <div class="part" id="fee-check"><h3>Sign off on the fees</h3>${state === 'ok' ? `<p style="margin:0"><span class="chip ok">Confirmed</span> All fees reviewed and confirmed by ${by}.</p><p class="meta" style="margin:6px 0 0">If a fee or deposit changes, this will ask again.</p>`
        : `${state === 'changed' ? `<div class="badbox" style="margin-bottom:10px">A fee or deposit changed after <b>${esc(s.feesCheckedBy)}</b> signed off (${stampAt(s.feesCheckedAt)}). Please look again and confirm.</div>` : ''}
        ${gaps.length ? `<div class="flags" style="margin-bottom:12px">${gaps.map(g => `<div class="flag"><div>${esc(g)}</div></div>`).join('')}</div>` : ''}
        ${paid ? '<p class="meta" style="margin:0">Nobody signed off on these here.</p>' : `<div class="row" style="align-items:center"><button class="btn primary" data-act="fees-checked" ${open ? 'disabled' : ''}>I’ve reviewed and confirmed all the fees</button><span class="meta">${open ? `First decide the ${open === 1 ? 'one fee or deposit that’s' : `${open} fees or deposits that are`} still open above.` : 'Saves your name and the time. The client can’t be emailed the total or paid until this is done.'}</span></div>`}`}</div>`;
  }

  // ----- Slack -----
  // Reads the "Auction" tab, shows what it found, and saves only what the person leaves ticked.
  async function slackModal(isNew, startFile) {
    const bg = document.createElement('div'); bg.className = 'modal-bg';
    const cur = isNew ? {} : S.data.Sales[0], sid = isNew ? null : S.id;
    const draw = html => { bg.innerHTML = `<div class="modal" role="dialog" aria-modal="true" aria-labelledby="sl-title">${html}</div>`; };
    draw('<h2 id="sl-title">Fill in from Slack</h2><p class="sub">Checking Slack…</p>');
    document.body.appendChild(bg);
    bg.addEventListener('click', e => { if (e.target === bg || e.target.closest('[data-close]')) bg.remove(); });

    const review = r => {
      const labels = Object.fromEntries(EDIT.map(f => [f[0], f])), hit = isNew ? C.matchQuote(waiting, r.fields) : null;
      const same = k => String(cur[k] || '').trim() === String(r.fields[k]).trim() || (labels[k][2] === 'date' && C.dayOf(cur[k]) === r.fields[k]);
      const keys = EDIT.map(f => f[0]).filter(k => r.fields[k]), changed = keys.filter(k => !same(k));
      const seen = !isNew && C.liveNotes(S.data.Notes).some(n => n.text.trim() === r.notes);
      const shown = (k, v) => labels[k][2] === 'date' && C.isDay(C.dayOf(v)) ? weekday(C.dayOf(v)) : v;
      draw(`<h2 id="sl-title">${isNew ? 'Start this project' : 'Check these before saving'}</h2>
        ${r.warnings.length ? `<div class="warnbox">${r.warnings.map(esc).join('<br>')}</div>` : ''}
        <form id="sl-form" style="display:grid;gap:12px">
        ${isNew && waiting.length ? `<label class="field">Is this already here as a quote or project?<select id="sl-quote"><option value="">No, start a new project</option>${waiting.map(q => `<option value="${esc(q.auctionId)}" ${hit === q ? 'selected' : ''}>Yes, ${esc([q.name, q.clientName].filter(Boolean).join(', '))}</option>`).join('')}</select><span class="meta" style="font-weight:400">Its notes, fees, deposit and contacts come along.</span></label>` : ''}
        ${changed.length ? `<div class="grid">${changed.map(k => `<div class="pick"><input type="checkbox" checked data-use="${k}" aria-label="Use ${esc(labels[k][1])}">${editInput(labels[k], r.fields[k])}${cur[k] ? `<div class="meta">This page has ${esc(shown(k, cur[k]))}</div>` : ''}</div>`).join('')}</div>` : '<p class="empty">The contact info and dates already match Slack.</p>'}
        ${r.notes && !seen ? `<label class="tick"><input type="checkbox" id="sl-usenote" checked> Add these as a site visit note</label><textarea id="sl-note" rows="6" aria-label="Site visit notes">${esc(r.notes)}</textarea>` : ''}
        <div class="row">${changed.length || (r.notes && !seen) ? `<button class="btn primary" type="submit" id="sl-go">${isNew ? 'Start project' : 'Save to the project'}</button>` : ''}<button class="btn" type="button" data-close>${changed.length ? 'Cancel' : 'Close'}</button></div></form>`);
      document.getElementById('sl-form').addEventListener('submit', async e => {
        e.preventDefault();
        const go = document.getElementById('sl-go'); go.disabled = true;
        const row = {};
        bg.querySelectorAll('[data-use]').forEach(b => { if (b.checked) row[b.dataset.use] = bg.querySelector(`[data-card-field="${b.dataset.use}"]`).value.trim(); });
        ['slackFile', 'slackLink'].forEach(k => { if (r.fields[k]) row[k] = r.fields[k]; });
        const use = document.getElementById('sl-usenote'), text = use && use.checked ? document.getElementById('sl-note').value.trim() : '';
        try {
          let id = sid;
          if (isNew) {
            if (!row.address) { go.disabled = false; return toast('The project needs an address.', true); }
            const from = (document.getElementById('sl-quote') || {}).value;
            if (from) { id = from; const was = waiting.find(q => String(q.auctionId) === id) || {}; await save('Sales', [{ auctionId: id, ...row, stage: 'prep', ...(was.contractDate ? {} : { contractDate: C.isoDay(r.created ? new Date(r.created) : new Date()) }) }]); if (S && S.id === id) S = null; }
            else id = (await api('/create', { ...row, name: row.address, type: 'estate' })).id;
          } else if (Object.keys(row).length) { await save('Sales', [{ auctionId: id, ...row }]); Object.assign(cur, row); if (S && S.id === id) S.follow = null; }
          let note = null;
          if (text) note = (await api('/note', { auctionId: id, step: 'planning', text, source: 'slack' })).note;
          bg.remove(); toast(isNew ? 'Project started.' : 'Saved.');
          if (isNew) location.hash = '#card/' + id;
          else { if (note && S && S.id === id) S.data.Notes.push(note); rerender(); }
        } catch (err) { go.disabled = false; toast(err.message, true); }
      });
    };
    const load = async file => { draw('<h2 id="sl-title">Fill in from Slack</h2><p class="sub">Reading the Auction tab…</p>'); review(await api('/slack-job/' + encodeURIComponent(file))); };
    const choose = (jobs, connected, note) => {
      draw(`<h2 id="sl-title">${isNew ? 'Start from Slack' : 'Fill in from Slack'}</h2>
        ${note ? `<div class="warnbox">${esc(note)}</div>` : ''}
        ${connected ? `<form id="sl-pick" class="row"><label class="field" style="flex:1;min-width:220px">Channel’s Auction tab<select id="sl-file" required><option value="">Choose one…</option>${jobs.filter(j => !j.used || j.file === cur.slackFile).map(j => `<option value="${esc(j.file)}">${esc(j.title)}</option>`).join('')}</select></label><button class="btn primary" type="submit">Read it</button></form>` : ''}
        <form id="sl-paste" style="display:grid;gap:8px"><label class="field">${connected ? 'Or paste' : 'Open the channel’s Auction tab in Slack, copy everything, and paste'} it here<textarea id="sl-text" rows="8" required></textarea></label>
        <div class="row"><button class="btn ${connected ? '' : 'primary'}" type="submit">Read what I pasted</button><button class="btn" type="button" data-close>Cancel</button></div></form>
        <p class="meta">You’ll see everything it found before anything is saved.</p>`);
      const pick = document.getElementById('sl-pick');
      if (pick) pick.addEventListener('submit', async e => { e.preventDefault(); try { await load(document.getElementById('sl-file').value); } catch (err) { choose(jobs, connected, err.message); } });
      document.getElementById('sl-paste').addEventListener('submit', e => { e.preventDefault(); review(C.parseSlack(document.getElementById('sl-text').value)); });
    };
    const file = startFile || cur.slackFile;
    let note = '';
    if (file) { try { return await load(file); } catch (err) { note = err.message; } }
    try { const r = await api('/slack-jobs'); choose(r.jobs, r.connected, note); } catch (err) { choose([], false, note || err.message); }
  }

  async function saveContact(id, row, msg) {
    try {
      await save('Contacts', [{ id, auctionId: S.id, ...row }]);
      const old = S.data.Contacts.find(c => c.id === id); old ? Object.assign(old, row) : S.data.Contacts.push({ id, auctionId: S.id, ...row });
      cardOpen.contacts = true; S.msgs = null; toast(msg); rerender();
    } catch (err) { toast(err.message, true); }
  }
  async function sortNote(id, resolve, outcome) {
    try { const { note } = await api('/note', { auctionId: S.id, id, resolve, outcome }); S.data.Notes = S.data.Notes.map(n => n.id === id ? note : n); sorting = null; toast(resolve === 'yes' ? 'Sorted.' : 'Reopened.'); rerender(); } catch (err) { toast(err.message, true); }
  }

  // ----- project page events -----
  async function saveSale(row, msg) {
    try { await save('Sales', [{ auctionId: S.id, ...row }]); Object.assign(S.data.Sales[0], row); toast(msg || 'Saved.'); rerender(); return true; }
    catch (err) { toast(err.message, true); return false; }
  }
  app.addEventListener('toggle', e => { if (e.target.dataset && e.target.dataset.fold) { cardOpen[e.target.dataset.fold] = e.target.open; if (e.target.dataset.fold === 'messages' && e.target.open && S && !S.msgs) loadMessages(); } }, true);
  app.addEventListener('input', e => {
    if (e.target.id === 'card-q') { const c = document.getElementById('closed-q'); if (c && c.value) { c.value = ''; document.getElementById('closed-none').hidden = true; } filterCards(e.target.value); }
    if (e.target.id === 'closed-q') {
      projPage = 1; document.getElementById('closed-none').hidden = !!pageClosed();
    }
    if (e.target.matches('[data-note-text]') && !e.target.closest('form').dataset.noteForm) noteDraft.text = e.target.value;
    if (e.target.matches('[data-note-kind]') && !e.target.closest('form').dataset.noteForm) noteDraft.kind = e.target.value;
    if (e.target.dataset.roleSigner && e.target.checked) return saveRole({ signer: e.target.dataset.roleSigner }, 'Marked as the signer.');
    if (e.target.dataset.roleMain && e.target.checked) return saveRole({ mainContact: e.target.dataset.roleMain }, 'Marked as the main contact.');
    if (e.target.dataset.contactCc) saveContact(e.target.dataset.contactCc, { cc: e.target.checked ? 'yes' : '' }, 'Saved.');
  });
  app.addEventListener('click', async e => {
    const t = e.target, act = t.closest('[data-act]')?.dataset.act;
    if (act === 'new-card') return newProjectModal();
    if (act === 'card-slack-new') return slackModal(true);
    if (act === 'card-slack') return slackModal(false);
    if (act === 'slack-again') { followSlack(); document.getElementById('glance').innerHTML = glanceHtml(S.data.Sales[0]); return; }
    const st = t.closest('[data-slack-start]'); if (st) return slackModal(true, st.dataset.slackStart);
    if (act === 'card-signed') { cardOpen['card-fees'] = true; jump = 'card-fees'; }
    if (act === 'card-signed') return saveSale({ stage: 'prep', contractDate: today() }, 'Moved to active. Check the agreed fees next.');
    if (act === 'quote-delete') {
      const b = t.closest('button'); if (!b.dataset.sure) { b.dataset.sure = 1; b.textContent = 'Tap again to delete'; return; }
      if (await saveSale({ stage: 'lost' }, 'Quote deleted. You can put it back from the Quotes page.')) location.hash = '#quotes'; return;
    }
    if (act === 'go-agreed') { openFees(); return; }
    if (act === 'questionnaire') return questionnaireModal();
    if (act === 'all-todo') { allToDo = true; return route(); }
    if (act === 'link-add' || act === 'link-cancel') { addingLink = act === 'link-add'; document.getElementById('tool-list').innerHTML = toolsHtml(); if (addingLink) document.getElementById('lk-name').focus(); return; }
    const back = t.closest('[data-quote-back]'); if (back) { try { await save('Sales', [{ auctionId: back.dataset.quoteBack, stage: 'estimate' }]); toast('Quote is back.'); route(); } catch (err) { toast(err.message, true); } return; }
    const ld = t.closest('[data-link-del]');
    if (ld) {
      if (!ld.dataset.sure) { ld.dataset.sure = 1; ld.textContent = 'Tap again to remove'; return; }
      try { await save('Links', [{ id: ld.dataset.linkDel, removed: 'yes' }]); homeLinks = homeLinks.filter(l => l.id !== ld.dataset.linkDel); document.getElementById('tool-list').innerHTML = toolsHtml(); } catch (err) { toast(err.message, true); }
      return;
    }
    if (act === 'overhead-save') {
      const box = document.getElementById('overhead');
      t.disabled = true; try { await api('/overhead', { amount: box.value }); delete trial().costs.overhead; toast(box.value.trim() ? 'Overhead saved for every quote.' : 'Overhead is blank.'); loadEstimate(); } catch (err) { t.disabled = false; toast(err.message, true); box.focus(); }
      return;
    }
    if (act === 'reload') return route(true);
    if (act === 'card-reopen') return saveSale({ stage: 'estimate' }, 'Quote is back.');
    if (act === 'edit-agreed') { cardOpen.agreed = true; return rerender(); }
    if (act === 'fees-checked' && S.only) { const p = myPayees()[0]; jump = 'closeout'; try { await savePayee({ feesCheckedBy: me.name, feesCheckedAt: nowIso(), feesCheckedStamp: C.payeeStamp(p) }); toast('Fees confirmed.'); rerender(); } catch (err) { toast(err.message, true); } return; }
    if (act === 'fees-checked') { const due = S.result.payees.filter(p => p.rate !== 'house' && p.key !== 'UNASSIGNED'); if (due.length === 1) { S.selected = due[0].key; jump = 'closeout'; } }
    if (act === 'fees-checked') return saveSale({ feesCheckedBy: me.name, feesCheckedAt: nowIso(), feesCheckedStamp: C.feeStamp(S.result) }, 'Fees confirmed.');
    if (act === 'note-cancel') { editingNote = null; return rerender(); }
    if (act === 'sort-cancel') { sorting = null; return rerender(); }
    if (act === 'dep-cancel') { usingDeposit = null; return rerender(); }
    if (act === 'all-notes') { S.allNotes = !S.allNotes; editingNote = null; const l = document.getElementById('note-list'); l.innerHTML = noteListHtml(); l.scrollTop = 0; l.querySelector('[data-act=all-notes]').focus({ preventScroll: true }); return; }
    if (act === 'all-msgs') { S.allMsgs = true; document.getElementById('message-list').innerHTML = messagesHtml(); return; }
    if (act === 'signer-new') { editContact = null; newSigner = true; return openContacts('ct-name'); }
    if (act === 'signer-change') { editContact = null; return openContacts('ct-name'); }
    if (act === 'contact-cancel') { editContact = null; return rerender(); }
    if (act === 'signer-email') { const w = C.signerOf(S.data.Sales[0], S.data.Contacts); if (w && w.id !== 'client') { editContact = w.id; return openContacts('ct-email'); } cardOpen.details = true; rerender(); const el = document.querySelector('#card-details input[type=email]'); if (el) { el.scrollIntoView({ block: 'center' }); el.focus(); } return; }
    if (act === 'copy-emails') { const all = [S.data.Sales[0].clientEmail, ...C.ccList(S.data.Contacts)].filter(Boolean).join(', '); try { await navigator.clipboard.writeText(all); toast('Copied: ' + all); } catch (err) { toast(all, true); } return; }
    const so = t.closest('[data-note-sort]'); if (so) { sorting = so.dataset.noteSort; rerender(); document.getElementById('sort-how').focus(); return; }
    const ro = t.closest('[data-note-reopen]'); if (ro) return sortNote(ro.dataset.noteReopen, 'no', '');
    const du = t.closest('[data-dep-use],[data-dep-undo]'); if (du) { const undo = !du.dataset.depUse; return saveDeposit(du.dataset.depUse || du.dataset.depUndo, { use: undo ? '' : 'applied', reason: '', decidedBy: undo ? '' : me.name, decidedAt: undo ? '' : nowIso() }, undo ? 'Undone.' : 'Deposit applied to the payout.'); }
    const dw = t.closest('[data-dep-why]'); if (dw) { usingDeposit = dw.dataset.depWhy; return rerender(); }
    const rs = t.closest('button[data-role-signer]'); if (rs) return saveRole({ signer: rs.dataset.roleSigner }, 'Marked as the signer.');
    const ce = t.closest('[data-contact-edit]'); if (ce) { editContact = ce.dataset.contactEdit; return openContacts('ct-name'); }
    const ct = t.closest('[data-copy-text]'); if (ct) { try { await navigator.clipboard.writeText(ct.dataset.copyText); toast('Copied: ' + ct.dataset.copyText); } catch (err) { toast(ct.dataset.copyText); } return; }
    const gone = t.closest('[data-dep-del],[data-contact-del]');
    if (gone) {
      if (!gone.dataset.sure) { gone.dataset.sure = 1; gone.textContent = 'Tap again to remove'; return; }
      if (gone.dataset.depDel) return saveDeposit(gone.dataset.depDel, { removed: 'yes' }, 'Deposit removed.');
      return saveContact(gone.dataset.contactDel, { removed: 'yes' }, 'Contact removed.');
    }
    const ne = t.closest('[data-note-edit]'); if (ne) { editingNote = ne.dataset.noteEdit; return rerender(); }
    const nd = t.closest('[data-note-del]');
    if (nd) {
      if (!nd.dataset.sure) { nd.dataset.sure = 1; nd.textContent = 'Tap again to remove'; return; }
      try { await api('/note', { auctionId: S.id, id: nd.dataset.noteDel, removed: 'yes' }); S.data.Notes = S.data.Notes.filter(n => n.id !== nd.dataset.noteDel); toast('Note removed.'); rerender(); } catch (err) { toast(err.message, true); }
    }
  });
  app.addEventListener('submit', async e => {
    const f = e.target;
    if (f.dataset.sortForm) { e.preventDefault(); return sortNote(f.dataset.sortForm, 'yes', document.getElementById('sort-how').value); }
    if (f.dataset.depGot) { e.preventDefault(); return saveDeposit(f.dataset.depGot, { receivedOn: f.elements.on.value, method: f.elements.how.value.trim() }, 'Deposit marked received.'); }
    if (f.dataset.depOther) { e.preventDefault(); return saveDeposit(f.dataset.depOther, { use: 'other', reason: f.elements.why.value.trim(), decidedBy: me.name, decidedAt: nowIso() }, 'Saved.'); }
    if (f.id === 'deposit-form') {
      e.preventDefault();
      const v = id => (document.getElementById(id) || { value: '' }).value.trim(), on = v('dep-on');
      const row = { id: `D${Date.now().toString(36)}${Math.random().toString(36).slice(2, 6)}`, auctionId: S.id, payeeKey: v('dep-payee') || 'CLIENT', amount: v('dep-amt'), askedOn: on ? '' : today(), receivedOn: on, method: v('dep-how'), note: v('dep-note'), addedBy: me.name, addedAt: nowIso() };
      try { await save('Deposits', [row]); S.data.Deposits.push(row); toast('Deposit added.'); rerender(); } catch (err) { toast(err.message, true); }
      return;
    }
    if (f.id === 'link-form') {
      e.preventDefault();
      const v = id => document.getElementById(id).value.trim();
      const row = { id: `L${Date.now().toString(36)}${Math.random().toString(36).slice(2, 6)}`, title: v('lk-name'), url: v('lk-url'), note: v('lk-note'), addedBy: me.name, addedAt: nowIso() };
      try { await save('Links', [row]); homeLinks.push(row); addingLink = false; document.getElementById('tool-list').innerHTML = toolsHtml(); toast('Link added.'); } catch (err) { toast(err.message, true); }
      return;
    }
    if (f.id === 'contact-form') {
      e.preventDefault();
      const v = id => document.getElementById(id).value.trim();
      if (!v('ct-email') && !v('ct-phone')) return toast('Add an email or a phone number.', true);
      const who = { name: v('ct-name'), relation: v('ct-rel'), email: v('ct-email').toLowerCase(), phone: v('ct-phone') };
      if (editContact && S.data.Contacts.some(c => c.id === editContact)) { const id = editContact; editContact = null; return saveContact(id, who, 'Saved.'); }
      const id = `K${Date.now().toString(36)}${Math.random().toString(36).slice(2, 6)}`, on = x => (document.getElementById(x) || {}).checked, roles = { ...(on('ct-signer') ? { signer: id } : {}), ...(on('ct-main') ? { mainContact: id } : {}) };
      await saveContact(id, { ...who, cc: document.getElementById('ct-cc').checked && v('ct-email') ? 'yes' : '', addedBy: me.name, addedAt: nowIso() }, 'Contact added.');
      if (Object.keys(roles).length && S.data.Contacts.some(c => c.id === id)) await saveRole(roles, 'Contact added.');
      return;
    }
    if (f.dataset.noteForm !== undefined) {
      e.preventDefault();
      const btn = f.querySelector('[type=submit]'), id = f.dataset.noteForm; btn.disabled = true;
      try {
        const tell = f.querySelector('[data-tell]'), { note, pings } = await api('/note', { auctionId: S.id, ...(id ? { id } : {}), ...(tell ? { tell: [...tell.querySelectorAll('[data-note-tell]:checked')].map(x => x.dataset.noteTell), urgent: tell.querySelector('[data-note-urgent]').checked ? 'yes' : '' } : {}), text: f.querySelector('[data-note-text]').value, ...(id ? {} : { step: C.stepOf(S.data.Sales[0]) }), kind: f.querySelector('[data-note-kind]').value, forPayout: f.querySelector('[data-note-pay]').checked ? 'yes' : '' });
        if (id) { S.data.Notes = S.data.Notes.map(n => n.id === id ? note : n); editingNote = null; } else { S.data.Notes.push(note); noteDraft.text = noteDraft.kind = ''; }
        saidNote(id ? 'Note updated.' : 'Note added.', pings); rerender();
      } catch (err) { btn.disabled = false; toast(err.message, true); }
    } else if (f.id === 'card-details') {
      e.preventDefault();
      const s = S.data.Sales[0], row = {};
      f.querySelectorAll('[data-card-field]').forEach(i => { const k = i.dataset.cardField, v = i.value.trim(), old = i.type === 'date' ? C.dayOf(s[k]) : String(s[k] || ''); if (v !== old) row[k] = v; });
      if (row.name === '') return toast('The project needs a name.', true);
      if (!Object.keys(row).length) return toast('Nothing changed.');
      cardOpen.details = false; await saveSale({ ...row, ...(row.clientEmail !== undefined ? called('cd-called') : {}) });
    } else if (f.id === 'pay-form') {
      e.preventDefault();
      const row = {}; f.querySelectorAll('[data-pay]').forEach(i => { row[i.dataset.pay] = i.value.trim(); }); if (row.checkNo === undefined) row.checkNo = '';
      const wrong = Steps.paymentProblem(row); if (wrong) return toast(wrong, true);
      const p = S.result.payees.find(x => x.key === S.selected), b = f.querySelector('[type=submit]'); b.disabled = true;
      try { await savePayee({ ...row, payAmount: p.payout, payRecordedBy: me.name, payRecordedAt: nowIso(), achPostedAt: '', achPostedBy: '' }); paying = null; toast('Saved.'); rerender(); } catch (err) { b.disabled = false; toast(err.message, true); }
    } else if (f.id === 'ach-back') {
      e.preventDefault(); const b = f.querySelector('[type=submit]'); b.disabled = true;
      try { const r = await api('/money', { auctionId: S.id, what: 'achback', payeeKey: S.selected, why: document.getElementById('ach-back-why').value }); Object.assign(S.data.Payees.find(x => String(x.payeeKey) === S.selected), r.payee); asking = ''; recompute(); toast('Saved. Get their bank details again, or pay by check.'); rerender(); } catch (err) { b.disabled = false; toast(err.message, true); }
    } else if (f.id === 'no-mail') {
      e.preventDefault(); const b = f.querySelector('[type=submit]'); b.disabled = true;
      try { const r = await api('/client-email', { auctionId: S.id, payeeKey: S.selected, kind: 'sent', how: 'none', why: document.getElementById('no-mail-why').value }); asking = ''; await payeeDone(r.row); } catch (err) { b.disabled = false; toast(err.message, true); }
    } else if (f.id === 'consignor-form') {
      e.preventDefault();
      const v = id => document.getElementById(id).value.trim(), p = myPayees()[0], was = p.row || {}, row = { name: v('cn-name') || p.key, email: v('cn-email'), checkTo: v('ck-to'), checkAddress: v('ck-addr') };
      const check = row.checkTo !== (was.checkTo || '') || row.checkAddress !== (was.checkAddress || '');
      if (!check && row.name === p.name && row.email === p.email) return toast('Nothing changed.');
      try { await savePayee({ ...row, ...called('cn-called'), ...(check ? { checkToBy: me.name, checkToAt: nowIso() } : {}) }); toast('Saved.'); rerender(); } catch (err) { toast(err.message, true); }
    } else if (f.id === 'check-form') {
      e.preventDefault();
      const s = S.data.Sales[0], row = { checkTo: document.getElementById('ck-to').value.trim(), checkAddress: document.getElementById('ck-addr').value.trim() }, how = document.getElementById('ck-how'), pick = how && how.value !== (s.payChoice || '') ? { payChoice: how.value, payChoiceBy: me.name, payChoiceAt: nowIso() } : null;
      if (row.checkTo === (s.checkTo || '') && row.checkAddress === (s.checkAddress || '') && !pick) return toast('Nothing changed.');
      cardOpen.check = false; const check = row.checkTo !== (s.checkTo || '') || row.checkAddress !== (s.checkAddress || '');
      if (await saveSale({ ...(check ? { ...row, ...called('ck-called'), checkToBy: me.name, checkToAt: nowIso() } : {}), ...pick }, 'Saved.') && pick) { await loadSale(S.id); rerender(); }
    } else if (f.id === 'extra-form') {
      e.preventDefault(); const what = document.getElementById('cl-what').value.trim();
      const row = { id: `${S.id}-${Date.now().toString(36)}x`, auctionId: S.id, payeeKey: 'CLIENT', kind: 'other', label: what ? `Extra cleanout: ${what}` : 'Extra cleanout cost', amount: document.getElementById('cl-extra').value, status: 'open', addedBy: me.name, addedAt: nowIso() };
      f.querySelector('[type=submit]').disabled = true;
      try { await save('Fees', [row]); S.data.Fees.push(row); toast('Added to fees.'); rerender(); } catch (err) { toast(err.message, true); rerender(); }
    } else if (f.id === 'agreed-form') {
      e.preventDefault();
      const s = S.data.Sales[0], num = id => Number(document.getElementById(id).value) || 0, fresh = { status: 'open', waiveReason: '', decidedBy: '', decidedAt: '' };
      const rows = [], gone = [];
      const want = (old, key, val, make, also) => {
        if (val > 0 && old) rows.push({ id: old.id, auctionId: S.id, agreed: 'yes', [key]: String(val), ...also, ...(Number(old[key]) === val && !(also && Number(also.amount) !== M.sortRate(old)) ? {} : fresh) });
        else if (val > 0) rows.push({ id: `${S.id}-${Date.now().toString(36)}${key[0]}`, auctionId: S.id, payeeKey: 'CLIENT', agreed: 'yes', ...make, [key]: String(val), ...also, ...fresh, addedBy: me.name, addedAt: nowIso() });
        else if (old) gone.push(old.id);
      };
      const cleanout = num('ag-clean');
      want(agreedClean(), 'amount', cleanout, { kind: 'other', label: 'Cleanout' });
      want(agreedSort(), 'qty', num('ag-sort'), { kind: 'sort', label: 'Sorting fee' }, { amount: String(num('ag-rate') || M.FEES.sort.unit) });
      f.querySelector('[type=submit]').disabled = true;
      try {
        if (rows.length) await save('Fees', rows);
        rows.forEach(r => { const old = S.data.Fees.find(x => x.id === r.id); old ? Object.assign(old, r) : S.data.Fees.push(r); });
        for (const id of gone) { await api('/remove', { tab: 'Fees', row: { id } }); S.data.Fees = S.data.Fees.filter(x => x.id !== id); }
        cardOpen.agreed = false; if (s.stage === 'prep' && !s.feesConfirmedAt) jump = 'planning'; // on to the next step
        await saveSale({ minFee: num('ag-min') ? String(num('ag-min')) : '', ...(cleanout > 0 ? { cleanout: 'yes' } : {}), ...(s.stage === 'estimate' ? {} : { feesConfirmedBy: me.name, feesConfirmedAt: nowIso() }) }, s.stage === 'estimate' ? 'Quote saved.' : 'Agreed fees saved.');
      } catch (err) { toast(err.message, true); rerender(); }
    }
  });

  // ---------- routing & events ----------
  let cameFrom = null; // the list a project was opened from, so Back returns there
  let profitPage = null; // profit.js. The server decides who may load it
  function rerender() { Saved.keep(() => route(true)); }
  function route(keep) {
    document.title = 'Projects · Bird’s Nest Auctions';
    if (!session) return renderLogin();
    const h = decodeURIComponent(location.hash.slice(1));
    const parts = h.split('/');
    if (S) S.only = ''; // set again when one consignor's page opens
    cameFrom = TABS.find(t => t[0] === parts[0]) || cameFrom;
    if (!keep && !['sale', 'statement', 'card', 'pickup', ...FORMS].includes(parts[0])) S = null;
    if (parts[0] === 'card' && parts[1]) return renderCard(parts[1], keep);
    if (parts[0] === 'consignment') return consignment().board(keep, parts[1]);
    if (parts[0] === 'checkin' && parts[1]) return consignment().checkIn(parts[1], keep);
    if (parts[0] === 'pickup' && parts[1]) return renderPickup(parts[1]);
    if (FORMS.includes(parts[0]) && parts[1] && (parts[0] === 'visit' || walksOn(parts[0]))) return renderForm(parts[0], parts[1]);
    if (TABS.some(t => t[0] === parts[0])) { if (!keep && !movedNow) moveClosed(); movedNow = false; }
    if (['cards', 'prep', 'live'].includes(parts[0])) return renderCards();
    if (['quotes', 'cleanout'].includes(parts[0])) return renderPhase(parts[0]);
    if (parts[0] === 'sale' && parts[1]) return renderSale(parts[1], parts[2]);
    if (parts[0] === 'statement' && parts[1]) return renderStatement(parts[1], parts[2], parts[3] === 'internal');
    if (parts[0] === 'refunds') return R && keep ? drawRefunds() : renderRefunds();
    if (parts[0] === 'paid') return renderPaid();
    if (parts[0] === 'payout') return renderPayouts();
    if (parts[0] === 'profit') { profitPage = profitPage || window.Profit.page({ api, esc, app, nav, toast, whole, day, fail, loading, inner, stampAt }); return parts[1] ? profitPage.detail(parts[1], keep) : profitPage.list(keep); }
    return renderHome();
  }
  checks = window.CheckTracking.page({ app, api, save, esc, money, stampAt, toast, me: () => me.name, sale: () => S, redraw: () => { recompute(); rerender(); } });
  window.addEventListener('hashchange', e => { if (Saved.stay(e)) return; window.scrollTo(0, 0); route(); });

  app.addEventListener('click', async e => {
    const t = e.target;
    const go = t.closest('[data-go]'); if (go && !t.closest('a,button,select,input')) { location.hash = go.dataset.go; return; }
    const act = t.closest('[data-act]')?.dataset.act;
    if (act === 'signout') return Saved.ask(signOut, 'Sign out without saving') || signOut();
    if (act === 'add-sale') return addSaleModal();
    if (act === 'confirm-setup') {
      try { await save('Sales', [{ auctionId: S.id, needsSetup: '' }]); S.data.Sales[0].needsSetup = ''; toast('Confirmed.'); rerender(); } catch (err) { toast(err.message, true); }
      return;
    }
    if (act === 'refunds-file') return refundsFile();
    if (act === 'go-fees') return document.getElementById('fees').scrollIntoView({ behavior: 'smooth' });
    if (act === 'go-deposit') return document.getElementById('fee-deposit').scrollIntoView({ behavior: 'smooth' });
    if (act === 'go-check') return document.getElementById('fee-check').scrollIntoView({ behavior: 'smooth' });
    if (act === 'grace-end') { t.disabled = true; return setGrace({ end: true }); }
    if (act === 'waive-cancel') { waiving = null; return rerender(); }
    if (act === 'rm-sure') { const f = document.getElementById('removal-form'); f.dataset.sure = String(Number(document.getElementById('rm-qty').value)); return f.requestSubmit(); }
    if (act === 'add-fee') {
      if (t.closest('#rm-sure')) { document.getElementById('removal-form').reset(); document.getElementById('rm-sure').innerHTML = ''; feeKind = 'pickup'; document.getElementById('fee-add').innerHTML = addFeeHtml(); }
      const pick = document.getElementById('fee-kind'); pick.scrollIntoView({ block: 'center' }); return pick.focus();
    }
    if (act === 'use-last') {
      const l = S.last.was; document.getElementById('cn-name').value = l.name || ''; document.getElementById('cn-email').value = l.email || document.getElementById('cn-email').value;
      document.getElementById('ck-to').value = l.checkTo; document.getElementById('ck-addr').value = l.checkAddress; document.getElementById('last-time').innerHTML = '';
      return toast('Filled in. Check it, then save.');
    }
    if (act === 'check-same') {
      const s = S.data.Sales[0]; if (!s.clientName && !s.address) return toast('No client name or project address is entered yet.', true);
      document.getElementById('ck-to').value = s.clientName || ''; document.getElementById('ck-addr').value = s.address || '';
      return toast('Filled in. Check it against the contract, then save.');
    }
    if (act === 'add-cleanout' || act === 'remove-cleanout') {
      const row = { auctionId: S.id, cleanout: act === 'add-cleanout' ? 'yes' : '' };
      const left = act === 'remove-cleanout' && S.data.Fees.some(isCleanoutFee);
      try { await save('Sales', [row]); Object.assign(S.data.Sales[0], row); toast(left ? 'Cleanout removed. Its fee is still logged under Fees.' : 'Saved.'); rerender(); } catch (err) { toast(err.message, true); }
      return;
    }
    const fs = t.closest('[data-fee-set]'); if (fs) return decideFee(fs.dataset.feeKey, fs.dataset.feeSet);
    const fw = t.closest('[data-fee-waive]'); if (fw) { waiving = fw.dataset.feeWaive; gracing = !!fw.dataset.grace; rerender(); document.getElementById(gracing ? 'grace-until' : 'waive-why').focus(); return; }
    if (act === 'paid-outside') {
      const due = S.result.payees.filter(p => p.rate !== 'house' && p.key !== 'UNASSIGNED' && !(p.row || {}).paidAt);
      document.getElementById('paid-outside').innerHTML = `<section class="panel"><h2>Paid outside the portal</h2>
        <p class="meta">For a sale whose checks already went out the old way. This records them and moves the sale to Paid without the close-out steps. Leave a check number blank if you don’t have it, and the amount blank if it matches the tool.</p>
        ${S.result.flags.some(f => f.kind === 'fee') ? '<div class="warnbox">This sale still has fees nobody charged or waived. Check them first if the money hasn’t gone out yet.</div>' : ''}
        <form id="po-form" style="display:grid;gap:10px">
          ${due.map((p, i) => `<div class="row"><span style="min-width:180px;flex:1"><b>${esc(p.name)}</b><div class="meta">The tool worked out ${money(p.payout)}</div></span>
            <label class="field" for="po-amt-${i}">Amount paid<input type="number" id="po-amt-${i}" min="0.01" step="0.01" placeholder="${p.payout > 0 ? p.payout.toFixed(2) : ''}" style="width:120px"></label>
            <label class="field" for="po-how-${i}">How<select id="po-how-${i}">${Object.entries(Steps.METHODS).map(([k, x]) => `<option value="${k}">${x.name}</option>`).join('')}</select></label>
            <label class="field" for="po-chk-${i}">Check number<input type="text" id="po-chk-${i}" style="width:120px"></label>
            <label class="field" for="po-date-${i}">Mailed on<input type="date" id="po-date-${i}"></label></div>`).join('') || '<p class="empty">No unpaid payees on this sale.</p>'}
          <label class="field" for="po-note">Note<input type="text" id="po-note" placeholder="e.g. Paid from the spreadsheet, Oct 30"></label>
          <div class="row"><button class="btn primary" type="submit">Mark paid</button><button class="btn" type="button" data-act="paid-outside-cancel">Cancel</button></div>
        </form></section>`;
      document.getElementById('po-form').addEventListener('submit', async ev => {
        ev.preventDefault();
        const note = document.getElementById('po-note').value.trim(), now = nowIso();
        const rows = due.map((p, i) => ({ auctionId: S.id, payeeKey: p.key, name: p.name, email: p.email, rate: p.rate, payout: p.payout,
          checkNo: document.getElementById('po-chk-' + i).value.trim(), mailedOn: document.getElementById('po-date-' + i).value, paidAt: now, paidBy: me.name, paidOutside: 'yes',
          payMethod: document.getElementById('po-how-' + i).value, payAmount: document.getElementById('po-amt-' + i).value || p.payout }));
        try {
          if (rows.length) await save('Payees', rows);
          await save('Sales', [{ auctionId: S.id, stage: 'paid', paidOutside: 'yes', paidOutsideNote: note, needsSetup: '' }]);
          S = null; toast('Marked paid outside the portal. It’s on the Paid page.'); location.hash = '#paid';
        } catch (err) { toast(err.message, true); }
      });
      document.getElementById('paid-outside').scrollIntoView({ behavior: 'smooth' });
      return;
    }
    if (act === 'paid-outside-cancel') { document.getElementById('paid-outside').innerHTML = ''; return; }
    if (act === 'load-link') {
      const rowEl = document.getElementById('link-row'); rowEl.innerHTML = '<span class="meta">Loading BidPath auctions…</span>';
      try {
        const [list, have] = await Promise.all([api('/auctions'), api('/overview')]);
        const known = new Set(have.Sales.map(x => String(x.auctionId)));
        const fresh = new Set(have.Sales.filter(x => x.createdBy === 'Morning sync' && x.stage === 'open' && !x.clientName).map(x => String(x.auctionId))); // added by the morning refresh, so a project can take its place
        const free = list.filter(a => !known.has(String(a.id)) || fresh.has(String(a.id))).sort((a, b) => (a.status === 'CLOSED') - (b.status === 'CLOSED') || Number(b.id) - Number(a.id));
        rowEl.innerHTML = `<label class="field" for="link-pick">BidPath auction<select id="link-pick"><option value="">Choose…</option>${free.map(a => `<option value="${esc(a.id)}">${esc(a.name)} · ${a.status === 'CLOSED' ? 'closed' : a.status === 'UPCOMING' ? 'upcoming' : 'live'}${a.closeDate ? ', closes ' + fmtShort(a.closeDate) : ''}</option>`).join('')}</select></label>
          <button class="btn primary" data-act="do-link">Link</button>`;
      } catch (err) { rowEl.innerHTML = `<span class="badbox">${esc(err.message)}</span>`; }
      return;
    }
    if (act === 'do-link') {
      const to = document.getElementById('link-pick').value; if (!to) return toast('Choose the BidPath auction first.', true);
      const b = t.closest('button'); b.disabled = true; b.textContent = 'Linking…';
      try { await api('/link', { from: S.id, auctionId: to }); S = null; toast('Linked. Fees moved over and lots are syncing.'); location.hash = '#sale/' + to; }
      catch (err) { b.disabled = false; b.textContent = 'Link'; toast(err.message, true); }
      return;
    }
    if (act === 'print') return window.print();
    if (act === 'sync') {
      const b = t.closest('button'); b.disabled = true; b.textContent = 'Pulling from BidPath…';
      try { const id = S.id; const r = await api('/sync', { auctionId: id }); S = null; await loadSale(id); toast(`Pulled ${r.synced} lots${r.newRefunds ? `, found ${r.newRefunds} refund${r.newRefunds === 1 ? '' : 's'} to review` : ''}${r.neverPaid ? `, ${r.neverPaid} lot${r.neverPaid === 1 ? '' : 's'} on canceled invoices` : ''}.`); rerender(); }
      catch (err) { toast(err.message, true); b.disabled = false; b.textContent = 'Refresh from BidPath'; }
      return;
    }
    // Pull every auction waiting on a payout, one at a time so BidPath isn't flooded.
    if (act === 'check-all') {
      const b = t.closest('button'), missed = []; b.disabled = true; b.textContent = 'Checking…';
      try {
        const cons = /^#consignment/.test(location.hash), ids = new Set((await api('/overview')).Sales.filter(s => (s.type === 'consignment') === cons).map(s => String(s.auctionId))), list = (await api('/decisions')).filter(d => ids.has(String(d.auctionId)));
        for (let i = 0; i < list.length; i++) {
          if (!document.contains(b)) return; // they moved on
          b.textContent = `Checking ${i + 1} of ${list.length}…`;
          try { await api('/sync', { auctionId: list[i].auctionId }); } catch (err) { if (err.status === 401) throw err; missed.push(list[i].name); }
        }
        if (!document.contains(b)) return;
        await route(true); toast(missed.length ? `Couldn’t check ${missed.join(', ')}. Try again in a minute.` : 'Every auction is checked.', !!missed.length);
      } catch (err) { b.disabled = false; b.textContent = 'Check every auction now'; toast(err.message, true); }
      return;
    }
    const mm = t.closest('[data-mm]');
    if (mm) {
      const f = S.result.flags[mm.dataset.mm], rows = f.lots.map(no => ({ auctionId: S.id, lotNo: no, payeeOverride: mm.dataset.to })); mm.disabled = true;
      try { await save('Lots', rows); rows.forEach(x => { lotRow(x.lotNo).payeeOverride = x.payeeOverride; }); toast('Saved.'); rerender(); } catch (err) { mm.disabled = false; toast(err.message, true); }
      return;
    }
    const ch = t.closest('[data-adj-change]'); if (ch) { fixing = ch.dataset.adjChange; return rerender(); }
    if (t.closest('[data-adj-stop]')) { fixing = null; return rerender(); }
    const st = t.closest('[data-sent]');
    if (st) {
      st.disabled = true;
      try { const row = await api('/refund-sent', { auctionId: S.id, key: st.dataset.sent, undo: !!st.dataset.undo }); Object.assign(S.data.Sales[0], row); toast(st.dataset.undo ? 'Back on the list.' : 'Saved with your name.'); rerender(); } catch (err) { st.disabled = false; toast(err.message, true); }
      return;
    }
    const xf = t.closest('[data-extra-fill]');
    if (xf) { const box = document.getElementById('extra-item'); box.open = true; document.getElementById('xi-bill').value = xf.dataset.extraFill; box.scrollIntoView({ behavior: 'smooth', block: 'center' }); return document.getElementById('xi-name').focus(); }
    const xr = t.closest('[data-extra-remove]');
    if (xr) {
      xr.disabled = true;
      try { const row = await api('/extra-item', { auctionId: S.id, lotNo: xr.dataset.extraRemove, remove: true }); Object.assign(lotRow(row.lotNo), row); toast('Removed.'); rerender(); } catch (err) { xr.disabled = false; toast(err.message, true); }
      return;
    }
    const nr = t.closest('[data-no-refund]');
    if (nr) {
      const f = S.result.flags[nr.dataset.noRefund], why = 'No refund was given'; nr.disabled = true;
      try { await save('Lots', [{ auctionId: S.id, lotNo: f.lotNo, billOk: why }]); lotRow(f.lotNo).billOk = JSON.stringify({ by: me.name, at: nowIso(), why }); toast('Saved.'); rerender(); } catch (err) { nr.disabled = false; toast(err.message, true); }
      return;
    }
    const rr = t.closest('[data-refund-remove]');
    if (rr) {
      try { await api('/refund', { auctionId: S.id, lotNo: rr.dataset.refundRemove, remove: true }); adjFor(rr.dataset.refundRemove).status = 'void'; toast('Removed.'); rerender(); } catch (err) { toast(err.message, true); }
      return;
    }
    const ls = t.closest('[data-lot-set]');
    if (ls) {
      const row = { auctionId: S.id, lotNo: ls.dataset.lotSet, [ls.dataset.field]: ls.dataset.val };
      try { await save('Lots', [row]); Object.assign(lotRow(row.lotNo), row); toast('Saved.'); rerender(); } catch (err) { toast(err.message, true); }
      return;
    }
    const as = t.closest('[data-assign]');
    if (as) {
      const v = document.getElementById('un-' + as.dataset.assign).value.trim(); if (!v) return toast('Type initials or an email first.', true);
      const key = v.includes('@') ? v.toLowerCase() : v.toUpperCase();
      try { await save('Lots', [{ auctionId: S.id, lotNo: as.dataset.assign, payeeOverride: key }]); lotRow(as.dataset.assign).payeeOverride = key; toast('Assigned.'); rerender(); } catch (err) { toast(err.message, true); }
      return;
    }
    const sel = t.closest('[data-select]'); if (sel) { S.selected = sel.dataset.select || null; rerender(); if (S.selected) setTimeout(() => document.getElementById('closeout')?.scrollIntoView({ behavior: 'smooth' }), 50); return; }
    const pt = t.closest('[data-payee-toggle]');
    if (pt) { const f = pt.dataset.payeeToggle, p = S.result.payees.find(x => x.key === S.selected); try { await savePayee({ [f]: truthy((p.row || {})[f]) ? '' : 'TRUE' }); rerender(); } catch (err) { toast(err.message, true); } return; }
    const ml = t.closest('[data-mail]'); if (ml) { ml.disabled = true; await mailModal(ml.dataset.mail); ml.disabled = false; return; }
    const ak = t.closest('[data-asking]'); if (ak) { asking = ak.dataset.asking ? `${payeeId()}|${ak.dataset.asking}` : ''; return rerender(); }
    const rp = t.closest('[data-reply]');
    if (rp) {
      const v = rp.dataset.reply; rp.disabled = true;
      try { await savePayee({ clientReply: v, replyBy: me.name, replyAt: nowIso(), ...(v === 'changed' ? {} : { confirmPayout: S.result.payees.find(x => x.key === S.selected).payout }) }); asking = ''; toast('Saved.'); rerender(); } catch (err) { rp.disabled = false; toast(err.message, true); }
      return;
    }
    const ac = t.closest('[data-ach]');
    if (ac) {
      const v = ac.dataset.ach, by = me.name, now = nowIso(), tick = document.getElementById('ach-name'), call = document.getElementById('ach-called');
      if ((v === 'link' || v === 'ready') && call && !call.checked) return toast('Call them first, then tick the box.', true);
      if (v === 'ready' && !(tick && tick.checked)) return toast('Check the name in Stripe first, then tick the box.', true);
      const row = { ach: { payBy: 'ach' }, link: { achLinkAt: now, achLinkBy: by }, ready: { achReadyAt: now, achReadyBy: by }, posted: { achPostedAt: now, achPostedBy: by }, check: { payBy: 'check', achCalledAt: '', achCalledBy: '', achLinkAt: '', achLinkBy: '', achReadyAt: '', achReadyBy: '' } }[v]; if (call && call.checked) Object.assign(row, { achCalledAt: now, achCalledBy: by });
      ac.disabled = true;
      try { await savePayee(row); asking = ''; paying = null; toast(v === 'check' ? 'Changed to a check.' : v === 'ach' ? 'Changed to ACH.' : 'Saved.'); rerender(); } catch (err) { ac.disabled = false; toast(err.message, true); }
      return;
    }
    if (t.closest('[data-pay-change]')) { const row = S.result.payees.find(x => x.key === S.selected).row || {}; paying = { of: payeeId(), payMethod: Steps.methodOf(row), checkNo: row.checkNo || '', mailedOn: String(row.mailedOn || '').slice(0, 10), payNote: row.payNote || '' }; return rerender(); }
    const rd = t.closest('[data-removal-del]');
    if (rd) {
      const p = S.result.payees.find(x => x.key === rd.dataset.removalDel); rd.disabled = true;
      try { for (const old of p ? [...p.removals] : []) { await api('/remove', { tab: 'Fees', row: { id: old.id } }); S.data.Fees = S.data.Fees.filter(f => f.id !== old.id); } toast('Removal fee cleared.'); } catch (err) { toast(err.message, true); }
      return rerender();
    }
    const fd = t.closest('[data-fee-del]');
    if (fd) { try { await api('/remove', { tab: 'Fees', row: { id: fd.dataset.feeDel } }); S.data.Fees = S.data.Fees.filter(f => f.id !== fd.dataset.feeDel); toast('Fee removed.'); rerender(); } catch (err) { toast(err.message, true); } return; }
    const rf = t.closest('[data-rfilter]'); if (rf) { refundFilter = rf.dataset.rfilter; drawRefunds(); return; }
  });

  app.addEventListener('change', async e => {
    const t = e.target;
    if (t.id === 'pay-how') { // the number box and the date change with it, and what's typed stays
      const f = document.getElementById('pay-form'), v = { of: payeeId() }; f.querySelectorAll('[data-pay]').forEach(i => { v[i.dataset.pay] = i.value; }); if (v.checkNo === undefined) v.checkNo = '';
      paying = v; f.outerHTML = payFormHtml(S.result.payees.find(x => x.key === S.selected).row || {}); document.getElementById('pay-how').focus(); return;
    }
    if (t.id === 'fee-kind') { feeKind = t.value; document.getElementById('fee-add').innerHTML = addFeeHtml(); return; }
    if (t.dataset.lotrate) {
      let v = t.value;
      if (v === 'custom') {
        const box = document.createElement('span');
        box.innerHTML = ` <input type="number" min="0" max="100" step="1" style="width:64px;font-size:12.5px;padding:2px 4px" aria-label="Client percent" placeholder="%"> <button class="btn small" type="button">Set</button>`;
        t.after(box);
        box.querySelector('button').addEventListener('click', async () => {
          const pct = Number(box.querySelector('input').value);
          if (!(pct >= 0 && pct <= 100)) return toast('Enter the client’s percent, 0 to 100.', true);
          try { await save('Lots', [{ auctionId: S.id, lotNo: t.dataset.lotrate, lotRate: String(pct) }]); lotRow(t.dataset.lotrate).lotRate = String(pct); toast('Saved.'); rerender(); } catch (err) { toast(err.message, true); }
        });
        return;
      }
      try { await save('Lots', [{ auctionId: S.id, lotNo: t.dataset.lotrate, lotRate: v, gsOverride: '' }]); Object.assign(lotRow(t.dataset.lotrate), { lotRate: v, gsOverride: '' }); toast('Saved.'); rerender(); } catch (err) { toast(err.message, true); }
      return;
    }
    if (t.dataset.lotfee) {
      const key = t.dataset.lotfee, id = M.lotFeeId(S.data.Sales[0], key), rest = () => S.data.Fees.filter(f => f.id !== id);
      const fee = { id, auctionId: S.id, payeeKey: key, kind: 'perLot', label: M.FEES.perLot.name, status: 'charged', waiveReason: '', addedBy: me.name, addedAt: nowIso(), decidedBy: me.name, decidedAt: nowIso() };
      try {
        if (t.checked) { await save('Fees', [fee]); S.data.Fees = [...rest(), fee]; } else { await api('/remove', { tab: 'Fees', row: { id } }); S.data.Fees = rest(); }
        toast('Saved.'); rerender();
      } catch (err) { t.checked = !t.checked; toast(err.message, true); }
      return;
    }
    if (t.dataset.rate) {
      const p = S.result.payees.find(x => x.key === t.dataset.rate);
      try { await save('Payees', [{ auctionId: S.id, payeeKey: p.key, name: p.name, email: p.email, rate: t.value, rateReason: `Set by ${me.name}` }]);
        const ex = S.data.Payees.find(x => String(x.payeeKey) === p.key); ex ? (ex.rate = t.value) : S.data.Payees.push({ payeeKey: p.key, name: p.name, email: p.email, rate: t.value });
        toast('Saved.'); rerender(); } catch (err) { toast(err.message, true); }
      return;
    }
    if (t.dataset.sale) {
      const f = t.dataset.sale;
      try { await save('Sales', [{ auctionId: S.id, [f]: t.value.trim() }]); S.data.Sales[0][f] = t.value.trim(); toast('Saved.'); if (['type', 'name', 'clientName', 'clientEmail'].includes(f)) rerender(); } catch (err) { toast(err.message, true); }
      return;
    }
    if (t.dataset.settled) { // what a consignor owed has come in
      const row = { auctionId: S.id, payeeKey: t.dataset.settled, settledOn: t.value }, p = S.result.payees.find(x => x.key === t.dataset.settled);
      try { await save('Payees', [row]); const old = S.data.Payees.find(x => x.payeeKey === row.payeeKey); old ? Object.assign(old, row) : S.data.Payees.push({ ...(p && p.row), ...row }); toast('Saved.'); rerender(); } catch (err) { toast(err.message, true); }
      return;
    }
    if (t.dataset.fixdone) {
      const a = R.adjs.find(x => x.id === t.dataset.fixdone);
      try { await save('Adjustments', [{ id: a.id, auctionId: a.auctionId, fixDone: t.checked ? 'TRUE' : '' }]); a.fixDone = t.checked ? 'TRUE' : ''; drawRefunds(); } catch (err) { toast(err.message, true); }
    }
  });

  app.addEventListener('submit', async e => {
    if (e.target.dataset.billOk !== undefined) {
      e.preventDefault();
      const f = S.result.flags[e.target.dataset.billOk], why = e.target.querySelector('input').value.trim(), btn = e.target.querySelector('button'); if (!why) return toast('Say what you found.', true);
      btn.disabled = true;
      try { await save('Lots', f.lots.map(no => ({ auctionId: S.id, lotNo: no, billOk: why }))); f.lots.forEach(no => { lotRow(no).billOk = JSON.stringify({ by: me.name, at: nowIso(), why }); }); toast('Saved.'); rerender(); } catch (err) { btn.disabled = false; toast(err.message, true); }
      return;
    }
    if (!['refund-form', 'overpaid-form', 'billed-form'].includes(e.target.id)) return;
    e.preventDefault();
    const b = e.target.querySelector('[type=submit]'), val = k => document.getElementById(k).value.trim(); b.disabled = true;
    try {
      if (e.target.id === 'billed-form') {
        const row = await api('/extra-item', { auctionId: S.id, billNo: val('xi-bill'), name: val('xi-name'), price: val('xi-price'), payeeKey: (document.getElementById('xi-who') || {}).value, note: val('xi-note') });
        S.data.Lots.push(row); jump = 'extra-item'; toast('Added to the payout.');
      } else if (e.target.id === 'refund-form') {
        const row = await api('/refund', { auctionId: S.id, lotNo: val('rf-lot'), amount: val('rf-amt'), note: val('rf-note') });
        S.data.Adjustments = S.data.Adjustments.filter(a => a.id !== row.id).concat(row); jump = 'decide'; toast('Added. Now choose whether the client is still paid.');
      } else {
        const sale = S.data.Sales[0], row = { auctionId: S.id, overpaidOk: sale.overpaid, overpaidNote: val('op-note'), overpaidBy: me.name, overpaidAt: nowIso() };
        await save('Sales', [row]); Object.assign(sale, row); toast('Saved.');
      }
      rerender();
    } catch (err) { b.disabled = false; toast(err.message, true); }
  });
  app.addEventListener('submit', async e => {
    const form = e.target;
    if (form.id === 'grace-form') { e.preventDefault(); return setGrace({ until: document.getElementById('grace-until').value, why: document.getElementById('waive-why').value.trim() }); }
    if (!form.dataset.waiveForm && !['fee-form', 'removal-form', 'cleanout-fee'].includes(form.id)) return;
    e.preventDefault();
    const isEst = S.data.Sales[0].type !== 'consignment';
    const val = id => { const el = document.getElementById(id); return el ? el.value.trim() : ''; };
    if (form.dataset.waiveForm) return val('waive-why') ? decideFee(form.dataset.waiveForm, 'waived', val('waive-why')) : toast('Say why the fee is being waived.', true);
    const base = { id: `${S.id}-${Date.now().toString(36)}`, auctionId: S.id, status: 'open', addedBy: me.name, addedAt: nowIso() };
    const add = async fee => { try { await save('Fees', [fee]); S.data.Fees.push(fee); toast('Added.'); rerender(); } catch (err) { toast(err.message, true); } };
    if (form.id === 'cleanout-fee') {
      if (!(Number(val('co-fee')) > 0)) return toast('Enter the cleanout price.', true);
      return add({ ...base, payeeKey: 'CLIENT', kind: 'other', label: 'Cleanout', amount: val('co-fee'), ...(S.data.Sales[0].feesConfirmedAt ? {} : { agreed: 'yes' }) });
    }
    if (form.id === 'removal-form') {
      const qty = Number(val('rm-qty'));
      if (val('rm-qty') === '' || !(Number.isInteger(qty) && qty >= 0)) return toast('Enter how many items, or 0 for none.', true);
      // Someone typed a dollar amount here once, so a very high count gets a second look.
      if (qty > MANY_REMOVED && form.dataset.sure !== String(qty)) {
        document.getElementById('rm-sure').innerHTML = `<div class="warnbox" role="alert"><p style="margin:0 0 8px"><b>Were ${qty} items removed?</b> This box is a count of items, not dollars. Saving this charges the ${money(M.removalFee(qty))} removal fee.</p>
          <div class="row"><button class="btn small" type="button" data-act="rm-sure">Yes, ${qty} items</button><button class="btn small" type="button" data-act="add-fee">No, I meant a dollar amount</button></div></div>`;
        return document.querySelector('#rm-sure button').focus();
      }
      const payeeKey = isEst ? 'CLIENT' : S.only || val('rm-payee'), p = S.result.payees.find(x => x.key === payeeKey);
      if (p && (p.row || {}).paidAt) return toast('This one is already marked paid, so the count can’t change.', true);
      const rows = p ? p.removals : [], keep = rows[0], same = p && p.removed === qty;
      const row = { ...base, ...(keep ? { id: keep.id } : {}), payeeKey, kind: 'removal', label: 'Item removal fee', qty: String(qty), note: val('rm-note'),
        ...(same && keep ? { status: M.groupStatus(rows) } : { waiveReason: '', decidedBy: '', decidedAt: '' }) };
      try {
        // Drop the extras first: a failure part way through can't leave the count too high.
        for (const old of qty ? rows.slice(1) : rows) { await api('/remove', { tab: 'Fees', row: { id: old.id } }); S.data.Fees = S.data.Fees.filter(f => f.id !== old.id); }
        if (qty) { await save('Fees', [row]); keep ? Object.assign(keep, row) : S.data.Fees.push(row); }
        toast(qty ? 'Removed items saved.' : 'Cleared.'); rerender();
      } catch (err) { toast(err.message, true); rerender(); }
      return;
    }
    const fee = { ...base, payeeKey: isEst ? 'CLIENT' : S.only || val('fee-payee'), kind: feeForms()[feeKind].as || feeKind, ...(document.getElementById('fee-agreed').checked ? { agreed: 'yes' } : {}),
      label: feeKind === 'other' ? val('fee-label') : window.Consignment.FEES[feeKind] ? window.Consignment.feeName(feeKind, Number(val('fee-qty'))) : FEE_FORM[feeKind].label, qty: val('fee-qty'), amount: feeKind === 'sort' ? val('fee-rate') : val('fee-amt'), note: val('fee-note') };
    if (feeKind === 'sort' && !(Number(fee.qty) > 0)) return toast('Enter how many.', true);
    if (feeKind === 'sort' && !(Number(fee.amount) > 0)) return toast('Enter the fee per day.', true);
    if (feeKind !== 'sort' && !(Number(fee.amount) > 0)) return toast('Enter the amount.', true);
    if (feeKind === 'other' && !fee.label) return toast('Give the fee a name.', true);
    return add(fee);
  });
  app.addEventListener('input', e => {
    if (e.target.id === 'fee-qty') { const f = feeForms()[feeKind]; if (f.cost) document.getElementById('fee-amt').value = f.cost(Number(e.target.value) || 0) || ''; return; }
    if (e.target.id === 'lot-q') {
      lotFilter = e.target.value; const pos = e.target.selectionStart;
      const sec = e.target.closest('section'); sec.innerHTML = sec.querySelector('h2').outerHTML + lotsHtml();
      const n = document.getElementById('lot-q'); n.focus(); n.setSelectionRange(pos, pos);
    }
  });

  Saved.start({
    signedIn: () => !!session,
    pending: () => ({ count: myPending().length, trouble: sendTrouble, unkept: myPending().some(p => C.hasCode(p.note)) }),
    trial: () => { const c = S && S.trial ? S.trial.costs : {}; return S && S.trial && (Object.keys(S.trial.fees).length || Object.keys(c).some(k => k !== 'overhead')) ? '[data-act=est-use]' : 'overhead' in c ? '[data-act=overhead-save]' : ''; }, // numbers being tried on a quote
  });
  route();
})();
