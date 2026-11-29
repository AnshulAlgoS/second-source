// Groups posts about the SAME story. The LLM does the grouping; code does everything else.
const clip = (s, n) => (s.length > n ? s.slice(0, n - 1).trimEnd() + '…' : s)

export const CLUSTER_PROMPT = 'You cluster crypto-channel posts. Group posts about the SAME news event. Posts that are only similar (different amounts, wallets, tokens or events) are NOT the same story. Write each headline using ONLY facts stated in the posts: no opinions, no predictions, no market impact. Return ONLY JSON: {"stories":[{"ids":[0,3],"headline":"max 60 chars"}]}. At most 6 stories, most important first. Ignore ads.'

export const formatPosts = msgs => msgs.map(m => `[${m.i}] @${m.ch}: ${clip(m.text, 260)}`).join('\n')

/** Tolerant parse: keeps every complete {"ids":[..],..} object even if the reply was cut off. */
export function parseGroups(out) {
  return (String(out || '').match(/\{\s*"ids"\s*:\s*\[[^\]]*\][^{}]*\}/g) || [])
    .map(x => { try { return JSON.parse(x) } catch { return null } })
    .filter(g => g && Array.isArray(g.ids))
}

/** msgs need {i, ch, text}. llmFn(system, user, maxTokens) -> string|null. Returns [] if the model is unusable. */
export async function clusterPosts(msgs, llmFn, attempts = 3) {
  const list = formatPosts(msgs)
  for (let attempt = 0; attempt < attempts; attempt++) {
    const groups = parseGroups(await llmFn(CLUSTER_PROMPT, list, 1500))
    if (groups.length) return groups
    if (attempt < attempts - 1) await new Promise(r => setTimeout(r, 4000 * (attempt + 1)))   // back off (rate limits)
  }
  return []
}

// ---- Guard against false "N channels agree". The model groups posts; code then checks that a post really shares
// specific words (names, tickers, numbers) with the others. A post that shares fewer than 2 is dropped from the story.
const STOP = new Set(('the and for with that this from have will has was are its his her they their after over into about also just said says now new ' +
  'news markets youtube alert whale watcherguru cointelegraph breaking big more than but not out all can how why who what when').split(' '))
export const tokens = t => new Set((String(t).toLowerCase().match(/[a-z0-9$.%]{3,}/g) || []).map(w => w.replace(/[.%$]+$/, '')).filter(w => w.length >= 3 && !STOP.has(w)))
export const sharedCount = (a, b) => { const tb = tokens(b); let n = 0; for (const w of tokens(a)) if (tb.has(w)) n++; return n }

/** msgs oldest first, each {text}. Keeps the first post and every post that shares >= minShared tokens with a kept one. */
export function keepAgreeing(msgs, minShared = 2) {
  if (!msgs.length) return msgs
  const kept = [msgs[0]]
  for (const m of msgs.slice(1)) if (kept.some(k => sharedCount(k.text, m.text) >= minShared)) kept.push(m)
  return kept
}

/** The first post's own words, cleaned of channel boilerplate, for display under the headline (not an AI opinion). */
export const excerpt = (text, max = 52) => {
  const t = String(text).replace(/^\s*(just in|breaking|big|update|news)\s*[:!\-]*\s*/i, '').replace(/https?:\/\/\S+/g, '').replace(/@\w+/g, '').replace(/\s+/g, ' ').trim()
  return t.length > max ? t.slice(0, max - 1).trimEnd() + '…' : t
}
