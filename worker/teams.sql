PRAGMA foreign_keys = ON;
CREATE TABLE IF NOT EXISTS teams (
  id TEXT PRIMARY KEY, name TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS members (
  team TEXT NOT NULL REFERENCES teams(id) ON DELETE CASCADE,
  uid TEXT NOT NULL, email TEXT NOT NULL,
  role TEXT NOT NULL CHECK(role IN ('owner','editor','viewer')),
  PRIMARY KEY(team,uid)
);
CREATE INDEX IF NOT EXISTS member_user ON members(uid);
CREATE TABLE IF NOT EXISTS invites (
  team TEXT NOT NULL REFERENCES teams(id) ON DELETE CASCADE,
  id TEXT UNIQUE NOT NULL, email TEXT NOT NULL,
  role TEXT NOT NULL CHECK(role IN ('editor','viewer')),
  expires INTEGER NOT NULL,
  PRIMARY KEY(team,email)
);
CREATE INDEX IF NOT EXISTS invite_recipient ON invites(email,expires);
CREATE TABLE IF NOT EXISTS games (
  team TEXT NOT NULL REFERENCES teams(id) ON DELETE CASCADE,
  id TEXT NOT NULL, version TEXT NOT NULL,
  PRIMARY KEY(team,id)
);
