'use strict';

// Ghi trực tiếp khung đã dựng. Chỉ lấy tiếng từ tệp người dùng chọn.
window.StoryVideo = (() => {
  const recording = new WeakSet();

  function mixTracks(context, stream, audio, music, duration) {
    const output = context.createMediaStreamDestination();
    stream.addTrack(output.stream.getAudioTracks()[0]);
    if (audio && music.original > 0) {
      const original = context.createMediaStreamSource(new MediaStream([audio]));
      const volume = context.createGain();
      volume.gain.value = music.original;
      original.connect(volume).connect(output);
    }
    const track = context.createBufferSource();
    track.buffer = music.buffer;
    track.loop = true;
    track.loopStart = music.offset % track.buffer.duration;
    const volume = context.createGain();
    track.connect(volume).connect(output);
    return () => {
      const begin = context.currentTime;
      volume.gain.setValueAtTime(music.volume, begin);
      volume.gain.setValueAtTime(music.volume, begin + Math.max(0, duration - .25));
      volume.gain.linearRampToValueAtTime(0, begin + duration);
      track.start(begin, track.loopStart, duration);
      return begin;
    };
  }

  async function exportClip({ video, start, end, muted, draw, signal, onProgress, music }) {
    signal?.throwIfAborted();
    if (music && (!(music.buffer instanceof AudioBuffer) || !Number.isFinite(music.offset) ||
        music.offset < 0 || ![music.volume, music.original].every(n => Number.isFinite(n) && n >= 0 && n <= 1))) {
      throw new Error('Kiểm tra tệp nhạc, điểm bắt đầu và âm lượng.');
    }
    if (video && (!Number.isFinite(video.duration) || video.error || !video.videoWidth)) {
      throw new Error('Chờ video tải xong hoặc chọn lại tệp.');
    }
    const duration = video ? end - start : music?.duration;
    if (!Number.isFinite(duration) || duration <= 0 ||
        (video && (!Number.isFinite(start) || !Number.isFinite(end) || start < 0 ||
        start >= video.duration || end > video.duration + .001))) {
      throw new Error('Kiểm tra lại điểm đầu và cuối video.');
    }
    if (recording.has(video)) throw new Error('Đang xuất video này.');
    if (!window.MediaRecorder || !HTMLCanvasElement.prototype.captureStream ||
        (video && !muted && !video.captureStream) || (music && !window.AudioContext)) {
      throw new Error('Mở Radar bằng Chrome để xuất MP4.');
    }
    const original = video && {
      src:video.currentSrc, time:video.currentTime, paused:video.paused,
      loop:video.loop, muted:video.muted, rate:video.playbackRate,
    };
    const canvas = document.createElement('canvas');
    canvas.width = 1080;
    canvas.height = 1920;
    const events = new AbortController();
    const listen = (target, type, listener) => target?.addEventListener(type, listener, {signal:events.signal});
    let stream, source, recorder, frame, timeout, musicStart;
    const context = music && new AudioContext();
    const chunks = [];
    if (video) recording.add(video);
    try {
      const result = await new Promise((resolve, reject) => {
        let stopping = false;
        function deadline(milliseconds) {
          clearTimeout(timeout);
          timeout = setTimeout(() => reject(new Error('Xuất video quá lâu. Hãy thử một đoạn ngắn hơn.')), milliseconds);
        }
        function visible() {
          if (document.hidden) reject(new Error('Giữ thẻ Story ở phía trước trong lúc xuất video.'));
        }
        function finish() {
          if (stopping) return;
          stopping = true;
          cancelAnimationFrame(frame);
          video?.pause();
          deadline(15000);
          recorder.stop();
        }
        function tick() {
          try {
            const elapsed = video ? video.currentTime - start : context.currentTime - musicStart;
            if (elapsed >= duration || video?.ended) return finish();
            draw(canvas);
            onProgress?.(Math.max(0, elapsed / duration));
            if (!signal?.aborted) frame = requestAnimationFrame(tick);
          } catch (error) {
            reject(error);
          }
        }
        async function begin() {
          if (recorder || video?.seeking || video?.readyState < 2) return;
          draw(canvas);
          stream = canvas.captureStream(30);
          if (video && !muted) source = video.captureStream();
          const audio = source?.getAudioTracks()[0];
          const startMusic = music && mixTracks(context, stream, audio, music, duration);
          if (!music && audio) stream.addTrack(audio);
          const hasAudio = stream.getAudioTracks().length > 0;
          const mimeType = hasAudio ? 'video/mp4;codecs=avc1.42E028,mp4a.40.2' : 'video/mp4;codecs=avc1.42E028';
          if (!MediaRecorder.isTypeSupported(mimeType)) {
            throw new Error('Chrome trên máy chưa hỗ trợ xuất MP4' + (hasAudio ? ' có tiếng. Thử tắt tiếng.' : '.'));
          }
          recorder = new MediaRecorder(stream, {mimeType, videoBitsPerSecond:8000000, audioBitsPerSecond:128000});
          listen(recorder, 'dataavailable', e => {
            if (e.data.size) chunks.push(e.data);
          });
          listen(recorder, 'error', () => reject(new Error('Chrome chưa ghi được MP4. Hãy thử lại.')));
          listen(recorder, 'stop', () => {
            if (!stopping || !chunks.length) return reject(new Error('Video xuất chưa đủ. Hãy thử lại.'));
            resolve(new Blob(chunks, {type:'video/mp4'}));
          });
          if (context?.state === 'suspended') await context.resume();
          if (events.signal.aborted) return;
          deadline(duration * 1000 + 20000);
          recorder.start();
          if (video) await video.play();
          if (startMusic && !events.signal.aborted) musicStart = startMusic();
          if (!events.signal.aborted) tick();
        }

        listen(signal, 'abort', () => reject(signal.reason));
        listen(document, 'visibilitychange', visible);
        listen(video, 'error', () => reject(new Error('Không đọc được video này.')));
        listen(video, 'emptied', () => reject(new Error('Tệp video đã thay đổi.')));
        if (document.hidden) return visible();
        onProgress?.(0);
        if (signal?.aborted) return;
        deadline(15000);
        const ready = () => begin().catch(reject);
        if (!video) return ready();
        video.pause();
        video.loop = false;
        video.muted = true;
        video.playbackRate = 1;
        listen(video, 'seeked', ready);
        listen(video, 'loadeddata', ready);
        video.currentTime = start;
        ready();
      });
      onProgress?.(1);
      return result;
    } finally {
      events.abort();
      clearTimeout(timeout);
      cancelAnimationFrame(frame);
      if (recorder && recorder.state !== 'inactive') recorder.stop();
      for (const track of source?.getTracks() || []) track.stop();
      for (const track of stream?.getTracks() || []) track.stop();
      if (context) await context.close().catch(() => {});
      canvas.width = canvas.height = 0;
      if (video) {
        recording.delete(video);
        video.loop = original.loop;
        video.muted = original.muted;
        video.playbackRate = original.rate;
        if (video.currentSrc === original.src && !video.error) {
          video.pause();
          video.currentTime = original.time;
          if (!original.paused) await video.play().catch(() => {});
        }
      }
    }
  }

  return {export:exportClip};
})();
