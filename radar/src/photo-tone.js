'use strict';
/* Đưa nền tối của các ảnh trong khung về chung tông than. Chỉ bớt phần màu lệch đang có ở vùng tối, không thêm màu,
   không tách nền. Không cân trắng cả tấm vì gỗ sẽ ngả cam. */
const sharp = require('sharp');
const GOAL = 14.8;   // độ sáng nền chung, đo từ ảnh chụp thật
const clamp = (x, a, b) => Math.max(a, Math.min(b, x));
const light = (r, g, b) => .2126 * r + .7152 * g + .0722 * b;
const fade = t => { t = clamp(t, 0, 1); return 1 - t * t * (3 - 2 * t); };

/* Màu nền lấy ở phần tối của viền ảnh. Nền sáng, nền có màu rõ hoặc nền rối thì trả null, để nguyên ảnh. */
async function backdrop(file) {
  const {data, info:{width:w, height:h}} = await sharp(file, {limitInputPixels:64000000}).rotate().resize(240, 240, {fit:'inside'})
    .flatten({background:'#fff'}).toColourspace('srgb').raw().toBuffer({resolveWithObject:true});
  const rim = [];
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
    if (x > w * .14 && x < w * .86 && y > h * .14 && y < h * .86) continue;
    const i = (y * w + x) * 3;
    rim.push([data[i], data[i + 1], data[i + 2], light(data[i], data[i + 1], data[i + 2])]);
  }
  rim.sort((a, b) => a[3] - b[3]);
  const dark = rim.slice(0, Math.floor(rim.length * .6)), bg = [0, 1, 2].map(k => dark.map(p => p[k]).sort((a, b) => a - b)[dark.length >> 1]);
  return light(...bg) > 40 || Math.max(...bg) - Math.min(...bg) > 28 || dark.at(-1)[3] - dark[0][3] > 45 ? null : bg;
}

/* Sửa thẳng trên dữ liệu RGB. Điểm khác sắc với nền là màu của món nên được chừa ra. */
function settle(rgb, bg) {
  const base = light(...bg), cast = bg.map(v => v - base), size = Math.hypot(...cast), dir = cast.map(v => v / (size || 1));
  const lift = clamp((GOAL - base) * .6, -8, 6);
  for (let i = 0; i < rgb.length; i += 3) {
    const y = light(rgb[i], rgb[i + 1], rgb[i + 2]);
    if (y > base + 90) continue;
    const c = [rgb[i] - y, rgb[i + 1] - y, rgb[i + 2] - y], along = c[0] * dir[0] + c[1] * dir[1] + c[2] * dir[2];
    const aside = Math.sqrt(Math.max(0, c[0] ** 2 + c[1] ** 2 + c[2] ** 2 - along ** 2));
    const near = fade((aside - 5) / 14) * fade((along - size * 1.6 - 6) / 14);
    // Bớt tối đa đúng phần lệch của điểm đó, nên không bao giờ ngả sang màu ngược lại.
    const cut = size > 3 ? clamp(along, 0, size) * near * fade((y - base - 20) / 70) : 0;
    const up = along < -6 ? 0 : lift * near * fade((y - base - 4) / 36);
    for (let j = 0; j < 3; j++) rgb[i + j] = clamp(Math.round(rgb[i + j] - dir[j] * cut + up), 0, 255);
  }
}
module.exports = {backdrop, settle};
