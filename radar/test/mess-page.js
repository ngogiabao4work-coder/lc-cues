'use strict';
/* Trang Messenger giả, dựng theo cấu trúc của danh sách chat thật (lưới, dòng, link /t/, khối dir=auto). Mọi tên là giả. */
const esc=s=>String(s).replace(/&/g,'&amp;').replace(/</g,'&lt;');
const row=r=>`<div role="row"><div role="gridcell"><a role="link" tabindex="0" href="${r.href||(r.cho?'/messages/requests/t/':'/messages/t/')+r.id+'/'}">
  <img alt="" src="data:,"><div><span dir="auto"><span>${esc(r.name)}</span></span>
  <div><span dir="auto" style="font-weight:${r.unread?600:400}"><span dir="auto">${r.unread?'<div style="position:absolute;clip:rect(0,0,0,0)">Tin nhắn chưa đọc:</div>':''}${r.who?`<span>${esc(r.who)}: </span>`:''}<span>${esc(r.text)}</span>${r.emoji?`<img alt="${r.emoji}" height="16" src="data:,">`:''}</span></span>
  <span aria-hidden="true"> · </span><span><abbr aria-label="${esc(r.time||'5 phút')} trước"><span>${esc(r.time||'5 phút')}</span></abbr></span></div></div></a></div>
  <div role="gridcell"><div role="button" aria-label="Lựa chọn khác"></div></div></div>`;
module.exports=(rows,{cho=false}={})=>`<!doctype html><html lang="vi"><meta charset="utf-8"><title>Messenger</title>
<div role="navigation"><a role="link" tabindex="0" aria-label="Đoạn chat · 2 tin chưa đọc" href="/messages/t/900000000000001/"><svg></svg></a>
<h1>${cho?'Tin nhắn đang chờ':'Đoạn chat'}</h1><div role="grid">${rows.map(r=>row({...r,cho})).join('')}</div></div><main role="main"></main></html>`;
