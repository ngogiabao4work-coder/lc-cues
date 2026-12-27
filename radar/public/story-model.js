// Hình học tính bằng px trên bản xuất 1080 × 1920. Mẫu chỉ giữ thứ tự ảnh và kiểu chữ.
const StoryModel = (() => {
  'use strict';

  function photo(index) {
    return {index, fit:'cover', zoom:1, angle:0, x:0, y:0};
  }

  function create(layout, count) {
    if (layout === 'collage' && count < 3) layout = 'clean';
    const collage = layout === 'collage';
    const color = collage ? '#142e21' : '#fff3db';
    const indices = collage ? (count >= 4 ? [1,2,3] : [1,0,2]) : [layout === 'price' && count > 1 ? 1 : 0];
    const text = (visible, y, size, font = 'Inter') => ({
      visible, x:540, y, angle:0, size, font, bold:false, align:'center', color, background:false, outline:false,
    });
    return {
      layout, background:collage ? '#fff3db' : '#142e21', blur:false,
      photos:indices.map(photo),
      name:text(layout !== 'clean', 216, 138, 'Spectral'),
      price:{...text(layout === 'price', collage ? 1480 : 402, 76), background:collage},
      code:text(collage, collage ? 409 : 1580, 72),
      custom:{...text(false, collage ? 1270 : 1400, 62), background:collage, text:''},
      logo:{visible:layout !== 'clean', x:collage ? 540 : 160, y:1750, size:162, angle:0, color},
    };
  }

  function template(doc) {
    const copy = structuredClone(doc);
    copy.custom.visible = false;
    copy.custom.text = '';
    return copy;
  }

  function apply(doc, count) {
    if (count < doc.photos.length) return create('clean', count);
    const copy = structuredClone(doc);
    const taken = new Set(copy.photos.filter(p => p.index < count).map(p => p.index));
    for (const p of copy.photos) {
      if (p.index < count) continue;
      p.index = 0;
      while (taken.has(p.index)) p.index++;
      taken.add(p.index);
    }
    return copy;
  }

  const between = (min, max) => n => Number.isFinite(n) && n >= min && n <= max;
  const color = v => typeof v === 'string' && /^#[0-9a-f]{6}$/i.test(v);
  const bool = v => typeof v === 'boolean';
  const check = (obj, rules) => !!obj && Object.keys(obj).length === Object.keys(rules).length &&
    Object.entries(rules).every(([key, accepts]) => Object.hasOwn(obj, key) && accepts(obj[key]));
  const layer = {visible:bool, x:between(0,1080), y:between(0,1920), angle:between(-180,180), color};
  const text = {
    ...layer, size:between(24,220), font:v => ['Inter','Spectral','Arial'].includes(v), bold:bool,
    align:v => ['left','center','right'].includes(v), background:bool, outline:bool,
  };
  const photoRules = {
    index:n => Number.isInteger(n) && between(0,3)(n), fit:v => ['cover','contain'].includes(v),
    zoom:between(.5,3), angle:layer.angle, x:between(-1080,1080), y:between(-1920,1920),
  };

  function validate(doc) {
    if (doc?.effects && typeof doc === 'object' && Object.hasOwn(doc,'effects')) {
      const { effects, ...base } = doc;
      const percent = between(0,200);
      return check(effects, { light:percent, contrast:percent, color:percent }) && validate(base);
    }
    return check(doc, {
      layout:v => ['clean','price','collage'].includes(v), background:color, blur:bool,
      photos:arr => Array.isArray(arr) && arr.length === (doc.layout === 'collage' ? 3 : 1) &&
        arr.every(p => check(p, photoRules)) && new Set(arr.map(p => p.index)).size === arr.length,
      name:v => check(v,text), price:v => check(v,text), code:v => check(v,text),
      custom:v => check(v,{...text, text:s => typeof s === 'string' && s.length <= 120}),
      logo:v => check(v,{...layer, size:between(64,440)}),
    });
  }

  return {create, photo, template, apply, validate};
})();
if (typeof module !== 'undefined') module.exports = StoryModel;
