'use strict';
if (!require('./has-browser')()) return;

const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const os = require('node:os');
const { execFileSync } = require('node:child_process');
const test = require('node:test');
const { chromium } = require('playwright-core');
const { ffmpegPath } = require('../src/web/video');

// Đo từng âm thử độc lập để phát hiện khi xuất thiếu tiếng gốc hoặc nhạc.
function amplitude(pcm, hz, from, to) {
  let sin = 0, cos = 0;
  const first = Math.round(from * 48000), last = Math.round(to * 48000);
  for (let i = first; i < last; i++) {
    const sample = pcm.readInt16LE(i * 2);
    const phase = 2 * Math.PI * hz * i / 48000;
    sin += sample * Math.sin(phase);
    cos += sample * Math.cos(phase);
  }
  return 2 * Math.hypot(sin, cos) / (last - first);
}

test('Story · cắt video cục bộ, ghi MP4 dọc có tiếng hoặc tắt tiếng, hủy và phục hồi trình soạn', async t => {
  const ffmpeg = await ffmpegPath();
  if (!ffmpeg) return t.skip('Cần FFmpeg để tạo video mẫu.');
  const ffprobe = path.join(path.dirname(ffmpeg), 'ffprobe');
  const options = { windowsHide:true, timeout:20000 };
  try { execFileSync(ffprobe, ['-version'], options); }
  catch { return t.skip('Cần ffprobe để kiểm tra video.'); }

  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'story-video-'));
  t.after(() => fs.rmSync(dir, { recursive:true, force:true, maxRetries:3 }));
  const clip = path.join(dir, 'sample.mp4');
  execFileSync(ffmpeg, [
    '-v','error','-loop','1','-i',path.join(__dirname,'../public/story-media/maple-1.webp'),
    '-f','lavfi','-i','sine=frequency=440:duration=4','-t','4','-vf','scale=180:320',
    '-c:v','libx264','-pix_fmt','yuv420p','-c:a','aac','-movflags','+faststart',clip,
  ], options);
  const browser = await chromium.launch({headless:true, executablePath:process.env.LCR_CHROME});
  t.after(() => browser.close());
  const page = await browser.newPage();
  const errors = [];
  page.on('pageerror', error => errors.push(error.message));
  await page.setContent('<input type="file"><video></video>');
  await page.addScriptTag({path:path.join(__dirname,'../public/story-video.js')});
  if (!await page.evaluate(() => MediaRecorder.isTypeSupported('video/mp4;codecs=avc1.42E028,mp4a.40.2'))) {
    return t.skip('Cần Chrome hỗ trợ H.264 và AAC.');
  }
  await page.setInputFiles('input', clip);
  await page.evaluate(async () => {
    const video = document.querySelector('video');
    video.src = URL.createObjectURL(document.querySelector('input').files[0]);
    await new Promise((resolve, reject) => {
      video.onloadedmetadata = resolve;
      video.onerror = () => reject(video.error);
    });
    video.loop = true;
    video.playbackRate = 1.5;
    video.currentTime = .25;
    const buffer = new AudioBuffer({ numberOfChannels:1, length:36000, sampleRate:48000 });
    const samples = buffer.getChannelData(0);
    // 0,25 giây đầu im lặng để kiểm tra điểm bắt đầu khi lặp.
    for (let i = 12000; i < samples.length; i++) samples[i] = .2 * Math.sin(2 * Math.PI * 880 * i / 48000);
    window.exportSample = async mode => {
      const controller = new AbortController();
      const still = mode === 'still';
      const music = ['mix','muted','still','abort'].includes(mode)
        ? { buffer, offset:.25, volume:.5, original:.5, duration:1.6 } : undefined;
      const progress = [];
      const times = [];
      const draw = canvas => {
        times.push(video.currentTime);
        if (mode === 'error' && times.length === 3) throw new Error('draw failed');
        const ctx = canvas.getContext('2d');
        if (!still) ctx.drawImage(video, 0, 0, canvas.width, canvas.height);
        ctx.fillStyle = '#ff0000';
        ctx.fillRect(0, 0, 100, 100);
      };
      let data, failure;
      try {
        const blob = await StoryVideo.export({
          video:still ? null : video, start:1, end:mode === 'invalid' ? .5 : 2.6,
          muted:mode === 'silent' || mode === 'muted', music,
          draw, signal:controller.signal, onProgress:value => {
            progress.push(value);
            if (mode === 'abort' && value > .05) controller.abort();
          },
        });
        data = await new Promise(resolve => {
          const reader = new FileReader();
          reader.onload = () => resolve(reader.result);
          reader.readAsDataURL(blob);
        });
      } catch (error) {
        failure = { name:error.name, message:error.message };
      }
      return {data, failure, progress, times,
        state:[video.paused, video.loop, video.muted, video.playbackRate, video.currentTime]};
    };
  });
  for (const mode of ['invalid','abort','error','sound','silent','mix','muted','still']) {
    const result = await page.evaluate(value => window.exportSample(value), mode);
    assert.deepEqual(result.state, [true, true, false, 1.5, .25]);
    if (mode === 'invalid') assert.match(result.failure.message, /điểm đầu/);
    else if (mode === 'abort') assert.equal(result.failure.name, 'AbortError');
    else if (mode === 'error') assert.equal(result.failure.message, 'draw failed');
    else {
      assert.equal(result.failure, undefined);
      assert.equal(result.progress[0], 0);
      assert.equal(result.progress.at(-1), 1);
      if (mode !== 'still') {
        assert.ok(result.times[0] >= .99 && result.times[0] <= 1.05);
        assert.ok(result.times.at(-1) > 2.2 && result.times.at(-1) < 2.6);
      }
      assert.match(result.data, /^data:video\/mp4;base64,/);
      const out = path.join(dir, mode + '.mp4');
      fs.writeFileSync(out, Buffer.from(result.data.split(',')[1], 'base64'));
      const probe = JSON.parse(execFileSync(ffprobe, ['-v','error','-of','json','-show_streams','-show_format',out], options));
      const picture = probe.streams.find(s => s.codec_type === 'video');
      const audio = probe.streams.find(s => s.codec_type === 'audio');
      assert.deepEqual([picture.codec_name,picture.width,picture.height], ['h264',1080,1920]);
      assert.ok(Math.abs(Number(probe.format.duration) - 1.6) < .4, probe.format.duration);
      const [r, g, b] = execFileSync(ffmpeg, [
        '-v','error','-ss','0.5','-i',out,'-vf','crop=16:16:20:20','-frames:v','1','-pix_fmt','rgb24','-f','rawvideo','-',
      ], options);
      assert.ok(r > 220 && g < 20 && b < 20, 'Thiếu lớp màu đỏ đã vẽ trên video.');
      if (mode === 'silent') assert.equal(audio, undefined);
      else {
        assert.equal(audio.codec_name,'aac');
        const pcm = execFileSync(ffmpeg, ['-v','error','-i',out,'-vn','-ac','1','-ar','48000','-f','s16le','-'],options);
        const original = amplitude(pcm, 440, .25, .35);
        const backing = amplitude(pcm, 880, .55, .65);
        if (mode === 'sound' || mode === 'mix') assert.ok(original > 400, 'Thiếu tiếng video gốc.');
        else assert.ok(original < 100, 'Còn tiếng video gốc sau khi tắt tiếng.');
        if (mode !== 'sound') {
          assert.ok(backing > 500, 'Thiếu nhạc hoặc lặp sai điểm đầu.');
          const end = pcm.length / 2 / 48000;
          const faded = amplitude(pcm, 880, end - .08, end - .02);
          assert.ok(faded < backing * .65, 'Nhạc chưa nhỏ dần ở cuối.');
        }
      }
    }
  }
  assert.deepEqual(errors, []);
});
