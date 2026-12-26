'use strict';

// Tọa độ chuột và cảm ứng quy về cùng kích thước với JPEG.
function storyCanvas({select, current, change, commit, cancel}) {

  const stage = document.querySelector('#stage');
  const canvas = document.querySelector('#art');
  const outline = document.querySelector('#selection');
  const clamp = (n, min, max) => Math.min(max, Math.max(min, n));
  let boxes = [];
  let drag;

  function draw(doc, product, images, logo) {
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
  }

  function point(event) {
    const rect = canvas.getBoundingClientRect();
    return {
      x: (event.clientX - rect.left) * 1080 / rect.width,
      y: (event.clientY - rect.top) * 1920 / rect.height,
    };
  }

  function contains(box, pos) {
    const theta = box.angle * Math.PI / 180;
    const x = pos.x - box.x, y = pos.y - box.y;
    return Math.abs(x * Math.cos(theta) + y * Math.sin(theta)) <= box.w / 2 &&
      Math.abs(y * Math.cos(theta) - x * Math.sin(theta)) <= box.h / 2;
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

  stage.addEventListener('pointerdown', event => {
    if (event.button !== 0 || drag) return;
    const start = point(event);
    const handle = event.target.closest('[data-handle]')?.dataset.handle;
    const box = handle ? boxes.find(b => b.id === current()) : boxes.findLast(b => contains(b, start));
    if (!box) return;
    const layer = select(box.id);
    drag = {box, start, handle, pointer: event.pointerId, size: layer.size};
    stage.setPointerCapture(event.pointerId);
    stage.focus({preventScroll:true});
    event.preventDefault();
  });

  stage.addEventListener('pointermove', event => {
    if (drag?.pointer !== event.pointerId) return;
    const {box, start, handle, size} = drag;
    const pos = point(event);
    const dx = pos.x - start.x, dy = pos.y - start.y;
    if (!drag.moved && Math.hypot(dx, dy) < 4) return;
    drag.moved = true;
    if (handle === 'rotate') {
      const direction = p => Math.atan2(p.y - box.y, p.x - box.x);
      const degrees = box.angle + (direction(pos) - direction(start)) * 180 / Math.PI;
      change({angle: Math.round((degrees + 540) % 360 - 180)});
    } else if (handle === 'scale') {
      const distance = p => Math.hypot(p.x - box.x, p.y - box.y);
      const scaled = Math.round(size * distance(pos) / Math.max(1, distance(start)));
      change({size: box.id === 'logo' ? clamp(scaled,64,440) : clamp(scaled,24,220)});
    } else {
      change(move(box, dx, dy));
    }
  });

  function finish(event) {
    if (drag?.pointer !== event.pointerId) return;
    const moved = drag.moved;
    drag = null;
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

  return {draw, preview};
}
