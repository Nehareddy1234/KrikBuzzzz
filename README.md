# Krikbuzz Live

Real-time cricket match centre: sequenced ball feed, WebSocket fan-out, predictions, chat and AI.

**Live:** https://krikbuzz-sfg7.onrender.com

## Status
- [x] Day 1: API skeleton, Postgres schema, auth (JWT, bcrypt), roles `fan` / `admin`
- [x] Day 2: cricket engine, ball simulator (`demo` match, loops forever), balls/scoreboard API
- [x] Day 3: WebSocket hub with gap-free `since` replay, heartbeat, 50-client load test
- [x] Day 4: predictions (server-side locking, one per fan per over), over scoring, live leaderboard
- [x] Day 5: fan chat with live broadcast, 5-per-10s sliding-window rate limit, two-layer AI moderation (422)
- [x] Day 6: AI commentary per ball (non-blocking), grounded "Ask the match", innings summaries with 3 highlights (G2)
- [x] Day 7: mobile-first React frontend (live scoreboard, feed, scorecard, predict, leaderboard, chat, Ask with voice)
- [x] Deploy config (Render blueprint), Redis scale-out across instances (G1), offline-scorecard PWA (bonus)
- [x] Voice "Ask the match" (bonus) and spoken ball-by-ball commentary
- [ ] Wicket push notifications (bonus)

## Run
```bash
cd server
cp .env.example .env
npm install
npm run build:web  # builds web/ into web/dist, which the API serves at /
npm run dev        # http://localhost:4000 (API + UI + WebSocket)
npm test
```
For frontend development with hot reload, run `cd web && npm install && npm run dev` (http://localhost:5173). It proxies `/api` and `/ws` to :4000.
No database setup is needed: with `DATABASE_URL` empty, the server uses embedded **PGlite** (real Postgres in WASM, data in `server/.pgdata`).
For real Postgres, run `docker compose up -d` and set `DATABASE_URL=postgres://krikbuzz:krikbuzz@localhost:5432/krikbuzz`.

Settings are listed in [server/.env.example](server/.env.example). Everything works without AI keys; the app then uses rules and templates.

## Test logins
These accounts exist on the live site and on any local server.

| Role | Email | Password |
|---|---|---|
| Fan | `fan1@krikbuzz.dev` | `krikbuzz-demo` |
| Fan | `fan2@krikbuzz.dev` | `krikbuzz-demo` |
| Fan | `fan3@krikbuzz.dev` | `krikbuzz-demo` |
| Admin, local only | `admin@krikbuzz.dev` | `admin12345` |

The live admin password is different and isn't published, because an admin can stop the match for everyone. It comes from `ADMIN_PASSWORD` in the Render dashboard. Signup always creates a `fan`, whatever the body says.

You can try predicting without an account, but those points are practice only. You can only predict each over once per account, so use a second login to compare predictions.

## Architecture
The full design, with data model, message flow and trade-offs, is in [ARCHITECTURE.md](ARCHITECTURE.md).

```mermaid
flowchart LR
  subgraph Clients
    F1[Fan phone<br/>React PWA]
    F2[Fan phone]
  end
  subgraph Instance A
    HA[WebSocket hub]
    APIA[REST API]
    SIM[Ball simulator<br/>leader only]
    W[Commentary / scoring /<br/>summary workers]
  end
  subgraph Instance B
    HB[WebSocket hub]
    APIB[REST API]
  end
  F1 -- "/ws?since=seq" --> HA
  F2 -- "/ws?since=seq" --> HB
  F1 & F2 -- "/api/*" --> APIA & APIB
  SIM -- "1. INSERT ball (seq under row lock)" --> PG[(Postgres<br/>users, balls,<br/>predictions, chat)]
  SIM -- "2. publish after commit" --> R[(Redis<br/>pub/sub, rate limits,<br/>leader lock)]
  W --> PG
  W -- publish --> R
  APIA & APIB --> PG
  APIA & APIB -- chat publish / rate limit --> R
  R -- "kb:match:*" --> HA & HB
  HA & HB -- "replay: seq > since" --> PG
  W -- "one ball's JSON / facts sheet" --> LLM[[LLM<br/>OpenAI-compatible]]
```
Without `REDIS_URL`, the same code runs as one process with an in-memory bus and limiter.

## Deploy (Render)
[render.yaml](render.yaml) is a Blueprint for one web service (API + WebSocket + simulator + built UI) plus Postgres.
1. Render dashboard → **New → Blueprint** → connect GitHub and pick this repo → **Apply**.
2. When asked, paste `LLM_API_KEY` (a free Groq key), or leave it empty for rules/templates only.
3. The admin password is generated. Find it under the service → **Environment** → `ADMIN_PASSWORD`.
4. Check it: `curl https://<app>.onrender.com/api/health`, then `cd server && npm run loadtest -- https://<app>.onrender.com 50 30`.

The free plan sleeps after 15 minutes idle, and a cold start takes about 30 s, so switch to **Starter** while it's being graded. Free Postgres expires after 30 days; the client detects a reset database and starts fresh.

### G1: two instances
Add a Redis (Render Key Value) and set `REDIS_URL` on the service. Then raise **Instances** to 2 (paid plans). Locally:
```bash
docker compose up -d   # postgres + redis
export DATABASE_URL=postgres://krikbuzz:krikbuzz@localhost:5432/krikbuzz REDIS_URL=redis://localhost:6379
PORT=4000 INSTANCE_ID=A npm start &   # one of the two wins the simulator lock
PORT=4001 INSTANCE_ID=B npm start &
curl localhost:4000/api/stats; curl localhost:4001/api/stats   # instance.simulatorLeader: true on exactly one
```
- **Fan-out:** every instance publishes events to `kb:match:<id>` and subscribes to `kb:match:*`, so a fan on B gets balls bowled on A.
- **Services run once:** scoring, commentary and summaries run on the instance that produced the event, never once per instance.
- **One simulator:** `SET kb:leader:demo <id> NX PX 9000`, renewed every 3 s. If the leader dies, another instance takes over within about 9 s after rebuilding state from Postgres. Seq stays gap-free because it is assigned under a DB row lock.
- **Shared rate limits:** chat and Ask use an atomic Lua sliding window in a sorted set, so a fan can't double their allowance by hitting both instances.
- **Tested:** [scale.test.ts](server/tests/scale.test.ts) runs two full instances against one DB and Redis. It covers leader election, cross-instance fan-out with no gaps, failover with one continuous seq, and the shared rate limit.

## What breaks first at 100,000 fans
Ranked by what would fail first, with the fix for each.
1. **Sockets per process and fan-out CPU.** One Node process can hold roughly 10k–30k idle sockets. The cost is the send loop: each ball is one `JSON.stringify` and then N `send`s, every 2.8 s, plus commentary and chat messages.
   - **Fix:** about 5–10 hub instances behind a load balancer (already supported through Redis). Then move hubs to uWebSockets.js, or batch per tick.
   - Chat dominates traffic at scale, so sample or shard chat rooms (for example, show a random 1-in-N of messages) once a room passes about 5k fans.
2. **Reconnect storms.** A network blip or a deploy makes 100k clients reconnect together.
   - Each reconnect is a Postgres range read (`seq > since`). The client already jitters its backoff and keeps saved state, so the gap is usually a few balls.
   - **Fix:** keep the last about 500 balls per match in a Redis list or in memory and serve replays from there, touching Postgres only for long gaps. Hubs also need a cap on concurrent replays.
3. **End-of-over scoring and the leaderboard.** 100k predictions are scored in one `UPDATE`, which is fine. The leaderboard `GROUP BY` every over is not.
   - **Fix:** keep a Redis `ZINCRBY` sorted set per match and broadcast only the top 10. Each fan gets their own rank on request.
4. **Prediction writes in the last seconds before an over.** That is a burst of inserts against one hot match row lock (`FOR UPDATE`).
   - **Fix:** check the lock against an in-memory "current over" published by the leader, and use the DB unique constraint as the only write-time guard. Alternatively, queue the inserts.
5. **LLM limits.** Commentary is a few batched calls a minute however many fans there are. Moderation and Ask scale with fans.
   - **Fix:** the blocklist already runs first, and Ask's rule answers need no LLM. Add a cache keyed by `(question, lastSeq)`, per-user quotas (already present), and a moderation queue that drops to blocklist-only under load. All of these fail open or refuse instead of blocking the feed.
6. **Postgres connections.** Each instance has a pool of 10. At 10 instances, put PgBouncer in front.

## API
| Method | Path | Auth | Notes |
|---|---|---|---|
| GET | `/api/health` | – | `{ "status": "ok" }` |
| POST | `/api/auth/signup` | – | `{email,password,name}` → `{token,user}` (201) |
| POST | `/api/auth/login` | – | `{email,password}` → `{token,user}` |
| GET | `/api/auth/me` | Bearer | your own details, `{user}` |
| PATCH | `/api/auth/me` | Bearer | `{name?, city?, favouriteTeam?, about?}` → `{token,user}`. Email and role can't be changed |
| GET | `/api/matches` | – | list matches |
| GET | `/api/matches/:id` | – | one match |
| GET | `/api/matches/:id/balls?since=<seq>` | – | `{ balls }` with `seq > since`, ascending. `since=0` (or none) starts at the current loop's first ball |
| GET | `/api/matches/:id/scoreboard` | – | derived scorecard for the current loop |
| POST | `/api/matches/:id/predictions` | Bearer | `{innings, over, bucket: "0-5"\|"6-10"\|"11+"}` → 201; 409 `ALREADY_PREDICTED` / `PREDICTION_LOCKED` |
| GET | `/api/matches/:id/predictions/open` | optional | next over to predict + your prediction for it |
| GET | `/api/matches/:id/predictions/me` | Bearer | your predictions with points |
| GET | `/api/matches/:id/leaderboard` | optional | `{leaderboard: [{rank,userId,name,points,scored,exact,pending}], me}`; `?cycle=n` for one loop. `me` is your own row, even outside the top 50 |
| POST | `/api/matches/:id/chat` | Bearer | `{text}` (1–280 chars) → 201 `{message}`; 429 `RATE_LIMITED` + `Retry-After`; 422 `MODERATION_BLOCKED` |
| GET | `/api/matches/:id/chat?before=<id>&limit=50` | – | history, oldest first |
| POST | `/api/matches/:id/ask` | optional | `{question}` → `{answer, source: "rules"\|"llm"\|"refusal"}`; 10/min per user or IP |
| GET | `/api/matches/:id/summaries` | – | innings summaries `{summary, highlights[3]}` |
| GET | `/api/stats` | – | connected WebSocket clients per match, and how many commentary lines came from the AI (with the last failure's reason) |
| POST | `/api/matches/:id/simulate` | admin | `{action: start\|stop\|step\|new_cycle, intervalMs?, count?}` |

## WebSocket: `/ws?matchId=<id>&since=<seq>`
Messages are JSON with a `type` field:
- `hello` `{matchId, since}`, sent first.
- `ball`: one delivery, with a strictly increasing integer `seq` (same shape as the REST balls).
- `replay_done` `{lastSeq}`: every missed ball has been sent; from here on, everything is live.
- `over_end`, `innings_end`, `match_end`, `match_start`: match events.
- `prediction_open` `{open: {cycle, innings, over} | null}`: the over fans should predict next.
- `chat` `{message: {id, userId, name, text, createdAt}}`: a new chat message (after moderation).
- `commentary` `{seq, text, source}`: the AI line for a ball, sent after the ball itself. Replays carry it in `ball.commentary`.
- `innings_summary` `{cycle, innings, summary, highlights}`: when an innings ends.
- `over_scored` `{innings, over, runs, bucket, scored}` and `leaderboard` `{leaderboard}` (top 10) after each over.
- Send `{"type":"ping"}` to get `{"type":"pong"}`. The server also pings every 30 s and drops dead sockets.

If `since` is omitted or 0, the client gets the current loop of the match. A `since` ahead of the server is clamped.

### How a reconnecting fan gets missed balls ([hub.ts](server/src/hub.ts))
1. The socket **joins the match room first**, in replay mode: live balls published from now on are buffered, not sent.
2. The server reads `seq > since` from the DB in pages and sends the balls in order.
3. It flushes the buffer, skipping any ball with `seq <=` the last one sent (already covered by the replay).
4. It flips to live. Node is single-threaded, so nothing can slip in between the flush and the flip.

Joining before the DB read closes the gap where a ball commits after the read but before the subscribe. The dedupe-by-seq in step 3 removes the overlap. Each message is serialized once per broadcast, and a socket whose send buffer exceeds 1 MB is dropped, so one slow phone can't stall the room.

### Load test
```bash
cd server
npm run loadtest -- http://localhost:4000 50 30   # or your deployed URL
```
This opens 50 clients, drops a quarter of them halfway, reconnects them with their last seq, then checks every client got every ball exactly once, in order. Local result: 50/50 OK, fan-out spread p95 8 ms, publish-to-receipt p95 13 ms.

## Predictions ([predictions.ts](server/src/predictions.ts))
- **Open:** any over of the current loop that has had no delivery yet. Overs are 1-based, and a wide counts as the over starting. Once innings 1 ends, its remaining overs close.
- **Locked on the server:** the check runs in a transaction that takes the match row lock (`SELECT ... FOR UPDATE`). The simulator takes the same lock to insert a ball, so a prediction can't sneak in after the over's first ball.
- **No double predictions:** a `UNIQUE (user_id, match_id, cycle, innings, over)` constraint backs this, so it holds under concurrent requests (tested with 10 parallel submits).
- **Scoring:** on `over_end`, runs (bat + extras) are bucketed. The right bucket gets 10 points and the adjacent bucket gets 3 ("6-10" is adjacent to both others). The update only touches `points IS NULL`, so re-scoring is a no-op. Overs that finished while the server was down are scored at boot (`scorePending`). An over that is never bowled (a chase that ends early) leaves its predictions void.
- **Leaderboard:** covers all loops of the match by default. Ties share a rank, broken in order by exact hits.

## Fan chat ([chat.ts](server/src/chat.ts))
Each message goes through these checks, cheapest first: **auth → validate → rate limit (429) → moderation (422) → store → broadcast**.
- **Rate limit:** a sliding-window log, at most 5 per fan per match in *any* 10 s span, so bursting across a fixed-window edge doesn't work. Blocked attempts count too, and the limit runs before moderation, so spam can't burn LLM calls. The limiter is in memory behind a `RateLimiter` interface; a Redis version drops in for multi-instance.
- **Moderation** ([moderation.ts](server/src/moderation.ts)) has two layers:
  1. **Local blocklist:** instant, and works with no LLM. It covers English and Hindi/Hinglish abuse and threats, and normalizes leetspeak (`b1tch`), stretched letters (`fuuuck`), spaced letters (`f u c k`) and masks (`m0therf*cker`). Ambiguous terms match whole words only, so `brandish` and `Scunthorpe` pass.
  2. **LLM classifier** for subtler abuse (hate, insults, threats). The message is wrapped in `<message>` tags and treated as untrusted data, and the model must reply with JSON `{allowed, reason}`, with a 2.5 s timeout.
- **If the LLM fails** (error, timeout or bad JSON), moderation **fails open** after the blocklist has passed the message, so an AI outage can't take chat down.
- **LLM provider:** any OpenAI-compatible API (Groq by default; Gemini, OpenRouter, Ollama). Set `LLM_BASE_URL`, `LLM_API_KEY` and `LLM_MODEL`. With no key, only the blocklist runs.

## AI: how it is kept grounded
**Guardrail** ([grounding.ts](server/src/grounding.ts)): every number in AI output must appear in the data the model was given. Otherwise the output is thrown away.

**Commentary** ([commentary.ts](server/src/commentary.ts)):
- The ball is published first, with `commentary: null`. A worker then asks the LLM for one line per ball. Each line is checked against its own ball (≤180 chars, no outside numbers, no boundary, wicket or player from another ball), saved, and sent as `{type:"commentary"}`.
- Balls are batched to fit the provider's request limit: at most `LLM_COMMENTARY_RPM` (default 2) calls a minute, up to 15 balls each. AI lines therefore arrive up to about 30 s after the ball. The rest of the limit is left for Ask and moderation.
- Commentary has its own quota: a second provider if `LLM2_API_KEY` is set (Gemini by default), with `LLM_MODEL` as its backup. Innings summaries share it, and also use the template when nobody is connected. Ask and moderation try `LLM_ASK_MODEL`, then `LLM_MODEL`, then the second provider.
- After a 429 the worker waits as long as the provider asks. While waiting, or when nobody is connected, balls get the template and use no quota.
- On an LLM error, timeout (8 s) or ungrounded line, a template line built from the ball's fields is used instead. Every ball gets exactly one line.
- The queue is bounded: if the LLM falls behind, stale balls get the template, so commentary never lags the feed.

**Ask the match** ([ask.ts](server/src/ask.ts), [stats.ts](server/src/stats.ts)):
1. **Facts sheet:** computed from stored balls. Scores, batters (runs, balls, 4s, 6s, strike rate, how out), bowlers (overs, runs, wickets, economy), extras, biggest over, fall of wickets, partnership, target and required rate.
2. **Refusals first:** questions about the future ("who will win") or about things the data can't know (careers, records, averages, other matches) are refused before anything else runs.
3. **Rules:** common questions (top scorer, score, best bowler, a player's figures, run rate, target, sixes, extras, partnership, last wicket) are answered by templates filled from the facts, so they can't invent anything.
4. **LLM for the rest:** it gets only the facts JSON and the question, wrapped as untrusted text, and must return `{answerable, answer}`.
5. **Check:** the answer is **rejected** if it has a number or a player-style name ("X. Name") not in the facts. The fan gets a refusal instead.
6. **No key:** with no LLM configured, Ask still answers everything the rules cover.

**Innings summaries (G2)** ([summary.ts](server/src/summary.ts)): on `innings_end` / `match_end`, 3 highlights are built from the facts (top scorer, best bowler, biggest over or boundaries). The LLM writes a 2-sentence summary under the same number check, with a template as fallback. The result is stored once per innings and broadcast.

## Frontend ([web/](web/src))
React 19 + Vite + Tailwind, mobile-first. It's a single page with hash routes: `#/match/demo/{live,card,predict,board,chat,ask}`.
- **Live state** ([useMatch.ts](web/src/lib/useMatch.ts)): one WebSocket per match.
  - The first connect has no `since`; each reconnect sends the last seq seen. The reducer drops any ball with `seq <=` that, so replay overlaps are harmless.
  - Reconnects use exponential backoff with jitter. A watchdog drops the socket after 20 s of silence, and the client reconnects at once when the browser comes back online.
  - After a replay, it re-fetches chat and leaderboard so it catches up on those too.
- **Same scoreboard code as the server:** the client imports `server/src/cricket/scoreboard.ts` and derives the card from the balls it holds. No request per ball, and the UI can't disagree with the server.
- **States:** skeletons while loading, an empty state on every tab, error boxes with retry, a connection pill (Connecting / Catching up / Live / Reconnecting / Offline), 422/429 messages in chat with a countdown, and a locked state in Predict.
- **Moments** ([Moment.tsx](web/src/components/Moment.tsx)): a banner for a four, a cannon shot for a six and a sad face for a wicket. Live balls only (never during replay), hidden from screen readers (which get the score announcement), and still when reduced motion is on.
- **Result, points and run chart:** a result screen that stays up for 15 s while the next match starts (the feed never pauses), a banner with your points when an over you predicted ends, and a runs-by-over line chart (keyboard and table versions included).
- **Predict before signing up** ([guestPicks.ts](web/src/lib/guestPicks.ts)): visitors' picks stay in their browser and are scored with the server's rule, but never reach the leaderboard. Signing in before the over starts submits the waiting pick to the server, which applies its normal lock.
- **Updates:** the page is always re-checked and only hashed build files are cached for good, so a deploy can't leave a stale page asking for deleted files. If one still does, it reloads itself once.
- **Accessibility:**
  - Skip link, visible focus rings, labelled inputs, and WAI-ARIA tabs (arrow keys, Home, End).
  - Score changes are announced through an `aria-live` region, and chat is a `role="log"`.
  - Tables have captions and `scope` headers.
  - `prefers-reduced-motion` turns animations off.
- **Bonus:** voice "Ask the match" through the Web Speech API (the mic shows only where the browser supports it).
- **Voice commentary:** a button on the score card calls each live ball over a crowd ([useVoice.ts](web/src/lib/useVoice.ts)). The lines ([voiceLines.ts](web/src/lib/voiceLines.ts)) were recorded once with Kokoro, an open text-to-speech model ([record.mjs](web/scripts/voice/record.mjs)), so they sound the same on every device and use no AI quota. Clips are chosen from the ball data, not the AI line, which can arrive up to 30 s later. It never falls behind: at most one line waits, and wickets and boundaries go first.
- **Bonus, PWA:** the app is installable ([manifest](web/public/manifest.webmanifest)). A [service worker](web/public/sw.js) caches the app shell, and match state is saved after every ball, so the scorecard opens offline. A reload reconnects with the saved `since`, so only the missed balls are replayed. If the server was reset (its clamped `since` in `hello` is below ours), the client drops its saved state.

## AI usage log
**Tool:** this project was built with Claude Code (Anthropic). Claude wrote most of the code, tests and docs. Commits it worked on carry a `Co-Authored-By: Claude` line.

**What I did:** set the scope and order of work, chose features and design changes, created and configured the hosting, database and AI provider accounts, tested the live site, reported problems from the live logs, and approved each release.

**Where the AI got it wrong, and the fix**

| Problem | How it showed up | Fix |
|---|---|---|
| Chose a model that Groq had shut down | AI calls failed | Supported model, `9241bd1` |
| One AI request per ball | Rate limit errors in the live logs | Batched requests, `6ed5d0e` |
| Commentary swapped batter and bowler | Reading live lines | Role check, `b0fc7f5` |
| Commentary invented a wicket on a dot ball | Reading live lines. The number check couldn't catch it | Each line must match its own ball, `7ed0b99` |
| Ask gave the team score for "How many runs did Virat Kohli score?" | Trick questions | Rules answer only when every word is understood, `0eb380d` |
| A server error signed fans out | Reviewing the sign-in flow | Only a rejected token signs out, `4bde80d` |
| The feed paused 12 s between matches | Checking against the brief | Next match starts on the next ball, `1c12d4f` |
| Summaries used the AI quota all day with nobody watching | Rate limit errors on the live site | No AI without viewers, `d59297a` |

**AI inside the product:** Groq (`gpt-oss-120b`, `gpt-oss-20b`) and Gemini (`gemini-3.1-flash-lite`) for Ask, moderation, commentary and summaries. The commentary voice was recorded with Kokoro-82M, an open text-to-speech model.

## Design notes
- **Sequencing.** Each delivery gets `seq` from `UPDATE matches SET last_seq = last_seq + 1 ... RETURNING`, in the same transaction as the insert. The row lock serializes writers, so seq values are gap-free and strictly increasing per match. `seq` never resets, even when the demo match loops (each loop is a new `cycle`).
- **Self-describing balls.** Every ball stores the innings totals *after* it (`total_runs`, `total_wickets`, `legal_balls`). A client can render the score from any single ball.
- **Overs count legal balls only.** Wides and no-balls add runs, but `is_legal=false` and they don't advance `ball_in_over`.
- **The engine is a pure fold over deliveries** (`server/src/cricket/engine.ts`). After a restart, the simulator rebuilds state by replaying the stored balls of the current cycle.
- **Publish after commit.** The simulator publishes a ball on the in-process bus only after its DB write commits. The WebSocket hub (day 3) subscribes to this bus.

## Layout
```
server/src/
  app.ts, index.ts         express app + boot (seed admin, start simulator)
  db.ts, schema.sql        pg / PGlite adapter, idempotent schema
  auth.ts                  signup/login, requireAuth, requireRole
  simulator.ts             ticks the demo match, persists + publishes balls
  balls.ts                 ball queries (ballsSince = replay primitive)
  cricket/engine.ts        pure ball generator / state machine
  cricket/scoreboard.ts    pure scorecard derivation
  predictions.ts           predictions: lock, submit, score, leaderboard
  cricket/buckets.ts       bucket + points rules
  chat.ts                  chat endpoints (validate, rate limit, moderate, broadcast)
  moderation.ts            blocklist + LLM moderation
  ratelimit.ts             sliding-window limiter
  llm.ts                   OpenAI-compatible LLM client with timeouts
  commentary.ts            per-ball AI commentary worker + templates
  ask.ts                   Ask the match: refusals, rules, guarded LLM
  stats.ts                 facts sheet built from stored balls
  grounding.ts             number guardrail
  summary.ts               innings summaries + highlights
  redis.ts                 G1: Redis bus bridge, shared rate limiter, simulator leader election
  hub.ts                   WebSocket hub: rooms, replay + buffer, heartbeat, backpressure
  routes/matches.ts
web/src/                   React app: lib/ (api, auth, useMatch), tabs/, components/
server/tests/              unit (engine, scoreboard), contract (supertest), ws (replay, race, 50 clients)
server/scripts/loadtest.ts load + reconnect test against any URL
```
