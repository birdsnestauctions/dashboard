/* Sharp item photos on the BidPath (SAM) staff pages.
   Loaded by BidPath: Settings > System Parameters > Layout & site customization >
   Look & Feel > "Custom admin Javascript location". Undo: clear that box and save.
   It does one thing: shows BidPath's own larger photo file (_l.jpg) in place of the
   tiny one (_s.jpg), only for photos on screen. It reads no other data, sends
   nothing anywhere, and changes nothing that gets saved. */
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
