'use strict';

const [major, minor] = process.versions.node.split('.').map(Number);
if (major < 22 || (major === 22 && minor < 13) || !require('node:module').isBuiltin('node:sqlite')) {
  console.error('LC Pocket cần Node.js từ 22.13 có SQLite. Hãy cài bản LTS tại https://nodejs.org/');
  process.exit(1);
}

const { createInterface } = require('node:readline/promises');

async function confirmWifi() {
  const input = createInterface({ input: process.stdin, output: process.stdout });
  try {
    console.log('Bản thử Wi-Fi cho phép các máy cùng mạng mở trang khách qua HTTP.');
    console.log('Chỉ dùng mạng riêng tin cậy và thông tin mẫu. Đóng cửa sổ để xóa dữ liệu thử.');
    const answer = await input.question('Mở bản thử Wi-Fi? (Y = mở, N = hủy) ');
    return answer.trim().toLowerCase() === 'y';
  } finally {
    input.close();
  }
}

async function launch() {
  if (process.argv.includes('--wifi') && !(await confirmWifi())) return;

  try {
    for (const name of ['sharp','qrcode']) require.resolve(name);
  } catch {
    throw Error('Chạy Cai-dat.bat của Radar để cài thư viện trước.');
  }
  await import('../server.js');
}

launch().catch(error => {
  console.error(error.message);
  process.exitCode = 1;
});
