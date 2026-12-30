/* Sharp item photos on the BidPath (SAM) staff pages.
   Loaded by BidPath: Settings > System Parameters > Layout & site customization >
   Look & Feel > "Custom admin Javascript location". Undo: clear that box and save.
   It does three things, sends nothing anywhere, and never saves or submits anything:
   1. Shows BidPath's own larger photo file (_l.jpg) in place of the tiny one (_s.jpg),
      only for photos on screen.
   2. On an auction's lots page, rewords the Quick Import checkboxes in plain English and
      starts with "matched by item number" ticked instead of "matched by lot number".
   3. On the home screen, adds the other active and recent closed auctions back to the two
      lists, with totals read from each auction's own Lots page. */
(function () {
  'use strict';
  if (!/^\/admin\/(manage-inventory|manage-auctions\/edit-lot)(\/|$)/.test(location.pathname)) return;
  if (!('IntersectionObserver' in window)) return;

  var PHOTOS = '#lot-images-basic img, .manage-inventory-items table.datagrid img';
  var SMALL = /^(\/images\/lot\/\d+\/\d+)_s\.jpg$/;

  function sharpen(img) {
    var url;
    try { url = new URL(img.src); } catch (e) { return; }
    var match = url.origin === location.origin && SMALL.exec(url.pathname);
    if (!match) return;
    var original = img.src;
    var big = new Image();
    // Swap only once the larger file has loaded; if it is missing, the small one stays.
    big.onload = function () { if (img.src === original) img.src = big.src; };
    big.src = match[1] + '_l.jpg' + url.search;
  }

  var onScreen = new IntersectionObserver(function (entries) {
    entries.forEach(function (entry) {
      if (!entry.isIntersecting) return;
      onScreen.unobserve(entry.target);
      sharpen(entry.target);
    });
  }, { rootMargin: '300px' });

  var seen = new WeakSet();
  function scan() {
    document.querySelectorAll(PHOTOS).forEach(function (img) {
      if (seen.has(img)) return;
      seen.add(img);
      onScreen.observe(img);
    });
  }

  function start() {
    scan();
    // BidPath redraws parts of the page (sorting, paging), so look again after changes.
    var timer;
    new MutationObserver(function () {
      clearTimeout(timer);
      timer = setTimeout(scan, 200);
    }).observe(document.body, { childList: true, subtree: true });
  }

  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', start);
  else start();
})();

/* Quick Import checkboxes on the lots page (approved by Katie 12/29/2026). */
(function () {
  'use strict';
  if (!/^\/admin\/manage-auctions\/lots(\/|$)/.test(location.pathname)) return;

  var BY_ITEM = 'Overwrite existing items with matching item#';
  var BY_LOT = 'Overwrite existing lots with matching lot#';
  // Matched on BidPath's exact text, not ids. If BidPath changes a label, it is left alone.
  var WORDING = {};
  WORDING[BY_ITEM] = 'Update items already in BidPath, matched by item number (BNA staff use this one)';
  WORDING[BY_LOT] = 'Update lots already in this auction, matched by lot number';
  WORDING['Replace existing images/files'] = 'Replace the photos already on the item with the ones in this import';
  WORDING['Convert line breaks to HTML in description'] = 'Keep line breaks in descriptions';
  WORDING['Clear empty fields'] = 'Blank cells in the file erase what\'s in BidPath';

  var defaultSet = false;

  function apply() {
    var boxes = {};
    document.querySelectorAll('#main .label-input.checkBox .long-label span').forEach(function (label) {
      var text = label.textContent.trim();
      if (!Object.prototype.hasOwnProperty.call(WORDING, text)) return;
      boxes[text] = label.closest('.label-input').querySelector('input[type=checkbox]');
      label.textContent = WORDING[text];
    });
    // Once per page load, so it never undoes a choice someone makes afterwards.
    // Setting .checked skips BidPath's "Are you sure?" pop-up, which only shows on a click.
    if (!defaultSet && boxes[BY_ITEM] && boxes[BY_LOT]) {
      defaultSet = true;
      boxes[BY_ITEM].checked = true;
      boxes[BY_LOT].checked = false;
    }
  }

  function start() {
    apply();
    var timer;
    new MutationObserver(function () {
      clearTimeout(timer);
      timer = setTimeout(apply, 200);
    }).observe(document.body, { childList: true, subtree: true });
  }

  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', start);
  else start();
})();

/* Home screen overview (approved by Katie 12/30/2026). Since SAM v6.6.2 BidPath sends only one
   auction per list. This reads pages the signed-in person can already open; it changes nothing.
   If BidPath goes back to sending several, this stays out of the way. */
(function () {
  'use strict';
  if (!/^\/admin(\/manage-home(\/dashboard)?)?\/?$/.test(location.pathname)) return;

  var MAX_EXTRA = { active: 10, closed: 5 };
  var KEEP_MS = 10 * 60 * 1000;   // reuse totals for 10 minutes, so going back Home is quick
  // [label shown, label on the Lots page]
  var TOTALS = {
    active: [['Current Bid Total', 'Current bid total'], ['Sold lots', 'Sold lots'], ['Views', 'Total Views']],
    closed: [['Sold lots', 'Sold lots'], ['Hammer Price Total', 'Winning bids total'], ['Views', 'Total Views']]
  };
  var lists = {}, totals = {}, queue = Promise.resolve();

  function getPage(url) {
    return fetch(url, { credentials: 'same-origin' }).then(function (r) {
      if (!r.ok) throw new Error('status ' + r.status);
      return r.text();
    }).then(function (html) { return new DOMParser().parseFromString(html, 'text/html'); });
  }
  function clean(node) { return node ? node.textContent.replace(/\s+/g, ' ').trim() : ''; }
  function lotsId(link) {
    var m = /\/lots\/id\/(\d+)/.exec(link.getAttribute('href') || '');
    return m && m[1];
  }

  function getList(kind) {
    if (!lists[kind]) lists[kind] = getPage('/admin/manage-auctions?show=' + kind).then(function (doc) {
      var table = doc.querySelector('table.datagrid');
      if (!table) return [];
      var heads = Array.prototype.map.call(table.querySelectorAll('th'), function (h) { return clean(h).toLowerCase(); });
      return Array.prototype.map.call(table.querySelectorAll('tr'), function (row) {
        var link = row.querySelector('td a[href*="/lots/id/"]');
        if (!link) return null;
        function cell(name) { var i = heads.indexOf(name); return i < 0 ? '' : clean(row.cells[i]); }
        return { id: lotsId(link), name: cell('auction name'), sale: cell('sale #'), end: cell('end date'), lots: cell('lots') };
      }).filter(function (a) { return a && a.id; });
    });
    return lists[kind];
  }

  // One Lots page at a time: they are big, and BidPath should not feel this.
  function getTotals(id) {
    if (totals[id]) return totals[id];
    var key = 'bna-totals-' + id;
    try {
      var saved = JSON.parse(sessionStorage.getItem(key));
      if (saved && Date.now() - saved.at < KEEP_MS) return (totals[id] = Promise.resolve(saved.values));
    } catch (e) { /* no saved copy */ }
    totals[id] = queue.then(function () { return getPage('/admin/manage-auctions/lots/id/' + id); }).then(function (doc) {
      var values = {};
      clean(doc.querySelector('.auction-bids')).split('|').forEach(function (part) {
        var at = part.indexOf(':');
        if (at > 0) values[part.slice(0, at).trim()] = part.slice(at + 1).trim();
      });
      if (!Object.keys(values).length) throw new Error('no totals');
      try { sessionStorage.setItem(key, JSON.stringify({ at: Date.now(), values: values })); } catch (e) { /* full */ }
      return values;
    });
    queue = totals[id].catch(function () {});
    return totals[id];
  }

  function make(tag, cls, text) {
    var el = document.createElement(tag);
    if (cls) el.className = cls;
    if (text) el.textContent = text;
    return el;
  }
  function line(name, value) {
    var row = make('div', 'line-block');
    row.appendChild(make('div', 'fleft line-name', name + ':'));
    row.appendChild(make('div', 'fleft line-value', value));
    return row;
  }

  function addAuction(box, kind, auction) {
    var item = make('div', 'bna-auction');
    item.style.cssText = 'clear:both;padding-top:18px';
    var link = make('a');
    link.href = '/admin/manage-auctions/lots/id/' + auction.id;
    link.appendChild(make('div', 'fleft auction-title', auction.name + (auction.sale ? ' (#' + auction.sale + ')' : '')));
    item.appendChild(link);
    item.appendChild(make('div', 'clear'));
    if (auction.end) item.appendChild(make('div', 'fleft auction-subtitle', (kind === 'closed' ? 'Closed ' : 'Closes ') + auction.end));
    item.appendChild(make('div', 'clear'));
    var rows = make('div');
    rows.appendChild(make('div', 'line-block', 'Loading totals...'));
    item.appendChild(rows);
    box.appendChild(item);
    getTotals(auction.id).then(function (values) {
      rows.textContent = '';
      TOTALS[kind].forEach(function (t) { if (values[t[1]]) rows.appendChild(line(t[0], values[t[1]].replace(/\s*\(.*\)$/, ''))); });
      if (auction.lots) rows.appendChild(line('Lots', auction.lots));
    }).catch(function () {
      rows.textContent = '';
      rows.appendChild(make('div', 'line-block', "Couldn't load the totals. Open the auction to see them."));
    });
  }

  function fill(kind) {
    var more = document.querySelector('#main .auction-panel-content a[href*="show=' + kind + '"]');
    var box = more && more.closest('.auction-panel-content').querySelector('.qpanel-ctl > div');
    if (!box || box.querySelector('.bna-more')) return;
    var shown = {};
    box.querySelectorAll('a[href*="/lots/id/"]').forEach(function (a) { shown[lotsId(a)] = true; });
    if (Object.keys(shown).length > 1) return;   // BidPath is showing several again
    var holder = make('div', 'bna-more');
    holder.style.cssText = 'clear:both';
    box.appendChild(holder);
    getList(kind).then(function (list) {
      list.filter(function (a) { return !shown[a.id]; }).slice(0, MAX_EXTRA[kind])
        .forEach(function (a) { addAuction(holder, kind, a); });
    }).catch(function () { /* leave BidPath's own list as it is */ });
  }

  function apply() { fill('active'); fill('closed'); }

  function start() {
    apply();
    // BidPath redraws the lists when the currency changes, so add ours again if they vanish.
    var timer;
    new MutationObserver(function () {
      clearTimeout(timer);
      timer = setTimeout(apply, 200);
    }).observe(document.body, { childList: true, subtree: true });
  }

  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', start);
  else start();
})();
