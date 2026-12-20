import {mkdir, readFile} from 'node:fs/promises';
import {join} from 'node:path';
import {createPocket} from './src/http.js';
import {refreshCatalog} from './scripts/catalog.js';
import {backupPocket} from './scripts/backup.js';
import {radarOrders} from './src/radar-orders.js';

// The desktop shortcut and the Radar menu open the same local book.
export async function start({dataDir, readOrder, download = refreshCatalog}) {
  const dir = join(dataDir, 'pocket-standalone');
  await mkdir(join(dir, 'private'), {recursive:true});
  const catalog = {products:[], asOf:null};
  async function load() {
    const saved = JSON.parse(await readFile(join(dir, 'catalog.json'), 'utf8'));
    if (!Array.isArray(saved.products)) throw Error('Kiểm tra lại danh mục Pocket.');
    Object.assign(catalog, saved);
  }
  try { await load(); } catch (error) {
    if (error.code !== 'ENOENT') throw error;
  }

  let pending;
  async function update() {
    await download(dir);
    await load();
    book.orders.remember();
    return {count:catalog.products.length};
  }
  const book = {
    refresh() {
      return pending ??= update().finally(() => { pending = undefined; });
    },
    async backup() {
      await pending;
      const {images} = await backupPocket(dir);
      return {images};
    }
  };
  const app = createPocket({
    file:join(dir, 'private', 'pocket.sqlite'), imageDir:join(dir, 'public', 'images'), catalog, book
  });
  try {
    book.orders = radarOrders(app.db, readOrder);
    book.orders.remember();
    await app.listen();
    if (!catalog.asOf) book.refresh().catch(() => {});
    return {
      entry:app.entry,
      async close() {
        await pending?.catch(() => {});
        await app.close();
      }
    };
  } catch (error) {
    await app.close();
    throw error;
  }
}
