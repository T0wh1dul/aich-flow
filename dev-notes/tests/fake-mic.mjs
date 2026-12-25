// A scripted microphone for engine-test.mjs. The device name is JSON: delay (ms before any sound), error (print it and quit),
// plan: [["voice" | "quiet" | "nothing" | "die", seconds], ...]
import fs from 'node:fs';
const { delay = 0, error, plan = [['voice', 600]] } = JSON.parse(process.argv[2]);
const wait = (ms) => new Promise((r) => setTimeout(r, ms));
if (error) { fs.writeSync(2, error); process.exit(1); }
await wait(delay);
const block = (loud) => { const b = Buffer.alloc(1600); for (let i = 0; i < 800; i++) b.writeInt16LE(Math.round(Math.sin(i / 8) * loud), i * 2); return b; };
const sound = { voice: block(1500), quiet: block(10) };
for (const [kind, seconds] of plan) {
  if (kind === 'die') process.exit(1);
  if (kind === 'nothing') { await wait(seconds * 1000); continue; }
  const t0 = Date.now();
  for (let i = 0; i < seconds * 20; i++) { process.stdout.write(sound[kind]); await wait(Math.max(0, t0 + (i + 1) * 50 - Date.now())); }
}
