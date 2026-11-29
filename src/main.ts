import {
  waitForEvenAppBridge,
  TextContainerProperty,
  CreateStartUpPageContainer,
  TextContainerUpgrade,
  OsEventTypeList,
} from '@evenrealities/even_hub_sdk'
import { mountUi, setStatus, setTranscript } from './ui'

mountUi()

// Backend base URL. Must be HTTPS and whitelisted in app.json when running on real glasses.
const API = (import.meta.env.VITE_API_BASE as string) || 'http://localhost:8787'

type Chat = { kind: 'chat'; id: number; title: string; count: number; digest: string; draft: string; risk: string; flags: string[]; flagged: number; senders: number }
type Story = { kind: 'story'; statsLine: string; headline: string; why: string; channels: string[]; sources: number; first: { ch: string; at: number }; then: { ch: string; lagMin: number }[]; trust: string; flags: string[]; link: string; ageMin: number; id: number; title: string; draft: string; digest: string }
type Item = Chat | Story
let shareTitle = ''
type View = 'loading' | 'empty' | 'card' | 'confirm' | 'sent' | 'error' | 'listening' | 'thinking'

let items: Item[] = []
let idx = 0
let view: View = 'loading'
let note = ''
let heard = ''
let chunks: Uint8Array[] = []
let micTimer: number | null = null

const bridge = await waitForEvenAppBridge()

const box = new TextContainerProperty({
  xPosition: 0, yPosition: 0, width: 576, height: 288,
  borderWidth: 0, borderColor: 5, paddingLength: 4,
  containerID: 1, containerName: 'main', content: 'Second Source\nLoading…', isEventCapture: 1,
})
const created = await bridge.createStartUpPageContainer(
  new CreateStartUpPageContainer({ containerTotalNum: 1, textObject: [box] }),
)
if (created !== 0) setStatus('error', `createStartUpPageContainer failed: ${created}`)

// One thing on screen, few words (576x288 monochrome). ~34 chars per line.
function screen(): string {
  const it = items[idx]
  if (view === 'loading') return 'Second Source\n\nChecking messages…'
  if (view === 'error') return `Second Source\n\nNo connection.\n${note}\n\nTap to retry`
  if (view === 'empty') return 'Second Source\n\nAll caught up.\n\nTap to refresh'
  if (view === 'sent') return `Sent ✓\n\n${note}\n\nTap for next`
  if (view === 'listening') return 'Listening…\n\nSpeak your reply.\n\nTap when done'
  if (view === 'thinking') return 'Thinking…'
  if (view === 'confirm') return `Send to ${it.kind === 'story' ? shareTitle : it.title}?${heard ? `\nYou said: "${heard}"` : ''}\n\n"${it.draft}"\n\nTap=YES  ${it.kind === 'chat' ? 'Down=speak  ' : ''}Up=no`
  if (it.kind === 'story') {
    const badge = it.trust === 'risk' ? `!! SCAM RISK: ${it.flags[0]}` : it.trust === 'caution' ? `! CAUTION: ${it.flags[0]}`
      : it.trust === 'corroborated' ? `OK ${it.channels.length} channels agree` : '1 source only'
    const hhmm = new Date(it.first.at).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit', hour12: false })
    const lag = (m: number) => (m < 1 ? 'same time' : m < 60 ? `+${m}m` : `+${Math.round(m / 60)}h`)
    const prov = `1st @${it.first.ch} ${hhmm}` + it.then.map(t => `, @${t.ch} ${lag(t.lagMin)}`).join('')
    const wave = it.trust === 'risk' && it.sources >= 2 ? ` (x${it.sources} posts)` : ''
    return `${idx + 1}/${items.length}  ${badge}${wave}\n${it.headline}\n${it.why}\n\n${prov}\n${it.statsLine}\n${it.id ? 'Tap=share' : ''}  Scroll=next`
  }
  if (it.risk === 'risk') {
    const wave = it.flagged >= 2 ? `\nWAVE: ${it.flagged} flagged messages, ${it.senders} sender${it.senders === 1 ? '' : 's'}` : ''
    return `${idx + 1}/${items.length}  !! SCAM RISK: ${it.flags[0]}\n${it.title}\n${it.digest}${wave}\n\nDon't reply or click links.\nScroll=next`
  }
  const warn = it.risk === 'caution' ? `! CAUTION: ${it.flags[0]}\n` : ''
  return `${idx + 1}/${items.length}  ${it.title}\n${warn}${it.digest}\n\nReply: "${it.draft}"\n\nTap=send  Scroll=next`
}

let last = ''
let timer: number | null = null
function render() {
  console.log(`[view] ${view}`)   // lets scripted tests check the screen before sending input
  const text = screen()
  setTranscript(text, '')
  if (timer !== null) return
  timer = window.setTimeout(async () => {
    timer = null
    const t = screen()
    if (t === last) return
    last = t
    await bridge.textContainerUpgrade(new TextContainerUpgrade({ containerID: 1, containerName: 'main', content: t }))
  }, 120) // debounce: BLE render queue is slow
}

async function getJson(path: string, tries = 2): Promise<any> {
  for (let i = 0; i < tries; i++) {
    try { return await (await fetch(`${API}${path}`)).json() } catch (e) { if (i === tries - 1) throw e; await new Promise(r => setTimeout(r, 1500)) }
  }
}
async function load() {
  view = 'loading'; render()
  // Chats and channel digest load independently: if one is down the other still shows.
  const [c, d] = await Promise.allSettled([getJson('/api/inbox'), getJson('/api/digest')])
  if (c.status === 'rejected' && d.status === 'rejected') {
    note = String((c.reason as Error).message).slice(0, 40); view = 'error'; setStatus('error', 'Backend unreachable'); return render()
  }
  const j = c.status === 'fulfilled' ? c.value : { items: [], demo: false }
  const dj = d.status === 'fulfilled' ? d.value : { stories: [], shareTo: null, shareTitle: '' }
  shareTitle = dj.shareTitle
  const stories: Story[] = dj.stories.map((x: Omit<Story, 'kind' | 'statsLine' | 'id' | 'title' | 'draft' | 'digest'>) => ({
    ...x, kind: 'story', statsLine: dj.stats ? `Covers ${dj.stats.covered ?? '?'} of ${dj.stats.posts} posts, ${dj.stats.channels} ch` : '', id: dj.shareTo ?? 0, title: shareTitle, digest: x.headline,
    draft: `${x.headline}. ${x.trust === 'corroborated' ? `Seen in ${x.channels.length} channels.` : `Source: @${x.channels[0]}.`} ${x.link}`,
  }))
  items = [...j.items.map((x: Omit<Chat, 'kind'>) => ({ ...x, kind: 'chat' })), ...stories]
  idx = 0
  view = items.length ? 'card' : 'empty'
  setStatus('listening', j.demo ? 'Demo data' : 'Telegram live')
  render()
}

async function sendDraft() {
  const it = items[idx]
  try {
    const r = await fetch(`${API}/api/send`, {
      method: 'POST', headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ id: it.id, text: it.draft }),
    })
    if (!r.ok) throw new Error('send failed')
    note = `To ${it.title}`
    items.splice(idx, 1)
    if (idx >= items.length) idx = 0
    view = 'sent'
  } catch (e) { note = (e as Error).message; view = 'error' }
  render()
}

function toBytes(a: unknown): Uint8Array {
  if (a instanceof Uint8Array) return a
  if (Array.isArray(a)) return Uint8Array.from(a as number[])
  if (typeof a === 'string') return Uint8Array.from(atob(a), c => c.charCodeAt(0))
  return new Uint8Array()
}
function b64(parts: Uint8Array[]): string {
  const n = parts.reduce((t, p) => t + p.length, 0), all = new Uint8Array(n)
  let o = 0
  for (const p of parts) { all.set(p, o); o += p.length }
  let bin = ''
  for (let i = 0; i < all.length; i += 0x8000) bin += String.fromCharCode(...all.subarray(i, i + 0x8000))
  return btoa(bin)
}
function startListening() {
  chunks = []
  view = 'listening'; render()
  bridge.audioControl(true)
  micTimer = window.setTimeout(stopListening, 15000)   // hard stop after 15 s
}
async function stopListening() {
  if (view !== 'listening') return
  if (micTimer !== null) { clearTimeout(micTimer); micTimer = null }
  bridge.audioControl(false)
  console.log(`[audio] ${chunks.length} frames, ${chunks.reduce((t, c) => t + c.length, 0)} bytes`)
  view = 'thinking'; render()
  await composeFromVoice({ pcm: b64(chunks) })
}
async function composeFromVoice(payload: { pcm?: string; text?: string }) {
  const it = items[idx]
  try {
    const r = await fetch(`${API}/api/voice`, { method: 'POST', headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ id: it.id, ...payload }) })
    const j = await r.json()
    if (!j.ok) { note = j.error || 'voice failed'; heard = ''; view = 'confirm'; it.draft = it.draft; render(); return }
    heard = j.transcript; it.draft = j.reply; view = 'confirm'
  } catch (e) { note = (e as Error).message; view = 'error' }
  render()
}

function onClick() {
  if (view === 'listening') return void stopListening()
  if (view === 'thinking') return
  if (view === 'error' || view === 'empty') return void load()
  if (view === 'sent') { view = items.length ? 'card' : 'empty'; return render() }
  if (view === 'card') { const c = items[idx]; if ((c.kind === 'story' && !c.id) || (c.kind === 'chat' && c.risk === 'risk')) return; view = 'confirm'; return render() }
  if (view === 'confirm') return void sendDraft()
}
function onScroll(dir: 1 | -1) {
  if (view === 'listening') return
  if (view === 'confirm') { if (dir === 1 && items[idx].kind === 'chat') return startListening(); heard = ''; view = 'card'; return render() }  // down = speak, up = cancel
  if (view !== 'card' || !items.length) return
  idx = (idx + dir + items.length) % items.length
  render()
}

// CLICK_EVENT is 0 and protobuf omits zero fields, so a tap arrives with eventType undefined.
// Resolve the default INSIDE the envelope check (see the ASR template notes).
const typeOf = (e?: { eventType?: OsEventTypeList }) => (e ? e.eventType ?? OsEventTypeList.CLICK_EVENT : null)

const unsubscribe = bridge.onEvenHubEvent(event => {
  const pcm = event.audioEvent?.audioPcm
  if (pcm && view === 'listening') chunks.push(toBytes(pcm))
  const s = typeOf(event.sysEvent), t = typeOf(event.textEvent)
  if (s === OsEventTypeList.DOUBLE_CLICK_EVENT || t === OsEventTypeList.DOUBLE_CLICK_EVENT) return void bridge.shutDownPageContainer(1)
  if (s === OsEventTypeList.CLICK_EVENT || t === OsEventTypeList.CLICK_EVENT) return onClick()
  if (s === OsEventTypeList.SCROLL_BOTTOM_EVENT || t === OsEventTypeList.SCROLL_BOTTOM_EVENT) return onScroll(1)
  if (s === OsEventTypeList.SCROLL_TOP_EVENT || t === OsEventTypeList.SCROLL_TOP_EVENT) return onScroll(-1)
  if (s === OsEventTypeList.SYSTEM_EXIT_EVENT || s === OsEventTypeList.ABNORMAL_EXIT_EVENT) unsubscribe()
})

// Companion-page keyboard shortcuts so the simulator/browser can be driven without a ring.
window.addEventListener('keydown', e => {
  if (e.key === 'Enter') onClick()
  if (e.key === 'ArrowDown') onScroll(1)
  if (e.key === 'ArrowUp') onScroll(-1)
  if (e.key === 'v' && view === 'confirm' && items[idx]?.kind === 'chat') { const t = window.prompt('Simulate voice: what did you say?'); if (t) { view = 'thinking'; render(); void composeFromVoice({ text: t }) } }
})

load()
