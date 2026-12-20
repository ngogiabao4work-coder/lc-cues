'use strict';

const path = require('node:path');
const sharp = require('sharp');

const width = 1200, height = 630;
const brand = path.join(__dirname,'template/assets/img/logo-41-dark.png');

const {priceLabel} = require('./template/assets/catalog-tools');

// Sharp dùng Pango để ngắt dòng, ghép dấu tiếng Việt và đo chữ theo phông thực trên máy.
function textLayer(value, maxWidth, size, color, bold = false) {
  const literal = value.replaceAll('&','&amp;').replaceAll('<','&lt;').replaceAll('>','&gt;');
  return sharp({text:{
    text:`<span foreground="${color}">${literal}</span>`,
    font:`Arial ${bold ? 'Bold ' : ''}${size}`, rgba:true, width:maxWidth, wrap:'word-char'
  }}).png().toBuffer({resolveWithObject:true});
}

async function nameLayer(name, space) {
  const title = Array.from(String(name || '').normalize('NFC')
    .replace(/[\p{Cc}\p{Cs}\uFFFE\uFFFF]/gu,' ').replace(/\s+/gu,' ').trim() || 'LC Cues');
  let length = Math.min(80,title.length);
  let size = 62;
  for (;;) {
    const value = title.slice(0,length).join('').trimEnd() + (length < title.length ? '…' : '');
    const result = await textLayer(value,space,size,'#141714',true);
    if (result.info.height <= 204 && result.info.width <= space) return result;
    if (size > 42) size -= 10;
    else if (length > 8) length = Math.floor(length * .8);
    else return textLayer('LC Cues',space,42,'#141714',true);
  }
}

async function shareCard(product, source) {
  const input = sharp(source);
  const {width:w, height:h} = await input.metadata();
  const area = Math.max(435, Math.min(708,Math.round(height * w / h)));
  const left = width-area;
  const space = left-96;
  const [photo, logo, code, title, price, domain] = await Promise.all([
    input.resize(area,height,{fit:'inside'}).png().toBuffer({resolveWithObject:true}),
    sharp(brand).resize(125).png().toBuffer(),
    textLayer('#'+product.code,space,32,'#565e53'),
    nameLayer(product.name,space),
    textLayer(priceLabel(product),space,40,'#304e3f',true),
    textLayer('lccues.com',space,27,'#565e53')
  ]);
  const layers = [];
  if (photo.info.height < height || photo.info.width < area) {
    // Nền mờ lấp khoảng trống. Ảnh ở giữa luôn nguyên khung và đúng tỷ lệ.
    const background = await sharp(source).resize(area,height).blur(28).modulate({brightness:.46}).png().toBuffer();
    layers.push({input:background,top:0,left});
  }
  const titleTop = Math.round(327 - (title.info.height + 30 + price.info.height)/2);
  layers.push(
    {input:photo.data, left:left+Math.floor((area-photo.info.width)/2),top:Math.floor((height-photo.info.height)/2)},
    {input:logo,left:48,top:43},
    {input:code.data,left:left-48-code.info.width,top:72},
    {input:title.data,left:48,top:titleTop},
    {input:price.data,left:48,top:titleTop + title.info.height + 30},
    {input:domain.data,left:48,top:544}
  );
  return sharp({create:{width,height,channels:3,background:'#f8f3e8'}})
    .composite(layers).jpeg({quality:88, chromaSubsampling:'4:4:4'}).toBuffer();
}

module.exports = {shareCard, priceLabel};
