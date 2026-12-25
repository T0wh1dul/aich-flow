#!/usr/bin/env node
/**
 * AICH FLOW commands. Recording itself is done by engine.mjs, which voice-hotkey.ahk starts.
 *
 *   node toggle.mjs --setup <ELEVENLABS_API_KEY> [language]   first-time setup (language: auto | bn | en | any ISO code)
 *   node toggle.mjs --doctor                                  check everything is ready
 *   node toggle.mjs --list-devices                            print "id<TAB>name" per microphone
 *   node toggle.mjs --set-device <id> <name>                  choose a microphone
 *   node toggle.mjs --test-file <file.wav>                    transcribe an existing recording and print the text
 *   node toggle.mjs --test-key                                send 1 s of silence to check the key and balance (prints OK or FAIL)
 *   node toggle.mjs transcribe <id>                           turn a saved recording into text (Retry in the dashboard)
 *
 * It sets process.exitCode and returns instead of calling process.exit(): a forced exit while handles are closing
 * triggers a native libuv crash on Windows.
 */
import fs from 'node:fs';
import path from 'node:path';
import { CONFIG, DATA, AUDIO, SAMPLE_RATE, loadConfig, saveConfig, loadKeyterms, event, validId, ffmpegPath, listDshowDevices,
  wavFromPcm, transcribe, wavOf, transcribeRecording } from './core.mjs';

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

async function cmdTranscribe(id) {
  if (!validId(id) || !fs.existsSync(wavOf(id))) { console.error('no such recording'); process.exitCode = 1; return; }
  if ((await transcribeRecording(id)).status === 'error') process.exitCode = 1;
}

// ---------------------------------------------------------------------------
const [cmd, a1, a2] = process.argv.slice(2);
try {
  if (cmd === 'transcribe') await cmdTranscribe(a1);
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
  else { console.log('Commands: transcribe <id>, --setup, --doctor, --list-devices, --set-device, --test-file, --test-key'); process.exitCode = 1; }
} catch (e) {
  event(`${cmd} crashed: ${e.message}`);
  console.error(`✗ ${e.message}`);
  process.exitCode = 1;
}
