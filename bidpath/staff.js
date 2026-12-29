/* Sharp item photos on the BidPath (SAM) staff pages.
   Loaded by BidPath: Settings > System Parameters > Layout & site customization >
   Look & Feel > "Custom admin Javascript location". Undo: clear that box and save.
   It does two things, sends nothing anywhere, and never saves or submits anything:
   1. Shows BidPath's own larger photo file (_l.jpg) in place of the tiny one (_s.jpg),
      only for photos on screen.
   2. On an auction's lots page, rewords the Quick Import checkboxes in plain English and
      starts with "matched by item number" ticked instead of "matched by lot number". */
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
