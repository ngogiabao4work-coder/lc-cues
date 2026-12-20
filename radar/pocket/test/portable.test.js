import {test} from 'node:test';
import assert from 'node:assert/strict';
import {mkdir,mkdtemp,readFile,rm,writeFile} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {pathToFileURL} from 'node:url';
import {portable} from '../scripts/portable.js';

async function fixture(t) {
  const dir = await mkdtemp(join(tmpdir(),'pocket-picker-'));
  t.after(() => rm(dir,{recursive:true,force:true,maxRetries:3}));
  const photo = '/images/' + 'e'.repeat(24) + '.webp';
  await mkdir(join(dir,'public/images'),{recursive:true});
  await writeFile(join(dir,'public',photo),await readFile(new URL('../public/logo.webp',import.meta.url)));
  const product = {code:'001',status:'ban',name:'Mẫu bán',type:'Nguyên cây',
    displayPrice:3000000,photo,photos:[photo],privateNote:'hidden-marker'};
  const products = [product,{...product,status:'daban',name:'sold-marker'}];
  await writeFile(join(dir,'catalog.json'),JSON.stringify({asOf:Date.now(),products}));
  return {dir,product};
}

test('Bản chọn cơ chỉ chứa trường công khai, giữ bản cũ nếu đường dẫn ảnh sai', async t => {
  const {dir,product} = await fixture(t);
  const file = await portable(dir);
  const text = await readFile(file,'utf8');
  assert.match(text,/Mẫu bán/);
  assert.doesNotMatch(text,/hidden-marker|sold-marker/);
  assert.match(text,/data:image\/webp;base64,/);
  product.photo = '/images/../private/image.webp';
  product.photos = [product.photo];
  await writeFile(join(dir,'catalog.json'),JSON.stringify({products:[product]}));
  await assert.rejects(portable(dir),/đường dẫn ảnh/);
  assert.equal(await readFile(file,'utf8'),text);
});

test('Chọn cơ ngoại tuyến qua file trên trình duyệt', {skip:!process.env.LCR_CHROME}, async t => {
  const {dir} = await fixture(t);
  const file = await portable(dir);
  const {chromium} = await import('playwright-core');
  const browser = await chromium.launch({executablePath:process.env.LCR_CHROME});
  t.after(() => browser.close());
  const page = await browser.newPage({viewport:{width:390,height:844},offline:true});
  const failures = [];
  page.on('pageerror',e=>failures.push(e.message));
  page.on('console',msg=>{if(msg.type()==='error')failures.push(msg.text().slice(0,200))});
  await page.goto(pathToFileURL(file).href);
  assert.deepEqual(failures,[]);
  await page.locator('#selector').waitFor({timeout:5000});
  await page.locator('[data-max="4000000"]').click();
  assert.equal(await page.locator('input[name=budget]').inputValue().then(s=>s.replace(/\D/g,'')),'4000000');
  assert.deepEqual(failures,[]);
});
