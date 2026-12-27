-- Idempotent schema: safe to run on every boot.

CREATE TABLE IF NOT EXISTS users (
  id            SERIAL PRIMARY KEY,
  email         TEXT NOT NULL UNIQUE,
  name          TEXT NOT NULL,
  password_hash TEXT NOT NULL,
  role          TEXT NOT NULL DEFAULT 'fan' CHECK (role IN ('fan', 'admin')),
  created_at    TIMESTAMPTZ NOT NULL DEFAULT now()
);

-- Optional profile details. Only the fan can see them.
ALTER TABLE users ADD COLUMN IF NOT EXISTS city           TEXT NOT NULL DEFAULT '';
ALTER TABLE users ADD COLUMN IF NOT EXISTS favourite_team TEXT NOT NULL DEFAULT '';
ALTER TABLE users ADD COLUMN IF NOT EXISTS about          TEXT NOT NULL DEFAULT '';

CREATE TABLE IF NOT EXISTS matches (
  id          TEXT PRIMARY KEY,
  title       TEXT NOT NULL,
  team_a      TEXT NOT NULL,
  team_b      TEXT NOT NULL,
  overs       INT  NOT NULL DEFAULT 20,
  status      TEXT NOT NULL DEFAULT 'scheduled' CHECK (status IN ('scheduled', 'live', 'innings_break', 'completed')),
  -- The demo match loops forever; each loop is a new "cycle". seq never resets.
  cycle       INT  NOT NULL DEFAULT 1,
  last_seq    INT  NOT NULL DEFAULT 0,
  result      TEXT,
  created_at  TIMESTAMPTZ NOT NULL DEFAULT now()
);

-- One row per delivery. (match_id, seq) is the ordering key for replay.
CREATE TABLE IF NOT EXISTS balls (
  match_id      TEXT NOT NULL REFERENCES matches(id),
  seq           INT  NOT NULL,
  cycle         INT  NOT NULL,
  innings       INT  NOT NULL CHECK (innings IN (1, 2)),
  batting_team  TEXT NOT NULL,
  over          INT  NOT NULL,          -- 1-based over number this delivery belongs to
  ball_in_over  INT  NOT NULL,          -- legal balls bowled in this over after this delivery (0-6)
  batter        TEXT NOT NULL,
  non_striker   TEXT NOT NULL,
  bowler        TEXT NOT NULL,
  runs_bat      INT  NOT NULL DEFAULT 0,
  extras        INT  NOT NULL DEFAULT 0,
  extra_type    TEXT CHECK (extra_type IN ('wide', 'noball', 'bye', 'legbye')),
  is_legal      BOOLEAN NOT NULL,
  is_wicket     BOOLEAN NOT NULL DEFAULT false,
  wicket_kind   TEXT,
  dismissed     TEXT,
  -- Innings totals *after* this delivery, so any single ball is self-describing.
  total_runs    INT  NOT NULL,
  total_wickets INT  NOT NULL,
  legal_balls   INT  NOT NULL,
  commentary    TEXT,
  created_at    TIMESTAMPTZ NOT NULL DEFAULT now(),
  PRIMARY KEY (match_id, seq)
);
CREATE INDEX IF NOT EXISTS balls_cycle_idx ON balls (match_id, cycle, seq);

CREATE TABLE IF NOT EXISTS predictions (
  id         SERIAL PRIMARY KEY,
  user_id    INT  NOT NULL REFERENCES users(id),
  match_id   TEXT NOT NULL REFERENCES matches(id),
  cycle      INT  NOT NULL,
  innings    INT  NOT NULL,
  over       INT  NOT NULL,
  bucket     TEXT NOT NULL CHECK (bucket IN ('0-5', '6-10', '11+')),
  points     INT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  UNIQUE (user_id, match_id, cycle, innings, over)
);

CREATE TABLE IF NOT EXISTS chat_messages (
  id         SERIAL PRIMARY KEY,
  match_id   TEXT NOT NULL REFERENCES matches(id),
  user_id    INT  NOT NULL REFERENCES users(id),
  text       TEXT NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS chat_match_idx ON chat_messages (match_id, id);

-- G2: AI innings summaries (one per innings per loop).
CREATE TABLE IF NOT EXISTS innings_summaries (
  match_id   TEXT  NOT NULL REFERENCES matches(id),
  cycle      INT   NOT NULL,
  innings    INT   NOT NULL,
  summary    TEXT  NOT NULL,
  highlights JSONB NOT NULL,
  source     TEXT  NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  PRIMARY KEY (match_id, cycle, innings)
);
