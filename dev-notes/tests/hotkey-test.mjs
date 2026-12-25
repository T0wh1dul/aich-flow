// Runs hotkey-test.ahk in a safe copy: scripted microphone, fake ElevenLabs, no paste, no clipboard, Alt+F11. About 40 seconds.
//   node hotkey-test.mjs <path to app\> <empty work folder> <runtime folder with node, ffmpeg and AutoHotkey64>
import fs from 'node:fs';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath, pathToFileURL } from 'node:url';
const [app, dir, runtime] = process.argv.slice(2).map((p) => path.resolve(p));
const here = path.dirname(fileURLToPath(import.meta.url));
fs.mkdirSync(path.join(dir, 'data', 'audio'), { recursive: true });
for (const f of ['core.mjs', 'engine.mjs', 'voice-hotkey.ahk', 'label.ahk']) fs.copyFileSync(path.join(app, f), path.join(dir, f));
for (const f of ['mock-api.mjs', 'fake-mic.mjs', 'hotkey-test.ahk']) fs.copyFileSync(path.join(here, f), path.join(dir, f));
const patch = (f, list) => { let s = fs.readFileSync(path.join(dir, f), 'utf8'); for (const [a, b] of list) { if (s.split(a).length !== 2) throw new Error(`${f} changed, update this test: ${a}`); s = s.replace(a, () => b); } fs.writeFileSync(path.join(dir, f), s); };
patch('engine.mjs', [['spawn(ffmpegPath(cfg), micArgs(cfg.device)', `spawn(process.execPath, ['${path.join(dir, 'fake-mic.mjs').replaceAll('\\', '/')}', cfg.device]`]]);
patch('voice-hotkey.ahk', [['Send("^v")', 'global Pastes += 1'], ['A_Clipboard := text', 'global LastText := text'], ['if FileExist(A_ProgramFiles . "\\nodejs\\node.exe")', 'if false'],
  ['NodePath := "node"', `NodePath := "${path.join(runtime, 'node.exe')}"`], ['    TrayTip(', '    Format(']]);
fs.writeFileSync(path.join(dir, 'data', 'hotkey.txt'), 'F11');
fs.writeFileSync(path.join(dir, 'mode.txt'), 'ok');
fs.writeFileSync(path.join(dir, 'config.json'), JSON.stringify({ elevenlabs_api_key: 'fake-key-for-tests-000000', device: JSON.stringify({ delay: 700 }), device_name: 'Test Mic', max_recording_seconds: 4, ffmpeg_path: path.join(runtime, 'ffmpeg.exe') }));
const r = spawnSync(path.join(runtime, 'AutoHotkey64.exe'), ['/ErrorStdOut', path.join(dir, 'hotkey-test.ahk')], { encoding: 'utf8', timeout: 90_000, env: { ...process.env, NODE_OPTIONS: '--import=' + pathToFileURL(path.join(dir, 'mock-api.mjs')) } });
let log = '';
try { log = fs.readFileSync(path.join(dir, 'test.log'), 'utf8'); } catch {}
console.log(log + (r.stdout || '') + (r.stderr || ''));
const ok = /\nDONE/.test(log) && !/FAIL|ERROR/.test(log);
console.log(ok ? 'ALL PASSED' : 'FAILED');
process.exit(ok ? 0 : 1);
