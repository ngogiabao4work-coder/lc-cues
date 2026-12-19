'use strict';
const { monitorEventLoopDelay, createHistogram, performance } = require('node:perf_hooks');
const MINUTE = 60000;
const RANGE = 5 * MINUTE;
const pairs = new Map([
  ['/api/posts','postsVer'], ['/api/post/calendar','planVer'],
  ['/api/post/state','planVer'], ['/api/post/waiting','waitVer']
]);

class ViewRevisions {
  constructor(x) {
    this.seq = Date.now() * 1000;
    this.marketVer = this.scanVer = this.postsVer = this.planVer = this.waitVer = this.scoreVer = this.captionVer = this.skipVer = this.seq;
    this.views = new Map();
    this.stats = new Map();
    x.function('lcr_view_changed', { varargs: true }, (...keys) => {
      for (const key of keys) this[key] = ++this.seq;
      if (keys.includes('marketVer')) this.stats.clear();
      return null;
    });
    const tables = {
      posts: ['postsVer'], authors: ['postsVer'], accstats: ['scanVer'],
      pplan: ['planVer'], prun: ['planVer'], ppost: ['planVer','waitVer'], pjob: ['postsVer','planVer','waitVer','captionVer'],
      pact: ['planVer'], pcmt: ['planVer'], plog: ['planVer'], pgstate: ['planVer'],
      plist: ['planVer'], plist_groups: ['planVer'], groups: ['planVer','scoreVer'], groupscores: ['planVer','scoreVer'], groupstats: ['scoreVer'],
      items: ['postsVer','planVer','waitVer','captionVer'], sales_order: ['postsVer','planVer','waitVer'], sales_lead: ['planVer','waitVer'],
      drivedirs: ['postsVer','waitVer'], itemdir: ['postsVer','waitVer'], settings: ['postsVer','planVer','waitVer']
    };
    for (const [table, keys] of Object.entries(tables)) {
      for (const op of ['INSERT','UPDATE','DELETE']) {
        const row = op === 'DELETE' ? 'OLD' : 'NEW';
        let conditions = [];
        const tags = keys.includes('postsVer') && table !== 'posts' ? [...keys,'marketVer'] : keys;
        let change = "SELECT lcr_view_changed(" + tags.map(k => "'" + k + "'").join(',') + ");";
        if (table === 'items' && op === 'UPDATE') {
          conditions.push(['id','name','status','price','priceUp','url','keys','keysMine'].map(k => 'OLD.' + k + ' IS NOT NEW.' + k).join(' OR '));
        }
        if (table === 'posts') {
          // Lượt nhìn thấy lại vẫn cập nhật Radar. Chỉ tính lại thống kê nếu dữ liệu khác đổi.
          const relevant = op !== 'UPDATE' ? '1' : x.prepare('PRAGMA table_info(posts)').all()
            .filter(c => !['seen','groupsSeen'].includes(c.name))
            .map(c => { const col = '"' + c.name.replaceAll('"','""') + '"'; return 'OLD.'+col+' IS NOT NEW.'+col; })
            .join(' OR ');
          change += "SELECT lcr_view_changed('marketVer') WHERE " + relevant + ";";
          // Điểm top 3 tác giả phụ thuộc cả bài mua / bán, nhưng không phụ thuộc mọi lần sửa bài.
          const eligible = ref => ref+".dupOf IS NULL AND "+ref+".intent IN ('MUA','BAN') AND "+ref+".groupId != ''";
          const affected = op === 'UPDATE'
            ? "((" + eligible('OLD') + ") OR (" + eligible('NEW') + ")) AND (" +
              ['groupId','akey','intent','dupOf'].map(k => 'OLD.'+k+' IS NOT NEW.'+k).join(' OR ') + ")"
            : eligible(row);
          change += "SELECT lcr_view_changed('scoreVer') WHERE "+affected+";";
        }
        if (table === 'settings') {
          if (op === 'UPDATE') conditions.push('OLD.v IS NOT NEW.v');
          change = "SELECT lcr_view_changed('skipVer') WHERE " + row + ".k GLOB 'skip*';" +
            "SELECT lcr_view_changed('scoreVer') WHERE " + row + ".k GLOB 'score*' OR " + row + ".k='lastScoreAt';" +
            "SELECT lcr_view_changed('postsVer','marketVer') WHERE " + row + ".k IN ('dealerMin','dealerDays','mktMinBan','mktResetAt','taxonomy');" +
            "SELECT lcr_view_changed('planVer','waitVer','captionVer') WHERE " + row + ".k GLOB 'post*' OR " + row + ".k IN ('browserChannel','driveRoot');" +
            "SELECT lcr_view_changed('waitVer') WHERE " + row + ".k IN ('driveScanAt','driveScanErr');";
        }
        if (table === 'items') {
          x.exec("CREATE TEMP TRIGGER skip_items_"+op+" AFTER "+op+" ON main.items "+
            (op==='UPDATE' ? 'WHEN OLD.name IS NOT NEW.name OR OLD.keys IS NOT NEW.keys ' : '')+
            "BEGIN SELECT lcr_view_changed('skipVer'); END");
        }
        const when = conditions.length ? 'WHEN (' + conditions.join(') AND (') + ') ' : '';
        x.exec('CREATE TEMP TRIGGER view_' + table + '_' + op + ' AFTER ' + op + ' ON main.' + table + ' ' +
          when + 'BEGIN ' + change + ' END');
      }
    }
    this.driveSold = x.prepare("SELECT i.itemId FROM itemdir i JOIN drivedirs d ON d.dir=i.dir WHERE d.place='ban' ORDER BY i.itemId");
  }
  observeDrive() {
    const sold = JSON.stringify(this.driveSold.all());
    if (sold !== this.sold) { this.sold = sold; this.planVer = ++this.seq; }
  }
  stamp(u, live) {
    const scope = pairs.get(u.pathname);
    if (!scope) return null;
    const params = new URLSearchParams(u.searchParams);
    params.delete('v');
    if (u.pathname === '/api/post/calendar') params.delete('parts');
    params.sort();
    const day = new Date().toDateString();
    return { key: u.pathname + '?' + params, scope, rev: this[scope],
      live: scope === 'planVer' ? day + live() : '' };
  }
  current(stamp, v) {
    const prev = this.views.get(stamp.key);
    if (prev && String(prev.v) === v && prev.rev === stamp.rev && prev.live === stamp.live && prev.until > Date.now()) {
      return { same: true, v: prev.v };
    }
    return null;
  }
  result(stamp, data, readRev) {
    const now = Date.now(), prev = this.views.get(stamp.key);
    const until = now + RANGE;
    const v = prev && prev.rev === readRev && prev.live === stamp.live && prev.until > now ? prev.v : ++this.seq;
    this.views.delete(stamp.key);
    this.views.set(stamp.key, { v, rev: readRev, live: stamp.live, until });
    if (this.views.size > 120) this.views.delete(this.views.keys().next().value);
    return { ...data, v };
  }
  scores(read) {
    const day = new Date().toDateString(), saved = this.savedScores;
    if (saved && saved.day === day && saved.rev === this.scoreVer && saved.until > Date.now()) return saved.data;
    const data = read();
    this.savedScores = { day, rev: this.scoreVer, until: Date.now() + RANGE, data };
    return data;
  }
  market(key, read) {
    const row = this.stats.get(key);
    if (row && row.rev === this.marketVer && row.until > Date.now()) return row.data;
    const data = read();
    this.stats.delete(key);
    this.stats.set(key, { rev: this.marketVer, until: Date.now() + MINUTE, data });
    if (data instanceof Promise) data.catch(() => {
      if (this.stats.get(key)?.data === data) this.stats.delete(key);
    });
    if (this.stats.size > 40) this.stats.delete(this.stats.keys().next().value);
    return data;
  }
}

function recordDelay(probe, target = createHistogram()) {
  // IntervalHistogram chỉ đọc được. Lấy từng hạng trong khúc tối đa 10 giây để gộp phân vị.
  const count = probe.count;
  for (let i = 1; i <= count; i++) {
    const ns = probe.percentile(i / count * 100);
    if (ns > 0) target.record(ns);
  }
  return target;
}

// Giữ nguyên trả về đồng bộ / Promise và lỗi của công việc được đo.
function jobTiming(log, now = () => performance.now(), meter) {
  const jobs = new Map(), windowMs = 30 * MINUTE;
  function trim(job, time) {
    while (job.samples.length && job.samples[0].at <= time - windowMs) job.samples.shift();
  }
  function timed(name, fn) {
    const done = meter?.begin?.(name);
    const start = now();
    const finish = () => {
      done?.();
      const at = now(), elapsed = at - start;
      if (elapsed>=5) meter?.job(name,elapsed);
      if (elapsed <= 200) return;
      if (!jobs.has(name)) jobs.set(name, { samples: [], warned: -Infinity });
      const job = jobs.get(name), ms = Math.round(elapsed);
      trim(job, at);
      job.samples.push({ at, ms });
      if (at - job.warned >= 10 * MINUTE) {
        job.warned = at;
        try { log('warn', 'Chậm nền: ' + name + ' ' + ms + ' ms'); } catch { /* đã đóng DB */ }
      }
    };
    let result;
    try { result = fn(); } catch (e) { finish(); throw e; }
    if (typeof result?.then === 'function') return Promise.resolve(result).finally(finish);
    finish();
    return result;
  }
  function slowJobs() {
    const at = now(), rows = [];
    for (const [name, job] of jobs) {
      trim(job, at);
      if (job.samples.length) rows.push({ name, count: job.samples.length,
        max: job.samples.reduce((m,r) => Math.max(m,r.ms), 0) });
    }
    return rows.sort((a,b) => b.max-a.max).slice(0,5);
  }
  return { timed, slowJobs };
}
function timedJob(db, name, fn) { return db?.timed ? db.timed(name,fn) : fn(); }

function serverTiming(log, meter) {
  const probe = monitorEventLoopDelay({ resolution: 20 });
  probe.enable();
  const history = [], slow = new Map();
  const timer = setInterval(() => {
    const now = performance.now();
    const bucket = recordDelay(probe);
    probe.reset();
    history.push({ now, bucket });
    while (history.length && history[0].now <= now - RANGE) history.shift();
  }, 10000);
  timer.unref();
  return {
    ...jobTiming(log, undefined, meter),
    status() {
      const now = performance.now(), total = createHistogram();
      for (const { now: end, bucket } of history) if (end > now - RANGE) total.add(bucket);
      recordDelay(probe, total);
      const ms = n => Math.round(n / 1e6);
      return total.count ? { p50: ms(total.percentile(50)), p99: ms(total.percentile(99)), max: ms(total.max) } : { p50:0, p99:0, max:0 };
    },
    route(key, start) {
      const now = performance.now(), elapsed = now - start;
      meter?.api(key,elapsed);
      if (elapsed <= 200 || (slow.has(key) && now - slow.get(key) < 10 * MINUTE)) return;
      slow.set(key, now);
      log('warn', 'Chậm: ' + key + ' ' + Math.round(elapsed) + ' ms');
    },
    close() { clearInterval(timer); probe.disable(); meter?.close(); }
  };
}

// Chỉ dùng cho công việc bảo trì. Không chờ người dùng ngừng thao tác vô hạn.
function whenQuiet(active, run, remaining = 8000, later = setTimeout) {
  if (remaining <= 0 || !active()) return run();
  const delay = Math.min(400,remaining);
  later(() => whenQuiet(active,run,remaining-delay,later),delay).unref?.();
}
module.exports = { ViewRevisions, serverTiming, jobTiming, timedJob, whenQuiet };
