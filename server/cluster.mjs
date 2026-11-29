// Groups posts about the SAME story. The LLM does the grouping; code does everything else.
const clip = (s, n) => (s.length > n ? s.slice(0, n - 1).trimEnd() + '…' : s)

export const CLUSTER_PROMPT = 'You cluster crypto-channel posts. Group posts about the SAME news event. Posts that are only similar (different amounts, wallets, tokens or events) are NOT the same story. Return ONLY JSON: {"stories":[{"ids":[0,3],"headline":"max 60 chars","why":"max 40 chars: why a trader should care"}]}. At most 6 stories, most important first. Ignore ads.'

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
