'use strict';
const fs=require('node:fs'), os=require('node:os'), path=require('node:path');
const {fork}=require('node:child_process');
const {once}=require('node:events');
const sharp=require('sharp');

if (require.main===module) {
  const {server}=require('../server');
  server.once('listening',()=>process.send('ready'));
  process.once('disconnect',()=>process.exit(0));
}

module.exports=async function fixture(t) {
  const dir=fs.mkdtempSync(path.join(os.tmpdir(),'lcr-wm-http-'));
  const socket=require('node:net').createServer().listen(0,'127.0.0.1');
  await once(socket,'listening');
  const port=socket.address().port;
  await new Promise(resolve=>socket.close(resolve));
  const base='http://127.0.0.1:'+port;
  const child=fork(__filename,[],{cwd:path.join(__dirname,'..'),windowsHide:true,
    env:{...process.env,PORT:String(port),LCR_DATA_DIR:dir,LCR_DB:'',LCR_NO_OPEN:'1',LCR_TEST:'1',LCR_HEADLESS:'1'}});
  t.after(async()=>{
    if(child.exitCode===null && !child.signalCode) {
      const done=once(child,'exit');
      child.kill();
      await done;
    }
    fs.rmSync(dir,{recursive:true,force:true,maxRetries:5});
  });
  await once(child,'message',{signal:AbortSignal.timeout(20000)});
  function api(route,body,origin=base) {
    const headers={'Content-Type':'application/json'};
    if(origin) headers.Origin=origin;
    return fetch(base+'/api/post/'+route,{headers,method:body===undefined?'GET':'POST',body:JSON.stringify(body)});
  }
  const {id}=await (await api('job',{title:'Mẫu logo',acc:'ba',captions:{ba:'Mẫu'},active:false})).json();
  const data=await sharp({create:{width:1200,height:800,channels:3,background:'#808080'}}).jpeg().toBuffer();
  const files=['a.jpg','b.jpg'].map(name=>({name,data:data.toString('base64')}));
  const {images}=await (await api('images',{id,files})).json();
  return {dir,base,api,id,images};
};
