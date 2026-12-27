'use strict';

const { spawn } = require('node:child_process');
const { once } = require('node:events');
const fs = require('node:fs');
const net = require('node:net');
const os = require('node:os');
const path = require('node:path');
const { chromium } = require('playwright-core');

async function localRadar(t) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'lcr-story-'));
  const socket = net.createServer().listen(0, '127.0.0.1');
  await once(socket, 'listening');
  const port = socket.address().port;
  await new Promise(resolve => socket.close(resolve));
  const boot = `
    require('./src/db').DEFAULT_SETTINGS.driveRoot = '';
    const { db, server } = require('./server');
    db.saveSettings({driveRoot:process.env.LCR_DATA_DIR, notionToken:'', aiKey:'', postAuto:false, autoStart:false, commentBg:false});
    server.once('listening', () => process.send('ready'));
  `;
  const child = spawn(process.execPath, ['-e', boot], {
    cwd: path.join(__dirname, '..'), windowsHide: true, stdio: ['ignore', 'ignore', 'inherit', 'ipc'],
    env: { ...process.env, PORT: String(port), LCR_DATA_DIR: dir, LCR_DB: '', LCR_TEST: '1', LCR_HEADLESS: '1', LCR_NO_OPEN: '1' },
  });
  t.after(async () => {
    if (child.exitCode === null && !child.signalCode) {
      const done = once(child, 'exit');
      child.kill();
      await done;
    }
    fs.rmSync(dir, { recursive: true, force: true, maxRetries: 4 });
  });
  await once(child, 'message', { signal: AbortSignal.timeout(15000) });
  return 'http://127.0.0.1:' + port;
}

async function editorFixture(t) {
  const base = await localRadar(t);
  const browser = await chromium.launch({ headless: true, executablePath: process.env.LCR_CHROME });
  t.after(() => browser.close());
  const context = await browser.newContext({ viewport: { width: 1280, height: 900 }, colorScheme: 'light' });
  context.setDefaultTimeout(8000);
  const errors = [];
  context.on('weberror', e => errors.push(e.error().message));
  await context.route('**/*', route => {
    const url = new URL(route.request().url());
    if (url.origin !== base) return route.abort();
    if (url.pathname === '/api/app/update') return route.fulfill({ json: {} });
    return route.continue();
  });
  return {context, base, errors};
}

module.exports = { editorFixture };
