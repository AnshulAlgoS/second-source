// One small OpenAI-compatible chat call. Returns null on any failure so callers can fall back.
import './env.mjs'

export const LLM = { base: process.env.LLM_BASE_URL, key: process.env.LLM_API_KEY, model: process.env.LLM_MODEL }

export async function llm(system, user, maxTokens = 120) {
  if (!LLM.base || !LLM.key || !LLM.model) return null
  try {
    const r = await fetch(`${LLM.base.replace(/\/$/, '')}/chat/completions`, {
      method: 'POST',
      headers: { 'content-type': 'application/json', authorization: `Bearer ${LLM.key}` },
      body: JSON.stringify({ model: LLM.model, temperature: 0.3, max_tokens: maxTokens, chat_template_kwargs: { enable_thinking: false },
        messages: [{ role: 'system', content: system }, { role: 'user', content: user }] }),
    })
    if (!r.ok) { console.error('llm http', r.status); return null }
    const j = await r.json()
    return j.choices?.[0]?.message?.content?.trim() || null
  } catch (e) { console.error('llm error', e.message); return null }
}
