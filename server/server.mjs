// Heads Up backend: Telegram -> short digest + AI reply draft -> confirmed send.
// Zero dependencies (Node 18+). Run: node server/server.mjs
// Env: TELEGRAM_BOT_TOKEN (optional; without it the server runs in DEMO mode with sample chats)
//      ALLOWED_CHAT_IDS   (optional, comma list: only these chats are shown)
//      LLM_BASE_URL, LLM_API_KEY, LLM_MODEL (optional, any OpenAI-compatible API; without them a simple fallback is used)
import http from 'node:http'
import { readFileSync, writeFileSync } from 'node:fs'
try { // load server/.env (no dependency); real env vars win
  for (const l of readFileSync(new URL('./.env', import.meta.url), 'utf8').split('\n')) {
    const m = l.match(/^\s*([A-Z_]+)\s*=\s*(.*?)\s*$/)
    if (m && !(m[1] in process.env)) process.env[m[1]] = m[2].replace(/^["']|["']$/g, '')
  }
} catch {}

const PORT = Number(process.env.PORT || 8787)
const TOKEN = process.env.TELEGRAM_BOT_TOKEN || ''
const ALLOW = new Set((process.env.ALLOWED_CHAT_IDS || '').split(',').map(s => s.trim()).filter(Boolean))
const LLM = { base: process.env.LLM_BASE_URL, key: process.env.LLM_API_KEY, model: process.env.LLM_MODEL }
const DEMO = !TOKEN
const MAX_PER_CHAT = 12

/** chats: Map<chatId, {id, title, msgs:[{from,text,ts}], digest, draft, dirty, handled}> */
const chats = new Map()
const STATE = new URL('./state.json', import.meta.url)
try { for (const c of JSON.parse(readFileSync(STATE, 'utf8'))) chats.set(c.id, c) } catch {}
const save = () => { try { writeFileSync(STATE, JSON.stringify([...chats.values()])) } catch {} }

function addMsg(id, title, from, text) {
  if (ALLOW.size && !ALLOW.has(String(id))) return
  const c = chats.get(id) || { id, title, msgs: [], digest: '', draft: '', dirty: false, handled: false }
  c.title = title
  c.msgs.push({ from, text, ts: Date.now() })
  c.msgs = c.msgs.slice(-MAX_PER_CHAT)
  c.dirty = true
  c.handled = false
  chats.set(id, c)
  save()
}

if (DEMO) {
  const d = [
    [1, 'Work group', 'Maya', 'Can someone review the pricing page before the 3pm release?'],
    [1, 'Work group', 'Dev', 'I can do it after standup, send me the link'],
    [1, 'Work group', 'Maya', 'Link is in the doc. Mainly check the EU prices.'],
    [2, 'Mum', 'Mum', 'Are you coming for dinner on Saturday? I am making biryani.'],
    [3, 'Crypto news', 'Daily Bytes', 'TON staking APY rose to 4.1% this week; validators report record uptime.'],
    [3, 'Crypto news', 'Daily Bytes', 'Gno.land testnet 9 opens Thursday; faucet limits doubled.'],
  ]
  for (const m of d) addMsg(...m)
}

async function llm(system, user, maxTokens = 120) {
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

const llm2 = async (a, b, n) => (await llm(a, b, n)) || ''
const clip = (s, n) => (s.length > n ? s.slice(0, n - 1).trimEnd() + '…' : s)

async function refresh(c) {
  if (!c.dirty) return
  c.dirty = false
  const convo = c.msgs.map(m => `${m.from}: ${m.text}`).join('\n')
  const digest = await llm('You are a note-taker, not a participant: NEVER answer or reply to the messages. Describe them in third person in at most 20 words, naming who said it and what they ask of the reader, e.g. "Maya asks if you can review the pricing page before 3pm." Plain text, no quotes.', convo)
  const draft = await llm('Write one short, friendly reply (max 15 words) that the reader could send to this chat. Do not promise anything specific such as times, money or commitments; stay neutral (e.g. "Thanks, let me check and get back to you.") unless the chat only needs an acknowledgement. Plain text only, no quotes.', convo)
  const hits = c.msgs.flatMap(m => riskHits(m.text))
  c.flags = [...new Set(hits.map(h => h[1]))]
  c.risk = hits.some(h => h[2]) || c.flags.length >= 2 ? 'risk' : c.flags.length ? 'caution' : 'ok'
  const last = c.msgs[c.msgs.length - 1]
  const bad = [...c.msgs].reverse().find(m => riskHits(m.text).length)
  // On a flagged chat show the flagged message itself, not a summary that could blend it with real ones.
  c.digest = c.risk === 'risk' && bad ? clip(`${bad.from}: "${bad.text}"`, 110) : clip(digest || `${last.from}: ${last.text}`, 110)
  // Guard: an AI-written draft must not commit the user to anything (times, yes/no, promises).
  const NEUTRAL = 'Thanks, let me check and get back to you.'
  const commits = /\b(i will|i'll|i can|i won't|i can't|sure|yes|yeah|definitely|promise|count me in|on my way|\d{1,2}\s?(am|pm)|\$\d)/i
  c.draft = clip(draft && !commits.test(draft) ? draft : NEUTRAL, 90)
}

async function poll() {
  let offset = 0
  for (;;) {
    try {
      const r = await fetch(`https://api.telegram.org/bot${TOKEN}/getUpdates?timeout=25&offset=${offset}`)
      const j = await r.json()
      for (const u of j.result || []) {
        offset = u.update_id + 1
        const m = u.message || u.channel_post
        if (!m || !(m.text || m.caption)) continue
        const from = m.from?.first_name || m.sender_chat?.title || 'Someone'
        addMsg(m.chat.id, m.chat.title || m.chat.first_name || String(m.chat.id), from, m.text || m.caption)
      }
    } catch (e) { console.error('poll error', e.message); await new Promise(r => setTimeout(r, 3000)) }
  }
}
if (!DEMO) poll()


// ---------- Channel digest with trust signals ----------
// Reads PUBLIC channel previews (t.me/s/<name>), no login. Clusters same-news across channels,
// and flags scam-style language with plain, explainable rules (not an AI guess).
const CHANNELS = (process.env.CHANNELS || 'binance_announcements,whale_alert_io,tonblockchain').split(',').map(s => s.trim()).filter(Boolean)
const RISK = [   // [pattern, reason shown to the user, high severity (one hit is enough for SCAM RISK)]
  [/seed phrase|recovery phrase|private key|secret key/i, 'asks for your seed phrase or key', true],
  [/connect (your )?wallet|verify (your )?wallet|validate (your )?wallet|sync (your )?wallet/i, 'asks for wallet access', true],
  [/\b(b[i1]nn?ance|coinbas[e3]|metamask|trust ?wallet|ledger|kraken)[-_.]?(support|airdrop|claim|verify|official|help)?\.(xyz|top|click|site|online|live|app|co|io|net|org|info)\b/i, 'lookalike exchange or wallet domain', true],
  [/airdrop|giveaway|claim (your|now|reward)|double your|guaranteed (profit|return|gain)|100x|1000x|presale|whitelist spot/i, 'giveaway / hype wording'],
  [/dm me|send (me )?\d|send .{1,30} to receive|limited time|act now|last chance|only \d+ (spots|slots) left|urgent(ly)? (migration|action)/i, 'pressure to act'],
  [/recover(y)? (your )?(lost )?funds|funds recovery|admin will (dm|message) you|support will (dm|contact) you/i, 'recovery / fake support wording'],
  [/bit\.ly|tinyurl|cutt\.ly|t\.me\/\+|\.xyz\/|\.top\//i, 'shortened / unusual link'],
]

const decode = h => h.replace(/&#(\d+);/g, (_, n) => String.fromCodePoint(+n)).replace(/&#x([0-9a-f]+);/gi, (_, n) => String.fromCodePoint(parseInt(n, 16))).replace(/[\u{1F300}-\u{1FAFF}\u{2600}-\u{27BF}\uFE0F]/gu, ' ').replace(/<br\s*\/?>/g, ' ').replace(/<[^>]+>/g, ' ').replace(/&amp;/g, '&').replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"').replace(/&#0?39;/g, "'").replace(/\s+/g, ' ').trim()
let feed = [], feedAt = 0
async function scrape() {
  if (Date.now() - feedAt < 120000 && feed.length) return feed
  const all = []
  await Promise.all(CHANNELS.map(async ch => {
    try {
      const html = await (await fetch(`https://t.me/s/${ch}`, { headers: { 'user-agent': 'Mozilla/5.0' } })).text()
      const re = /data-post="([^"]+)"[\s\S]*?tgme_widget_message_text[^>]*>([\s\S]*?)<\/div>[\s\S]*?<time[^>]*datetime="([^"]+)"/g
      let m
      while ((m = re.exec(html))) all.push({ ch, post: m[1], text: decode(m[2]), ts: Date.parse(m[3]) })
    } catch (e) { console.error('scrape', ch, e.message) }
  }))
  const since = Date.now() - 36 * 3600e3
  feed = all.filter(x => x.ts >= since && x.text.length > 20).sort((a, b) => b.ts - a.ts).slice(0, 40)
  feed.forEach((x, i) => (x.i = i))
  feedAt = Date.now()
  return feed
}
const riskHits = t => RISK.filter(([re]) => re.test(t))
const riskOf = t => riskHits(t).map(([, why]) => why)
globalThis.__riskOf = riskOf
let digestCache = { at: 0, data: null }
async function buildStories() {
  if (digestCache.data && Date.now() - digestCache.at < 120000) return digestCache.data
  const msgs = await scrape()
  if (!msgs.length) return []
  const list = msgs.map(m => `[${m.i}] @${m.ch}: ${clip(m.text, 260)}`).join('\n')
  let groups = null
  let out = await llm2('You cluster crypto-channel posts. Group posts about the SAME news. Return ONLY JSON: {"stories":[{"ids":[0,3],"headline":"max 60 chars","why":"max 40 chars: why a trader should care"}]}. At most 6 stories, most important first. Ignore ads.', list, 1500)
  if (!out) out = await llm2('You cluster crypto-channel posts. Group posts about the SAME news. Return ONLY JSON: {"stories":[{"ids":[0,3],"headline":"max 60 chars","why":"max 60 chars"}]}. At most 6 stories.', list, 1500)
  // tolerant parse: take every complete {"ids":[..],..} object even if the reply was cut off
  groups = (out.match(/\{\s*"ids"\s*:\s*\[[^\]]*\][^{}]*\}/g) || []).map(x => { try { return JSON.parse(x) } catch { return null } }).filter(Boolean)
  if (!Array.isArray(groups) || !groups.length) console.error('digest: LLM output unusable:', out.length)
  if (!Array.isArray(groups) || !groups.length) groups = msgs.slice(0, 6).map(m => ({ ids: [m.i], headline: clip(m.text, 60), why: `@${m.ch}` }))
  const stories = groups.slice(0, 6).map(g => {
    const ms = (g.ids || []).map(i => msgs[i]).filter(Boolean).sort((a, b) => a.ts - b.ts)   // oldest first
    if (!ms.length) return null
    const chs = [...new Set(ms.map(m => m.ch))]
    const flags = [...new Set(ms.flatMap(m => riskOf(m.text)))]
    const severe = ms.some(m => riskHits(m.text).some(h => h[2]))
    const trust = severe || flags.length >= 2 ? 'risk' : flags.length === 1 ? 'caution' : chs.length >= 2 ? 'corroborated' : 'single'
    return { headline: clip(String(g.headline || ms[0].text), 64), why: clip(String(g.why || ''), 44), channels: chs, sources: ms.length, trust, flags,
             link: `https://t.me/${ms[0].post}`, ageMin: Math.round((Date.now() - ms[0].ts) / 60000),
             first: { ch: ms[0].ch, at: ms[0].ts },
             then: chs.filter(c => c !== ms[0].ch).map(c => ({ ch: c, lagMin: Math.round((ms.find(m => m.ch === c).ts - ms[0].ts) / 60000) })) }
  }).filter(Boolean)
  if (groups.length && stories.some(x => x.why && !x.why.startsWith('@'))) digestCache = { at: Date.now(), data: stories }
  return stories
}

// ---------- Voice: speech -> text -> reply written in the chat's context ----------
const STT_MODEL = process.env.STT_MODEL || 'nvidia/nemotron-3-nano-omni-30b-a3b-reasoning'
function wavFromPcm(pcm) { // PCM s16le, 16 kHz, mono
  const h = Buffer.alloc(44)
  h.write('RIFF', 0); h.writeUInt32LE(36 + pcm.length, 4); h.write('WAVEfmt ', 8); h.writeUInt32LE(16, 16)
  h.writeUInt16LE(1, 20); h.writeUInt16LE(1, 22); h.writeUInt32LE(16000, 24); h.writeUInt32LE(32000, 28); h.writeUInt16LE(2, 32); h.writeUInt16LE(16, 34)
  h.write('data', 36); h.writeUInt32LE(pcm.length, 40)
  return Buffer.concat([h, pcm])
}
async function transcribe(pcm) {
  if (!LLM.base || !LLM.key) return null
  try {
    const r = await fetch(`${LLM.base.replace(/\/$/, '')}/chat/completions`, {
      method: 'POST', headers: { 'content-type': 'application/json', authorization: `Bearer ${LLM.key}` },
      body: JSON.stringify({ model: STT_MODEL, max_tokens: 200, temperature: 0, chat_template_kwargs: { enable_thinking: false },
        messages: [{ role: 'user', content: [
          { type: 'text', text: 'Transcribe this audio exactly. Output only the transcript, nothing else. If there is no speech, output NO_SPEECH.' },
          { type: 'input_audio', input_audio: { data: wavFromPcm(pcm).toString('base64'), format: 'wav' } }] }] }),
    })
    if (!r.ok) { console.error('stt http', r.status); return null }
    const t = ((await r.json()).choices?.[0]?.message?.content || '').trim()
    return !t || /NO_SPEECH/.test(t) ? '' : t
  } catch (e) { console.error('stt error', e.message); return null }
}

const cors = { 'access-control-allow-origin': '*', 'access-control-allow-headers': 'content-type', 'access-control-allow-methods': 'GET,POST,OPTIONS' }
const send = (res, code, obj) => { res.writeHead(code, { ...cors, 'content-type': 'application/json' }); res.end(JSON.stringify(obj)) }
const body = req => new Promise(ok => { let b = ''; req.on('data', d => (b += d)); req.on('end', () => { try { ok(JSON.parse(b || '{}')) } catch { ok({}) } }) })

http.createServer(async (req, res) => {
  if (req.method === 'OPTIONS') return send(res, 204, {})
  if (req.url === '/api/inbox') {
    const open = [...chats.values()].filter(c => !c.handled)
    await Promise.all(open.map(refresh))
    return send(res, 200, { demo: DEMO, items: open.map(c => ({ id: c.id, title: c.title, count: c.msgs.length, digest: c.digest, draft: c.draft, risk: c.risk || 'ok', flags: c.flags || [] })) })
  }
  if (req.url === '/api/digest') return send(res, 200, { channels: CHANNELS, shareTo: [...chats.values()][0]?.id ?? null, shareTitle: [...chats.values()][0]?.title ?? '', stories: await buildStories() })
  if (req.url === '/api/voice' && req.method === 'POST') {
    const { id, pcm, text } = await body(req)
    const c = chats.get(id)
    let said = typeof text === 'string' ? text : null           // `text` lets the browser/simulator test without a mic
    if (said === null) {
      const buf = Buffer.from(String(pcm || ''), 'base64')
      if (buf.length < 8000) return send(res, 200, { ok: false, error: 'too short' })   // < 0.25 s
      if (buf.length > 16000 * 2 * 20) return send(res, 400, { ok: false, error: 'too long' })
      said = await transcribe(buf)
    }
    if (said === null) return send(res, 502, { ok: false, error: 'speech service unavailable' })
    if (!said) return send(res, 200, { ok: false, error: 'no speech heard' })
    const convo = c ? c.msgs.map(m => `${m.from}: ${m.text}`).join('\n') : ''
    const reply = await llm('You turn what the user said aloud into a message to send in a chat. Keep their meaning and first-person voice, fix speech glitches, max 25 words. Plain text only, no quotes. Do not add facts they did not say.', `Chat so far:\n${convo}\n\nUser said: ${said}`, 100)
    return send(res, 200, { ok: true, transcript: clip(said, 140), reply: clip(reply || said, 200) })
  }
  if (req.url === '/api/send' && req.method === 'POST') {
    const { id, text } = await body(req)
    const c = chats.get(id)
    if (!c || typeof text !== 'string' || !text.trim() || text.length > 500) return send(res, 400, { ok: false, error: 'bad request' })
    if (!DEMO) {
      const r = await fetch(`https://api.telegram.org/bot${TOKEN}/sendMessage`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ chat_id: id, text }) })
      if (!r.ok) return send(res, 502, { ok: false, error: 'telegram refused' })
    }
    c.handled = true
    save()
    return send(res, 200, { ok: true, demo: DEMO })
  }
  send(res, 404, { error: 'not found' })
}).listen(PORT, () => console.log(`Heads Up backend on :${PORT} (${DEMO ? 'DEMO mode' : 'Telegram live'}, ${LLM.key ? 'LLM on' : 'LLM off'})`))
