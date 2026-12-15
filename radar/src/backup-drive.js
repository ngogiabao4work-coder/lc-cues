'use strict';

const fs=require('node:fs/promises');
const path=require('node:path');
const {randomUUID}=require('node:crypto');
const week=7*86400e3;
const managed=/^lc-radar-weekly-\d{4}(?:-\d{2}){5}\.db$/;

function createBackupCopy(db,backupDir,latest,now=Date.now) {
  let job;
  async function copy() {
    const config=db.getSettings();
    const folder=config.backupDriveDir;
    const at=now();
    if (!folder || (config.backupDriveAt && at-config.backupDriveAt<week)) return;
    const source=latest();
    if (!source) return;
    let partial;
    try {
      const target=await fs.realpath(folder);
      const local=await fs.realpath(backupDir);
      const within=(root)=>{ const relative=path.relative(root,target); return relative!== '..' && !relative.startsWith('..'+path.sep) && !path.isAbsolute(relative); };
      if (within(path.dirname(local)) || within(path.resolve(__dirname,'../public'))) throw Error('unsafe target');
      const file='lc-radar-weekly-'+new Date(at).toISOString().slice(0,19).replace(/[T:]/g,'-')+'.db';
      const dest=path.join(target,file);
      partial=path.join(target,'.'+randomUUID()+'.part');
      await fs.copyFile(path.join(local,source.file),partial, require('node:fs').constants.COPYFILE_EXCL);
      const [original,copied]=await Promise.all([fs.stat(path.join(local,source.file)),fs.stat(partial)]);
      if (!copied.size || original.size!==copied.size) throw Error('partial');
      if (db.getSettings().backupDriveDir!==folder) return;
      await fs.rename(partial,dest);
      partial=null;
      db.saveSettings({backupDriveAt:at,backupDriveError:''});
      db.log('info','Đã chép sao lưu DB sang Drive');
      const files=(await fs.readdir(target)).filter(name=>managed.test(name)).sort();
      const obsolete=files.slice(0,-2).filter(name=>name!==file);
      for (const old of obsolete) await fs.unlink(path.join(target,old));
    } catch {
      if (db.getSettings().backupDriveDir!==folder) return;
      const reason='Không chép hoặc dọn được bản sao. Kiểm tra Google Drive và quyền ghi thư mục.';
      if (db.getSettings().backupDriveError!==reason) {
        db.saveSettings({backupDriveError:reason});
        db.log('warn',reason);
      }
    } finally {
      if(partial)await fs.rm(partial,{force:true}).catch(()=>{});
    }
  }
  return () => {
    if (!job) job=copy().finally(()=>{job=null;});
    return job;
  };
}
module.exports={createBackupCopy};
