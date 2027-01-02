-- OpenLove's own table in its accounts database. Apply @dawn-studio/auth's schema.sql first (users, sessions, …).
-- n counts the changes of one act on one day: odd = ticked, even = taken back. Copies merge by the larger n, so a tick
-- that was taken back never returns from an old copy, and sending the same record twice adds nothing.
-- Nothing about another person is stored: the weekly answer stays on the visitor's device.
CREATE TABLE IF NOT EXISTS ticks (
  user_id TEXT NOT NULL REFERENCES users(id),
  day TEXT NOT NULL,
  act TEXT NOT NULL,
  n INTEGER NOT NULL,
  PRIMARY KEY (user_id, day, act)
) WITHOUT ROWID;
-- The reminder's two tables are made by the Function itself: functions/_lib/reminders.js.
