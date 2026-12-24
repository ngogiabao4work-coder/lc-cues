'use strict';

// Chỉ bàn giao khi cập nhật có chủ đích. Không suy đoán lượt cần gửi từ pplan.done:
// danh sách thật có thể đã xáo, bỏ món hoặc đổi chỗ ký gửi.
function park(runner, snapshot) {
  if (!runner.eng.updating || runner.stopFlag) return;
  const phase = runner.phase;
  runner.phase = 'Đã tạm dừng để cập nhật';
  return new Promise(resolve => {
    runner.updatePoint = { snapshot, release() {
      runner.updatePoint = null;
      runner.phase = phase;
      resolve();
    } };
  });
}

function cancel(engine) {
  engine.updating = false;
  for (const r of Object.values(engine.runners)) {
    r.updatePoint?.release();
    if (!r.busy && r.queue?.length) r.pump?.();
  }
}

function ready(engine) {
  return Object.values(engine.runners).every(r =>
    (!(r.busy || r.work || r.cur) || !!r.updatePoint) &&
    (r.queue || []).every(q => valid(q)));
}

const idOK = id => Number.isSafeInteger(id) && id > 0;
function valid(q) {
  if (['maint','probe','expire'].includes(q.kind)) return q.id === 0;
  if (q.kind === 'reviewGroup') return typeof q.id === 'string' && q.id.length > 0;
  return ['run','plan','review'].includes(q.kind) && idOK(q.id);
}

// Chỉ chấp nhận con trỏ khớp bộ đếm đã lưu. Trong phiên tự xếp có thể
// có nhóm bị bỏ qua trước hoặc trong vòng lặp, không tăng pplan.done.
function validPoint(p, run, plan) {
  if (!run || p.runId !== run.id || (plan && plan.runId !== run.id)) return false;
  const counted = run.ok + run.pending + run.uncertain + run.fail;
  if (plan ? (plan.done !== counted || p.next < counted || p.next > counted + p.skipped)
           : p.next !== counted) return false;
  return Array.isArray(p.tasks) && p.tasks.length === run.total
    && Number.isInteger(p.next) && p.next >= 0 && p.next < run.total
    && Number.isSafeInteger(p.until) && p.until >= 0
    && p.tasks.every(t => idOK(t?.jobId) && (plan || t.jobId === run.jobId)
      && typeof t.gid === 'string' && t.gid);
}

function atomic(x, fn) {
  x.exec('BEGIN IMMEDIATE');
  try {
    const result = fn();
    x.exec('COMMIT');
    return result;
  } catch (e) { x.exec('ROLLBACK'); throw e; }
}

// Lưu tất cả tài khoản trong cùng một giao dịch trước khi đóng trình duyệt.
// Chỉ giữ mã và vị trí, không chép nội dung bài, cookie hay ảnh.
function save(engine) {
  const x = engine.store.x;
  return atomic(x, () => {
    const insert = x.prepare('INSERT INTO pupdate_work(acc,pos,kind,ref,runId,planId,payload) VALUES(?,?,?,?,?,?,?)');
    let count = 0;
    for (const r of Object.values(engine.runners)) {
      const work = [...(r.queue || [])];
      if (r.updatePoint) work.unshift({ ...r.work, resume: r.updatePoint.snapshot() });
      const seen = new Set();
      for (const q of work) {
        if (!valid(q)) throw Error('Mã việc không hợp lệ');
        const key = q.kind + '/' + q.id;
        if (seen.has(key)) continue;
        seen.add(key);
        const runId = q.kind === 'run' ? q.id : q.resume?.runId || null;
        const planId = q.kind === 'plan' ? q.id : null;
        if (q.resume) {
          const run = x.prepare('SELECT * FROM prun WHERE id=?').get(runId);
          const plan = planId && x.prepare('SELECT * FROM pplan WHERE id=?').get(planId);
          if ((planId && !plan) || !validPoint(q.resume,run,plan)) throw Error('Sai tiến độ phiên');
        }
        insert.run(r.acc.id, seen.size, q.kind, String(q.id), runId, planId,
          JSON.stringify({ dry: q.dry, firstOnly: q.firstOnly, resume: q.resume, recovered:q.recovered }));
        count++;
      }
    }
    return count;
  });
}

function restore(engine) {
  const st = engine.store, x = st.x;
  // Lấy đúng một lần, sau khi tiến trình mới đã chiếm cổng. Những phiên không
  // được bàn giao vẫn theo xử lý sự cố cũ. Không tự gửi lại lượt không rõ.
  let context;
  const work = atomic(x, () => {
    const now=Date.now();
    context=engine.recovery.prepare(now);
    const rows = x.prepare('SELECT * FROM pupdate_work ORDER BY acc,pos').all();
    const accounts = new Set(st.settings().accs.map(a => a.id));
    const result = [];
    for (const row of rows) {
      const { acc, kind, ref, runId, planId } = row;
      const run = runId && x.prepare('SELECT * FROM prun WHERE id=?').get(runId);
      const plan = planId && x.prepare('SELECT * FROM pplan WHERE id=?').get(planId);
      let q;
      try { q = { ...JSON.parse(row.payload), kind, id: kind === 'reviewGroup' ? ref : Number(ref) }; } catch { }
      const point = q?.resume, status = point ? 'dang' : 'cho';
      const usable = accounts.has(acc) && q && valid(q)
        && (kind !== 'run' || runId === q.id) && (kind !== 'plan' || planId === q.id)
        && (!runId || (run?.acc === acc && run.status === status && !run.hiddenAt))
        && (!planId || (plan?.acc === acc && plan.status === status && !plan.hiddenAt && !plan.userDel))
        && (!point || validPoint(point,run,plan));
      if (!usable) {
        x.prepare('DELETE FROM pupdate_work WHERE acc=? AND pos=?').run(acc, row.pos);
        engine.db.log('warn', 'Bỏ điểm tiếp tục không hợp lệ hoặc đã huỷ, kiểm tra lịch đăng #' + ref);
        continue;
      }
      result.push({acc, q});
    }
    x.prepare(`UPDATE prun SET status='dung', msg='App tắt giữa chừng', endedAt=?
      WHERE status IN ('dang','cho') AND NOT EXISTS(SELECT 1 FROM pupdate_work w WHERE w.runId=prun.id)`).run(Date.now());
    x.exec(`UPDATE pplan SET status='bo', msg='App tắt giữa chừng' WHERE status='dang'
      AND NOT EXISTS(SELECT 1 FROM pupdate_work w WHERE w.planId=pplan.id);
      UPDATE ppost SET status='khong_ro' WHERE status='gui' OR (status='ok' AND COALESCE(link,'')='');
      DELETE FROM pupdate_work;`);
    engine.recovery.accept(result,context,now);
    return result;
  });
  if (!work.length) return;
  for (const {acc, q} of work) engine.runner(acc).queue.push(q);
  if (context.update) engine.db.log('info', '[Vòng đời app] Đã khôi phục sau cập nhật · ' + work.length + ' việc');
  for (const r of Object.values(engine.runners)) if (r.queue.length) r.pump();
}

module.exports = { park, ready, save, restore, cancel, atomic, validPoint };
