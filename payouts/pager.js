/* One look for every long list: 10 to a page, "1 to 10 of 63", Previous and Next. Nothing shows when it all fits on one page.
   A list keeps its own page number and goes back to page 1 whenever its search changes. */
(function () {
  'use strict';
  const SIZE = 10, pages = total => Math.max(1, Math.ceil(total / SIZE)), fit = (page, total) => Math.min(Math.max(1, Number(page) || 1), pages(total));
  const slice = (list, page) => { const p = fit(page, list.length); return list.slice((p - 1) * SIZE, p * SIZE); };
  function html(name, page, total) {
    const p = fit(page, total), last = pages(total); if (last < 2) return '';
    const b = (to, text, off) => `<button type="button" class="btn small" data-pager="${name}" data-page="${to}"${off ? ' disabled' : ''}>${text}</button>`;
    return `<div class="row pager" role="group" aria-label="Pages" style="margin-top:10px;align-items:center">${b(p - 1, 'Previous', p === 1)}<span class="meta" aria-live="polite">${(p - 1) * SIZE + 1} to ${Math.min(p * SIZE, total)} of ${total}</span>${b(p + 1, 'Next', p === last)}</div>`;
  }
  window.Pager = { SIZE, slice, html };
})();
