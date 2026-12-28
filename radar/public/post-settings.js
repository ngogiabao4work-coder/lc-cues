'use strict';

// Kênh Facebook → Cài đặt đăng bài: ba mức chọn sẵn, các ô chỉnh riêng và thanh lưu.
let poCfgTouched = false, pbPace = 'vua', pbPres = 2, pbWin = 'an';
const PRES_TXT = ['Vào nhóm là đăng ngay, nhanh nhất nhưng kém tự nhiên nhất', 'Lướt nhóm vài giây trước khi đăng', 'Lướt nhóm 20–40 giây trước khi đăng, giữa hai nhóm lướt bảng tin một lúc', 'Lướt nhóm 40–75 giây, giữa hai nhóm lướt bảng tin lâu hơn, chậm hơn khoảng 30%'];

function postSettingsChanged(on = true) {
  poCfgTouched = on;
  $('#po_saveBar').hidden = !on;
  $('#pc_msg').textContent = on ? 'Chưa lưu' : '';
}
function postSettingsSummary() {
  $('#pc_summaryGroups').textContent = `Cùng món cùng nhóm sau ${$('#pc_r0').value || '…'}–${$('#pc_r1').value || '…'} giờ, mỗi nhóm ${$('#pc_gday').value || '…'} bài một ngày`;
  $('#pc_summaryReply').textContent = ($('#pc_notify').checked ? 'Bật' : 'Tắt') + ' thông báo, ' + ($('#pc_reply').checked ? 'tự trả lời' : 'trả lời thủ công');
}
function poLevels() {
  const badge = (l, i) => l.id === PO.level ? '<em>Đang dùng</em>' : l.risky ? '<em class="risky">Rủi ro cao</em>' : i === 0 ? '<em>Nên dùng</em>' : '';
  $('#pl_levels').innerHTML = PO.levels.map((l, i) => `<button type="button" data-level="${esc(l.id)}" aria-pressed="${l.id === PO.level}">
      <span><b>${esc(l.name)}</b>${badge(l, i)}</span><strong>${l.max} nhóm mỗi ngày</strong><small>${esc(l.note)}</small></button>`).join('');
  $('#pl_now').textContent = (PO.level ? '' : `Em đang chỉnh riêng, tối đa ${PO.settings.rampMax} nhóm mỗi ngày. `) +
    'Số nhóm tính cho từng tài khoản. Bấm một mức là áp dụng ngay, giờ hoạt động, câu mẫu và logo giữ nguyên.';
}

// Chữ cấm được so nguyên từ, giống lúc máy lọc câu.
const wordsOf = text => ' ' + text.toLowerCase().replace(/[^\p{L}\p{N}]+/gu, ' ').trim() + ' ';
const hasWord = (text, word) => wordsOf(text).includes(wordsOf(word));
function drawFirstCheck() {
  const texts = $('#pb_firstT').value.split(/\r?\n/).map(x => x.trim()).filter(Boolean), banned = PO?.settings.banned || [];
  const priced = texts.filter(x => /\{gi[aá]\}/i.test(x)).length, bad = texts.find(x => banned.some(w => hasWord(x, w)));
  $('#pb_firstChk').innerHTML = `${texts.length} câu, ${priced} câu có {giá}` +
    (bad ? `. <span class="down">Có chữ cấm: "${esc(bad)}". Câu này sẽ bị bỏ qua</span>` : '') +
    (texts.length && priced === texts.length ? '. <span class="down">Nên có ít nhất 1 câu không có {giá} cho món chưa nhập giá</span>' : '');
}
function pbDraw() {
  for (const [box, now] of [['#pb_pace', pbPace], ['#pb_pres', String(pbPres)], ['#pb_win', pbWin]]) {
    for (const b of $$(box + ' button')) {
      b.classList.toggle('on', b.dataset.v === now);
      b.setAttribute('aria-pressed', String(b.dataset.v === now));
    }
  }
  $('#pb_tuy').hidden = pbPace !== 'tuy';
  $('#pb_presTxt').textContent = PRES_TXT[pbPres] + '. Không bao giờ tự bấm thích hay bình luận bài người khác';
  const speed = pbPace === 'tuy' ? (+$('#pc_speed').value || 25) : { nhanh: 15, vua: 25, cham: 40 }[pbPace], n = 30;
  const rests = Math.floor((n - 1) / 9) * 17 * Math.min(1, speed / 25), browse = pbPres === 3 ? 1.3 : pbPres === 2 ? 1.12 : 1;
  const minutes = Math.round((n * speed / 5 + rests) * browse);
  $('#pb_est').textContent = `Thời gian trung bình giữa hai nhóm, luôn lệch ngẫu nhiên. ${n} nhóm mất khoảng ${Math.floor(minutes / 60)} giờ ${minutes % 60} phút` +
    ($('#pb_extra').checked ? ', càng về cuối ngày càng chậm' : '');
  drawFirstCheck();
}
function poCfgFill() {
  const s = PO.settings, clock = (value, fallback) => String(value || fallback).padStart(5, '0');
  const put = (values, key) => { for (const [id, value] of Object.entries(values)) $('#' + id)[key] = value; };
  const [min, max] = s.firstDelay || [15, 60];
  postLogo.fill(s.watermark);
  pbPace = s.pace || 'vua'; pbPres = s.presence ?? 2; pbWin = s.winMode || 'an';
  put({ pb_extra: s.extraSafe, pb_busy: s.busyOn, pb_ease: s.easeOn, pb_shuffle: s.shuffle, pb_peak: s.peakFocus !== false, pb_img: s.imgVary,
    pc_dead: s.skipDead, pc_notify: s.notify, pc_reply: s.replyOn }, 'checked');
  put({ pc_w0: clock(s.winTxt[0]), pc_w1: clock(s.winTxt[1]), pc_rm: s.rampMax, pc_rs: s.rampStart, pc_speed: s.speedTuy || s.speed, pb_busyN: s.busyN,
    pb_firstMin: min, pb_firstMax: max, pb_firstT: (s.firstTexts || []).join('\n'), pc_upt: s.upTexts.join('\n'), pc_upp: (s.upPriceTexts || []).join('\n'),
    pu_days: s.upDays || 3, pu_w0: clock(s.upWinTxt?.[0], '07:00'), pu_w1: clock(s.upWinTxt?.[1], '23:00'), pu_pct: s.upPricePct ?? 20, pc_rpt: s.replyTexts.join('\n'),
    pc_r0: s.repostMin, pc_r1: s.repostMax, pc_gap: s.gapHours, pc_gday: s.groupDayMax || 3, pc_ag: s.autoGroups, pc_rph: s.reviewPerHour || 6, pc_ban: s.banned.join(', ') }, 'value');
  pbDraw();
  postSettingsSummary();
}
// Mở mọi ngăn đang che ô cần sửa rồi đưa con trỏ tới đó.
function poCfgShow(field) {
  for (let fold = field.closest('details'); fold; fold = fold.parentElement.closest('details')) fold.open = true;
  field.focus();
}
async function poCfgSave() {
  for (const field of $$('.po-settings :is(#po_cfg,#po_groups,#po_first,#po_safe) input')) {
    if (field.disabled || field.validity.valid) continue;
    poCfgShow(field);
    field.reportValidity();
    return;
  }
  const num = id => Number($('#' + id).value), on = id => $('#' + id).checked, text = id => $('#' + id).value;
  const firstDelay = [num('pb_firstMin'), num('pb_firstMax')];
  const badDelay = firstDelay.some(n => !Number.isInteger(n) || n < 5 || n > 120) || firstDelay[0] >= firstDelay[1];
  for (const [wrong, fix, message] of [
    [num('pc_rs') > num('pc_rm'), 'pc_rs', `Mức bắt đầu của tài khoản mới đang là ${num('pc_rs')}, cao hơn mức tối đa ${num('pc_rm')}. Hạ xuống rồi lưu lại.`],
    [num('pc_r0') > num('pc_r1'), 'pc_r1', 'Thời gian chờ tối đa cần bằng hoặc dài hơn thời gian chờ tối thiểu.'],
    [badDelay, 'pb_firstMin', 'Chọn khoảng chờ từ 5 đến 120 phút. Mốc đầu phải nhỏ hơn mốc cuối.']
  ]) {
    if (!wrong) continue;
    poCfgShow($('#' + fix));
    flash(message);
    return;
  }
  try {
    await api('/api/post/settings', 'POST', { ...postLogo.payload(),
      postWindow: [text('pc_w0'), text('pc_w1')], postRampMax: num('pc_rm'), postRampStart: num('pc_rs'), postPace: pbPace, postSpeed: num('pc_speed'),
      postExtraSafe: on('pb_extra'), postBusyOn: on('pb_busy'), postBusyN: num('pb_busyN'), postEase: on('pb_ease'), postPresence: pbPres, postShuffle: on('pb_shuffle'), postPeakFocus: on('pb_peak'),
      postFirstTexts: text('pb_firstT'), postFirstDelay: firstDelay, postUpTexts: text('pc_upt'), postUpPriceTexts: text('pc_upp'), postUpDays: num('pu_days') || 3,
      postUpWindow: [text('pu_w0') || '07:00', text('pu_w1') || '23:00'], postUpPricePct: num('pu_pct'),
      postNotify: on('pc_notify'), postReplyOn: on('pc_reply'), postReplyTexts: text('pc_rpt'), postImgVary: on('pb_img'),
      postRepostMin: num('pc_r0'), postRepostMax: num('pc_r1'), postGroupGapHours: num('pc_gap'), postGroupDayMax: num('pc_gday'), postAutoGroupsMax: num('pc_ag'),
      postReviewPerHour: num('pc_rph'), postSkipDead: on('pc_dead'), postBanned: text('pc_ban'), postWinMode: pbWin });
  } catch (e) { flash(e.message); return; }
  if (on('pc_notify') && window.Notification && Notification.permission === 'default') Notification.requestPermission();
  postSettingsChanged(false);
  $('#pc_msg').innerHTML = '<span class="up">Đã lưu ✓</span>';
  flash('Đã lưu cài đặt đăng bài');
  loadPost();
  if (window.pcLoad) pcLoad();
}

$('#post .popane[data-p="cfg"]').addEventListener('input', event => {
  if (event.target.closest('.rc-row')) return;   // ba ô khôi phục tự lưu riêng
  postSettingsChanged();
  postSettingsSummary();
  pbDraw();
});
const pickers = { pb_pace: v => { pbPace = v; }, pb_pres: v => { pbPres = Number(v); }, pb_win: v => { pbWin = v; } };
for (const [id, pick] of Object.entries(pickers)) $('#' + id).addEventListener('click', e => {
  const button = e.target.closest('button');
  if (!button) return;
  pick(button.dataset.v);
  postSettingsChanged();
  pbDraw();
});
$('#po_saveSettings').addEventListener('click', e => ButtonUI.run(e.currentTarget, poCfgSave));
$('#po_undoSettings').addEventListener('click', () => {
  postSettingsChanged(false);
  poCfgFill();
  $('#pl_levels button')?.focus({ preventScroll: true });
});
$('#pl_levels').addEventListener('click', async e => {
  const button = e.target.closest('[data-level]'), level = button && PO.levels.find(l => l.id === button.dataset.level);
  if (!level || (level.id === PO.level && !poCfgTouched)) return;
  if (level.risky && !confirm(`Mức ${level.name} đăng tới ${level.max} nhóm mỗi ngày trên từng tài khoản, dễ bị Facebook giới hạn. Vẫn chọn?`)) return;
  if (poCfgTouched && !confirm('Em còn thay đổi chưa lưu. Chọn mức này thì bỏ các thay đổi đó?')) return;
  await ButtonUI.run(button, async () => {
    try { await api('/api/post/level', 'POST', { level: level.id }, true); }
    catch (err) { return flash('Chưa đổi được mức: ' + err.message, 6000, true); }
    postSettingsChanged(false);
    await loadPost();
    window.pcLoad?.();
    flash(`Đã chuyển sang mức ${level.name} và xếp lại lịch`);
  });
  $('#pl_levels').querySelector('[aria-pressed="true"]')?.focus({ preventScroll: true });
});
