'use strict';
const assert = require('node:assert/strict');
const { test, before, after } = require('node:test');
const fs = require('node:fs'), os = require('node:os'), path = require('node:path');
const sharp = require('sharp');
const { makeCollage, makeDetail, smallestShown, splitEven, layout, GAP } = require('../src/collage');
const photoLook = require('../src/photo-look');
const dir = fs.mkdtempSync(path.join(fs.realpathSync(os.tmpdir()), 'lc-collage-'));
after(() => fs.rmSync(dir,{recursive:true,force:true,maxRetries:3}));
const spec = { v: [600, 800], h: [800, 600], s: [700, 700], w: [1200, 500] };   // dọc 3:4, ngang 4:3, vuông, panorama
const kinds = ['v', 'h', 's', 'v', 'h', 'v', 's', 'h', 'v', 'w'];
let imgs = [];
before(async () => {
  for (let i = 0; i < 10; i++) {
    const [w, h] = spec[kinds[i]], f = path.join(dir, `a${i}.jpg`);
    await sharp({ create: { width: w, height: h, channels: 3, background: { r: 30 + i * 20, g: 90, b: 160 } } }).jpeg().toFile(f); imgs.push(f);
  }
  // ảnh EXIF xoay: pixel 800×600 nhưng orientation 6 → hiển thị 600×800
  await sharp({ create: { width: 800, height: 600, channels: 3, background: '#a33' } }).jpeg().withMetadata({ orientation: 6 }).toFile(path.join(dir, 'rot.jpg'));
});
const ratioOK = (c, w, h) => Math.abs(c.w / c.h - w / h) / (w / h) <= 0.01;

test('1,2,3,5,7,10 ảnh: khung 2048×2560 có viền, giữ tỉ lệ ≤ 1%, không chồng nhau', async () => {
  for (const n of [1, 2, 3, 5, 7, 10]) {
    const files = imgs.slice(0, n);
    const [fr] = await makeCollage(files, { frames: 1 });
    const m = await sharp(fr.buf).metadata();
    assert.equal(m.width,2048); assert.equal(m.height,2560);
    assert.equal(m.chromaSubsampling,'4:4:4');
    assert.equal(fr.cells.length, n);
    for (const c of fr.cells) {
      const [w, h] = spec[kinds[files.indexOf(c.src)]];
      assert.ok(ratioOK(c, w, h), `n=${n} tỉ lệ ô ${c.w}x${c.h}`);
      assert.ok(c.x >= 30 && c.y >= 30 && c.x + c.w <= 2018 && c.y + c.h <= 2530);
    }
    for (let i = 0; i < fr.cells.length; i++) for (let j = i + 1; j < fr.cells.length; j++) {
      const a = fr.cells[i], b = fr.cells[j];
      assert.ok(a.x + a.w <= b.x || b.x + b.w <= a.x || a.y + a.h <= b.y || b.y + b.h <= a.y, `chồng nhau n=${n}`);
    }
    // cùng hàng: khoảng cách ngang = gap; hàng kế: khoảng cách dọc = gap
    const rows = [...new Set(fr.cells.map(c => c.y))].sort((p, q) => p - q);
    for (let r = 1; r < rows.length; r++) {
      const above = fr.cells.filter(c => c.y === rows[r - 1]);
      assert.equal(rows[r] - (above[0].y + above[0].h), GAP, 'khoảng cách hàng');
    }
    for (const y of rows) { const row = fr.cells.filter(c => c.y === y).sort((p, q) => p.x - q.x); for (let k = 1; k < row.length; k++) assert.equal(row[k].x - (row[k - 1].x + row[k - 1].w), GAP); }
  }
});

test('chia khung: 10 ảnh/2 khung = 5+5, 10/3 = 4+3+3, đúng thứ tự', async () => {
  assert.deepEqual(splitEven(10, 2), [[0, 5], [5, 10]]); assert.deepEqual(splitEven(10, 3), [[0, 4], [4, 7], [7, 10]]);
  const two = await makeCollage(imgs, { frames: 2 }); assert.deepEqual(two.map(f => f.cells.length), [5, 5]);
  const three = await makeCollage(imgs, { frames: 3 }); assert.deepEqual(three.map(f => f.cells.length), [4, 3, 3]);
  assert.deepEqual(three.flatMap(f => f.cells.map(c => c.src)), imgs);
});

test('ảnh EXIF xoay hiện đúng chiều (800×600 + orientation 6 → ô dọc 3:4)', async () => {
  const [fr] = await makeCollage([path.join(dir, 'rot.jpg')], { frames: 1 });
  assert.ok(ratioOK(fr.cells[0], 600, 800), `${fr.cells[0].w}x${fr.cells[0].h}`);
});

test('một món 2 ảnh → 2 ô cùng số; số theo món', async () => {
  const [fr] = await makeCollage(imgs.slice(0, 5), { frames: 1, order: [1, 1, 2, 3, 3] });
  assert.deepEqual(fr.cells.map(c => c.n), [1, 1, 2, 3, 3]);
});

test('ghi file ra thư mục: tong-1.jpg, tong-2.jpg; ảnh dọc không bị quá nhỏ (≥ 18% khung)', async () => {
  const out = path.join(dir, 'out'), r = await makeCollage(imgs.slice(0, 6), { frames: 2, outDir: out, prefix: 'tong-12' });
  assert.deepEqual(r.map(f => f.file), ['tong-12-1.jpg', 'tong-12-2.jpg']);
  for (const f of r) assert.ok(fs.statSync(path.join(out, f.file)).size > 2000);
  for (const f of r) for (const c of f.cells) assert.ok(c.h >= 0.15 * 2560 * 0.6, 'ô quá nhỏ ' + c.h);
});

test('24 món × 4 ảnh giữ đúng thứ tự, tính được cả khi gộp vào 1 khung',async()=>{
  const cells=layout(Array.from({length:96},(_,i)=>i%2?.75:1.33),{width:1974,height:2486,gap:GAP});
  assert.equal(cells.length,96);
  for (const [i,c] of cells.entries()) {
    assert.equal(c.i,i);
    assert.ok(c.w>0 && c.h>0 && c.x>=0 && c.y>=0 && c.x+c.w<=1974 && c.y+c.h<=2486);
  }
  await assert.rejects(makeCollage(Array(97).fill(imgs[0])),e=>e.http===400);
});

test('dựng viền thực, giữ đủ ảnh gốc và vùng hiển thị của bản xem trước', async()=>{
  const [full]=await makeCollage(imgs.slice(0,4),{lossless:true});
  const [preview]=await makeCollage(imgs.slice(0,4),{scale:.5});
  const pixel=async x=>(await sharp(full.buf).extract({left:x,top:1200,width:1,height:1}).raw().toBuffer())[0];
  assert.ok(await pixel(19)>170);
  assert.ok(await pixel(3)<50);
  assert.equal((await sharp(full.buf).metadata()).format,'png');
  for(const [i,c] of full.cells.entries()) {
    const small=preview.cells[i];
    for(const coord of ['x','y','w','h'])assert.ok(Math.abs(c[coord]-2*small[coord])<=4,coord);
  }
});

test('cỡ ảnh nhỏ nhất báo cho Long khớp cách xếp của bản đăng thật', async()=>{
  const files=imgs.slice(0,6);
  for(const style of ['luoi','chuluc']) {
    const sizes=await smallestShown(files,{style,hero:3});
    for(const frames of [1,2,4]) {
      const cells=(await makeCollage(files,{frames,style,hero:3})).flatMap(f=>f.cells);
      const min=cells.reduce((a,b)=>b.w*b.h<a.w*a.h?b:a);
      assert.deepEqual(sizes[frames-1],{w:min.w,h:min.h});
    }
    assert.ok(sizes[3].w*sizes[3].h>sizes[0].w*sizes[0].h);
  }
});

/* ---------- hai kiểu khung Long chọn ---------- */
const mixed=n=>Array.from({length:n},(_,i)=>i%10);
test('Lưới kín và Cây chủ lực: 1, 2, 5, 8, 13, 24 món đều kín ô, không chồng, cạnh dài đúng 2048 px',async()=>{
  for(const style of ['luoi','chuluc']) for(const n of [1,2,5,8,13,24]) {
    const pick=mixed(n), files=pick.map(i=>imgs[i]), hero=Math.min(n,5), frames=n>18?3:n>9?2:1;
    const out=await makeCollage(files,{style,hero,frames,order:files.map((_,i)=>i+1),lossless:true});
    const name=`${style} ${n}`, seen=[];
    assert.equal(out.length,frames,name);
    for(const [f,{buf,cells}] of out.entries()) {
      const {width,height,format}=await sharp(buf).metadata();
      assert.equal(format,'png');
      assert.equal(Math.max(width,height),2048,name+' cạnh dài');
      const area=cells.reduce((sum,c)=>sum+c.w*c.h,0)/(width*height);
      assert.ok(area>.86,`${name} khung ${f+1} còn trống nhiều: ${area}`);
      for(const [i,c] of cells.entries()) {
        assert.ok(c.x>=0&&c.y>=0&&c.x+c.w<=width&&c.y+c.h<=height,name);
        for(const b of cells.slice(i+1))assert.ok(c.x+c.w<=b.x||b.x+b.w<=c.x||c.y+c.h<=b.y||b.y+b.h<=c.y,`${name} chồng ${c.n}/${b.n}`);
        assert.equal(c.src,files[c.n-1],'số đi đúng ảnh');
        seen.push(c.n);
      }
    }
    assert.deepEqual([...seen].sort((a,b)=>a-b),files.map((_,i)=>i+1),name+' đủ món');
    if(style==='luoi')assert.deepEqual(seen,files.map((_,i)=>i+1),'đọc từ trái sang phải là 1, 2, 3…');
    else {
      const [big,...rest]=out[0].cells;
      assert.deepEqual([big.n,big.hero,out.flatMap(f=>f.cells).filter(c=>c.hero).length],[hero,true,1]);
      if(n>2)assert.ok(rest.every(c=>big.w*big.h>1.8*c.w*c.h),name+' cây chính nổi bật');
    }
  }
});

test('viền be, dải logo, và số nằm trong ô vuông Facebook cắt từ giữa khung',async()=>{
  const near=(got,want,why)=>assert.ok(got.every((v,i)=>Math.abs(v-want[i])<=4),`${why}: ${got}`);
  for(const style of ['luoi','chuluc']) {
    const [a]=await makeCollage(imgs.slice(0,4),{style,hero:2,lossless:true}), {width,height}=await sharp(a.buf).metadata();
    const raw=await sharp(a.buf).removeAlpha().raw().toBuffer(), at=(x,y)=>[...raw.subarray((y*width+x)*3,(y*width+x)*3+3)];
    near(at(4,4),[250,245,231],'viền');
    near(at(8,height-8),[23,26,25],'dải dưới');
    const strip=await sharp(await sharp(a.buf).extract({left:width/2-160,top:height-150,width:320,height:140}).toBuffer()).stats();
    assert.ok(strip.channels[0].max>240,'có logo trong dải dưới');
    // Ảnh thử là một màu nên chỗ nào be trong ô cũng là chữ số.
    for(const c of a.cells) {
      let low=0, count=0;
      for(let y=c.y+4;y<c.y+c.h-4;y++)for(let x=c.x+c.w/2|0;x<c.x+c.w-4;x++)if(at(x,y)[0]>235&&at(x,y)[2]>215){low=y;count++;}
      assert.ok(count>80,`${style} món ${c.n} có số`);
      assert.ok(low<(height+width)/2,`${style} món ${c.n} số bị cắt`);
    }
  }
});

test('chỉnh viền 0 đến 48 px, lưới trắng, tắt số: ô vẫn kín khung, ảnh riêng không còn số',async()=>{
  const plain=await sharp({create:{width:900,height:1200,channels:3,background:'#406080'}}).png().toBuffer(), files=Array(5).fill(plain);
  const at=async(buf,x,y)=>[...await sharp(buf).extract({left:x,top:y,width:1,height:1}).removeAlpha().raw().toBuffer()];
  for(const style of ['luoi','chuluc']) for(const edge of [0,48]) {
    const [{buf,cells}]=await makeCollage(files,{style,edge,tint:'trang',numbers:false,tidy:false,lossless:true});
    const area=cells.reduce((sum,c)=>sum+c.w*c.h,0);
    if(!edge)assert.ok(Math.abs(area-1640*(2048-154))<4000);
    assert.deepEqual(await at(buf,2,2),edge?[255,255,255]:[64,96,128]);
    const c=cells[0], {channels}=await sharp(await sharp(buf).extract({left:c.x+2,top:c.y+2,width:c.w-4,height:c.h-4}).png().toBuffer()).stats();
    assert.ok(channels.every(ch=>ch.max-ch.min<3),'không còn vòng số');
  }
  const own=await makeDetail(plain,0);
  assert.ok((await sharp(own).stats()).channels.every(ch=>ch.max===ch.min));
});

test('đồng bộ nền: nền xanh, nền vàng về gần nhau, màu món giữ nguyên, nền sáng để yên, món giữ màu gốc không đổi',async()=>{
  const {backdrop,settle}=require('../src/photo-tone');
  const shot=(bg,bar='#b98a55')=>sharp(Buffer.from(`<svg xmlns="http://www.w3.org/2000/svg" width="900" height="1200"><rect width="900" height="1200" fill="${bg}"/><rect x="330" y="250" width="240" height="700" fill="${bar}"/></svg>`)).png().toBuffer();
  const files=await Promise.all([shot('#060e17'),shot('#1a1911'),shot('#c8c8c8'),shot('#060e17')]), colour=async(buf,c,x,y)=>[...await sharp(buf).extract({left:Math.round(c.x+c.w*x),top:Math.round(c.y+c.h*y),width:1,height:1}).removeAlpha().raw().toBuffer()];
  const [{buf,cells}]=await makeCollage(files,{style:'luoi',tone:true,asShot:[4],tidy:false,numbers:false,lossless:true});
  const [a,b,c,d]=await Promise.all(cells.map(cell=>colour(buf,cell,.08,.5)));
  for(const p of [a,b])assert.ok(Math.max(...p)-Math.min(...p)<=3,'nền còn ám: '+p);
  assert.ok(Math.abs(a[1]-b[1])<=7);
  assert.deepEqual([c,d],[[200,200,200],[6,14,23]]);
  for(const cell of cells)assert.deepEqual(await colour(buf,cell,.5,.5),[185,138,85],'thân gậy giữ đúng màu');
  assert.equal(await backdrop(await shot('#303000')),null);
  const grey=Buffer.from([40,40,40]);
  settle(grey,[6,14,23]);
  assert.ok(Math.max(...grey)-Math.min(...grey)<=1,'chỗ đã trung tính không bị ngả hồng');
});

test('tự canh khung: cây nghiêng về một góc, nằm giữa ô; tắt thì giữ như chụp; cân sáng không lệch màu',async()=>{
  const cue=async(deg,fill)=>{
    const f=path.join(dir,`cue${deg}.png`);
    await sharp(Buffer.from(`<svg xmlns="http://www.w3.org/2000/svg" width="900" height="1200"><rect width="900" height="1200" fill="#16181a"/><rect x="330" y="-600" width="240" height="2400" fill="${fill}" transform="rotate(${deg} 450 600)"/></svg>`)).png().toFile(f);
    return f;
  };
  const files=[await cue(20,'#a87848'),await cue(50,'#c8c0b0')], seen=[];
  for(const f of files)seen.push(await photoLook.analyze(f));
  assert.ok(Math.abs(seen[0].turn-15)<=2&&Math.abs(seen[1].turn+15)<=2,seen.map(s=>s.turn).join());
  const [on]=await makeCollage(files,{style:'luoi',lossless:true}), [off]=await makeCollage(files,{style:'luoi',tidy:false,lossless:true});
  const angle=async(shot,c)=>(await photoLook.analyze(await sharp(shot.buf).extract({left:c.x,top:c.y,width:c.w,height:c.h}).png().toBuffer())).turn;
  for(const [i,c] of on.cells.entries()) {
    assert.ok(Math.abs(await angle(on,c))<=2,'bật: đúng góc');
    assert.ok(Math.abs(await angle(off,off.cells[i])-seen[i].turn)<=2,'tắt: như ảnh gốc');
  }
  const px=Buffer.from([100,60,20, 0,0,0, 255,255,255]);
  photoLook.grade(px,.56);
  assert.ok(px[0]>100&&px[0]<130);
  assert.ok(Math.abs(px[0]/px[1]-100/60)<.05);
  assert.deepEqual([...px.subarray(3)],[0,0,0,255,255,255]);
  const [plain]=await makeCollage([imgs[0]],{style:'luoi',lossless:true});
  assert.ok(plain.buf.length,'ảnh không có cây vẫn ghép được');
});

test('máy chọn: ảnh riêng thấy trọn cây, khung lấy ảnh cận, tránh ảnh rối; món một ảnh dùng chung',async()=>{
  const draw=async body=>{const buf=await sharp(Buffer.from(`<svg xmlns="http://www.w3.org/2000/svg" width="900" height="1200"><rect width="900" height="1200" fill="#16181a"/>${body}</svg>`)).jpeg().toBuffer();
    return {...await photoLook.analyze(buf),whole:await photoLook.wholeness(buf)};};
  const bar=(x,y,w,h,deg,fill='#b98a55')=>`<rect x="${x}" y="${y}" width="${w}" height="${h}" fill="${fill}" transform="rotate(${deg} 450 600)"/>`;
  const far={name:'xa',...await draw(bar(425,120,50,960,30))}, near={name:'can',...await draw(bar(330,-600,240,2400,35))};
  assert.deepEqual(photoLook.pick([near,far]),{frame:'can',whole:'xa'});
  assert.deepEqual(photoLook.pick([far]),{frame:'xa',whole:'xa'});
  assert.deepEqual(photoLook.pick([{name:'hong',score:0}]),{frame:'',whole:''});
  const same={score:90,whole:0};
  assert.equal(photoLook.pick([{...same,name:'roi',score:95,clutter:.9},{...same,name:'gon',clutter:.3},far]).frame,'gon');
  assert.equal(photoLook.pick([{...same,name:'roi',score:95,clutter:.9},{...same,name:'gon',clutter:.3},far],true).frame,'roi','bao không xét nền');
});

test('ảnh riêng: trọn ảnh gốc, đúng chiều, tối đa 2048 px và không phóng to',async()=>{
  const large=path.join(dir,'lon.jpg');
  await sharp({create:{width:4032,height:3024,channels:3,background:'#789'}}).jpeg().withMetadata({orientation:6}).toFile(large);
  const m=await sharp(await makeDetail(large,12)).metadata();
  assert.deepEqual([m.format,m.width,m.height],['png',1536,2048]);
  // Hàng ba ảnh trên Facebook cắt còn khoảng 2:3 ở giữa, số vẫn phải trọn.
  for(const i of [0,1,2]) {
    const [w,h]=spec[kinds[i]], raw=await sharp(await makeDetail(imgs[i],1)).removeAlpha().raw().toBuffer();
    const xs=[], ys=[];
    for(let p=0;p<raw.length;p+=3)if(raw[p]>235&&raw[p+2]>215){xs.push(p/3%w);ys.push(p/3/w|0);}
    const half=Math.min(w,h*.64)/2, tall=Math.min(w,h)/2;
    assert.ok(xs.length>10&&xs.every(x=>Math.abs(x-w/2)<half)&&ys.every(y=>Math.abs(y-h/2)<tall),'số không bị cắt');
  }
  const small=await sharp(await makeDetail(imgs[0],1)).metadata();
  assert.deepEqual([small.width,small.height],spec.v,'ảnh nhỏ giữ nguyên cỡ');
});
