// Run: npm test   (no network, no keys). Tests the real modules the server uses.
import test from 'node:test'
import assert from 'node:assert/strict'
import { riskOf, isSevere, verdict, waveInfo } from '../server/rules.mjs'
import { parseGroups, keepAgreeing, sharedCount, excerpt } from '../server/cluster.mjs'

test('flags a classic giveaway scam with several reasons', () => {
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
test('seed phrase request alone is severe', () => assert.ok(isSevere('Admin here: please send your seed phrase to restore access')))
test('lookalike exchange domain is severe', () => assert.ok(isSevere('Verify your account at binance-support.xyz today')))
test('real exchange domain is not flagged', () => assert.deepEqual(riskOf('Details on https://www.binance.com/en/support/announcement'), []))
test('a normal price headline is not severe', () => assert.equal(isSevere('ETF outflows hit $5.39B in November, Bitcoin slips 3%'), false))
test('fake recovery support is flagged', () => assert.ok(riskOf('We can help with funds recovery, admin will DM you').includes('recovery / fake support wording')))

test('verdict: one weak sign is caution, two weak signs are risk, severe alone is risk', () => {
  assert.equal(verdict(['Join the airdrop channel']).level, 'caution')
  assert.equal(verdict(['Big airdrop, act now']).level, 'risk')
  assert.equal(verdict(['Share your seed phrase']).level, 'risk')
  assert.equal(verdict(['Lunch at 1?']).level, 'ok')
})
test('verdict combines weak signs spread over different messages', () => {
  assert.equal(verdict(['Huge giveaway today', 'Hurry, last chance!']).level, 'risk')
})

test('wave: counts flagged messages and distinct senders', () => {
  const w = waveInfo([
    { from: 'A', text: 'Connect your wallet to claim airdrop' },
    { from: 'B', text: 'Connect your wallet to claim airdrop' },
    { from: 'A', text: 'Connect your wallet to claim airdrop' },
    { from: 'C', text: 'see you at 5' },
  ])
  assert.deepEqual(w, { flagged: 3, senders: 2 })
})
test('wave: clean chat has no flagged messages', () => assert.deepEqual(waveInfo([{ from: 'A', text: 'hello' }]), { flagged: 0, senders: 0 }))

test('parseGroups reads clean JSON', () => {
  const g = parseGroups('{"stories":[{"ids":[0,3],"headline":"A","why":"B"},{"ids":[1],"headline":"C","why":"D"}]}')
  assert.equal(g.length, 2); assert.deepEqual(g[0].ids, [0, 3])
})
test('parseGroups keeps complete stories when the reply was cut off', () => {
  const g = parseGroups('{"stories":[{"ids":[0,3],"headline":"A","why":"B"},{"ids":[1],"headline":"C","why":"D"},{"ids":[2],"headlin')
  assert.equal(g.length, 2)
})
test('parseGroups returns nothing for junk', () => assert.deepEqual(parseGroups('sorry I cannot'), []))

test('keepAgreeing keeps a post that shares specifics (names, numbers)', () => {
  const kept = keepAgreeing([
    { text: 'WLFI token falls 95% as Justin Sun urges delisting' },
    { text: 'Justin Sun calls for WLFI delisting after a 95% crash' },
  ])
  assert.equal(kept.length, 2)
})
test('keepAgreeing drops a post that only looks related', () => {
  const kept = keepAgreeing([
    { text: 'SAFU Update: Adjusting Fund Holdings. The Secure Asset Fund for Users is an emergency insurance fund.' },
    { text: 'Binance co-CEO says the $6.3B hack may be linked to excessive permissions during an AI rollout.' },
  ])
  assert.equal(kept.length, 1)
})
test('sharedCount ignores filler words', () => assert.equal(sharedCount('JUST IN: the news markets', 'JUST IN: the news markets'), 0))

test('excerpt strips channel boilerplate and shortens', () => {
  assert.equal(excerpt('JUST IN: Binance founder CZ explores legal action against Netflix @WatcherGuru', 200), 'Binance founder CZ explores legal action against Netflix')
  assert.ok(excerpt('x'.repeat(100), 20).length <= 20)
})
