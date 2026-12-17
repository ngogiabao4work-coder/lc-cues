'use strict';
(function(root){
  const calib=typeof module==='object'?require('./fb-frame-calib'):FB_CALIB;
  const layout=sizes=>{
    const n=sizes.length, landscape=([w,h])=>w>h;
    if(n===0)return 'empty';
    if(n===1)return 'single';
    if(n===2)return sizes.every(landscape)?'stack':'pair';
    if(n===4&&sizes.every(([w,h])=>w===h))return 'square';
    if(n>=calib.maxVisible)return 'many';
    return (landscape(sizes[0])?'above':'left')+n;
  };
  const overflow=n=>Math.max(0,n-calib.maxVisible);
  function cut(text,c,maxLine=null){
    const value=c.blankLines==='gộp'?text.replace(/\n{3,}/g,'\n\n'):text;
    const lines=value.split('\n');
    const byLine=maxLine??(c.seeMoreLines&&lines.length>c.seeMoreLines?lines.slice(0,c.seeMoreLines).join('\n').length:value.length);
    const count=c.seeMoreChars===null?value.length:Array.from(value).slice(0,c.seeMoreChars).join('').length;
    const index=Math.min(count,byLine);
    return {visible:value.slice(0,index),hidden:value.slice(index)};
  }
  const late=(hidden,title)=>[/(?:\d+(?:[.,]\d+)?\s*(?:mx?|tr|triệu|xxk|k)|giá\b)/iu.test(hidden)?'Giá nằm sau Xem thêm':'',
    title&&hidden.toLowerCase().includes(title.toLowerCase())?'Tên món nằm sau Xem thêm':''].filter(Boolean);
  if(typeof module==='object'){module.exports={layout,overflow,cut,late};return;}
  const controls=new WeakMap();
  const htmlText=text=>String(text).split(/(https?:\/\/[^\s]+|#[\p{L}\p{N}_]+)/gu).map((part,i)=>i%2?'<span class="fb-link">'+esc(part)+'</span>':esc(part)).join('');
  function moreLimit(el,c){
    if(!c.seeMoreLines||!el.offsetWidth)return null;
    const node=el.firstChild;
    if(!node||node.nodeType!==3)return null;
    const range=document.createRange();
    const fits=end=>{range.setStart(node,0);range.setEnd(node,end);return range.getBoundingClientRect().height<=c.seeMoreLines*c.lineHeight;};
    let l=0,r=node.length;
    while(l<r){const mid=Math.ceil((l+r)/2);if(fits(mid))l=mid;else r=mid-1;}
    return l;
  }
  function zoom(images,start){
    let i=start;
    const d=document.createElement('dialog');d.className='fb-lightbox';
    d.innerHTML='<div><button type="button" aria-label="Ảnh trước">‹</button><img alt="Ảnh đầy đủ"><button type="button" aria-label="Ảnh kế">›</button></div><button type="button">Đóng</button>';
    const [prev,next,close]=d.querySelectorAll('button');
    const show=k=>{i=(k+images.length)%images.length;d.querySelector('img').src=images[i];};
    prev.hidden=next.hidden=images.length<2;
    prev.onclick=()=>show(i-1);next.onclick=()=>show(i+1);
    d.onkeydown=e=>{if(e.key==='ArrowRight')next.click();if(e.key==='ArrowLeft')prev.click();};
    close.onclick=()=>d.close();d.onclose=()=>d.remove();document.body.append(d);show(i);d.showModal();
  }
  function photos(box,images,c){
    const visible=images.slice(0,calib.maxVisible);
    if(!visible.length)return;
    box.innerHTML=visible.map((url,i)=>'<button type="button" aria-label="Xem ảnh '+(i+1)+'"><img alt="" src="'+esc(url)+'">'+(i===calib.maxVisible-1&&overflow(images.length)?'<strong>+'+overflow(images.length)+'</strong>':'')+'</button>').join('');
    Array.from(box.children).forEach((btn,i)=>btn.onclick=()=>zoom(images,i));
    const imgs=Array.from(box.querySelectorAll('img'));
    function setLayout(){
      const sizes=imgs.map(im=>[im.naturalWidth||1,im.naturalHeight||1]);
      box.dataset.style=layout(sizes);
      if(sizes.length===1)box.style.aspectRatio=String(Math.max(sizes[0][0]/sizes[0][1],c.onePortraitMax));
    }
    setLayout();for(const img of imgs)img.onload=setLayout;
  }
  const opt=(id,label,selected)=>'<option value="'+esc(id)+'"'+(String(id)===String(selected)?' selected':'')+'>'+esc(label)+'</option>';
  function init(el,source,initial={}){
    controls.get(el)?.destroy();
    let state={device:'desktop',dark:false,more:false,ups:false,seed:1,acc:'',gid:'',...initial},data,seq=0,timer,closed=false;
    el.classList.add('fb-host');
    const panel=document.createElement('div');
    panel.className='fb-pane';el.replaceChildren(panel);
    const refresh=(delay=0)=>{clearTimeout(timer);const token=++seq;timer=setTimeout(async()=>{
      if(closed||!el.isConnected)return;
      try{
        const b=source();
        if(!b)return;
        const acc=state.acc||b.acc;
        const result=await api('/api/post/fb-preview','POST',{...b,acc,gid:state.gid||b.gid,seed:state.seed},true);
        if(token!==seq||closed||!el.isConnected)return;
        state.acc=acc; state.gid=result.gid;data=result;draw();
      }catch(e){if(token===seq&&!closed)panel.innerHTML='<div role="status" class="fb-error">'+esc(e.message)+'</div>';}
    },delay);};
    function expand(){
      if(panel.parentElement!==el)return;
      const d=document.createElement('dialog');d.className='fb-expand';
      document.body.append(d);d.append(panel);
      d.onclose=()=>{el.append(panel);d.remove();draw();};
      d.showModal();draw();
    }
    function draw(){
      if(!data||closed)return;
      const r=data,c=calib[state.device],big=panel.parentElement!==el;
      el.dataset.caption=r.text;
      panel.dataset.theme=state.dark?'dark':'light';
      panel.style.cssText='--fb-width:'+c.width+'px;--fb-text:'+c.fontSize+'px;--fb-line:'+c.lineHeight+'px;--fb-gap:'+c.imgGap+'px;--fb-pad:'+calib.padding+'px;--fb-avatar:'+calib.avatar+'px;--fb-ratio:'+calib.tileRatio+';--fb-lead:'+calib.leadRatio+'fr';
      const accounts=PO?.settings?.accs||[];
      const avatar=r.avatar?'<img class="fb-face" alt="" src="'+esc(r.avatar)+'">':'<span class="fb-face">'+esc(r.accName.split(/\s+/).map(x=>x[0]).slice(-2).join(''))+'</span>';
      panel.innerHTML='<div class="fb-tools"><select aria-label="Tài khoản xem trước" data-fb="acc">'+accounts.map(a=>opt(a.id,a.name,state.acc)).join('')+'</select>'+
      '<select aria-label="Nhóm xem trước" data-fb="gid">'+(r.groups.map(g=>opt(g.gid,g.name,state.gid)).join('')||opt('','Chưa chọn nhóm',''))+'</select>'+
      '<select aria-label="Thiết bị xem trước" data-fb="device">'+opt('desktop','Máy tính',state.device)+opt('mobile','Điện thoại',state.device)+'</select>'+
      '<button type="button" data-fb="theme">'+(state.dark?'Sáng':'Tối')+'</button><button type="button" data-fb="expand">'+(big?'Thu nhỏ':'Mở to')+'</button></div>'+
      '<div class="fb-options"><button type="button" data-fb="spin">Đổi bản khác</button><span>Bản '+((state.seed-1)%Math.max(1,r.combos)+1)+' / '+r.combos.toLocaleString('vi-VN')+' cách viết</span></div>'+
      '<div class="fb-stage"><article class="fb-card" data-device="'+state.device+'">'+
      '<header>'+avatar+'<div><b>'+esc(r.groupName)+'</b><small>'+esc(r.accName)+' · Vừa xong · '+(/private|kín|riêng/i.test(r.groupPrivacy)?'🔒':'🌐')+'</small></div><span aria-hidden="true">···</span></header>'+
      '<div class="fb-caption"></div><div class="fb-photos"></div>'+
      '<footer><small>0 lượt</small><div class="fb-count"><span>👍 Thích</span><span>💬 Bình luận</span><span>↗ Chia sẻ</span></div>'+
      (r.firstComment?'<div class="fb-comment">'+avatar+'<div><b>'+esc(r.accName)+'</b><br>'+htmlText(r.firstComment)+'</div></div><small>Sẽ bình luận sau 5–20 phút</small>':'')+
      '<details '+(state.ups?'open':'')+'><summary>Xem câu up</summary><b>Thường</b> · '+esc(r.upSamples[0]||'Chưa có câu phù hợp')+'<br><b>Có giá</b> · '+esc(r.upSamples[1]||'Chưa có giá')+'</details></footer></article></div>'+
      '<div class="fb-issues" role="status"></div>';
      const cap=panel.querySelector('.fb-caption');
      const card=panel.querySelector('.fb-card');
      // Giữ nguyên độ rộng xuống dòng ngay cả khi cột xem trước hẹp.
      const stage=panel.querySelector('.fb-stage'),style=getComputedStyle(stage);
      const room=stage.clientWidth-parseFloat(style.paddingLeft)-parseFloat(style.paddingRight);
      if(room>0&&room<c.width)card.style.zoom=String(room/c.width);
      const fresh=cut(r.text,c);
      cap.textContent=fresh.visible+fresh.hidden;
      const split=cut(r.text,c,moreLimit(cap,c));
      cap.innerHTML=htmlText(split.visible+(state.more?split.hidden:''))+(split.hidden?'<button type="button" data-fb="more">'+(state.more?' Thu gọn':'… Xem thêm')+'</button>':'');
      photos(panel.querySelector('.fb-photos'),r.images,c);
      const hints=[...r.issues,...late(split.hidden,r.title)];
      panel.querySelector('.fb-issues').innerHTML=hints.map(h=>'<div class="'+(/giá gõ tay|chưa được điền/i.test(h)?'fb-error':'')+'">'+esc(h)+'</div>').join('')+
        (c.seeMoreLines===null&&c.seeMoreChars===null?'<small>Chưa đo mốc “Xem thêm” trên thiết bị này.</small>':'');
      const det=panel.querySelector('details');det.ontoggle=()=>{state.ups=det.open;};
      panel.querySelectorAll('[data-fb]').forEach(btn=>{
        const k=btn.dataset.fb;
        if(btn.tagName==='SELECT')btn.onchange=()=>{state[k]=btn.value;state.more=false;k==='device'?draw():refresh();};
        else btn.onclick=()=>{
          if(k==='expand')return big?panel.parentElement.close():expand();
          if(k==='spin'){state.seed++;state.more=false;return refresh();}
          if(k==='more')state.more=!state.more;
          else state.dark=!state.dark;
          draw();
        };
      });
    }
    const controller={refresh,edit(acc){if(acc)state.acc=acc;state.more=false;refresh(calib.debounce);},destroy(){closed=true;clearTimeout(timer);if(panel.parentElement?.tagName==='DIALOG')panel.parentElement.close();}};
    controls.set(el,controller);refresh();return controller;
  }
  let editor;
  function editSource(){
    if(!poEd)return null;
    const captions=Object.fromEntries(Object.entries(poEd.captions).map(([a,t])=>[a,CaptionCondition.forPost(a,t)]));
    const images=[...poEd.images];
    if(poPhotoPicker?.folder)for(const box of $$('#pe_photo_list input:checked'))images.push(poPhotoPicker.folder.dir+'/'+box.value);
    return {jobId:poEd.id||undefined,acc:poCapAcc,captions,itemId:$('#pe_item').value,kind:poEd.kind,title:$('#pe_title').value,
      lists:poEd.lists,groupMode:poEd.groupMode,images,wm:poEd.wm,extraPrices:captionPrices.get(),ignoredPrices:poEd.ignoredPrices,...poCmtPayload()};
  }
  function editorOpen(){editor=init($('#pe_fb'),editSource);}
  function edit(acc){editor?.edit(acc);}
  function avatars(){
    const box=$('#fb_avatars'),accs=PO.settings.accs;
    box.innerHTML=accs.map(a=>'<label>'+esc(a.name)+'<input type="file" accept="image/jpeg,image/png,image/webp" aria-label="Ảnh đại diện '+esc(a.name)+'"></label>').join('');
    Array.from(box.querySelectorAll('input')).forEach((input,i)=>input.onchange=async()=>{
      const f=input.files[0];if(!f)return;
      if(f.size>2097152)return flash('Ảnh tối đa 2 MB');
      const reader=new FileReader();
      reader.onload=async()=>{try{await api('/api/post/fb-avatar','POST',{acc:accs[i].id,data:reader.result},true);flash('Đã lưu ảnh đại diện trên máy');}catch(e){flash(e.message);}};
      reader.readAsDataURL(f);
    });
  }
  document.addEventListener('input',e=>{
    if(e.target.closest('#pe_logo,#pe_lists,#pe_title,#pe_item,#pe_acc'))edit();
  });
  document.addEventListener('click',e=>{if(e.target.closest('#pe_logo button'))edit();});
  root.fbFrame={init,editorOpen,edit,avatars};
})(globalThis);
