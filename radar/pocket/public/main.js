import {$,main,panel,state,icon,html,api,date,flash,working} from '/common.js';
import {inquiry} from '/request.js';
import {choose} from '/find.js';
import {intake} from '/intake.js';
import {desk,lead,quick,pair} from '/desk.js';
import {issue,record,profile} from '/cards.js';

const pages={chon:'Chọn cơ',gui:'Gửi cơ',pocket:'LC Pocket',phieu:'Chi tiết yêu cầu',nhanh:'Ghi nhanh',
  lap:'Lập hóa đơn',hoadon:'Hóa đơn',cay:'Hồ sơ cây',kho:'Kho',hoso:'Hồ sơ',web:'Hộp thư web'};
const ownerRoutes=['pocket','phieu','nhanh','lap','hoadon','kho','hoso','web'];
let generation=0;
function frame(route){
  const {owner,demo,wifi,local,asOf}=state.context;
  const privateMode=ownerRoutes.includes(route);
  document.title=(pages[route]||'LC Pocket')+' · LC Cues';
  const link=(id,label)=>`<a href="#${id}" ${route===id?'aria-current="page"':''}>${label}</a>`;
  $('#bar').innerHTML=`<a class="brand" href="#chon" aria-label="LC Cues"><img src="/logo.webp" alt="LC Cues"></a>
    <nav>${link('chon','Chọn cơ')} ${link('gui','Gửi cơ')}</nav>
    ${owner&&route!=='cay'?`<a class="pocket-link ${privateMode?'on':''}" href="#pocket">${icon('pocket')}Pocket</a>`:''}`;
  $('#end').innerHTML=`<span>${demo?'Bản thử · Dùng thông tin mẫu':'LC Cues · Lưu trên máy'}${route==='cay'?'':' · Kho ngày '+date(asOf)}</span>
    ${privateMode&&owner?`<div class="line">${wifi&&local&&['pocket','kho','hoso'].includes(route)?'<button id="pair" class="textlink">Kết nối iPhone</button>':''}
      <button id="exit" class="textlink">Đăng xuất</button></div>`:''}`;
  if($('#pair'))$('#pair').onclick=e=>working($('#end'),e.currentTarget,pair);
  if($('#exit'))$('#exit').onclick=e=>working($('#end'),e.currentTarget,async()=>{
    await api('logout',{});
    location.replace('/#chon');
    location.reload();
  });
}
async function navigate(){
  const current=++generation;
  const valid=()=>current===generation;
  if(panel.open)panel.close();
  panel.replaceChildren();
  let [route,id]=location.hash.slice(1).split('/');
  if(route==='main')route='chon';
  // Keep the lookup key out of the address Chrome uses for its PDF footer.
  if(route==='cay'){
    if(id)history.replaceState({profile:id},'','/#cay');
    else id=history.state?.profile;
  }
  if(!route)route='chon';
  main.innerHTML='<p role="status" class="notice">Đang tải…</p>';
  main.removeAttribute('class');
  main.className='wrap';
  window.scrollTo(0,0);
  try {
    if(route==='login'){
      history.replaceState(null,'','/#pocket');
      await api('login',{key:id});
      route='pocket';
      id='';
    }
    if(!Object.hasOwn(pages,route))route='chon';
    const ctx=await api('context');
    if(!valid())return;
    state.context=ctx;
    state.route=route;
    frame(route);
    if(ownerRoutes.includes(route)&&!ctx.owner){
      main.innerHTML=`<section class="narrow stack"><h1>Mở LC Pocket</h1><p>${ctx.wifi?'Trên máy tính, chọn Kết nối iPhone trong Pocket và quét mã mới.':'Mở lại LC Pocket từ Bán hàng trong Radar. Với bản độc lập, nhấn Enter tại cửa sổ Pocket trên máy tính.'}</p><a class="btn primary" href="#chon">Về trang chọn cơ</a></section>`;
      return;
    }
    if(['chon','gui','kho','lap','phieu'].includes(route)){
      const catalog=await api('catalog');
      if(!valid())return;
      state.context.cached=catalog.cached;
      state.products=catalog.cached&&route!=='kho'?[]:catalog.products;
      state.catalogRevision=catalog.revision;
    }
    if(route==='web'){
      if(!ctx.web)throw Error('Mở bản đồng bộ thử để xem hộp thư web.');
      const {showroom}=await import('/showroom.js');
      if(valid())await showroom(id,valid);
    }
    if(route==='chon')choose(inquiry);
    if(route==='gui')intake(id);
    if(route==='nhanh')quick();
    if(['kho','hoso','pocket'].includes(route))await desk(route,valid);
    if(route==='phieu')await lead(Number(id),valid);
    if(route==='lap')issue(id);
    if(route==='hoadon')await record(Number(id),valid);
    if(route==='cay')await profile(id,valid);
    if(valid())main.focus({preventScroll:true});
  }catch(error){
    if(!valid())return;
    main.innerHTML=`<section class="narrow stack"><h1>${route==='cay'?'Hồ sơ tạm đóng':'Chưa mở được trang'}</h1>
    <p role="alert">${html(error.message)}</p><button class="btn primary" id="retry">Tải lại</button><a href="#chon">Chọn cơ</a></section>`;
    $('#retry').onclick=navigate;
  }
}
window.addEventListener('hashchange',navigate);
window.addEventListener('pageshow',event=>{if(event.persisted)navigate()});
window.addEventListener('offline',()=>flash('Mất kết nối. Giữ trang này để thử lại.'));
document.querySelector('.skip').onclick=e=>{e.preventDefault();main.focus()};
navigate();
