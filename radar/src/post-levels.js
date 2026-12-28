'use strict';
/* BA MỨC ĐĂNG CHỌN SẴN: một lần bấm đặt hết các số liên quan tới khối lượng và nhịp đăng, khỏi chỉnh từng ô.
   Facebook không công bố giới hạn nên các mức này là ước lượng, càng thấp càng ít bị để ý. Câu mẫu, logo, giờ hoạt động giữ nguyên. */
const LEVELS = [
  { id: 'an-toan', name: 'An toàn', note: 'Mỗi nhóm nhiều nhất 1 bài một ngày, cùng món sau 3–4 ngày mới quay lại nhóm cũ, mỗi bài up 1 lần một ngày.',
    set: { postRampStart: 20, postRampMax: 30, postPace: 'cham', postExtraSafe: true, postBusyOn: true, postBusyN: 15,
      postRepostMin: 72, postRepostMax: 96, postGroupGapHours: 24, postGroupDayMax: 1 }, up: { postUpPerDay: 1, postUpShare: 0.3 } },
  { id: 'vua', name: 'Vừa', note: 'Mỗi nhóm nhiều nhất 2 bài một ngày, cùng món sau 2–3 ngày mới quay lại nhóm cũ, mỗi bài up 2 lần một ngày.',
    set: { postRampStart: 40, postRampMax: 60, postPace: 'vua', postExtraSafe: true, postBusyOn: true, postBusyN: 30,
      postRepostMin: 48, postRepostMax: 72, postGroupGapHours: 12, postGroupDayMax: 2 }, up: { postUpPerDay: 2, postUpShare: 0.5 } },
  { id: 'nhieu', name: 'Nhiều', risky: true, note: 'Mỗi nhóm nhiều nhất 3 bài một ngày, cùng món sau 1–1,5 ngày đã quay lại, mỗi bài up 5 lần một ngày. Dễ bị Facebook giới hạn.',
    set: { postRampStart: 60, postRampMax: 120, postPace: 'nhanh', postExtraSafe: false, postBusyOn: true, postBusyN: 50,
      postRepostMin: 24, postRepostMax: 36, postGroupGapHours: 6, postGroupDayMax: 3 }, up: { postUpPerDay: 5, postUpShare: 0.6 } }
];
const now = s => ({ postRampStart: s.rampStart, postRampMax: s.rampMax, postPace: s.pace, postExtraSafe: s.extraSafe, postBusyOn: s.busyOn, postBusyN: s.busyN,
  postRepostMin: s.repostMin, postRepostMax: s.repostMax, postGroupGapHours: s.gapHours, postGroupDayMax: s.groupDayMax });

/* Mức đang dùng, '' = em đã chỉnh riêng. Số lần up và tỷ lệ không tính, vì chỉnh ngay trên đầu trang. */
function current(s) {
  const have = now(s);
  return LEVELS.find(l => Object.entries(l.set).every(([k, v]) => have[k] === v))?.id || '';
}
const list = () => LEVELS.map(({ id, name, note, risky, set }) => ({ id, name, note, risky: !!risky, max: set.postRampMax }));
/* Mục tiêu riêng của từng acc cũng về đúng mức mới, kẻo lịch cứ báo thiếu bài. Acc chưa đặt mục tiêu thì để yên. */
function settingsFor(id, s) {
  const level = LEVELS.find(l => l.id === id);
  if (!level) throw Object.assign(new Error('Chọn một trong ba mức đăng.'), { http: 400 });
  const targets = Object.fromEntries(Object.entries(s.accTargets).map(([acc, n]) => [acc, n > 0 ? level.set.postRampMax : 0]));
  return { ...level.set, ...level.up, postAccTargets: targets };
}
module.exports = { LEVELS, current, list, settingsFor };
