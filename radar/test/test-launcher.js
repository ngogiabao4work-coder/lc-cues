'use strict';
const test = require('node:test'), assert = require('node:assert/strict');
const fs = require('node:fs'), path = require('node:path'), os = require('node:os');
const {execFileSync} = require('node:child_process');
const radar = path.join(__dirname,'..');
test('lỗi khởi động ẩn ghi nguyên nhân và thoát trước pause', {skip:process.platform!=='win32'}, t => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(),'lcr-launch-'));
  t.after(()=>fs.rmSync(tmp,{recursive:true,force:true,maxRetries:3}));
  fs.copyFileSync(path.join(radar,'Chay-LC-Radar.bat'),path.join(tmp,'Chay-LC-Radar.bat'));
  assert.throws(()=>execFileSync('cmd.exe',['/d','/c','Chay-LC-Radar.bat'],{
    cwd:tmp,env:{...process.env,LCR_DATA_DIR:tmp,LCR_TEST:'1',LCR_HIDDEN:'1'},
    windowsHide:true,timeout:15000,stdio:'pipe'
  }),e=>e.status===1 && !e.killed);
  assert.match(fs.readFileSync(path.join(tmp,'loi-khoi-dong.txt'),'utf8'),/Chuan bi thu vien/);
});
test('Cai-ffmpeg.bat tải và cài được khi máy không có winget', {skip:process.platform!=='win32'||!process.env.CI,timeout:240000}, t => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(),'lcr ffmpeg-'));
  t.after(()=>fs.rmSync(tmp,{recursive:true,force:true,maxRetries:3}));
  fs.copyFileSync(path.join(radar,'Cai-ffmpeg.bat'),path.join(tmp,'Cai-ffmpeg.bat'));
  const env = Object.fromEntries(Object.entries(process.env).filter(([k])=>k.toUpperCase()!=='PATH'));
  const run = () => execFileSync(path.join(process.env.SystemRoot,'System32','cmd.exe'),['/d','/c','Cai-ffmpeg.bat'],{
    cwd:tmp,env:{...env,PATH:path.join(process.env.SystemRoot,'System32')},windowsHide:true,timeout:220000,input:'\r\n',encoding:'utf8',stdio:['pipe','pipe','pipe']});
  assert.match(run(),/Xong\./);
  assert.deepEqual(fs.readdirSync(path.join(tmp,'tools')),['ffmpeg.exe']);
  assert.match(execFileSync(path.join(tmp,'tools','ffmpeg.exe'),['-hide_banner','-encoders'],{encoding:'utf8'}),/libx264/);
  assert.match(run(),/Da co ffmpeg/);
});
