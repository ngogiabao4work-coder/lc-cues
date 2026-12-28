'use strict';

// Ô "Thư mục ảnh gậy" ở Cài đặt: thư mục gốc mà Kho và máy đăng đọc ảnh. Web có ô riêng ở Quản trị web.
const driveRoot = (() => {
  const form = $('#driveRoot'), input = $('#s_driveRoot'), note = $('#driveRootNote');
  let root = '';
  function say(text, bad = false) {
    note.textContent = text;
    note.classList.toggle('down', bad);
  }
  const status = async () => (await api('/api/inventory/sync')).drive;
  async function change(path) {
    await api('/api/post/settings', 'POST', { driveRoot: path });
    return status();
  }
  function report(drive) {
    say('Đang dùng: ' + (root || 'chưa chọn') + (drive.error ? ' · ' + drive.error
      : drive.lastAt ? ' · đã đọc ' + ctlDateTime.format(drive.lastAt) : ''), !!drive.error);
  }
  async function show(path = '') {
    if (input.value === root) input.value = path;   // đang gõ dở thì giữ
    root = path;
    report(await status());
  }
  form.onsubmit = event => {
    event.preventDefault();
    const next = input.value.trim();
    if (next === root) return say('Radar đang dùng đúng thư mục này.');
    if (!confirm('Đổi thư mục ảnh gậy?\n\nTừ: ' + (root || 'chưa chọn') + '\nSang: ' + next +
      '\n\nKho và Đăng bài sẽ đọc lại ảnh từ thư mục mới. Ảnh em nối tay theo thư mục cũ được nhớ, đổi về là dùng lại.')) return;
    ButtonUI.run(event.submitter || form.querySelector('button'), async () => {
      try {
        const drive = await change(next);
        if (drive.error) {   // Thư mục hỏng làm máy đăng thiếu ảnh, nên trả lại thư mục cũ
          await change(root);
          return say('Chưa đổi: ' + drive.error + '. Radar vẫn dùng ' + (root || 'cài đặt cũ') + '.', true);
        }
        input.value = root = next;
        report(drive);
        flash('Đã đổi thư mục ảnh gậy');
      } catch {
        say('Chưa xác nhận được. Mở lại Cài đặt để xem thư mục đang dùng.', true);
      }
    });
  };
  return { show };
})();
