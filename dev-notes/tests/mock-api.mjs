// Fake ElevenLabs for tests: nothing is sent or billed. Put it next to the copied scripts, with mode.txt saying ok, down, 401,
// hang-once (the first upload gets no answer) or reset-once (the first upload is cut off).
// PowerShell: $env:NODE_OPTIONS = "--import=file:///C:/path/to/copy/mock-api.mjs"
import fs from 'node:fs';
const real = globalThis.fetch;
const here = (name) => new URL('./' + name, import.meta.url);
globalThis.fetch = async (url, options) => {
  if (!String(url).includes('elevenlabs')) return real(url, options);
  const mode = fs.readFileSync(here('mode.txt'), 'utf8').trim();
  fs.appendFileSync(here('calls.txt'), mode + '\n');
  const first = fs.readFileSync(here('calls.txt'), 'utf8').trim().split('\n').length === 1;
  if (mode === 'hang-once' && first) await new Promise((_, no) => {
    const alive = setInterval(() => {}, 1000);
    options.signal.addEventListener('abort', () => { clearInterval(alive); no(options.signal.reason); });
  });
  if (mode === 'reset-once' && first) throw Object.assign(new TypeError('fetch failed'), { cause: { code: 'ECONNRESET' } });
  if (mode === 'down') throw Object.assign(new TypeError('fetch failed'), { cause: { code: 'ENOTFOUND' } });
  if (mode === '401') return new Response('bad key', { status: 401 });
  return new Response(JSON.stringify({ text: 'টেস্ট OK', language_code: 'ben' }), { status: 200 });
};
