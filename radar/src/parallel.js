'use strict';
// Chạy fn cho từng phần tử, tối đa limit việc cùng lúc, trả kết quả đúng thứ tự ban đầu.
// Có lỗi thì không nhận việc mới và báo lỗi của phần tử đứng trước nhất, như khi chạy lần lượt.
async function mapLimit(list, limit, fn) {
  const results = [], errors = [];
  let next = 0;
  async function worker() {
    while (next < list.length && !errors.length) {
      const i = next++;
      try { results[i] = await fn(list[i]); } catch (error) { errors.push({i,error}); }
    }
  }
  await Promise.all(Array.from({length:Math.min(limit,list.length)},worker));
  if (errors.length) throw errors.sort((a,b) => a.i-b.i)[0].error;
  return results;
}
module.exports = { mapLimit };
