'use strict';

// Keep the app and its database alive for this Radar session only.
function createPocketLauncher(options) {
  let running;
  let closing;
  async function open() {
    if (closing) throw Error('Radar đang đóng. Mở lại sau khi cập nhật.');
    if (!running) {
      const modulePath = options.book ? '../pocket/book.js' : '../pocket/start.js';
      running = import(modulePath).then(module => module.start(options)).catch(error => {
        running = undefined;
        throw error;
      });
    }
    const pocket = await running;
    if (closing) throw Error('Radar đang đóng.');
    return {entry: pocket.entry()};
  }
  function close() {
    return closing ??= Promise.resolve(running).then(pocket => pocket?.close());
  }
  return {open, close};
}
module.exports = {createPocketLauncher};
