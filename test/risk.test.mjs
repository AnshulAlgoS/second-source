// Run: npm test   (checks the plain-text scam-wording rules; no network, no keys)
import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'

// pull the RISK table out of server.mjs so the test uses the real rules
const src = readFileSync(new URL('../server/server.mjs', import.meta.url), 'utf8')
const table = src.match(/const RISK = \[([\s\S]*?)\n\]/)[1]
const RISK = eval(`[${table}]`)
const hits = t => RISK.filter(([re]) => re.test(t))
const riskOf = t => hits(t).map(([, why]) => why)
const severe = t => hits(t).some(h => h[2])

test('flags a classic giveaway scam with two reasons', () => {
  const r = riskOf('GIVEAWAY! Connect your wallet now to claim 100x airdrop, limited time')
  assert.ok(r.includes('giveaway / hype wording'))
  assert.ok(r.includes('asks for wallet access'))
  assert.ok(r.includes('pressure to act'))
})
test('flags shortened links', () => assert.deepEqual(riskOf('Free tokens: bit.ly/abc123'), ['shortened / unusual link']))
test('does not flag a normal exchange announcement', () => {
  assert.deepEqual(riskOf('Binance will list a new token pair on 2026-12-01 at 10:00 UTC'), [])
})
test('does not flag a whale alert', () => {
  assert.deepEqual(riskOf('7,500 BTC (447,135,030 USD) transferred from unknown wallet to Binance'), [])
})

test('seed phrase request alone is severe', () => assert.ok(severe('Admin here: please send your seed phrase to restore access')))
test('lookalike exchange domain is severe', () => assert.ok(severe('Verify your account at binance-support.xyz today')))
test('real exchange domain is not flagged', () => assert.deepEqual(riskOf('Details on https://www.binance.com/en/support/announcement'), []))
test('a normal price headline is not severe', () => assert.equal(severe('ETF outflows hit $5.39B in November, Bitcoin slips 3%'), false))
test('fake recovery support is flagged', () => assert.ok(riskOf('We can help with funds recovery, admin will DM you').includes('recovery / fake support wording')))
