/**
 * Records every line in src/lib/voiceLines.ts, plus the crowd, into public/voice/v1 as MP3.
 * Uses Kokoro-82M (Apache 2.0), a free text-to-speech model that runs on this computer. Only needed after changing the lines.
 *
 *   mkdir tmp && cd tmp && npm init -y && npm i kokoro-js @breezystack/lamejs
 *   (put onnx-community/Kokoro-82M-v1.0-ONNX in ./models/onnx-community/Kokoro-82M-v1.0-ONNX)
 *   node ../scripts/voice/record.mjs [voice] [part] [parts]      from that folder; default voice am_fenrir
 */
import fs from 'node:fs';
import path from 'node:path';
import { pathToFileURL, fileURLToPath } from 'node:url';

/** Import a package from the folder this runs in, not from this file's folder. */
const load = async (p) => {
  const dir = path.join(process.cwd(), 'node_modules', p), pkg = JSON.parse(fs.readFileSync(path.join(dir, 'package.json'), 'utf8'));
  let e = pkg.exports?.['.'] ?? pkg.exports ?? pkg.module ?? pkg.main;
  while (typeof e === 'object') e = e.node ?? e.import ?? e.default;
  return import(pathToFileURL(path.join(dir, e)).href);
};
const { KokoroTTS } = await load('kokoro-js');
const { env } = await load('@huggingface/transformers');
const { Mp3Encoder } = await load('@breezystack/lamejs');
const here = path.dirname(fileURLToPath(import.meta.url));
const { allClips, VOICE_PATH } = await import(pathToFileURL(path.join(here, '../../src/lib/voiceLines.ts')).href);

const [voice = 'am_fenrir', part = '0', parts = '1'] = process.argv.slice(2);
const OUT = process.env.OUT ?? path.join(here, '../../public', VOICE_PATH);
const RATE = 24000;
fs.mkdirSync(OUT, { recursive: true });

/** The model guesses Indian names badly, so their sounds are spelled out here. */
const SOUNDS = {
  Iyer: 'ˈaɪjɚ', Kulkarni: 'kʊlkˈɑːɹni', Deshpande: 'dɛʃpˈɑːndeɪ', Naik: 'nˈaɪk', Patil: 'pɑːtˈiːl', Gokhale: 'ɡoʊkˈɑːleɪ',
  Rane: 'ɹˈɑːneɪ', Sawant: 'sˈɑːwənt', Kadam: 'kˈʌdəm', Raghavan: 'ɹˈɑːɡəvən', Venkatesh: 'vˈɛŋkəteɪʃ', Subramaniam: 'sʊbɹəmˈʌniəm',
  Iyengar: 'ˈaɪjɛŋɡɑːɹ', Natarajan: 'nˌʌtəɹˈɑːdʒən', Murugan: 'mˈʊɹʊɡən', Selvam: 'sˈɛlvəm', Anand: 'ˈɑːnənd', Arumugam: 'ˌɑːɹʊmˈʊɡəm',
};

env.allowRemoteModels = false;
env.localModelPath = path.join(process.cwd(), 'models/');
const tts = await KokoroTTS.from_pretrained('onnx-community/Kokoro-82M-v1.0-ONNX', { dtype: 'fp32', device: 'cpu' });
const tokenize = tts.tokenizer;
let last = '';
let fix = null;
tts.tokenizer = (ph, o) => { last = ph; return tokenize(fix ? fix(ph) : ph, o); };

const STAND_IN = /b[əɐ]n[ˈˌ]æn[əɐ]/;
async function speak(text, v, speed) {
  const name = Object.keys(SOUNDS).find((n) => text.includes(n));
  fix = null;
  if (name) {
    // Say the line with a stand-in word whose sounds are known, then swap in the name's.
    fix = (ph) => { if (!STAND_IN.test(ph)) throw new Error(`no stand-in in ${ph}`); return ph.replace(STAND_IN, SOUNDS[name]); };
  }
  const { audio } = await tts.generate(name ? text.replace(name, 'banana') : text, { voice: v, speed });
  return audio;
}

/** Trim silence and level the loudness, so clips join up and none jumps out. */
function tidy(a, target = 0.13) {
  let i = 0, j = a.length - 1;
  while (i < j && Math.abs(a[i]) < 0.012) i++;
  while (j > i && Math.abs(a[j]) < 0.012) j--;
  const x = a.slice(Math.max(0, i - 500), Math.min(a.length, j + 1400));
  let e = 0, n = 0;
  for (const v of x) if (Math.abs(v) > 0.02) { e += v * v; n++; }
  const g = target / Math.sqrt(e / Math.max(1, n));
  for (let k = 0; k < x.length; k++) x[k] = Math.tanh(x[k] * g * 1.1) / 1.05;
  return x;
}

function save(id, a, kbps) {
  const enc = new Mp3Encoder(1, RATE, kbps), s = Int16Array.from(a, (v) => Math.max(-1, Math.min(1, v)) * 32767), out = [];
  for (let i = 0; i < s.length; i += 576) out.push(Buffer.from(enc.encodeBuffer(s.subarray(i, i + 576))));
  out.push(Buffer.from(enc.flush()));
  fs.writeFileSync(path.join(OUT, `${id}.mp3`), Buffer.concat(out));
}

// ---- lines ----
const SPEED = { calm: 1.2, big: 1.2, score: 1.25 };
const mine = allClips().filter((_, i) => i % Number(parts) === Number(part));
for (const c of mine) save(c.id, tidy(await speak(c.text, voice, SPEED[c.mood]), c.mood === 'big' ? 0.16 : 0.13), 48);
console.log(`part ${part}: ${mine.length} clips`);

// ---- crowd: hundreds of overlapping shouts in many voices, with a stadium echo ----
if (part === '0') {
  const rand = (a, b) => a + Math.random() * (b - a);
  const VOICES = ['af_bella', 'af_sarah', 'af_nova', 'af_sky', 'am_adam', 'am_michael', 'am_puck', 'am_fenrir', 'am_eric', 'bm_george', 'bm_lewis', 'bf_emma'];
  const shouts = [], talk = [];
  for (const v of VOICES) {
    for (const t of ['Yeeeaaah!', 'Woooooo!', 'Oooooh yes!']) shouts.push(tidy(await speak(t, v, 0.7)));
    talk.push(tidy(await speak('Come on now, let us see what happens here, this could be a good one, I think he is ready.', v, 1)));
  }
  const add = (out, src, at, rate, g, wrap) => {
    for (let k = 0; k * rate < src.length - 1; k++) {
      let i = at + k;
      if (wrap) i %= out.length; else if (i >= out.length) break;
      const p = k * rate, f = p | 0;
      out[i] += g * (src[f] + (src[f + 1] - src[f]) * (p - f));
    }
  };
  /** Echo from a big ground: many quiet, delayed copies, softer and duller. `wrap` keeps a loop seamless. */
  const echo = (x, wrap) => {
    const y = Float32Array.from(x), taps = Array.from({ length: 90 }, () => [rand(0.02, 0.9) * RATE | 0, rand(-1, 1)]);
    for (const [d, g] of taps) { const k = g * Math.exp(-d / RATE * 4) * 0.4; for (let i = wrap ? 0 : d; i < x.length; i++) y[i] += k * x[(i - d + x.length) % x.length]; }
    let lp = 0;
    for (let i = 0; i < y.length; i++) { lp += 0.45 * (y[i] - lp); y[i] = lp; }
    return y;
  };
  const level = (x, peak) => { let m = 0; for (const v of x) m = Math.max(m, Math.abs(v)); return x.map((v) => v / m * peak); };

  const cheer = new Float32Array(RATE * 5);
  for (let i = 0; i < 420; i++) {
    const at = Math.max(0, 0.25 + Math.abs(rand(-1, 1) * rand(0, 1)) * 2.8);
    add(cheer, shouts[i % shouts.length], at * RATE | 0, rand(0.75, 1.35), rand(0.2, 1) * Math.exp(-at * 0.5));
  }
  const big = level(echo(cheer, false), 0.9);
  for (let i = 0; i < big.length; i++) big[i] *= Math.min(1, i / (RATE * 0.25)) * Math.min(1, (big.length - i) / (RATE * 1.8));
  save('crowd-cheer', big, 56);

  const hum = new Float32Array(RATE * 12);
  for (let i = 0; i < 260; i++) add(hum, talk[i % talk.length], rand(0, hum.length) | 0, rand(0.8, 1.25), rand(0.2, 1), true);
  save('crowd-hum', level(echo(hum, true), 0.7), 40);
  console.log('crowd done');
}
