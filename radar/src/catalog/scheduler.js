'use strict';
// Giữ điểm vào cho bản tích hợp cũ, không tạo timer, không đọc hoặc ghi Catalog Notion.
class CatalogScheduler {
  start() {}
  stop() {}
  poke() {}
  configure() {}
  status() { return {enabled:false, running:false, nextAt:0, retired:true}; }
  async run() { return this.status(); }
}
module.exports = { CatalogScheduler };
