'use strict';

// Túi cơ tự khai trên thiết bị. Mã cũ chỉ để tham khảo, không dùng nó xác nhận người mua.
window.LCAftercare = (() => {
  const key = 'lc.shop.bag.v1';
  const {categories, joint, money, price} = window.LCCatalog;
  const types = ['Nguyên bộ','Chuôi','Ngọn','Phá','Nhảy','Bao','Khác'];
  const today = () => new Date().toLocaleDateString('sv-SE',{timeZone:'Asia/Ho_Chi_Minh'});
  const dateLabel = date => date.split('-').reverse().join('/');
  const codePattern = /^K?\d{1,9}$/;
  const guides = [
    ['Trước khi đổi ngọn', 'Kiểm tra tên và phiên bản ren trên cả chuôi lẫn ngọn. Nếu chưa chắc, chụp cận hai phía khớp nối để Long đối chiếu.'],
    ['Sau buổi chơi', 'Lau khô tay cầm và thân cơ bằng khăn mềm. Xem hướng dẫn của hãng trước khi dùng dung dịch trên gỗ, carbon hoặc tay quấn.'],
    ['Khi muốn lên đời', 'Chụp toàn thân, khớp ren, đầu tẩy và từng vết trầy dưới ánh sáng rõ. Cho Long biết bạn muốn giữ lại phần nào và mức tiền bù mong muốn.']
  ];
  function node(tag, text, cls) {
    const el = document.createElement(tag);
    if (text) el.textContent = text;
    if (cls) el.className = 'lc-bag-' + cls;
    return el;
  }
  function action(text, run, cls = 'button') {
    const el = node('button',text,cls);
    el.type = 'button';
    el.onclick = run;
    return el;
  }
  function row() { return node('div','','row'); }
  function clean(value, limit) {
    if (typeof value !== 'string') return '';
    const text = value.trim();
    if (text.length > limit || /[<>@]|\w+:\/\/|(?:\d[\s.-]*){9}|(?:ntn_|secret_|sk-)[\w-]+|[\w-]{32,}/i.test(text)) return '';
    return text;
  }
  function iso(value) {
    if (!/^\d{4}-\d\d-\d\d$/.test(value) || !Number.isFinite(Date.parse(value))) return '';
    return new Date(value).toISOString().startsWith(value) ? value : '';
  }
  function measurement(value, max) {
    const number = Number(value);
    return number > 0 && number <= max ? number : null;
  }
  function fields(source) {
    const pin = clean(source.joint,40);
    return {
      code:codePattern.test(source.code) ? source.code : '',
      model:clean(source.model,100),
      type:types.includes(source.type) ? source.type : 'Khác',
      joint:pin, verified:Boolean(pin && source.verified === true),
      tipMm:measurement(source.tipMm,30), weightG:measurement(source.weightG,5000),
      bought:iso(source.bought), last:iso(source.last), next:iso(source.next)
    };
  }
  function fromCatalog(p) {
    const tags = categories(p);
    return fields({
      code:p.code, model:p.name, type:tags.includes('Nguyên bộ') ? 'Nguyên bộ' : tags[0],
      joint:p.jointVerified === true ? p.joint : '', verified:p.jointVerified,
      tipMm:p.tipMm, weightG:p.profile?.weightG
    });
  }
  function pinKey(value) {
    return joint(value.replace(/\bWavy[ -]?II\b/i,'Wavy 2').replace(/(\d+\/\d+)\s*[×-]\s*(\d+)/,'$1x$2'));
  }
  function specifications(item) {
    return [item.type, item.code && '#' + item.code,
      item.joint && ('Ren ' + item.joint + (item.verified ? '' : ' (chưa kiểm tra)')),
      item.tipMm && item.tipMm + ' mm', item.weightG && item.weightG + ' g'
    ].filter(Boolean).join(' · ');
  }

  function mount(container, options) {
    const root = node('div');
    root.className = 'lc-bag';
    container.replaceChildren(root);
    let items, previous;

    function start() {
      try {
        previous = localStorage.getItem(key);
        const list = previous === null ? [] : JSON.parse(previous);
        if (!Array.isArray(list)) throw Error();
        items = list.map(fields);
        if (items.some(item => !item.model)) throw Error();
      } catch {
        root.replaceChildren(node('p','Chưa đọc được túi cơ. Kiểm tra quyền lưu dữ liệu của trang rồi mở lại.'));
        return;
      }
      if (!options.product) return render();
      const seed = fromCatalog(options.product);
      const index = items.findIndex(item => item.code && item.code === seed.code && item.model === seed.model);
      edit(index < 0 ? seed : items[index],index);
    }

    // Chặn việc một hộp thoại cũ lưu đè chỉnh sửa từ thẻ trình duyệt khác.
    function save(list, message) {
      try {
        if (localStorage.getItem(key) !== previous) {
          message.replaceChildren(node('span','Túi cơ đã đổi ở thẻ khác. '),action('Tải lại',start,'link'));
          return;
        }
        const encoded = list.length ? JSON.stringify(list) : null;
        if (list.length) localStorage.setItem(key,encoded);
        else localStorage.removeItem(key);
        previous = encoded;
      } catch {
        message.textContent = 'Chưa lưu được. Kiểm tra quyền và dung lượng của trình duyệt.';
        return;
      }
      items = list;
      render();
    }

    function edit(item, index) {
      const form = node('form');
      const title = node('h3',index === -1 ? 'Thêm vào túi cơ' : 'Sửa thông tin');
      const error = node('p','','error');
      error.setAttribute('role','alert');
      function input(label, name, type, attrs={}) {
        const field = node(type === 'select' ? 'select' : 'input');
        field.name = name;
        if (type === 'select') {
          for (const t of types) field.add(new Option(t,t));
        } else field.type = type;
        Object.assign(field,attrs);
        if (type === 'checkbox') field.checked = item[name];
        else field.value = item[name] || '';
        const wrap = node('label',label);
        if (type === 'checkbox') {
          wrap.className = 'lc-bag-check';
          wrap.prepend(field);
        } else wrap.append(field);
        return wrap;
      }
      const intro = node('p','Chỉ lưu thông số và lịch của bạn trong trình duyệt này. Xóa dữ liệu trang sẽ xóa túi cơ.','note');
      const group = node('div','','fields');
      group.append(
        input('Loại','type','select'),
        input('Ngày mua','bought','date',{max:today()}),
        input('Đầu tẩy (mm)','tipMm','number',{min:0.01,max:30,step:0.01,inputMode:'decimal'}),
        input('Khối lượng (g)','weightG','number',{min:0.1,max:5000,step:0.1,inputMode:'decimal'}),
        input('Lần chăm sóc gần nhất','last','date',{max:today()}),
        input('Lần tiếp theo','next','date')
      );
      const pin = input('Ren','joint','text',{placeholder:'Ví dụ, Wavy II',maxLength:40});
      const confirmPin = input('Tôi đã kiểm tra đúng loại ren','verified','checkbox');
      const submit = node('button','Lưu trên máy này','primary');
      submit.type = 'submit';
      const actions = row();
      actions.append(submit, action('Quay lại', render,'link'));
      form.append(title,intro,
        input('Hãng và dòng cơ' + (item.code ? ' · #' + item.code : ''),'model','text',{required:true,maxLength:100,autocomplete:'off'}),
        pin,confirmPin,group,error,actions);
      root.replaceChildren(form);
      root.closest('dialog')?.scrollTo(0,0);
      const inputs = form.elements;
      function refreshPin() {
        if (!inputs.joint.value.trim()) inputs.verified.checked = false;
        inputs.verified.disabled = !inputs.joint.value.trim();
      }
      refreshPin();
      inputs.joint.oninput = () => { inputs.verified.checked = false; refreshPin(); };
      form.onsubmit = event => {
        event.preventDefault();
        const draft = fields({...Object.fromEntries(new FormData(form)),code:item.code,verified:inputs.verified.checked});
        if (!draft.model || (inputs.joint.value.trim() && !draft.joint)) {
          error.textContent = 'Chỉ điền dòng cơ và thông số. Bỏ số điện thoại, đường dẫn hoặc ký tự đặc biệt.';
          return;
        }
        if (draft.last && draft.next && draft.next <= draft.last) {
          error.textContent = 'Chọn lần tiếp theo sau ngày chăm sóc gần nhất.';
          return;
        }
        if (draft.bought && draft.next && draft.next < draft.bought) {
          error.textContent = 'Ngày chăm sóc tiếp theo cần từ ngày mua trở đi.';
          return;
        }
        const list = [...items];
        if (index === -1) list.unshift(draft);
        else list[index] = draft;
        save(list,error);
      };
    }

    function suggestions(item,type,area) {
      area.replaceChildren(node('h4','Tìm ' + type.toLowerCase()));
      const held = new Set(options.held);
      const key = pinKey(item.joint);
      const verified = item.verified && key;
      const products = verified ? options.products.filter(p => p.status === 'ban' && !held.has(p.code)
        && p.code !== item.code && p.jointVerified === true && p.joint && pinKey(p.joint) === key
        && !categories(p).includes('Nguyên bộ') && categories(p).includes(type)) : [];
      if (!verified) {
        area.append(node('p','Mở Sửa để xác nhận loại ren trước khi lọc, hoặc gửi ảnh hai phía khớp nối cho Long.','note'));
      } else if (!products.length) {
        area.append(node('p','Kho chưa có ' + type.toLowerCase() + ' trống đã xác nhận ren ' + item.joint + '.','note'));
      } else {
        area.append(node('p','Cùng thông số ren ' + item.joint + '. Hãy đối chiếu khớp nối với Long trước khi lắp.','note'));
        for (const p of products) {
          const link = action('',()=>options.openProduct(p.code),'match');
          link.append(node('span',p.name + ' · #' + p.code),node('b',money(price(p))));
          area.append(link);
        }
      }
      const message = 'Mình muốn tìm ' + type.toLowerCase() + ' cho ' + item.model + ' · ' + specifications(item) + '.';
      area.append(action('Nhờ Long tìm',()=>options.request('hunt',{code:'',message}),'link'));
    }

    function card(item,index) {
      const block = node('article');
      block.append(node('h3',item.model),node('p',specifications(item),'note'));
      const dates = [item.bought && 'Mua ngày ' + dateLabel(item.bought),item.last && 'Đã chăm sóc ' + dateLabel(item.last)];
      if (dates.some(Boolean)) block.append(node('p',dates.filter(Boolean).join(' · '),'note'));
      const error = node('p','','error');
      error.setAttribute('role','alert');
      if (item.next) {
        const due = item.next <= today();
        const reminder = row();
        reminder.append(node('span',(due ? 'Đến hạn chăm sóc · ' : 'Chăm sóc tiếp · ') + dateLabel(item.next), due ? 'due' : 'note'));
        if (due) reminder.append(action('Đã chăm sóc hôm nay',()=>{
          const changed = [...items];
          changed[index] = {...item,last:today(),next:''};
          save(changed,error);
        },'link'));
        block.append(reminder);
      }
      const actions = row();
      const area = node('div','','results');
      if (['Chuôi','Ngọn','Nguyên bộ'].includes(item.type)) {
        for (const type of ['Ngọn','Chuôi']) {
          if (item.type !== type) actions.append(action('Tìm ' + type.toLowerCase(),()=>suggestions(item,type,area)));
        }
      }
      const model = item.model;
      const message = 'Cây đang dùng · ' + model + ' · ' + specifications(item);
      for (const [kind,text] of [['trade','Lên đời'],['consign','Ký gửi']]) {
        actions.append(action(text,()=>options.request(kind,{code:'',model,message})));
      }
      actions.append(action('Sửa',()=>edit(item,index),'link'),action('Xóa',()=>{
        const confirm = row();
        confirm.append(node('span','Gỡ cây khỏi túi trên máy này?'),
          action('Xác nhận xóa',()=>save(items.filter((_,i)=>i !== index),error),'link'),
          action('Giữ lại',()=>area.replaceChildren(),'link'));
        area.replaceChildren(confirm);
      },'link'));
      block.append(actions,area,error);
      return block;
    }

    function render() {
      const top = row();
      top.append(action('Thêm cây',()=>edit(fields({type:'Nguyên bộ'}),-1),'primary'),
        node('span','Chỉ lưu trên trình duyệt này.','note'));
      root.replaceChildren(top);
      if (!items.length) root.append(node('p','Thêm cây đang dùng để ghi lịch chăm sóc, tìm chuôi hoặc ngọn cùng ren.'));
      const sorted = items.map((item,index)=>({item,index})).sort((a,b)=>
        (a.item.next || 'z').localeCompare(b.item.next || 'z'));
      for (const {item,index} of sorted) root.append(card(item,index));
      const tips = node('section');
      tips.append(node('h3','Góc chăm cơ'));
      for (const [title,body] of guides) {
        const detail = node('details');
        detail.append(node('summary',title),node('p',body,'note'));
        tips.append(detail);
      }
      root.append(tips);
    }
    start();
  }
  return {mount};
})();
