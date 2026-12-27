'use strict';

function storyMusic({draft, media, commit, toast, switchPanel}) {
  const $ = selector => document.querySelector(selector);
  let context, playing, gain, fade, current, decoded, loading;
  let playback = 0;
  const panel = $('#musicPanel');
  const duration = () => media.video ? draft().end - draft().start : draft().music.duration;

  function stop() {
    playback++;
    if (!playing) return;
    playing.onended = null;
    playing.stop();
    playing.disconnect();
    gain.disconnect();
    fade.disconnect();
    playing = null;
    $('#audition').textContent = 'Nghe thử';
    media.video?.pause();
  }

  async function read(file) {
    if (!context) context = new AudioContext({sampleRate:48000});
    const data = await file.arrayBuffer();
    return context.decodeAudioData(data);
  }

  function wave(buffer) {
    const el = $('#wave canvas');
    const ctx = el.getContext('2d');
    ctx.clearRect(0,0,el.width,el.height);
    const channel = buffer.getChannelData(0);
    const stride = channel.length / 150;
    ctx.fillStyle = getComputedStyle(document.body).getPropertyValue('--acc');
    for (let i=0; i<150; i++) {
      let peak = 0;
      for (let j=0; j<stride; j+=Math.max(1,Math.floor(stride/500))) {
        peak = Math.max(peak, Math.abs(channel[Math.floor(i*stride+j)] || 0));
      }
      const h = Math.max(3, Math.sqrt(peak)*118);
      ctx.fillRect(i*4,(132-h)/2,2.7,h);
    }
  }

  function sync() {
    const item = media.track();
    if (current !== item?.id) {
      stop();
      current = item?.id;
      decoded = null;
      panel.hidden = true;
      $('#sound').setAttribute('aria-pressed',false);
      if (item?.musicFile && item.music) {
        const file = item.musicFile;
        loading = read(file).then(buffer => {
          if (current === item.id && item.musicFile === file && draft().music) {
            decoded = buffer;
            wave(buffer);
            sync();
          }
        }).catch(() => toast('Chưa đọc lại được nhạc. Chọn lại tệp âm thanh.'));
      }
    }
    const mix = draft().music;
    const hasMusic = !!mix && !!item?.musicFile;
    $('#mix').hidden = !hasMusic;
    $('#sound').classList.toggle('attached',hasMusic);
    $('#export span').textContent = media.video || hasMusic ? 'Xuất MP4' : 'Tải ảnh';
    $('#pickMusic').textContent = hasMusic ? 'Đổi tệp nhạc' : '＋ Chọn tệp nhạc';
    $('#musicHelp').hidden = hasMusic;
    if (!hasMusic) return;
    $('#song').textContent = item.musicFile.name;
    $('#stillLabel').hidden = !!media.video;
    $('#originalLabel').hidden = !media.video;
    if (media.video) media.video.volume = draft().muted ? 0 : mix.original;
    $('#audition').disabled = !decoded;
    if (!decoded) return;
    $('#offset').max = Math.max(0,decoded.duration-.1);
    $('#offset').value = mix.offset;
    $('#startLabel').textContent = 'Bắt đầu ' + mix.offset.toFixed(1) + 's';
    $('#lengthLabel').textContent = decoded.duration.toFixed(1) + 's';
    for (const [selector,value,unit] of [['#still',mix.duration,'s'],['#volume',mix.volume*100,'%'],['#original',draft().muted ? 0 : mix.original*100,'%']]) {
      $(selector).value = Math.round(value);
      $(selector).previousElementSibling.value = Math.round(value) + unit;
    }
    $('#loop').textContent = decoded.duration - mix.offset < duration() ?
      'Đoạn nhạc này sẽ lặp cho đủ ' + duration().toFixed(1) + ' giây.' :
      'Kéo trên sóng âm để chọn đoạn nhạc.';
  }

  async function settings() {
    stop();
    if (!draft().music) return;
    await loading;
    if (!decoded) throw new Error('Hãy chọn lại nhạc trước khi xuất.');
    return { ...draft().music, buffer:decoded };
  }

  $('#pickMusic').onclick = () => $('#musicFile').click();
  $('#musicFile').onchange = async event => {
    const file = event.target.files[0];
    event.target.value = '';
    if (!file) return;
    stop();
    const id = draft().productId;
    $('#pickMusic').disabled = true;
    try {
      const buffer = await read(file);
      if (id !== draft().productId) return;
      if (!media.track()) await media.copySample();
      const track = media.track();
      track.musicFile = file;
      draft().music = {offset:0,duration:10,volume:.75,original:.25};
      decoded = buffer;
      wave(decoded);
      commit(true);
      open();
    } catch (error) {
      toast('Chưa ghép được nhạc. Chọn tệp MP3, WAV hoặc M4A đọc được.');
    } finally { $('#pickMusic').disabled = false; }
  };

  function open() {
    switchPanel();
    panel.hidden = false;
    $('#sound').setAttribute('aria-pressed',true);
    sync();
  }

  $('#sound').onclick = open;
  $('#removeMusic').onclick = () => {
    stop();
    delete draft().music;
    delete media.track().musicFile;
    if (media.video) media.video.volume = 1;
    decoded = null;
    commit(true);
  };

  for (const [selector,key,scale] of [['#offset','offset',1],['#volume','volume',100],['#original','original',100],['#still','duration',1]]) {
    $(selector).oninput = e => {
      if (scale === 1) stop();
      const value = +e.target.value/scale;
      draft().music[key] = value;
      if (key === 'original') draft().muted = !value;
      if (playing && key === 'volume') gain.gain.setTargetAtTime(value,context.currentTime,.02);
      sync();
    };
    $(selector).onchange = () => commit();
  }

  async function play(resume = false) {
    if (playing) return stop();
    if (!decoded) return toast('Chờ tải nhạc hoặc chọn lại tệp âm thanh.');
    const request = ++playback;
    try { await context.resume(); }
    catch { return toast('Chưa phát được âm thanh.'); }
    if (request !== playback) return;
    const video = media.video;
    if (video) {
      const {start, end} = draft();
      if (!resume || video.currentTime < start || video.currentTime >= end - .02) video.currentTime = start;
      try { await video.play(); } catch {
        if (request === playback) toast('Chưa phát được video.');
        return;
      }
      if (request !== playback || video.paused) return;
    }
    const config = draft().music;
    const elapsed = video ? Math.max(0,video.currentTime - draft().start) : 0;
    const remaining = duration() - elapsed;
    if (remaining <= 0) return;
    playing = context.createBufferSource();
    playing.buffer = decoded;
    playing.loop = true;
    playing.loopStart = config.offset;
    gain = context.createGain();
    // Mức âm lượng có thể đổi trong lúc nghe, độc lập với giảm âm ở cuối tin.
    fade = context.createGain();
    playing.connect(gain).connect(fade).connect(context.destination);
    const now = context.currentTime;
    gain.gain.setValueAtTime(config.volume,now);
    fade.gain.setValueAtTime(Math.min(1,remaining / .25),now + Math.max(0,remaining-.25));
    fade.gain.linearRampToValueAtTime(0,now + remaining);
    playing.onended = stop;
    // Nhạc chỉ lặp từ điểm đã chọn đến cuối tệp, kể cả sau khi tua video.
    const offset = config.offset + elapsed % (decoded.duration - config.offset);
    playing.start(now, offset, remaining);
    $('#audition').textContent = 'Dừng nghe';
  }

  $('#audition').onclick = () => play();
  document.addEventListener('visibilitychange', () => { if (document.hidden) stop(); });
  return {sync,settings,stop,play};
}
