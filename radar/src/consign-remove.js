'use strict';

const fs = require('node:fs/promises');
const path = require('node:path');
const {createHash, randomUUID} = require('node:crypto');
const {execFile} = require('node:child_process');
const {promisify} = require('node:util');
const {consignCode} = require('./consign-stock');

const conflict = message => Object.assign(Error(message),{http:409});
const changed = () => conflict('Thư mục hoặc món vừa thay đổi. Đồng bộ Drive rồi kiểm tra lại.');
const canon = name => name.replaceAll('\\','/').normalize('NFC').toLowerCase();
const identity = st => [st.dev,st.ino,st.birthtimeMs].join(':');
// Windows FILETIME dùng đơn vị 100 ns kể từ 1601. So lại bằng .NET ngay trước khi chuyển.
const fileTime = ns => String(ns/100n + 116444736000000000n);

// Đường dẫn chỉ lấy từ dòng ký gửi đã quét, tuyệt đối không nhận từ trình duyệt.
function consignPath(root, dir) {
  if (!root || !path.isAbsolute(root)) throw conflict('Chưa đặt thư mục ảnh gậy.');
  const parts = dir.split('/');
  const top = canon(parts[0]);
  const valid = top === 'sgc' ? parts.length === 3 :
    ['ký gửi','kí gửi','ky gui'].includes(top) && [3,4].includes(parts.length);
  if (!valid || parts.some(p=> !p || p.startsWith('.') || /[. ]$|[\\:\0]/.test(p))) {
    throw conflict('Chỉ bỏ được thư mục riêng của một món ký gửi.');
  }
  return path.join(root,...parts);
}

const googleDrivePath = /^[A-Z]:\\(?:My Drive|Drive của tôi)\\/iu;

// Drive for desktop cấp lại số tệp khi gắn ổ. Chỉ chấp nhận ở đúng đường dẫn đã
// quét, trên cùng ổ và cùng ngày tạo. Phiếu xác nhận sẽ khóa cả số tệp hiện tại.
function sameFolder(root, stored, current) {
  if (!stored || !current) return false;
  if (stored === current) return true;
  if (!googleDrivePath.test(root)) return false;
  const [device, inode, created] = stored.split(':');
  const [disk, file, birth] = current.split(':');
  return device === disk && inode !== file && Number(created) > 0 && created === birth;
}

async function inspect(root, row) {
  const dir = consignPath(root,row.dir);
  const names = row.dir.split('/');
  let test = root, created;
  try {
    for (const name of names) {
      test = path.join(test,name);
      const st = await fs.lstat(test,{bigint:true});
      if (!st.isDirectory() || st.isSymbolicLink()) throw changed();
      if (test===dir) {
        if (!st.ino || identity(st)!==row.identity) throw changed();
        created = fileTime(st.birthtimeNs);
      }
    }
    if (path.relative(await fs.realpath(root),await fs.realpath(dir))!==names.join(path.sep)) throw changed();
    const children = await fs.readdir(dir,{withFileTypes:true});
    if (children.some(e=>!e.isFile())) throw conflict('Có thư mục con hoặc liên kết. Hãy tách riêng ảnh của món trước khi bỏ.');
    const files = [];
    for (const entry of children) {
      const st = await fs.lstat(path.join(dir,entry.name),{bigint:true});
      if (!st.isFile()) throw changed();
      files.push([entry.name,String(st.size),fileTime(st.mtimeNs),String(st.ino)]);
    }
    files.sort(([a],[b])=>a<b?-1:a>b?1:0);
    const manifest = [created, ...files.map(([name,size,time])=>[name,size,time].join('\0'))].join('\0');
    const fingerprint = createHash('sha256').update(manifest).digest('base64');
    return {dir, count:files.length, fingerprint, hash:createHash('sha256').update(JSON.stringify(files)).digest('hex')};
  } catch (err) {
    if (err.http) throw err;
    throw conflict('Chưa xác minh được thư mục. Kiểm tra ổ Google Drive rồi đồng bộ lại.');
  }
}

// Drive for desktop đồng bộ thao tác đưa vào thùng rác. Chỉ gọi RecycleItem,
// không chọn xóa vĩnh viễn nếu ổ hoặc Windows từ chối.
async function recycleFolder(dir, fingerprint) {
  if (process.platform!=='win32' || process.env.LCR_TEST || process.env.NODE_TEST_CONTEXT ||
      !googleDrivePath.test(dir)) {
    throw conflict('Chỉ chuyển vào Thùng rác trên ổ Google Drive cho máy tính Windows.');
  }
  const ps = path.join(process.env.SystemRoot,'System32','WindowsPowerShell','v1.0','powershell.exe');
  const script = [
    "$ErrorActionPreference='Stop'",
    "Add-Type -Path $env:LC_RECYCLE_SOURCE",
    "[RadarRecycle]::Recycle($env:LC_RECYCLE_DIR,$env:LC_RECYCLE_FINGERPRINT)"
  ].join('\n');
  try {
    await promisify(execFile)(ps,['-NoProfile','-NonInteractive','-Sta','-Command',script],{
      windowsHide:true, timeout:45000, maxBuffer:4096,
      env:{...process.env,LC_RECYCLE_SOURCE:path.join(__dirname,'consign-recycle.cs'),
        LC_RECYCLE_DIR:dir,LC_RECYCLE_FINGERPRINT:fingerprint}
    });
  } catch {
    throw conflict('Windows chưa xác nhận chuyển vào Thùng rác. Kiểm tra Drive và đồng bộ lại.');
  }
}

function inUse(x, id) {
  if (!id) return false;
  const exists = table => x.prepare("SELECT 1 FROM sqlite_schema WHERE type='table' AND name=?").get(table);
  const mentions = tasks => tasks?.some(task=>task.jobId===id);
  if (x.prepare("SELECT 1 FROM prun WHERE jobId=? AND status IN ('dang','cho')").get(id) ||
      x.prepare("SELECT 1 FROM ppost WHERE jobId=? AND status='gui'").get(id)) return true;
  for (const plan of x.prepare("SELECT tasks FROM pplan WHERE status IN ('dang','cho')").iterate()) {
    if (mentions(JSON.parse(plan.tasks || '[]'))) return true;
  }
  for (const row of x.prepare('SELECT payload FROM pupdate_work').iterate()) {
    if (mentions(JSON.parse(row.payload).resume?.tasks)) return true;
  }
  if (exists('preshift')) {
    for (const row of x.prepare('SELECT data FROM preshift').iterate()) {
      if (mentions(JSON.parse(row.data).resume?.tasks)) return true;
    }
  }
  return false;
}

function ensureSeparate(x, row, scannedId) {
  const key = canon(row.dir);
  const shared = dir => dir && canon(dir)===key;
  const hasTable = table => x.prepare("SELECT 1 FROM sqlite_schema WHERE type='table' AND name=?").get(table);
  const others = x.prepare("SELECT dir,identity FROM kg_item WHERE id!=? AND state!='trashed'").all(row.id);
  if (others.some(r=>shared(r.dir) || row.identity===r.identity || scannedId===r.identity) ||
      x.prepare("SELECT id,srcDir FROM pjob WHERE archivedAt=0 AND srcDir!=''").all().some(j=>j.id!==row.job && shared(j.srcDir)) ||
      hasTable('itemdir') && x.prepare("SELECT dir FROM itemdir WHERE dir!=''").all().some(r=>shared(r.dir)) ||
      hasTable('web_settings') && x.prepare("SELECT v FROM web_settings WHERE k LIKE 'folder:%'").all().some(r=>shared(JSON.parse(r.v)?.dir))) {
    throw conflict('Thư mục đang dùng chung. Tách riêng ảnh cho món này trước khi bỏ.');
  }
}

class ConsignRemover {
  constructor(consign, recycle = recycleFolder) {
    this.kg = consign;
    this.recycle = recycle;
    this.previews = new Map();
  }

  check(id) {
    const kg = this.kg;
    if (!Number.isSafeInteger(id) || id<1) throw conflict('Chọn đúng mã ký gửi.');
    if (kg.scanning || kg.creating.has(id) || kg.removing.size) throw conflict('Đang cập nhật ký gửi. Hãy thử lại.');
    const row = kg.get(id);
    const root = kg.drive.root();
    const scannedId = kg.folders.get(row.dir)?.identity;
    if (row.state!=='open' || kg.error || !sameFolder(root,row.identity,scannedId)) throw changed();
    const job = row.job && kg.store.job(row.job);
    if (row.job && (!job || job.srcDir!==row.dir || job.kind!=='kygui' || job.status==='daban')) throw changed();
    if (job?.active || inUse(kg.x,row.job)) throw conflict('Tạm dừng bài và chờ phiên đang dùng món kết thúc trước khi bỏ.');
    ensureSeparate(kg.x,row,scannedId);
    return {id, rev:row.rev, job:row.job, updatedAt:job?.updatedAt, identity:scannedId,
      storedId:row.identity, name:job?.title || row.name, dir:row.dir, root};
  }

  async preview(id) {
    const before = this.check(id);
    const folder = await inspect(before.root,before);
    const token = randomUUID();
    const stamp = JSON.stringify(before);
    if (stamp!==JSON.stringify(this.check(id))) throw changed();
    this.previews.set(id,{token,stamp,hash:folder.hash,expires:Date.now()+120000});
    return {id,code:consignCode(id),dir:before.dir,name:before.name,count:folder.count,token};
  }

  async remove(body) {
    if (body?.confirm!==true || body.dir!=null) throw conflict('Cần xác nhận đúng thư mục trên Radar.');
    const {id,token} = body;
    const ticket = this.previews.get(id);
    if (!ticket || ticket.token!==token || ticket.expires<Date.now()) throw changed();
    this.previews.delete(id);
    const row = this.check(id);
    if (JSON.stringify(row)!==ticket.stamp) throw changed();
    const folder = await inspect(row.root,row);
    if (folder.hash!==ticket.hash || JSON.stringify(this.check(id))!==ticket.stamp) throw changed();

    const kg = this.kg;
    kg.removing.add(id);
    try {
      await this.recycle(folder.dir,folder.fingerprint);
      try {
        await fs.lstat(folder.dir);
        throw changed();
      } catch (e) {
        if (e.code!=='ENOENT') throw conflict('Cần kiểm tra lại thư mục trên Drive. Radar chưa cất bài.');
      }
      // Cất bài và giữ lịch sử. Tên thư mục cũ được giải phóng để nhận món mới sau này.
      const now = Date.now();
      kg.tx(()=>{
        if (row.job) {
          const archived=kg.x.prepare('UPDATE pjob SET archivedAt=?,updatedAt=? WHERE id=? AND active=0 AND archivedAt=0')
            .run(now,now,row.job);
          if (!archived.changes) throw changed();
        }
        const updated=kg.x.prepare("UPDATE kg_item SET state='trashed',dir=?,closedAt=?,rev=rev+1 WHERE id=? AND state='open' AND rev=?")
          .run('trash/'+id+'/'+row.dir,now,id,row.rev);
        if (!updated.changes) throw changed();
        kg.x.prepare("INSERT INTO kg_event(item,action,at) VALUES(?,'trash',?)").run(id,now);
      });
      kg.folders.delete(row.dir);
      kg.poster.markReplan();
      kg.store.db.invalidateItemCache?.();
      kg.queueBackup();
      return {ok:true,id};
    } finally {
      kg.removing.delete(id);
    }
  }
}

module.exports = {ConsignRemover,consignPath};
