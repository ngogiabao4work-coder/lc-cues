'use strict';
// Máy chủ giả của tab Khách, đúng hợp đồng GET/POST /api/inbox. Chỉ dùng tên và số giả.
const MIN=60e3, H=3600e3, ZALO='zalo:09'+'0'.repeat(8);

module.exports=function inboxFixture(now=Date.now()) {
  const event=(ref,source,acc,text,age,state='open',more={})=>({ref,source,acc,text,at:now-age,approx:false,group:source==='comment'?'Nhóm thử bida':'',
    link:source==='comment'?'https://www.facebook.com/groups/demo/posts/456?comment_id='+ref.split(':')[1]:'',state,reply:'',wait:'',...more});
  const person=(key,name,more)=>({key,name,url:'',accs:['a'],channels:['comment'],status:'can',maybe:false,due:false,waitSince:0,item:null,
    nextAt:0,note:'',leadId:0,draft:'',merged:[],suggest:[],events:[],...more});
  const people=[
    person('fb:100','Anh Mẫu Hẹn',{due:true,nextAt:now-20*MIN,note:'Hẹn gọi sau giờ làm',waitSince:now-30*H,
      item:{id:'i1',name:'Cơ Peri P20 chuôi gỗ',price:2500000,stock:'con'},draft:'Dạ còn anh nhé, em ib anh ạ',
      events:[event('pcmt:11','comment','a','Cây này còn không shop',30*H)]}),
    person('fb:200','Khách Thử Một',{accs:['b'],waitSince:now-5*H,url:'https://www.facebook.com/200',
      item:{id:'i2',name:'Ngọn Predator 314',price:3200000,stock:'con'},draft:'Dạ còn ạ, giá 3tr2 bao ship',
      events:[event('pcmt:12','comment','b','Giao trong ngày được không? <img src=x onerror="window.__xss=1">',5*H,'open',{wait:'Đang tắt tự trả lời',approx:true}),
        event('pcmt:13','comment','b','Bao nhiêu vậy shop',7*H,'answered',{reply:'Dạ 3tr2 ạ'})],
      suggest:[{key:'msg:5',name:'Khách Thử Một',why:'cùng món trong 48 giờ'}]}),
    person('msg:4','<b>Khách lạ</b>',{channels:['cho'],waitSince:now-2*H,draft:'Dạ em chào anh, cây này còn ạ',
      events:[event('msg:4','cho','a','Alo shop ơi mình hỏi cây cơ hôm qua đăng, cho mình xin thêm ảnh ren với ngọn, mình ở Bình Thạnh tối qua xem được không',2*H)]}),
    person(ZALO,'Chị Demo Zalo',{channels:['zalo'],accs:['c'],waitSince:now-25*MIN,
      item:{id:'i3',name:'Bao cơ 3x5',price:650000,stock:'het'},
      events:[event('msg:6','zalo','c','Còn bao này không em',25*MIN)]}),
    person('pcmt:21','Người Ẩn Danh',{maybe:true,waitSince:now-40*MIN,
      events:[event('pcmt:21','comment','a','Hàng chính hãng không',40*MIN,'unsure')]}),
    person('fb:300','Khách Đã Mời',{status:'ib',accs:['b'],draft:'Em ib rồi ạ',
      item:{id:'i1',name:'Cơ Peri P20 chuôi gỗ',price:2500000,stock:'con'},
      events:[event('pcmt:31','comment','b','Xin giá',9*H,'answered',{reply:'Em ib anh nhé'})]}),
    person('fb:400','Khách Hẹn Mai',{status:'hen',nextAt:now+20*H,note:'Lãnh lương mới lấy',channels:['chat'],
      events:[event('msg:7','chat','a','Cuối tuần mình qua lấy',26*H,'answered')]}),
    person('fb:500','Khách Đã Xong',{status:'xong',channels:['chat'],events:[event('msg:8','chat','a','Ok cảm ơn shop',50*H,'closed')]})
  ];
  const accs=[{id:'a',name:'Acc Chính',checkedAt:now-3*H},{id:'b',name:'Acc Phụ',checkedAt:0},{id:'c',name:'Acc Ba',checkedAt:now-20*MIN}];
  const state={people,accs,web:2,fail:false,posts:[],gets:0,undo:new Map(),n:0};

  function get(params) {
    const tab=params.get('tab')||'can', q=(params.get('q')||'').toLowerCase(), acc=params.get('acc')||'';
    const rank=p=>[p.due?0:1,p.maybe?1:0,p.waitSince||0];
    const rows=state.people.filter(p=>(q?p.status!=='an':p.status===tab) && (!acc||p.accs.includes(acc)) && (!q||(p.name+p.events.map(e=>e.text).join(' ')).toLowerCase().includes(q)))
      .sort((a,b)=>{const x=rank(a),y=rank(b);return x[0]-y[0]||x[1]-y[1]||x[2]-y[2];});
    const count=status=>state.people.filter(p=>p.status===status).length;
    const waits=state.people.filter(p=>p.status==='can'), oldest=waits.reduce((a,b)=>b.waitSince<a.waitSince?b:a,waits[0]);
    return {now:Date.now(),summary:{can:count('can'),ib:count('ib'),oldest:oldest&&{name:oldest.name,waitSince:oldest.waitSince}},tabs:{can:count('can'),ib:count('ib'),hen:count('hen'),xong:count('xong')},
      accs:state.accs.map(a=>({...a,can:state.people.filter(p=>p.status==='can'&&p.accs.includes(a.id)).length,
        ib:state.people.filter(p=>p.status==='ib'&&p.accs.includes(a.id)).length})),web:state.web,rows,more:false};
  }
  function post(body) {
    state.posts.push(body);
    if(body.action==='undo') {
      const saved=state.undo.get(body.token);
      state.people=saved.people;state.accs=saved.accs;
      return {ok:true};
    }
    const token='t'+(++state.n);
    state.undo.set(token,structuredClone({people:state.people,accs:state.accs}));
    const p=state.people.find(x=>x.key===(body.key||body.a));
    const done={ok:true,undo:token};
    if(body.action==='answered') Object.assign(p,{status:'ib',due:false,nextAt:0,events:p.events.map(e=>({...e,state:'answered'}))});
    else if(body.action==='close') p.status='xong';
    else if(body.action==='notbuyer') state.people=state.people.filter(x=>x!==p);
    else if(body.action==='snooze') Object.assign(p,{nextAt:body.at,note:body.note||'',status:body.at?'hen':'can',due:false});
    else if(body.action==='item') p.item={id:body.itemId,name:'Món đã đổi',price:1000000,stock:'con'};
    else if(body.action==='checked') {
      state.accs.find(a=>a.id===body.acc).checkedAt=Date.now();
      state.people.forEach(x=>{if(x.status==='ib'&&x.accs.includes(body.acc))x.status='xong';});
    } else if(body.action==='merge') {
      p.merged.push(body.b);p.suggest=[];
    } else if(body.action==='different') p.suggest=[];
    else if(body.action==='split') p.merged=[];
    else if(body.action==='clear') state.people.forEach(x=>{if(x.status===body.tab)x.status='an';});
    else if(body.action==='sell') return {ok:true,undo:null,leadId:7,itemId:body.itemId};
    else if(body.action==='add') {
      const key='msg:'+(100+state.n);
      state.people.push(person(key,'Khách chưa rõ tên',{channels:[body.box],accs:[body.acc],waitSince:Date.now(),
        events:[event(key,body.box,body.acc,body.raw,0)]}));
      return {...done,key};
    }
    return done;
  }
  state.handle=route=>{
    const request=route.request(), url=new URL(request.url());
    if(request.method()==='POST') return route.fulfill({json:post(request.postDataJSON())});
    state.gets++;
    if(state.fail) return route.fulfill({status:500,json:{error:'Máy chủ đang bận'}});
    return route.fulfill({json:get(url.searchParams)});
  };
  state.person=person;state.event=event;
  return state;
};
module.exports.ZALO=ZALO;
