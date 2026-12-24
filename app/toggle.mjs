#!/usr/bin/env node
/**
 * AICH FLOW (portable edition): push-to-talk dictation for Windows.
 *
 * Works from any folder. Everything it needs lives next to this file:
 *   config.json        API key, microphone, language   (created by --setup; never share it)
 *   keyterms.json      optional list of words to help the transcriber (names, brands)
 *   data/              history, daily logs, audio, and the files the hotkey script reads
 *
 * Commands:
 *   node toggle.mjs --setup <ELEVENLABS_API_KEY> [language]   first-time setup (language: auto | bn | en | any ISO code)
 *   node toggle.mjs --doctor                                  check everything is ready
 *   node toggle.mjs --list-devices                            print "id<TAB>name" per microphone
 *   node toggle.mjs --set-device <id> <name>                  choose a microphone
 *   node toggle.mjs --test-file <file.wav>                    transcribe an existing recording and print the text
 *   node toggle.mjs --test-key                                send 1 s of silence to check the key and balance (prints OK or FAIL)
 *   node toggle.mjs start                 begin recording        exit 0 = started, 4 = already recording, 1 = error
 *   node toggle.mjs stop [reason]         end it, keep the audio  exit 0 = audio saved, 3 = no audio, 5 = nothing was recording
 *   node toggle.mjs transcribe <id>       turn a saved recording into text (also used to retry)
 *   node toggle.mjs recover               tidy up after a crash    exit 4 = a live recording is running, 0 = idle
 *   node toggle.mjs __helper__ <id> <device> <maxSec>   internal: the hidden background recorder
 *
 * Design notes (why it is built this way):
 *   - START and STOP are explicit. A blind toggle did the opposite of what the user wanted whenever the
 *     hotkey script and the lock file disagreed (for example after a recording hit its time limit).
 *   - The lock is created with "wx", so two starts at the same moment can never both record.
 *   - A recording counts as live only while the helper keeps refreshing recorder.txt, never because a lock file exists.
 *   - Audio is saved as .wav before anything is sent, and a failed transcription stays in the history to retry.
 *   - The helper pipes ffmpeg's output through Node and writes every chunk to disk as it arrives. Letting ffmpeg write
 *     the file itself and then killing it loses whatever ffmpeg had not flushed yet.
 *   - Every process is started with windowsHide so no console window ever appears.
 *   - The script sets process.exitCode and returns instead of calling process.exit(): a forced exit while handles are
 *     closing triggers a native libuv crash on Windows.
 *   - Setup takes the key as an argument. Piping several answers into a Node prompt only delivers the first one.
 */
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import { spawn, spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const HERE_FILE = fileURLToPath(import.meta.url);
const HERE = path.dirname(HERE_FILE);
const CONFIG = path.join(HERE, 'config.json');
const KEYTERMS = path.join(HERE, 'keyterms.json');
const DATA = path.join(HERE, 'data');
const AUDIO = path.join(DATA, 'audio');
const LOG_DIR = path.join(DATA, 'log');
const HISTORY = path.join(DATA, 'transcripts.jsonl');
const LOCK = path.join(AUDIO, '.lock.json');
const RESULT_FILE = path.join(DATA, 'last-result.txt');
const RECORDER = path.join(DATA, 'recorder.txt');   // live status, refreshed twice a second while recording
const STOPPED = path.join(DATA, 'stopped.txt');     // what the last "stop" produced
const JOBS = path.join(DATA, 'jobs');               // one small result file per transcription
const EVENTS = path.join(DATA, 'events.log');
const SAMPLE_RATE = 16000;
const MODEL = 'scribe_v2';
const API = 'https://api.elevenlabs.io/v1/speech-to-text';
const QUIET_LEVEL = 0.0025;   // loudness of the 3rd loudest 0.2 s; real speech measured 0.0038 and up
const LIVE_MS = 6000;         // recorder.txt older than this means the recorder is gone
const NO_AUDIO_MS = 8000;     // microphone delivered nothing for this long: give up instead of pretending
const QUICK_BYTES = 500_000;  // about 2 minutes of compressed speech: small enough for a quick first try
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

// ---------------------------------------------------------------------------
// Config, keyterms, history
// ---------------------------------------------------------------------------
function loadConfig() {
  if (!fs.existsSync(CONFIG)) return null;
  return JSON.parse(fs.readFileSync(CONFIG, 'utf8'));
}
function saveConfig(cfg) {
  fs.writeFileSync(CONFIG, JSON.stringify(cfg, null, 2) + '\n', 'utf8');
}
function loadKeyterms() {
  try {
    const j = JSON.parse(fs.readFileSync(KEYTERMS, 'utf8'));
    const list = Array.isArray(j) ? j : (j.terms || []);
    return list.filter((t) => typeof t === 'string' && t.trim()).slice(0, 1000);
  } catch { return []; }
}
function event(msg) {
  try {
    fs.mkdirSync(DATA, { recursive: true });
    if (fs.existsSync(EVENTS) && fs.statSync(EVENTS).size > 400_000) fs.writeFileSync(EVENTS, fs.readFileSync(EVENTS, 'utf8').slice(-200_000));
    fs.appendFileSync(EVENTS, `${localIso()} ${msg}\n`, 'utf8');
  } catch {}
}
const validId = (id) => /^\d{8}_\d{6}_\d{3}$/.test(id || '');
const idTime = (id) => `${id.slice(0, 4)}-${id.slice(4, 6)}-${id.slice(6, 8)}T${id.slice(9, 11)}:${id.slice(11, 13)}:${id.slice(13, 15)}`;
function newId(d = new Date()) {
  const p = (n, w = 2) => String(n).padStart(w, '0');
  return `${d.getFullYear()}${p(d.getMonth() + 1)}${p(d.getDate())}_${p(d.getHours())}${p(d.getMinutes())}${p(d.getSeconds())}_${p(d.getMilliseconds(), 3)}`;
}
function localIso(d = new Date()) {
  const p = (n) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}T${p(d.getHours())}:${p(d.getMinutes())}:${p(d.getSeconds())}`;
}
function saveHistory(record) {
  fs.mkdirSync(LOG_DIR, { recursive: true });
  fs.appendFileSync(HISTORY, JSON.stringify(record) + '\n', 'utf8');
  if (record.empty || record.failed) return;
  const day = record.timestamp.slice(0, 10), hm = record.timestamp.slice(11, 16);
  const logp = path.join(LOG_DIR, `${day}.md`);
  if (!fs.existsSync(logp)) fs.writeFileSync(logp, `# Voice notes, ${day}\n\n`, 'utf8');
  fs.appendFileSync(logp, `- **${hm}** · ${record.lang} · ${record.duration_s}s · ${record.text.replace(/\s*\n\s*/g, ' ')}\n`, 'utf8');
}
function writeResult(status, text) {
  fs.mkdirSync(DATA, { recursive: true });
  fs.writeFileSync(RESULT_FILE, `${status}\n${localIso()}\n${text}`, 'utf8');
}

// ---------------------------------------------------------------------------
// ffmpeg: find it without relying on PATH (Explorer-launched programs do not
// see a PATH change until the user signs out and back in)
// ---------------------------------------------------------------------------
function ffmpegPath(cfg) {
  if (cfg && cfg.ffmpeg_path && fs.existsSync(cfg.ffmpeg_path)) return cfg.ffmpeg_path;
  const bundled = path.join(HERE, '..', 'runtime', 'ffmpeg.exe'); // shipped by the installer
  if (fs.existsSync(bundled)) return bundled;
  const r = spawnSync('where', ['ffmpeg'], { encoding: 'utf8', windowsHide: true });
  if (r.status === 0 && r.stdout.trim()) return r.stdout.trim().split(/\r?\n/)[0];
  const local = process.env.LOCALAPPDATA || path.join(os.homedir(), 'AppData', 'Local');
  const candidates = [path.join(local, 'Microsoft', 'WinGet', 'Links', 'ffmpeg.exe')];
  const pkgRoot = path.join(local, 'Microsoft', 'WinGet', 'Packages');
  try {
    for (const pkg of fs.readdirSync(pkgRoot).filter((n) => n.toLowerCase().includes('ffmpeg'))) {
      const pkgDir = path.join(pkgRoot, pkg);
      candidates.push(path.join(pkgDir, 'bin', 'ffmpeg.exe'));
      for (const sub of fs.readdirSync(pkgDir)) candidates.push(path.join(pkgDir, sub, 'bin', 'ffmpeg.exe'));
    }
  } catch {}
  candidates.push(path.join(process.env.ProgramFiles || 'C:\\Program Files', 'ffmpeg', 'bin', 'ffmpeg.exe'), 'C:\\ffmpeg\\bin\\ffmpeg.exe');
  return candidates.find((c) => { try { return fs.statSync(c).isFile(); } catch { return false; } }) || null;
}
function listDshowDevices(ff) {
  if (!ff) return [];
  const r = spawnSync(ff, ['-hide_banner', '-list_devices', 'true', '-f', 'dshow', '-i', 'dummy'], { encoding: 'utf8', windowsHide: true });
  const out = (r.stderr || '') + (r.stdout || '');
  const devs = [];
  for (const m of out.matchAll(/"([^"]+)"\s*\((audio)\)/g)) devs.push({ id: `audio=${m[1]}`, name: m[1] });
  if (!devs.length) {
    const part = out.split(/DirectShow audio devices/)[1] || '';
    for (const m of part.matchAll(/"([^"]+)"/g)) if (!m[1].startsWith('@')) devs.push({ id: `audio=${m[1]}`, name: m[1] });
  }
  return devs;
}

// ---------------------------------------------------------------------------
// Audio helpers
// ---------------------------------------------------------------------------
function wavFromPcm(pcm, rate) {
  const h = Buffer.alloc(44);
  h.write('RIFF', 0); h.writeUInt32LE(36 + pcm.length, 4); h.write('WAVE', 8);
  h.write('fmt ', 12); h.writeUInt32LE(16, 16); h.writeUInt16LE(1, 20); h.writeUInt16LE(1, 22);
  h.writeUInt32LE(rate, 24); h.writeUInt32LE(rate * 2, 28); h.writeUInt16LE(2, 32); h.writeUInt16LE(16, 34);
  h.write('data', 36); h.writeUInt32LE(pcm.length, 40);
  return Buffer.concat([h, pcm]);
}
function loudness(pcm) {
  // Judged on the loudest moments, not the average: pauses must not turn a quiet sentence into "silence".
  const w = SAMPLE_RATE / 5, n = Math.floor(pcm.length / 2), levels = [];
  for (let o = 0; o < n; o += w) {
    const end = Math.min(o + w, n); let s = 0;
    for (let i = o; i < end; i++) { const v = pcm.readInt16LE(i * 2) / 32768; s += v * v; }
    levels.push(Math.sqrt(s / (end - o)));
  }
  levels.sort((a, b) => b - a);
  return levels[Math.min(2, levels.length - 1)] || 0;
}
// ---------------------------------------------------------------------------
// Transcription: ElevenLabs Scribe v2
// ---------------------------------------------------------------------------
function languageCode(lang) {
  if (!lang || lang === 'auto') return null;
  return { bn: 'ben', en: 'eng' }[lang] || lang;
}
async function transcribeOnce(cfg, wavPath, timeout) {
  const fd = new FormData();
  fd.append('model_id', MODEL);
  const code = languageCode(cfg.language);
  if (code) fd.append('language_code', code);
  fd.append('tag_audio_events', 'false');
  fd.append('diarize', 'false');
  fd.append('timestamps_granularity', 'none');
  for (const k of loadKeyterms()) fd.append('keyterms', k);
  fd.append('file', new Blob([fs.readFileSync(wavPath)]), path.basename(wavPath));
  const r = await fetch(API, { method: 'POST', headers: { 'xi-api-key': cfg.elevenlabs_api_key }, body: fd, signal: AbortSignal.timeout(timeout) });
  const body = await r.text();
  if (r.status === 401 || r.status === 402 || r.status === 403) {
    throw Object.assign(new Error(`ElevenLabs refused the request (HTTP ${r.status}): the API key is wrong, or the account balance is empty. ${body.slice(0, 200)}`), { final: true });
  }
  if (!r.ok) throw Object.assign(new Error(`ElevenLabs answered HTTP ${r.status}: ${body.slice(0, 300)}`), { final: r.status < 500 && r.status !== 429 });
  const j = JSON.parse(body);
  return { text: (j.text || '').trim(), language_code: j.language_code || null };
}

/** Speech compresses about 9 times with no loss that matters; the raw .wav is too big for a slow upload. Falls back to the .wav. */
function compressed(cfg, wavPath) {
  const out = path.join(os.tmpdir(), `aich-flow-${process.pid}.ogg`);
  const r = spawnSync(ffmpegPath(cfg), ['-y', '-loglevel', 'error', '-i', wavPath, '-c:a', 'libopus', '-b:a', '32k', '-application', 'voip', out], { windowsHide: true, timeout: 60_000 });
  if (r.status === 0 && fs.existsSync(out) && fs.statSync(out).size > 200) return out;
  remove(out);
  return null;
}

async function transcribe(cfg, wavPath) {
  const small = compressed(cfg, wavPath);
  try { return await transcribeWithRetry(cfg, small || wavPath); } finally { if (small) remove(small); }
}

/**
 * A dropped upload hangs for 20 to 50 seconds before Windows reports it, while a normal one is done in 2 to 7.
 * So a small file gets one extra, quick try first. The three patient tries after it are for connections that are really slow.
 */
async function transcribeWithRetry(cfg, wavPath) {
  const size = fs.statSync(wavPath).size, patient = 60_000 + Math.round(size / 5);
  const timeouts = [patient, patient, patient], waits = [1500, 4000];
  if (size <= QUICK_BYTES) { timeouts.unshift(10_000 + Math.round(size / 20)); waits.unshift(300); }
  for (let i = 0; ; i++) {
    try { return await transcribeOnce(cfg, wavPath, timeouts[i]); }
    catch (e) {
      if (!e.final && i < waits.length) { event(`transcribe try ${i + 1} failed: ${e.name === 'TimeoutError' ? `no answer in ${Math.round(timeouts[i] / 1000)} s` : e.cause?.code || e.message}`); await sleep(waits[i]); continue; }
      if (e.message === 'fetch failed' || e.name === 'TimeoutError') {
        throw new Error(`Could not reach ElevenLabs. Check the internet connection. (${e.cause?.code || e.name})`);
      }
      throw e;
    }
  }
}

// ---------------------------------------------------------------------------
// The hidden background recorder
// ---------------------------------------------------------------------------
const rawOf = (id) => path.join(AUDIO, `${id}.raw`);
const wavOf = (id) => path.join(AUDIO, `${id}.wav`);
const readLock = () => { try { return JSON.parse(fs.readFileSync(LOCK, 'utf8')); } catch { return null; } };
const age = (p) => { try { return Date.now() - fs.statSync(p).mtimeMs; } catch { return Infinity; } };
const remove = (p) => { try { fs.unlinkSync(p); } catch {} };
function recorderStatus() {
  try {
    const [state, id, seconds, level, reason] = fs.readFileSync(RECORDER, 'utf8').split('\n');
    return { state, id, seconds: Number(seconds), level: Number(level), reason };
  } catch { return {}; }
}
/** Is the recording in the lock really running? "starting" gets the same few seconds of grace. */
function isLive(lock) {
  const r = recorderStatus();
  if (r.id === lock.id) return r.state !== 'ended' && age(RECORDER) < LIVE_MS;
  return age(LOCK) < LIVE_MS;
}

async function runHelper(id, device, maxSeconds) {
  const stopFlag = rawOf(id) + '.stopflag';
  const raw = fs.createWriteStream(rawOf(id));
  let bytes = 0, loudest = 0, lastData = Date.now(), errText = '', gone = false;
  const status = (state, reason = '') => {
    try { fs.writeFileSync(RECORDER, [state, id, (bytes / 2 / SAMPLE_RATE).toFixed(1), loudest.toFixed(4), reason].join('\n'), 'utf8'); } catch {}
  };
  status('starting');
  const child = spawn(ffmpegPath(loadConfig()), ['-hide_banner', '-loglevel', 'error', '-f', 'dshow', '-audio_buffer_size', '100', '-i', device, '-t', String(maxSeconds),
    '-ac', '1', '-ar', String(SAMPLE_RATE), '-f', 's16le', '-acodec', 'pcm_s16le', 'pipe:1'], { stdio: ['ignore', 'pipe', 'pipe'], windowsHide: true });
  child.stdout.on('data', (c) => { bytes += c.length; lastData = Date.now(); loudest = Math.max(loudest, loudness(c)); raw.write(c); });
  child.stderr.on('data', (c) => { errText = (errText + c).slice(-1000); });
  const exited = new Promise((res) => { child.on('close', () => { gone = true; res(); }); child.on('error', (e) => { errText = e.message; gone = true; res(); }); });
  let reason = '', lastStatus = 0;
  while (!reason) {
    // "gone" is checked first, so letting go of the key quickly can't hide the reason the recorder ended by itself.
    if (gone) reason = bytes / 2 / SAMPLE_RATE >= maxSeconds - 1 ? 'limit' : !bytes && /Could not find audio/i.test(errText) ? 'mic-missing' : 'mic-lost';
    else if (fs.existsSync(stopFlag)) reason = 'stopped';
    else if (Date.now() - lastData > NO_AUDIO_MS) reason = 'mic-silent';
    else if (Date.now() - lastStatus > 500) {
      lastStatus = Date.now();
      const lock = readLock();
      if (lock && lock.id !== id) reason = 'replaced';
      else status(bytes ? 'recording' : 'starting');
    }
    if (!reason) await sleep(60);
  }
  if (!gone) child.kill();
  await Promise.race([exited, sleep(2000)]);
  await new Promise((r) => raw.end(r));
  remove(stopFlag);
  if (reason !== 'replaced') status('ended', reason);
  event(`recorder ${id} ended: ${reason}, ${(bytes / 2 / SAMPLE_RATE).toFixed(1)}s, loudest ${loudest.toFixed(4)}${errText ? ', ffmpeg: ' + errText.trim().replace(/\s+/g, ' ').slice(-300) : ''}`);
}

/** Turn a finished .raw into a .wav. Returns false when there was no audio in it. */
function saveAudio(id) {
  const raw = rawOf(id);
  if (!fs.existsSync(raw)) return fs.existsSync(wavOf(id));
  const pcm = fs.readFileSync(raw);
  const good = pcm.length >= 1000;
  if (good) fs.writeFileSync(wavOf(id), wavFromPcm(pcm.subarray(0, pcm.length & ~1), SAMPLE_RATE));
  remove(raw); remove(raw + '.stopflag');
  return good;
}
function clearDead(lock) {
  const kept = validId(lock?.id) && saveAudio(lock.id);
  remove(LOCK);
  event(`cleared a dead recording ${lock?.id || '(unreadable lock)'}, audio ${kept ? 'kept' : 'none'}`);
}

// ---------------------------------------------------------------------------
// Commands
// ---------------------------------------------------------------------------
async function cmdSetup(key, language) {
  const cfg = loadConfig() || {};
  if (key && key !== '-') cfg.elevenlabs_api_key = key; // "-" (or no key) keeps the key already in config.json
  if (!cfg.elevenlabs_api_key) { console.log('Usage: node toggle.mjs --setup <ELEVENLABS_API_KEY> [auto|bn|en]'); process.exitCode = 1; return; }
  cfg.language = language || cfg.language || 'auto';
  cfg.max_recording_seconds = cfg.max_recording_seconds || 1800;
  const ff = ffmpegPath(cfg);
  if (!ff) console.log('⚠ ffmpeg not found yet. Install it, then run --doctor.');
  const devs = listDshowDevices(ff);
  if (!cfg.device && devs.length) { cfg.device = devs[0].id; cfg.device_name = devs[0].name; }
  saveConfig(cfg);
  fs.mkdirSync(AUDIO, { recursive: true });
  console.log(`✔ saved ${CONFIG}`);
  console.log(`  language: ${cfg.language}`);
  console.log(`  microphone: ${cfg.device_name || '(none found: use --list-devices and --set-device)'}`);
  if (devs.length > 1) console.log(`  (${devs.length} microphones found; change it from the tray menu or with --set-device)`);
  console.log('Next: node toggle.mjs --doctor');
  process.exitCode = 0;
}

function cmdDoctor() {
  let fails = 0;
  const ok = (m) => console.log(`✔ ${m}`);
  const bad = (m) => { fails++; console.log(`✗ ${m}`); };
  const [maj] = process.versions.node.split('.').map(Number);
  maj >= 18 ? ok(`Node ${process.versions.node}`) : bad(`Node ${process.versions.node}: need 18 or newer`);
  const cfg = loadConfig();
  const ff = ffmpegPath(cfg);
  ff ? ok(`ffmpeg at ${ff}`) : bad('ffmpeg not found. Install: winget install --id Gyan.FFmpeg');
  if (!cfg) bad('no config.json. Run: node toggle.mjs --setup <ELEVENLABS_API_KEY>');
  else {
    cfg.elevenlabs_api_key ? ok('API key present (not shown)') : bad('no API key in config.json');
    ok(`language: ${cfg.language || 'auto'}`);
    const devs = listDshowDevices(ff);
    if (!cfg.device) bad('no microphone chosen. Run --list-devices, then --set-device');
    else if (ff && !devs.some((d) => d.id === cfg.device)) bad(`microphone "${cfg.device_name || cfg.device}" is not connected right now`);
    else ok(`microphone: ${cfg.device_name || cfg.device}`);
  }
  const kt = loadKeyterms();
  console.log(`  keyterms: ${kt.length} (each recording costs a little more when this is above 0)`);
  console.log(fails ? `\n${fails} problem(s). Fix the ✗ lines, then run --doctor again.` : '\nAll good. Start the hotkey script and press Alt+F9.');
  process.exitCode = fails ? 1 : 0;
}

async function cmdTestKey() {
  // Sends one second of silence (costs a tiny fraction of a cent) to prove the key and balance work.
  const cfg = loadConfig();
  if (!cfg || !cfg.elevenlabs_api_key) { console.log('NO_KEY'); process.exitCode = 1; return; }
  fs.mkdirSync(DATA, { recursive: true });
  const tmp = path.join(DATA, '.key-test.wav');
  fs.writeFileSync(tmp, wavFromPcm(Buffer.alloc(SAMPLE_RATE * 2), SAMPLE_RATE));
  try { await transcribe(cfg, tmp); console.log('OK'); process.exitCode = 0; }
  catch (e) { console.log('FAIL ' + e.message); process.exitCode = 1; }
  finally { try { fs.unlinkSync(tmp); } catch {} }
}

async function cmdTestFile(file) {
  const cfg = loadConfig();
  if (!cfg) { console.log('No config.json. Run --setup first.'); process.exitCode = 1; return; }
  if (!file || !fs.existsSync(file)) { console.log('Usage: node toggle.mjs --test-file <file.wav>'); process.exitCode = 1; return; }
  const t = await transcribe(cfg, file);
  console.log(`[${t.language_code || '?'}] ${t.text || '(no speech recognised)'}`);
  process.exitCode = 0;
}

function cmdStart() {
  fs.mkdirSync(AUDIO, { recursive: true });
  const fail = (m) => { writeResult('error', m); event('start failed: ' + m); process.exitCode = 1; };
  const cfg = loadConfig();
  if (!cfg) return fail('The app is not set up yet. Add the API key in the dashboard, under Settings.');
  if (!cfg.device) return fail('No microphone chosen. Pick one in the dashboard, under Settings.');
  if (!ffmpegPath(cfg)) return fail('ffmpeg not found. Reinstall AICH FLOW, or set "ffmpeg_path" in config.json.');
  if (fs.existsSync(LOCK)) {
    const lock = readLock();
    if (lock ? isLive(lock) : age(LOCK) < LIVE_MS) { event('start ignored: already recording'); process.exitCode = 4; return; }
    clearDead(lock);
  }
  const id = newId();
  try { fs.writeFileSync(LOCK, JSON.stringify({ id, startedAt: localIso() }), { flag: 'wx' }); }
  catch { event('start ignored: another start won'); process.exitCode = 4; return; }
  const helper = spawn(process.execPath, [HERE_FILE, '__helper__', id, cfg.device, String(cfg.max_recording_seconds || 1800)],
    { stdio: 'ignore', detached: true, windowsHide: true });
  helper.unref();
  fs.writeFileSync(LOCK, JSON.stringify({ id, helperPid: helper.pid, startedAt: localIso() }));
  event('start ' + id);
}

async function cmdStop(why = 'hotkey') {
  fs.mkdirSync(AUDIO, { recursive: true });
  const done = (status, id, msg = '') => fs.writeFileSync(STOPPED, [status, id, msg].join('\n'), 'utf8');
  const lock = readLock();
  if (!lock || !validId(lock.id)) { remove(LOCK); done('none', '', 'Nothing was recording.'); event('stop: nothing was recording'); process.exitCode = 5; return; }
  if (isLive(lock)) {
    fs.writeFileSync(rawOf(lock.id) + '.stopflag', '');
    const t0 = Date.now(), ended = () => { const r = recorderStatus(); return r.id === lock.id && r.state === 'ended'; };
    while (!ended() && Date.now() - t0 < 6000) await sleep(40);
    if (!ended() && lock.helperPid) {
      event('stop: recorder did not answer, closing it');
      spawnSync('taskkill', ['/PID', String(lock.helperPid), '/T', '/F'], { windowsHide: true });
      await sleep(300);
    }
  }
  const good = saveAudio(lock.id);
  remove(LOCK);
  event(`stop ${lock.id} (${why}), audio ${good ? 'saved' : 'none'}`);
  if (!good) {
    const r = recorderStatus();
    if (r.id === lock.id && r.reason === 'mic-missing') {
      const m = `Your microphone "${loadConfig()?.device_name || 'unknown'}" isn't connected. Plug it in, or choose another one in the dashboard, under Settings.`;
      writeResult('error', m); done('no-mic', lock.id, m); process.exitCode = 3; return;
    }
    const m = '(No audio arrived from the microphone. Check that it is plugged in, and wait for "Speak now" before talking.)';
    writeResult('silence', m); done('empty', lock.id, m); process.exitCode = 3; return;
  }
  done('ok', lock.id);
}

async function cmdTranscribe(id) {
  if (!validId(id) || !fs.existsSync(wavOf(id))) { console.error('no such recording'); process.exitCode = 1; return; }
  fs.mkdirSync(JOBS, { recursive: true });
  const job = path.join(JOBS, id + '.txt');
  const finish = (status, text) => { writeResult(status, text); fs.writeFileSync(job + '.tmp', status + '\n' + text, 'utf8'); fs.renameSync(job + '.tmp', job); };
  fs.writeFileSync(job, 'running\n', 'utf8');
  const pcm = fs.readFileSync(wavOf(id)).subarray(44);
  const base = { id, timestamp: idTime(id), duration_s: Math.round(pcm.length / 2 / SAMPLE_RATE) };
  try {
    const cfg = loadConfig(), level = loudness(pcm);
    if (level < QUIET_LEVEL) {
      saveHistory({ ...base, lang: cfg.language || 'auto', text: '', empty: true, sent: false });
      event(`transcribe ${id}: silence, level ${level.toFixed(4)}`);
      return finish('silence', `(${base.duration_s}s recorded, but the microphone picked up no voice. Check its volume in Windows sound settings.)`);
    }
    const t = await transcribe(cfg, wavOf(id));
    saveHistory({ ...base, lang: t.language_code || 'auto', text: t.text, empty: !t.text, sent: true });
    event(`transcribe ${id}: ${t.text ? 'ok, ' + t.text.length + ' characters' : 'no speech recognised'}`);
    if (t.text) finish('ok', t.text); else finish('silence', '(No speech recognised in the audio.)');
  } catch (e) {
    saveHistory({ ...base, lang: '', text: '', empty: false, failed: true, error: e.message });
    event(`transcribe ${id} FAILED: ${e.message}`);
    finish('error', e.message + '\nYour recording is saved. Press Retry next to it in the History.');
    process.exitCode = 1;
  }
}

function cmdRecover() {
  fs.mkdirSync(AUDIO, { recursive: true });
  const lock = readLock();
  if (fs.existsSync(LOCK)) {
    if (lock && isLive(lock)) { process.exitCode = 4; return; }
    clearDead(lock);
  }
  for (const n of fs.readdirSync(AUDIO)) {
    if (n.endsWith('.raw') && validId(n.slice(0, -4))) event(`recovered ${n}, audio ${saveAudio(n.slice(0, -4)) ? 'kept' : 'none'}`);
    else if (n.endsWith('.stopflag')) remove(path.join(AUDIO, n));
  }
  try { for (const n of fs.readdirSync(JOBS)) remove(path.join(JOBS, n)); } catch {}
}

// ---------------------------------------------------------------------------
const [cmd, a1, a2, a3] = process.argv.slice(2);
try {
  if (cmd === '__helper__') await runHelper(a1, a2, Number(a3) || 1800);
  else if (cmd === 'start') cmdStart();
  else if (cmd === 'stop') await cmdStop(a1);
  else if (cmd === 'transcribe') await cmdTranscribe(a1);
  else if (cmd === 'recover') cmdRecover();
  else if (cmd === '--setup') await cmdSetup(a1, a2);
  else if (cmd === '--doctor') cmdDoctor();
  else if (cmd === '--list-devices') { for (const d of listDshowDevices(ffmpegPath(loadConfig()))) console.log(`${d.id}\t${d.name}`); }
  else if (cmd === '--set-device') {
    const cfg = loadConfig() || {};
    cfg.device = a1; cfg.device_name = a2 || a1.replace(/^audio=/, '');
    saveConfig(cfg);
    console.log(`saved microphone: ${cfg.device_name}`);
  }
  else if (cmd === '--test-file') await cmdTestFile(a1);
  else if (cmd === '--test-key') await cmdTestKey();
  else { console.log('Commands: start, stop, transcribe <id>, recover, --setup, --doctor, --list-devices, --set-device, --test-file, --test-key'); process.exitCode = 1; }
} catch (e) {
  event(`${cmd} crashed: ${e.message}`);
  if (cmd === '__helper__') process.exitCode = 1;
  else if (cmd === 'start' || cmd === 'stop' || cmd === 'transcribe') { writeResult('error', `${e.message}\n${e.stack || ''}`.trim()); process.exitCode = 1; }
  else { console.error(`✗ ${e.message}`); process.exitCode = 1; }
}
