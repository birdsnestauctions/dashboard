/* What each auction made. Only shows for people the server lets in, and every number comes from the server. */
(function () {
  'use strict';
  // ----- reading a Connecteam export (.xlsx, .csv, or pasted) in the browser. Pay columns are never read. -----
  function csv(text) {
    const first = text.split('\n')[0], sep = first.includes('\t') ? '\t' : ',', rows = []; let row = [], cell = '', q = false;
    for (let i = 0; i < text.length; i++) { const c = text[i];
      if (q) { if (c === '"') { if (text[i + 1] === '"') { cell += '"'; i++; } else q = false; } else cell += c; }
      else if (c === '"') q = true; else if (c === sep) { row.push(cell); cell = ''; }
      else if (c === '\n') { row.push(cell.replace(/\r$/, '')); rows.push(row); row = []; cell = ''; } else cell += c; }
    if (cell || row.length) { row.push(cell); rows.push(row); }
    return rows;
  }
  // An .xlsx is a zip of XML files. Only the first sheet and its text are opened.
  async function xlsx(buf) {
    const v = new DataView(buf), u8 = new Uint8Array(buf), files = {}; let e = buf.byteLength - 22;
    while (e >= 0 && v.getUint32(e, true) !== 0x06054b50) e--; if (e < 0) throw new Error('That isn’t an Excel file.');
    let p = v.getUint32(e + 16, true);
    for (let n = v.getUint16(e + 10, true); n--;) { const nl = v.getUint16(p + 28, true), name = new TextDecoder().decode(u8.subarray(p + 46, p + 46 + nl)); files[name] = { how: v.getUint16(p + 10, true), size: v.getUint32(p + 20, true), at: v.getUint32(p + 42, true) }; p += 46 + nl + v.getUint16(p + 30, true) + v.getUint16(p + 32, true); }
    const xml = async name => { const f = files[name]; if (!f) return null; const s = f.at + 30 + v.getUint16(f.at + 26, true) + v.getUint16(f.at + 28, true), raw = u8.subarray(s, s + f.size);
      return new DOMParser().parseFromString(f.how ? await new Response(new Blob([raw]).stream().pipeThrough(new DecompressionStream('deflate-raw'))).text() : new TextDecoder().decode(raw), 'text/xml'); };
    const texts = n => [...n.getElementsByTagNameNS('*', 't')].map(t => t.textContent).join(''), ss = await xml('xl/sharedStrings.xml'), shared = ss ? [...ss.getElementsByTagNameNS('*', 'si')].map(texts) : [];
    const sheet = await xml(Object.keys(files).filter(f => /^xl\/worksheets\/sheet\d+\.xml$/.test(f)).sort((a, b) => a.length - b.length || a.localeCompare(b))[0]); if (!sheet) throw new Error('That Excel file has no sheet in it.');
    return [...sheet.getElementsByTagNameNS('*', 'row')].map(r => { const out = []; [...r.getElementsByTagNameNS('*', 'c')].forEach((c, i) => {
      const ref = (c.getAttribute('r') || '').replace(/\d/g, ''), at = ref ? [...ref].reduce((t, x) => t * 26 + x.charCodeAt(0) - 64, 0) - 1 : i, val = c.getElementsByTagNameNS('*', 'v')[0], t = c.getAttribute('t');
      out[at] = t === 's' ? shared[Number(val && val.textContent)] || '' : t === 'inlineStr' ? texts(c) : val ? val.textContent : ''; }); return Array.from(out, x => x == null ? '' : x); });
  }
  const pad = n => String(n).padStart(2, '0');
  function dayFrom(v) { // 08/01/2026, 2026-08-01, or Excel's day number
    const t = String(v).trim(); let m = t.match(/^(\d{1,2})\/(\d{1,2})\/(\d{4})/); if (m) return `${m[3]}-${pad(m[1])}-${pad(m[2])}`;
    m = t.match(/^\d{4}-\d\d-\d\d/); if (m) return m[0];
    return /^\d{5}(\.\d+)?$/.test(t) ? new Date(Math.round((Math.floor(Number(t)) - 25569) * 86400000)).toISOString().slice(0, 10) : '';
  }
  function hoursFrom(v) { // 5:01, 54:37:00, 5.02, or Excel's part of a day
    const t = String(v).trim(), m = t.match(/^(\d+):(\d\d)(?::(\d\d))?$/); if (m) return Number(m[1]) + m[2] / 60 + (m[3] || 0) / 3600;
    const n = Number(t); return t && isFinite(n) ? n : 0;
  }
  // Turns the export into { from, to, jobs, people, rows }. A job's name sits on its own line, with its shifts underneath.
  function read(grid) {
    const low = r => r.map(x => String(x || '').trim().toLowerCase()), h = grid.findIndex(r => { const l = low(r); return l.includes('start date') && l.some(x => /^(shift|daily|total) ?hours$/.test(x)); });
    if (h < 0) throw new Error('This doesn’t look like the Connecteam export with each shift listed. It needs the columns Start Date and Shift hours.');
    const head = low(grid[h]), col = (...names) => { for (const n of names) { const i = head.indexOf(n); if (i >= 0) return i; } return -1; };
    const c = { job: col('job', 'type'), sub: col('sub-job', 'sub job'), first: col('first name'), last: col('last name'), day: col('start date'), start: col('in', 'start time'), hours: col('shift hours', 'daily hours', 'total hours'), total: col('total shift hours'), count: col('total number of shifts') };
    if (c.job < 0) throw new Error('This export has no job column, so the hours can’t be tied to an auction.');
    const jobs = [], people = [], rows = [], at = (list, v) => { let i = list.indexOf(v); if (i < 0) i = list.push(v) - 1; return i; }, get = (r, i) => i < 0 ? '' : String(r[i] == null ? '' : r[i]).trim();
    let job = '', sub = '', skipped = 0, stated = 0; const days = c.total >= 0; // hours as part of a day only happen when Excel stored them as times
    const asDays = /^0?\.\d+$/.test(get(grid.slice(h + 1).find(r => get(r, c.day)) || [], c.hours)) && grid.slice(h + 1).every(r => !get(r, c.day) || Number(get(r, c.hours)) < 1);
    grid.slice(h + 1).forEach(r => {
      const name = get(r, c.job), s = get(r, c.sub), day = dayFrom(get(r, c.day));
      if (name) { job = name; sub = ''; } if (s) sub = /^all sub/i.test(s) ? '' : s;
      if (!day) { if (days && name && (!s || /^all sub/i.test(s))) stated += hoursFrom(get(r, c.total)); return; }
      const hours = hoursFrom(get(r, c.hours)) * (asDays ? 24 : 1); if (!job || !(hours > 0) || hours > 24) { skipped++; return; }
      rows.push([at(jobs, job), sub, at(people, [get(r, c.first), get(r, c.last)].filter(Boolean).join(' ')), day, get(r, c.start), Math.round(hours * 100) / 100]);
    });
    if (!rows.length) throw new Error('No shifts were found in that file.');
    const all = rows.map(r => r[3]).sort(), hours = rows.reduce((t, r) => t + r[5], 0);
    return { from: all[0], to: all[all.length - 1], jobs, people, rows, hours, skipped, stated: asDays ? 0 : stated };
  }

  // ----- the page -----
  function page(k) { // k = helpers from app.js
    const { api, esc, app, nav, toast, whole, day, fail, loading, inner, stampAt } = k;
    let L = null, one = null, file = null, showing = 'final';
    const hrs = n => `${(Math.round(n * 10) / 10).toLocaleString('en-US')} hour${Math.round(n * 10) === 10 ? '' : 's'}`, short = d => d ? day(d).replace(/, \d{4}$/, '') : '';
    const made = a => a.made == null ? '—' : `<b${a.made < 0 ? ' class="short"' : ''}>${whole(a.made)}</b>`;
    const sum = (l, f) => l.reduce((t, x) => t + (f(x) || 0), 0);
    const GROUPS = [['final', 'Final', 'Payout approved'], ['payout', 'Closed', 'Payout not approved yet'], ['running', 'Running now', 'Before the auction closes']];

    async function list(keep) {
      if (!keep || !L) { loading('Adding up the auctions…'); try { L = await api('/profit'); } catch (e) { return fail(e); } if (!L.auctions.some(a => a.status === showing)) showing = (GROUPS.find(([g]) => L.auctions.some(a => a.status === g)) || GROUPS[0])[0]; }
      const rows = L.auctions.filter(a => a.status === showing).sort((a, b) => showing === 'running' ? String(a.closeDay || '9').localeCompare(String(b.closeDay || '9')) : String(b.closeDay).localeCompare(String(a.closeDay)));
      const done = L.auctions.filter(a => a.status === 'final'), full = done.filter(a => !a.short), q = full.filter(a => a.quote), open = L.jobs.filter(j => j.kind === 'open'), loose = L.jobs.filter(j => j.kind !== 'open' && j.recent > 0), before = !L.auctions.some(a => a.overhead) ? ', before overhead' : '';
      const more = sum(q, a => a.hours - a.quote.hours), per = sum(full, a => a.hours) ? sum(full, a => a.made) / sum(full, a => a.hours) : null, dir = n => n >= 0 ? 'more' : 'less';
      app.innerHTML = nav() + `<div class="wrap"><div class="head"><div><h1>Profit</h1><div class="sub">Only the people you’ve named can open this page.</div></div><div class="row">${L.connected ? '<button class="btn" data-pf="pull">Get latest hours</button>' : ''}<button class="btn" data-pf="import">Add hours from a file</button></div></div>
        ${L.pullError ? `<div class="warnbox">${esc(L.pullError)} The hours below are from the last time it worked.</div>` : ''}
        ${full.length ? `<section class="stats"><div class="stat lead"><div class="label">Made on finished auctions</div><div class="v">${whole(sum(full, a => a.made))}</div><div class="n">${full.length} auction${full.length === 1 ? '' : 's'}${before}</div></div>
          <div class="stat"><div class="label">Average for one</div><div class="v">${whole(sum(full, a => a.made) / full.length)}</div><div class="n">${per == null ? '' : `${whole(per)} for every hour worked`}</div></div>
          ${q.length ? `<div class="stat"><div class="label">Compared with the quotes</div><div class="v">${whole(Math.abs(sum(q, a => a.made - a.quote.made)))} ${dir(sum(q, a => a.made - a.quote.made))}</div><div class="n">${hrs(Math.abs(more))} ${dir(more)} than quoted</div></div>` : ''}</section>` : ''}
        ${done.length > full.length ? `<p class="meta">${done.length - full.length} finished auction${done.length - full.length === 1 ? ' is' : 's are'} left out of these totals because hours or bills are missing.</p>` : ''}
        ${open.length ? `<section class="panel"><h2>Which auction is this?</h2><p class="meta">Clocked jobs we can’t tie to an auction by address. Their hours aren’t counted anywhere until you choose.</p><ul class="items">${open.map(j => `<li><span><b>${esc(j.job)}</b><span class="meta" style="display:block">${hrs(j.hours)}, last on ${short(j.last)}${j.guess ? '. Our guess is filled in' : ''}</span></span><span class="pf-match">${pick(j, j.guess)}<button class="btn small" data-pf="match" data-job="${esc(j.job)}">Save</button></span></li>`).join('')}</ul></section>` : ''}
        <section class="panel"><div class="taps" role="group" aria-label="Which auctions">${GROUPS.map(([g, t]) => `<button type="button" data-pf="show" data-to="${g}" aria-pressed="${g === showing}">${t} (${L.auctions.filter(a => a.status === g).length})</button>`).join('')}</div>
          <p class="meta">${GROUPS.find(g => g[0] === showing)[2]}. ${showing === 'running' ? 'Work still to come is counted at the quoted hours.' : 'Tap one to see every line.'}</p>
          <div class="pf-list">${rows.map(row).join('') || '<p class="empty">Nothing here yet.</p>'}</div></section>
        ${lowList(L.auctions.filter(a => a.low && a.low.sold).sort((a, b) => String(b.closeDay).localeCompare(String(a.closeDay))))}
        <section class="panel"><h2>Hours not tied to one auction</h2><p class="meta">From the last 30 days. These hours aren’t added to any auction. Each auction already carries our usual admin hours, which cover part of the admin time here. The rest is what overhead has to cover.</p>${loose.length ? `<ul class="items">${loose.map(j => `<li><span>${esc(j.job)}</span><b>${hrs(j.recent)}, ${whole(j.recent * L.rate)}</b></li>`).join('')}<li><b>All together</b><b>${hrs(sum(loose, j => j.recent))}, ${whole(sum(loose, j => j.recent) * L.rate)}</b></li></ul>` : '<p class="empty">None.</p>'}
          ${inner('pf-jobs', 'See where every clocked job goes', `<ul class="items">${L.jobs.filter(j => j.kind !== 'open').map(j => `<li><span>${esc(j.job)}<span class="meta" style="display:block">${hrs(j.hours)}${j.kind === 'split' ? j.to.length ? ', shared between consignment auctions by number of lots' : ', no consignment auction to share it with yet' : j.named && !j.hand ? ', matched by the auction in its name' : j.to.length > 1 ? ', split between auctions by date' : ''}</span></span><span class="pf-match">${pick(j, j.kind === 'split' ? 'split' : j.to[0] || (j.kind === 'shared' ? 'shared' : ''))}<button class="btn small" data-pf="match" data-job="${esc(j.job)}">Save</button></span></li>`).join('')}</ul>`)}</section>
        <p class="meta">Staff time is counted at ${whole(L.rate)} an hour. ${L.hoursTo ? `Hours are loaded through ${day(L.hoursTo)}.` : 'No hours are loaded yet.'}${L.pulledAt ? ` Last read from Connecteam ${stampAt(L.pulledAt)}.` : ''}</p></div>`;
    }
    const share = (n, of) => of ? Math.round(n / of * 100) + '%' : '0%';
    function lowList(l) { // every closed auction side by side
      if (!l.length) return '';
      const sold = sum(l, a => a.low.sold), top = a => a.low.under[a.low.under.length - 1], at = top(l[0]).at, cells = (u, n) => u.map(x => `<td class="r">${share(x.lots, n)}</td>`).join('');
      return `<section class="panel" style="padding:16px 0 0"><h2 style="padding:0 16px">Low-value lots</h2><p style="padding:0 16px">${share(sum(l, a => top(a).lots), sold)} of the lots we sold went for under ${whole(at)}. Together they brought in ${share(sum(l, a => top(a).money), sum(l, a => a.low.money))} of the money.</p>
        <div class="tbl"><table class="pf-table"><thead><tr><th>Lots that sold for</th>${l[0].low.under.map(u => `<th class="r">Under ${whole(u.at)}</th>`).join('')}</tr></thead><tbody>${l.slice(0, 12).map(a => `<tr><td><a href="#profit/${esc(a.id)}">${esc(a.name)}</a><span class="meta" style="display:block">${a.low.sold.toLocaleString('en-US')} sold</span></td>${cells(a.low.under, a.low.sold)}</tr>`).join('')}
        <tr class="pf-sum"><td><b>All ${l.length}</b></td>${cells(l[0].low.under.map((u, i) => ({ lots: sum(l, a => a.low.under[i].lots) })), sold)}</tr></tbody></table></div><p class="meta" style="padding:0 16px 16px">Each column includes the ones before it.${l.length > 12 ? ' The 12 newest auctions are listed, and the bottom row counts them all.' : ''}</p></section>`;
    }
    function lowOne(a) {
      const w = a.low; if (!w || !w.sold) return ''; const last = w.under[w.under.length - 1];
      return `<section class="panel" style="padding:16px 0 0"><h2 style="padding:0 16px">Low-value lots</h2><p style="padding:0 16px">${share(last.lots, w.sold)} of the lots sold for under ${whole(last.at)}, and brought in ${share(last.money, w.money)} of the money.${a.worth ? ` Staff time came to $${a.worth.each.toFixed(2)} for each lot, so a lot had to sell for about ${whole(a.worth.need)} to cover it. ${a.worth.below.toLocaleString('en-US')} of the ${w.sold.toLocaleString('en-US')} didn’t.` : ''}</p>
        <div class="tbl"><table class="pf-table"><thead><tr><th>Sold for</th><th class="r">Lots</th><th class="r">Share of lots</th><th class="r">Brought in</th></tr></thead><tbody>${w.under.map(u => `<tr><td>Under ${whole(u.at)}</td><td class="r">${u.lots.toLocaleString('en-US')}</td><td class="r">${share(u.lots, w.sold)}</td><td class="r">${whole(u.money)}</td></tr>`).join('')}<tr class="pf-sum"><td><b>Every lot sold</b></td><td class="r"><b>${w.sold.toLocaleString('en-US')}</b></td><td class="r"></td><td class="r"><b>${whole(w.money)}</b></td></tr></tbody></table></div>
        <p class="meta" style="padding:0 16px 16px">Each row includes the ones above it.${a.worth ? ' Staff time here leaves out the cleanout.' : ''}</p></section>`;
    }
    const pick = (j, on) => `<select aria-label="Auction for ${esc(j.job)}"><option value="">Match by its name</option><option value="shared"${on === 'shared' ? ' selected' : ''}>Not one auction</option><option value="split"${on === 'split' ? ' selected' : ''}>Share between consignment auctions</option>${L.auctions.map(a => `<option value="${esc(a.id)}"${a.id === on ? ' selected' : ''}>${esc(a.name)}${a.saleNo ? ` (sale ${esc(a.saleNo)})` : ''}</option>`).join('')}</select>`;
    function row(a) {
      const q = a.quote, gap = q && a.made != null ? a.made - q.made : null, h = a.status === 'running' ? `${hrs(a.clocked)} so far${q ? ` of ${hrs(q.hours)} quoted` : ''}` : `${hrs(a.hours)}${q ? `, quoted ${hrs(q.hours)}` : ''}`;
      return `<a class="card-row" href="#profit/${esc(a.id)}"><span><b>${esc(a.name)}</b><span class="meta" style="display:block">${a.closeDay ? `${a.status === 'running' ? 'Closes' : 'Closed'} ${short(a.closeDay)}` : 'No close date'}${a.saleNo ? `, sale ${esc(a.saleNo)}` : ''}</span></span>
        <span>${h}${a.cleanHours ? `<span class="meta" style="display:block">${hrs(a.cleanHours)} on the cleanout</span>` : ''}</span>
        <span class="pf-made">${a.short ? '<span class="chip warn">Missing costs</span> ' : ''}<span>${a.short && a.known ? 'At most ' : a.live && a.known ? 'At the bids so far ' : a.status === 'running' && a.known ? 'On track for ' : ''}${made(a)}</span>${gap != null && !a.short && a.status !== 'running' ? `<span class="meta" style="display:block">${whole(Math.abs(gap))} ${gap >= 0 ? 'better' : 'worse'} than the quote</span>` : ''}</span></a>`;
    }

    async function detail(id, keep) {
      if (!keep || !one || one.id !== id) { loading('Adding it up…'); try { one = await api('/profit/' + id); } catch (e) { return fail(e); } }
      const a = one, q = a.quote, end = a.overhead ? '' : ', before overhead', gap = q && a.made != null ? a.made - q.made : 0, off = a.lines.filter(l => l.quote != null && l.src !== 'waiting').map(l => [l, l.amount - l.quote]).sort((x, y) => y[1] - x[1])[0];
      const head = a.made == null ? 'Too early to say. There’s no quote and no bids yet' : a.status === 'running' ? `${a.live ? `If it closed at the bids so far, we’d ${a.made < 0 ? 'lose' : 'make'}` : `On track to ${a.made < 0 ? 'lose' : 'make'}`} ${whole(Math.abs(a.made))}${end}` : a.short ? `At most ${whole(a.made)}${end}. Some costs are missing` : `We ${a.made < 0 ? 'lost' : 'made'} ${whole(Math.abs(a.made))}${end}`;
      const SRC = { waiting: 'Not finished, so the quoted hours are used', typed: 'Typed in by hand', usual: 'Our usual figure', quote: 'From the quote', bidpath: 'From the BidPath invoices' };
      const cell = (l, n, hours) => n == null ? '<span class="meta">Not in the quote</span>' : `${whole(n)}${hours != null ? `<span class="meta" style="display:block">${hrs(hours)}</span>` : ''}`;
      const cost = l => { const worse = l.quote != null && l.src !== 'waiting' && l.amount - l.quote > Math.max(100, l.quote * 0.2), id = 'pf-' + l.key;
        return `<tr><td><b>${esc(l.label)}</b><span class="meta" style="display:block">${esc([SRC[l.src], l.src === 'waiting' && l.clock ? `${hrs(l.clock)} clocked so far` : '', l.note].filter(Boolean).join('. '))}</span></td><td class="r">${q ? cell(l, l.quote, l.quoteHours) : ''}</td><td class="r${worse ? ' short' : ''}">${whole(l.amount)}${l.hours != null ? `<span class="meta" style="display:block">${hrs(l.hours)}</span>` : ''}</td>
          <td class="r">${l.fixed ? '' : `<button class="btn small link" data-pf="edit" data-key="${l.key}" aria-label="Change ${esc(l.label.toLowerCase())}">Change</button>`}</td></tr>`; };
      const days = {}; a.shifts.forEach(s => { const d = days[s.day + s.phase] = days[s.day + s.phase] || { day: s.day, phase: s.phase, hours: 0, who: [] }; d.hours += s.hours; if (s.person && !d.who.includes(s.person)) d.who.push(s.person); });
      const NAMES = { photo: 'Photo day', catalog: 'Cataloging and other', pickup: 'Pickup', clean: 'Cleanout' };
      app.innerHTML = nav() + `<div class="wrap"><div class="head"><div><a href="#profit" class="meta">Back to all auctions</a><h1>${esc(a.name)}</h1><div class="sub">${a.closeDay ? `${a.status === 'running' ? 'Closes' : 'Closed'} ${day(a.closeDay)}` : ''}${a.saleNo ? `, sale ${esc(a.saleNo)}` : ''}</div></div><div class="row"><span class="chip ${a.status === 'final' ? 'ok' : 'warn'}">${{ final: 'Final', payout: 'Payout not approved yet', running: 'Running' }[a.status]}</span><a class="btn" href="#card/${esc(a.id)}">Open project</a></div></div>
        <section class="panel"><div class="verdict" style="margin-top:0">${esc(head)}</div>
          ${a.made != null ? `<p>${q && !a.short ? `That’s ${whole(Math.abs(gap))} ${gap >= 0 ? 'better' : 'worse'} than the quote. ` : ''}${off && off[1] > 50 && !a.live ? `The biggest overrun was ${esc(off[0].label.toLowerCase())}: ${off[0].hours != null ? `${hrs(off[0].hours)}, and we quoted ${hrs(off[0].quoteHours)}` : `${whole(off[0].amount)}, and we quoted ${whole(off[0].quote)}`}.` : ''}</p>` : ''}
          ${a.made != null ? `<div class="three"><div><span class="label">${a.soldSrc === 'bids' ? 'Bids so far' : a.soldSrc === 'quote' ? 'Expected sale' : 'Sold for'}</span><b>${whole(a.sold)}</b>${q ? `<span class="meta">Quoted ${whole(q.hammer)}</span>` : ''}</div><div><span class="label">We kept</span><b>${a.margin == null ? '—' : a.margin + '%'}</b><span class="meta">of the ${whole(a.totalIn)} that came to us</span></div><div><span class="label">Per hour worked</span><b>${a.perHour == null ? '—' : whole(a.perHour)}</b><span class="meta">after paying the crew</span></div></div>` : ''}
          ${a.warnings.map(w => `<div class="warnbox" style="margin-top:8px">${esc(w)}</div>`).join('')}</section>
        <section class="panel" style="padding:16px 0 0"><h2 style="padding:0 16px">Quote and actual</h2><div class="tbl"><table class="pf-table"><thead><tr><th>Money in</th><th class="r">${q ? 'Quote' : ''}</th><th class="r">${a.status === 'running' ? 'On track' : 'Actual'}</th><th></th></tr></thead><tbody>
          ${a.income.map(l => `<tr><td><b>${esc(l.label)}</b>${l.src ? `<span class="meta" style="display:block">${esc(SRC[l.src])}</span>` : ''}</td><td class="r">${q ? whole(l.quote) : ''}</td><td class="r">${whole(l.amount)}</td><td></td></tr>`).join('')}
          <tr class="pf-sum"><td><b>What came to us</b></td><td class="r">${q ? `<b>${whole(q.in)}</b>` : ''}</td><td class="r"><b>${whole(a.totalIn)}</b></td><td></td></tr></tbody>
          <thead><tr><th>What it cost</th><th></th><th></th><th></th></tr></thead><tbody>${a.lines.map(cost).join('')}
          <tr class="pf-sum"><td><b>All costs</b></td><td class="r">${q ? `<b>${whole(q.costs)}</b>` : ''}</td><td class="r"><b>${whole(a.costs)}</b></td><td></td></tr>
          <tr class="pf-sum"><td><b>${a.overhead ? 'We make' : 'We make, before overhead'}</b></td><td class="r">${q ? `<b>${whole(q.made)}</b>` : ''}</td><td class="r">${made(a)}</td><td></td></tr></tbody></table></div>
          <div class="row" style="padding:12px 16px 16px">${a.lines.some(l => l.key === 'other') ? '' : '<button class="btn small" data-pf="edit" data-key="other">Add another cost</button>'}</div></section>
        ${lowOne(a)}
        <section class="panel">${`<h2>Who worked, and when</h2>`}${a.shifts.length ? `<ul class="items">${Object.values(days).map(d => `<li><span>${short(d.day)}, ${NAMES[d.phase]}<span class="meta" style="display:block">${esc(d.who.join(', '))}</span></span><b>${hrs(d.hours)}</b></li>`).join('')}</ul><p class="meta">Time is sorted by the project’s own dates, unless the job says what it was for.${a.sharedHours ? ` ${hrs(a.sharedHours)} of this is a share of general consignment time, divided by number of lots between the consignment auctions being worked on that day.` : ''}</p>` : `<p class="empty">No clocked hours are matched to this auction.</p>`}</section></div>`;
    }

    function modal(html) { const bg = document.createElement('div'); bg.className = 'modal-bg'; bg.innerHTML = `<div class="modal" role="dialog" aria-modal="true" aria-labelledby="pf-title">${html}</div>`; document.body.appendChild(bg); bg.addEventListener('click', e => { if (e.target === bg || e.target.closest('[data-close]')) bg.remove(); }); return bg; }
    function edit(key) {
      const l = one.lines.find(x => x.key === key) || { label: 'Other costs', amount: '', src: '' }, h = l.hours != null, id = one.id;
      const bg = modal(`<h2 id="pf-title">${esc(l.label)}</h2><form style="display:grid;gap:12px"><label class="field" for="pf-v">${h ? 'Hours, everyone added together' : 'Amount ($)'}<input type="text" inputmode="decimal" id="pf-v" value="${l.src === 'typed' || !h ? esc(h ? l.hours : l.amount) : ''}" placeholder="${h ? esc(l.hours) : ''}"></label><label class="field" for="pf-n">Note<input type="text" id="pf-n" value="${esc(l.src === 'typed' ? l.note : '')}"></label><p class="meta">Clear the box to go back to ${h && key !== 'admin' ? 'the clocked hours' : 'our usual figure'}.</p><div class="row"><button class="btn primary" type="submit">Save</button><button class="btn" type="button" data-close>Cancel</button></div></form>`);
      bg.querySelector('#pf-v').focus();
      bg.querySelector('form').addEventListener('submit', async e => { e.preventDefault(); const b = bg.querySelector('[type=submit]'); b.disabled = true;
        try { await api('/profit/cost', { auctionId: id, key, value: bg.querySelector('#pf-v').value, note: bg.querySelector('#pf-n').value }); bg.remove(); L = one = null; toast('Saved.'); if (location.hash.includes(id)) detail(id); } catch (err) { b.disabled = false; toast(err.message, true); } });
    }
    function add() {
      file = null;
      const bg = modal(`<h2 id="pf-title">Add hours from Connecteam</h2><p class="sub">Use the timesheet export that lists every shift under its job. Pay is left out. Only the hours are saved.</p>
        <label class="field" for="pf-file">Export file (.xlsx or .csv)<input type="file" id="pf-file" accept=".xlsx,.csv,.tsv,text/csv"></label><div id="pf-found" aria-live="polite"></div><div class="row"><button class="btn primary" type="button" id="pf-go" disabled>Save these hours</button><button class="btn" type="button" data-close>Cancel</button></div>`), found = bg.querySelector('#pf-found'), go = bg.querySelector('#pf-go');
      bg.querySelector('#pf-file').addEventListener('change', async e => {
        const f = e.target.files[0]; file = null; go.disabled = true; if (!f) return; found.innerHTML = '<p class="meta">Reading it…</p>';
        try { file = read(/\.xlsx$/i.test(f.name) ? await xlsx(await f.arrayBuffer()) : csv((await f.text()).replace(/^\ufeff/, ''))); } catch (err) { found.innerHTML = `<div class="badbox">${esc(err.message)}</div>`; return; }
        const off = file.stated && Math.abs(file.stated - file.hours) > Math.max(1, file.rows.length / 60);
        found.innerHTML = `<div class="note"><b>${day(file.from)} to ${day(file.to)}</b><br>${file.rows.length.toLocaleString('en-US')} shifts, ${hrs(file.hours)}, ${file.jobs.length} jobs</div>
          ${off ? `<div class="warnbox">The file’s own total is ${hrs(file.stated)}, which doesn’t match. Some shifts may be missing.</div>` : ''}${file.skipped ? `<div class="warnbox">${file.skipped} shift${file.skipped === 1 ? '' : 's'} had no hours or more than 24, and won’t be saved. Someone may have forgotten to clock out.</div>` : ''}
          <label class="tick"><input type="checkbox" id="pf-all" checked> This file has every job for those days</label><p class="meta">Hours already saved for those days are replaced, so nothing is counted twice.</p>`; go.disabled = false;
      });
      go.addEventListener('click', async () => { go.disabled = true; go.textContent = 'Saving…';
        try { const { from, to, jobs, people, rows } = file, r = await api('/profit/hours', { from, to, jobs, people, rows, all: bg.querySelector('#pf-all').checked }); bg.remove(); L = one = null; toast(`Saved ${hrs(r.hours)}.`); list(); } catch (err) { go.disabled = false; go.textContent = 'Save these hours'; toast(err.message, true); } });
    }
    app.addEventListener('click', async e => {
      const b = e.target.closest('[data-pf]'); if (!b) return; const what = b.dataset.pf;
      if (what === 'show') { showing = b.dataset.to; list(true); app.querySelector(`[data-to=${showing}]`).focus(); }
      else if (what === 'import') add();
      else if (what === 'edit') edit(b.dataset.key);
      else if (what === 'match' || what === 'pull') { b.disabled = true; try { await (what === 'pull' ? api('/profit/pull', {}) : api('/profit/match', { job: b.dataset.job, auctionId: b.previousElementSibling.value })); toast(what === 'pull' ? 'Hours are up to date.' : 'Saved.'); list(); } catch (err) { b.disabled = false; toast(err.message, true); } }
    });
    return { list, detail, clear() { L = one = file = null; } };
  }
  const out = { csv, xlsx, read, page };
  if (typeof module === 'object' && module.exports) module.exports = out; else window.Profit = out;
})();
