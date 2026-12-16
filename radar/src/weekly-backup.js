'use strict';
const path = require('node:path');
const fs = require('node:fs/promises');
const { constants } = require('node:fs');
const { randomUUID } = require('node:crypto');
const WEEK = 7*86400e3;

function folder(value) {
  const dir = String(value || '').trim();
  if (!dir) return '';
  if (!path.isAbsolute(dir) || /^[/\\]{2}/.test(dir) || path.parse(dir).root===path.resolve(dir) || dir.includes('\0')) {
    throw Object.assign(Error('Chọn đường dẫn tuyệt đối đến thư mục Drive riêng tư.'),{http:400});
  }
  return path.resolve(dir);
}

// Xoá duy nhất các tệp đã được chính máy này ghi nhận chép thành công tại đích này.
function weeklyBackup(db, now=Date.now) {
  let active;
  async function copy(source) {
    const settings=db.getSettings();
    if (!source || !settings.driveBackupOn || !settings.driveBackupDir) return false;
    const target=folder(settings.driveBackupDir);
    const prev=settings.driveBackupState || {};
    if (prev.dir===target && prev.at && now()-prev.at<WEEK && !prev.error) return false;
    const prior=prev.dir===target ? prev : {};
    let tmp;
    try {
      await fs.mkdir(target,{recursive:true});
      const real=await fs.realpath(target);
      const from=await fs.realpath(path.dirname(source));
      if (real===from || path.parse(real).root===real) throw Error();
      const id=randomUUID();
      const name='LC-Radar-'+new Date(now()).toISOString().slice(0,10)+'-'+id+'.db';
      tmp=path.join(real,'.'+id+'.partial');
      await fs.copyFile(source,tmp,constants.COPYFILE_EXCL);
      const meta=await fs.stat(tmp);
      if (!meta.size || meta.size!==(await fs.stat(source)).size) throw Error();
      await fs.rename(tmp,path.join(real,name));
      tmp=null;
      const files=[name,...(prior.files||[]).filter(n=>/^LC-Radar-\d{4}-\d\d-\d\d-[a-f0-9-]{36}\.db$/.test(n))];
      const keep=files.slice(0,2);
      for (const old of files.slice(2)) {
        try { await fs.unlink(path.join(real,old)); }
        catch(e) { if (e.code!=='ENOENT') keep.push(old); }
      }
      db.saveSettings({driveBackupState:{dir:target,at:now(),files:keep}});
      db.log('info','Đã chép bản sao lưu tuần vào thư mục Drive.'+(keep.length>2?' Chưa dọn được một bản cũ.':''));
      return true;
    } catch {
      if (tmp) await fs.unlink(tmp).catch(()=>{});
      db.saveSettings({driveBackupState:{...prior,dir:target,error:true}});
      db.log('warn','Chưa chép được bản sao lưu tuần. Kiểm tra thư mục Drive và dung lượng còn trống.');
      return false;
    }
  }
  return source=>{
    if (!active) active=copy(source).finally(()=>{active=null;});
    return active;
  };
}
module.exports={folder,weeklyBackup};
