ALTER TABLE "right_hand_seats" ADD COLUMN "tool_servers" jsonb;--> statement-breakpoint
ALTER TABLE "routines" ADD COLUMN "own_words" boolean DEFAULT false NOT NULL;--> statement-breakpoint
-- As 0556 wrote it, and a deleted message that answered an agent's question still says which: the run it answered had
-- read its words, so whose they were goes on counting (ADR 0137).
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
      'stopOfRunIds', 'mediaAfter', 'answersQuestionId')), '{}'::jsonb)
    || CASE WHEN NEW.meta ? 'outsideContext' OR NEW.meta ? 'pages' OR NEW.meta->'choiceReply'->>'outside' = 'true'
      OR NEW.meta->'forwarded'->>'outside' = 'true' THEN '{"readOutside": true}'::jsonb ELSE '{}'::jsonb END;
  RETURN NEW;
END
$f$;
