import {join} from 'node:path';
import {createPocket} from './src/http.js';
import {inventorySync,readSources} from './src/sync.js';
import {startLab} from './src/lab.js';

export async function start({dataDir,port,sources=()=>readSources(port),cacheImages}) {
  const dir=join(dataDir,'pocket');
  const catalog={products:[],asOf:null};
  const sync=await inventorySync({dir,catalog,sources,cacheImages});
  const lab=await startLab(catalog);
  let app;
  async function close(){
    try {
      await app?.close();
      await sync.idle();
    } finally {
      await lab.close();
    }
  }
  try {
    app=createPocket({file:':memory:',demo:true,catalog,sync,lab,imageDir:join(dir,'public','images')});
    await app.listen();
    // The desk opens immediately. The catalog panel shows the current import.
    sync.run(lab.publishLocal);
    return {entry:app.entry, close};
  } catch(error) {
    await close();
    throw error;
  }
}
