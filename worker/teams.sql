PRAGMA foreign_keys = ON;
CREATE TABLE IF NOT EXISTS teams (
  id TEXT PRIMARY KEY, name TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS members (
  team TEXT NOT NULL REFERENCES teams(id) ON DELETE CASCADE,
  uid TEXT NOT NULL, discord_id TEXT NOT NULL,
  role TEXT NOT NULL CHECK(role IN ('owner','editor','viewer')),
  PRIMARY KEY(team,uid), UNIQUE(team,discord_id)
);
CREATE INDEX IF NOT EXISTS member_user ON members(uid);
CREATE TABLE IF NOT EXISTS invites (
  team TEXT NOT NULL REFERENCES teams(id) ON DELETE CASCADE,
  id TEXT UNIQUE NOT NULL, discord_id TEXT NOT NULL,
  role TEXT NOT NULL CHECK(role IN ('editor','viewer')),
  expires INTEGER NOT NULL,
  PRIMARY KEY(team,discord_id)
);
CREATE INDEX IF NOT EXISTS invite_recipient ON invites(discord_id,expires);
CREATE TABLE IF NOT EXISTS games (
  team TEXT NOT NULL REFERENCES teams(id) ON DELETE CASCADE,
  id TEXT NOT NULL, version TEXT NOT NULL,
  PRIMARY KEY(team,id)
);

-- Free, invite-only trial. Keep the creator allowlist in D1, outside the public repo.
CREATE TABLE IF NOT EXISTS trial_creators (discord_id TEXT PRIMARY KEY);
CREATE TABLE IF NOT EXISTS replay_parts (
  team TEXT NOT NULL, game TEXT NOT NULL, version TEXT NOT NULL,
  part INTEGER NOT NULL, bytes INTEGER NOT NULL, payload TEXT NOT NULL,
  PRIMARY KEY(team, game, part),
  FOREIGN KEY(team, game) REFERENCES games(team, id) ON DELETE CASCADE
);
