import {test} from 'node:test';
import assert from 'node:assert/strict';
import {createServer} from 'node:http';
import {randomUUID, randomBytes} from 'node:crypto';
import {createShowroom} from '../src/showroom.js';

const token = randomBytes(32).toString('base64url');
const lead = {
  id:randomUUID(), kind:'consign', name:'Mẫu', code:'', status:'new', contact:'Khách thử',
  message:'Xem cơ', reply:'', createdAt:1, updatedAt:1, expiresAt:null, photoCount:1
};
const prefix = '/api/showroom/admin/requests';

async function fixture(t, respond) {
  const server = createServer(async (req, res) => {
    const chunks = [];
    for await (const chunk of req) chunks.push(chunk);
    const raw = Buffer.concat(chunks).toString();
    res.setHeader('content-type','application/json; charset=utf-8');
    respond(req, res, raw ? JSON.parse(raw) : undefined);
  });
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  t.after(() => new Promise(resolve => server.close(resolve)));
  return createShowroom({url:'http://127.0.0.1:' + server.address().port, token});
}

test('Chỉ dùng địa chỉ thử loopback, chặn đổi hướng và phản hồi kèm khóa', async t => {
  for (const url of ['https://lccues.com','http://192.168.1.2:8080','http://localhost:9000@host:9000',
      'http://127.0.0.1:70000','http://127.0.0.1:5000/path','http://127.0.0.1:5000#test']) {
    assert.throws(() => createShowroom({url,token}), {status:503});
  }
  let calls = 0;
  const client = await fixture(t, (req,res) => {
    if (++calls === 1) res.writeHead(307, {Location:'/other'});
    res.end(JSON.stringify({...lead,reply:token}));
  });
  await assert.rejects(client.detail(lead.id),{status:502});
  assert.equal(calls,1);
  await assert.rejects(client.detail(lead.id),err => err.status === 502 && !err.message.includes(token));
  await assert.rejects(client.photo('../test',0),{status:400});
  await assert.rejects(client.photo(lead.id,4),{status:400});
  assert.equal(calls,2);
});

test('Danh sách, chi tiết và ảnh dùng cùng UUID, lọc cả trường lồng nhau', async t => {
  const jpeg = Buffer.from([0xff,0xd8,0xff,0xd9]);
  const client = await fixture(t, (req,res) => {
    assert.equal(req.headers.authorization, 'Bearer ' + token);
    const url = new URL(req.url,'http://localhost');
    if (url.pathname === prefix) {
      assert.deepEqual(Object.fromEntries(url.searchParams),{status:'active',q:'cơ & tẩy',kind:'consign',offset:'0'});
      res.end(JSON.stringify({items:[{...lead, internal:'bí mật'}],total:1,offset:0,limit:30,private:'x'}));
    } else if (url.pathname === prefix + '/' + lead.id) {
      res.end(JSON.stringify({...lead,token:'lookup', cost:12, hold:{state:'unknown', internal:'x'},
        matches:[{code:'013',reason:'Giảm',cost:101}]}));
    } else {
      assert.equal(url.pathname,prefix + '/' + lead.id + '/photos/0');
      res.setHeader('content-type','image/jpeg');
      res.end(jpeg);
    }
  });
  assert.deepEqual(await client.list({q:'cơ & tẩy',kind:'consign',status:'active',offset:0,internal:'x'}),
    {items:[lead],total:1,offset:0,limit:30});
  assert.deepEqual(await client.detail(lead.id), {...lead,hold:{state:'unknown'},matches:[{code:'013',reason:'Giảm'}]});
  assert.deepEqual(await client.photo(lead.id,0),jpeg);
});

test('Gửi lại cùng mã và nội dung sau khi mất phản hồi, không chép ghi chú riêng hoặc khóa', async t => {
  let first;
  const client = await fixture(t, (req,res,body) => {
    assert.equal(req.url,'/api/showroom/requests');
    assert.equal(req.headers.authorization,undefined);
    if (!first) {
      first = body;
      res.destroy();
    } else if (JSON.stringify(first) !== JSON.stringify(body)) {
      res.writeHead(409);
      res.end('{}');
    } else res.end(JSON.stringify({...lead,token:'lookup'}));
  });
  const input = {kind:'consign',contact:'Khách thử',consent:true,requestId:randomUUID(),message:'Xem cơ'};
  await assert.rejects(client.submit({...input,consent:false}),{status:400});
  await assert.rejects(client.submit({...input,internal:'ghi chú',cost:1}),{status:502});
  assert.deepEqual(first,input);
  const receipt = await client.submit(input);
  assert.equal(receipt.id,lead.id);
  assert(!('token' in receipt || 'contact' in receipt));
  await assert.rejects(client.submit({...input,message:'đổi'}),{status:409});
});

test('Đọc lại sau lỗi PATCH, chỉ xác nhận thay đổi đã lưu, từ chối ghi đè bản mới', async t => {
  let calls = 0;
  const client = await fixture(t, (req,res,body) => {
    calls++;
    if (calls === 1) {
      assert.equal(req.method,'PATCH');
      assert.deepEqual(body,{status:'reviewing',updatedAt:1,reply:'Đã nhận'});
      return res.destroy();
    }
    if (calls === 2) {
      assert.equal(req.method,'GET');
      return res.end(JSON.stringify({...lead,status:'reviewing',reply:'Đã nhận',updatedAt:2}));
    }
    res.writeHead(409);
    res.end('{}');
  });
  await assert.rejects(client.update(lead.id,{status:'reviewing'}),{status:400});
  const result = await client.update(lead.id,{status:'reviewing',updatedAt:1,reply:'Đã nhận',note:'riêng'});
  assert.equal(result.updatedAt,2);
  await assert.rejects(client.update(lead.id,{updatedAt:1,status:'confirmed'}),{status:409});
  assert.equal(calls,3);
});
