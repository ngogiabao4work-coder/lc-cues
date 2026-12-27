'use strict';

(function (root) {
  const MONEY_LIMIT = 1e9;
  function priceVnd(value) {
    const text = String(value ?? '').trim().toLowerCase();
    const millions = text.match(/^(\d+)(?:m|tr)(\d{0,6})$/);
    const thousands = text.match(/^(\d+)k$/);
    let amount;
    if (millions) amount = Number(millions[1]) * 1e6 + Number(millions[2].padEnd(6, '0'));
    else if (thousands) amount = Number(thousands[1]) * 1e3;
    else if (/^\d+$/.test(text) || /^(?:\d{1,3}(?:\.\d{3})+|\d{1,3}(?:,\d{3})+)$/.test(text)) amount = Number(text.replace(/[.,]/g, ''));
    return Number.isSafeInteger(amount) && amount > 0 && amount <= MONEY_LIMIT ? amount : null;
  }

  function formatPrice(value) {
    if (typeof value !== 'number' && typeof value !== 'string') return '';
    const amount = Number(value);
    if (!Number.isSafeInteger(amount) || amount <= 0) return '';
    if (amount >= 1e6) {
      const fraction = String(amount % 1e6).padStart(6, '0').replace(/0+$/, '');
      return Math.floor(amount / 1e6) + 'm' + fraction;
    }
    if (amount >= 1e3) {
      return (amount / 1e3).toLocaleString('vi-VN', { useGrouping: false, maximumFractionDigits: 3 }) + 'k';
    }
    return amount + 'đ';
  }

  function facebookProfile(value) {
    let text = String(value ?? '').trim();
    if (/^\/?(?:profile\.php\?|messages\/t\/\d)/i.test(text)) text = 'facebook.com/' + text.replace(/^\//, '');
    if (!/^[a-z][a-z\d+.-]*:/i.test(text)) text = 'https://' + text;
    let link;
    try { link = new URL(text); } catch { return null; }
    const domain = /^(?:(?:www|m|web)\.)?facebook\.com$|^(?:www\.)?fb\.com$/;
    if (!['http:', 'https:'].includes(link.protocol) || !domain.test(link.hostname) || link.username || link.password || link.port) return null;
    const path = link.pathname.replace(/\/$/, '');
    const profile = path.toLowerCase() === '/profile.php' && link.searchParams.getAll('id').length === 1 ? link.searchParams.get('id') : '';
    const id = profile || path.match(/^\/messages\/(?:requests\/)?t\/([1-9]\d*)$/i)?.[1] || path.match(/^\/([1-9]\d*)$/)?.[1];
    if (id) return /^[1-9]\d*$/.test(id) ? { url: 'https://www.facebook.com/profile.php?id=' + id, name: 'Khách FB ' + id } : null;
    const slug = path.match(/^\/([a-z\d][a-z\d._-]*)$/i)?.[1];
    if (!slug || /(?:\.php|\.html)$/i.test(slug) || /^(?:groups|pages|people|events|marketplace|messages|watch|reel|reels|share|photo|photos|stories|story|video|videos|login|profile|help|settings|search|friends|notifications|home)$/i.test(slug)) return null;
    return { url: 'https://www.facebook.com/' + slug.toLowerCase(), name: slug };
  }

  function validSaleDate(value) {
    if (typeof value !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(value)) return false;
    const time = new Date(value + 'T00:00:00Z');
    return Number.isFinite(time.getTime()) && time.toISOString().startsWith(value);
  }

  function invoiceDiscount(value) {
    const text = String(value ?? '').trim();
    return text === '' || text === '0' ? 0 : priceVnd(value);
  }

  const input = { priceVnd, formatPrice, facebookProfile, validSaleDate, invoiceDiscount };
  if (typeof module === 'object' && module.exports) module.exports = input;
  else root.saleInput = input;
})(globalThis);
