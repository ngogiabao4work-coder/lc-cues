// Dùng chung trình soạn và lịch của Radar, giữ trang và hồ sơ Kho ở dưới.
(() => {
  'use strict';
  const panel = document.createElement('dialog');
  panel.id = 'storyPanel';
  panel.setAttribute('aria-label', 'Story');
  const fallback = document.createElement('button');
  fallback.type = 'button';
  fallback.className = 'btn';
  panel.append(fallback);
  document.body.append(panel);
  let frame;

  function close() {
    panel.close();
    frame.remove();
    frame = null;
  }

  function canLeave() {
    const child = frame.contentDocument;
    const modal = child?.activeElement?.closest('dialog[open]') || child?.querySelector('dialog[open]');
    if (modal) {
      if (modal.requestClose) modal.requestClose();
      else if (modal.dispatchEvent(new Event('cancel', {cancelable:true}))) modal.close();
      return false;
    }
    return !child || frame.contentWindow.canLeaveStory?.() !== false;
  }

  function leave() {
    if (!panel.open || !canLeave()) return;
    close();
    if (history.state?.storyPanel) history.back();
  }

  function escape(event) {
    if (event.key !== 'Escape' || event.defaultPrevented || event.isComposing || event.repeat) return;
    if (frame.contentDocument?.querySelector('dialog[open]')) return;
    event.preventDefault();
    leave();
  }

  panel.oncancel = event => {
    event.preventDefault();
    leave();
  };
  fallback.onclick = leave;
  fallback.onkeydown = escape;

  function connect() {
    if (!panel.open || this !== frame) return;
    const child = frame.contentDocument;
    const back = child?.getElementById('return');
    fallback.hidden = !!back;
    if (!back) return;
    back.dataset.origin = fallback.textContent;
    back.title = back.ariaLabel = 'Về ' + fallback.textContent;
    back.onclick = event => {
      event.preventDefault();
      leave();
    };
    child.addEventListener('keydown', escape);
    // Lịch và trình soạn thay nhau trong một mục lịch sử của Radar.
    const link = child.querySelector('#today, header .compose');
    link?.addEventListener('click', event => {
      event.preventDefault();
      if (canLeave()) frame.contentWindow.location.replace(link.href);
    });
    if (!child.querySelector('dialog[open]')) frame.focus({preventScroll:true});
  }

  document.addEventListener('click', event => {
    const trigger = event.target.closest('button[data-story]');
    if (!trigger || panel.open) return;
    const code = trigger.dataset.story;
    fallback.textContent = code ? 'Kho' : 'Kênh Facebook';
    fallback.hidden = false;
    history.pushState({storyPanel:true}, '');
    frame = document.createElement('iframe');
    frame.title = 'Story trong Radar';
    frame.onload = connect;
    frame.src = code ? '/story.html?stock=' + encodeURIComponent(code) : '/story.html';
    panel.append(frame);
    panel.showModal();
  });

  window.addEventListener('popstate', event => {
    if (panel.open && !history.state?.storyPanel) {
      event.stopImmediatePropagation();
      if (canLeave()) close();
      else history.forward();
    } else if (history.state?.storyPanel) {
      event.stopImmediatePropagation();
      if (!panel.open) history.back();
    }
  });
  if (history.state?.storyPanel) history.back();
})();
