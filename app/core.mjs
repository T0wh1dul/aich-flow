/**
 * Shared by engine.mjs (records), toggle.mjs (commands) and nothing else: settings, history, ffmpeg, audio files, transcription.
 * Audio is always saved as .wav before anything is sent, and a failed transcription stays in the history to retry.
 */
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import { spawn, spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const CONFIG = path.join(HERE, 'config.json');
const KEYTERMS = path.join(HERE, 'keyterms.json');
const DATA = path.join(HERE, 'data');
const AUDIO = path.join(DATA, 'audio');
const LOG_DIR = path.join(DATA, 'log');
const HISTORY = path.join(DATA, 'transcripts.jsonl');
const LOCK = path.join(AUDIO, '.lock.json');
const RESULT_FILE = path.join(DATA, 'last-result.txt');
const RECORDER = path.join(DATA, 'recorder.txt');   // live status for the dashboard
const JOBS = path.join(DATA, 'jobs');               // one small result file per transcription
const EVENTS = path.join(DATA, 'events.log');
const SAMPLE_RATE = 16000;
const MODEL = 'scribe_v2';
const API = 'https://api.elevenlabs.io/v1/speech-to-text';
const QUIET_LEVEL = 0.0025;   // loudness of the 3rd loudest 0.2 s; real speech measured 0.0038 and up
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
async function compressed(cfg, wavPath) {
  const out = path.join(os.tmpdir(), `aich-flow-${process.pid}-${path.basename(wavPath, '.wav')}.ogg`);
  const child = spawn(ffmpegPath(cfg), ['-y', '-loglevel', 'error', '-i', wavPath, '-c:a', 'libopus', '-b:a', '32k', '-application', 'voip', out], { stdio: 'ignore', windowsHide: true, timeout: 60_000 });
  const code = await new Promise((res) => { child.on('error', () => res(1)); child.on('close', res); });
  if (code === 0 && fs.existsSync(out) && fs.statSync(out).size > 200) return out;
  remove(out);
  return null;
}

async function transcribe(cfg, wavPath) {
  const small = await compressed(cfg, wavPath);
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
// Recordings on disk
// ---------------------------------------------------------------------------
const rawOf = (id) => path.join(AUDIO, `${id}.raw`);
const wavOf = (id) => path.join(AUDIO, `${id}.wav`);
const remove = (p) => { try { fs.unlinkSync(p); } catch {} };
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

/** Turns a saved recording into text and writes it to the history. Never throws: a failure stays in the history to retry. */
async function transcribeRecording(id) {
  fs.mkdirSync(JOBS, { recursive: true });
  const job = path.join(JOBS, id + '.txt');
  const finish = (status, text) => { writeResult(status, text); fs.writeFileSync(job + '.tmp', status + '\n' + text, 'utf8'); fs.renameSync(job + '.tmp', job); return { status, text }; };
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
    return t.text ? finish('ok', t.text) : finish('silence', '(No speech recognised in the audio.)');
  } catch (e) {
    saveHistory({ ...base, lang: '', text: '', empty: false, failed: true, error: e.message });
    event(`transcribe ${id} FAILED: ${e.message}`);
    return finish('error', e.message + '\nYour recording is saved. Press Retry next to it in the History.');
  }
}

/**
 * Deletes recordings older than keep_audio_days (14 unless changed in Settings, 0 keeps them all). The text always stays.
 * A recording is only deleted when the history says it was dealt with. One that failed, or isn't in the history, is kept.
 */
function cleanOldAudio() {
  const days = loadConfig()?.keep_audio_days ?? 14;
  if (!(days > 0) || !fs.existsSync(HISTORY)) return;
  const done = new Map();
  for (const l of fs.readFileSync(HISTORY, 'utf8').split('\n')) { try { const r = JSON.parse(l); done.set(r.id, !r.failed); } catch {} }
  const limit = Date.now() - days * 86_400_000;
  let count = 0, bytes = 0;
  for (const n of fs.readdirSync(AUDIO)) {
    const id = n.slice(0, -4), p = path.join(AUDIO, n);
    if (!n.endsWith('.wav') || !validId(id) || !done.get(id) || !(Date.parse(idTime(id)) < limit)) continue;
    try { const { size } = fs.statSync(p); fs.unlinkSync(p); count++; bytes += size; } catch {}
  }
  if (count) event(`deleted ${count} recordings older than ${days} days, ${(bytes / 1e6).toFixed(0)} MB. Their text is kept.`);
}

export { HERE, CONFIG, DATA, AUDIO, LOCK, RECORDER, JOBS, SAMPLE_RATE, QUIET_LEVEL, loadConfig, saveConfig, loadKeyterms, event, validId, newId,
  writeResult, ffmpegPath, listDshowDevices, wavFromPcm, loudness, transcribe, rawOf, wavOf, remove, saveAudio, transcribeRecording, cleanOldAudio };
