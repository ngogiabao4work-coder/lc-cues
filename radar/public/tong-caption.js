'use strict';
(() => {
  const price = typeof module==='object' ? require('./price-labels') : window.priceLabels;
  const standard = '{số}. {tên}{ · {giá mx}}{ — {ghi chú}}';
  const presets = [
    ['Tên · giá — ghi chú',standard],
    ['Tên · giá','{số}. {tên}{ · {giá mx}}'],
    ['Tên — ghi chú · giá','{số}. {tên}{ — {ghi chú}}{ · {giá mx}}'],
    ['Mỗi phần một dòng','#{số} {tên}{\n   {ghi chú}}{\n   Giá: {giá mx}}']
  ];
  const slot = /\{(số|tên|giá mx|giá|ghi chú)\}/gu;
  const optional = /\{([^{}]*)\{(giá mx|giá|ghi chú)\}([^{}]*)\}/gu;

  function check(template) {
    if (typeof template !== 'string' || !template.includes('{số}') || !template.includes('{tên}'))
      return 'Mẫu dòng cần có {số} và {tên}.';
    if (template.length>400) return 'Mẫu dòng tối đa 400 ký tự.';
    const plain = template.replace(optional,'$1$3').replace(slot,'');
    if (/[{}|]/.test(plain)) return 'Chỉ dùng {số}, {tên}, {giá}, {giá mx} và {ghi chú} trong mẫu dòng.';
    return '';
  }

  /* Dòng riêng của một món: chữ tự do, chỉ giữ các ô tự điền và cách viết {a|b}. */
  function checkLine(text) {
    if (text.length>400) return 'tối đa 400 ký tự';
    return /[{}]/.test(text.replace(slot,'').replace(/\{[^{}]*\|[^{}]*\}/gu,'')) ? 'chỉ dùng ô {số}, {tên}, {giá}, {giá mx}, {ghi chú}' : '';
  }
  /* Dòng theo mẫu viết ra thành chữ để sửa. Số và giá vẫn là ô, vì số đổi theo thứ tự và giá lấy từ Kho lúc đăng. */
  function draft(template,member,item) {
    const hide = member.showPrice===false, note = member.note||'';
    const fill = key => key==='ghi chú' ? note : hide ? '' : '{'+key+'}';
    return (template||standard).replace(optional,(_,before,key,after)=>fill(key) && before+fill(key)+after)
      .replace(/\{(tên|giá mx|giá|ghi chú)\}/gu,(_,key)=>key==='tên' ? member.label||item.name : fill(key))
      .split('\n').filter(row=>row.trim()).join('\n');
  }

  function line(template,member,item,detail=false,style=0) {
    if (member.line) { template = member.line; member = {...member,showPrice:true}; }
    const exact = member.showPrice===false ? '' : price.exactLabel(item.price);
    const mx = exact ? price.priceAs(item.price,style) : '';
    const fields = {'số':member.n,'tên':member.label||item.name,'ghi chú':member.note||'',
      'giá':exact,'giá mx':detail?exact:mx};
    // Chỉ thay ô trong mẫu. Giữ nguyên ngoặc spintax của giá và nội dung người bán.
    const pattern = (template||standard).replace(optional,(_,before,key,after)=>
      fields[key] ? before+'{'+key+'}'+after : '');
    return pattern.split('\n').map(row=>{
      const clean = row.replace(/[ \t]*(?:[·—–,-]\s*)?(?:Giá:\s*)?\{(giá mx|giá|ghi chú)\}/gu,
        (all,key)=>fields[key]?all:'');
      return clean.replace(slot,(_,key)=>fields[key]??'');
    }).filter(row=>row.trim()).join('\n');
  }

  const api = {standard,presets,check,checkLine,draft,line};
  if (typeof module==='object') module.exports=api;
  else window.tongCaption=api;
})();
