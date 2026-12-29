'use strict';

window.createHero = function ({$,state,featured,itemLink,icon,esc,imageUrl}) {
  const art = $('#hero-art'), controls = $('#picked'), home = $('#home');
  let timer, current, playing = !matchMedia('(prefers-reduced-motion: reduce)').matches;
  let count = 0;
  function schedule() {
    clearTimeout(timer);
    if (!playing || count < 2 || home.hidden || document.hidden || $('.hero').getBoundingClientRect().bottom <= 0) return;
    timer = setTimeout(() => {
      if ($('dialog[open]') || controls.querySelector('a:focus, a:hover')) return schedule();
      state.slide++;
      render();
    }, (state.site.backgrounds?.seconds || 8) * 1000);
  }
  function syncTop() {
    const bar = $('.top');
    const atHome = !home.hidden && !$('.hero').hidden;
    const progress = atHome ? Math.min(1, Math.max(0, scrollY / 140)) : 1;
    bar.style.setProperty('--progress', progress);
    bar.classList.toggle('on-sand', progress >= 0.5);
    bar.classList.toggle('clear', atHome && scrollY < 30);
  }
  function playButton() {
    const btn = $('#lc-play');
    btn.title = playing ? 'Tạm dừng chuyển ảnh' : 'Tiếp tục chuyển ảnh';
    btn.setAttribute('aria-label',btn.title);
    btn.innerHTML = '<svg viewBox="0 0 24 24" fill="currentColor" aria-hidden="true"><path d="'+
      (playing ? 'M6 4h4v16H6zm8 0h4v16h-4z' : 'M6 3v18l15-9z')+'"/></svg>';
  }
  function setup(length) {
    if (count === length) return;
    count = length;
    controls.replaceChildren();
    if (!count) return;
    controls.innerHTML = '<div id="hero-name"></div>';
    if (count === 1) return;
    controls.insertAdjacentHTML('beforeend','<div class="hero-controls">'+
      '<button class="icon" data-act="prev" aria-label="Ảnh trước">'+icon('left')+'</button>'+
      '<button class="icon" id="lc-play"></button>'+
      '<button class="icon" data-act="next" aria-label="Ảnh tiếp">'+icon('right')+'</button></div>');
    $('#lc-play').onclick = () => {
      playing = !playing;
      playButton();
      schedule();
    };
    playButton();
  }
  function paint(image, slide) {
    const focus = (slide.x ?? 50)+'% '+(slide.y ?? 50)+'%';
    image.style.objectPosition = focus;
    image.style.transformOrigin = focus;
    image.style.transform = 'scale('+(slide.zoom || 100)/100+')';
    image.style.filter = 'brightness('+(slide.light || 100)+'%)';
  }
  function render() {
    clearTimeout(timer);
    if (home.hidden) return;
    const backgrounds = state.site.backgrounds;
    const custom = backgrounds?.useSlides && backgrounds.slides;
    const illustrated = !custom?.length;
    if (art.classList.contains('illustrated') !== illustrated) {
      art.classList.toggle('illustrated', illustrated);
      art.replaceChildren();
      controls.querySelector('#hero-name')?.replaceChildren();
    }
    const slides = !illustrated ? custom : featured(state.products,state.site.showcase,state.held).map(product => {
      const photos = product.photos;
      const photo = state.site.showcase?.codes?.includes(product.code) ? photos[0] : photos[1] || photos[0];
      return {product,src:imageUrl(photo.thumb || photo.src),y:65};
    });
    setup(slides.length);
    art.classList.toggle('fallback', !count);
    if (!count) {
      current = null;
      art.replaceChildren();
      return;
    }
    state.slide = (state.slide + count) % count;
    const slide = slides[state.slide];
    const product = slide.product || (slide.unitKey && state.products.find(p => p.unitKey === slide.unitKey));
    const title = esc(slide.title || product?.name);
    const label = product ? '<a href="'+itemLink(product.code)+'"><span>'+title+'</span>'+icon('upRight')+'</a>'
      : '<span>'+title+'</span>'+(slide.sold ? '<small>Đã bán</small>' : '');
    const draft = location.pathname.startsWith('/web-preview/') && window.parent !== window;
    const src = slide.src || (draft ? '/api/web/photo?background='+slide.id : 'img/hero-'+slide.id+'.webp');
    const previous = art.querySelector('.show');
    if (previous?.getAttribute('src') === src) {
      current = previous;
      paint(previous,slide);
      $('#hero-name').innerHTML = label;
      schedule();
      return;
    }
    const image = current = new Image();
    image.alt = '';
    image.className = 'entering';
    image.fetchPriority = 'high';
    paint(image,slide);
    image.onload = () => {
      if (image !== current) return;
      art.replaceChildren(...(previous ? [previous,image] : [image]));
      $('#hero-name').innerHTML = label;
      image.getBoundingClientRect();
      image.classList.replace('entering','show');
      if (previous) {
        previous.classList.remove('show');
        setTimeout(() => previous.remove(),1600);
      }
      schedule();
    };
    image.onerror = () => {
      if (image !== current) return;
      art.classList.add('fallback');
      art.replaceChildren();
      $('#hero-name').replaceChildren();
      schedule();
    };
    image.src = src;
  }
  new MutationObserver(() => { syncTop(); schedule(); }).observe(home,{attributes:true,attributeFilter:['hidden'],subtree:false});
  window.addEventListener('scroll',syncTop,{passive:true});
  new IntersectionObserver(schedule).observe($('.hero'));
  document.addEventListener('visibilitychange',schedule);
  syncTop();
  return render;
};
