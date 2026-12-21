'use strict';
// v5.32.7: lỗi Notion / Drive hay Kho thiếu tên không được chặn Radar đăng bài
const test=require('node:test'),assert=require('node:assert/strict');
const {syncGate,WAIT}=require('../src/sync-gate');
const boot=1e12;
test('chờ lượt đồng bộ đầu tiên tối đa 3 phút rồi cho chạy',()=>{
  const s={notionToken:'x',notionSyncAt:boot-1000};
  assert.match(syncGate({settings:s,boot,now:boot+1000}),/Kho Notion/);
  assert.equal(syncGate({settings:s,boot,now:boot+WAIT}),'');
  assert.equal(syncGate({settings:{...s,notionSyncAt:boot+5},boot,now:boot+1000}),'');
});
test('Notion lỗi, Kho có dòng thiếu tên hoặc Drive lỗi đều không chặn',()=>{
  assert.equal(syncGate({settings:{notionToken:'x'},boot,now:boot+1000,notion:{error:'401'}}),'');
  assert.equal(syncGate({settings:{notionToken:'x',notionSyncAt:boot+1,notionIncomplete:3},boot,now:boot+1000}),'');
  assert.equal(syncGate({settings:{},boot,now:boot+1000,drive:{root:'G:/',error:'mất ổ'}}),'');
  assert.match(syncGate({settings:{},boot,now:boot+1000,drive:{root:'G:/'}}),/Drive/);
  assert.equal(syncGate({settings:{},boot,now:boot+1000}),'');
});
