-- The table is written all day: behind a long read of it (a dump), an ALTER waiting for its lock would hold every query
-- on it. Past this the migration fails whole, the version that runs goes on, and it is tried again.
SET LOCAL lock_timeout = '5s';--> statement-breakpoint
ALTER TABLE "agent_runs" ADD COLUMN "bridge" jsonb;--> statement-breakpoint
ALTER TABLE "agent_runs" ADD COLUMN "bridge_beat" timestamp with time zone;--> statement-breakpoint
-- For a run whose worker is a server from before "bridge": what the bridge kept goes to the transcript, where that
-- version adds and takes it. Lists of both are joined, counts added up, and of anything else the newest stays.
CREATE FUNCTION "agent_runs_bridge"() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE
  t jsonb := coalesce(NEW."transcript", '{}'::jsonb);
  effects jsonb;
  calls int;
BEGIN
  SELECT jsonb_object_agg(coalesce(n.key, o.key), CASE
      WHEN jsonb_typeof(o.value) = 'array' AND jsonb_typeof(n.value) = 'array' THEN o.value || n.value
      ELSE coalesce(n.value, o.value) END)
    INTO effects
    FROM jsonb_each(coalesce(t->'bridgeEffects', '{}'::jsonb)) o
    FULL JOIN jsonb_each(coalesce(NEW."bridge"->'effects', '{}'::jsonb)) n USING (key);
  calls := coalesce((t->>'bridgeCalls')::int, 0) + coalesce((NEW."bridge"->>'calls')::int, 0);
  NEW."transcript" := t
    || CASE WHEN effects IS NULL THEN '{}'::jsonb ELSE jsonb_build_object('bridgeEffects', effects) END
    || CASE WHEN calls = 0 THEN '{}'::jsonb ELSE jsonb_build_object('bridgeCalls', calls) END;
  NEW."bridge" := NULL;
  RETURN NEW;
END $$;--> statement-breakpoint
CREATE TRIGGER "agent_runs_bridge" BEFORE UPDATE OF "heartbeat_at", "bridge" ON "agent_runs"
  FOR EACH ROW WHEN (NEW."bridge" IS NOT NULL AND NEW."heartbeat_at" IS DISTINCT FROM NEW."bridge_beat")
  EXECUTE FUNCTION "agent_runs_bridge"();--> statement-breakpoint
SET LOCAL lock_timeout TO DEFAULT;
