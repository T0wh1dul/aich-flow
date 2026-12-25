#!/usr/bin/env node
/**
 * AICH FLOW dashboard (app edition): the one window for everything. Created by Towhid (linkedin.com/in/towhidul-islam01).
 *
 *   Overview : status, today / this month / all time usage and cost, last result, history
 *   Settings : API key, microphone, language, hotkey, keyterms, max length, start at login
 *   Health   : every check that used to need a terminal or the AutoHotkey debug window
 *
 * Runs a tiny server on 127.0.0.1 only and opens it in an app-style Edge window.
 * The API key is never sent to the page (only whether one is saved, and its last 4 characters).
 * Changes are only accepted from this page itself (custom header + host check), so other
 * websites can't send requests to it. The server stops itself about three minutes after the window closes.
 */
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import http from 'node:http';
import { spawn, spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const APP = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(APP, '..');
const DATA = path.join(APP, 'data');
const AUDIO = path.join(DATA, 'audio');
const F = {
  toggle: path.join(APP, 'toggle.mjs'),
  ahkScript: path.join(APP, 'voice-hotkey.ahk'),
  config: path.join(APP, 'config.json'),
  keyterms: path.join(APP, 'keyterms.json'),
  history: path.join(DATA, 'transcripts.jsonl'),
  recorder: path.join(DATA, 'recorder.txt'),
  events: path.join(DATA, 'events.log'),
  jobs: path.join(DATA, 'jobs'),
  result: path.join(DATA, 'last-result.txt'),
  hotkey: path.join(DATA, 'hotkey.txt'),
  alive: path.join(DATA, 'hotkey-alive.txt'),
};
const STARTUP_LNK = path.join(process.env.APPDATA || path.join(os.homedir(), 'AppData', 'Roaming'),
  'Microsoft', 'Windows', 'Start Menu', 'Programs', 'Startup', 'AICH FLOW.lnk');
const PORT = 47822;
const ORIGIN = `http://127.0.0.1:${PORT}`;
const RATE = { base: 0.22, keyterms: 0.05 }; // USD per hour of audio, ElevenLabs Scribe v2, checked 2026-09-29
const HOTKEYS = ['F1', 'F2', 'F3', 'F4', 'F5', 'F6', 'F7', 'F8', 'F9', 'F10', 'F11', 'F12', 'Space'];
const KEEP_DAYS = [7, 14, 30, 0]; // 0 = forever
const LANGS = ['auto', 'bn', 'en'];
const IDLE_EXIT_MS = 180_000; // a minimised window only polls about once a minute
const VERSION = '0.4.1';
const ICO = path.join(APP, 'aich-flow.ico');
const LOGO_SVG = path.join(APP, 'aich-flow.svg');

fs.mkdirSync(AUDIO, { recursive: true });

// ---------------------------------------------------------------------------
// Helpers
// ---------------------------------------------------------------------------
const readJson = (p) => { try { return JSON.parse(fs.readFileSync(p, 'utf8')); } catch { return null; } };
const readText = (p) => { try { return fs.readFileSync(p, 'utf8'); } catch { return ''; } };
const mtime = (p) => { try { return fs.statSync(p).mtimeMs; } catch { return 0; } };
const writeJson = (p, v) => fs.writeFileSync(p, JSON.stringify(v, null, 2) + '\n', 'utf8');
function runToggle(args, timeout = 30_000) {
  const r = spawnSync(process.execPath, [F.toggle, ...args], { encoding: 'utf8', windowsHide: true, timeout });
  return { code: r.status, out: ((r.stdout || '') + (r.stderr || '')).trim() };
}
function ahkExe() {
  const c = [path.join(ROOT, 'runtime', 'AutoHotkey64.exe'),
    path.join(process.env.LOCALAPPDATA || '', 'Programs', 'AutoHotkey', 'v2', 'AutoHotkey64.exe'),
    path.join(process.env.ProgramFiles || 'C:\\Program Files', 'AutoHotkey', 'v2', 'AutoHotkey64.exe')];
  return c.find((p) => fs.existsSync(p)) || null;
}
function keyterms() {
  const j = readJson(F.keyterms);
  return (Array.isArray(j) ? j : (j?.terms || [])).filter((t) => typeof t === 'string' && t.trim());
}

const validId = (id) => /^\d{8}_\d{6}_\d{3}$/.test(id || '');
const idTime = (id) => `${id.slice(0, 4)}-${id.slice(4, 6)}-${id.slice(6, 8)}T${id.slice(9, 11)}:${id.slice(11, 13)}:${id.slice(13, 15)}`;
const jobRunning = (id) => { const p = path.join(F.jobs, id + '.txt'); return Date.now() - mtime(p) < 600_000 && readText(p).startsWith('running'); };
let historyCache = { key: '', rows: [] };
/** One row per recording. The last record for an id wins (a retry replaces a failure), and saved audio with no record at all is listed too. */
function history() {
  const key = [F.history, AUDIO, F.jobs].map(mtime).join('|');
  if (key !== historyCache.key) {
    const byId = new Map();
    for (const l of readText(F.history).split('\n')) { try { const r = JSON.parse(l); byId.set(r.id, r); } catch {} }
    let busy = false;
    try {
      for (const n of fs.readdirSync(AUDIO)) {
        const id = n.slice(0, -4);
        if (!n.endsWith('.wav') || !validId(id) || byId.has(id)) continue;
        if (jobRunning(id) || Date.now() - mtime(path.join(AUDIO, n)) < 5000) { busy = true; continue; }
        byId.set(id, { id, timestamp: idTime(id), lang: '', duration_s: Math.round(fs.statSync(path.join(AUDIO, n)).size / 32000), text: '', failed: true, error: 'Recorded, but never turned into text.' });
      }
    } catch {}
    historyCache = { key: busy ? '' : key, rows: [...byId.values()].sort((a, b) => (a.id < b.id ? -1 : 1)) };
    historyCache.version = historyCache.rows.length + ':' + mtime(F.history);
  }
  return historyCache.rows;
}
/** Truth comes from the engine itself, which refreshes its file twice a second while it records. */
function recorder() {
  const [state, id, seconds, level] = readText(F.recorder).split('\n');
  const live = Date.now() - mtime(F.recorder) < 6000;
  return { recording: live && state === 'recording', starting: live && state === 'starting', since: validId(id) ? idTime(id) : null, seconds: Number(seconds) || 0, quiet: Number(seconds) >= 5 && Number(level) < 0.0025 };
}
let storageCache = { at: 0, files: 0, bytes: 0 };
function storage() {
  if (Date.now() - storageCache.at > 30_000) {
    let files = 0, bytes = 0;
    try { for (const n of fs.readdirSync(AUDIO)) if (n.endsWith('.wav')) { files++; bytes += fs.statSync(path.join(AUDIO, n)).size; } } catch {}
    storageCache = { at: Date.now(), files, bytes };
  }
  return storageCache;
}
let devCache = { at: 0, list: [] };
function devices(force = false) {
  if (force || Date.now() - devCache.at > 60_000) {
    const r = runToggle(['--list-devices'], 15_000);
    devCache = { at: Date.now(), list: r.out.split('\n').map((l) => l.split('\t')).filter((p) => p.length >= 2 && p[0].startsWith('audio=')).map(([id, name]) => ({ id, name: name.trim() })) };
  }
  return devCache.list;
}
function lastResult() {
  const t = readText(F.result);
  if (!t) return null;
  const [status, time, ...rest] = t.split('\n');
  return { status: (status || '').trim(), time: (time || '').trim(), text: rest.join('\n').trim() };
}
function hotkeyAlive() {
  const [stamp, key] = readText(F.alive).split('\n');
  const fresh = Date.now() - mtime(F.alive) < 12_000;
  return { running: fresh && !!stamp, key: (key || '').trim() };
}
// Billed = sent to the API. Empty text with lang "auto" means the tool itself found silence and never uploaded it.
const wasBilled = (r) => !r.failed && r.sent !== false && !(r.empty && r.sent !== true && (r.lang === 'auto' || !r.lang));
function usage(rows, rate) {
  const now = new Date(), p = (n) => String(n).padStart(2, '0');
  const today = `${now.getFullYear()}-${p(now.getMonth() + 1)}-${p(now.getDate())}`, month = today.slice(0, 7);
  const pick = (f) => {
    const sec = rows.filter((r) => wasBilled(r) && f(r)).reduce((s, r) => s + (r.duration_s || 0), 0);
    return { seconds: sec, cost: (sec / 3600) * rate, dictations: rows.filter((r) => !r.empty && !r.failed && f(r)).length };
  };
  return { today: pick((r) => r.timestamp?.startsWith(today)), month: pick((r) => r.timestamp?.startsWith(month)), all: pick(() => true), rate };
}

function state() {
  const cfg = readJson(F.config) || {};
  const rows = history();
  const kt = keyterms().length;
  const rate = RATE.base + (kt ? RATE.keyterms : 0);
  const alive = hotkeyAlive();
  const rec = recorder();
  return {
    configured: !!cfg.elevenlabs_api_key,
    recording: rec.recording, starting: rec.starting, recordingSince: rec.since, recordingSeconds: rec.seconds, quiet: rec.quiet,
    failed: rows.filter((r) => r.failed).length,
    hotkeyRunning: alive.running,
    hotkey: 'Alt+' + (alive.key || readText(F.hotkey).trim() || 'F9'),
    mic: cfg.device_name || '(not set)',
    language: cfg.language || 'auto',
    engine: 'ElevenLabs Scribe v2',
    keyterms: kt,
    last: lastResult(),
    usage: usage(rows, rate),
    storage: storage(),
    historyVersion: historyCache.version,
  };
}

function settings() {
  const cfg = readJson(F.config) || {};
  const key = cfg.elevenlabs_api_key || '';
  return {
    apiKeySet: !!key, apiKeyHint: key ? '••••' + key.slice(-4) : '',
    language: cfg.language || 'auto', device: cfg.device || '', deviceName: cfg.device_name || '',
    hotkey: readText(F.hotkey).trim() || 'F9', hotkeys: HOTKEYS, languages: LANGS,
    keyterms: keyterms(), maxMinutes: Math.round((cfg.max_recording_seconds || 1800) / 60), keepDays: cfg.keep_audio_days ?? 14,
    startAtLogin: fs.existsSync(STARTUP_LNK),
  };
}

function saveSettings(b) {
  const cfg = readJson(F.config) || {};
  const out = [];
  if (typeof b.apiKey === 'string' && b.apiKey.trim()) {
    const k = b.apiKey.trim();
    if (!/^[A-Za-z0-9_\-]{20,200}$/.test(k)) throw new Error('That does not look like an ElevenLabs API key.');
    cfg.elevenlabs_api_key = k; out.push('API key');
  }
  if (b.language && LANGS.includes(b.language)) cfg.language = b.language;
  if (typeof b.device === 'string' && b.device.startsWith('audio=')) { cfg.device = b.device; cfg.device_name = String(b.deviceName || b.device.slice(6)); }
  if (KEEP_DAYS.includes(b.keepDays)) cfg.keep_audio_days = b.keepDays;
  const mins = Number(b.maxMinutes);
  if (mins >= 1 && mins <= 120) cfg.max_recording_seconds = Math.round(mins * 60);
  writeJson(F.config, cfg);
  if (b.hotkey && HOTKEYS.includes(b.hotkey)) fs.writeFileSync(F.hotkey, b.hotkey, 'utf8');
  if (Array.isArray(b.keyterms)) {
    const terms = [...new Set(b.keyterms.map((t) => String(t).trim()).filter(Boolean))].slice(0, 1000);
    writeJson(F.keyterms, { terms });
  }
  // First save with a key and no mic yet: let setup pick the first microphone.
  if (cfg.elevenlabs_api_key && !cfg.device) runToggle(['--setup', '-', cfg.language || 'auto']);
  return out;
}

function setStartup(enabled) {
  if (!enabled) { try { fs.unlinkSync(STARTUP_LNK); } catch {} return; }
  const exe = ahkExe();
  if (!exe) throw new Error('AutoHotkey was not found.');
  const q = (s) => s.replace(/'/g, "''");
  const ps = `$s=(New-Object -ComObject WScript.Shell).CreateShortcut('${q(STARTUP_LNK)}');$s.TargetPath='${q(exe)}';$s.Arguments='"${q(F.ahkScript)}"';$s.WorkingDirectory='${q(APP)}';if(Test-Path '${q(ICO)}'){$s.IconLocation='${q(ICO)}'};$s.Save()`;
  const r = spawnSync('powershell', ['-NoProfile', '-Command', ps], { encoding: 'utf8', windowsHide: true });
  if (r.status !== 0) throw new Error('Could not create the startup shortcut.');
}

function startHotkey() {
  const exe = ahkExe();
  if (!exe) throw new Error('AutoHotkey was not found.');
  spawn(exe, [F.ahkScript], { detached: true, stdio: 'ignore', cwd: APP }).unref();
}

function health() {
  const cfg = readJson(F.config) || {};
  const doctor = runToggle(['--doctor'], 20_000).out;
  const ff = (doctor.match(/ffmpeg at (.+)/) || [])[1] || null;
  const devs = devices();
  const alive = hotkeyAlive();
  return {
    checks: [
      { name: 'Node.js', ok: true, detail: process.version + (process.execPath.startsWith(ROOT) ? ' (bundled)' : '') },
      { name: 'ffmpeg (records the mic)', ok: !!ff, detail: ff || 'not found' },
      { name: 'AutoHotkey (the hotkey)', ok: !!ahkExe(), detail: ahkExe() || 'not found' },
      { name: 'Hotkey script running', ok: alive.running, detail: alive.running ? 'Alt+' + alive.key : 'not running. Use "Start hotkey" below' },
      { name: 'API key saved', ok: !!cfg.elevenlabs_api_key, detail: cfg.elevenlabs_api_key ? 'yes (use "Test key" to check it works)' : 'no. Add it in Settings' },
      { name: 'Microphone connected', ok: !!cfg.device && devs.some((d) => d.id === cfg.device), detail: cfg.device_name ? cfg.device_name + (devs.some((d) => d.id === cfg.device) ? '' : ' (not connected right now)') : 'not chosen' },
    ],
    folder: APP, version: VERSION, doctor, events: readText(F.events).trim().split('\n').slice(-40).reverse().join('\n'),
  };
}

// ---------------------------------------------------------------------------
// Server
// ---------------------------------------------------------------------------
let lastHit = Date.now();
function send(res, code, body, type = 'application/json') {
  res.writeHead(code, { 'Content-Type': type, 'Cache-Control': 'no-store', 'X-Content-Type-Options': 'nosniff', 'X-Frame-Options': 'DENY' });
  res.end(typeof body === 'string' || Buffer.isBuffer(body) ? body : JSON.stringify(body));
}
function readBody(req) {
  return new Promise((resolve, reject) => {
    let s = '';
    req.on('data', (c) => { s += c; if (s.length > 200_000) { reject(new Error('too large')); req.destroy(); } });
    req.on('end', () => { try { resolve(s ? JSON.parse(s) : {}); } catch { reject(new Error('bad json')); } });
  });
}
const server = http.createServer(async (req, res) => {
  lastHit = Date.now();
  if (req.headers.host !== `127.0.0.1:${PORT}`) return send(res, 403, { error: 'forbidden' });
  const u = new URL(req.url, ORIGIN);
  try {
    if (req.method === 'GET') {
      if (u.pathname === '/') return send(res, 200, PAGE, 'text/html; charset=utf-8');
      if (u.pathname === '/api/ping') return send(res, 200, { app: 'voice-hotkey-dashboard' });
      if (u.pathname === '/favicon.ico' && fs.existsSync(ICO)) return send(res, 200, fs.readFileSync(ICO), 'image/x-icon');
      if (u.pathname === '/logo.svg' && fs.existsSync(LOGO_SVG)) return send(res, 200, fs.readFileSync(LOGO_SVG), 'image/svg+xml');
      if (u.pathname === '/api/state') return send(res, 200, state());
      if (u.pathname === '/api/history') return send(res, 200, history().slice().reverse().map(({ id, timestamp, lang, duration_s, text, empty, failed, error }) => ({ id, timestamp, lang, duration_s, text, empty, failed, error })));
      if (u.pathname === '/api/settings') return send(res, 200, settings());
      if (u.pathname === '/api/devices') return send(res, 200, devices(u.searchParams.has('refresh')));
      if (u.pathname === '/api/health') return send(res, 200, health());
      return send(res, 404, { error: 'not found' });
    }
    if (req.method !== 'POST') return send(res, 405, { error: 'method not allowed' });
    // Only this page may change things: browsers can't add this header on cross-site requests without a CORS preflight, which we never approve.
    if (req.headers['x-voice-dashboard'] !== '1' || (req.headers.origin && req.headers.origin !== ORIGIN)) return send(res, 403, { error: 'forbidden' });
    const body = await readBody(req);
    if (u.pathname === '/api/settings') return send(res, 200, { ok: true, saved: saveSettings(body) });
    if (u.pathname === '/api/test-key') { const r = runToggle(['--test-key'], 40_000); return send(res, 200, { ok: r.out.startsWith('OK'), message: r.out.replace(/^FAIL\s*/, '') }); }
    if (u.pathname === '/api/retry') { return send(res, 200, await retry(body.id)); }
    if (u.pathname === '/api/startup') { setStartup(!!body.enabled); return send(res, 200, { ok: true }); }
    if (u.pathname === '/api/start-hotkey') { startHotkey(); return send(res, 200, { ok: true }); }
    if (u.pathname === '/api/open-folder') { spawn('explorer.exe', [DATA], { detached: true, stdio: 'ignore' }).unref(); return send(res, 200, { ok: true }); }
    return send(res, 404, { error: 'not found' });
  } catch (e) {
    return send(res, 400, { ok: false, error: e.message });
  }
});

/** Runs in the background so the page keeps updating while a long recording is transcribed. */
function retry(id) {
  if (!validId(id)) throw new Error('Unknown recording.');
  if (jobRunning(id)) throw new Error('This one is already being transcribed.');
  return new Promise((resolve) => {
    const child = spawn(process.execPath, [F.toggle, 'transcribe', id], { stdio: 'ignore', windowsHide: true });
    child.on('error', (e) => resolve({ ok: false, error: e.message }));
    child.on('close', () => {
      const p = path.join(F.jobs, id + '.txt'), [status, ...rest] = readText(p).split('\n');
      try { fs.unlinkSync(p); } catch {}
      resolve({ ok: status === 'ok' || status === 'silence', error: rest[0] || 'It did not work. See Health for details.' });
    });
  });
}

function openWindow() {
  if (process.env.VH_NO_WINDOW) return; // used by automated tests only
  const edge = [path.join(process.env['ProgramFiles(x86)'] || 'C:\\Program Files (x86)', 'Microsoft', 'Edge', 'Application', 'msedge.exe'),
    path.join(process.env.ProgramFiles || 'C:\\Program Files', 'Microsoft', 'Edge', 'Application', 'msedge.exe')].find((c) => fs.existsSync(c));
  const child = edge
    ? spawn(edge, [`--app=${ORIGIN}/`, '--window-size=1200,860'], { detached: true, stdio: 'ignore' })
    : spawn('cmd', ['/c', 'start', '', `${ORIGIN}/`], { detached: true, stdio: 'ignore', windowsHide: true });
  child.unref();
}
async function alreadyRunning() {
  try { return (await (await fetch(`${ORIGIN}/api/ping`, { signal: AbortSignal.timeout(800) })).json()).app === 'voice-hotkey-dashboard'; } catch { return false; }
}

// ---------------------------------------------------------------------------
// The page (one file, no outside requests)
// ---------------------------------------------------------------------------
const PAGE = String.raw`<!doctype html>
<html lang="en" data-theme="light">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>AICH FLOW</title>
<link rel="icon" type="image/svg+xml" href="/logo.svg">
<link rel="icon" sizes="any" href="/favicon.ico">
<style>
  :root{--bg:#f4f6f9;--panel:#fff;--ink:#18202b;--muted:#5d6775;--border:#dfe4ea;--accent:#2f6fed;--accent-soft:#e8f0ff;--on-accent:#fff;
    --ok:#1a8a53;--ok-soft:#e5f5ec;--rec:#d23b3b;--rec-soft:#fdeaea;--warn:#a5690b;--warn-soft:#fbf1de;--shadow:0 1px 2px rgba(20,30,50,.06),0 6px 18px rgba(20,30,50,.06);}
  [data-theme="dark"]{--bg:#111419;--panel:#1a1f27;--ink:#e8ecf1;--muted:#9aa4b2;--border:#2b323d;--accent:#6d9bff;--accent-soft:#1c2740;--on-accent:#0d1320;
    --ok:#4fd18a;--ok-soft:#133524;--rec:#ff7a7a;--rec-soft:#3a1b1b;--warn:#e0b04d;--warn-soft:#3a2f10;--shadow:0 1px 2px rgba(0,0,0,.4),0 6px 18px rgba(0,0,0,.3);}
  *{box-sizing:border-box} html,body{margin:0;background:var(--bg);color:var(--ink);font-family:"Segoe UI",system-ui,sans-serif;font-size:14.5px;line-height:1.5}
  .wrap{max-width:1160px;margin:0 auto;padding:18px 22px 40px}
  header{display:flex;align-items:center;justify-content:space-between;gap:12px;margin-bottom:14px}
  h1{font-size:1.3rem;margin:0} .sub{color:var(--muted);font-size:.82rem}
  button{font:inherit;cursor:pointer;border:1px solid var(--border);background:var(--panel);color:var(--ink);border-radius:8px;padding:7px 12px}
  button:hover{border-color:var(--accent)} button:disabled{opacity:.5;cursor:default}
  button.primary{background:var(--accent);border-color:var(--accent);color:var(--on-accent);font-weight:600}
  :focus-visible{outline:2px solid var(--accent);outline-offset:2px}
  nav.tabs{display:flex;gap:4px;border-bottom:1px solid var(--border);margin-bottom:16px}
  nav.tabs button{border:0;border-bottom:2px solid transparent;border-radius:0;background:none;padding:9px 14px;color:var(--muted);font-weight:600}
  nav.tabs button[aria-selected="true"]{color:var(--accent);border-bottom-color:var(--accent)}
  .grid{display:grid;grid-template-columns:repeat(4,1fr);gap:14px;margin-bottom:14px}
  .card{background:var(--panel);border:1px solid var(--border);border-radius:12px;padding:14px 16px;box-shadow:var(--shadow);min-width:0}
  .label{font-size:.72rem;letter-spacing:.06em;text-transform:uppercase;color:var(--muted);margin-bottom:6px}
  .big{font-size:1.45rem;font-weight:700;line-height:1.2} .small{font-size:.83rem;color:var(--muted)}
  .status{display:flex;align-items:center;gap:10px} .dot{width:12px;height:12px;border-radius:50%;background:var(--ok);flex:0 0 auto}
  .rec .dot{background:var(--rec);animation:pulse 1s infinite} @keyframes pulse{50%{opacity:.35}} .rec .big{color:var(--rec)}
  .off .dot{background:var(--muted)}
  .pill{display:inline-block;padding:2px 8px;border-radius:999px;font-size:.75rem;font-weight:600}
  .pill.ok{background:var(--ok-soft);color:var(--ok)} .pill.silence{background:var(--warn-soft);color:var(--warn)} .pill.error{background:var(--rec-soft);color:var(--rec)}
  .row2{display:grid;grid-template-columns:2fr 1fr;gap:14px;margin-bottom:14px}
  .kv{display:grid;grid-template-columns:110px 1fr;gap:6px 10px;font-size:.9rem} .kv dt{color:var(--muted)} .kv dd{margin:0;overflow-wrap:anywhere}
  .last-text{margin-top:8px;white-space:pre-wrap;overflow-wrap:anywhere;max-height:120px;overflow:auto}
  .toolbar{display:flex;gap:10px;align-items:center;margin-bottom:10px;flex-wrap:wrap}
  input,select,textarea{font:inherit;padding:8px 11px;border:1px solid var(--border);border-radius:8px;background:var(--panel);color:var(--ink);color-scheme:light dark}
  input[type=search]{flex:1;min-width:200px} label.chk{display:flex;gap:6px;align-items:center;color:var(--muted);font-size:.85rem}
  .list{display:flex;flex-direction:column;gap:8px}
  .item{background:var(--panel);border:1px solid var(--border);border-radius:10px;padding:10px 12px;display:grid;grid-template-columns:1fr auto;gap:10px;align-items:start}
  .item.empty{opacity:.6} .item.failed{border-color:var(--warn)} .item.failed .text{color:var(--warn)} .meta{font-size:.78rem;color:var(--muted);margin-bottom:3px} .text{white-space:pre-wrap;overflow-wrap:anywhere}
  .copy.done{border-color:var(--ok);color:var(--ok)}
  .dayhead{display:flex;justify-content:space-between;align-items:baseline;margin:14px 2px 2px;padding-bottom:4px;border-bottom:1px solid var(--border);font-weight:600}
  .dayhead:first-child{margin-top:0} .dayhead span{font-weight:400;font-size:.8rem;color:var(--muted)}
  .banner{border-radius:10px;padding:11px 14px;margin-bottom:14px;font-size:.92rem;display:none}
  .banner.warn{background:var(--warn-soft);color:var(--warn)} .banner.bad{background:var(--rec-soft);color:var(--rec)} .banner.good{background:var(--ok-soft);color:var(--ok)}
  .form{display:grid;grid-template-columns:200px 1fr;gap:16px 18px;align-items:start;max-width:820px}
  .form label.f{font-weight:600;padding-top:8px} .form .help{font-size:.8rem;color:var(--muted);margin-top:4px}
  .inline{display:flex;gap:8px;align-items:center;flex-wrap:wrap}
  textarea{width:100%;min-height:110px;resize:vertical}
  .checks{display:flex;flex-direction:column;gap:8px}
  .check{display:grid;grid-template-columns:28px 230px 1fr;gap:8px;align-items:start;background:var(--panel);border:1px solid var(--border);border-radius:10px;padding:10px 12px}
  .check .i{font-weight:700} .check.ok .i{color:var(--ok)} .check.bad .i{color:var(--rec)} .check .d{color:var(--muted);overflow-wrap:anywhere;font-size:.88rem}
  pre.doc{background:var(--bg);border:1px solid var(--border);border-radius:10px;padding:10px 12px;white-space:pre-wrap;font-size:.8rem;overflow-wrap:anywhere}
  .hidden{display:none!important}
  @media (max-width:880px){.grid{grid-template-columns:1fr 1fr}.row2{grid-template-columns:1fr}.form{grid-template-columns:1fr}.check{grid-template-columns:28px 1fr}.check .d{grid-column:2}}
</style>
</head>
<body>
<div class="wrap">
  <header>
    <div><h1 style="display:flex;align-items:center;gap:10px"><img src="/logo.svg" alt="" width="30" height="30" style="border-radius:7px">AICH FLOW</h1><div class="sub" id="sub">Hold or tap the hotkey, speak, and the text is pasted at your cursor</div></div>
    <button id="theme" type="button" aria-label="Switch light or dark mode">🌙 Dark</button>
  </header>
  <nav class="tabs" role="tablist">
    <button role="tab" id="t-overview" aria-selected="true" data-tab="overview">Overview</button>
    <button role="tab" id="t-settings" aria-selected="false" data-tab="settings">Settings</button>
    <button role="tab" id="t-health" aria-selected="false" data-tab="health">Health</button>
  </nav>
  <div class="banner warn" id="banner"></div>

  <!-- OVERVIEW -->
  <section id="overview">
    <div class="grid">
      <div class="card" id="statusCard"><div class="label">Status</div><div class="status"><span class="dot"></span><span class="big" id="status">...</span></div><div class="small" id="statusSub"></div></div>
      <div class="card"><div class="label">Today</div><div class="big" id="today">...</div><div class="small" id="todaySub"></div></div>
      <div class="card"><div class="label">This month</div><div class="big" id="month">...</div><div class="small" id="monthSub"></div></div>
      <div class="card"><div class="label">All time cost</div><div class="big" id="allCost">...</div><div class="small" id="allSub"></div></div>
    </div>
    <div class="row2">
      <div class="card"><div class="label">Last result</div><div id="lastMeta" class="small"></div><div id="lastText" class="last-text"></div></div>
      <div class="card"><div class="label">Setup</div>
        <dl class="kv"><dt>Hotkey</dt><dd id="hotkey"></dd><dt>Microphone</dt><dd id="mic"></dd><dt>Language</dt><dd id="lang"></dd>
          <dt>Engine</dt><dd id="engine"></dd><dt>Rate</dt><dd id="rate"></dd><dt>Audio stored</dt><dd id="storage"></dd></dl>
      </div>
    </div>
    <div class="card">
      <div class="toolbar">
        <div class="label" style="margin:0">History</div>
        <input type="search" id="q" placeholder="Search your dictations..." aria-label="Search history">
        <select id="day" aria-label="Filter by day"><option value="all">All days</option><option value="today">Today</option><option value="yesterday">Yesterday</option>
          <option value="7">Last 7 days</option><option value="30">Last 30 days</option><option value="pick">Pick a date...</option></select>
        <input type="date" id="date" aria-label="Pick a date" hidden>
        <label class="chk"><input type="checkbox" id="showEmpty"> show silent ones</label>
        <label class="chk"><input type="checkbox" id="onlyFailed"> only not transcribed</label>
        <span class="small" id="count"></span>
      </div>
      <div class="list" id="list"></div>
    </div>
  </section>

  <!-- SETTINGS -->
  <section id="settings" class="hidden">
    <div class="card">
      <div class="form">
        <label class="f" for="apiKey">ElevenLabs API key</label>
        <div><div class="inline"><input type="password" id="apiKey" autocomplete="off" spellcheck="false" style="flex:1;min-width:260px" placeholder="Paste your key here">
          <button type="button" id="testKey">Test key</button></div>
          <div class="help" id="keyHelp"></div></div>

        <label class="f" for="device">Microphone</label>
        <div><div class="inline"><select id="device" style="flex:1;min-width:260px"></select><button type="button" id="refreshMics">Refresh</button></div>
          <div class="help">Plugged in a new mic? Press Refresh.</div></div>

        <label class="f" for="language">Language</label>
        <div><select id="language"><option value="auto">Auto detect (best for mixed Bangla and English)</option><option value="bn">Bangla</option><option value="en">English</option></select></div>

        <label class="f" for="hotkeySel">Hotkey</label>
        <div><div class="inline"><span>Alt +</span><select id="hotkeySel"></select></div>
          <div class="help">Hold to record, or tap to start and tap again to stop. Changes apply within a few seconds.</div></div>

        <label class="f" for="maxMinutes">Longest recording</label>
        <div><div class="inline"><input type="number" id="maxMinutes" min="1" max="120" style="width:100px"><span>minutes</span></div>
          <div class="help">A safety limit, so a forgotten recording can never run forever.</div></div>

        <label class="f" for="keepDays">Keep recordings for</label>
        <div><select id="keepDays"><option value="7">7 days</option><option value="14">14 days</option><option value="30">30 days</option><option value="0">Forever</option></select>
          <div class="help">Older audio is deleted once a day. Your text always stays, and audio that has no text yet is never deleted.</div></div>

        <label class="f" for="keyterms">Keyterms</label>
        <div><textarea id="keyterms" placeholder="One word or name per line, for example company names, people, places"></textarea>
          <div class="help">Helps spelling of names and brands. Leave empty to save money: any keyterms add $0.05 per hour.</div></div>

        <label class="f" for="startup">Start at login</label>
        <div><label class="chk" style="color:var(--ink)"><input type="checkbox" id="startup"> Start the hotkey automatically when I sign in to Windows</label></div>

        <div></div>
        <div class="inline"><button type="button" class="primary" id="save">Save settings</button><span class="small" id="saveMsg"></span></div>
      </div>
    </div>
  </section>

  <!-- HEALTH -->
  <section id="health" class="hidden">
    <div class="card" style="margin-bottom:14px">
      <div class="toolbar"><div class="label" style="margin:0">Checks</div><button type="button" id="recheck">Run checks again</button>
        <button type="button" id="startHotkey">Start hotkey</button><button type="button" id="openFolder">Open data folder</button><span class="small" id="healthMsg"></span></div>
      <div class="checks" id="checks"><div class="small">Checking...</div></div>
    </div>
    <div class="card"><div class="label">Details</div><div class="small" id="folder"></div><pre class="doc" id="doctor"></pre><div class="label" style="margin-top:12px">Recent activity (newest first)</div><pre class="doc" id="events"></pre></div>
  </section>
  <footer style="margin-top:28px;padding-top:14px;border-top:1px solid var(--border);display:flex;justify-content:space-between;flex-wrap:wrap;gap:8px" class="small">
    <span>AICH FLOW · version 0.4.1</span>
    <span>Created by <b>Towhid</b> · <a href="https://www.linkedin.com/in/towhidul-islam01" target="_blank" rel="noopener noreferrer" style="color:var(--accent)">LinkedIn</a></span>
  </footer>
</div>
<script>
  const $ = (id) => document.getElementById(id);
  const post = (url, body) => fetch(url, { method: 'POST', headers: { 'Content-Type': 'application/json', 'X-Voice-Dashboard': '1' }, body: JSON.stringify(body || {}) }).then((r) => r.json());
  const fmtDur = (s) => { s = Math.round(s || 0); const h = Math.floor(s / 3600), m = Math.floor((s % 3600) / 60), r = s % 60; return h ? h + 'h ' + m + 'm' : m ? m + 'm ' + r + 's' : r + 's'; };
  const fmtCost = (c) => '$' + (c > 0 && c < 0.01 ? c.toFixed(3) : c.toFixed(2));
  const fmtTime = (t) => (t || '').replace('T', ' ').slice(0, 16);
  const fmtBytes = (b) => b > 1e9 ? (b / 1e9).toFixed(1) + ' GB' : (b / 1e6).toFixed(0) + ' MB';
  const langName = (l) => ({ ben: 'Bangla', eng: 'English', bn: 'Bangla', en: 'English', auto: 'Auto detect' })[l] || l || '';

  // Theme
  function setTheme(t) { document.documentElement.dataset.theme = t; $('theme').textContent = t === 'dark' ? '☀️ Light' : '🌙 Dark'; }
  let theme = 'light';
  try { theme = localStorage.getItem('vh-theme') || (matchMedia('(prefers-color-scheme: dark)').matches ? 'dark' : 'light'); } catch {}
  setTheme(theme);
  $('theme').onclick = () => { theme = theme === 'dark' ? 'light' : 'dark'; setTheme(theme); try { localStorage.setItem('vh-theme', theme); } catch {} };

  // Tabs
  function showTab(name) {
    for (const b of document.querySelectorAll('nav.tabs button')) b.setAttribute('aria-selected', String(b.dataset.tab === name));
    for (const s of ['overview', 'settings', 'health']) $(s).classList.toggle('hidden', s !== name);
    if (name === 'settings') loadSettings();
    if (name === 'health') loadHealth();
  }
  for (const b of document.querySelectorAll('nav.tabs button')) b.onclick = () => showTab(b.dataset.tab);

  // History with day filter
  let rows = [], historyVersion = null;
  const retrying = new Set();
  const pad = (n) => String(n).padStart(2, '0');
  const dayKey = (d) => d.getFullYear() + '-' + pad(d.getMonth() + 1) + '-' + pad(d.getDate());
  function dayRange() {
    const v = $('day').value, now = new Date(), back = (n) => { const d = new Date(now); d.setDate(d.getDate() - n); return dayKey(d); };
    if (v === 'today') return [back(0), back(0)]; if (v === 'yesterday') return [back(1), back(1)];
    if (v === '7') return [back(6), back(0)]; if (v === '30') return [back(29), back(0)];
    if (v === 'pick') return $('date').value ? [$('date').value, $('date').value] : null;
    return null;
  }
  function dayLabel(key) {
    const now = new Date(), y = new Date(now); y.setDate(y.getDate() - 1);
    const nice = new Date(key + 'T00:00:00').toLocaleDateString('en-GB', { weekday: 'short', day: 'numeric', month: 'short', year: 'numeric' });
    return key === dayKey(now) ? 'Today · ' + nice : key === dayKey(y) ? 'Yesterday · ' + nice : nice;
  }
  function renderList() {
    const onlyFailed = $('onlyFailed').checked, q = $('q').value.trim().toLowerCase(), showEmpty = $('showEmpty').checked, range = dayRange();
    const shown = rows.filter((r) => { const k = (r.timestamp || '').slice(0, 10); return (showEmpty || !r.empty) && (!onlyFailed || r.failed) && (!q || (r.text || '').toLowerCase().includes(q)) && (!range || (k >= range[0] && k <= range[1])); });
    $('count').textContent = shown.length + ' of ' + rows.length;
    const list = $('list'); list.replaceChildren();
    const per = {}; for (const r of shown) { const k = (r.timestamp || '').slice(0, 10); per[k] = per[k] || { n: 0, s: 0 }; per[k].n++; per[k].s += r.duration_s || 0; }
    let cur = null;
    for (const r of shown.slice(0, 500)) {
      const k = (r.timestamp || '').slice(0, 10);
      if (k !== cur) { cur = k; const h = document.createElement('div'); h.className = 'dayhead'; const sp = document.createElement('span'); sp.textContent = per[k].n + ' dictations · ' + fmtDur(per[k].s); h.append(document.createTextNode(dayLabel(k)), sp); list.append(h); }
      const item = document.createElement('div'); item.className = 'item' + (r.empty ? ' empty' : '');
      const body = document.createElement('div'); const meta = document.createElement('div'); meta.className = 'meta';
      meta.textContent = fmtTime(r.timestamp).slice(11) + ' · ' + fmtDur(r.duration_s) + (r.lang ? ' · ' + langName(r.lang) : '');
      const text = document.createElement('div'); text.className = 'text'; text.textContent = r.failed ? 'Not transcribed yet. ' + (r.error || '') : r.empty ? '(silence, nothing transcribed)' : r.text;
      body.append(meta, text);
      const btn = document.createElement('button'); btn.className = 'copy'; btn.type = 'button'; btn.textContent = 'Copy'; btn.disabled = !!r.empty;
      btn.onclick = async () => { try { await navigator.clipboard.writeText(r.text); btn.textContent = 'Copied'; btn.classList.add('done'); setTimeout(() => { btn.textContent = 'Copy'; btn.classList.remove('done'); }, 1500); } catch { btn.textContent = 'Failed'; } };
      if (r.failed) {
        item.classList.add('failed'); btn.textContent = retrying.has(r.id) ? 'Working...' : 'Retry'; btn.disabled = retrying.has(r.id);
        btn.onclick = async () => {
          retrying.add(r.id); btn.textContent = 'Working...'; btn.disabled = true;
          let x; try { x = await post('/api/retry', { id: r.id }); } catch { x = { ok: false, error: 'Lost connection to the app.' }; }
          retrying.delete(r.id); if (!x.ok) r.error = x.error;
          await loadHistory(); tick();
        };
      }
      item.append(body, btn); list.append(item);
    }
    if (!shown.length) { const p = document.createElement('div'); p.className = 'small'; p.textContent = (q || range) ? 'No dictations match this filter.' : 'No dictations yet. Press the hotkey and speak.'; list.append(p); }
  }
  $('q').oninput = renderList; $('showEmpty').onchange = renderList; $('onlyFailed').onchange = renderList; $('date').onchange = renderList;
  $('day').onchange = () => { const pick = $('day').value === 'pick'; $('date').hidden = !pick; if (pick && !$('date').value) $('date').value = dayKey(new Date()); renderList(); };
  async function loadHistory() { rows = await (await fetch('/api/history')).json(); renderList(); }

  // Live state
  let firstTick = true;
  async function tick() {
    let s;
    try { s = await (await fetch('/api/state')).json(); } catch { banner('bad', 'Lost connection to the app. Close this window and open it again from the tray icon.'); return; }
    if (!s.configured) banner('warn', 'Welcome! Paste your ElevenLabs API key in Settings and press Save. Everything else is set up for you.');
    else if (!s.hotkeyRunning) banner('warn', 'The hotkey is not running, so ' + s.hotkey + ' will not work. Go to Health and press "Start hotkey".');
    else if (s.quiet && s.recording) banner('warn', 'Recording, but the microphone hears no voice. Check that it is on and its volume is up.');
    else if (s.failed) banner('warn', s.failed + (s.failed === 1 ? ' recording has' : ' recordings have') + ' not been turned into text yet. The audio is safe. Tick "only not transcribed" in History and press Retry.');
    else banner(null);
    if (firstTick) { firstTick = false; if (!s.configured) showTab('settings'); }
    const sc = $('statusCard'); sc.classList.toggle('rec', s.recording); sc.classList.toggle('off', !s.hotkeyRunning && !s.recording);
    $('status').textContent = s.recording ? 'Recording' : s.starting ? 'Starting' : s.hotkeyRunning ? 'Ready' : 'Off';
    $('statusSub').textContent = s.recording ? fmtDur(s.recordingSeconds) + ' of audio so far' : s.starting ? 'Getting the microphone ready' : s.hotkeyRunning ? 'Press ' + s.hotkey + ' to dictate' : 'Hotkey not running';
    $('today').textContent = fmtDur(s.usage.today.seconds); $('todaySub').textContent = s.usage.today.dictations + ' dictations · about ' + fmtCost(s.usage.today.cost);
    $('month').textContent = fmtDur(s.usage.month.seconds); $('monthSub').textContent = s.usage.month.dictations + ' dictations · about ' + fmtCost(s.usage.month.cost);
    $('allCost').textContent = fmtCost(s.usage.all.cost); $('allSub').textContent = fmtDur(s.usage.all.seconds) + ' of audio · ' + s.usage.all.dictations + ' dictations';
    $('hotkey').textContent = s.hotkey; $('mic').textContent = s.mic; $('lang').textContent = langName(s.language); $('engine').textContent = s.engine;
    $('rate').textContent = '$' + s.usage.rate.toFixed(2) + ' per hour' + (s.keyterms ? ' (with ' + s.keyterms + ' keyterms)' : '');
    $('storage').textContent = fmtBytes(s.storage.bytes) + ' · ' + s.storage.files + ' recordings';
    const lm = $('lastMeta'); lm.replaceChildren();
    if (s.last) { const p = document.createElement('span'); p.className = 'pill ' + (s.last.status || 'error'); p.textContent = (s.last.status || 'error').toUpperCase(); lm.append(p, document.createTextNode('  ' + fmtTime(s.last.time))); $('lastText').textContent = s.last.text; }
    else { lm.textContent = 'Nothing yet.'; $('lastText').textContent = ''; }
    if (s.historyVersion !== historyVersion) { historyVersion = s.historyVersion; loadHistory(); }
  }
  function banner(kind, text) { const b = $('banner'); if (!kind) { b.style.display = 'none'; return; } b.className = 'banner ' + kind; b.textContent = text; b.style.display = 'block'; }

  // Settings
  async function loadMics(refresh, selected, selectedName) {
    const sel = $('device'); sel.replaceChildren(new Option('Looking for microphones...', ''));
    const list = await (await fetch('/api/devices' + (refresh ? '?refresh=1' : ''))).json();
    sel.replaceChildren();
    if (!list.length) sel.append(new Option('No microphone found', ''));
    for (const d of list) sel.append(new Option(d.name, d.id));
    if (selected && !list.some((d) => d.id === selected)) sel.append(new Option((selectedName || selected) + ' (not connected)', selected));
    if (selected) sel.value = selected;
  }
  async function loadSettings() {
    const s = await (await fetch('/api/settings')).json();
    $('apiKey').value = ''; $('apiKey').placeholder = s.apiKeySet ? 'Saved (' + s.apiKeyHint + '). Paste a new key only to replace it' : 'Paste your key here';
    $('keyHelp').textContent = s.apiKeySet ? 'A key is saved. It never leaves this computer except to talk to ElevenLabs.' : 'Get it at elevenlabs.io, in your account under API keys. Give it Speech to Text permission.';
    $('language').value = s.language;
    const hk = $('hotkeySel'); hk.replaceChildren(); for (const k of s.hotkeys) hk.append(new Option(k, k)); hk.value = s.hotkey;
    $('maxMinutes').value = s.maxMinutes; $('keepDays').value = s.keepDays; $('keyterms').value = s.keyterms.join('\n'); $('startup').checked = s.startAtLogin;
    $('saveMsg').textContent = '';
    loadMics(false, s.device, s.deviceName);
  }
  $('refreshMics').onclick = () => loadMics(true, $('device').value);
  $('save').onclick = async () => {
    const btn = $('save'); btn.disabled = true; $('saveMsg').textContent = 'Saving...';
    const sel = $('device'); const opt = sel.options[sel.selectedIndex];
    const r = await post('/api/settings', { apiKey: $('apiKey').value, language: $('language').value, device: sel.value, deviceName: opt ? opt.text.replace(/ \(not connected\)$/, '') : '',
      hotkey: $('hotkeySel').value, maxMinutes: $('maxMinutes').value, keepDays: Number($('keepDays').value), keyterms: $('keyterms').value.split('\n') });
    let st = { ok: true };
    const cur = (await (await fetch('/api/settings')).json()).startAtLogin;
    if (r.ok && cur !== $('startup').checked) st = await post('/api/startup', { enabled: $('startup').checked });
    btn.disabled = false;
    if (!r.ok) { $('saveMsg').textContent = r.error || 'Could not save.'; return; }
    if (!st.ok) { $('saveMsg').textContent = 'Saved, but start at login failed: ' + (st.error || ''); return; }
    $('saveMsg').textContent = '✔ Saved.' + (r.saved.includes('API key') ? ' Key saved. Press "Test key" to check it works.' : '');
    loadSettings(); tick();
  };
  $('testKey').onclick = async () => {
    const btn = $('testKey'); btn.disabled = true; $('keyHelp').textContent = 'Testing (sends 1 second of silence)...';
    if ($('apiKey').value.trim()) { const r = await post('/api/settings', { apiKey: $('apiKey').value }); if (!r.ok) { $('keyHelp').textContent = r.error; btn.disabled = false; return; } $('apiKey').value = ''; }
    const t = await post('/api/test-key');
    btn.disabled = false;
    $('keyHelp').textContent = t.ok ? '✔ The key works and the account has balance.' : '✗ ' + (t.message === 'NO_KEY' ? 'No key saved yet.' : t.message);
    loadSettings();
  };

  // Health
  async function loadHealth() {
    $('checks').replaceChildren(Object.assign(document.createElement('div'), { className: 'small', textContent: 'Checking...' }));
    const h = await (await fetch('/api/health')).json();
    const box = $('checks'); box.replaceChildren();
    for (const c of h.checks) {
      const row = document.createElement('div'); row.className = 'check ' + (c.ok ? 'ok' : 'bad');
      const i = document.createElement('div'); i.className = 'i'; i.textContent = c.ok ? '✔' : '✗';
      const n = document.createElement('div'); n.textContent = c.name;
      const d = document.createElement('div'); d.className = 'd'; d.textContent = c.detail;
      row.append(i, n, d); box.append(row);
    }
    $('folder').textContent = 'App folder: ' + h.folder + ' · version ' + h.version;
    $('doctor').textContent = h.doctor; $('events').textContent = h.events || 'Nothing yet.';
  }
  $('recheck').onclick = loadHealth;
  $('startHotkey').onclick = async () => { const r = await post('/api/start-hotkey'); $('healthMsg').textContent = r.ok ? 'Starting... checks refresh in 5 seconds.' : r.error; setTimeout(() => { loadHealth(); tick(); }, 5000); };
  $('openFolder').onclick = () => post('/api/open-folder');

  tick(); setInterval(tick, 1000);
</script>
</body>
</html>`;

if (await alreadyRunning()) {
  openWindow();
} else {
  server.listen(PORT, '127.0.0.1', () => {
    openWindow();
    setInterval(() => { if (Date.now() - lastHit > IDLE_EXIT_MS) server.close(() => { process.exitCode = 0; }); }, 10_000).unref();
  });
}
