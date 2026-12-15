'use strict';

// Các bộ kiểm cũ gọi Playwright trực tiếp. Chia sẻ đường dẫn Chromium khi kiểm qua test:all.
if(process.env.LCR_CHROME) {
  const {chromium}=require('playwright-core');
  const launch=chromium.launch.bind(chromium);
  chromium.launch=options=>launch({...options,executablePath:options?.executablePath||process.env.LCR_CHROME});
  const persistent=chromium.launchPersistentContext.bind(chromium);
  chromium.launchPersistentContext=(dir,options)=>persistent(dir,{...options,executablePath:options?.executablePath||process.env.LCR_CHROME});
}
