// Run: npm run eval:voice   (macOS only: uses `say` + `afconvert`; needs an LLM key in server/.env)
// Measures word error rate (WER) of the speech-to-text step on SYNTHESISED speech: several voices,
// a fast speaking rate, and added background noise. It is NOT live human speech and NOT the glasses' microphone.
import { execFileSync } from 'node:child_process'
import { mkdtempSync, readFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import '../server/env.mjs'
import { LLM } from '../server/llm.mjs'
import { transcribe } from '../server/stt.mjs'

if (process.platform !== 'darwin') { console.log('This eval needs macOS (say, afconvert).'); process.exit(0) }
if (!LLM.key) { console.log('No LLM key configured (server/.env): cannot run.'); process.exit(0) }

const SENTENCES = [
  'Yes I can join but I have to leave by six',
  'Tell Maya I will review the pricing page after lunch',
  'Thanks, I will send the report tomorrow morning',
  'No, I cannot make it to the call at five',
  'Please move the meeting to Friday at three p m',
  'I will check the Binance announcement and get back to you',
  "Sounds good, let's do it on Monday",
  'Can you share the link to the document again',
  'I am on my way, ten minutes',
  'Ask them to send the invoice for forty five dollars',
]
const VOICES = (process.env.VOICES || 'Rishi,Daniel,Karen,Kathy,Ralph').split(',')

// --- normalise so "6" and "six", "I'll" and "I will" do not count as errors
const ONES = ['zero','one','two','three','four','five','six','seven','eight','nine','ten','eleven','twelve','thirteen','fourteen','fifteen','sixteen','seventeen','eighteen','nineteen']
const TENS = { twenty: 20, thirty: 30, forty: 40, fifty: 50, sixty: 60 }
function norm(t) {
  let w = t.toLowerCase().replace(/[’]/g, "'").replace(/\b(\d{1,2})\s*(a\.?m\.?|p\.?m\.?)\b/g, '$1 $2').replace(/\bp\.?\s?m\b\.?/g, 'pm').replace(/\ba\.?\s?m\b\.?/g, 'am')
    .replace(/can't/g, 'cannot').replace(/\bi'll\b/g, 'i will').replace(/let's/g, 'let us').replace(/[^a-z0-9' ]/g, ' ').split(/\s+/).filter(Boolean)
  const out = []
  for (let i = 0; i < w.length; i++) {
    if (TENS[w[i]]) { const n = TENS[w[i]] + (ONES.indexOf(w[i + 1]) > 0 && ONES.indexOf(w[i + 1]) < 10 ? ONES.indexOf(w[++i]) : 0); out.push(String(n)) }
    else if (ONES.includes(w[i])) out.push(String(ONES.indexOf(w[i])))
    else out.push(w[i])
  }
  return out
}
function wer(ref, hyp) {
  const r = norm(ref), h = norm(hyp), d = Array.from({ length: r.length + 1 }, (_, i) => [i, ...Array(h.length).fill(0)])
  for (let j = 0; j <= h.length; j++) d[0][j] = j
  for (let i = 1; i <= r.length; i++) for (let j = 1; j <= h.length; j++)
    d[i][j] = Math.min(d[i - 1][j] + 1, d[i][j - 1] + 1, d[i - 1][j - 1] + (r[i - 1] === h[j - 1] ? 0 : 1))
  return { errors: d[r.length][h.length], words: r.length }
}

const dir = mkdtempSync(join(tmpdir(), 'voice-eval-'))
function speak(text, voice, rate) {
  const aiff = join(dir, 'a.aiff'), wav = join(dir, 'a.wav')
  execFileSync('say', ['-v', voice, '-r', String(rate), '-o', aiff, text])
  execFileSync('afconvert', ['-f', 'WAVE', '-d', 'LEI16@16000', '-c', '1', aiff, wav])
  return readFileSync(wav).subarray(44)                                   // raw PCM s16le 16 kHz mono
}
function addNoise(pcm, snrDb) {                                            // white noise at a given signal-to-noise ratio
  const s = new Int16Array(pcm.buffer, pcm.byteOffset, pcm.length / 2)
  let p = 0; for (const x of s) p += x * x; p /= s.length
  const sigma = Math.sqrt(p / 10 ** (snrDb / 10)), out = new Int16Array(s.length)
  for (let i = 0; i < s.length; i++) {
    const g = Math.sqrt(-2 * Math.log(Math.random() || 1e-9)) * Math.cos(2 * Math.PI * Math.random())
    out[i] = Math.max(-32768, Math.min(32767, Math.round(s[i] + g * sigma)))
  }
  return Buffer.from(out.buffer)
}

const conditions = [
  ...VOICES.map(v => ({ name: `clean, ${v}`, voice: v, rate: 175, snr: null })),
  { name: 'fast speech (230 wpm), Rishi', voice: VOICES[0], rate: 230, snr: null },
  { name: 'noise 15 dB SNR, Rishi', voice: VOICES[0], rate: 175, snr: 15 },
  { name: 'noise 5 dB SNR, Rishi', voice: VOICES[0], rate: 175, snr: 5 },
]
let totalErr = 0, totalWords = 0
const worst = []
for (const c of conditions) {
  let e = 0, n = 0, failed = 0
  for (const s of SENTENCES) {
    let pcm = speak(s, c.voice, c.rate); if (c.snr) pcm = addNoise(pcm, c.snr)
    const got = await transcribe(pcm)
    if (got === null) { failed++; continue }
    const r = wer(s, got); e += r.errors; n += r.words
    if (r.errors) worst.push(`  [${c.name}] said: "${s}"  heard: "${got}"`)
    await new Promise(r => setTimeout(r, 400))
  }
  totalErr += e; totalWords += n
  console.log(`${c.name.padEnd(34)} WER ${n ? ((100 * e) / n).toFixed(1) : '-'}%  (${e} errors / ${n} words${failed ? `, ${failed} calls failed` : ''})`)
}
console.log(`\nOverall WER ${totalWords ? ((100 * totalErr) / totalWords).toFixed(1) : '-'}% over ${totalWords} words, model ${process.env.STT_MODEL || 'default'}`)
if (worst.length) console.log('\nMistakes:\n' + worst.slice(0, 12).join('\n'))
rmSync(dir, { recursive: true, force: true })
