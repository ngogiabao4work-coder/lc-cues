'use strict';

// Ctrl+K chỉ lưu mã lệnh. Tên món và nội dung đã gõ không đi vào lịch sử.
const commandPalette = (() => {
  const dialog = document.createElement('dialog');
  dialog.className = 'cmdk';
  dialog.id = 'cmdk';
  dialog.hidden = true;
  dialog.setAttribute('aria-label', 'Bảng lệnh');
  dialog.innerHTML = `
    <div class="cmdk-search">
      <span class="ck-glass">${svgIco('search')}</span>
      <button type="button" id="ck_back" aria-label="Quay lại danh sách lệnh" hidden>${svgIco('chevron-left')}</button>
      <input type="search" id="ck_in" role="combobox" aria-autocomplete="list" aria-controls="ck_list"
        aria-label="Tìm lệnh hoặc món" aria-expanded="true" autocomplete="off" spellcheck="false" autofocus>
      <button type="button" id="ck_close" aria-label="Đóng bảng lệnh" title="Đóng (Esc)">${svgIco('x')}</button>
    </div>
    <div id="ck_list" role="listbox" aria-label="Kết quả"></div>
    <div id="ck_status" role="status" hidden></div>
    <div class="cmdk-ft">
      <span><kbd>↑</kbd><kbd>↓</kbd> Chọn</span>
      <span><kbd>Enter</kbd> Thực hiện</span>
      <span><kbd>Esc</kbd> Đóng</span>
    </div>`;
  document.body.appendChild(dialog);
  const input = $('#ck_in'), list = $('#ck_list'), status = $('#ck_status');
  const fold = s => strip(s).replace(/[^a-z0-9]+/g, ' ').trim();
  const recentKey = 'lcr_commands_recent';
  let recent = [];
  try {
    const ids = JSON.parse(localStorage.getItem(recentKey));
    if (Array.isArray(ids)) recent = ids.filter(id => typeof id === 'string').slice(0, 4);
  } catch {}
  function remember(id) {
    if (!id) return;
    recent = [id, ...recent.filter(x => x !== id)].slice(0, 4);
    try { localStorage.setItem(recentKey, JSON.stringify(recent)); } catch {}
  }

  let session, choices = [], active = -1, pendingWrite = false;
  const alive = s => s === session && dialog.open;
  function close() {
    if (!dialog.open) return;
    const target = session.origin;
    clearTimeout(session.timer);
    session = null;
    input.readOnly = false;
    list.removeAttribute('aria-busy');
    input.removeAttribute('aria-activedescendant');
    dialog.close();
    dialog.hidden = true;
    choices = [];
    list.replaceChildren();
    input.value = '';
    if (target?.isConnected && target !== document.body) target.focus({preventScroll: true});
  }
  function notice(text = '') {
    status.textContent = text;
    status.hidden = !text;
  }
  function fitViewport() {
    if (!dialog.hidden) dialog.style.setProperty('--ck-viewport', (window.visualViewport?.height || innerHeight) + 'px');
  }
  window.visualViewport?.addEventListener('resize', fitViewport);
  function open() {
    if (dialog.open) { close(); return; }
    if ($('dialog[open], .pc-modal:not([hidden])') || $('#kbox').offsetWidth) return;
    session = { origin: document.activeElement, mode: 'main' };
    dialog.hidden = false;
    fitViewport();
    dialog.showModal();
    changeMode('main');
  }
  function changeMode(mode, query = '') {
    const s = session;
    if (mode !== 'main' && s.mode === 'main') s.previous = input.value;
    s.mode = mode;
    $('#ck_back').hidden = mode === 'main';
    $('.ck-glass').hidden = mode !== 'main';
    input.value = query;
    input.placeholder = { main:'Tìm lệnh, tên món hoặc STT…', open:'Mở món theo tên hoặc STT…',
      folder:'Tạo thư mục cho món…', category:'Chọn loại thư mục…' }[mode];
    input.setAttribute('aria-label', input.placeholder.replace('…',''));
    input.focus({preventScroll:true});
    draw();
  }

  const command = (id, label, icon, hint, keywords, run) => ({id, label, icon, hint, keywords, run});
  function scan(start) {
    const button = $(start ? '#qStart' : '#qStop');
    if (button.disabled) {
      notice(start ? 'Đang quét hoặc chưa bật tài khoản.' : 'Hiện không có lượt quét nào.');
      return false;
    }
    // Nút gốc đã có xác nhận Dừng quét và khóa bấm lặp.
    const action = $(start ? '#bStart' : '#bStop');
    const record = () => remember(start ? 'scan' : 'stop');
    action.addEventListener('click', record, {once:true});
    close();
    button.click();
    action.removeEventListener('click', record);
  }
  function commands() {
    const dark = document.documentElement.dataset.theme === 'dark';
    const dense = document.body.classList.contains('dense');
    const tasks = [
      command('open', 'Mở món…', 'package', 'Tên hoặc số thư mục', 'sua mon san pham kho bai dang', () => changeMode('open')),
      command('buy', 'Radar · Chỉ Cần mua', 'filter', 'Lọc bài', 'loc khach mua', () => {
        radarIntent('MUA'); show('radar');
      }),
      command('today', 'Radar · Hôm nay', 'calendar-days', 'Từ 0 giờ', 'bai moi tu 0 gio', () => {
        $('#r_days').value = 'today'; show('radar');
      }),
      command('review', 'Đối soát lượt gửi', 'clipboard-list', 'Đăng bài', 'can doi soat bao cao', () => poGoReview()),
      command('folder', 'Tạo thư mục Drive cho món…', 'folder', 'Google Drive', 'anh hinh kho google drive', () => changeMode('folder')),
      command('replan', 'Xếp lại lịch', 'refresh-cw', 'Đăng bài', 'sap xep lich dang bai', async () => {
        if (!confirm('Xếp lại lịch đăng cho tất cả tài khoản? Các lượt chưa chạy có thể đổi giờ.')) return false;
        await poReplan();
      }),
      command('auto', 'Bật/tắt tự chạy', 'power', 'Đăng bài', 'bat tat tu dong dang bai', toggleAuto),
      command('theme', 'Đổi sáng/tối', 'circle-dot', dark ? 'Nền sáng' : 'Nền tối', 'giao dien mau nen che do toi sang', () => appTheme.set(dark ? 'light' : 'dark')),
      command('density', 'Đổi mật độ bảng', 'sliders-horizontal', dense ? 'Sang thoáng' : 'Sang gọn', 'giao dien gon thoang dense compact', () => densSet(!dense, true))
    ];
    for (const c of tasks) c.picker = c.id === 'open' || c.id === 'folder';
    if (appTheme.manual) tasks.push(command('system', 'Dùng màu theo hệ thống', 'app-window', 'Giao diện', 'tu dong sang toi', () => appTheme.set('')));
    const pages = $$('#nav button[data-t]').map(b => {
      const name = b.dataset.t, shortcut = b.getAttribute('aria-keyshortcuts');
      const icon = b.querySelector('use').getAttribute('href').slice(3);
      return command('page-' + name, PAGES[name][0], icon, shortcut || 'Mở trang', name + ' ' + PAGES[name][1], () => show(name));
    });
    return [...tasks, ...pages,
      command('scan', 'Bắt đầu quét', 'play', 'Quét', 'quet start chay bat', () => scan(true)),
      command('stop', 'Dừng quét', 'square', 'Quét', 'dung stop tat', () => scan(false)),
      command('viewer', 'Mở cửa sổ xem bài', 'app-window', 'Radar', 'viewer chrome facebook', async () => {
        await api('/api/viewer', 'POST'); flash('Đã mở cửa sổ xem bài');
      }),
      command('hcm', 'Radar · Bật/tắt chỉ HCM', 'map-pin', 'Radar', 'sai gon loc khu vuc', () => {
        if (tab !== 'radar') show('radar');
        $('#r_hcm').click();
      }),
      command('more', 'Mở/đóng mục Thêm trên menu', 'chevron-right', 'Menu', 'nguoi dang tools kho goc', () => navMoreSet(!$('#nav').classList.contains('more-open'),true)),
      command('help', 'Hướng dẫn và phím tắt', 'info', 'Trang này', 'tro giup', () => $('#hbtn').click())
    ];
  }
  async function toggleAuto(s) {
    const {settings} = await api('/api/post/state');
    const postAuto = settings?.on;
    if (!alive(s)) return false;
    if (typeof postAuto !== 'boolean') throw new Error('Chưa đọc được trạng thái tự chạy.');
    const message = postAuto ? 'Tắt tự chạy đăng bài? Các lượt tiếp theo sẽ không tự đăng.'
      : 'Bật tự chạy đăng bài? App sẽ tự đăng theo lịch khi đang mở.';
    if (!confirm(message)) return false;
    await poSet({postAuto: !postAuto});
    flash(postAuto ? 'Đã tắt tự chạy đăng bài' : 'Đã bật tự chạy đăng bài');
  }

  // Số chỉ lấy từ tên thư mục cuối cùng (087 … hoặc K03 …), không dùng mã bài hay thứ tự dòng.
  function folderNumber(dir) {
    return String(dir || '').split(/[\\/]/).pop().match(/^\s*(K?\d{1,4})\s+(?=\S)/i)?.[1].toUpperCase() || '';
  }
  function inventory(waiting, jobs) {
    const rows = [];
    for (const item of waiting.rows) {
      if (item.sold || ['Đã bán','Đã xoá'].includes(item.status)) continue;
      const posts = item.jobs.length ? item.jobs : [null];
      for (const job of posts) rows.push({item, job, name:item.name, number:folderNumber(item.dir)});
    }
    for (const job of jobs) {
      if (job.itemId || job.saleOrderId || job.status === 'daban') continue;
      rows.push({job, name:job.title || 'Bài chưa đặt tên', number:folderNumber(job.srcDir)});
    }
    return rows;
  }
  function loadInventory(s) {
    if (!alive(s) || s.loading || s.rows) return;
    s.loading = true;
    Promise.all([api('/api/post/waiting','GET',null,true), api('/api/post/state','GET',null,true)])
      .then(([waiting, post]) => {
        if (!alive(s)) return;
        s.rows = inventory(waiting, post.jobs);
      }).catch(() => {
        if (alive(s)) s.failed = true;
      }).finally(() => {
        if (!alive(s)) return;
        s.loading = false;
        if (s.running || s.mode === 'category') return;
        draw(true);
        if (s.enter && !s.failed && choices[0]?.id === 'open' && !choices[0].picker) run(0);
        s.enter = false;
      });
  }
  function productChoices(s, q) {
    const folder = s.mode === 'folder';
    const number = q.match(/^(?:stt )?(k?)0*(\d+)$/);
    const tokens = q.split(' ');
    const seen = new Set(), matches = [];
    for (const row of s.rows || []) {
      const {job,item,name} = row;
      if (folder && (!item || item.dir || seen.has(item.id))) continue;
      if (item) seen.add(item.id);
      const exact = number && row.number && row.number.toLowerCase().replace(/^(k?)0+(?=\d)/,'$1') === number[1] + number[2];
      const hay = fold([name, job?.title, row.number && 'STT ' + row.number].join(' '));
      if (number ? !exact : !tokens.every(t => hay.includes(t))) continue;
      const jobTitle = job && job.title !== name ? job.title : '';
      const details = [row.number && 'STT ' + row.number, item?.price && Number(item.price).toLocaleString('vi-VN') + ' đ',
        !folder && jobTitle, !folder && item?.jobs.length > 1 && 'Bài #' + job.id,
        !item && (job.kind === 'kygui' ? 'Ký gửi' : 'Bài riêng')].filter(Boolean);
      const result = command(folder ? 'folder' : 'open', name, folder ? 'folder' : 'package',
        folder ? 'Tạo thư mục' : job ? 'Mở món' : 'Soạn bài', '', state => folder ? makeFolder(state, item) : edit(state, row));
      result.details = details.join(' · ');
      const title = fold(name);
      result.rank = exact || title === q ? 0 : title.startsWith(q) ? 1 : 2;
      matches.push(result);
    }
    return matches.sort((a,b) => a.rank - b.rank);
  }
  async function edit(s, {job,item,name}) {
    const same = poEd && (job ? poEd.id === job.id : !poEd.id && poEd.itemId === item?.id);
    if (poEd && !same && !confirm('Đang sửa một món. Bỏ phần chưa lưu và mở “' + name + '”?')) return false;
    if (!same) {
      await loadPost();
      if (!alive(s)) return false;
      const post = job && PO?.jobs.find(j => j.id === job.id);
      if (!PO || (job && (!post || post.saleOrderId || post.status === 'daban' || (item && post.itemId !== item.id)))
          || (item && !PO.items.some(i => i.id === item.id))) throw new Error('Món đã đổi trạng thái hoặc bài đã bị xoá.');
      if (item && !job && PO.jobs.some(j => j.itemId === item.id && j.status !== 'daban')) throw new Error('Món vừa có bài mới.');
      poEdit(job?.id || 0, item ? {itemId:item.id, title:item.name, active:false, item, draft:item.draft} : undefined);
    } else show('post','jobs');
    close();
    $('#pe_title').focus({preventScroll:true});
    if (same) $('#po_ed').scrollIntoView({block:'start'});
  }

  async function makeFolder(s, item, cat = '') {
    const fresh = await api('/api/post/waiting');
    if (!alive(s)) return false;
    const current = fresh.rows.find(r => r.id === item.id);
    if (!current || current.sold || current.dir || current.name !== item.name) throw new Error('Món không còn phù hợp hoặc đã có thư mục.');
    if (!fresh.root) throw new Error('Chưa chọn thư mục gốc Google Drive trong Cài đặt.');
    if (!cat && !confirm('Tạo và nối thư mục Drive cho “' + item.name + '” trong Kho?')) return false;
    const result = await api('/api/drive/create', 'POST', {itemId:item.id, cat});
    if (result.needCat) {
      if (!alive(s)) return false;
      if (!result.cats.length) throw new Error('Hãy tạo thư mục loại trong Kho trước.');
      s.categoryItem = item;
      s.categories = result.cats.map(c => command('folder', c, 'folder', 'Chọn loại', '', state => makeFolder(state, item, c)));
      changeMode('category');
      return false;
    }
    if (!result.ok) throw new Error('Chưa tạo được thư mục.');
    flash((result.created ? 'Đã tạo thư mục ' : 'Đã nối thư mục ') + result.dir);
    if (tab === 'post' && poSub === 'wait') pwLoad(false, true);
  }


  function select(index, scroll = true) {
    const old = document.getElementById('ck_o' + active), next = document.getElementById('ck_o' + index);
    old?.classList.remove('on');
    old?.setAttribute('aria-selected','false');
    active = next ? index : -1;
    if (!next) { input.removeAttribute('aria-activedescendant'); return; }
    next.classList.add('on');
    next.setAttribute('aria-selected','true');
    input.setAttribute('aria-activedescendant',next.id);
    if (scroll) next.scrollIntoView({block:'nearest', behavior:'instant'});
  }
  function draw(preserve = false) {
    const s = session;
    clearTimeout(s.timer);
    if (!preserve) s.enter = false;
    const raw = input.value.trim(), q = fold(raw), tokens = q.split(' ');
    const main = s.mode === 'main', category = s.mode === 'category';
    const previous = preserve && choices[active];
    choices = [];
    const groups = new Map();
    const add = (title, rows) => {
      if (!rows.length) return;
      groups.set(choices.length, title);
      choices.push(...rows);
    };
    if (main) {
      const all = commands();
      if (!q) {
        add('Gần đây', recent.map(id => all.find(c => c.id === id)).filter(Boolean));
        const rest = all.filter(c => !recent.includes(c.id));
        add('Lệnh nhanh', rest.filter(c => !c.id.startsWith('page-')));
        add('Chuyển trang', rest.filter(c => c.id.startsWith('page-')));
      } else {
        const score = c => {
          const label = fold(c.label);
          const base = label === q ? 0 : label.startsWith(q) ? 10 : label.includes(q) ? 20 : 30;
          return base + (recent.includes(c.id) ? recent.indexOf(c.id) : 4);
        };
        const matches = all.filter(c => {
          const hay = fold([c.label,c.hint,c.keywords].join(' '));
          return tokens.every(t => hay.includes(t));
        }).sort((a,b) => score(a) - score(b));
        add('Lệnh', matches);
      }
    }
    const searchProducts = !category && (!main || (q && (!choices.length || /^\d+$/.test(q))));
    let hint = '';
    if (category) {
      add('Chọn loại cho ' + s.categoryItem.name, s.categories.filter(c => fold(c.label).includes(q)));
    } else if (searchProducts) {
      if (!s.rows && !s.failed) {
        if (main) s.timer = setTimeout(() => loadInventory(s), 120);
        else loadInventory(s);
        hint = 'Đang tìm trong kho…';
      } else if (s.failed) {
        hint = 'Không đọc được kho. Bấm Enter để thử lại.';
      } else {
        const results = productChoices(s, q);
        add(s.mode === 'folder' ? 'Món chưa có thư mục' : 'Món trong kho', results);
        if (!q && s.mode === 'open' && results.length) hint = 'STT lấy từ đầu tên thư mục ảnh. Món thiếu số có thể tìm theo tên.';
        if (!main && !results.length) hint = s.mode === 'folder'
          ? 'Không có món phù hợp chưa nối thư mục. Thử tên khác.'
          : 'Không tìm thấy món. Thử tên hoặc số ở đầu thư mục.';
      }
    }
    if (main && raw.length >= 2 && (!searchProducts || s.rows)) {
      add('Tìm bài', [
        command('', 'Tìm “' + raw + '” ở Radar', 'search', '', '', () => { $('#r_kw').value = raw; show('radar'); }),
        command('', 'Tìm “' + raw + '” ở Bình luận', 'search', '', '', () => { $('#c_q').value = raw; show('cmt'); })
      ]);
    }
    list.innerHTML = choices.map((c,i) => `${groups.has(i) ? `<div class="ck-group" aria-hidden="true">${esc(groups.get(i))}</div>` : ''}<button type="button" role="option" tabindex="-1" aria-selected="false"
      class="cmdk-it" id="ck_o${i}" data-i="${i}" data-command="${esc(c.id)}">
      <span class="ck-row">${svgIco(c.icon)}<span class="ck-copy">${esc(c.label)}${c.details ? `<small>${esc(c.details)}</small>` : ''}</span>
      <span class="h">${esc(c.hint)}</span></span></button>`).join('');
    list.scrollTop = 0;
    const last = previous ? choices.findIndex(c => c.id === previous.id && c.label === previous.label) : -1;
    select(last >= 0 ? last : 0, false);
    notice(hint || (!choices.length ? 'Chưa có kết quả. Thử từ khác.' : ''));
  }

  async function run(index) {
    const s = session;
    if (!s || s.running) return;
    if (s.failed && !choices.length) { s.failed = false; draw(); return; }
    const c = choices[index];
    if (!c) {
      // Gõ nhanh rồi Enter chỉ nhận đúng lượt tìm đang mở, không tự chạy lệnh ghi.
      if (s.mode === 'main' || s.mode === 'open') s.enter = true;
      return;
    }
    if (c.picker) {
      c.run(s);
      return;
    }
    const writes = ['auto','replan','folder','viewer'].includes(c.id);
    if (writes && pendingWrite) { notice('Lệnh trước đang chạy. Chờ một chút rồi thử lại.'); return; }
    if (writes) pendingWrite = true;
    s.running = true;
    input.readOnly = true;
    list.setAttribute('aria-busy','true');
    try {
      if (writes || c.id === 'open') notice('Đang xử lý…');
      else if (c.id !== 'scan' && c.id !== 'stop') close();
      const result = await c.run(s);
      if (result !== false && !['scan','stop'].includes(c.id)) {
        remember(c.id);
        if (alive(s)) close();
      } else if (alive(s) && result === false && !['scan','stop'].includes(c.id)) {
        notice();
      }
    } catch (error) {
      const message = (error.message || 'Không thực hiện được lệnh.') + ' Mở lại bảng lệnh để thử lại.';
      if (alive(s)) notice(message); else flash(message, 4000, true);
    } finally {
      if (writes) pendingWrite = false;
      s.running = false;
      if (!session || alive(s)) {
        input.readOnly = false;
        list.removeAttribute('aria-busy');
      }
    }
  }

  input.addEventListener('input', () => draw());
  list.addEventListener('click', e => {
    const button = e.target.closest('[data-i]');
    if (button) run(Number(button.dataset.i));
  });
  list.addEventListener('pointermove', e => {
    if (e.pointerType !== 'mouse' || (!e.movementX && !e.movementY)) return;
    const button = e.target.closest('[data-i]');
    if (button) select(Number(button.dataset.i), false);
  });
  $('#ck_close').onclick = close;
  $('#ck_back').onclick = () => {
    if (session.running) return;
    if (session.mode === 'category') changeMode('folder');
    else changeMode('main',session.previous);
  };
  dialog.addEventListener('cancel', e => { e.preventDefault(); close(); });
  dialog.addEventListener('click', e => {
    if (e.target !== dialog) return;
    const r = dialog.getBoundingClientRect();
    if (e.clientX < r.left || e.clientX > r.right || e.clientY < r.top || e.clientY > r.bottom) close();
  });
  dialog.addEventListener('keydown', e => {
    e.stopPropagation();
    if (e.isComposing) return;
    if (e.key === 'Tab') {
      const stops = [$('#ck_back'),input,$('#ck_close')].filter(el => !el.hidden);
      const index = stops.indexOf(document.activeElement);
      e.preventDefault();
      stops[(index + (e.shiftKey ? -1 : 1) + stops.length) % stops.length].focus({preventScroll:true});
    } else if (e.key === 'Escape' || ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'k')) {
      e.preventDefault();
      if (!e.repeat) close();
    } else if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
      e.preventDefault();
      input.focus({preventScroll:true});
      const n = choices.length;
      if (n) select((active + (e.key === 'ArrowDown' ? 1 : -1) + n) % n);
    } else if (e.key === 'Enter' && e.target === input) {
      e.preventDefault();
      if (!e.repeat) run(active);
    }
  });
  return {open};
})();
