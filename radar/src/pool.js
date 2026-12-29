'use strict';
const { timedJob } = require('./perf');
/* v1.7 – Nhiều tài khoản quét cùng lúc.
   Mỗi tài khoản Facebook = 1 Scanner riêng (1 cửa sổ Chrome, 1 thư mục đăng nhập, chế độ / tốc độ riêng).
   Tất cả ghi chung vào 1 kho SQLite → luật phân loại, gộp trùng, Dealer, AI dùng chung như cũ. */
const { Scanner } = require('./scanner');
const DEFAULT_ACCOUNTS = [
  { id: 'a1', name: 'Acc 1', enabled: true, profile: 'profile', mode: '', speed: '' },        // giữ thư mục đăng nhập cũ
  { id: 'a2', name: 'Acc 2', enabled: false, profile: 'profile-a2', mode: '', speed: '' },
  { id: 'a3', name: 'Acc 3', enabled: false, profile: 'profile-a3', mode: '', speed: '' },
  { id: 'a4', name: 'Acc 4', enabled: false, profile: 'profile-a4', mode: '', speed: '' }   // v4.0: khe acc thứ 4 – mặc định TẮT, đăng nhập xong mới bật
];
const MODES = ['', 'feed', 'groups', 'home'];
const rnd = (a, b) => a + Math.random() * (b - a);

function cleanAccounts(list) {
  const out = [];
  for (const d of DEFAULT_ACCOUNTS) {
    const x = (Array.isArray(list) ? list : []).find(a => a && a.id === d.id) || {};
    const sp = x.speed === '' || x.speed == null ? '' : Math.min(5, Math.max(1, Math.round(Number(x.speed) || 2)));
    const num = k => (x[k] === '' || x[k] == null || !(Number(x[k]) >= 0)) ? '' : Number(x[k]);
    out.push({
      id: d.id, profile: d.profile, name: String(x.name || d.name).slice(0, 30),
      enabled: x.enabled === undefined ? d.enabled : !!x.enabled,
      mode: MODES.includes(x.mode) ? x.mode : '', speed: sp,
      groupsPerRound: num('groupsPerRound'), maxPostsPerSource: num('maxPostsPerSource'), maxMinutesPerSource: num('maxMinutesPerSource'),
      repeatEveryMinutes: num('repeatEveryMinutes'), homeMinutes: num('homeMinutes')
    });
  }
  return out;
}

class ScannerPool {
  constructor(db) {
    this.db = db; this.map = new Map(); this.sync();
    // v1.8: mỗi phút cộng 1 phút chạy cho acc đang quét (để tính bài / giờ và chấm điểm)
    this.timer = setInterval(() => timedJob(db, 'pool.minute', () => {
      let any = false;
      for (const sc of this.map.values()) if (sc.status.running) { any = true; try { this.db.accStat(sc.acc.id, 'min'); } catch { } }
      // v2.0: vòng chấm điểm nhóm – app quét đủ 6 tiếng (tính theo đồng hồ, lúc có ít nhất 1 acc đang quét) thì tự chấm lại
      if (any) try {
        const st = this.db.getSettings(), m = (Number(st.scoreScanMin) || 0) + 1;
        if (m >= (Number(st.scoreEveryMinutes) || 360)) this.db.scoreSnapshot('vòng ' + ((st.scoreRounds || 0) + 1) + ', sau ' + Math.round(m / 60) + ' giờ quét');
        else this.db.saveSettings({ scoreScanMin: m });
      } catch { }
    }), 60e3);
    if (this.timer.unref) this.timer.unref();
  }
  accounts() { return cleanAccounts(this.db.getSettings().accounts); }
  saveAccount({ id, key, value }) {
    const accounts = this.accounts();
    const account = accounts.find(a => a.id === id);
    if (!account) throw Object.assign(Error('Không tìm thấy tài khoản quét'), {http:400});
    const valid = {
      name: typeof value === 'string' && value.trim().length > 0 && value.length <= 30,
      mode: MODES.includes(value),
      speed: ['',1,2,3,4,5,'1','2','3','4','5'].includes(value),
      enabled: typeof value === 'boolean'
    };
    if (valid[key] !== true) throw Object.assign(Error('Kiểm tra lại cài đặt tài khoản quét.'), {http:400});
    account[key] = value;
    this.db.saveSettings({ accounts:cleanAccounts(accounts) });
    return this.sync();
  }
  /* đồng bộ danh sách Scanner với cài đặt (em đổi tên / chế độ là có hiệu lực ở vòng sau) */
  sync() {
    const accs = this.accounts();
    const on = accs.filter(a => a.enabled).length || 1;
    // v5.37.0: acc Trang cá nhân không quét nhóm → không nhận phần nhóm ở chế độ Chấm điểm
    const onIds = accs.filter(a => a.enabled && a.mode !== 'home').map(a => a.id);
    accs.forEach((a, i) => {
      let sc = this.map.get(a.id);
      if (!sc) { sc = new Scanner(this.db, a); this.map.set(a.id, sc); }
      sc.acc = a; sc.accIdx = i; sc.accTotal = onIds.length || 1; sc.onIdx = Math.max(0, onIds.indexOf(a.id)); sc.tag = on > 1 || accs.length > 1 ? `[${a.name}] ` : '';
    });
    return accs;
  }
  get(id) {
    this.sync();
    const sc = this.map.get(id || 'a1');
    if (!sc) throw Object.assign(Error('Không tìm thấy tài khoản quét'), {http:400});
    return sc;
  }
  all() { this.sync(); return [...this.map.values()]; }

  /* Bắt đầu: không chỉ định → mọi tài khoản đang bật; so le vài giây để 3 cửa sổ không mở cùng một lúc */
  start(id) {
    const accs = this.sync();
    const list = id ? accs.filter(a => a.id === id) : accs.filter(a => a.enabled);
    if (!list.length) throw new Error('Chưa bật tài khoản nào – tích "Bật khi quét chung" ở ít nhất 1 tài khoản');
    if (list.some(a => this.map.get(a.id).browserBusy)) {
      throw Object.assign(Error('Đang mở hoặc đóng trình duyệt. Chờ xong rồi bấm Quét.'), {http:409});
    }
    list.forEach((a, i) => {
      const sc = this.map.get(a.id);
      if (sc.status.running) return;
      sc.stopFlag = false;
      sc.status.running = true;
      sc.status.phase = 'Đang chờ quét';
      sc.startTimer = setTimeout(() => {
        sc.startTimer = null;
        sc.status.running = false;
        if (!sc.stopFlag) sc.start();
      }, i === 0 ? 0 : Math.round(rnd(8, 25) * 1000) * i);
    });
  }
  scores(days = 3) { return this.db.accScores(days, this.accounts()); }
  stop(id) {
    const list = id ? [this.get(id)] : this.all();
    for (const sc of list) {
      sc.stopFlag = true;
      if (sc.startTimer) {
        clearTimeout(sc.startTimer);
        sc.startTimer = null;
        sc.status.running = false;
        sc.status.phase = sc.status.alert ? 'Đã dừng vì cảnh báo' : 'Đang nghỉ';
        sc.status.nextRoundAt = null;
      } else if (sc.status.running) sc.stop();
    }
  }
  clearAlert(id) { for (const sc of this.all()) if (!id || sc.acc.id === id) sc.status.alert = ''; }
  async browserAction(id, action) {
    const sc = this.get(id);
    if (sc.status.running) throw Object.assign(Error('Tài khoản này đang quét, bấm Dừng trước'), {http:409});
    if (sc.browserBusy) throw Object.assign(Error('Đang mở hoặc đóng trình duyệt'), {http:409});
    sc.browserBusy = true;
    try { return await action(sc); }
    finally { sc.browserBusy = false; }
  }
  openLogin(id) { return this.browserAction(id, sc => sc.openForLogin()); }
  closeBrowser(id) { return this.browserAction(id, sc => sc.closeBrowser()); }
  snapshot(id) {
    const sc = id ? this.get(id) : (this.all().find(s => s.page) || this.get('a1'));
    return sc.snapshot();
  }

  /* Trạng thái gộp (giao diện cũ vẫn đọc được) + danh sách từng tài khoản */
  get status() {
    const scs = this.all(), run = scs.filter(s => s.status.running);
    const first = run[0] || scs.find(s => s.status.browserOpen) || scs[0];
    const session = {};
    for (const s of scs) for (const [k, v] of Object.entries(s.status.session)) if (typeof v === 'number') session[k] = (session[k] || 0) + v;
    const alerts = scs.filter(s => s.status.alert).map(s => (scs.length > 1 ? s.acc.name + ': ' : '') + s.status.alert);
    const next = scs.map(s => s.status.nextRoundAt).filter(Boolean);
    return {
      running: run.length > 0, browserOpen: scs.some(s => s.status.browserOpen),
      phase: run.length > 1 ? `${run.length} tài khoản đang quét` : first.status.phase,
      source: first.status.source, sourceIdx: first.status.sourceIdx, sourcesTotal: run.length > 1 ? 0 : first.status.sourcesTotal,
      session, startedAt: (() => { const t = scs.map(s => s.status.startedAt).filter(Boolean); return t.length ? Math.min(...t) : null; })(),
      alert: alerts.join(' | '), alertChrome: scs.every(s => !s.status.alert || s.status.alertChrome), nextRoundAt: next.length ? Math.min(...next) : null, multi: run.length > 1,
      accounts: scs.map(s => ({ id: s.acc.id, name: s.acc.name, enabled: s.acc.enabled, mode: s.cfg().mode, speed: s.cfg().speed,
        running: s.status.running, stopping: s.status.running && s.stopFlag, waiting: !!s.startTimer, browserOpen: s.status.browserOpen, phase: s.status.phase, source: s.status.source, nextRoundAt: s.status.nextRoundAt,
        sourceIdx: s.status.sourceIdx, sourcesTotal: s.status.sourcesTotal, alert: s.status.alert, blind: s.status.blind || '', session: s.status.session }))
    };
  }
}
module.exports = { ScannerPool, DEFAULT_ACCOUNTS, cleanAccounts };
