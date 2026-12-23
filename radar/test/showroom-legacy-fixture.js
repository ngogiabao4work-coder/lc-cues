'use strict';
const {RequestStore} = require('../src/showroom/store');
const {catalogReader} = require('../src/showroom/public');
const {requestFields} = require('../src/showroom/validation');

// Dựng dữ liệu đã có trước khi web ngừng nhận lịch hẹn và giữ cây.
module.exports = function legacyRequest(dataDir, publicDir, now, body) {
  const store = new RequestStore(dataDir, catalogReader(publicDir), now);
  try {
    return store.create(body.requestId, requestFields(body), [], []).body;
  } finally {
    store.close();
  }
};
