// Plain, readable scam-wording rules. Not AI: every flag comes with the reason shown to the user.
// [pattern, reason, severe]. One severe hit is enough for SCAM RISK; weaker hits need two.
export const RISK = [
  [/seed phrase|recovery phrase|private key|secret key/i, 'asks for your seed phrase or key', true],
  [/connect (your )?wallet|verify (your )?wallet|validate (your )?wallet|sync (your )?wallet/i, 'asks for wallet access', true],
  [/\b(b[i1]nn?ance|coinbas[e3]|metamask|trust ?wallet|ledger|kraken)[-_.]?(support|airdrop|claim|verify|official|help)?\.(xyz|top|click|site|online|live|app|co|io|net|org|info)\b/i, 'lookalike exchange or wallet domain', true],
  [/airdrop|giveaway|claim (your|now|reward)|double your|guaranteed (profit|return|gain)|100x|1000x|presale|whitelist spot/i, 'giveaway / hype wording'],
  [/dm me|send (me )?\d|send .{1,30} to receive|limited time|act now|last chance|only \d+ (spots|slots) left|urgent(ly)? (migration|action)/i, 'pressure to act'],
  [/recover(y)? (your )?(lost )?funds|funds recovery|admin will (dm|message) you|support will (dm|contact) you/i, 'recovery / fake support wording'],
  [/bit\.ly|tinyurl|cutt\.ly|t\.me\/\+|\.xyz\/|\.top\//i, 'shortened / unusual link'],
]

export const riskHits = text => RISK.filter(([re]) => re.test(text))
export const riskOf = text => riskHits(text).map(([, why]) => why)
export const isSevere = text => riskHits(text).some(h => h[2])

/** Verdict for a set of messages: 'risk' | 'caution' | 'ok', plus the reasons. */
export function verdict(texts) {
  const hits = texts.flatMap(riskHits)
  const flags = [...new Set(hits.map(h => h[1]))]
  const level = hits.some(h => h[2]) || flags.length >= 2 ? 'risk' : flags.length ? 'caution' : 'ok'
  return { level, flags }
}

/** "Wave": the same kind of flagged message arriving several times. msgs: [{from?, text}]. */
export function waveInfo(msgs) {
  const bad = msgs.filter(m => riskHits(m.text).length)
  return { flagged: bad.length, senders: new Set(bad.map(m => m.from ?? '?')).size }
}
