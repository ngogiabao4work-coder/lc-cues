'use strict';

const byId = id => document.getElementById(id);
const fold = text => text.normalize('NFD').replace(/\p{M}/gu, '').toLowerCase().replaceAll('đ', 'd').trim();

function setupFilters(form) {
  const products = [...byId('products').children], past = [...byId('past').children];
  const toggle = byId('toggle'), price = byId('price'), sort = byId('sort');
  const min = byId('min'), max = byId('max');
  let lastRange = ['', ''];
  const facets = ['type', 'brand', 'joint'];
  const digits = field => field.value.replace(/\D/g, '');
  const currency = number => number.toLocaleString('vi-VN');

  function apply() {
    const term = fold(byId('query').value);
    const low = Number(digits(min)), high = digits(max) ? Number(digits(max)) : Infinity;
    const hasRange = !!(digits(min) || digits(max));
    const invalid = low > high;
    byId('error').hidden = !invalid;
    byId('apply').disabled = invalid;
    price.querySelector('span').textContent = !hasRange ? 'Khoảng giá' :
      currency(low) + (high < Infinity ? ' – ' + currency(high) : ' trở lên');
    byId('clear').hidden = !(term || hasRange || facets.some(key => byId(key).value));
    if (invalid) return;
    lastRange = [min.value, max.value];

    function matches(card) {
      return fold(card.querySelector('h3').textContent).includes(term) &&
        facets.every(key => !byId(key).value || byId(key).value === card.dataset[key]);
    }
    const visible = products.filter(card => {
      const value = card.dataset.price;
      card.hidden = !matches(card) || (hasRange && (!value || +value < low || +value > high));
      return !card.hidden;
    });
    if (sort.selectedIndex) {
      const factor = sort.selectedIndex === 1 ? 1 : -1;
      visible.sort((a, b) => {
        const x = a.dataset.price, y = b.dataset.price;
        if (!x || !y) return Number(!x) - Number(!y);
        return factor * (x - y);
      });
    }
    byId('products').append(...visible);
    byId('count').textContent = '(' + visible.length + ')';
    byId('empty').hidden = !!visible.length;
    // Món đã bán không có giá công khai để lọc hay sắp xếp theo giá.
    let found = 0;
    for (const card of past) {
      card.hidden = !matches(card);
      if (!card.hidden) found++;
    }
    byId('sold-count').textContent = '(' + found + ')';
    byId('no-sold').hidden = !!found;
  }

  function closePrice() {
    if (byId('error').hidden) price.open = false;
    else max.focus();
  }
  toggle.addEventListener('click', () => {
    closePrice();
    if (!price.open) toggle.setAttribute('aria-expanded', toggle.getAttribute('aria-expanded') !== 'true');
  });
  form.addEventListener('input', event => {
    const field = event.target;
    if (field === min || field === max) {
      const value = digits(field);
      field.value = value ? currency(Number(value)) : '';
    }
    apply();
  });
  sort.addEventListener('change', apply);
  form.addEventListener('submit', event => { event.preventDefault(); closePrice(); });
  form.addEventListener('reset', () => {
    price.open = false;
    queueMicrotask(apply);
  });
  byId('apply').addEventListener('click', closePrice);
  // Đóng bằng tiêu đề hoặc Escape không được để khoảng sai làm kẹt tìm kiếm.
  price.addEventListener('toggle', () => {
    if (!price.open && !byId('error').hidden) {
      [min.value, max.value] = lastRange;
      apply();
    }
  });
  document.addEventListener('click', event => {
    if (price.open && !price.contains(event.target)) closePrice();
  });
  price.addEventListener('keydown', event => {
    if (event.key === 'Escape') {
      price.open = false;
      price.querySelector('summary').focus();
    }
  });
  window.addEventListener('pageshow', apply);
}

function setupGallery(slides) {
  const thumbs = byId('thumbs');
  if (!thumbs) return;
  const buttons = [...thumbs.children];
  const position = () => Math.round(slides.scrollLeft / slides.clientWidth);
  const go = index => {
    const next = (index + buttons.length) % buttons.length;
    slides.scrollTo({ left: next * slides.clientWidth });
  };
  buttons.forEach((button, index) => button.addEventListener('click', () => go(index)));
  byId('prev').addEventListener('click', () => go(position() - 1));
  byId('next').addEventListener('click', () => go(position() + 1));
  slides.addEventListener('keydown', event => {
    if (event.key !== 'ArrowLeft' && event.key !== 'ArrowRight') return;
    event.preventDefault();
    go(position() + (event.key === 'ArrowLeft' ? -1 : 1));
  });
  slides.addEventListener('scroll', () => {
    const index = position();
    if (!buttons[index] || buttons[index].getAttribute('aria-current') === 'true') return;
    buttons.forEach((button, i) => button.setAttribute('aria-current', i === index));
    thumbs.scrollTo({ left: buttons[index].offsetLeft - (thumbs.clientWidth - buttons[index].offsetWidth) / 2 });
  });
}

if (byId('filters')) setupFilters(byId('filters'));
if (byId('slides')) setupGallery(byId('slides'));
