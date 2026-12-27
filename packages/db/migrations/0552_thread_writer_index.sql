-- IF NOT EXISTS: `messages` is partitioned, so its index can't be built CONCURRENTLY, and this build holds the writes of
-- every message while it reads the table (seconds on a large one). An operator of a large database builds it before
-- the update: `CREATE INDEX CONCURRENTLY` on each partition, the same index ON ONLY "messages", then each partition's
-- ATTACHed to it. This migration then leaves it as it is.
CREATE INDEX IF NOT EXISTS "messages_thread_writer_idx" ON "messages" USING btree ("thread_id","author_user_id") WHERE "messages"."thread_id" is not null and "messages"."author_user_id" is not null;
