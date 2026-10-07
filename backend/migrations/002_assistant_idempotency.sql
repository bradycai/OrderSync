-- One automated follow-up per (alert, order state).
--
-- Two instances can run the warning assistant at the same moment. Both read
-- the same open alert before either has written, so an application-level
-- check cannot stop them both answering it. The database can: the second
-- insert violates this index, its transaction rolls back, and the engine
-- reports the alert as skipped.
--
-- Keyed on the order snapshot rather than the alert alone, because an alert
-- that reopens after the order genuinely changed deserves a fresh follow-up.
CREATE UNIQUE INDEX actions_one_automated_per_alert_state
  ON actions (alert_id, md5(automation->>'orderSnapshot'))
  WHERE automation IS NOT NULL;
