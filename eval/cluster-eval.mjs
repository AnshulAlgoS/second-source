// Run: npm run eval   (needs an LLM key in server/.env; makes a few API calls)
// Scores the story grouping on a small hand-labelled set: pairwise precision, recall, F1.
// The 26 posts are made up and labelled by hand, including "similar but different" traps. It is a sanity check, not a benchmark.
import { readFileSync } from 'node:fs'
import '../server/env.mjs'
import { llm, LLM } from '../server/llm.mjs'
import { clusterPosts } from '../server/cluster.mjs'

if (!LLM.key) { console.log('No LLM key configured (server/.env): cannot run the eval.'); process.exit(0) }
const RUNS = Number(process.argv[2] || 3)
const posts = JSON.parse(readFileSync(new URL('./labelled.json', import.meta.url), 'utf8'))
const truth = new Set(), pairKey = (a, b) => (a < b ? `${a}-${b}` : `${b}-${a}`)
for (const a of posts) for (const b of posts) if (a.i < b.i && a.story && a.story === b.story) truth.add(pairKey(a.i, b.i))

let sum = { p: 0, r: 0, f: 0, ok: 0 }
for (let run = 1; run <= RUNS; run++) {
  const groups = await clusterPosts(posts, llm)
  if (!groups.length) { console.log(`run ${run}: model output unusable`); continue }
  const pred = new Set()
  for (const g of groups) for (const a of g.ids) for (const b of g.ids) if (a < b) pred.add(pairKey(a, b))
  const tp = [...pred].filter(k => truth.has(k)).length
  const fp = [...pred].filter(k => !truth.has(k)), fn = [...truth].filter(k => !pred.has(k))
  const p = pred.size ? tp / pred.size : 0, r = tp / truth.size, f = p + r ? (2 * p * r) / (p + r) : 0
  console.log(`run ${run}: precision ${(p * 100).toFixed(0)}%  recall ${(r * 100).toFixed(0)}%  F1 ${(f * 100).toFixed(0)}%   wrong pairs: ${fp.length}, missed pairs: ${fn.length}`)
  if (fp.length) console.log('   wrongly joined:', fp.join(', '))
  if (fn.length) console.log('   missed:', fn.join(', '))
  sum.p += p; sum.r += r; sum.f += f; sum.ok++
}
if (sum.ok) console.log(`\naverage over ${sum.ok} run(s): precision ${(100 * sum.p / sum.ok).toFixed(0)}%, recall ${(100 * sum.r / sum.ok).toFixed(0)}%, F1 ${(100 * sum.f / sum.ok).toFixed(0)}%  (true same-story pairs: ${truth.size}, model: ${LLM.model})`)
