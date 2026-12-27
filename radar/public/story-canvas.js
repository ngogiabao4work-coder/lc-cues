'use strict';

// Tọa độ chuột và cảm ứng quy về cùng kích thước với JPEG.
function storyCanvas({select, current, change, commit, cancel}) {
  const stage = document.querySelector('#stage');
  const canvas = document.querySelector('#art');
  const outline = document.querySelector('#selection');
  const clamp = (n, min, max) => Math.min(max, Math.max(min, n));
  let boxes = [];
  let drag;
  let pinch;

  function positionHandles() {
    if (outline.hidden || outline.hasAttribute('data-photo')) return;
    const bounds = outline.getBoundingClientRect();
    const frame = stage.getBoundingClientRect();
    const angle = boxes.find(b => b.id === current()).angle * Math.PI / 180;
    const reach = outline.offsetHeight / 2 + 25;
    const x = bounds.left + bounds.width / 2;
    const y = bounds.top + bounds.height / 2;
    function fits(side) {
      const cx = x - Math.sin(angle) * reach * side;
      const cy = y + Math.cos(angle) * reach * side;
      return cx >= frame.left + 12 && cx <= frame.right - 12 && cy >= frame.top + 12 && cy <= frame.bottom - 12;
    }
    outline.toggleAttribute('data-small', outline.offsetWidth < 30 || outline.offsetHeight < 22);
    outline.toggleAttribute('data-flip', !fits(1));
    outline.toggleAttribute('data-no-rotate', !fits(1) && !fits(-1));
  }
  new ResizeObserver(positionHandles).observe(stage);

  function draw(doc, product, images, logo) {
    const missing = document.querySelector('#missing');
    const absent = doc.photos.some(p => !(images[p.index]?.naturalWidth || images[p.index]?.videoWidth));
    missing.hidden = !absent;
    if (absent) {
      missing.textContent = 'Thiếu ảnh. Chọn góc chụp khác hoặc tải lại trang.';
      boxes = [];
      outline.hidden = true;
      return;
    }
    boxes = StoryRender.draw(canvas, doc, product, images, logo);
    const box = boxes.find(b => b.id === current());
    outline.hidden = !box;
    if (!box) return;
    outline.toggleAttribute('data-photo', box.id.startsWith('photo'));
    const inset = box.id.startsWith('photo') ? '0px' : '6px';
    Object.assign(outline.style, {
      left: `calc(${(box.x - box.w/2) / 1080 * 100}% - ${inset})`,
      top: `calc(${(box.y - box.h/2) / 1920 * 100}% - ${inset})`,
      width: `calc(${box.w / 1080 * 100}% + 2 * ${inset})`,
      height: `calc(${box.h / 1920 * 100}% + 2 * ${inset})`,
      transform: 'rotate(' + box.angle + 'deg)',
    });
    positionHandles();
    return box;
  }

  function point(event) {
    const rect = canvas.getBoundingClientRect();
    return {
      x: (event.clientX - rect.left) * 1080 / rect.width,
      y: (event.clientY - rect.top) * 1920 / rect.height,
    };
  }

  function contains(box, pos, margin = 0) {
    const theta = box.angle * Math.PI / 180;
    const x = pos.x - box.x, y = pos.y - box.y;
    return Math.abs(x * Math.cos(theta) + y * Math.sin(theta)) <= box.w / 2 + margin &&
      Math.abs(y * Math.cos(theta) - x * Math.sin(theta)) <= box.h / 2 + margin;
  }

  function move(box, dx, dy) {
    if (box.id.startsWith('photo')) {
      return {
        x: clamp(box.offsetX + dx, -box.w * .44, box.w * .44),
        y: clamp(box.offsetY + dy, -box.h * .44, box.h * .44),
      };
    }
    return {x: clamp(box.x + dx, 0, 1080), y: clamp(box.y + dy, 0, 1920)};
  }

  const distance = (a,b) => Math.hypot(a.x - b.x, a.y - b.y);
  stage.addEventListener('pointerdown', event => {
    if (event.button !== 0) return;
    const start = point(event);
    if (drag) {
      if (event.pointerType !== 'touch' || pinch || !drag.box.id.startsWith('photo')) return;
      stage.setPointerCapture(event.pointerId);
      pinch = {pointer:event.pointerId, second:start, distance:Math.max(1, distance(drag.last,start))};
      return;
    }
    // Chốt ô nhập trước khi đổi lớp. Sự kiện change phải ghi vào lớp cũ.
    if (document.activeElement.matches('input,textarea')) document.activeElement.blur();
    const handle = event.target.closest('[data-handle]')?.dataset.handle;
    const active = boxes.find(b => b.id === current());
    const margin = 6 * 1080 / canvas.getBoundingClientRect().width;
    const inSelection = active && !active.id.startsWith('photo') && contains(active,start,margin);
    const box = handle || inSelection ? active : boxes.findLast(b => contains(b, start));
    if (!box) return;
    const layer = select(box.id);
    drag = {box, start, last:start, handle, pointer:event.pointerId, size:layer.size, zoom:layer.zoom};
    stage.setPointerCapture(event.pointerId);
    stage.focus({preventScroll:true});
    event.preventDefault();
  });

  stage.addEventListener('pointermove', event => {
    if (!drag || (drag.pointer !== event.pointerId && pinch?.pointer !== event.pointerId)) return;
    const {box, start, handle, size} = drag;
    const pos = point(event);
    if (drag.pointer === event.pointerId) drag.last = pos;
    else pinch.second = pos;
    if (pinch) {
      const zoom = drag.zoom * distance(drag.last,pinch.second) / pinch.distance;
      drag.moved = true;
      change({zoom:clamp(Math.round(zoom * 100) / 100, .5, 3)});
      return;
    }
    const dx = pos.x - start.x, dy = pos.y - start.y;
    if (!drag.moved && Math.hypot(dx, dy) < 4) return;
    drag.moved = true;
    if (handle === 'rotate') {
      const direction = p => Math.atan2(p.y - box.y, p.x - box.x);
      const degrees = box.angle + (direction(pos) - direction(start)) * 180 / Math.PI;
      change({angle: Math.round((degrees + 540) % 360 - 180)});
    } else if (handle === 'scale') {
      const scaled = Math.round(size * distance(pos,box) / Math.max(1, distance(start,box)));
      change({size: box.id === 'logo' ? clamp(scaled,64,440) : clamp(scaled,24,220)});
    } else {
      const next = move(box, dx, dy);
      if (!box.id.startsWith('photo')) {
        const snap = 4 * 1080 / canvas.getBoundingClientRect().width;
        if (Math.abs(next.x - 540) < snap) next.x = 540;
        if (Math.abs(next.y - 960) < snap) next.y = 960;
        stage.toggleAttribute('data-guide-x', next.x === 540);
        stage.toggleAttribute('data-guide-y', next.y === 960);
      }
      change(next);
    }
  });

  function finish(event) {
    if (!drag || (drag.pointer !== event.pointerId && pinch?.pointer !== event.pointerId)) return;
    const moved = drag.moved;
    drag = null;
    pinch = null;
    stage.removeAttribute('data-guide-x');
    stage.removeAttribute('data-guide-y');
    if (!moved) return;
    if (event.type === 'pointercancel') cancel();
    else commit();
  }
  for (const name of ['pointerup','pointercancel','lostpointercapture']) stage.addEventListener(name, finish);

  stage.addEventListener('keydown', event => {
    const dir = {ArrowUp:[0,-1], ArrowDown:[0,1], ArrowLeft:[-1,0], ArrowRight:[1,0]}[event.key];
    const box = boxes.find(b => b.id === current());
    if (!dir || !box || drag) return;
    event.preventDefault();
    const step = event.shiftKey ? 10 : 1;
    change(move(box, dir[0]*step, dir[1]*step));
    commit();
  });

  async function preview(filename) {
    if (!boxes.length) throw new Error('Em chọn lại ảnh trước khi xem nhé.');
    const blob = await new Promise(resolve => canvas.toBlob(resolve, 'image/jpeg', .95));
    if (!blob) throw new Error('Chưa xuất được ảnh. Em thử lại nhé.');
    const viewer = document.querySelector('#viewer');
    const link = viewer.querySelector('a');
    const image = viewer.querySelector('img');
    const url = URL.createObjectURL(blob);
    image.src = link.href = url;
    link.download = filename;
    viewer.addEventListener('close', () => {
      image.removeAttribute('src');
      link.removeAttribute('href');
      URL.revokeObjectURL(url);
    }, {once:true});
    viewer.showModal();
  }

  return {draw, preview, get dragging() { return !!drag; }};
}
