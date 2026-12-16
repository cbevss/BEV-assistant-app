-- BEV Accounts. Memories are end-to-end encrypted: `vaults.data` and
-- `items.ct` are ciphertext (and wrapped keys) the server cannot read.

CREATE TABLE IF NOT EXISTS users (
  id TEXT PRIMARY KEY,
  discord_id TEXT NOT NULL UNIQUE,
  name TEXT NOT NULL,
  avatar TEXT,
  created_at INTEGER NOT NULL
);

-- Sign-in in progress: the browser is at Discord.
CREATE TABLE IF NOT EXISTS pending_logins (
  id TEXT PRIMARY KEY,
  redirect TEXT NOT NULL,
  app_state TEXT NOT NULL,
  challenge TEXT NOT NULL,
  created_at INTEGER NOT NULL
);

-- One-time codes handed back to the app after Discord approved (PKCE-bound).
CREATE TABLE IF NOT EXISTS login_codes (
  code_hash TEXT PRIMARY KEY,
  user_id TEXT NOT NULL,
  challenge TEXT NOT NULL,
  created_at INTEGER NOT NULL
);

-- Signed-in devices. Only a hash of each token is stored.
CREATE TABLE IF NOT EXISTS sessions (
  token_hash TEXT PRIMARY KEY,
  user_id TEXT NOT NULL,
  device TEXT NOT NULL,
  created_at INTEGER NOT NULL,
  last_used INTEGER NOT NULL,
  expires_at INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS sessions_user ON sessions(user_id);

-- The user's data key, wrapped by their passphrase and by their recovery key.
CREATE TABLE IF NOT EXISTS vaults (
  user_id TEXT PRIMARY KEY,
  data TEXT NOT NULL,
  updated_at INTEGER NOT NULL
);

-- Encrypted records (memories, notes, profile). `id` is an opaque hash chosen
-- by the client, so the server doesn't learn memory names either.
CREATE TABLE IF NOT EXISTS items (
  user_id TEXT NOT NULL,
  id TEXT NOT NULL,
  kind TEXT NOT NULL,
  seq INTEGER NOT NULL,
  deleted INTEGER NOT NULL DEFAULT 0,
  iv TEXT NOT NULL DEFAULT '',
  ct TEXT NOT NULL DEFAULT '',
  updated_at INTEGER NOT NULL,
  PRIMARY KEY (user_id, id)
);
CREATE INDEX IF NOT EXISTS items_seq ON items(user_id, seq);

-- Per-user change counter: each write gets the next number, so a device can
-- ask for "everything after N".
CREATE TABLE IF NOT EXISTS counters (
  user_id TEXT PRIMARY KEY,
  seq INTEGER NOT NULL
);

-- Phone control: messages between the user's phone and their PC, encrypted
-- on the devices with a key derived from the account's data key. The server
-- only relays ciphertext. dir is 'to_pc' or 'to_phone'; big marks screenshots.
CREATE TABLE IF NOT EXISTS phone_messages (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  user_id TEXT NOT NULL,
  dir TEXT NOT NULL,
  iv TEXT NOT NULL,
  ct TEXT NOT NULL,
  big INTEGER NOT NULL DEFAULT 0,
  created_at INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS phone_messages_user ON phone_messages(user_id, dir, id);

-- When the user's PC last checked for phone messages (shown on the phone).
CREATE TABLE IF NOT EXISTS phone_presence (
  user_id TEXT PRIMARY KEY,
  last_seen INTEGER NOT NULL
);

-- Live screen: the newest encrypted frame of the user's screen (one row per
-- user, overwritten), and until when the phone wants frames.
CREATE TABLE IF NOT EXISTS phone_frames (
  user_id TEXT PRIMARY KEY,
  seq INTEGER NOT NULL,
  iv TEXT NOT NULL,
  ct TEXT NOT NULL,
  created_at INTEGER NOT NULL
);
CREATE TABLE IF NOT EXISTS phone_live (
  user_id TEXT PRIMARY KEY,
  until INTEGER NOT NULL,
  display TEXT NOT NULL DEFAULT 'current'
);

-- Live screen as real video (WebRTC): the PC and phone swap their connection details here.
-- Sealed with the phone key like everything else, so the server can't read or change them.
CREATE TABLE IF NOT EXISTS phone_rtc (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  user_id TEXT NOT NULL,
  to_side TEXT NOT NULL,
  iv TEXT NOT NULL,
  ct TEXT NOT NULL,
  created_at INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS phone_rtc_user ON phone_rtc (user_id, to_side, id);

-- Passkeys (WebAuthn). public_key is SPKI (base64url), alg a COSE id (-7 ES256,
-- -257 RS256). unlock is the phone's encryption key sealed in the browser with
-- a secret only this passkey can produce (WebAuthn PRF): opaque to the server.
CREATE TABLE IF NOT EXISTS passkeys (
  id TEXT PRIMARY KEY,
  user_id TEXT NOT NULL,
  public_key TEXT NOT NULL,
  alg INTEGER NOT NULL,
  counter INTEGER NOT NULL DEFAULT 0,
  name TEXT NOT NULL,
  unlock TEXT,
  created_at INTEGER NOT NULL,
  last_used INTEGER
);
CREATE INDEX IF NOT EXISTS passkeys_user ON passkeys(user_id);

-- One-time WebAuthn challenges. user_id is set when someone signed in asked for it.
CREATE TABLE IF NOT EXISTS webauthn_challenges (
  challenge TEXT PRIMARY KEY,
  user_id TEXT,
  purpose TEXT NOT NULL,
  created_at INTEGER NOT NULL
);

-- "PC is off" mode: the user's own BEV Cloud, which answers the phone page
-- while the PC is off. key is the phone-chat key (only good for BEV Cloud's
-- /api/phone-chat), sealed with a key derived from the worker's secret.
CREATE TABLE IF NOT EXISTS cloud_links (
  user_id TEXT PRIMARY KEY,
  url TEXT NOT NULL,
  key_iv TEXT NOT NULL,
  key_ct TEXT NOT NULL,
  updated_at INTEGER NOT NULL
);
CREATE TABLE IF NOT EXISTS cloud_rate (
  user_id TEXT PRIMARY KEY,
  minute INTEGER NOT NULL,
  n INTEGER NOT NULL
);

-- Push notifications to the phone page. Text is sealed by the PC with the phone
-- key; this service only passes it on. kinds: approval,reply,alert.
CREATE TABLE IF NOT EXISTS push_subs (
  endpoint TEXT PRIMARY KEY,
  user_id TEXT NOT NULL,
  p256dh TEXT NOT NULL,
  auth TEXT NOT NULL,
  kinds TEXT NOT NULL,
  created_at INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS push_subs_user ON push_subs(user_id);
CREATE TABLE IF NOT EXISTS push_rate (user_id TEXT PRIMARY KEY, minute INTEGER NOT NULL, n INTEGER NOT NULL);
-- When the phone page was last open in front (no buzzing while you're looking at it).
CREATE TABLE IF NOT EXISTS phone_open (user_id TEXT PRIMARY KEY, at INTEGER NOT NULL);
-- Keys this service makes for itself (VAPID), sealed.
CREATE TABLE IF NOT EXISTS server_keys (name TEXT PRIMARY KEY, value TEXT NOT NULL);
