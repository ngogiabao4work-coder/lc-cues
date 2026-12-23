'use strict';

// Nạp sau catalog-tools.js. LCAdvisor.mount(container, {products, initialQuery, held, imageUrl, openProduct,
// compare, request}) dùng dữ liệu công khai của catalog.json. Hàm trả về hủy tìm ảnh.
// Node có thể require tệp này để thử parseQuery(), recommend() mà không cần DOM.
(function (root) {
  const fold = value => String(value ?? '').toLowerCase().normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '').replace(/đ/g, 'd').replace(/\s+/g, ' ').trim();
  const words = value => fold(value).replace(/[^a-z0-9]+/g, ' ').trim();
  const contains = (text, term) => term && (' ' + text + ' ').includes(' ' + term + ' ');
  const catalog = typeof module === 'object' && module.exports ? require('./catalog-tools') : root.LCCatalog;
  const number = value => Number(value.replace(',', '.'));
  const money = catalog.money;

  // Chỉ nhận số kèm đơn vị, số tiền đầy đủ hoặc mốc có từ chỉ ngân sách.
  // Mã sản phẩm, số ren, đường kính tẩy và trọng lượng có thể cùng nằm trong câu.
  function amount(token, scale = 1e6) {
    const s = token.replace(/\s/g, '');
    const millions = s.match(/^(\d{1,3}(?:[.,]\d{1,2})?)(?:trieu|tr|cu|m)(ruoi|\d{0,3})$/);
    if (millions) {
      const tail = millions[2];
      return Math.round(number(millions[1]) * 1e6) + (tail === 'ruoi' ? 500000 : Number(tail.padEnd(6, '0')));
    }
    if (/^\d+(?:k|nghin|ngan)$/.test(s)) return parseInt(s, 10) * 1000;
    if (/^\d{1,3}([.,]\d{1,2})?$/.test(s)) return Math.round(number(s) * scale);
    return Number(s.replace(/[.,]|vnd|d$/g, ''));
  }

  function budgetOf(input) {
    const text = fold(input).replace(/[–—]/g, '-').replaceAll('≥','>=').replaceAll('≤','<=')
      .replace(/\b(\d{1,3})\s*(trieu|tr|m|cu)\s*(\d{1,3})(?:\s*(k|nghin|ngan))?\b(?![.,]\d|\s*(?:\/|%|mm|oz|g\b))/g,
        (_, whole, unit, fraction, thousands) => whole + unit + (thousands ? fraction.padStart(3,'0') : fraction));
    const none = {min:0, max:0};
    // “Bù thêm 2 đến 3 triệu” là chênh lệch sau khi định giá cây cũ.
    if (/\bbu(?: them| khoang| tu| duoi| tam| toi da| khong qua| nhieu nhat| tren| duoc)*\s+\d/.test(text)) {
      return {...none, trade:true};
    }
    const token = /\b(?:\d{1,3}(?:[.,]\d{1,2})?\s*(?:trieu|tr|m|cu)(?:\s*ruoi|\d{1,3})?|\d{1,4}\s*(?:k|nghin|ngan)|(?:\d{1,3}(?:[., ]\d{3}){1,2}|\d{5,9})(?:\s*(?:d|vnd))?)\b/g;
    const matches = [...text.matchAll(token)].filter(m => {
      if (/^\d+$/.test(m[0]) && /\bma (?:so )?$/.test(text.slice(0,m.index))) return false;
      const value = amount(m[0]);
      return value > 0 && value <= 1e9 && text[m.index - 1] !== '#';
    });
    const last = matches.at(-1);
    if (!last) {
      const band = text.match(/\b(?:ngan sach|tam|tu|gia|khoang) (\d{1,3}(?:[.,]\d{1,2})?)\s*(?:-|den|toi)\s*(\d{1,3}(?:[.,]\d{1,2})?)(?=$|[,.!?](?: |$)| (?:thoi|nhe|nha|a|la|cho)\b)/);
      if (band) return {min:amount(band[1]),max:amount(band[2])};
      const bare = text.match(/\b(?:ngan sach|tam|toi da|gia duoi|khoang) (\d{1,3}(?:[.,]\d{1,2})?)(?=$|[,.!?](?: |$)| (?:thoi|do lai|nhe|nha|a|la|cho)\b)/);
      return bare ? {min:0, max:amount(bare[1])} : none;
    }
    const before = text.slice(0, last.index);
    const value = amount(last[0]);
    const previous = matches.at(-2);
    // Tách dấu so sánh khỏi từ nối để “từ 5 đến dưới 7 triệu” giữ được cả hai cận.
    const strictMin = prefix => /(?:\b(?:tren|hon) |>\s*)$/.test(prefix) && !/\b(?:khong|thap) hon $/.test(prefix);
    const strictMax = /(?:\b(?:duoi|thap hon|chua toi) |<\s*)$/.test(before);
    const left = before.replace(/(?:\b(?:duoi|thap hon|chua toi|toi da|khong qua|khong hon) |<=?\s*)$/, '');
    const separator = left.match(left === before ? /(?:-|\bden|\btoi)\s*$/ : /(?:-|,|\bden|\btoi|\bva)\s*$/);
    if (separator) {
      const start = left.slice(0,separator.index).trimEnd();
      if (previous && previous.index + previous[0].length === start.length) {
        return {min:amount(previous[0]),max:value,strictMin:strictMin(text.slice(0,previous.index)),strictMax};
      }
      const simple = start.match(/(?:^|[\s>=])(\d{1,3}(?:[.,]\d{1,2})?)$/);
      if (simple) {
        const scale = /k|nghin|ngan/.test(last[0]) ? 1e3 : 1e6;
        return {min:amount(simple[1],scale),max:value,strictMin:strictMin(start.slice(0,-simple[1].length)),strictMax};
      }
    }
    const minimum = /(?:\b(?:tu|tren|hon|toi thieu|it nhat|khong duoi) |>=?\s*)$/.test(before) && !/\b(?:khong|thap) hon $/.test(before);
    if (minimum || /^ (?:tro len|do len)\b/.test(text.slice(last.index + last[0].length))) {
      return {min:value, max:0, strictMin:strictMin(before)};
    }
    return {min:0, max:value, strictMax};
  }

  const kinds = [
    ['Nguyên bộ', /\b(?:full|nguyen (?:cay|co|bo)|ca bo|tron bo|ca cay|chuoi (?:va )?ngon|ngon va chuoi|co hoan chinh|co choi|gay choi)\b/],
    ['Chuôi', /\b(?:chuoi|butt)\b/],
    ['Ngọn', /\b(?:ngon|shaft)\b/],
    ['Phá nhảy', /\b(?:pha (?:va )?nhay|break jump|jump break)\b/],
    ['Phá', /\b(?:pha|break)\b/],
    ['Nhảy', /\b(?:nhay|jump)\b/],
    ['Bao', /\b(?:bao(?! (?:nhieu|gia|gio|minh|em|anh|lai|cho))|tui dung|case)\b/]
  ];
  const brandNames = ['Mezz', 'Peri', 'Predator', 'Cuetec', 'JFlowers', 'Fury', 'HOW',
    'Rhino', 'Konllen', 'Mit', 'Longoni', 'Exceed', 'David Loman', 'McDermott', 'Jacoby', 'Lucasi'];
  const normalizeName = s => words(s).replace(/\bj flowers\b/g, 'jflowers')
    .replace(/\b(?:dvlm|dvl)\b/g, 'david loman').replace(/\bpre\b/g, 'predator')
    .replace(/\b(ps|ec|jf|wx|sp|bk|ex|ecp) (\d+)\b/g, '$1$2');
  const jointNames = ['Uni-loc', 'Radial', 'Wavy II', 'Wavy', 'United',
    '3/8×10', '3/8×11', '5/16×14', '5/16×18'];
  const jointName = s => words(fold(s).replace(/\buni[ -]?loc\b/g, 'uniloc')
    .replace(/\bwavy[ -]?(?:2|ii)\b/g, 'wavy2')
    .replace(/\b(\d+)\s*\/\s*(\d+)\s*[x×-]\s*(\d+)\b/g, '$1/$2x$3'));
  const materialName = s => words(s).replace(/\b(?:cacbon|cabon|capbon|cb)\b/g, 'carbon').replace(/\b(?:maple|wood)\b/g, 'go');
  const knownOptions = (list, normalize) => [...new Map(list.filter(Boolean).map(s => [normalize(s),s])).values()];

  function parseBrands(wanted, products) {
    const brands = [], excluded = [];
    let preferred = false;
    for (const brand of knownOptions([...products.map(p => p.brand), ...brandNames], normalizeName)) {
      const term = normalizeName(brand);
      if (!contains(wanted,term)) continue;
      const prefix = (' ' + wanted + ' ').split(' ' + term + ' ')[0];
      if (/\b(?:(?:khong|ko|k|dung)(?: thich| lay| muon| chon| phai)?|tru|bo qua)(?: hang)?$/.test(prefix)) {
        excluded.push(brand);
      } else {
        brands.push(brand);
        if (/\b(?:uu tien|thien ve|thich)(?: hang| chuoi| ngon)?$/.test(prefix)) preferred = true;
      }
    }
    return {brands, excluded, preferred};
  }

  function parseQuery(query, products = []) {
    const text = fold(String(query || '').slice(0, 400).replace(/cũ/gi,'secondhand'))
      .replace(/\b(ngon|chuoi) (?:dang co|dang dung|hien tai|cua minh|cua toi|cua em|cua anh)\b/g, 'giu $1')
      .replace(/\b(ngon|chuoi)(?: secondhand)? (?:van )?giu lai\b/g, 'giu $1')
      .replace(/\b(?:da co|dang co|co san) (?:mot )?(?:cai |cay )?(ngon|chuoi)\b/g,'giu $1');
    const range = budgetOf(text);
    // Tách phần đang sở hữu khỏi món cần mua. Vẫn giữ ren để đối chiếu hai đầu nối.
    const owned = /\b(?:giu(?: lai)?|dang (?:dung|danh|choi|co)|da co|co san|lap (?:cho|voi)|cho|ghep voi) (?:cai |cay )?(ngon|chuoi)\b.*?(?=\b(?:tim|mua|doi|thay|muon|can|lay|kiem|len doi|chon|uu tien)\b|[,;.!?]|$)/g;
    const keep = owned.exec(text)?.[1];
    const target = text.replace(owned, '').replace(/\bdang (?:dung|danh|choi|co) .*?(?=\b(?:muon|mua|tim|doi|len doi|len|chuyen|can|thay)\b)/g, '');
    const wanted = normalizeName(target);
    const code = text.match(/(?:\bma (?:so )?#?|#)(k?\d{1,9})\b/) || text.match(/^(k?\d{1,4})$/);
    const type = kinds.find(([, re]) => re.test(wanted))?.[0] || (keep === 'ngon' ? 'Chuôi' : keep ? 'Ngọn' : '');
    const models = wanted.match(/\b(?:[a-z]{1,6}\d{1,4}[a-z]?|revo|cynergy|ignite|bk rush|vantage|exa|314 3)\b/g) || [];
    const model = code ? '' : models.find(v => !/^(?:wavy|tr|trieu)\d/.test(v)) || '';
    const verified = products.filter(p => p.jointVerified === true && p.joint).map(p => p.joint);
    // “Wavy 2 triệu” ghi ngân sách, khác “Wavy 2” hay “Wavy II”.
    const jointQuery = jointName(text.replace(/\b\d+(?:[.,]\d+)?\s*(?:trieu|tr|m|cu|k|nghin|ngan)\d*\b/g, ' '));
    const joints = knownOptions([...verified, ...jointNames], jointName)
      .filter(j => contains(jointQuery, jointName(j))).sort((a,b) => jointName(b).length - jointName(a).length);
    // Một phiên bản chưa có trong dữ liệu không thể thay bằng tên ren gốc.
    const variant = jointQuery.match(/\b(?:wavy (?:iii|iv|v|[3-9])|(?:radial|uniloc|\d+ \d+x\d+) (?:pro|modified|mod|mini|quick release|sport))\b/);
    const unverifiedVariant = variant && !joints.some(j => jointName(j) === variant[0]);
    const material = ['Carbon', 'Gỗ'].find(m => contains(materialName(target), materialName(m))) || '';
    const tip = target.match(/\b(\d{1,2}(?:[.,]\d{1,2})?)\s*mm\b/)
      || (type === 'Ngọn' && target.match(/\b(1[0-4][.,]\d{1,2})\b(?!\s*(?:tr|m|cu|oz|g|%))/));
    const weight = target.match(/\b(\d{1,3}(?:[.,]\d{1,2})?)\s*(g|gram|gam|oz)\b/);
    const condition = target.match(/\b(\d{2}|100)\s*%/);
    const criteria = {
      ...range, ...parseBrands(wanted, products), type, material, model, joint:joints[0] || '',
      code:code ? code[1].toUpperCase() : '',
      near:/\b(?:tam|khoang|quanh|xap xi) \d/.test(text),
      unknownJoint:!!unverifiedVariant || (!joints.length && /\b(?:ren|taro) (?!nao|gi|chua|khong|cua|do|gan|phu hop|vua|co|lap|kieu gi|mua|tam|duoi|gia|khoang|can)(?:[a-z]{2,}|\d+\/\d+)/.test(text)),
      tipMm:tip ? number(tip[1]) : 0,
      weightG:weight ? Math.round(number(weight[1]) * (weight[2] === 'oz' ? 28.3495 : 1)) : 0,
      condition:condition ? Number(condition[1]) : 0,
      needJoint:!!keep || /\b(?:ren|taro|lap vua|lap duoc|tuong thich)\b/.test(words(text)),
      feel:/\b(?:dam|nhe|nang|mem|cung|chac|em) tay\b|\b(?:cam giac|do bat|do bat bong|do deflect)\b/.test(words(text))
    };
    if (!labels(criteria).length && wanted && products.some(p => contains(normalizeName(p.name), wanted))) criteria.model = wanted;
    return criteria;
  }

  function labels(c) {
    const parts = [c.code && '#' + c.code, c.type, c.model.toUpperCase(), c.material,
      !c.unknownJoint && c.joint && 'Ren ' + c.joint, c.tipMm && c.tipMm + ' mm', c.weightG && 'Khoảng ' + c.weightG + ' g',
      c.condition && 'Từ ' + c.condition + '%'];
    if (c.brands.length) parts.push((c.preferred ? 'Ưu tiên ' : '') + c.brands.join(' hoặc '));
    if (c.excluded.length) parts.push('Bỏ qua ' + c.excluded.join(', '));
    if (c.min) parts.push((c.strictMin ? 'Trên ' : 'Từ ') + money(c.min));
    if (c.max) parts.push((c.strictMax ? 'Dưới ' : 'Tối đa ') + money(c.max));
    return parts.filter(Boolean);
  }

  function inStock(products, held) {
    const reserved = new Set(held || []);
    return products.filter(p => p?.status === 'ban' && /^K?\d{1,9}$/.test(p.code) && !reserved.has(p.code));
  }

  function matchProduct(p, c, photo) {
    const value = catalog.price(p);
    const price = Number.isSafeInteger(value) && value > 0 ? value : 0;
    const types = catalog.categories(p);
    if (c.code && c.code.replace(/^0+/, '') !== p.code.replace(/^0+/, '')) return;
    if (c.type === 'Phá nhảy') {
      if (!types.includes('Phá') || !types.includes('Nhảy')) return;
    } else if (c.type && !types.includes(c.type)) return;
    if (!photo && !c.type && !c.code && !c.model && !c.brands.length && types.includes('Bao')) return;
    if (c.min && price < c.min + (c.strictMin ? 1 : 0)) return;
    if (c.max && (!price || price > c.max - (c.strictMax ? 1 : 0))) return;
    if (c.joint && (p.jointVerified !== true || jointName(p.joint) !== jointName(c.joint))) return;
    if (c.condition && !(p.condition >= c.condition)) return;
    if (c.tipMm && p.tipMm !== c.tipMm) return;
    const component = c.type === 'Ngọn' ? p.profile?.shaftG : c.type === 'Chuôi' ? p.profile?.buttG : 0;
    const weight = component || p.profile?.weightG;
    if (c.weightG && !(Math.abs(weight - c.weightG) <= 5)) return;
    const title = normalizeName(p.name);
    if (c.model && !contains(title, c.model)) return;
    if (c.material && !contains(materialName(p.material || [p.type,p.name].join(' ')), materialName(c.material))) return;
    const sameBrand = name => p.brand ? normalizeName(name) === normalizeName(p.brand) : contains(title, normalizeName(name));
    if (c.excluded.some(sameBrand)) return;
    const brand = c.brands.find(sameBrand);
    if (c.brands.length && !brand && !c.preferred) return;

    const facts = [p.type, p.brand, p.material, p.tipMm && p.tipMm + ' mm', weight && weight + ' g',
      p.condition && p.condition + '%', p.joint && p.jointVerified === true && 'Ren ' + p.joint].filter(Boolean);
    const caveats = [];
    if (!price) caveats.push('Cần hỏi giá');
    if (c.brands.length && !brand) caveats.push(p.brand ? 'Khác hãng ưu tiên' : 'Cần hỏi hãng');
    if ((types.includes('Chuôi') || types.includes('Ngọn') || c.needJoint) && !(p.joint && p.jointVerified === true)) {
      caveats.push('Cần xác nhận ren');
    }
    if (!p.condition && !types.includes('Bao')) caveats.push('Cần hỏi tình trạng');
    if (p.profile?.straightness === 'bent') caveats.push('Có độ cong');
    if (p.profile?.straightness === 'slight') caveats.push('Hơi cong');
    if (p.profile?.marks?.length) caveats.push('Có ảnh đánh dấu tình trạng');
    const saving = c.max && price && c.max > price ? 'Dư ' + money(c.max - price) + ' so với ngân sách' : '';
    return {
      code:p.code, name:p.name, thumb:p.photos?.[0]?.thumb, price, facts, saving, caveats,
      priority:(brand ? 8 : 0) + (price ? 4 : 0) + (p.jointVerified === true && p.joint ? 2 : 0)
        + (p.condition ? 1 : 0)
    };
  }

  function recommend(products, query, {held = [], distances} = {}) {
    const list = inStock(products, held);
    const criteria = parseQuery(query, list);
    const terms = labels(criteria);
    const notices = [];
    if (criteria.trade) notices.push('LC cần xem cây cũ để tính tiền bù. Giá bên dưới là giá trọn món.');
    if (criteria.unknownJoint) {
      notices.push('LC cần kiểm tra thêm loại ren này. Bạn có thể gửi ảnh khớp nối khi đặt tìm.');
      return {criteria,terms,notices,results:[]};
    }
    if (criteria.joint) notices.push('Chỉ lọc theo ren đã xác nhận. Nên thử lắp trước khi chốt.');
    if (criteria.needJoint && !criteria.joint) notices.push('Cho LC biết tên ren hoặc gửi ảnh khớp nối để kiểm tra độ vừa.');
    if (criteria.feel) notices.push('Cảm giác đánh tùy người. Bạn có thể nhờ LC tư vấn hoặc hẹn thử.');
    if (criteria.weightG) notices.push('Khối lượng trong khoảng ±5 g.');
    if (criteria.max && criteria.min > criteria.max) notices.push('Bạn kiểm tra lại hai đầu khoảng giá nhé.');
    if (!terms.length && !distances) return {criteria, terms, notices, results:[], unclear:true};
    const matches = list.map(p => matchProduct(p, criteria, !!distances)).filter(Boolean)
      .filter(p => !distances || distances.has(p.code));
    matches.sort((a,b) => {
      if (distances) return distances.get(a.code) - distances.get(b.code);
      const priceOrder = criteria.near && criteria.max ? b.price - a.price : (a.price || Infinity) - (b.price || Infinity);
      return b.priority - a.priority || priceOrder || a.code.localeCompare(b.code);
    });
    return {criteria, terms, notices, results:matches.slice(0,3)};
  }

  // So màu RGB và mức thay đổi sáng tối trong từng ảnh vuông nhỏ. Trọng số vùng
  // giữa cao hơn để giảm ảnh hưởng của phông chụp. Không tải ảnh khách lên mạng.
  const side = 48;
  function signature(pixels) {
    const histogram = new Float32Array(64 + 8);
    let total = 0;
    for (let y = 1; y < side; y++) {
      for (let x = 1; x < side; x++) {
        const i = (y * side + x) * 4;
        const weight = pixels[i+3] / 255 * (Math.abs(x-24) < 10 || Math.abs(y-24) < 10 ? 3 : 1);
        const bin = (pixels[i] >> 6) * 16 + (pixels[i+1] >> 6) * 4 + (pixels[i+2] >> 6);
        histogram[bin] += weight;
        let change = 0;
        for (let j = i; j < i+3; j++) {
          change += Math.abs(pixels[j] - pixels[j-4]) + Math.abs(pixels[j] - pixels[j-side*4]);
        }
        histogram[64 + Math.min(7, Math.floor(change / 48))] += weight * .4;
        total += weight;
      }
    }
    if (!total) throw Error('Ảnh trống');
    return histogram.map(n => n / total);
  }

  function distance(a,b) {
    return a.reduce((sum, value, i) => sum + Math.abs(value - b[i]), 0);
  }

  function thumbUrl(path, imageUrl) {
    if (!/^\/?(?:assets\/)?img\/[\w-]+\.(?:webp|png|jpe?g)$/i.test(path)) return '';
    try {
      const url = new URL(imageUrl(path), document.baseURI);
      if (url.origin === location.origin && /^https?:$/.test(url.protocol)) return url.href;
    } catch { /* Bỏ qua đường dẫn ảnh lỗi. */ }
    return '';
  }

  async function readImage(src, signal, canvas = document.createElement('canvas')) {
    const image = new Image();
    const stop = () => image.removeAttribute('src');
    if (signal.aborted) throw Error('Đã dừng');
    const timeout = setTimeout(stop, 8000);
    signal.addEventListener('abort', stop, {once:true});
    try {
      image.src = src;
      await image.decode();
      canvas.width = canvas.height = side;
      const context = canvas.getContext('2d', {willReadFrequently:true});
      context.drawImage(image, 0, 0, side, side);
      return signature(context.getImageData(0,0,side,side).data);
    } finally {
      clearTimeout(timeout);
      signal.removeEventListener('abort', stop);
    }
  }

  async function compareImages({sample, candidates, imageUrl, active, signal, progress, cache}) {
    const distances = new Map();
    let index = 0;
    let done = 0;
    async function worker() {
      while (active() && index < candidates.length) {
        const item = candidates[index++];
        const src = thumbUrl(item.thumb, imageUrl);
        if (src) {
          try {
            const data = cache.get(src) || await readImage(src, signal);
            cache.set(src,data);
            distances.set(item.code, distance(sample, data));
          } catch { /* Bỏ ảnh lỗi, tiếp tục so các ảnh còn lại. */ }
        }
        if (active()) progress(++done);
      }
    }
    await Promise.all([worker(),worker(),worker()]);
    return distances;
  }

  function element(tag, style, text) {
    const node = document.createElement(tag);
    if (style) node.className = 'adv-' + style;
    if (text) node.textContent = text;
    return node;
  }
  function button(label, action, style = 'chip') {
    const node = element('button', style, label);
    node.type = 'button';
    node.addEventListener('click', action);
    return node;
  }
  function group(label) {
    const row = element('div', 'row');
    row.role = 'group';
    row.setAttribute('aria-label', label);
    return row;
  }

  function guide(panel, search, products, run) {
    const steps = [
      {key:'type', prompt:'Chọn từng bước', choices:kinds.map(([name]) => name)},
      {key:'budget', prompt:'Bạn muốn chi tối đa bao nhiêu?', choices:[3,5,7,10,15].map(n => n + ' triệu')},
      {key:'joint', prompt:'Bạn cần ren nào?', choices:knownOptions(
        [...products.filter(p => p.jointVerified === true).map(p => p.joint), ...jointNames.slice(0, 5)], jointName)},
      {key:'material', prompt:'Bạn thích ngọn chất liệu nào?', choices:['Gỗ','Carbon']}
    ];
    const selected = {};
    const history = [];
    function back() {
      const index = history.pop();
      delete selected[steps[index].key];
      show(index);
    }
    function show(i) {
      const isShaft = selected.type === 'Ngọn';
      if (i === 2 && !isShaft && selected.type !== 'Chuôi') i = steps.length;
      if (i === 3 && !isShaft) i = steps.length;
      search.value = Object.values(selected).filter(Boolean).join(', ');
      if (i === steps.length) {
        const label = history.at(-1) === 1 ? '← Đổi ngân sách' : '← Sửa lựa chọn';
        run(button(label,back));
        return;
      }
      const step = steps[i];
      const prompt = element('h3', 'title', step.prompt);
      const options = group(step.prompt);
      function choose(choice) {
        selected[step.key] = choice;
        history.push(i);
        show(i+1);
      }
      for (const option of step.choices) options.append(button(option, () => choose(option)));
      if (i !== 0) options.append(button(i === 2 ? 'Chưa rõ ren' : 'Bỏ qua', () => choose('')));
      panel.replaceChildren(prompt, options);
      if (i > 0) panel.prepend(element('p','terms',search.value));
      if (i === 0 || i === 2) {
        const help = element('details','help');
        help.append(element('summary','',i === 0 ? 'Nên chọn chuôi, ngọn hay nguyên bộ?' : 'Cách kiểm tra ren'));
        if (i === 0) {
          help.append(element('p','note','Nguyên bộ gồm chuôi cầm và ngọn tiếp xúc bi. Muốn giữ ngọn hiện tại, chọn chuôi. Muốn giữ chuôi, chọn ngọn.'));
        }
        help.append(element('p','note','Kiểm tra tên ren trên thông số cây đang dùng và đối chiếu đúng phiên bản. Chưa rõ ren, chụp cận hai mặt khớp nối để LC xem trước khi lắp.'));
        panel.append(help);
      }
      if (history.length) panel.append(button('← Quay lại', back, 'text'));
    }
    show(0);
  }

  function resultCard(item, options, ask) {
    const article = element('article','result');
    const open = () => options.openProduct(item.code);
    const picture = button('',open,'cover');
    picture.setAttribute('aria-label','Xem #' + item.code);
    picture.tabIndex = -1;
    const src = thumbUrl(item.thumb, options.imageUrl);
    if (src) {
      const image = element('img');
      image.alt = '';
      image.src = src;
      image.addEventListener('error', () => { picture.hidden = true; }, {once:true});
      picture.append(image);
    } else picture.hidden = true;
    const body = element('div','body');
    const name = button(item.name + ' · #' + item.code, open, 'name');
    const price = element('strong','price',money(item.price));
    body.append(name,price);
    if (item.facts.length) body.append(element('p','facts',item.facts.join(' · ')));
    if (item.saving) body.append(element('p','saving',item.saving));
    if (item.caveats.length) body.append(element('p','note',item.caveats.join(' · ')));
    const actions = group('Lựa chọn cho #' + item.code);
    actions.append(button('Xem chi tiết',open,'text'), button('Hỏi LC',() => ask('inquiry', item.code),'text'));
    body.append(actions);
    article.append(picture, body);
    return article;
  }

  function render(panel, options, query, advice, restart, photoNote, editStep) {
    const {criteria, results, notices, terms, unclear} = advice;
    const ask = (kind, code = '') => {
      const message = query || 'Mình cần tư vấn chọn cơ theo ảnh.';
      options.request(kind, {code, message, budget:criteria.max || undefined});
    };
    const heading = results.length ? 'Gợi ý cho bạn' : unclear ? 'Bạn thử nói rõ hơn nhé' : 'Chưa tìm thấy mẫu phù hợp';
    const head = element('div','head');
    head.append(element('h3','title',heading), button('Chọn lại từ đầu',restart,'text'));
    panel.replaceChildren(head);
    if (terms.length) panel.append(element('p','terms',terms.join(' · ')));
    if (editStep) panel.append(editStep);
    if (photoNote) panel.append(element('p','note',photoNote));
    if (notices.length) panel.append(element('p','note',notices.join(' ')));
    if (!results.length) {
      const text = unclear ? 'Thử nhập hãng, mã cây hoặc mức giá. Ví dụ “Chuôi Peri dưới 7 triệu”.'
        : 'Bạn có thể đổi tiêu chí hoặc nhờ LC tìm và báo khi có hàng.';
      panel.append(element('p','explain',text));
      panel.append(button(unclear ? 'Nhờ LC tư vấn' : 'Đặt tìm theo yêu cầu',
        () => ask(unclear ? 'inquiry' : 'hunt'), 'primary'));
      return;
    }
    if (results.length > 1) {
      panel.append(button('So sánh ' + results.length + ' mẫu',() => options.compare(results.map(p => p.code)),'chip'));
    }
    for (const item of results) panel.append(resultCard(item, options, ask));
    panel.append(button('Nhờ LC tìm thêm mẫu khác', () => ask('hunt'), 'text'));
  }

  function mount(container, options) {
    const products = inStock(options.products || [], options.held);
    const widget = element('div');
    widget.className = 'lc-advisor';
    const form = element('form','form');
    const label = element('label','label','Bạn đang tìm cây cơ thế nào?');
    const search = element('textarea','search');
    search.rows = 2;
    search.maxLength = 400;
    search.placeholder = 'Ví dụ, mình cần chuôi Peri ren Radial, tầm 7 triệu';
    search.value = String(options.initialQuery || '').trim().slice(0,400);
    search.enterKeyHint = 'search';
    label.append(search);
    const upload = element('input');
    upload.type = 'file';
    upload.accept = 'image/jpeg,image/png,image/webp';
    upload.hidden = true;
    const picker = button('Tìm bằng ảnh', () => upload.click(), 'chip');
    const submit = element('button','primary','Xem gợi ý');
    submit.type = 'submit';
    const actions = group('Cách tìm');
    actions.append(picker, submit);
    const sample = element('div','sample');
    const hint = element('p','note','So màu và họa tiết ngay trên máy. Ảnh bạn chọn được giữ riêng.');
    const panel = element('div','panel');
    panel.setAttribute('aria-live','polite');
    form.append(label, sample, actions, hint, upload);
    widget.append(form,panel);
    container.replaceChildren(widget);
    const cache = new Map();
    let selected = null;
    let task;
    const stop = () => task?.abort();

    function clearPhoto() {
      stop();
      selected = null;
      sample.replaceChildren();
      picker.textContent = 'Tìm bằng ảnh';
      hint.hidden = false;
    }

    function restart() {
      clearPhoto();
      guide(panel, search, products, run);
    }

    function editing() {
      stop();
      panel.replaceChildren(button('Chọn từng bước', restart, 'text'));
    }

    async function run(editStep) {
      stop();
      const query = search.value.trim();
      if (!query && !selected) return restart();
      if (!selected) return render(panel, options, query, recommend(products,query), restart, null, editStep);
      task = new AbortController();
      const {signal} = task;
      const active = () => !signal.aborted && widget.isConnected;
      const progress = element('p','note','Đang đọc ảnh…');
      panel.replaceChildren(progress);
      const src = URL.createObjectURL(selected);
      try {
        const canvas = element('canvas');
        const pixels = await readImage(src, signal, canvas);
        if (!active()) return;
        sample.replaceChildren(canvas,button('Bỏ ảnh', () => {
          clearPhoto();
          run();
        },'text'));
        const criteria = parseQuery(query,products);
        const candidates = products.map(p => matchProduct(p, criteria, true)).filter(p => p?.thumb);
        const distances = await compareImages({
          sample:pixels, candidates, imageUrl:options.imageUrl, active, signal, cache,
          progress:count => { progress.textContent = 'Đã so ' + count + '/' + candidates.length + ' ảnh bìa…'; }
        });
        if (!active()) return;
        const note = distances.size ? 'Đã so ' + distances.size + ' ảnh bìa. Nền và ánh sáng có thể làm lệch kết quả.'
          : candidates.length ? 'Chưa tải được ảnh bìa. Bạn thử lại khi có mạng nhé.' : '';
        render(panel, options, query, recommend(products, query, {distances}), restart, note);
      } catch {
        if (active()) {
          clearPhoto();
          panel.replaceChildren(element('p','note','Không đọc được ảnh. Chọn ảnh JPG, PNG hoặc WebP khác nhé.'));
        }
      } finally {
        URL.revokeObjectURL(src);
      }
    }

    upload.addEventListener('change', () => {
      const file = upload.files[0];
      upload.value = '';
      if (!file) return;
      clearPhoto();
      if (file.size > 10*1024*1024 || !/^image\/(?:jpeg|png|webp)$/.test(file.type)) {
        panel.replaceChildren(element('p','note','Chọn ảnh JPG, PNG hoặc WebP tối đa 10 MB.'));
        return;
      }
      selected = file;
      picker.textContent = 'Đổi ảnh';
      hint.hidden = true;
      run();
    });
    search.addEventListener('input', editing);
    search.addEventListener('keydown', event => {
      if (!event.isComposing && event.key === 'Enter' && !event.shiftKey) {
        event.preventDefault();
        run();
      }
    });
    form.addEventListener('submit',event => {
      event.preventDefault();
      run();
    });
    run();
    return stop;
  }

  if (typeof module === 'object' && module.exports) {
    module.exports = {budgetOf, parseQuery, recommend, signature, distance};
  } else {
    root.LCAdvisor = {mount};
  }
})(globalThis);
