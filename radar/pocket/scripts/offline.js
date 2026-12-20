import {choose} from '../public/find.js';
import {$,copy,dialog,state,stock,html,textarea,icon,date} from '../public/common.js';

const data=JSON.parse($('#catalog').textContent);
$('#catalog').remove();
state.products=data.products.map(p=>({...p,photo:data.images[p.photo],photos:p.photos.map(path=>data.images[path])}));
$('#asof').textContent='Kho ngày '+date(data.asOf);
function ask(codes,need){
  const links=codes.map(code=>`<a class="btn" href="https://lccues.com/p/${encodeURIComponent(code)}/" rel="noreferrer" target="_blank">
    Xem ${html(stock(code).name)} trên web ${icon('right')}</a>`).join('');
  const draft=codes.length?need:'Long ơi, mình muốn tìm '+need+'.';
  dialog('Hỏi Long',`<div class="stack compact-stack">
    ${textarea('message','Lời nhắn','',draft,1500)}
    <button class="btn primary" id="clipboard">${icon('copy')} Chép để gửi qua Zalo hoặc Messenger</button>
    <small>Bác dán vào cuộc trò chuyện với Long để hỏi giá và tình trạng hiện tại.</small>
    ${links||'<a href="https://lccues.com/" class="btn" rel="noreferrer" target="_blank">Xem kho trên web</a>'}
  </div>`);
  $('#clipboard').onclick=e=>copy($('[name=message]').value,e.currentTarget);
}
choose(ask);
