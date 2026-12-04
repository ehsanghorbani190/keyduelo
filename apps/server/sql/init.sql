CREATE TABLE IF NOT EXISTS users (
  id uuid PRIMARY KEY,
  name text NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS matches (
  id uuid PRIMARY KEY,
  room_code text NOT NULL,
  mode text NOT NULL,
  word_set text NOT NULL DEFAULT 'english',
  started_at timestamptz NOT NULL,
  ended_at timestamptz NOT NULL DEFAULT now(),
  players_count int NOT NULL,
  winner_user_id uuid REFERENCES users(id)
);

CREATE TABLE IF NOT EXISTS match_players (
  match_id uuid NOT NULL REFERENCES matches(id) ON DELETE CASCADE,
  user_id uuid NOT NULL REFERENCES users(id),
  name text NOT NULL,
  rank int NOT NULL,
  wpm numeric NOT NULL,
  accuracy numeric NOT NULL,
  time_ms int NOT NULL,
  finished boolean NOT NULL,
  keystrokes int NOT NULL,
  errors int NOT NULL,
  correct_chars int NOT NULL,
  score_awarded int NOT NULL,
  PRIMARY KEY (match_id, user_id)
);

CREATE TABLE IF NOT EXISTS user_stats (
  user_id uuid PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE,
  matches int NOT NULL DEFAULT 0,
  wins int NOT NULL DEFAULT 0,
  podiums int NOT NULL DEFAULT 0,
  score int NOT NULL DEFAULT 0,
  best_wpm numeric NOT NULL DEFAULT 0,
  best_accuracy numeric NOT NULL DEFAULT 0,
  avg_wpm numeric NOT NULL DEFAULT 0,
  avg_accuracy numeric NOT NULL DEFAULT 0,
  current_streak int NOT NULL DEFAULT 0,
  longest_streak int NOT NULL DEFAULT 0,
  total_keystrokes bigint NOT NULL DEFAULT 0,
  total_errors bigint NOT NULL DEFAULT 0,
  last_played_at timestamptz
);

CREATE INDEX IF NOT EXISTS match_players_user_idx ON match_players(user_id);
CREATE INDEX IF NOT EXISTS stats_score_idx ON user_stats(score DESC);
CREATE INDEX IF NOT EXISTS stats_best_wpm_idx ON user_stats(best_wpm DESC);
CREATE INDEX IF NOT EXISTS stats_best_acc_idx ON user_stats(best_accuracy DESC);
CREATE INDEX IF NOT EXISTS stats_wins_idx ON user_stats(wins DESC);
