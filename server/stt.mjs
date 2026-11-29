// Speech to text through an audio-capable chat model (OpenAI-compatible API).
// Input: PCM signed 16-bit little-endian, 16 kHz, mono (what the Even Hub SDK delivers).
import './env.mjs'
import { LLM } from './llm.mjs'

export const STT_MODEL = process.env.STT_MODEL || 'nvidia/nemotron-3-nano-omni-30b-a3b-reasoning'

export function wavFromPcm(pcm) {
  const h = Buffer.alloc(44)
  h.write('RIFF', 0); h.writeUInt32LE(36 + pcm.length, 4); h.write('WAVEfmt ', 8); h.writeUInt32LE(16, 16)
  h.writeUInt16LE(1, 20); h.writeUInt16LE(1, 22); h.writeUInt32LE(16000, 24); h.writeUInt32LE(32000, 28); h.writeUInt16LE(2, 32); h.writeUInt16LE(16, 34)
  h.write('data', 36); h.writeUInt32LE(pcm.length, 40)
  return Buffer.concat([h, pcm])
}

/** Returns the transcript, '' when no speech was heard, or null when the service failed. Retries once on a rate limit. */
export async function transcribe(pcm) {
  if (!LLM.base || !LLM.key) return null
  for (let attempt = 0; attempt < 2; attempt++) {
    try {
      const r = await fetch(`${LLM.base.replace(/\/$/, '')}/chat/completions`, {
        method: 'POST', headers: { 'content-type': 'application/json', authorization: `Bearer ${LLM.key}` },
        body: JSON.stringify({ model: STT_MODEL, max_tokens: 200, temperature: 0, chat_template_kwargs: { enable_thinking: false },
          messages: [{ role: 'user', content: [
            { type: 'text', text: 'Transcribe this audio exactly. Output only the transcript, nothing else. If there is no speech, output NO_SPEECH.' },
            { type: 'input_audio', input_audio: { data: wavFromPcm(pcm).toString('base64'), format: 'wav' } }] }] }),
      })
      if (r.status === 429 && attempt === 0) { await new Promise(res => setTimeout(res, 3000)); continue }
      if (!r.ok) { console.error('stt http', r.status); return null }
      const t = ((await r.json()).choices?.[0]?.message?.content || '').trim()
      return !t || /NO_SPEECH/.test(t) ? '' : t
    } catch (e) { console.error('stt error', e.message); return null }
  }
  return null
}
