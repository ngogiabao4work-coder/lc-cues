'use strict';

// Một vòng liên tục qua cả ngày cuối tháng. Mốc 29/12/2026 là ngày A.
(() => {
  const ids = ['a', 'b', 'd'];
  const day = 86400000;
  const epoch = Date.UTC(2026, 11, 29) - 7 * 3600000;
  let timer;
  let preview;

  function update() {
    clearTimeout(timer);
    const elapsed = Date.now() - epoch;
    const days = Math.floor(elapsed / day);
    const index = ((days % ids.length) + ids.length) % ids.length;
    document.documentElement.dataset.identity = preview || ids[index];
    timer = setTimeout(update, (days + 1) * day - elapsed);
  }

  window.previewIdentity = id => {
    preview = ids.includes(id) ? id : '';
    update();
  };
  window.addEventListener('pageshow', update);
  document.addEventListener('visibilitychange', update);
  update();
})();
