# Krikbuzz Live

Real-time cricket match centre: sequenced ball feed, WebSocket fan-out, predictions, chat and AI.

## Status
- [x] Day 1: API skeleton, Postgres schema, auth (JWT, bcrypt), roles `fan` / `admin`
- [x] Day 2: cricket engine, ball simulator (`demo` match, loops forever), balls/scoreboard API
- [x] Day 3: WebSocket hub with gap-free `since` replay, heartbeat, 50-client load test
- [x] Day 4: predictions (server-side locking, one per fan per over), over scoring, live leaderboard
- [x] Day 5: fan chat with live broadcast, 5-per-10s sliding-window rate limit, two-layer AI moderation (422)
- [x] Day 6: AI commentary per ball (non-blocking), grounded "Ask the match", innings summaries with 3 highlights (G2)
- [x] Day 7: mobile-first React frontend (live scoreboard, feed, scorecard, predict, leaderboard, chat, Ask with voice)
- [ ] Deploy, Redis scale-out (G1), PWA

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

The admin account is seeded from `ADMIN_EMAIL` / `ADMIN_PASSWORD`. Signup always creates a `fan`, whatever the body says.

## API (so far)
| Method | Path | Auth | Notes |
|---|---|---|---|
| GET | `/api/health` | – | `{ "status": "ok" }` |
| POST | `/api/auth/signup` | – | `{email,password,name}` → `{token,user}` (201) |
| POST | `/api/auth/login` | – | `{email,password}` → `{token,user}` |
| GET | `/api/auth/me` | Bearer | current user |
| GET | `/api/matches` | – | list matches |
| GET | `/api/matches/:id` | – | one match |
| GET | `/api/matches/:id/balls?since=<seq>` | – | `{ balls }` with `seq > since`, ascending |
| GET | `/api/matches/:id/scoreboard` | – | derived scorecard for the current loop |
| POST | `/api/matches/:id/predictions` | Bearer | `{innings, over, bucket: "0-5"\|"6-10"\|"11+"}` → 201; 409 `ALREADY_PREDICTED` / `PREDICTION_LOCKED` |
| GET | `/api/matches/:id/predictions/open` | optional | next over to predict + your prediction for it |
| GET | `/api/matches/:id/predictions/me` | Bearer | your predictions with points |
| GET | `/api/matches/:id/leaderboard` | optional | `{leaderboard: [{rank,userId,name,points,scored,exact,pending}], me}`; `?cycle=n` for one loop |
| POST | `/api/matches/:id/chat` | Bearer | `{text}` (1–280 chars) → 201 `{message}`; 429 `RATE_LIMITED` + `Retry-After`; 422 `MODERATION_BLOCKED` |
| GET | `/api/matches/:id/chat?before=<id>&limit=50` | – | history, oldest first |
| POST | `/api/matches/:id/ask` | optional | `{question}` → `{answer, source: "rules"\|"llm"\|"refusal"}`; 10/min per user or IP |
| GET | `/api/matches/:id/summaries` | – | innings summaries `{summary, highlights[3]}` |
| GET | `/api/stats` | – | connected WebSocket clients per match |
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

If `since` is omitted, the client gets the current loop of the match. A `since` ahead of the server is clamped.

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
- The ball is published first, with `commentary: null`. A worker then asks the LLM for one line, giving it *only that ball's JSON*. The line is checked (one line, ≤180 chars, no numbers outside the ball), saved, and sent as `{type:"commentary"}`.
- On an LLM error, timeout (3 s) or ungrounded line, a template line built from the ball's fields is used instead. Every ball gets exactly one line.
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
  - Reconnects use exponential backoff with jitter. A watchdog drops the socket after 15 s of silence, and the client reconnects at once when the browser comes back online.
  - After a replay, it re-fetches chat and leaderboard so it catches up on those too.
- **Same scoreboard code as the server:** the client imports `server/src/cricket/scoreboard.ts` and derives the card from the balls it holds. No request per ball, and the UI can't disagree with the server.
- **States:** skeletons while loading, an empty state on every tab, error boxes with retry, a connection pill (Connecting / Catching up / Live / Reconnecting / Offline), 422/429 messages in chat with a countdown, and a locked state in Predict.
- **Accessibility:**
  - Skip link, visible focus rings, labelled inputs, and WAI-ARIA tabs (arrow keys, Home, End).
  - Score changes are announced through an `aria-live` region, and chat is a `role="log"`.
  - Tables have captions and `scope` headers.
  - `prefers-reduced-motion` turns animations off.
- **Bonus:** voice "Ask the match" through the Web Speech API (the mic shows only where the browser supports it).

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
  hub.ts                   WebSocket hub: rooms, replay + buffer, heartbeat, backpressure
  routes/matches.ts
web/src/                   React app: lib/ (api, auth, useMatch), tabs/, components/
server/tests/              unit (engine, scoreboard), contract (supertest), ws (replay, race, 50 clients)
server/scripts/loadtest.ts load + reconnect test against any URL
```
