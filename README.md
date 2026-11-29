# Second Source

**Crypto news on your glasses, with a second opinion.**

Built for the Heads Up hackathon (Even G2). Track 01, Messaging & News, plus Best Telegram integration.

---

## The problem I kept running into

Crypto Telegram is loud. The same story shows up in five channels, one of them is hyping it, and another is a stranger telling you to "connect your wallet to claim." Most tools on a pair of glasses would just *summarise* that noise and hand it to you in one tidy line, which makes it look more trustworthy than it is.

So Second Source does one thing differently. Before it tells you what happened, it tells you **how much to believe it**.

## What it looks like

This is a real screenshot-sized card from the Even Hub simulator (576x288):

```
2/7  OK 4 channels agree
World Liberty Financial WLFI token crashes and sells ETH
"Trump family's World Liberty Financial $WLFI crypto…"

1st @WatcherGuru 10:57, @cointelegraph +7m,
@wublockchainenglish +48m, @whale_alert_io +3h
Covers 17 of 40 posts, 5 ch
Tap=share  Scroll=next
```

The top line is the point:

| You see | It means |
|---|---|
| `OK 2 channels agree` | Two or more channels you follow posted the same story |
| `1 source only` | One channel posted it. Not wrong, just not confirmed yet |
| `! CAUTION` / `!! SCAM RISK` | The wording looks like a scam (giveaway or hype wording, asks for wallet access, pressure to act, odd links). It tells you which |

The quoted line is the first post's own words (not an AI opinion). Under it, **who posted first and how long the others took**, and the last line says how much was read vs shown (`Covers 17 of 21 posts`). Only the 6 top stories fit, so the rest is not shown: the app says so instead of implying it showed everything. It's a quick way to see where a story started and whether everyone is just repeating one post.

## Try the flow

1. Open the glasses app. Cards from your channels and your Telegram group chats appear.
2. **Scroll** to move, **tap** to act, **double-tap** to leave.
3. On a chat card, tap to review the drafted reply. Tap again to send, or **scroll down to say your own reply**. The app turns your speech into a short message in your voice, and shows it to you first.
4. On a story card, tap to share a one-line summary with its source link.

Nothing is ever sent without that last confirm tap.

## What's honest about it

I'd rather you hear the limits from me than find them in the demo.

- **The scam flag is a small set of readable rules, not AI.** One severe sign (asking for a seed phrase, wallet access, or a lookalike exchange domain) is enough for `SCAM RISK`; weaker signs (giveaway wording, pressure, odd links) need two. It can miss scams and it can flag innocent posts. Treat it as "take a second look", never as proof either way.
- **"These posts are the same story" is done by an LLM, then checked by code.** The model groups posts; code drops any post that shares fewer than 2 specific words (names, tickers, numbers) with the others, so a loosely related post cannot add a false "channel agrees". I added that after a real case: a generic Binance SAFU notice was grouped with a separate $6.3B-hack post and showed "2 channels agree". It can still group wrongly. On live data it sometimes folds several similar whale transfers into one vague story ("Large BTC transfers between exchanges"). `npm run eval` checks the grouping on 26 made-up, hand-labelled posts, including traps (a mint vs a burn of the same amount, a listing vs a delisting on the same exchange). It scored 100% precision and recall on 5 runs, but the set is small and I wrote it, so it is a sanity check and not a benchmark.
- **Speech accuracy, measured on synthesised speech only.** `npm run eval:voice` (macOS) speaks 10 reply sentences with 5 system voices, one fast run and two noisy runs, and scores the transcripts. Overall word error rate was 2.2% over 736 words (1.1% to 5.4% depending on the voice). Real mistakes it made: a name (`Maya` heard as `Meyer`), a brand (`Binance` heard as `Binnance` and `bill and's`), a verb that changes meaning (`I can join` heard as `I could join`), and a number written as `$45` where I said "forty five dollars". Computer voices are cleaner than people and white noise is easier than a real street, so **real-world accuracy will be worse**. I also spoke four free-form sentences through the simulator's real microphone and I judged all four transcripts correct, but that is informal and tiny, not a measurement. I have not measured the glasses' own microphone. This is why every spoken reply is shown back to you and needs a tap before it is sent.
- **Not tested on real G2 glasses.** I tested in the Even Hub simulator and in a browser. Voice was tested end to end in the simulator, which captures the Mac's real microphone and sends the same `audioPcm` events the glasses do. That run used synthesised speech played into the mic, so treat live-voice accuracy and the glasses' own microphone as untested.
- **It follows the public channels you list.** It can't read your private subscriptions. With one channel you'll only ever see `1 source only`.
- **Drafts can still be a bit forward.** A guard replaces any AI draft that makes a commitment (a time, yes/no, a promise) with a neutral line, but that's also rule-based. That's why every send needs your tap.
- The rules are small and English only. The default channels don't post scams, so seeing a `SCAM RISK` card needs a test post: I used a fake giveaway in my own test group, or you can post one in your own public test channel (see below).

## How it works

```
Even G2 app (TypeScript, WebView)  <->  small Node backend  <->  Telegram, public channel pages, an LLM
```

- `src/main.ts`: the glasses screens and gestures (tap, scroll, double-tap, microphone).
- `server/server.mjs`: a zero-dependency backend. It reads **public** channel previews (`t.me/s/<channel>`), reads messages sent to *your own* bot, asks an OpenAI-compatible LLM to cluster stories and draft replies, and sends replies through your bot after you confirm. Keys live only here, never in the app.
- `server/rules.mjs`: the scam-wording rules, the verdict logic and the "wave" counter. `server/cluster.mjs`: the story-grouping prompt and parser. Both are what the server runs and what the tests check.
- `test/risk.test.mjs` (`npm test`, 20 tests, no network): rules, verdict, wave counting and the tolerant parser.
- `eval/` (`npm run eval`, `npm run eval:voice`, need an LLM key): the hand-labelled grouping check and the speech accuracy check described here. `server/stt.mjs` is the speech-to-text call.

## Run it

Node 18+.

```bash
npm install
cp server/.env.example server/.env    # optional: with no keys it runs in demo mode
npm run server                         # backend on :8787
npm run dev                            # app on :5173 (second terminal)
npx evenhub-simulator http://localhost:5173   # third terminal
npm test                               # 20 offline tests
npm run eval                           # story-grouping check (needs LLM key)
```

- No Telegram token means demo chats. No LLM key means a plain fallback digest and a neutral draft.
- In a browser at `http://localhost:5173`: Enter = tap, arrow keys = scroll, `v` on a chat confirm screen simulates a spoken reply by typing it.
- Telegram: create a bot with @BotFather, turn privacy mode off (`/setprivacy`), add it to your group. Put the public channels you want in `CHANNELS`.
- To see a `SCAM RISK` card: make your own public test channel, post an obviously fake giveaway, and add the channel to `CHANNELS`.

## Safety and privacy

- It never moves money, signs anything or touches a wallet.
- The bot only sees chats it's added to. Channel reading uses public pages.
- Voice goes to the LLM provider you configure for transcription. The backend doesn't store audio. Recent chat messages are kept in a local, git-ignored `server/state.json`.
- Keys are in git-ignored `.env` files. None are in this repo.

## What existed before 23 Nov 2026

The Even Hub SDK, CLI and simulator, the `asr` starter from `evenhub-templates` (I reused its event-handling pattern and companion-page styles, and removed its speech stub), Vite, TypeScript, the Telegram Bot API and public channel pages. The backend, the trust and "first seen" logic, story clustering, the voice reply flow and the glasses screens were written during the hackathon.

## Requests for the platforms

- Even Hub: a documented audio sample format per host (the SDK gives `audioPcm` as bytes or an encoded string depending on the host), and a way to feed a test audio file into the simulator.
- Telegram: a read-only token limited to chosen channels, so wearable apps don't need a full account login.
