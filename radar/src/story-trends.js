'use strict';

const SOURCE = 'https://tokchart.com/tiktok-trending-songs';
const SIX_HOURS = 6 * 60 * 60 * 1000;

function label(value) {
  return typeof value === 'string' ? value.replace(/\s+/g, ' ').trim().slice(0, 240) : '';
}

function parseChart(html) {
  const scripts = /<script\b[^>]*\btype\s*=\s*["']application\/ld\+json["'][^>]*>([\s\S]*?)<\/script\s*>/gi;
  for (const [, data] of html.matchAll(scripts)) {
    let page;
    try { page = JSON.parse(data); } catch { continue; }
    const rows = page?.mainEntity?.itemListElement;
    if (page?.['@type'] !== 'WebPage' || !Array.isArray(rows)) continue;
    const date = /^(\d{4}-\d{2}-\d{2})(?:T|$)/.exec(page.dateModified)?.[1];
    if (!date || !Number.isFinite(Date.parse(date)) || new Date(date).toISOString().slice(0, 10) !== date) continue;
    const songs = [];
    for (const row of rows) {
      const rank = row?.position;
      const title = label(row?.item?.name);
      const artists = row?.item?.byArtist;
      if (!title || !Array.isArray(artists) || !Number.isInteger(rank) || rank < 1 || rank > 10) continue;
      const artist = artists.map(a => label(a?.name)).filter(Boolean).join(', ');
      if (artist && !songs.some(s => s.rank === rank)) songs.push({rank, title, artist});
    }
    if (songs.length >= 5) return {date, songs:songs.sort((a,b) => a.rank - b.rank)};
  }
  throw new Error('Chưa đọc được bảng xếp hạng Tokchart.');
}

// Chỉ lấy siêu dữ liệu chung. Không chuyển tiếp tham số hay tiêu đề từ trình duyệt.
function createReader({get = fetch, now = Date.now} = {}) {
  let cache, expires = 0, loading;
  async function refresh() {
    try {
      const response = await get(SOURCE, {
        headers: {
          'User-Agent':'LC-Radar/' + require('../package.json').version + ' (+https://github.com/ngogiabao4work-coder/lc-cues; chart metadata)',
          Accept:'text/html',
        },
        redirect:'error', signal:AbortSignal.timeout(8000),
      });
      if (!response.ok || !response.headers.get('content-type')?.startsWith('text/html')) {
        await response.body?.cancel();
        throw new Error('Nguồn Tokchart chưa sẵn sàng.');
      }
      const chunks = [];
      let bytes = 0;
      for await (const chunk of response.body) {
        bytes += chunk.length;
        if (bytes > 1024 * 1024) throw new Error('Trang Tokchart quá lớn.');
        chunks.push(chunk);
      }
      cache = parseChart(Buffer.concat(chunks).toString('utf8'));
      expires = now() + SIX_HOURS;
      return {...cache, stale:false};
    } catch {
      return {date:cache?.date ?? null, songs:cache?.songs ?? [], stale:true};
    }
  }

  return function read() {
    if (cache && now() < expires) return Promise.resolve({...cache, stale:false});
    loading ||= refresh().finally(() => { loading = null; });
    return loading;
  };
}

module.exports = {read:createReader(), createReader};
