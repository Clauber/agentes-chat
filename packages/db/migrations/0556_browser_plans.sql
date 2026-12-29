-- deploy-safe: the previous version inserts with ON CONFLICT DO NOTHING on no column in particular. Without the constraint it only places a command where it would have said the browser is busy.
ALTER TABLE "browser_device_calls" DROP CONSTRAINT "browser_device_calls_deviceId_unique";--> statement-breakpoint
ALTER TABLE "browser_devices" ADD COLUMN "protocol" smallint DEFAULT 1 NOT NULL;--> statement-breakpoint
CREATE INDEX "browser_device_calls_device_id_index" ON "browser_device_calls" USING btree ("device_id");--> statement-breakpoint
-- As 0542 wrote it, with one more kind of words from outside that leave their mark: the pages a message was sent beside
-- (`meta.pages`, ADR 0341).
CREATE OR REPLACE FUNCTION messages_keep_deleted_empty() RETURNS trigger LANGUAGE plpgsql SET search_path FROM CURRENT AS $f$
BEGIN
  NEW.body := '';
  NEW.mentioned_user_ids := '{}';
  NEW.meta := coalesce((SELECT jsonb_object_agg(kept.key, CASE WHEN kept.key = 'notice'
        THEN jsonb_build_object('kind', kept.value->'kind', 'text', '', 'refs', coalesce((
          SELECT jsonb_object_agg(ref.key, ref.value) FROM jsonb_each(CASE jsonb_typeof(kept.value->'refs')
            WHEN 'object' THEN kept.value->'refs' ELSE '{}'::jsonb END) AS ref
          WHERE ref.key IN ('personId', 'callId', 'runId', 'consultationId', 'relayed', 'apart', 'viaApp')), '{}'::jsonb))
        ELSE kept.value END)
    FROM jsonb_each(NEW.meta) AS kept
    WHERE kept.key IN ('confidential', 'clientId', 'routine', 'notice', 'agentDm', 'consultation', 'readOutside',
      'ownWords', 'background', 'replyToWorkId', 'forWork', 'forTask', 'answersAppOf', 'steeredRunIds', 'stoppedRunIds',
      'stopOfRunIds', 'mediaAfter')), '{}'::jsonb)
    || CASE WHEN NEW.meta ? 'outsideContext' OR NEW.meta ? 'pages' OR NEW.meta->'choiceReply'->>'outside' = 'true'
      OR NEW.meta->'forwarded'->>'outside' = 'true' THEN '{"readOutside": true}'::jsonb ELSE '{}'::jsonb END;
  RETURN NEW;
END
$f$;