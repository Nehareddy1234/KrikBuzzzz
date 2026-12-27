# Architecture

Krikbuzz Live is one Node service and one Postgres database. The service runs the REST API, the WebSocket hub, the ball simulator and the AI workers, and serves the built React app. With Redis, several copies can run side by side.

**Live:** https://krikbuzz-sfg7.onrender.com (one instance, no Redis). For setup, the full API and scaling notes, see the [README](README.md).

## Overview

```mermaid
flowchart TB
  Fan["Fan's browser<br/>React PWA"]
  subgraph Service["Node service"]
    API["REST API<br/>auth, predictions, chat, ask"]
    HUB["WebSocket hub<br/>/ws"]
    SIM["Ball simulator"]
    BUS(("Event bus"))
    WORK["Scoring, commentary<br/>and summaries"]
  end
  PG[("Postgres")]
  LLM["AI providers<br/>Groq, Gemini"]
  Fan -- "HTTP" --> API
  HUB -- "balls, chat, scores" --> Fan
  SIM -- "1. save the ball" --> PG
  SIM -- "2. publish it" --> BUS
  API -- "chat" --> BUS
  BUS --> HUB
  BUS --> WORK
  WORK -- "results" --> BUS
  WORK --> PG
  API --> PG
  HUB -- "missed balls" --> PG
  WORK --> LLM
  API -- "ask, moderation" --> LLM
```

## Parts

| Part | Job | Code |
|---|---|---|
| Match engine | Picks each delivery and applies the cricket rules. No I/O | [cricket/engine.ts](server/src/cricket/engine.ts) |
| Simulator | Bowls a ball every 2.8 s, saves it, then publishes it. Loops forever | [simulator.ts](server/src/simulator.ts) |
| Event bus | Connects the parts, so the simulator knows nothing about its listeners | [events.ts](server/src/events.ts) |
| WebSocket hub | Sends every event to every fan of a match, and replays missed balls | [hub.ts](server/src/hub.ts) |
| Predictions | Locks, stores and scores predictions, and builds the leaderboard | [predictions.ts](server/src/predictions.ts) |
| Chat | Validates, rate limits, moderates, stores and broadcasts | [chat.ts](server/src/chat.ts), [moderation.ts](server/src/moderation.ts) |
| Ask the match | Answers from stored balls, or refuses | [ask.ts](server/src/ask.ts), [stats.ts](server/src/stats.ts) |
| Commentary, summaries | Write AI text after the ball or innings, and check it | [commentary.ts](server/src/commentary.ts), [summary.ts](server/src/summary.ts) |
| Web app | Live state, scorecard, offline support and voice | [useMatch.ts](web/src/lib/useMatch.ts), [useVoice.ts](web/src/lib/useVoice.ts) |

## The life of a ball

```mermaid
sequenceDiagram
  participant S as Simulator
  participant P as Postgres
  participant B as Event bus
  participant H as Hub
  participant F as Fans
  participant C as Commentary worker
  S->>P: In one transaction: last_seq + 1, insert ball
  P-->>S: Committed
  S->>B: Publish ball
  B->>H: ball
  H->>F: Same JSON to every socket
  B->>C: ball
  Note over C: Up to 15 balls per AI request
  C->>P: Save the checked line
  C->>B: Publish commentary
  B->>H: commentary
  H->>F: Line for that seq
```

- **Sequence numbers have no gaps.** `seq` comes from a counter on the match row, increased in the same transaction as the insert. If the insert fails, the number rolls back too.
- **A ball is published only after it is committed**, so fans never see a ball that wasn't saved.
- **AI never delays a ball.** Commentary is a separate message that arrives up to about 30 s later.

## Reconnecting without missing a ball

The browser remembers the last `seq` it saw and reconnects with `/ws?matchId=demo&since=<seq>`. The hub then:

1. **Joins** the fan to the match, holding new messages in a buffer.
2. **Reads** every ball after `since` from Postgres and sends them in order.
3. **Flushes** the buffer, skipping balls already sent.
4. **Goes live.**

Joining before reading matters: otherwise a ball bowled between the two steps would be lost. The browser also ignores any `seq` it already has.

## Data model

| Table | Holds | Key rule |
|---|---|---|
| `users` | Email, name, password hash, role, optional profile details | Email is unique; role is `fan` or `admin` |
| `matches` | Teams, status, current loop, `last_seq` | Its row lock puts balls and predictions in order |
| `balls` | One row per delivery, with the score after it | Primary key `(match_id, seq)` |
| `predictions` | A fan's range for an over, and its points | Unique per user, match, loop, innings and over |
| `chat_messages` | Messages that passed moderation | Indexed by match |
| `innings_summaries` | AI summary and highlights | One per innings |

The demo match repeats forever. Each repeat is a new `cycle`, but `seq` never resets. The scorecard isn't stored: the server and the browser both work it out from the balls with the [same code](server/src/cricket/scoreboard.ts). Full schema: [schema.sql](server/src/schema.sql).

## Predictions

A prediction and the first ball of an over must never cross. Both take the lock on the match row, so one always finishes before the other. The unique rule in the database stops double predictions, even from simultaneous requests. Scoring only touches rows that have no points yet, so running it twice is harmless.

## Keeping AI honest

| Feature | What the AI sees | Check | If AI fails |
|---|---|---|---|
| Commentary | Only the balls being described | Numbers, wickets, boundaries and players must match that ball | Template line |
| Ask | Facts computed from this match | Every number and "X. Name" player must be in the facts | Refusal |
| Summaries | Facts for that innings | Every number must be in the facts | Template |
| Chat moderation | One message, marked as untrusted | A blocklist runs first | The blocklist decides alone |

Common Ask questions, such as the top scorer, are answered by code without any AI. Questions about the future or other matches are refused.

**Known limit:** the number check proves that a number exists in the facts, not that it belongs to the right player.

**Quotas:** Ask and moderation use Groq first. Commentary and summaries use Gemini first, and use no AI when nobody is watching. Each side can fall back to the other provider.

## Security

- Passwords are hashed with bcrypt. Sign-in returns a signed JWT that lasts 7 days.
- The role comes from the signed token, never from the request body. Sign-up can only create fans.
- SQL values are always passed as parameters, and request bodies are validated with zod.
- API keys stay on the server.

## Running several instances

With `REDIS_URL` set, Redis pub/sub carries every event to all instances, rate limits are shared, and a lock makes sure only one instance runs the simulator. If that instance dies, another takes over within about 9 s. This is covered by [automated tests](server/tests/scale.test.ts) that use an in-memory stand-in for Redis. The live site doesn't use it.

## Main decisions

| Decision | Why | Cost |
|---|---|---|
| Postgres | Predictions need transactions, locks and unique rules | Heavier than a key-value store |
| WebSockets for events, HTTP for actions | Instant updates, and clear status codes for predictions and chat | Two kinds of connection |
| One service | One deploy, no cross-site setup | The parts scale together |
| Shared TypeScript for the scorecard | The browser and server can't disagree | The web build depends on server code |
| Recorded voice clips, chosen from ball data | In time with each ball, no AI quota | 6.5 MB of audio, fixed names |

## Known gaps and next steps

1. **Login attempts aren't rate limited.** This is the first thing to add.
2. **Saving and publishing are two steps.** If the server dies between them, a ball is stored but not sent. Reconnecting recovers it. With several instances, the browser should also notice a jump in `seq` and reconnect, or the server should use an outbox table.
3. **The web app has no automated tests.** The server has 115.
4. **Wicket push notifications** aren't built.

What breaks first at 100,000 fans, and how to fix it, is in the [README](README.md#what-breaks-first-at-100000-fans).
