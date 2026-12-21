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

  function line(template,member,item,detail=false) {
    const exact = member.showPrice===false ? '' : price.exactLabel(item.price);
    const mx = exact ? price.priceMx(item.price) : '';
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

  const api = {standard,presets,check,line};
  if (typeof module==='object') module.exports=api;
  else window.tongCaption=api;
})();
