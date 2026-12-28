'use strict';

// Nhật ký bình luận của em ở Kênh Facebook. Danh sách khách hỏi nằm ở tab Khách (inbox.js).
const poMy = (() => {
  let activityRequest = 0;

  function linkTo(link, commentId) {
    if (!/^https:\/\/(?:(?:www|web|m)\.)?facebook\.com\/groups\/[\w.-]+\/(?:posts|permalink)\/\d+\/?(?:[?#].*)?$/i.test(link || '')) return '';
    const url = new URL(link);
    if (/^\d+$/.test(commentId)) {
      url.search = '';
      url.hash = '';
      url.searchParams.set('comment_id', commentId);
    }
    return url.href;
  }

  async function activity() {
    const request = ++activityRequest, container = $('#po_my');
    const labels = {first:'Bình luận đầu', up:'Up bài', reply:'Trả lời'};
    try {
      const result = await api('/api/post/mycomments?days=7');
      if (request !== activityRequest) return;
      container.innerHTML = result.rows.map(c => {
        const link = linkTo(c.link, c.facebookCommentId);
        return `<div class="buyer-log">
          <small>${esc(hm(c.t))} · ${esc(labels[c.kind])}</small>
          <span>${link ? `<a href="${esc(link)}" target="_blank" rel="noopener noreferrer">${esc(c.text)}</a>` : esc(c.text)}
            <small>${esc(c.title || c.groupName || '')}</small></span>
          <small>${c.facebookCommentId ? 'Đã gửi' : 'Chưa xác nhận'}</small>
        </div>`;
      }).join('') || '<p class="mut">Chưa có bình luận trong 7 ngày qua.</p>';
    } catch (e) { if (request === activityRequest) container.textContent = e.message; }
  }

  return activity;
})();
