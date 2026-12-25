/**
 * AICH FLOW engine: started by voice-hotkey.ahk and kept running, so a key press doesn't have to wait for Node to start.
 *
 *   node engine.mjs <pipe name>
 *
 * The hotkey script and the engine talk over a named pipe, one line per message. Every recording has a number that the
 * hotkey script picks, and every message carries it, so news about an old recording can never be mistaken for the new one.
 *
 *   hotkey > engine   start <n>            begin
 *                     latched <n>          it was a tap: nobody is holding the key, so silence may end it
 *                     stop <n>             end it
 *   engine > hotkey   live <n>             sound is arriving: speak
 *                     level <n> <seconds> <loudness> <seconds until it stops by itself, or -1>
 *                     ended <n> <reason> <ok|none|error> <message>
 *                     text <n> <ok|silence|error> <text>      line breaks are sent as \x1e
 *
 * The microphone stays open for a while after each recording (mic_standby_seconds, 120 by default), so the next one starts
 * at once. In that time only the last 0.3 s of sound is kept, in memory. It becomes part of a recording only when one starts.
 * When the hotkey script goes away, the pipe closes: the engine saves what it has and ends.
 */
import fs from 'node:fs';
import net from 'node:net';
import os from 'node:os';
import path from 'node:path';
import { spawn } from 'node:child_process';
import { AUDIO, RECORDER, JOBS, LOCK, SAMPLE_RATE, QUIET_LEVEL, loadConfig, ffmpegPath, loudness, event, newId, validId,
  rawOf, saveAudio, remove, transcribeRecording, writeResult, cleanOldAudio } from './core.mjs';

const BYTES = SAMPLE_RATE * 2;         // one second of audio
const PREROLL = BYTES * 0.3;           // kept from just before the key press, so the first syllable isn't lost
const TAIL_MS = 200;                   // sound still on its way from the microphone when the key is released
const STALLED_MS = 8000;               // an open microphone that sends nothing for this long
const STALE_MS = 2000;                 // a waiting microphone this quiet is reopened before it is used
const NO_VOICE_S = 10;                 // tap mode: nobody spoke at all
const PAUSE_S = 20;                    // tap mode: they spoke, then stopped
const COUNTDOWN_S = 5;
const CLEAN_FIRST_MS = 120_000;        // old recordings are deleted a while after the start, then once a day,
const CLEAN_RETRY_MS = 300_000;        // but never while recording or transcribing
const HEARD_BYTES = BYTES * 0.4;       // this much voice in total counts as "they spoke"

let link = null;
const tell = (...parts) => { if (link && !link.destroyed) link.write(parts.join(' ').replace(/\r?\n/g, '\x1e') + '\n'); };

// ---------------------------------------------------------------------------
// Microphone
// ---------------------------------------------------------------------------
let mic = null;
let standby = null;
const micArgs = (device) => ['-hide_banner', '-loglevel', 'error', '-f', 'dshow', '-audio_buffer_size', '50', '-i', device,
  '-ac', '1', '-ar', String(SAMPLE_RATE), '-f', 's16le', '-acodec', 'pcm_s16le', 'pipe:1'];

function openMic(cfg) {
  clearTimeout(standby);
  if (mic && mic.device === cfg.device && (!mic.live || Date.now() - mic.lastData < STALE_MS)) return;
  closeMic();
  const m = mic = { device: cfg.device, openedAt: Date.now(), lastData: Date.now(), live: false, error: '', told: false, odd: null, recent: Buffer.alloc(0) };
  m.child = spawn(ffmpegPath(cfg), micArgs(cfg.device), { stdio: ['ignore', 'pipe', 'pipe'], windowsHide: true });
  try { os.setPriority(m.child.pid, os.constants.priority.PRIORITY_ABOVE_NORMAL); } catch {}
  m.child.stdout.on('data', (c) => { if (m === mic) hear(m, c); });
  m.child.stderr.on('data', (c) => { m.error = (m.error + c).slice(-1000); });
  m.child.on('error', (e) => { m.error = e.message; lost(m); });
  m.child.on('close', () => lost(m));
}
function closeMic() {
  clearTimeout(standby);
  const m = mic;
  mic = null;
  if (m) m.child.kill();
}
function lost(m) {
  if (m !== mic) return;
  mic = null;
  if (m.error) event('microphone closed: ' + m.error.trim().replace(/\s+/g, ' ').slice(-300));
  for (const r of active()) end(r, !m.live && /Could not find audio/i.test(m.error) ? 'mic-missing' : 'mic-lost');
}
function hear(m, chunk) {
  if (m.odd) chunk = Buffer.concat([m.odd, chunk]);
  m.odd = chunk.length & 1 ? chunk.subarray(-1) : null;
  if (m.odd) chunk = chunk.subarray(0, -1);
  if (!chunk.length) return;
  m.lastData = Date.now();
  if (!m.live) { m.live = true; event(`microphone ready in ${Date.now() - m.openedAt} ms`); }
  const level = loudness(chunk), first = !m.told;
  m.told = true;
  for (const r of recordings) {
    if (first) tell('live', r.n);
    add(r, chunk, level);
  }
  m.recent = Buffer.concat([m.recent, chunk]).subarray(-PREROLL);
}

// ---------------------------------------------------------------------------
// Recordings. More than one can exist for a moment: the last one is still being saved while the next one already runs.
// ---------------------------------------------------------------------------
const recordings = new Set();
const active = () => [...recordings].filter((r) => !r.ending);
let jobs = 0;

function add(r, chunk, level) {
  r.raw.write(chunk);
  r.bytes += chunk.length;
  r.level = Math.max(level, r.level * 0.6);
  r.loudest = Math.max(r.loudest, level);
  if (level >= QUIET_LEVEL) { r.voice += chunk.length; r.lastVoice = r.bytes; }
  if (r.bytes >= r.limit) end(r, 'limit');
}

function start(n) {
  for (const r of active()) end(r, 'replaced');
  const fail = (m) => { writeResult('error', m); event('start failed: ' + m); tell('ended', n, 'not-ready', 'error', m); };
  const cfg = loadConfig();
  if (!cfg?.elevenlabs_api_key) return fail('The app is not set up yet. Add the API key in the dashboard, under Settings.');
  if (!cfg.device) return fail('No microphone chosen. Pick one in the dashboard, under Settings.');
  if (!ffmpegPath(cfg)) return fail('ffmpeg not found. Reinstall AICH FLOW, or set "ffmpeg_path" in config.json.');
  const fresh = !recordings.size; // otherwise the last recording is still ending, and the sound kept in memory belongs to it
  openMic(cfg);
  if (mic.live) tell('live', n); // first, so the label changes before any disk work
  const id = newId();
  const r = { n, id, cfg, raw: fs.createWriteStream(rawOf(id)), limit: (cfg.max_recording_seconds || 1800) * BYTES,
    startedAt: Date.now(), bytes: 0, level: 0, loudest: 0, voice: 0, lastVoice: 0, latched: false, ending: '', reopened: false };
  r.raw.on('error', (e) => { event(`could not write ${id}: ${e.message}`); end(r, 'disk'); });
  recordings.add(r);
  event(`start ${id} (${mic.live ? 'microphone was ready' : 'opening the microphone'})`);
  if (mic.live && fresh && mic.recent.length) add(r, mic.recent, loudness(mic.recent));
  report(r);
  watch();
}

function end(r, reason) {
  if (r.ending) return;
  r.ending = reason;
  setTimeout(() => finish(r).catch((e) => { event(`could not save ${r.id}: ${e.message}`); tell('ended', r.n, r.ending, 'error', e.message); }),
    (reason === 'hotkey' || reason === 'replaced') && r.bytes ? TAIL_MS : 0);
}

const NOTHING = {
  'mic-missing': (r) => `Your microphone "${r.cfg.device_name || 'unknown'}" isn't connected. Plug it in, or choose another one in the dashboard, under Settings.`,
  'mic-silent': () => 'The microphone is connected but sent no sound. Unplug it, plug it in again, and retry.',
  'mic-lost': () => 'The microphone could not be opened. Another program may be using it.',
};
async function finish(r) {
  recordings.delete(r);
  await new Promise((done) => (r.raw.destroyed ? done() : r.raw.end(done)));
  const good = saveAudio(r.id);
  report(r, 'ended');
  event(`stop ${r.id} (${r.ending}), ${(r.bytes / BYTES).toFixed(1)}s, loudest ${r.loudest.toFixed(4)}, audio ${good ? 'saved' : 'none'}`);
  if (mic) mic.recent = Buffer.alloc(0);
  if (!recordings.size && mic) {
    clearTimeout(standby);
    standby = setTimeout(() => { event('microphone off'); closeMic(); }, (r.cfg.mic_standby_seconds ?? 120) * 1000);
  }
  if (!good) {
    const m = (NOTHING[r.ending] || (() => 'Too short: the microphone was still starting. Wait for "Listening", then speak.'))(r);
    writeResult('error', m);
    tell('ended', r.n, r.ending, 'none', m);
    return;
  }
  tell('ended', r.n, r.ending, 'ok');
  if (closing) return; // the audio is safe; the history offers Retry
  jobs++;
  try {
    const { status, text } = await transcribeRecording(r.id);
    remove(path.join(JOBS, r.id + '.txt'));
    tell('text', r.n, status, text);
  } finally { jobs--; }
}

/** Twice a second for the dashboard. The hotkey script doesn't use this file. */
function report(r, state = r.bytes ? 'recording' : 'starting') {
  r.reported = Date.now();
  if (state === 'ended' && active().length) return;
  try { fs.writeFileSync(RECORDER, [state, r.id, (r.bytes / BYTES).toFixed(1), r.loudest.toFixed(4), r.ending].join('\n'), 'utf8'); } catch {}
}

let ticking = null;
function watch() {
  if (ticking) return;
  ticking = setInterval(() => {
    const now = active();
    if (!now.length) { clearInterval(ticking); ticking = null; return; }
    for (const r of now) check(r);
  }, 60);
}
function check(r) {
  if (Date.now() - r.reported > 500) report(r);
  const waited = Date.now() - Math.max(mic ? mic.lastData : 0, r.startedAt);
  if (waited > STALLED_MS) {
    if (r.bytes || r.reopened) { end(r, 'mic-silent'); closeMic(); return; }
    r.reopened = true; // a slow or stuck start: open it once more before giving up
    r.startedAt = Date.now();
    event('microphone sent nothing, opening it again');
    closeMic();
    openMic(r.cfg);
    return;
  }
  if (!r.bytes) return;
  let left = -1;
  if (r.latched) {
    const spoke = r.voice >= HEARD_BYTES;
    left = spoke ? PAUSE_S - (r.bytes - r.lastVoice) / BYTES : NO_VOICE_S - r.bytes / BYTES;
    if (left <= 0) return end(r, spoke ? 'pause' : 'no-voice');
  }
  tell('level', r.n, (r.bytes / BYTES).toFixed(1), r.level.toFixed(4), left >= 0 && left <= COUNTDOWN_S ? Math.ceil(left) : -1);
}

/** Audio left behind by a crash or a power cut becomes a normal recording, with Retry in the history. */
function recover() {
  const own = new Set([...recordings].map((r) => r.id));
  for (const n of fs.readdirSync(AUDIO)) {
    const id = n.slice(0, -4), p = path.join(AUDIO, n);
    if (n.endsWith('.stopflag')) remove(p);
    else if (n.endsWith('.raw') && validId(id) && !own.has(id) && Date.now() - fs.statSync(p).mtimeMs > 3000) event(`recovered ${id}, audio ${saveAudio(id) ? 'kept' : 'none'}`);
  }
}

function clean() {
  const busy = recordings.size || jobs;
  if (!busy) { try { cleanOldAudio(); } catch (e) { event('could not delete old recordings: ' + e.message); } }
  setTimeout(clean, busy ? CLEAN_RETRY_MS : 86_400_000).unref();
}

// ---------------------------------------------------------------------------
// The pipe
// ---------------------------------------------------------------------------
let closing = false;
async function close() {
  if (closing) return;
  closing = true;
  server.close();
  for (const r of active()) end(r, 'exit');
  while (recordings.size || jobs) await new Promise((r) => setTimeout(r, 50));
  closeMic();
  process.exitCode = 0;
}
const commands = {
  start: (n) => start(n),
  latched: (n) => { for (const r of active()) if (r.n === n) r.latched = true; },
  stop: (n) => { for (const r of active()) if (r.n === n) end(r, 'hotkey'); },
};
const server = net.createServer((socket) => {
  if (link) return socket.destroy();
  link = socket;
  let rest = '';
  socket.setEncoding('utf8');
  socket.on('data', (s) => {
    const lines = (rest + s).split('\n');
    rest = lines.pop();
    for (const l of lines) { const [cmd, n] = l.trim().split(' '); if (Object.hasOwn(commands, cmd)) commands[cmd](Number(n)); }
  });
  socket.on('error', () => {});
  socket.on('close', close);
});

process.on('uncaughtException', (e) => { event('engine crashed: ' + (e.stack || e.message).replace(/\s+/g, ' ').slice(0, 400)); process.exit(1); });
fs.mkdirSync(AUDIO, { recursive: true });
try { for (const n of fs.readdirSync(JOBS)) if (Date.now() - fs.statSync(path.join(JOBS, n)).mtimeMs > 600_000) remove(path.join(JOBS, n)); } catch {}
remove(LOCK); // left over from version 0.3
recover();
setTimeout(() => { if (!closing) recover(); }, 10_000).unref();
setTimeout(clean, CLEAN_FIRST_MS).unref();
try { os.setPriority(os.constants.priority.PRIORITY_ABOVE_NORMAL); } catch {}
server.on('error', (e) => { event('engine could not start: ' + e.message); process.exitCode = 1; });
server.listen('\\\\.\\pipe\\' + (process.argv[2] || 'aich-flow'));
setTimeout(() => { if (!link) close(); }, 30_000).unref();
