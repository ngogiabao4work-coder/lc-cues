'use strict';
/* Một khách có thể được dán link theo nhiều kiểu: có dấu / cuối, m., thiếu www, chữ hoa, kèm mã theo dõi.
   Notion chỉ lọc theo chữ, nên hỏi các trang có chứa tên tài khoản rồi so lại theo đúng tài khoản. */
const { facebookProfile } = require('../public/sale-input');

const PAGES = 5;
const canonical = link => facebookProfile(link)?.url || '';
const samePerson = (a, b) => !!canonical(a) && canonical(a) === canonical(b);
// Mã số nằm cả trong profile.php?id= lẫn messages/t/. Tên tài khoản luôn đứng sau dấu /.
function clue(link) {
  const url = new URL(canonical(link));
  return url.searchParams.get('id') || url.pathname;
}

// query(body) gửi một lượt truy vấn CSKH. Trả các trang cùng tài khoản, tạo trước xếp trước.
async function findCustomers(query, link, column = 'Facebook') {
  const found = [], filter = { property:column, url:{ contains:clue(link) } };
  let cursor;
  for (let page = 0; page < PAGES; page++) {
    const result = await query({ filter, sorts:[{ timestamp:'created_time', direction:'ascending' }], page_size:100,
      ...(cursor && { start_cursor:cursor }) });
    if (!Array.isArray(result?.results)) throw new Error('CSKH chưa trả danh sách khách');
    found.push(...result.results.filter(row => samePerson(row.properties?.[column]?.url, link)));
    cursor = result.has_more && result.next_cursor;
    if (!cursor) break;
  }
  return found.sort((a, b) => (a.created_time || '9999').localeCompare(b.created_time || '9999'));
}

module.exports = { samePerson, findCustomers };
