'use strict';
const fs=require('node:fs'), path=require('node:path'), os=require('node:os');
const {spawnSync}=require('node:child_process');
const root=path.resolve(__dirname,'..');
const files=fs.readdirSync(path.join(root,'test')).filter(f=>/^test-.*\.js$/.test(f)).sort();
// test-v30 chỉ require lại test-v31.
const browser=f=>f.endsWith('-browser.js') || ['test-v31-dangbai.js','test-pool.js','test-scanner.js','test-v434-dialog.js'].includes(f);
const run=files.filter(f=>f!=='test-v30-dangbai.js');
const haveBrowser=require('../test/has-browser')();
const skipped=run.filter(f=>browser(f)&&!haveBrowser);
if (skipped.length) console.log('Bỏ qua vì thiếu trình duyệt · '+skipped.join(', '));
const temp=fs.mkdtempSync(path.join(os.tmpdir(),'lcr-test-suite-'));
try {
  const tests=run.filter(f=>!skipped.includes(f)).map(f=>'test/'+f);
  console.log('Chạy '+tests.length+' tệp. test-v30 dùng chung test-v31.');
  const res=spawnSync(process.execPath,['--test','--test-concurrency=2',...tests],{
    cwd:root,windowsHide:true,stdio:'inherit',
    env:{...process.env,LCR_DATA_DIR:temp,LCR_DB:'',LCR_TEST:'1',LCR_NO_OPEN:'1',LCR_HEADLESS:'1'}
  });
  if (res.error) throw res.error;
  process.exitCode=res.status??1;
} finally {
  fs.rmSync(temp,{recursive:true,force:true,maxRetries:3});
}
