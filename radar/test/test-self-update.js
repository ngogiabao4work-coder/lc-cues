'use strict';
// v5.34.0: nút Cập nhật trong Radar
const test=require('node:test'),assert=require('node:assert/strict');
const {EventEmitter}=require('node:events');
const {createSelfUpdate,CACHE}=require('../src/self-update');
function fakeGit(state){
  return async (cwd,args)=>{
    state.calls.push(args.join(' '));
    if(state.fail && args[0]==='fetch') throw Error('could not resolve host');
    if(args[0]==='show') return JSON.stringify({version:state.latest});
    if(args[0]==='rev-list') return String(state.behind);
    if(args[0]==='status') return state.dirty?' M radar/server.js':'';
    if(args[0]==='branch') return 'main';
    return '';
  };
}
test('báo bản mới, nhớ 15 phút, máy có sửa riêng thì đánh dấu dirty, lỗi mạng không ném',async()=>{
  let clock=1e12; const state={calls:[],latest:'5.40.0',behind:3,dirty:false};
  const u=createSelfUpdate({radar:'/r',dataDir:'/d',version:'5.34.0',git:fakeGit(state),now:()=>clock});
  const a=await u.check();
  assert.deepEqual([a.current,a.latest,a.behind,a.dirty,a.error],['5.34.0','5.40.0',3,false,'']);
  const n=state.calls.length; await u.check(); assert.equal(state.calls.length,n);
  clock+=CACHE; state.dirty=true; assert.equal((await u.check()).dirty,true);
  state.fail=true; const b=await u.check({force:true});
  assert.match(b.error,/GitHub/); assert.equal(b.behind,0);
});
test('Cập nhật chạy package-radar update một lần, ghi lỗi dòng cuối khi thất bại',async()=>{
  const logs=[], children=[];
  const launch=(cmd,args,opts)=>{ const c=new EventEmitter(); c.stdout=new EventEmitter(); c.stderr=new EventEmitter(); c.args=args; c.opts=opts; children.push(c); return c; };
  const u=createSelfUpdate({radar:'/r',dataDir:'/d',version:'5.34.0',git:fakeGit({calls:[],latest:'5.34.0',behind:0}),launch,log:(l,m)=>logs.push(l+' '+m)});
  assert.equal(u.update().running,true); u.update();
  assert.equal(children.length,1);
  assert.match(children[0].args.join(' '),/package-radar\.js update/);
  assert.equal(children[0].opts.env.LCR_DATA_DIR,'/d');
  children[0].stderr.emit('data','[LC Radar] Có sửa đổi cục bộ trong các tệp Git theo dõi.\n');
  children[0].emit('close',1); await u.running;
  const s=await u.check();
  assert.match(s.lastError,/sửa đổi cục bộ/); assert.equal(s.running,false);
  assert.ok(logs.some(l=>/Cập nhật chưa xong/.test(l)));
  u.update(); children[1].emit('close',0); await new Promise(r=>setImmediate(r));
  assert.ok(logs.some(l=>/Đã tải bản mới/.test(l)));
});
