'use strict';
if (!require('./has-browser')()) return;

const assert = require('node:assert/strict');
const test = require('node:test');
const { editorFixture } = require('./story-fixture');

test('Story ngày · hỏi trước khi bỏ thay đổi và Back về đúng trang sau khi sửa một tin', async t => {
  const {context, base, errors} = await editorFixture(t);
  const page = await context.newPage();
  await page.setViewportSize({width:360, height:740});
  await page.goto(base + '/story.html');
  await page.click('#today');
  await page.waitForSelector('body:not(.busy) .tile img', {timeout:30000});
  const slot = page.locator('[data-id="long-1"]');
  const dialogs = [];
  let discard = false;
  page.on('dialog', async dialog => {
    dialogs.push(dialog.type());
    if (discard) await dialog.accept();
    else await dialog.dismiss();
  });

  await slot.click();
  await page.click('#edit');
  const editor = page.frameLocator('#editor iframe');
  await editor.locator('[data-layout=price]').click();
  await page.keyboard.press('Escape');
  assert.equal(await page.isVisible('#editor'), true);
  await editor.locator('#return').click();
  assert.equal(await page.isVisible('#editor'), true);
  await editor.locator('#save').click();
  await page.click('#detail [data-close]');
  assert.equal(await page.isVisible('#detail'), true);
  await page.keyboard.press('Escape');
  assert.equal(await page.isVisible('#detail'), true);
  await page.click('#apply');
  await slot.filter({hasText:'Tên và giá'}).waitFor();
  assert.deepEqual(dialogs, ['confirm','confirm','confirm','confirm']);

  await page.locator('.info button').first().click();
  await page.locator('#times input').first().fill('06:30');
  await page.keyboard.press('Escape');
  assert.equal(await page.isVisible('#settings'), true);
  discard = true;
  await page.click('#settings [data-close]');
  assert.equal(await page.isVisible('#settings'), false);
  assert.match(await slot.innerText(), /08:00/);
  assert.equal(dialogs.length, 6);

  await page.goBack();
  assert.equal(page.url(), base + '/story.html');
  await page.waitForSelector('#preview:enabled');
  assert.equal(dialogs.length, 6);
  assert.deepEqual(errors, []);
});
