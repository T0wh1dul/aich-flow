// Tests engine.mjs with a scripted microphone and the fake ElevenLabs: no real sound, nothing sent. Takes about a minute.
//   node engine-test.mjs <path to app\> <empty work folder> [path to ffmpeg.exe]
// Every case gets its own copy of the app, so they run side by side and never touch the installed one.
import fs from 'node:fs';
import net from 'node:net';
import path from 'node:path';
import { spawn } from 'node:child_process';
import { fileURLToPath, pathToFileURL } from 'node:url';
const [app, work, ffmpeg = 'ffmpeg'] = process.argv.slice(2).map((p) => path.resolve(p));
const here = path.dirname(fileURLToPath(import.meta.url));
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
let bad = 0;
const lines = [];

async function flow(name, device, config = {}, mode = 'ok') {
  const dir = path.join(work, name);
  fs.mkdirSync(path.join(dir, 'data', 'audio'), { recursive: true });
  for (const f of ['core.mjs', 'engine.mjs']) fs.copyFileSync(path.join(app, f), path.join(dir, f));
  for (const f of ['mock-api.mjs', 'fake-mic.mjs']) fs.copyFileSync(path.join(here, f), path.join(dir, f));
  const real = fs.readFileSync(path.join(dir, 'engine.mjs'), 'utf8');
  const faked = real.replace('spawn(ffmpegPath(cfg), micArgs(cfg.device)', `spawn(process.execPath, ['${path.join(dir, 'fake-mic.mjs').replaceAll('\\', '/')}', cfg.device]`);
  if (faked === real) throw new Error('the microphone line in engine.mjs changed: update this test');
  fs.writeFileSync(path.join(dir, 'engine.mjs'), faked.replace('CLEAN_FIRST_MS = 120_000', 'CLEAN_FIRST_MS = 1500').replace('CLEAN_RETRY_MS = 300_000', 'CLEAN_RETRY_MS = 500'));
  fs.writeFileSync(path.join(dir, 'mode.txt'), mode);
  fs.writeFileSync(path.join(dir, 'config.json'), JSON.stringify({ elevenlabs_api_key: 'fake-key-for-tests-000000', device: JSON.stringify(device), device_name: 'Test Mic', ffmpeg_path: ffmpeg, ...config }));
  const f = { dir, got: [], async launch() {
    const pipe = `aich-test-${process.pid}-${name}-${Date.now()}`;
    f.child = spawn(process.execPath, [path.join(dir, 'engine.mjs'), pipe], { stdio: ['ignore', 'ignore', 'inherit'], env: { ...process.env, NODE_OPTIONS: '--import=' + pathToFileURL(path.join(dir, 'mock-api.mjs')) }, windowsHide: true });
    f.gone = new Promise((r) => f.child.on('exit', r));
    for (let i = 0; ; i++) {
      f.sock = await new Promise((r) => { const s = net.connect('\\\\.\\pipe\\' + pipe, () => r(s)); s.on('error', () => r(null)); });
      if (f.sock) break;
      if (i > 300) throw new Error(name + ': engine did not start');
      await sleep(50);
    }
    let rest = '';
    f.sock.setEncoding('utf8');
    f.sock.on('data', (s) => { const l = (rest + s).split('\n'); rest = l.pop(); for (const x of l) f.got.push({ at: Date.now(), x }); });
    f.sock.on('error', () => {});
  },
  say: (s) => f.sock.write(s + '\n'),
  async until(re, ms = 15000) { const t = Date.now(); for (;;) { const m = f.got.find((l) => re.test(l.x)); if (m) return { ms: Math.max(0, m.at - t), x: m.x }; if (Date.now() - t > ms) return { ms: -1, x: '(never came)' }; await sleep(10); } },
  log: () => fs.readFileSync(path.join(dir, 'data', 'events.log'), 'utf8'),
  calls: () => { try { return fs.readFileSync(path.join(dir, 'calls.txt'), 'utf8').trim().split('\n').length; } catch { return 0; } },
  wavs: () => fs.readdirSync(path.join(dir, 'data', 'audio')).filter((n) => n.endsWith('.wav')).map((n) => (fs.statSync(path.join(dir, 'data', 'audio', n)).size - 44) / 32000),
  ok(what, yes, detail = '') { if (!yes) bad++; lines.push(`${yes ? 'PASS' : 'FAIL'} ${name}: ${what}${detail !== '' ? `  [${detail}]` : ''}`); },
  async quit() { f.sock.destroy(); const done = await Promise.race([f.gone.then(() => true), sleep(8000)]); f.ok('engine ends with the hotkey script', done === true); if (!done) f.child.kill(); } };
  await f.launch();
  return f;
}

const quick = {
  async warm() {
    const f = await flow('warm', { delay: 300 }, { mic_standby_seconds: 2 });
    f.say('start 1'); await f.until(/^live 1/); await sleep(1000); f.say('stop 1');
    const t = await f.until(/^text 1 ok/); f.ok('text arrives', t.ms >= 0, t.x);
    const times = [];
    for (let n = 2; n <= 6; n++) { await sleep(500); f.say('start ' + n); const l = await f.until(new RegExp('^live ' + n)); times.push(l.ms); await sleep(n === 2 ? 1000 : 200); f.say('stop ' + n); await f.until(new RegExp('^ended ' + n)); }
    f.ok('next presses are live at once', Math.min(...times) >= 0 && times.sort((a, b) => a - b)[2] < 60, times.join(', ') + ' ms');
    await f.until(/^text 2 ok/);
    const w = f.wavs()[1]; f.ok('includes the moment before the press', w > 1.25 && w < 1.9, w.toFixed(2) + ' s for 1 s held');
    await sleep(3000); f.ok('microphone turns off after standby', /microphone off/.test(f.log())); await f.quit();
  },
  async slowstart() {
    const f = await flow('slowstart', { delay: 4000 }, { mic_standby_seconds: 0 });
    f.say('start 1'); await f.until(/^live 1/); await sleep(300); f.say('stop 1'); await f.until(/^ended 1/); await sleep(300);
    f.say('start 2'); await sleep(3500); f.ok('an old "ended" does not stop a slow new recording', !f.got.some((l) => /^ended 2/.test(l.x)));
    await f.until(/^live 2/); await sleep(2000); f.say('stop 2'); const e = await f.until(/^ended 2/);
    f.ok('slow start still records', e.x === 'ended 2 hotkey ok', e.x); await f.until(/^text 2/); await f.quit();
  },
  async tooshort() {
    const f = await flow('tooshort', { delay: 2500 });
    f.say('start 1'); await sleep(500); f.say('stop 1'); const e = await f.until(/^ended 1/); f.ok('says why nothing was recorded', /none Too short/.test(e.x), e.x);
    f.say('start 2'); const l = await f.until(/^live 2/); f.ok('next press reuses the starting microphone', l.ms >= 0 && f.log().match(/microphone ready/g).length === 1, l.ms + ' ms'); await sleep(500); f.say('stop 2'); await f.until(/^text 2/); await f.quit();
  },
  async rapid() {
    const f = await flow('rapid', {});
    f.say('start 1'); await f.until(/^live 1/); await sleep(800); f.say('stop 1\nstart 2'); await sleep(800); f.say('stop 2');
    const a = await f.until(/^text 1 ok/), b = await f.until(/^text 2 ok/); f.ok('stop and start in the same moment keeps both', a.ms >= 0 && b.ms >= 0 && f.wavs().length === 2, f.wavs().map((x) => x.toFixed(2)).join(' s, ') + ' s'); await f.quit();
  },
  async missing() {
    const f = await flow('missing', { error: 'Could not find audio only device with name [x]' });
    f.say('start 1'); const e = await f.until(/^ended 1/); f.ok('names the missing microphone', /mic-missing none Your microphone "Test Mic"/.test(e.x), e.x); await f.quit();
  },
  async unplugged() {
    const f = await flow('unplugged', { plan: [['voice', 1.5], ['die', 0]] });
    f.say('start 1'); const e = await f.until(/^ended 1/); f.ok('unplugged while speaking keeps the audio', e.x === 'ended 1 mic-lost ok', e.x); await f.until(/^text 1/);
    f.say('start 2'); const l = await f.until(/^live 2/); f.ok('works again after that', l.ms >= 0); f.say('stop 2'); await f.until(/^ended 2/); await f.quit();
  },
  async limit() { const f = await flow('limit', {}, { max_recording_seconds: 2 }); f.say('start 1'); const e = await f.until(/^ended 1/); f.ok('longest time ends it', e.x === 'ended 1 limit ok', e.x); await f.until(/^text 1/); await f.quit(); },
  async nonet() { const f = await flow('nonet', {}, {}, 'down'); f.say('start 1'); await f.until(/^live 1/); await sleep(600); f.say('stop 1'); const t = await f.until(/^text 1/, 20000); f.ok('no internet: reported and kept', /^text 1 error Could not reach/.test(t.x) && f.wavs().length === 1, t.x.slice(0, 60)); await f.quit(); },
  async nokey() { const f = await flow('nokey', {}, { elevenlabs_api_key: '' }); f.say('start 1'); const e = await f.until(/^ended 1/); f.ok('no API key: says so', /error The app is not set up/.test(e.x)); await f.quit(); },
  async crash() {
    const f = await flow('crash', {}); f.say('start 1'); await f.until(/^live 1/); await sleep(1500); f.child.kill(); await f.gone; await sleep(3500);
    await f.launch(); await sleep(500); f.ok('audio from a crash is recovered', f.wavs().length === 1 && f.wavs()[0] > 1, f.wavs().join()); f.say('start 2'); await f.until(/^live 2/); await sleep(500); await f.quit();
    f.ok('leaving while recording saves the audio', f.wavs().length === 2);
  },
};
/** Six old recordings and what must happen to them after 14 days. */
function oldAudio(f) {
  const id = (days, ms) => { const d = new Date(Date.now() - days * 86_400_000), p = (x) => String(x).padStart(2, '0'); return `${d.getFullYear()}${p(d.getMonth() + 1)}${p(d.getDate())}_${p(d.getHours())}${p(d.getMinutes())}${p(d.getSeconds())}_${ms}`; };
  const all = { written: id(20, '001'), failed: id(20, '002'), unknown: id(20, '003'), silent: id(20, '004'), retried: id(20, '005'), recent: id(13, '006') };
  for (const i of Object.values(all)) fs.writeFileSync(path.join(f.dir, 'data', 'audio', i + '.wav'), Buffer.alloc(2000));
  fs.writeFileSync(path.join(f.dir, 'data', 'transcripts.jsonl'), [{ id: all.written, text: 'a' }, { id: all.failed, failed: true }, { id: all.silent, empty: true }, { id: all.retried, failed: true }, { id: all.retried, text: 'b' }, { id: all.recent, text: 'c' }].map((x) => JSON.stringify(x)).join('\n') + '\n');
  return () => Object.keys(all).filter((k) => fs.existsSync(path.join(f.dir, 'data', 'audio', all[k] + '.wav'))).join(' ');
}
Object.assign(quick, {
  async cleanup() {
    const f = await flow('cleanup', {}), left = oldAudio(f);
    f.say('start 1'); await f.until(/^live 1/); await sleep(2500); f.ok('nothing is deleted while recording', left().split(' ').length === 6, left()); f.say('stop 1'); await f.until(/^text 1/); await sleep(1500);
    f.ok('old audio with text goes, the rest stays', left() === 'failed unknown recent', left()); f.ok('the text stays', fs.readFileSync(path.join(f.dir, 'data', 'transcripts.jsonl'), 'utf8').trim().split('\n').length === 7); f.ok('and it is in the log', /deleted 3 recordings older than 14 days/.test(f.log())); await f.quit();
  },
  async keepall() { const f = await flow('keepall', {}, { keep_audio_days: 0 }), left = oldAudio(f); await sleep(2500); f.ok('"forever" deletes nothing', left().split(' ').length === 6); await f.quit(); },
});
const long = {
  async novoice() { const f = await flow('novoice', { plan: [['quiet', 600]] }); f.say('start 1'); await f.until(/^live 1/); f.say('latched 1'); const c = await f.until(/^level 1 \S+ \S+ 5/), e = await f.until(/^ended 1/, 20000);
    f.ok('no voice after a tap stops at 10 s, with a countdown', c.ms >= 0 && e.x === 'ended 1 no-voice ok' && Math.abs(c.ms + e.ms - 10000) < 700, ((c.ms + e.ms) / 1000).toFixed(1) + ' s'); const t = await f.until(/^text 1/); f.ok('silence is never sent', /^text 1 silence/.test(t.x) && f.calls() === 0); await f.quit(); },
  async pause() { const f = await flow('pause', { plan: [['voice', 3], ['quiet', 600]] }); f.say('start 1'); await f.until(/^live 1/); f.say('latched 1'); const e = await f.until(/^ended 1/, 30000); f.ok('a pause after speaking stops at 20 s and keeps the text', e.x === 'ended 1 pause ok' && Math.abs(e.ms - 23000) < 900, (e.ms / 1000).toFixed(1) + ' s'); const t = await f.until(/^text 1/); f.ok('its text arrives', /^text 1 ok/.test(t.x)); await f.quit(); },
  async held() { const f = await flow('held', { plan: [['quiet', 600]] }); f.say('start 1'); await f.until(/^live 1/); await sleep(24000); f.ok('holding the key never stops for silence', !f.got.some((l) => /^ended/.test(l.x))); f.say('stop 1'); await f.until(/^text 1/); await f.quit(); },
  async shortpause() { const f = await flow('shortpause', { plan: [['voice', 2], ['quiet', 13], ['voice', 600]] }); f.say('start 1'); await f.until(/^live 1/); f.say('latched 1'); await sleep(18000); f.ok('a 13 s pause does not stop it', !f.got.some((l) => /^ended/.test(l.x))); f.say('stop 1'); await f.until(/^text 1/); await f.quit(); },
  async stuck() { const f = await flow('stuck', { plan: [['nothing', 600]] }); f.say('start 1'); const e = await f.until(/^ended 1/, 25000); f.ok('a stuck microphone is reopened once, then reported', /mic-silent none The microphone is connected/.test(e.x) && /opening it again/.test(f.log()), (e.ms / 1000).toFixed(1) + ' s'); await f.quit(); },
};
const guard = (g) => Promise.all(Object.entries(g).map(([n, run]) => run().catch((e) => { bad++; lines.push(`FAIL ${n}: ${e.message}`); })));
const { warm, ...rest } = quick;
await guard({ warm }); // alone: it measures speed
await guard(rest);
await guard(long);
console.log(lines.join('\n') + `\n${bad ? bad + ' FAILED' : 'ALL PASSED'} (${lines.length} checks)`);
process.exit(bad ? 1 : 0);
