'use strict';
/* Lịch đăng: phần trình bày. Chế độ Ngày (mỗi tài khoản một cột) và cách gom khối của chế độ Tuần.
   Chỉ dựng HTML từ dữ liệu lịch. Tải lịch, mở phiên, kéo đổi giờ nằm ở post-cal.js.
   x = { now, esc, ico, time(t), name(acc), color(acc), state(e), live(e), describe(e), ... } */
const PostDay = (() => {
  const DONE_MAX = 4;            // quá số này thì gấp bớt các phiên đã xong của hôm nay
  const TYPES = [{ kind: 'tong', label: 'Bài tổng', short: 'T' }, { kind: 'kygui', label: 'Ký gửi', short: 'K' }];
  const names = e => e.titles?.length ? e.titles : [e.title || 'Phiên tự xếp'];
  // Bài lẻ là mặc định nên không gắn nhãn. Phiên gộp nhiều loại có đủ nhãn.
  const types = e => TYPES.filter(t => (e.postKinds || []).includes(t.kind));
  // Chữ ngắn cho khối Tuần: tên hãng quan trọng hơn chữ "Ngọn", "Chuôi" đứng đầu.
  const shortName = e => names(e)[0].replace(/^(ngọn|chuôi|gậy|bao)\s+(?=\S{2})/i, '');

  /* run đang đăng · wait sắp tới · bad cần xem · done xong · miss không chạy · gone em tự bỏ */
  function kind(e, st) {
    if (st.cls !== 'miss') return st.cls || 'wait';
    return ['chan', 'loi'].includes(e.run?.status) ? 'bad' : 'miss';
  }
  const counted = e => e.type !== 'thu';
  function sent(e) {
    if (!counted(e)) return 0;
    if (e.run) return (e.run.ok || 0) + (e.run.pending || 0) + (e.run.uncertain || 0);
    return e.status === 'xong' ? e.done || 0 : 0;
  }
  function totals(events, x) {
    const rows = events.filter(e => counted(e) && kind(e, x.state(e)) !== 'gone');
    return { sent: rows.reduce((n, e) => n + sent(e), 0), planned: rows.reduce((n, e) => n + (e.n || 0), 0), sessions: rows.length };
  }

  /* ---------- Tuần: mọi khối cao một dòng. Sát giờ thì đẩy xuống, quá sát thì gom "3 phiên". ---------- */
  const RANK = ['run', 'bad', 'wait', 'done', 'miss', 'gone'];
  const quiet = k => k === 'miss' || k === 'gone';
  function cells(items, { y, height, gap = 2, slack = height + gap }) {
    const out = [];
    for (const it of [...items].sort((a, b) => a.s - b.s)) {
      const last = out.at(-1), at = y(it.s), top = last ? Math.max(at, last.top + height + gap) : at;
      if (last && ((quiet(it.kind) && quiet(last.kind)) || top - at > slack)) {
        last.items.push(it);
        if (RANK.indexOf(it.kind) < RANK.indexOf(last.kind)) last.kind = it.kind;
      } else out.push({ top, kind: it.kind, items: [it] });
    }
    return out;
  }

  const who = (acc, x) => `<i class="pc-who" style="${x.color(acc)}" aria-hidden="true">${x.esc(x.name(acc).trim()[0] || '?')}</i>`;
  const more = (e, shown) => names(e).length > shown ? `<small>+${names(e).length - shown}</small>` : '';
  const progress = (e, x) => {
    const L = x.live(e), r = e.run;
    if (L) return { i: L.cur.i, n: L.cur.n, group: L.cur.group };
    return r ? { i: sent(e) + (r.fail || 0), n: r.total || e.n || 0 } : { i: 0, n: e.n || 0 };
  };
  const bar = p => `<i class="bar"><i style="width:${Math.min(100, Math.round(p.i / Math.max(1, p.n) * 100))}%"></i></i>`;

  function weekCell(cell, day, x) {
    const style = `style="top:${cell.top}px;height:${x.height}px"`;
    const first = cell.items[0].ev, time = `<time>${x.time(first.start)}</time>`;
    if (cell.items.length > 1) {
      const evs = cell.items.map(it => it.ev), hushed = quiet(cell.kind);
      const text = evs.length + (hushed ? ' phiên bị bỏ' : ' phiên');
      const accs = [...new Set(evs.map(e => e.acc))];
      const tip = x.esc(`${text}. Bấm để xem trong ngày. ` + evs.map(e => `${x.time(e.start)} ${x.name(e.acc)}: ${names(e)[0]}`).join(' · '));
      return `<button type="button" class="pc-ev many ${cell.kind}" data-day="${day}" data-focus="m${day}-${first.key.replace(/"/g, '')}" ${style} title="${tip}" aria-label="${tip}">${time}<b>${text}</b>${x.all && !hushed ? accs.map(a => who(a, x)).join('') : ''}</button>`;
    }
    const k = cell.kind, tip = x.esc(x.describe(first)), p = k === 'run' ? progress(first, x) : null;
    const mark = { done: 'check', miss: 'minus', gone: 'x', bad: 'triangle-alert' }[k];
    return `<button type="button" class="pc-ev ${k}" data-key="${x.esc(first.key)}" ${style} title="${tip}" aria-label="${tip}">${
      x.all ? who(first.acc, x) : ''}${time}${p ? `<b>Đang đăng ${p.i}/${p.n}</b>` : types(first).map(t => `<em>${t.short}</em>`).join('') + `<b>${x.esc(shortName(first))}</b>${more(first, 1)}`}${
      mark ? x.ico(mark) : first.locked ? x.ico('lock') : ''}${p ? bar(p) : ''}</button>`;
  }
  // Màu tài khoản đã có chữ và tên ở các nút lọc phía trên, nên chỉ chú thích trạng thái và loại bài.
  function weekLegend(x) {
    const box = (cls, label, icon) => `<span><i class="pc-key ${cls}" aria-hidden="true">${icon ? x.ico(icon) : ''}</i>${label}</span>`;
    return box('wait', 'Sắp tới') + box('run', 'Đang đăng') + box('done', 'Đã xong', 'check') + box('miss', 'Bị bỏ', 'minus') + box('bad', 'Có lỗi', 'triangle-alert')
      + TYPES.map(t => `<span><em>${t.short}</em>${t.label}</span>`).join('');
  }

  /* ---------- Ngày ---------- */
  const span = ms => { const m = Math.max(1, Math.round(ms / 60e3)); return m >= 60 ? Math.floor(m / 60) + ' giờ' + (m % 60 ? ' ' + m % 60 + ' phút' : '') : m + ' phút'; };
  const MISS = { lo: 'Lỡ giờ', dung: 'Dừng giữa chừng', bo: 'Bỏ qua' };
  function missWord(e) {
    if (e.type === 'phien' && e.status === 'xoa') return 'Em đã bỏ';
    return e.run ? MISS[e.run.status] || 'Không chạy' : e.status === 'bo' ? 'Bị bỏ' : 'Không chạy';
  }
  const reason = e => { const m = e.run?.msg || e.msg || ''; return m === 'Quá giờ' ? 'lỡ giờ' : m.replace(/[.\s]+$/, ''); };
  const low = s => /^(Facebook|FB)\b/.test(s) ? s : s && s[0].toLocaleLowerCase('vi') + s.slice(1);
  const open = (id, cls, summary, body, x) => `<details class="${cls}" data-fold="${x.esc(id)}"${x.open.has(id) ? ' open' : ''}><summary data-focus="${x.esc(id)}">${summary}</summary>${body}</details>`;
  const button = (e, cls, html, x) => `<button type="button" class="pd-row ${cls}" data-key="${x.esc(e.key)}" data-focus="${x.esc(e.key)}" title="${x.esc(x.describe(e))}" aria-label="${x.esc(x.describe(e))}">${html}</button>`;
  const lead = (e, x) => `<span class="pd-t">${x.mixed ? who(e.acc, x) : ''}<time>${x.time(e.start)}</time></span>`;
  const label = (e, shown) => `<span class="pd-n"><b>${names(e).slice(0, shown).join(', ')}</b>${more(e, shown)}</span>`;
  const safe = (e, x) => ({ ...e, titles: names(e).map(x.esc) });

  function doneRow(e, x) {
    const r = e.run, all = r ? r.total || e.n : e.n, ok = sent(e), n = ok < all ? `${ok}/${all}` : ok;
    return button(e, 'done', `${lead(e, x)}${label(safe(e, x), 1)}<span class="pd-s">${e.type === 'thu' ? 'Đã chạy thử' : `<i>Xong</i>${n} nhóm`}${x.ico('check')}</span>`, x);
  }
  function quietRow(e, x) {
    const part = e.run?.status === 'dung' && e.run.total ? ` sau ${sent(e)}/${e.run.total} nhóm` : '', why = reason(e);
    return button(e, 'miss', `${lead(e, x)}${label(safe(e, x), 1)}<span class="pd-why">${missWord(e)}${part}${why && !/^em (đã )?(bỏ|dừng)/i.test(why) ? ', ' + x.esc(low(why)) : ''}</span>`, x);
  }
  function badRow(e, x) {
    const why = reason(e);
    return button(e, 'bad', `${lead(e, x)}${label(safe(e, x), 1)}<span class="pd-why">${x.ico('triangle-alert')}${e.run.status === 'chan' ? 'Facebook cảnh báo' : 'Lỗi'} sau ${sent(e)}/${e.run.total || e.n} nhóm${why ? ': ' + x.esc(why) : ''}</span>`, x);
  }
  function card(e, k, next, x) {
    const tags = types(e).map(t => `<em>${t.label}${t.kind === 'tong' && e.itemCount > names(e).length ? ` ${e.itemCount} món` : ''}</em>`).join('') + (e.type === 'thu' ? '<em>Chạy thử</em>' : '');
    let foot = '';
    if (k === 'run') {
      const p = progress(e, x);
      foot = `<strong>Đang đăng, nhóm ${p.i}/${p.n}</strong>${p.group ? ' · ' + x.esc(p.group) : ''}`;
      foot = `${bar(p)}<span class="pd-f">${foot}</span>`;
    } else if (!e.n && !e.run) foot = '<span class="pd-f"><strong>Chưa có nhóm để gửi</strong></span>';
    else if (e.start <= x.now || e.run) foot = `<span class="pd-f"><strong>${x.on ? 'Tới giờ, chờ máy' : 'Tới giờ nhưng tự chạy đang tắt'}</strong></span>`;
    else if (next) foot = `<span class="pd-f"><strong>Kế tiếp, ${x.on ? 'còn ' + span(e.start - x.now) : 'nhưng tự chạy đang tắt'}</strong></span>`;
    const until = `<span class="pd-e">– ${x.time(e.end)}</span>`;
    return button(e, k + (next ? ' next' : ''), `<span class="pd-h">${lead(e, x)}${until}${tags}${e.locked ? `<span class="pd-lock" title="Đã khoá">${x.ico('lock')}</span>` : ''}<span class="pd-s">${e.n || 0} nhóm</span></span>${label(safe(e, x), 2)}${foot}`, x);
  }
  function missSummary(rows, x) {
    const cut = rows.filter(e => e.run?.status === 'dung').length, lost = rows.length - cut;
    const whys = new Set(rows.filter(e => e.run?.status !== 'dung').map(reason));
    const why = lost && whys.size === 1 ? [...whys][0] : '';
    return [lost ? `${lost} phiên bị bỏ` : '', cut ? `${cut} phiên dừng giữa chừng` : ''].filter(Boolean).join(', ')
      + (why ? `<small>${x.esc(why[0].toLocaleUpperCase('vi') + why.slice(1))}</small>` : '');
  }

  function column(id, events, x) {
    const rows = events.map(e => ({ e, k: kind(e, x.state(e)) }));
    const pick = (...ks) => rows.filter(r => ks.includes(r.k)).map(r => r.e);
    const miss = pick('miss'), gone = pick('gone'), sum = totals(events, x), fold = (key, ...rest) => open(x.day + id + key, ...rest, x);
    const first = rows.find(r => r.k === 'wait' && r.e.start > x.now && r.e.n > 0), running = rows.some(r => r.k === 'run');
    const past = rows.filter(r => r.k === 'done' || r.k === 'bad'), ahead = rows.filter(r => r.k === 'run' || r.k === 'wait');
    const old = x.today && ahead.length && past.length > DONE_MAX ? past.slice(0, -2).filter(r => r.k === 'done') : [];
    const line = r => r.k === 'done' ? doneRow(r.e, x) : badRow(r.e, x);
    let h = '';
    if (miss.length) h += fold('m', 'pd-fold miss', `${x.ico('minus')}<span>${missSummary(miss, x)}</span>`, miss.map(e => quietRow(e, x)).join(''));
    if (old.length) h += fold('d', 'pd-fold', `${x.ico('check')}<span>${old.length} phiên xong trước đó<small>${old.reduce((n, r) => n + sent(r.e), 0)} nhóm</small></span>`, old.map(line).join(''));
    h += past.filter(r => !old.includes(r)).map(line).join('');
    if (x.today && ahead.length) h += `<p class="pd-now"><span>Bây giờ ${x.time(x.now)}</span></p>`;
    h += ahead.map(r => card(r.e, r.k, !running && r === first && x.today, x)).join('');
    if (gone.length) h += fold('g', 'pd-fold miss', `${x.ico('x')}<span>${gone.length} phiên em đã bỏ</span>`, gone.map(e => quietRow(e, x)).join(''));
    if (!rows.length) h = `<p class="pd-none">${x.over ? 'Không có phiên nào.' : 'Chưa có phiên nào.'}</p>`;
    const rest = id !== 'all' && x.today && x.paused[id] > x.now ? `<p class="pd-rest">Tạm nghỉ tới ${x.time(x.paused[id])}</p>` : '';
    const total = !sum.sessions ? '' : x.future ? `${sum.sessions} phiên · ${sum.planned} nhóm` : `Đã gửi ${sum.sent}/${sum.planned} nhóm`;
    return `<div class="pd-col" role="group" aria-label="${x.esc(id === 'all' ? 'Tất cả tài khoản' : x.name(id))}"><header>${id === 'all' ? '<h3>Tất cả</h3>' : `<h3>${who(id, x)}${x.esc(x.name(id))}</h3>`}<span>${total}</span></header>${rest}${h}</div>`;
  }
  /* events: phiên của đúng một ngày, đã sắp theo giờ. x.merge: màn hẹp thì trộn các tài khoản theo giờ. */
  function html(events, x) {
    if (!events.length) return `<div class="pd-empty"><p>${x.over ? 'Ngày này không có phiên nào.' : 'Ngày này chưa có phiên nào.'}</p>${x.over ? '' : '<button type="button" class="btn" data-pd-add data-focus="add">Tạo lịch cho ngày này</button>'}</div>`;
    if (x.merge) return `<div class="pd-cols one">${column('all', events, { ...x, mixed: true })}</div>`;
    return `<div class="pd-cols${x.accs.length === 1 ? ' one' : ''}">${x.accs.map(a => column(a.id, events.filter(e => e.acc === a.id), x)).join('')}</div>`;
  }
  return { kind, sent, totals, cells, weekCell, weekLegend, html, who, types, shortName };
})();
if (typeof module !== 'undefined') module.exports = PostDay;
