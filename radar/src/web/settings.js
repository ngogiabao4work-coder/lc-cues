'use strict';
const path = require('node:path');
const fs = require('node:fs');
const defaults = require('./template/site.json');
const { videoId } = require('./validate');
const { inspectionProfile } = require('./inspection');
const fonts = ['archivo','be-vietnam-pro','barlow','montserrat','plus-jakarta-sans'];
const bounded = (n, min, max) => Number.isInteger(n) && n >= min && n <= max;
const text = (v, size) => typeof v === 'string' ? v.trim().slice(0, size) : '';
const list = v => [...new Set(Array.isArray(v) ? v.filter(x => typeof x === 'string') : [])];
function siteConfig(input = {}) {
  const site = structuredClone(defaults);
  if (input.font && !fonts.includes(input.font)) throw Error('Phông chữ không hợp lệ');
  if (input.font) site.font = input.font;
  for (const k of Object.keys(site.colors)) {
    const color = input.colors?.[k] ?? site.colors[k];
    if (!/^#[0-9A-Fa-f]{6}$/.test(color)) throw Error('Mã màu không hợp lệ');
    site.colors[k] = color;
  }
  if (input.logoSize != null) {
    if (!bounded(input.logoSize, 60, 600)) throw Error('Cỡ logo từ 60 đến 600 px');
    site.logoSize = input.logoSize;
  }
  for (const section of ['hero','buy','contact']) for (const key in site[section]) {
    if (input[section]?.[key] != null) site[section][key] = text(input[section][key], 500);
  }
  const { messenger, zalo } = site.contact;
  if (!/^https:\/\/(?:m\.me|www\.facebook\.com)\/[A-Za-z0-9_.-]+\/?$/.test(messenger) || !/^\d{9,11}$/.test(zalo)) throw Error('Kiểm tra link Messenger và số Zalo');
  site.sold.show = input.sold?.show !== false;
  if (bounded(input.sold?.max, 1, 100)) site.sold.max = input.sold.max;
  site.showcase.show = input.showcase?.show !== false;
  site.showcase.codes = list(input.showcase?.codes).filter(c => /^K?\d{1,9}$/.test(c)).slice(0, 3);
  site.layout.buy = input.layout?.buy !== false;
  site.layout.appearance = ['classic','olive'].includes(input.layout?.appearance) ? input.layout.appearance : 'modern';
  if (bounded(input.layout?.columns, 2, 4)) site.layout.columns = input.layout.columns;
  site.policy.title = text(input.policy?.title, 90) || site.policy.title;
  site.policy.text = text(input.policy?.text, 1500);
  site.policy.show = input.policy?.show === true && !!site.policy.text;
  site.seo.title = text(input.seo?.title, 80) || site.seo.title;
  site.seo.description = text(input.seo?.description, 200) || site.seo.description;
  site.backgrounds = require('./backgrounds').normalize(input.backgrounds);
  return site;
}
function preferences(p = {}) {
  const result = { hidden: p.hidden === true, order: list(p.order), excluded: list(p.excluded),
    videos: list(p.videos).map(videoId).slice(0, 12) };
  if (typeof p.gridCover === 'string' && p.gridCover && !result.excluded.includes(p.gridCover)) {
    result.gridCover = p.gridCover;
  }
  const profile = inspectionProfile(p.profile);
  if (profile) result.profile = profile;
  if (typeof p.profileRevision === 'string' && /^[a-f0-9-]{36}$/.test(p.profileRevision)) {
    result.profileRevision = p.profileRevision;
  }
  return result;
}
class Settings {
  constructor(db) {
    this.db = db;
    const sql = db.db;
    sql.exec('CREATE TABLE IF NOT EXISTS web_settings (k TEXT PRIMARY KEY, v TEXT NOT NULL)');
    this.read = sql.prepare('SELECT v FROM web_settings WHERE k=?');
    this.write = sql.prepare('INSERT INTO web_settings(k,v) VALUES(?,?) ON CONFLICT(k) DO UPDATE SET v=excluded.v');
  }
  get(key, fallback) {
    const row = this.read.get(key);
    return row ? JSON.parse(row.v) : fallback;
  }
  set(key, value) { this.write.run(key, JSON.stringify(value)); }
  config() {
    const root = 'G:\\My Drive\\03_Gay-co';
    const saved = this.get('config', {});
    const driveRoot = saved.driveRoot || (fs.existsSync(root) ? root : this.db.getSettings().driveRoot || root);
    return { driveRoot, auto: saved.auto === true, site: siteConfig(saved.site),
      analyticsId: saved.analyticsId || '', analyticsOn: saved.analyticsOn === true,
      returns: saved.returns || '', qr: saved.qr || '' };
  }
  save(patch) {
    const prev = this.config();
    const driveRoot = text(patch.driveRoot ?? prev.driveRoot, 500);
    if (!path.isAbsolute(driveRoot) || path.parse(driveRoot).root === driveRoot || /^[/\\]{2}/.test(driveRoot)) throw Error('Chọn đường dẫn tuyệt đối đến thư mục gậy trên máy');
    const qr = patch.qr ?? prev.qr;
    if (qr && (typeof qr !== 'string' || qr.length > 4e6 || !/^data:image\/(png|jpeg|webp);base64,[a-z0-9+/=]+$/i.test(qr))) throw Error('Dùng QR PNG, JPG hoặc WebP dưới 3 MB');
    const analyticsId = String(patch.analyticsId ?? prev.analyticsId).trim().toUpperCase();
    const analyticsOn = (patch.analyticsOn ?? prev.analyticsOn) === true;
    if ((analyticsId || analyticsOn) && !/^G-[A-Z0-9]{4,24}$/.test(analyticsId)) throw Error('Nhập mã đo lường GA4 dạng G-XXXXXXXXXX, không dán đoạn script');
    this.set('config', { driveRoot, analyticsId, analyticsOn, auto: (patch.auto ?? prev.auto) === true, site: siteConfig(patch.site ?? prev.site),
      returns: text(patch.returns ?? prev.returns, 380), qr });
    return this.config();
  }
}
module.exports = { Settings, siteConfig, preferences };
