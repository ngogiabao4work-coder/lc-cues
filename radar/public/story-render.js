// Một bề mặt 9:16 dùng chung khi sửa, xem trước và xuất. Viền chọn nằm ngoài ảnh.
window.StoryRender = (() => {
  'use strict';

  const width = 1080, height = 1920;
  const single = [[0, 0, width, height]];
  const collage = [[32, 514, 1016, 626], [32, 1160, 498, 450], [550, 1160, 498, 450]];
  const graphemes = new Intl.Segmenter('vi', { granularity: 'grapheme' });
  const clamp = (value, min, max) => Math.min(max, Math.max(min, value));
  const radians = degrees => degrees * Math.PI / 180;

  function textValue(doc, product, id) {
    switch (id) {
      case 'name': return product.name || '';
      case 'code': return product.code ? 'Mã ' + product.code : '';
      case 'price': return product.price > 0 ? product.price.toLocaleString('vi-VN') + ' đ' : '';
      case 'custom': return doc.custom.text || '';
      default: return '';
    }
  }

  // Kích thước của hình chữ nhật sau khi xoay, tính theo trục của khung.
  function bounds(w, h, angle) {
    const cos = Math.abs(Math.cos(radians(angle)));
    const sin = Math.abs(Math.sin(radians(angle)));
    return { w: w * cos + h * sin, h: w * sin + h * cos };
  }

  function drawPhoto(ctx, doc, images, [left, top, w, h], index) {
    const photo = doc.photos[index];
    const image = images[photo.index];
    const iw = image?.videoWidth || image?.naturalWidth;
    const ih = image?.videoHeight || image?.naturalHeight;
    if (!iw || !ih) throw new Error('Thiếu ảnh cho ô ' + (index + 1));
    const x = left + w / 2, y = top + h / 2;
    const offsetX = clamp(photo.x, -w * 0.44, w * 0.44);
    const offsetY = clamp(photo.y, -h * 0.44, h * 0.44);

    // Phủ kín: khung nằm trong ảnh. Giữ trọn: ảnh nằm trong khung.
    const frame = bounds(w, h, photo.angle);
    const rotated = bounds(iw, ih, photo.angle);
    const scale = photo.zoom * (photo.fit === 'contain'
      ? Math.min(w / rotated.w, h / rotated.h)
      : Math.max(frame.w / iw, frame.h / ih));
    ctx.save();
    ctx.beginPath();
    ctx.rect(left, top, w, h);
    ctx.clip();
    ctx.translate(x, y);
    if (doc.blur) {
      const blur = Math.round(Math.min(w, h) / 25);
      const cover = Math.max((w + blur * 6) / iw, (h + blur * 6) / ih);
      ctx.filter = 'blur(' + blur + 'px)';
      ctx.drawImage(image, -iw * cover / 2, -ih * cover / 2, iw * cover, ih * cover);
      ctx.filter = 'none';
    }
    ctx.translate(offsetX, offsetY);
    ctx.rotate(radians(photo.angle));
    const fx = doc.effects;
    if (fx) {
      ctx.filter = 'brightness(' + fx.light + '%) contrast(' + fx.contrast + '%) saturate(' + fx.color + '%)';
    }
    ctx.drawImage(image, -iw * scale / 2, -ih * scale / 2, iw * scale, ih * scale);
    ctx.restore();
    const cropped = rotated.w * scale + 2 * Math.abs(offsetX) > w + 1 ||
      rotated.h * scale + 2 * Math.abs(offsetY) > h + 1;
    return { id: 'photo' + index, x, y, w, h, angle: 0, offsetX, offsetY, cropped };
  }

  function shade(ctx) {
    const gradient = ctx.createLinearGradient(0, 0, 0, height);
    gradient.addColorStop(0, 'rgba(3, 15, 8, .64)');
    gradient.addColorStop(.34, 'rgba(3, 15, 8, 0)');
    gradient.addColorStop(.73, 'rgba(3, 15, 8, 0)');
    gradient.addColorStop(1, 'rgba(3, 15, 8, .48)');
    ctx.fillStyle = gradient;
    ctx.fillRect(0, 0, width, height);
  }

  // Giữ cả bốn góc trong khung khi xoay chữ hoặc logo.
  function place(ctx, id, layer, w, h) {
    const box = bounds(w, h, layer.angle);
    const scale = Math.min(1, (width - 16) / box.w, (height - 16) / box.h);
    const mx = 8 + box.w * scale / 2, my = 8 + box.h * scale / 2;
    const x = clamp(layer.x, mx, width - mx);
    const y = clamp(layer.y, my, height - my);
    ctx.translate(x, y);
    ctx.rotate(radians(layer.angle));
    ctx.scale(scale, scale);
    return { id, x, y, w: w * scale, h: h * scale, angle: layer.angle };
  }

  function wrap(ctx, value, maxWidth) {
    const lines = [];
    for (const paragraph of value.split('\n')) {
      let line = '';
      for (const word of paragraph.trim().split(/\s+/)) {
        const next = line ? line + ' ' + word : word;
        if (ctx.measureText(next).width <= maxWidth) {
          line = next;
          continue;
        }
        if (line) lines.push(line);
        line = word;
        if (ctx.measureText(word).width <= maxWidth) continue;
        // Mã dài liền nhau vẫn phải đọc được, giữ dấu và chữ cái cùng dòng.
        line = '';
        for (const { segment } of graphemes.segment(word)) {
          if (line && ctx.measureText(line + segment).width > maxWidth) {
            lines.push(line);
            line = '';
          }
          line += segment;
        }
      }
      lines.push(line);
    }
    return lines;
  }

  function measure(ctx, id, value, layer) {
    const maxWidth = width - 112;
    const maxHeight = id === 'name' ? 244 : id === 'custom' ? height - 112 : 158;
    const family = layer.font === 'Spectral' ? 'Spectral, Georgia, serif' : layer.font + ', sans-serif';
    // Chỉ co khi cần. Dùng chiều cao thực của dấu tiếng Việt thay vì ước lượng theo cỡ chữ.
    let size = layer.size;
    while (true) {
      ctx.font = (layer.bold ? '700 ' : '500 ') + size + 'px ' + family;
      const lines = id === 'price' || id === 'code' ? [value] : wrap(ctx, value, maxWidth);
      const metrics = lines.map(line => ctx.measureText(line));
      const ascent = Math.max(...metrics.map(m => m.actualBoundingBoxAscent));
      const descent = Math.max(...metrics.map(m => m.actualBoundingBoxDescent));
      const lineHeight = Math.max(1.22 * size, ascent + descent + 2);
      const w = Math.max(...metrics.map(m => m.width));
      const h = ascent + descent + lineHeight * (lines.length - 1);
      if ((w <= maxWidth && h <= maxHeight) || size <= 4) {
        return { lines, w, h, size, ascent, lineHeight };
      }
      size = Math.max(4, Math.floor(size * Math.max(.8, Math.min(maxWidth / w, maxHeight / h))));
    }
  }

  function contrast(color) {
    const rgb = parseInt(color.slice(1), 16);
    const luminance = .299 * (rgb >> 16) + .587 * ((rgb >> 8) & 255) + .114 * (rgb & 255);
    return luminance > 150 ? 'rgba(5, 18, 11, .86)' : 'rgba(255, 248, 230, .94)';
  }

  function drawText(ctx, id, value, layer) {
    ctx.save();
    const layout = measure(ctx, id, value, layer);
    const pad = Math.max(9, layout.size * (layer.background ? .24 : .11));
    const textWidth = layer.align === 'center' ? layout.w : clamp(layout.w + 144, width * .6, width - 112);
    const w = textWidth + pad * 2, h = layout.h + pad * 2;
    const box = place(ctx, id, layer, w, h);
    const backing = contrast(layer.color);
    if (layer.background) {
      ctx.beginPath();
      ctx.roundRect(-w / 2, -h / 2, w, h, layout.size * .22);
      ctx.fillStyle = backing;
      ctx.fill();
    }
    ctx.textAlign = layer.align;
    ctx.fillStyle = layer.color;
    ctx.strokeStyle = backing;
    ctx.lineJoin = 'round';
    ctx.lineWidth = layout.size * .085;
    const x = { left: -textWidth / 2, center: 0, right: textWidth / 2 }[layer.align];
    let y = layout.ascent - layout.h / 2;
    for (const line of layout.lines) {
      if (layer.outline) ctx.strokeText(line, x, y);
      ctx.fillText(line, x, y);
      y += layout.lineHeight;
    }
    ctx.restore();
    return box;
  }

  function drawLogo(ctx, layer, logo) {
    if (!logo?.naturalWidth) throw new Error('Chưa tải được logo LC Cues');
    const w = layer.size, h = w * logo.naturalHeight / logo.naturalWidth;
    const stamp = document.createElement('canvas');
    stamp.width = Math.ceil(w);
    stamp.height = Math.ceil(h);
    const tint = stamp.getContext('2d');
    tint.drawImage(logo, 0, 0, w, h);
    tint.globalCompositeOperation = 'source-in';
    tint.fillStyle = layer.color;
    tint.fillRect(0, 0, stamp.width, stamp.height);
    ctx.save();
    const box = place(ctx, 'logo', layer, w, h);
    ctx.drawImage(stamp, -w / 2, -h / 2, w, h);
    ctx.restore();
    return box;
  }

  function draw(canvas, doc, product, images, logo) {
    if (canvas.width !== width) canvas.width = width;
    if (canvas.height !== height) canvas.height = height;
    const ctx = canvas.getContext('2d');
    ctx.imageSmoothingQuality = 'high';
    ctx.fillStyle = doc.background;
    ctx.fillRect(0, 0, width, height);
    const cells = doc.layout === 'collage' ? collage : single;
    const boxes = cells.map((cell, index) => drawPhoto(ctx, doc, images, cell, index));
    if (doc.layout === 'price') shade(ctx);
    for (const id of ['name', 'price', 'code', 'custom']) {
      const value = textValue(doc, product, id).trim();
      if (doc[id].visible && value) boxes.push(drawText(ctx, id, value, doc[id]));
    }
    if (doc.logo.visible) boxes.push(drawLogo(ctx, doc.logo, logo));
    return boxes;
  }

  return { draw, textValue };
})();
