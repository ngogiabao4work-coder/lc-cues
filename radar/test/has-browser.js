'use strict';

const fs=require('node:fs');
module.exports=function hasBrowser() {
  const file=process.env.LCR_CHROME || require('playwright-core').chromium.executablePath();
  if (!fs.existsSync(file)) {
    console.log('Bỏ qua kiểm tra trình duyệt vì chưa có Chromium của Playwright hoặc LCR_CHROME.');
    return false;
  }
  process.env.LCR_CHROME=file;
  return true;
};
