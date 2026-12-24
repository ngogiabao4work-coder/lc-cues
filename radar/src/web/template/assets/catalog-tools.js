'use strict';

// Các phép lọc chạy trên danh mục công khai, dùng chung cho trình duyệt và test Node.
(function (root) {
  const names = ['Chuôi', 'Ngọn', 'Nguyên bộ', 'Phá', 'Nhảy', 'Bao'];
  const fold = text => String(text || '').normalize('NFD').replace(/[\u0300-\u036f]/g,'')
    .toLowerCase().replaceAll('đ','d').replace(/[^\p{L}\d]+/gu,' ').trim();
  const joint = text => fold(text).replaceAll(' ', '');
  const money = amount => amount > 0 ? Number(amount).toLocaleString('vi-VN') + ' ₫' : 'Hỏi giá';

  function price(p) {
    if (p.status === 'daban') return 0;
    if (p.displayPrice) return Number(p.displayPrice);
    // Danh mục cũ lưu giá cơ sở trong webPrice.
    const original = Number(p.webPrice);
    if (!(original > 0)) return 0;
    const marked = original * 1.03;
    const rounded = Math.ceil(marked / 100000) * 100000;
    return rounded <= original * 1.05 ? rounded : Math.ceil(marked / 50000) * 50000;
  }

  function categories(p) {
    const type = fold(p.type);
    const list = [];
    if (/chuoi|butt/.test(type)) list.push('Chuôi');
    if (/ngon|shaft|carbon/.test(type)) list.push('Ngọn');
    if (/full|nguyen/.test(type) || p.full) list.push('Nguyên bộ');
    if (/pha|break/.test(type)) list.push('Phá');
    if (/nhay|jump/.test(type)) list.push('Nhảy');
    if (/bao|case|tui/.test(type)) list.push('Bao');
    return list;
  }

  const cache = new WeakMap();
  function index(p) {
    if (!cache.has(p)) {
      const terms = [p.code,p.name,p.type,p.brand,p.material,p.joint,p.tip,p.tipMm,p.size];
      const text = fold(terms.join(' '));
      cache.set(p, {tags:categories(p), brand:fold(p.brand), joint:joint(p.joint), text, compact:text.replaceAll(' ',''), price:price(p)});
    }
    return cache.get(p);
  }

  function lookup(list, {query='',category='',brand='',pin='',min=0,max=0,sort='new',ready=false}, held=new Set()) {
    const words = fold(query).split(' ').filter(Boolean);
    const brandKey = fold(brand), pinKey = joint(pin);
    const filtered = list.filter(p => {
      const row = index(p);
      if (category && !row.tags.includes(category)) return false;
      if (brand && row.brand !== brandKey) return false;
      if (pin && (!p.jointVerified || row.joint !== pinKey)) return false;
      if (ready && held.has(p.code)) return false;
      if ((min || max) && (!row.price || row.price < min || (max && row.price > max))) return false;
      if (/^#K?\d+$/i.test(query.trim())) {
        const wanted = query.trim().slice(1).toUpperCase();
        return p.code === wanted || Number(p.code) === Number(wanted);
      }
      return words.every(word => row.text.includes(word) || (word.length > 2 && row.compact.includes(word)));
    });
    return filtered.sort((a,b) => {
      const x = index(a).price, y = index(b).price;
      if (sort === 'low' || sort === 'high') {
        if (!x || !y) return Number(!x) - Number(!y);
        return sort === 'low' ? x - y : y - x;
      }
      if (sort === 'condition') return (b.condition || 0) - (a.condition || 0);
      return (b.updatedAt || 0) - (a.updatedAt || 0) || b.code.localeCompare(a.code,'en',{numeric:true});
    });
  }

  function featured(list, showcase, held) {
    if (showcase?.show === false) return [];
    const live = list.filter(p => p.photos?.length && !held.has(p.code));
    const chosen = (showcase?.codes || []).map(code => live.find(p => p.code === code)).filter(Boolean);
    if (chosen.length) return chosen;
    // Chưa chọn tay thì ưu tiên nguyên bộ và các cây có ảnh khác nhau.
    const score = p => {
      const tags = index(p).tags;
      const type = tags.includes('Nguyên bộ') ? 20 : tags.includes('Chuôi') ? 10 : 0;
      return type + Math.min(8,p.photos.length) + Number(!!p.condition);
    };
    const seen = new Set();
    return live.sort((a,b) => score(b) - score(a)).filter(p => {
      const key = p.photos[0].src || p.photos[0].thumb;
      if (seen.has(key)) return false;
      seen.add(key);
      return true;
    }).slice(0,3);
  }

  function related(target, list, held) {
    const base = index(target);
    const score = p => {
      const row = index(p);
      let value = row.tags.some(t => base.tags.includes(t)) ? 7 : 0;
      if (row.brand && row.brand === base.brand) value += 3;
      if (p.jointVerified && target.jointVerified && row.joint && row.joint === base.joint) value += 2;
      if (row.price && base.price) value += 1 - Math.abs(row.price-base.price) / Math.max(row.price,base.price);
      return value;
    };
    return list.filter(p => p.code !== target.code && !held.has(p.code))
      .map(p => ({p, rank:score(p)}))
      .sort((a,b) => b.rank - a.rank).slice(0,4).map(entry => entry.p);
  }

  function unclearBundle(p) {
    return fold(p.type) === 'nguyen bo' && /^chuoi /.test(fold(p.name)) && !p.full;
  }

  function facts(p) {
    const tags = index(p).tags;
    const rows = [['Loại',p.type],['Hãng',p.brand]];
    if (tags.includes('Bao')) rows.push(['Kích cỡ',p.size]);
    else {
      rows.push(['Ren',p.joint && (p.jointVerified ? p.joint : p.joint + ' · Cần kiểm tra')]);
      if (p.spa != null) rows.push(['Spa',p.spa ? 'Đã spa' : 'Chưa spa']);
      if (p.tipMm || tags.includes('Ngọn')) rows.push(['Đường kính tẩy',p.tipMm && p.tipMm + ' mm']);
      if (p.tip || !tags.includes('Chuôi')) rows.push(['Đầu tẩy',p.tip]);
      if (p.material || tags.includes('Ngọn')) rows.push(['Chất liệu',p.material]);
    }
    rows.push(['Tình trạng',p.condition && p.condition + '%']);
    return rows;
  }

  function priceLabel(product) {
    if (product.status !== 'ban') return 'Đã bán';
    return product.displayPrice > 0 ? product.displayPrice.toLocaleString('vi-VN') + 'đ' : 'Hỏi giá';
  }

  // HTML dựng sẵn và thao tác đổi cây trong cùng trang dùng chung dữ liệu công khai.
  function shareDetails(p, revision, seo = {}) {
    const base = 'https://lccues.com';
    const url = p ? base + '/p/' + p.code + '/' : base + '/';
    const title = p ? p.name + ' · #' + p.code + ' · LC Cues' : seo.title || 'LC Cues · Một cây gậy. Một chất riêng.';
    const description = p
      ? [p.type,p.brand,p.condition ? p.condition+'%' : 'Hỏi em',priceLabel(p),p.held && 'Đang giữ'].filter(Boolean).join(' · ')
      : seo.description || 'Ảnh thật từng cây. Tìm cơ, lên đời và ký gửi.';
    const image = p
      ? base+'/assets/og/'+p.code+'.jpg'+(revision ? '?v='+encodeURIComponent(revision) : '')
      : base+'/assets/img/og-cover.jpg';
    const alt = p ? p.name+' · #'+p.code+' · '+priceLabel(p) : title;
    const tags = {
      description, 'og:type':p ? 'product' : 'website', 'og:site_name':'LC Cues', 'og:locale':'vi_VN',
      'og:title':title, 'og:description':description, 'og:url':url, 'og:image':image,
      'og:image:secure_url':image, 'og:image:type':'image/jpeg', 'og:image:alt':alt,
      'twitter:card':'summary_large_image', 'twitter:title':title, 'twitter:description':description,
      'twitter:image':image, 'twitter:image:alt':alt
    };
    if (!p) return {title,url,tags};
    tags['og:image:width'] = '1200';
    tags['og:image:height'] = '630';
    const available = p.status === 'ban';
    const cover = p.photos?.[0]?.src;
    const structured = {
      '@context':'https://schema.org','@type':'Product',name:p.name,sku:p.code,description,
      image:cover ? base+cover : image,
      offers:{'@type':'Offer',url,priceCurrency:'VND',
        availability:'https://schema.org/'+(!available ? 'SoldOut' : p.held ? 'LimitedAvailability' : 'InStock'),
        ...(available && p.displayPrice > 0 ? {price:p.displayPrice} : {})}
    };
    return {title,url,tags,structured};
  }

  const api = {unclearBundle,shareDetails,priceLabel,fold,joint,names,categories,lookup,featured,related,facts,price,money};
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  else root.LCCatalog = api;
})(globalThis);
