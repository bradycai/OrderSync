-- Channel sync starts paused.
--
-- The seeded workspace tells a specific story (five black medium hoodies, three
-- orders for two each, one short). A sync feed running on boot buries that
-- within a minute, so turning a channel on is now a deliberate act from the
-- Sync page rather than something that happens before anyone has looked.
ALTER TABLE sync_state ALTER COLUMN enabled SET DEFAULT false;
UPDATE sync_state SET enabled = false WHERE last_run_at IS NULL;
