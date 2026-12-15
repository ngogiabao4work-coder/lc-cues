'use strict';

const fs=require('node:fs');
const path=require('node:path');
const {spawnSync}=require('node:child_process');
const {chromium}=require('playwright-core');
const root=path.join(__dirname,'..');
const dir=path.join(root,'test');
const legacy=new Set(['test-pool.js','test-scanner.js','test-v19.js','test-v30-dangbai.js','test-v31-dangbai.js','test-v434-dialog.js']);
const browser=name=>name.endsWith('-browser.js')||legacy.has(name);
const all=fs.readdirSync(dir).filter(name=>/^test-.*\.js$/.test(name)).sort();
const bin=process.env.LCR_CHROME || chromium.executablePath();
const ready=fs.existsSync(bin);
const skipped=ready?[]:all.filter(browser);
if(skipped.length)console.log('Bỏ qua '+skipped.length+' bài cần Chromium. Cài Chromium của Playwright hoặc đặt LCR_CHROME.\n'+skipped.join(', '));
const selected=all.filter(name=>ready||!browser(name)).map(name=>path.join(dir,name));
const env={...process.env,LCR_TEST:'1',LCR_HEADLESS:'1',LCR_NO_OPEN:'1'};
const result=spawnSync(process.execPath,['--require',path.join(__dirname,'test-browser.js'),'--test','--test-concurrency=3',...selected],{
  cwd:root,env,stdio:'inherit',windowsHide:true
});
if (result.error) console.error(result.error.message);
process.exitCode=result.status ?? 1;
