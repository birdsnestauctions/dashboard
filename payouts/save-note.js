/* The note in the corner that says whether everything is saved, and the question before leaving something half typed.
   Most boxes in the tool save by themselves. Forms with their own button don't, so the note never says "saved" while one holds
   something nobody has saved. A box can carry data-was, what's really saved, when the page itself filled in unsaved typing. */
(function () {
  'use strict';
  const FIELDS = 'input:not([type=hidden]):not([type=search]):not([type=password]):not([type=file]),select,textarea';
  const NOT_FORMS = ['login-form', 'sl-pick']; // signing in and picking from a list aren't changes
  const ADD_BOXES = '#item-new,#room-new,[data-who-new],[id^="un-"],[aria-label="Client percent"],.pf-match select,#ml-note'; // outside a form, but still need their button
  const QUIET = ['/login', '/slack-follow', '/move-closed', '/profit/pull', '/client-email/test', '/client-mail/test', '/client-mail/preview']; // sent to the server, but nobody's typing is in them
  let tool = { signedIn: () => false, pending: () => ({ count: 0 }), trial: () => '' }, busy = 0, now = null, active = null, going = false, back = false, away = 0, queued = false, line = null;
  const boxes = new Set(), failed = new Set(), base = new WeakMap(), sent = new WeakMap();

  const valueOf = f => f.type === 'checkbox' || f.type === 'radio' ? f.checked : f.value;
  const wasOf = f => {
    if (f.dataset.was !== undefined) return f.dataset.was;
    if (f.type === 'checkbox' || f.type === 'radio') return f.defaultChecked;
    if (f.tagName === 'SELECT') { const o = [...f.options]; return (o.filter(x => x.defaultSelected).pop() || o[0] || { value: '' }).value; }
    return f.defaultValue;
  };
  const same = (a, b) => typeof a === 'string' && typeof b === 'string' ? a.trim() === b.trim() : a === b;
  const fieldsOf = form => [...form.querySelectorAll(FIELDS)].filter(f => !f.disabled);
  const shown = el => el.isConnected && !el.closest('[hidden]');
  const values = form => fieldsOf(form).map(valueOf);
  function unsaved(form) {
    if (NOT_FORMS.includes(form.id) || !shown(form)) return false;
    const kept = base.get(form);
    return fieldsOf(form).some((f, i) => shown(f) && ((f.validity && f.validity.badInput) || !same(valueOf(f), kept && i in kept ? kept[i] : wasOf(f))));
  }
  const words = b => b ? b.textContent.trim().replace(/\s+/g, ' ') : '';
  const buttonOf = form => words([...form.querySelectorAll('[type=submit],button:not([type=button])')].filter(shown)[0]) || 'Save';
  const sendOf = el => words(el.closest('.modal').querySelector('.btn.primary')) || 'Send'; // an email's main button: Send, or Copy the email
  // Everything on the page that still needs a button, the first one first.
  function open() {
    const list = [...document.forms].filter(unsaved).map(f => ({ el: f, button: buttonOf(f) }));
    document.querySelectorAll(ADD_BOXES).forEach(f => {
      if (f.closest('form') || !shown(f) || same(f.value, f.tagName === 'SELECT' ? wasOf(f) : '')) return;
      const near = f.closest('.row,span,.pf-match') || f.parentElement;
      list.push({ el: f, button: f.id === 'ml-note' ? sendOf(f) : words(near.querySelector('button')) || 'Add', mail: f.id === 'ml-note' });
    });
    document.querySelectorAll('.mail-look [data-m=undo]:not([hidden])').forEach(b => { if (!list.some(x => x.mail)) list.push({ el: b, button: sendOf(b), mail: true }); }); // Undo shows once an email has been reworded
    const t = tool.trial(); if (t) { const b = document.querySelector(t); if (b) list.push({ el: b, button: words(b) }); }
    return list;
  }
  const alive = set => { set.forEach(x => { if (!x.isConnected) set.delete(x); }); return set.size; };

  function state() {
    const wait = open(), p = tool.pending();
    if (wait.length) return { kind: 'warn', el: wait[0].el, text: `${wait[0].mail ? 'Not sent yet' : 'Not saved yet'}. Press “${wait[0].button}”` };
    if (alive(failed)) return { kind: 'warn', el: [...failed][0], text: 'That change didn’t save. Try it again' };
    if (p.count && p.trouble) return { kind: 'warn', text: 'No connection. Kept on this device, and it will send by itself' };
    if (busy || p.count) return { kind: 'busy', text: 'Saving…' };
    if (alive(boxes)) return { kind: 'busy', text: 'Saves when you leave the box' };
    return { kind: '', text: 'All changes saved' };
  }
  function paint() {
    queued = false;
    if (!line) {
      line = document.createElement('div'); line.id = 'save-state'; line.setAttribute('role', 'status'); document.body.appendChild(line);
      line.addEventListener('click', () => { const s = state(); if (s.el) show(s.el); });
    }
    line.hidden = !tool.signedIn(); if (line.hidden) return;
    const s = state(); line.className = 'save-state noprint' + (s.kind ? ' ' + s.kind : '');
    if (line.dataset.text === s.text && !!line.querySelector('button') === !!s.el) return;
    line.dataset.text = s.text; line.textContent = '';
    const t = document.createElement(s.el ? 'button' : 'span'); if (s.el) { t.type = 'button'; t.title = 'Show me'; } t.textContent = s.text; line.appendChild(t);
  }
  function draw() { if (!queued) { queued = true; setTimeout(paint, 0); } }
  function show(el) {
    for (let d = el.closest('details'); d; d = d.parentElement && d.parentElement.closest('details')) d.open = true;
    el.scrollIntoView({ block: 'center', behavior: 'smooth' });
    const f = el.matches('form') ? fieldsOf(el).filter(shown)[0] : el; if (f) f.focus({ preventScroll: true });
  }

  // ----- what the page tells us -----
  const typed = e => {
    const f = e.target; if (!f.matches || !f.matches(FIELDS)) return draw(); // rewording an email types straight into the page
    failed.delete(f); if (active && active.contains(f)) active = null;
    if (!f.closest('form,[data-ask],#est-out') && !f.matches(ADD_BOXES + ',#card-q,#lot-q,#pk-q,[type=checkbox],[type=radio],select')) boxes.add(f);
    draw();
  };
  document.addEventListener('input', typed, true);
  document.addEventListener('change', e => { boxes.delete(e.target); if (!e.target.closest('form')) hold({ el: e.target }); draw(); }, true);
  document.addEventListener('focusout', e => { boxes.delete(e.target); draw(); }, true);
  document.addEventListener('submit', e => { active = e.target; sent.set(active, values(active)); hold({ form: active }); draw(); }, true);
  function hold(x) { now = x; setTimeout(() => { if (now === x) now = null; }, 0); }
  // Cancel means it, so what was typed there is let go.
  document.addEventListener('click', e => { const b = e.target.closest && e.target.closest('form [data-act$=cancel]'); if (b) { const f = b.closest('form'); base.set(f, values(f)); } draw(); }, true);
  // app.js calls this around everything it sends.
  function sending(path) {
    const x = now || {};
    if (QUIET.includes(path) || (path === '/sync' && !x.form)) return () => {};
    busy++; draw();
    return ok => {
      busy--;
      if (path !== '/answer') {
        if (ok && x.form && sent.has(x.form)) base.set(x.form, sent.get(x.form));
        if (!ok && active) base.delete(active);
        if (!ok && x.el && x.el.isConnected) failed.add(x.el);
      }
      draw();
    };
  }

  // ----- the page redraws itself after a save. What's half typed in another form is put back. -----
  const nameOf = form => form.id || [...form.attributes].filter(a => a.name.startsWith('data-')).map(a => a.name + '=' + a.value).join();
  const blank = form => JSON.stringify(fieldsOf(form).map(f => [f.id || f.name, wasOf(f)]));
  function keep(redraw) {
    const had = [...document.forms].filter(unsaved).map(f => ({ name: nameOf(f), blank: blank(f), values: values(f) }));
    const out = redraw();
    had.forEach(h => {
      const f = [...document.forms].find(x => nameOf(x) === h.name); if (!f || blank(f) !== h.blank) return; // a different person's form
      fieldsOf(f).forEach((x, i) => { if (typeof h.values[i] === 'boolean') x.checked = h.values[i]; else x.value = h.values[i]; });
    });
    draw(); return out;
  }

  // ----- leaving -----
  function ask(leave, words) {
    const list = open(); if (!list.length) return false;
    if (document.getElementById('leave-title')) return true;
    const one = list[0], bg = document.createElement('div'); bg.className = 'modal-bg'; bg.id = 'leave-ask';
    bg.innerHTML = `<div class="modal" role="alertdialog" aria-modal="true" aria-labelledby="leave-title" aria-describedby="leave-why"><h2 id="leave-title">You have something that isn’t ${one.mail ? 'sent' : 'saved'}</h2>
      <p id="leave-why"></p><div class="row"><button class="btn primary" type="button" data-stay>Go back to it</button><button class="btn" type="button" data-leave></button></div></div>`;
    bg.querySelector('#leave-why').textContent = `It ${one.mail ? 'goes out' : 'saves'} when you press “${one.button}”.${list.length > 1 ? ` There’s more than one like this on the page.` : ''}`;
    bg.querySelector('[data-leave]').textContent = words || 'Leave without saving';
    const close = () => { document.removeEventListener('keydown', key, true); bg.remove(); draw(); };
    const key = e => {
      if (e.key === 'Escape') { e.stopPropagation(); close(); show(one.el); }
      if (e.key === 'Tab') { const b = [...bg.querySelectorAll('button')], i = b.indexOf(document.activeElement); e.preventDefault(); b[(i + (e.shiftKey ? b.length - 1 : 1)) % b.length].focus(); }
    };
    document.addEventListener('keydown', key, true);
    bg.addEventListener('click', e => { if (e.target === bg || e.target.closest('[data-stay]')) { close(); show(one.el); } else if (e.target.closest('[data-leave]')) { close(); leave(); } });
    document.body.appendChild(bg); bg.querySelector('[data-stay]').focus(); return true;
  }
  // True when the page should stay put. The address goes back to where it was until the person decides.
  function stay(e) {
    if (back) { back = false; return true; }
    if (going || !tool.signedIn()) { going = false; return false; }
    const to = location.hash; if (!open().length) return false;
    try { history.pushState(null, '', e.oldURL); } catch (err) { back = true; location.hash = new URL(e.oldURL).hash; } // some viewers only allow the plain way back
    return ask(() => { going = true; location.hash = to; if (location.href === e.oldURL) going = false; });
  }
  // A tap outside a pop-up, or Escape, closes it. Not before asking, when something's typed in it.
  const inPopup = bg => open().some(x => bg.contains(x.el));
  document.addEventListener('click', e => {
    const bg = e.target; if (!bg.classList || !bg.classList.contains('modal-bg') || bg.id === 'leave-ask' || !inPopup(bg)) return;
    e.stopImmediatePropagation(); ask(() => { bg.querySelectorAll('form').forEach(f => base.set(f, values(f))); bg.querySelectorAll('#ml-note').forEach(x => { x.value = ''; }); (bg.querySelector('[data-m=close]') || bg).click(); }, 'Close without saving');
  }, true);
  document.addEventListener('click', e => { const a = e.target.closest && e.target.closest('a[href^="mailto:"],a[href^="tel:"]'); if (a) away = Date.now(); }, true); // these open another app, not another page
  window.addEventListener('beforeunload', e => {
    if (!tool.signedIn() || Date.now() - away < 1000) return;
    if (open().length || alive(boxes) || busy || tool.pending().unkept) { e.preventDefault(); e.returnValue = ''; }
  });

  function start(t) { tool = { ...tool, ...t }; new MutationObserver(draw).observe(document.body, { childList: true }); new MutationObserver(draw).observe(document.getElementById('app'), { childList: true }); draw(); }
  window.SaveNote = { start, draw, now: paint, sending, keep, stay, ask };
})();
