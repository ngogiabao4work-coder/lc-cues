'use strict';

// Mục lục cài đặt: tên, từ hay gõ (không dấu), đường dẫn, id của ô. Thêm hoặc đổi ô thì sửa ở đây, test kiểm từng dòng.
const settingIndex = (() => {
  const rows = [
    ['Thư mục ảnh gậy','anh drive duong dan kho','set','s_driveRoot'],
    ['Ẩn cửa sổ trình duyệt lúc quét','chrome an hien','set','s_hideWindow'],
    ['Tài khoản loại khỏi thống kê','acc cua minh ten','set','s_ownAuthors'],
    ['Thư mục sao lưu','backup drive ban sao','set','s_driveBackupDir'],
    ['Sao lưu hằng tuần','backup drive ban sao','set','s_driveBackupOn'],
    ['Bảng gọn','dong day nhieu dong','set','denseTable'],
    ['Khoá Notion','ket noi token key khoa kho','set','s_notionToken'],
    ['Database kho Notion','id link nguon','set','s_notionDb'],
    ['Tự tạo dòng ký gửi trong Kho','kg notion','set','s_kgNotion'],
    ['Trình duyệt để quét','chrome edge cua so','set','s_browserChannel'],
    ['Làm mới tab Facebook','ram nang trinh duyet','set','s_browserRefreshMinutes'],
    ['Dọn bài cũ và bài trùng','xoa kho ngay giu','set','s_cleanDays'],
    ['Gộp bài trùng','nguong giong','set','s_dupThreshold'],
    ['Khoá AI phân loại','key gemini groq openrouter','set','s_geminiKey'],
    ['Danh sách nhóm quét','them bat tat bo loai goi y facebook','grp','setGroups'],
    ['Cây sản phẩm','hang loai model mau them tu dien','set','setProducts'],
    ['Tài khoản quét','acc dang nhap facebook them bat tat','ctl','accBody'],
    ['Chế độ quét','san khach cham diem tuy chinh toc do','ctl','sp_box'],
    ['Hiệu quả tài khoản quét','acc cham diem','ctl','ctl_scores'],
    ['Drive → Notion, tự ghi bán','tu tao mon dong bo thu muc anh','warehouse/folders','stockImportBtn'],
    ['Nhật ký','log loi lich su','ctl','log'],
    ['Nhật ký bật/tắt Radar','log tat mo app','ctl','exitHistory'],
    ['Báo lag, chụp mẫu trang','cham do tre truc trac','ctl','lagCapture'],
    ['Mức đăng','nhanh cham an toan so bai','post/cfg','pl_levels'],
    ['Giờ đăng bài','khung gio tu may gio','post/cfg','pc_w0'],
    ['Số nhóm tối đa mỗi ngày','gioi han bai dang','post/cfg','pc_rm'],
    ['Nhịp đăng','nghi giua nhom phut','post/cfg','pb_pace'],
    ['Lướt như người thật','bao ve tai khoan','post/cfg','pb_pres'],
    ['Câu bình luận đầu','comment mau cau','post/cfg','pb_firstT'],
    ['Câu up bài','comment mau cau day bai gio','post/cfg','pc_upt'],
    ['Thông báo khi có khách hỏi','tin nhan bao','post/cfg','pc_notify'],
    ['Tự trả lời khách, mẫu trả lời','binh luan hoi mua','post/cfg','pc_reply'],
    ['Logo trên ảnh','dong dau watermark','post/cfg','po_logo'],
    ['Khoảng cách đăng lại','lap lai gio nhom tan suat','post/cfg','pc_r0'],
    ['Từ cấm trong bài','chu cam chan','post/cfg','pc_ban'],
    ['Cửa sổ Chrome lúc máy đăng','an hien thu nho trinh duyet','post/cfg','pb_win'],
    ['Tự tiếp tục sau sự cố','khoi phuc phien mat dien','post/cfg','rc_auto'],
    ['Nhóm để đăng bài','danh sach nhap them','post/lists','po_lists'],
    ['Tự xoá bài quá 1 tháng','het han cu facebook','post/rep','po_expire'],
    ['Luật Dealer','nguoi dang nhieu chan','who','w_dealerMin'],
    ['Từ khoá né','bo bai chan chu','tools','sk_kwin'],
    ['Bỏ bài theo ngân sách','gia thap','tools','sk_bud'],
    ['Ẩn dòng ít bài bán','thi truong loc','mkt','m_min'],
    ['Loại nhóm điểm thấp','nguong diem quet','grp','gs_min'],
    ['Giao diện web, hoá đơn, thư mục ảnh web','xuat ban seo trang chu website','web','web'],
  ].map(([name, words, path, id]) => ({ name, path, id, words:split(name + ' ' + words) }));
  for (const link of $$('#nav button[data-t]')) {
    const id = link.dataset.t, name = PAGES[id][0];
    rows.push({ name:'Mở ' + name, path:id, id, words:split(name) });
  }
  const FILLER = new Set('o dau cho nao mo doi chinh sua tim xem cai dat muon lam sao the de voi la gi a va cua khi co'.split(' '));
  function split(text) { return strip(text).split(/[^a-z0-9]+/).filter(Boolean); }

  // loose: câu hỏi dài thì chỉ cần khớp quá nửa số từ. Ô tìm thì phải khớp mọi từ đã gõ.
  function find(text, loose = false) {
    const all = split(text), want = all.filter(w => !FILLER.has(w));
    if (!want.length) return [];
    const need = loose ? Math.floor(want.length / 2) + 1 : want.length;
    return rows.map(row => ({ row, n:want.filter(w => row.words.some(x => x === w || !loose && x.startsWith(w))).length }))
      .filter(r => r.n >= need).sort((a, b) => b.n - a.n).slice(0, loose ? 4 : 8).map(r => r.row);
  }
  const buttons = list => list.map(r => `<button type="button" class="btn" data-setting="${rows.indexOf(r)}">${esc(r.name)}` +
    (r.id === r.path ? '' : ` <small class="mut">${esc(PAGES[r.path.split('/')[0]][0])}</small>`) + '</button>').join('');

  async function open(n) {
    const row = rows[n];
    show(...row.path.split('/'));
    if (row.id === row.path) return;
    const el = document.getElementById(row.id);
    for (let box = el; box; box = box.parentElement) if (box.matches('details')) box.open = true;
    // Vài khung chỉ hiện sau khi màn đọc xong dữ liệu.
    for (let i = 0; i < 40 && !el.getClientRects().length; i++) await new Promise(ok => setTimeout(ok, 75));
    el.scrollIntoView({ block:'center', behavior:'instant' });
    if (el.matches('input,select,textarea,button')) el.focus({ preventScroll:true });
    (el.closest('label,.pb-row') || el).animate([{ outline:'3px solid var(--acc)', outlineOffset:'4px' }, { outline:'3px solid transparent', outlineOffset:'4px' }], 2200);
  }
  document.addEventListener('click', e => {
    const button = e.target.closest('[data-setting]');
    if (!button) return;
    button.closest('dialog')?.close();
    open(Number(button.dataset.setting));
  });
  const field = $('#set_find'), found = $('#set_found');
  field.addEventListener('input', () => {
    const text = field.value.trim(), list = find(text);
    found.innerHTML = list.length ? buttons(list) : text ? '<span class="mut">Không thấy cài đặt nào khớp.</span>' : '';
  });
  field.addEventListener('keydown', e => { if (e.key === 'Enter') found.querySelector('button')?.click(); });
  return { rows, find, buttons, open };
})();
