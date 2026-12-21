'use strict';
(()=>{
  const rows=[];
  window.tongTiming = (name,start) => {
    if (rows.length>=180) rows.shift();
    rows.push({name:'tong.'+name,tab:'post',at:Date.now(),ms:Math.round(performance.now()-start)});
  };
  let pending=false, url, lastSignal=-Infinity;
  // Hai khung liên tiếp bao quanh lần trình duyệt có thể vẽ đầu tiên.
  function sample(e){
    if (document.hidden || pending || !e.isTrusted) return;
    if (performance.now()-lastSignal>1500) {
      lastSignal=performance.now();
      fetch('/api/perf/active',{method:'POST',headers:{'Content-Type':'application/json'},body:'{}'}).catch(()=>{});
    }
    const name=e.type==='input'?'input':e.type==='scroll'?'scroll':e.type==='keydown'?'key':
      e.target.closest?.('[role=tab],#nav button,#po_sub button')?'tab':
      e.target.closest?.('button')?'button':e.target.matches?.('select')?'select':'click';
    const start=e.timeStamp, at=Math.round(performance.timeOrigin+start),view=tab;
    pending=true;
    requestAnimationFrame(()=>requestAnimationFrame(()=>{
      pending=false;
      if (document.hidden) return;
      if (rows.length>=180) rows.shift();
      rows.push({name,at,tab:view,ms:Math.max(0,Math.round(performance.now()-start))});
    }));
  }
  for (const type of ['click','input','scroll','keydown'])document.addEventListener(type,sample,{capture:true,passive:true});
  const button=$('#lagCapture'), info=$('#lagInfo'),download=$('#lagDownload');
  button.onclick=async()=>{
    if (button.disabled) return;
    button.disabled=true; info.textContent='Đang lưu…';
    download.hidden=true;
    try{
      const d=await api('/api/perf/report','POST',{ui:rows},true);
      if (url) URL.revokeObjectURL(url);
      url=URL.createObjectURL(new Blob([JSON.stringify(d,null,2)],{type:'application/json'}));
      download.href=url;download.hidden=false;
      const peak=Math.round(Math.max(0,...d.ui.map(v=>v.ms)));
      info.textContent='Đã lưu trên máy · '+d.ui.length+' thao tác'+(peak?' · chậm nhất '+peak+' ms':'');
    } catch {info.textContent='Chưa lưu được. Hãy thử lại.';}
    finally{button.disabled=false;}
  };
})();
