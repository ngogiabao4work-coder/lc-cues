'use strict';
(() => {
  const {dimensions,geometry,stamp,splitEven,density} = collageLayout;
  const zoomUrl = (photo,w) => photo.thumb.replace(/([?&])w=160\b/,'$1w='+w);

  function zoom(url,title) {
    const dialog = document.createElement('dialog');
    dialog.className='pt-zoom';
    dialog.innerHTML='<button class="btn" type="button">Đóng</button><img>';
    const image=dialog.querySelector('img');
    image.alt=title;
    image.src=url;
    image.onclick=()=>dialog.classList.toggle('pt-full');
    dialog.querySelector('button').onclick=()=>dialog.close();
    dialog.onclose=()=>dialog.remove();
    document.body.append(dialog);
    dialog.showModal();
  }

  function badge(ctx,n,width,cell) {
    const {size,offset}=stamp(width,cell.w,cell.h);
    if (size<8) return;
    const x=cell.x+offset+size/2, y=cell.y+offset+size/2;
    ctx.beginPath();
    ctx.arc(x,y,size*.48,0,Math.PI*2);
    ctx.fillStyle='rgba(25,29,28,.9)';
    ctx.fill();
    ctx.strokeStyle='#f0dfbb';
    ctx.lineWidth=size*.028;
    ctx.stroke();
    ctx.fillStyle='#fffaf0';
    ctx.font='700 '+Math.round(size*(n>9?.46:.56))+'px Arial';
    ctx.textAlign='center';
    ctx.textBaseline='middle';
    ctx.fillText(n,x,y);
  }

  function plan(rows,shape,detail) {
    if (detail) {
      const ratio=rows[0].photo.w/rows[0].photo.h;
      const width=Math.round(2048*Math.min(1,ratio)),height=Math.round(2048*Math.min(1,1/ratio));
      return {width,height,cells:[{i:0,x:0,y:0,w:width,h:height}]};
    }
    return {...shape,...geometry(rows.map(r=>r.photo.w/r.photo.h),shape)};
  }

  function paint(canvas,layout,rows,large) {
    const {width,height,inset,line,cells}=layout;
    const scale=640/Math.max(width,height);
    canvas.width=Math.max(1,Math.round(width*scale));
    canvas.height=Math.max(1,Math.round(height*scale));
    const ctx=canvas.getContext('2d');
    ctx.scale(scale,scale);
    ctx.fillStyle='#202321';
    ctx.fillRect(0,0,width,height);
    if (inset) {
      ctx.strokeStyle='#cbb58a';
      ctx.lineWidth=line;
      ctx.strokeRect(inset,inset,width-inset*2,height-inset*2);
    }
    for (const cell of cells) {
      const {photo,n}=rows[cell.i], hd=large.get(photo.thumb);
      const image=hd?.naturalWidth?hd:photo.image;
      const {x,y,w,h}=cell;
      if (image?.naturalWidth) {
        const fit=Math.min(w/image.naturalWidth,h/image.naturalHeight);
        const dw=image.naturalWidth*fit,dh=image.naturalHeight*fit;
        ctx.drawImage(image,x+(w-dw)/2,y+(h-dh)/2,dw,dh);
      } else {
        ctx.fillStyle='#3b4641';
        ctx.fillRect(x,y,w,h);
      }
      badge(ctx,n,inset?width:2048,cell);
    }
  }

  function create(state,source) {
    const host=$('#pt_prev'), hint=$('#pt_density'), status=$('#pt_prevmsg');
    const real=$('[data-pt-prev]'), choice=$('#pt_index');
    const large=new Map();
    let loading=0;
    let frames=[],pending=0,version=0,refreshTimer,enhanceTimer,closed=false;
    function publish() {
      refreshTimer=null;
      if (closed) return;
      state.frame.setImages(frames.map(f=>f.real || f.canvas.toDataURL('image/jpeg',.9)));
    }
    function render() {
      pending=0;
      if (closed) return;
      for (const frame of frames) {
        if (frame.dirty) paint(frame.canvas,frame.layout,frame.rows,large);
        frame.dirty=false;
      }
      refreshTimer??=setTimeout(publish,100);
    }
    function loaded(photo) {
      if (closed) return;
      for (const f of frames) if (f.rows.some(r=>r.photo===photo)) f.dirty=true;
      if (!frames.some(f=>f.dirty)) return;
      if (!pending) pending=requestAnimationFrame(render);
    }
    function enhance() {
      if (closed) return;
      const current=frames[choice.selectedIndex];
      if (!current) return;
      // Ưu tiên ảnh 160 của cả danh sách trước khi tải bản lớn cho khung đang xem.
      if (frames.some(f=>f.rows.some(r=>!r.photo.image.complete && r.photo.image.loading==='eager'))) {
        clearTimeout(enhanceTimer);
        enhanceTimer=setTimeout(enhance,150);
        return;
      }
      for (const {photo} of current.rows) {
        if (loading>=2) return;
        if (large.has(photo.thumb)) continue;
        const image=new Image();
        image.decoding='async';
        image.fetchPriority='low';
        loading++;
        image.onload=image.onerror=()=>{
          loading--;
          loaded(photo);
          enhance();
        };
        image.src=zoomUrl(photo,640);
        large.set(photo.thumb,image);
      }
    }
    function select() {
      const current=frames[choice.selectedIndex];
      host.replaceChildren(...(current?[current.canvas]:[]));
      status.textContent=current?.real?'Bản đăng thật · Bấm ảnh để soi nét':current?'Bản nhanh · Bấm ảnh để phóng to':'';
      real.disabled=!current;
      clearTimeout(enhanceTimer);
      enhanceTimer=setTimeout(enhance,350);
    }
    choice.onchange=select;
    real.onclick=async()=>{
      const index=choice.selectedIndex, frame=frames[index], ticket=version;
      if (!frame) return;
      const start=performance.now();
      real.disabled=true;
      status.textContent='Đang xuất ảnh từ Drive…';
      try {
        const result=await api('/api/post/collage/preview','POST',{...source(),index},true);
        if (closed || ticket!==version || index!==choice.selectedIndex) return;
        frame.real=result.url;
        publish();
        status.textContent=result.width+' × '+result.height+' px · Bấm ảnh để soi nét';
        zoom(result.url,'Bản đăng '+(index+1));
        window.tongTiming?.('preview',start);
      } catch (e) {
        if (!closed && ticket===version) status.textContent=e.message;
      } finally { if (!closed && ticket===version) real.disabled=false; }
    };
    function update() {
      version++;
      const start=performance.now();
      const options=source(), shape=dimensions(options.size), catalog=options.mode==='muc-luc';
      const rows=state.members.flatMap((m,i)=>m.photos.map(rel=>({photo:state.photos.get(rel),n:i+1})));
      const prev=Math.max(0,choice.selectedIndex);
      const ready=rows.length && rows.every(r=>r.photo) && state.members.every(m=>m.photos.length);
      const count=catalog?1:options.frames;
      const d=density(rows.length,count,options.size);
      const excess=catalog && state.members.length+1>options.limit;
      hint.className=excess?'red':d.level;
      hint.textContent=!rows.length?'':excess?'Vượt giới hạn '+options.limit+' ảnh kể cả bìa.':
        (catalog?'Mục lục + '+state.members.length+' ảnh chi tiết':d.perFrame+' ảnh/khung · Gợi ý '+d.suggest+' khung')+
        ' · Khoảng '+d.px+' × '+d.px+' px/ảnh.'+
        (d.level?(catalog?' Mục lục dày, nên bớt ảnh phụ.':count<4?' Ảnh sẽ nhỏ, nên tăng số khung hoặc dùng mục lục.':' Ảnh sẽ nhỏ, nên bớt ảnh phụ hoặc dùng mục lục.'):'');
      frames=[];
      if (ready) {
        const groups=splitEven(rows.length,count).map(([start,end])=>rows.slice(start,end));
        if (catalog) groups.push(...state.members.map((m,i)=>[{photo:state.photos.get(m.photos[0]),n:i+1}]));
        frames=groups.map((group,i)=>{
          const canvas=document.createElement('canvas');
          const title=catalog?(i?'Chi tiết '+i:'Mục lục'):'Khung '+(i+1);
          canvas.setAttribute('aria-label',title);
          canvas.onclick=()=>zoom(frames[i]?.real||canvas.toDataURL(),title);
          return {title,canvas,layout:plan(group,shape,catalog && i>0),rows:group,dirty:true};
        });
      }
      choice.replaceChildren(...frames.map((frame,i)=>new Option(frame.title,String(i))));
      choice.selectedIndex=Math.min(prev,frames.length-1);
      choice.disabled=frames.length<2;
      select();
      if (excess) real.disabled=true;
      if (!ready) {
        status.textContent=state.members.length?'Chờ đủ ảnh của từng món.':'Chọn món để xem ảnh ghép.';
        state.frame.setImages([]);
      }
      if (pending) cancelAnimationFrame(pending);
      render();
      if (ready) window.tongTiming?.('preview',start);
    }
    function destroy() {
      closed=true;
      clearTimeout(refreshTimer);
      clearTimeout(enhanceTimer);
      cancelAnimationFrame(pending);
      for (const image of large.values()) image.onload=image.onerror=null;
      large.clear();
    }
    return {update,loaded,destroy};
  }
  window.tongPreview={create,zoom,zoomUrl};
})();
