/* What really happened to the money on a sale: moves in and out of the commission account, what was paid and when it was reconciled,
   and checks that had to be replaced. It's a record. Nothing here changes a payout, and no account numbers are kept.
   Also the question on an estate sale that has no sorting fee. */
(function () {
  'use strict';
  const Steps = window.PayoutSteps, M = window.PayoutMath;
  function page(x) {
    const { app, api, save, esc, money, stampAt, toast } = x, S = () => x.sale(), sale = () => S().data.Sales[0];
    let open = ''; // the one form that's open, like "CLIENT|replace"
    const day = d => Steps.isDay(String(d || '').slice(0, 10)) ? new Date(String(d).slice(0, 10) + 'T12:00:00Z').toLocaleDateString('en-US', { timeZone: 'UTC', month: 'short', day: 'numeric', year: 'numeric' }) : '';
    const today = () => Steps.eastern(new Date()), name = h => `${(Steps.METHODS[h.method] || { name: 'Payment' }).name}${h.checkNo ? ` #${h.checkNo}` : ''}`;
    const sentRows = () => S().result.payees.filter(p => p.rate !== 'house' && p.key !== 'UNASSIGNED' && p.row && (p.row.paidAt || Steps.recorded(p.row)));
    const methods = (v, keys) => keys.map(k => `<option value="${k}"${k === v ? ' selected' : ''}>${Steps.METHODS[k].name}</option>`).join('');

    // ---------- no sorting fee ----------
    const noSortHtml = () => `<div class="flag" id="no-sort"><div class="t">No sorting fee is entered for this sale</div><div class="meta">Most estate sales have one, so check the contract. Without it, the client could be overpaid.</div>
      <form id="sort-add" class="row"><label class="field" for="sa-days">Sort days<input type="number" id="sa-days" min="1" step="1" required value="1" style="width:90px"></label><label class="field" for="sa-rate">Fee per day ($)<input type="number" id="sa-rate" min="0.01" step="0.01" required value="${M.FEES.sort.unit}" style="width:120px"></label><button class="btn small primary" type="submit">Add the sorting fee</button></form>
      <form id="sort-none" class="row"><label class="field" for="sn-why" style="flex:1;min-width:200px">Or say why there isn’t one<input type="text" id="sn-why" required maxlength="300" placeholder="e.g. The contract doesn’t have one"></label><button class="btn small" type="submit">No sorting fee</button></form></div>`;

    // ---------- the panel on a sale ----------
    const totals = () => Steps.commission(sale(), S().result.payees.filter(p => p.rate !== 'house' && p.key !== 'UNASSIGNED').map(p => { const r = p.row || {}; return { ach: Steps.byAch(r), payout: p.payout, sent: !!(r.paidAt || Steps.recorded(r)), paid: Steps.paidAmount({ ...r, payout: p.payout }) }; }));
    const expected = () => { const c = totals(); return c.needed + c.byStripe; }; // kept with a transfer, so the first figure can be looked back at
    function movesHtml() {
      const c = totals();
      const stripe = c.byStripe ? `<p class="meta"><b>${money(c.byStripe)}</b> is paid by ACH from the operating account through Stripe, so it isn’t counted here.</p>` : '';
      const says = !c.moves.length ? c.byStripe && !c.needed ? 'Nothing to move.' : `Nothing moved yet. The payouts come to <b>${money(c.needed)}</b>.`
        : `<b>${money(c.net)}</b> is set aside, and the payouts come to <b>${money(c.needed)}</b>. ${!c.left ? 'They match.' : c.left > 0 ? `Move <b>${money(c.left)}</b> more from operating to commission.` : `Move <b>${money(-c.left)}</b> back from commission to operating.`}`;
      const key = 'move', form = open !== key ? `<button class="btn small" data-money-open="${key}">Record a transfer</button>`
        : `<form id="move-form" class="row"><label class="field">Direction<select id="mv-dir"><option value="in"${c.left < 0 ? '' : ' selected'}>Operating to commission</option><option value="out"${c.left < 0 ? ' selected' : ''}>Commission to operating</option></select></label>
          <label class="field">Amount<input type="number" id="mv-amt" min="0.01" step="0.01" required value="${c.left ? Math.abs(c.left).toFixed(2) : ''}" style="width:120px"></label><label class="field">Date moved<input type="date" id="mv-on" required max="${today()}" value="${today()}"></label>
          <label class="field" style="flex:1;min-width:160px">Note<input type="text" id="mv-note" maxlength="300" placeholder="Optional. No account numbers"></label><button class="btn small primary" type="submit">Save transfer</button><button class="btn small link" type="button" data-money-open="">Cancel</button></form>`;
      const then = c.prelim ? `<p class="meta" id="prelim">Preliminary payout was <b>${money(c.prelim.amount)}</b> at the first transfer, ${day(c.prelim.on)}. ${c.prelim.off ? `It’s now <b>${money(c.needed + c.byStripe)}</b>, ${money(Math.abs(c.prelim.off))} ${c.prelim.off > 0 ? 'more' : 'less'}.` : 'It hasn’t changed since.'}</p>` : '';
      return `<h3>Commission account</h3><p class="${c.moves.length && c.left ? 'warnbox' : 'meta'}" id="money-left">${says}</p>${then}${stripe}
        ${c.moves.map(m => `<div class="fee-line"><div><b>${money(m.amount)}</b> ${m.dir === 'out' ? 'from commission to operating' : 'from operating to commission'}, ${day(m.on)}${m.note ? `<div class="meta">${esc(m.note)}</div>` : ''}<div class="meta">Recorded by ${esc(m.by)}, ${stampAt(m.at)}</div></div><button class="btn small link" data-unmove="${esc(m.id)}">Remove</button></div>`).join('')}<div style="margin-top:8px">${form}</div>`;
    }
    function paidHtml(p) {
      const r = p.row, k = esc(p.key), amount = Steps.paidAmount({ ...r, payout: p.payout }), off = Steps.cents(amount - p.payout), how = Steps.methodOf(r), old = Steps.history(r), ach = how === 'ach';
      const edit = open !== p.key + '|paid' ? '' : `<form class="row" data-paid-form="${k}">${r.paidAt ? `<label class="field">Amount paid<input type="number" name="payAmount" min="0.01" step="0.01" required value="${amount > 0 ? amount.toFixed(2) : ''}" style="width:120px"></label>
          <label class="field">How<select name="payMethod">${methods(how || 'check', Object.keys(Steps.METHODS))}</select></label><label class="field">Number<input type="text" name="checkNo" maxlength="40" value="${esc(r.checkNo || '')}" autocomplete="off" style="width:130px"></label>
          <label class="field">Date mailed<input type="date" name="mailedOn" max="${today()}" value="${esc(String(r.mailedOn || '').slice(0, 10))}"></label>` : ''}
          <label class="field">Date reconciled<input type="date" name="reconciledOn" max="${today()}" value="${esc(r.reconciledOn || (r.paidAt ? '' : today()))}"></label>${r.paidAt ? `<label class="field" style="flex:1;min-width:160px">Note<input type="text" name="payNote" maxlength="500" value="${esc(r.payNote || '')}" placeholder="Why the amount is different, if it is"></label>` : ''}
          <button class="btn small primary" type="submit">Save</button><button class="btn small link" type="button" data-money-open="">Cancel</button></form>`;
      const swap = open !== p.key + '|replace' ? '' : `<form class="row" data-replace-form="${k}"><label class="field" style="flex:1;min-width:180px">What happened to the first one?<input type="text" name="why" required maxlength="300" placeholder="${ach ? 'e.g. Their bank sent it back, account closed' : 'e.g. Lost in the mail, payment stopped'}"></label><label class="field">New payment<select name="payMethod">${methods(['bank', 'order'].includes(how) ? how : 'check', ['check', 'bank', 'order', ...(ach ? ['ach'] : [])])}</select></label>
          <label class="field">New number${ach ? ' (not for ACH)' : ''}<input type="text" name="checkNo" maxlength="40" autocomplete="off" style="width:130px"></label><label class="field">Date ${ach ? 'sent' : 'mailed'}<input type="date" name="mailedOn" required max="${today()}" value="${today()}"></label>
          <button class="btn small primary" type="submit">Save replacement</button><button class="btn small link" type="button" data-money-open="">Cancel</button></form>`;
      return `<div class="check-line" style="border-top:1px solid var(--rule);padding:9px 0;display:grid;gap:6px"><div class="row" style="justify-content:space-between;gap:10px"><div style="min-width:0;flex:1"><b>${esc(p.name)}</b> · ${money(amount)}${r.paidAt ? '' : ' <span class="chip plain">Not finished</span>'}
          <div class="meta">${esc(Steps.describe(r)) || (r.checkNo ? '#' + esc(r.checkNo) : 'No check number or mailing date yet')} · ${r.reconciledOn ? `reconciled ${day(r.reconciledOn)}${r.reconciledBy ? ` by ${esc(r.reconciledBy)}` : ''}` : 'not reconciled yet'}</div>
          ${off ? `<div class="meta">The tool works it out as ${money(p.payout)}, so ${money(Math.abs(off))} ${off > 0 ? 'more' : 'less'} was paid.</div>` : ''}${r.payNote ? `<div class="meta">${esc(r.payNote)}</div>` : ''}
          ${old.map(h => `<div class="meta">Replaced: <s>${esc(name(h))}${h.mailedOn ? `, ${h.method === 'ach' ? 'sent' : 'mailed'} ${day(h.mailedOn)}` : ''}</s>. ${esc(h.why)} (${esc(h.by)}, ${stampAt(h.at)})</div>`).join('')}</div>
        ${open.startsWith(p.key + '|') ? '' : `<div class="row"><button class="btn small" data-money-open="${k}|paid">${r.paidAt ? 'Update payment' : 'Mark reconciled'}</button>${how === 'other' || (ach && !r.paidAt) ? '' : `<button class="btn small" data-money-open="${k}|replace">${ach ? 'It came back' : 'Replace check'}</button>`}</div>`}</div>${edit}${swap}</div>`;
    }
    const panelHtml = () => { const rows = sentRows(), s = sale(); return `<h2>Checks and commission account</h2>${movesHtml()}<h3 style="margin-top:16px">Payments sent</h3>${rows.length ? rows.map(paidHtml).join('') : '<p class="empty">No payments recorded yet.</p>'}
      ${s.type !== 'consignment' && s.noSortWhy ? `<p class="meta" style="margin:12px 0 0">No sorting fee on this sale: ${esc(s.noSortWhy)} (${esc(s.noSortBy)}, ${stampAt(s.noSortAt)}) <button class="btn small link" data-sort-again>Undo</button></p>` : ''}`; };
    const shortLine = r => `${Steps.cents(Steps.paidAmount(r) - Steps.cents(r.payout)) ? `, paid ${money(Steps.paidAmount(r))}` : ''}${Steps.history(r).length ? ', replacement' : ''}${r.reconciledOn ? `, reconciled ${day(r.reconciledOn)}` : ', not reconciled'}`;

    // ---------- saving ----------
    async function send(body, said, button) {
      const at = S(); if (button) button.disabled = true;
      try {
        const r = await api('/money', { auctionId: at.id, ...body }); if (S() !== at) return;
        if (r.sale) Object.assign(at.data.Sales[0], r.sale);
        if (r.payee) Object.assign(at.data.Payees.find(p => String(p.payeeKey) === String(r.payee.payeeKey)), r.payee);
        open = ''; toast(said); x.redraw();
      } catch (e) { if (button) button.disabled = false; toast(e.message, true); }
    }
    async function setSort(row, said) { const at = S(); try { await save('Sales', [{ auctionId: at.id, ...row }]); Object.assign(at.data.Sales[0], row); toast(said); x.redraw(); } catch (e) { toast(e.message, true); } }
    app.addEventListener('click', e => {
      const o = e.target.closest('[data-money-open]'), u = e.target.closest('[data-unmove]');
      if (o) { open = o.dataset.moneyOpen; x.redraw(); const f = open && app.querySelector('#money form input,#money form select'); if (f) f.focus(); }
      else if (u) send({ what: 'unmove', id: u.dataset.unmove }, 'Removed.', u);
      else if (e.target.closest('[data-sort-again]')) setSort({ noSortWhy: '', noSortBy: '', noSortAt: '' }, 'Undone.');
    });
    app.addEventListener('submit', async e => {
      const f = e.target, v = id => document.getElementById(id).value.trim(), b = f.querySelector('[type=submit]'), all = () => Object.fromEntries(new FormData(f));
      if (f.id === 'move-form') { e.preventDefault(); return send({ what: 'move', dir: v('mv-dir'), amount: v('mv-amt'), on: v('mv-on'), note: v('mv-note'), expected: expected() }, 'Transfer saved.', b); }
      if (f.dataset.paidForm) { e.preventDefault(); return send({ what: 'paid', payeeKey: f.dataset.paidForm, ...all() }, 'Saved.', b); }
      if (f.dataset.replaceForm) { e.preventDefault(); return send({ what: 'replace', payeeKey: f.dataset.replaceForm, ...all() }, 'Replacement saved. The first one stays in the history.', b); }
      if (f.id === 'sort-none') { e.preventDefault(); b.disabled = true; return setSort({ noSortWhy: v('sn-why'), noSortBy: x.me(), noSortAt: new Date().toISOString() }, 'Saved.'); }
      if (f.id === 'sort-add') {
        e.preventDefault(); b.disabled = true;
        const at = S(), fee = { id: `${at.id}-${Date.now().toString(36)}`, auctionId: at.id, payeeKey: 'CLIENT', kind: 'sort', label: M.FEES.sort.name, qty: v('sa-days'), amount: v('sa-rate'), note: '', status: 'open', addedBy: x.me(), addedAt: new Date().toISOString() };
        try { await save('Fees', [fee]); at.data.Fees.push(fee); toast('Added. Charge it under Fees.'); x.redraw(); } catch (err) { b.disabled = false; toast(err.message, true); }
      }
    });
    return { noSortHtml, panelHtml, shortLine };
  }
  window.CheckTracking = { page };
})();
