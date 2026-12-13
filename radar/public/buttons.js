/* Nút thao tác trong LC Radar. Không ghi đè trạng thái disabled do từng form quản lý. */
const ButtonUI = (() => {
  const selector = 'button, a.btn, label.btn, [role="button"]';
  const pending = new Set();
  const running = new WeakSet();
  const reported = new WeakSet();
  const locked = el => el && (el.matches(':disabled, [aria-disabled=true], [aria-busy=true]') ||
    (el.dataset.task && pending.has(el.dataset.task)));

  // Giữ chỉ báo nếu công việc nền (như đối soát) vẫn chạy sau khi đã nhận phản hồi.
  function sync(button) {
    const active = running.has(button) || reported.has(button) || pending.has(button.dataset.task);
    if (active) button.setAttribute('aria-busy', 'true');
    else button.removeAttribute('aria-busy');
  }
  function busy(button, on) {
    if (!button) return;
    if (on) reported.add(button);
    else reported.delete(button);
    sync(button);
  }

  // Một lệnh có thể có hai nút (Quét/Dừng), hoặc được vẽ lại trong lúc chờ phản hồi.
  function group(button, on) {
    if (on) running.add(button);
    else running.delete(button);
    const key = button.dataset.task;
    if (!key) return sync(button);
    if (on) pending.add(key);
    else pending.delete(key);
    sync(button);
    for (const other of document.querySelectorAll('button[data-task]')) {
      if (other !== button && other.dataset.task === key) sync(other);
    }
  }
  async function run(button, action) {
    if (locked(button)) return;
    group(button, true);
    try { return await action(); }
    finally { group(button, false); }
  }
  function action(fn) {
    return function (event) { return run(this, () => fn.call(this, event)); };
  }

  // Chặn cả Enter trong form. Chỉ hỏi cho lệnh chưa có xác nhận hoặc Hoàn tác riêng.
  function guard(event) {
    const button = event.type === 'submit' ? event.submitter : event.target.closest?.(selector);
    if (!button) return;
    if (locked(button) || (event.type === 'click' && button.dataset.confirm && !confirm(button.dataset.confirm))) {
      event.preventDefault();
      event.stopImmediatePropagation();
    }
  }
  document.addEventListener('click', guard, true);
  document.addEventListener('submit', guard, true);
  document.addEventListener('keydown', e => {
    if (!e.target.matches?.('label.btn[role=button]') || !['Enter', ' '].includes(e.key)) return;
    e.preventDefault();
    if (!e.repeat && !locked(e.target)) e.target.click();
  });
  return { busy, run, action, sync };
})();
