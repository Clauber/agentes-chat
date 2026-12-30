import { inArray, type SQL, schema, sql } from "@agenteschat/db";
import { codingAppIds } from "@agenteschat/providers/coding";
import { confidentialThreadSql } from "../confidential";

const { codingTasks: tasks } = schema;

const sealed = (root: SQL) => confidentialThreadSql(sql`${tasks.orgId}`, root);

/** A task can have two roots. Sealing the request or its separate work thread hides the task in both, and so does
 * sealing the conversation in which another agent passed the request on. */
export const visibleCodingTask = sql`
  ${inArray(tasks.provider, codingAppIds)}
  and not ${sealed(sql`${tasks.threadId}`)}
  and not ${sealed(sql`${tasks.askedRootId}`)}
  and exists (select 1 from ${schema.agentRuns} source_run
    where source_run.id = ${tasks.runId} and source_run.org_id = ${tasks.orgId}
      and (source_run.channel_id = ${tasks.channelId} or ${tasks.askedRootId} is not null)
      and not ${sealed(sql`source_run.thread_root_id`)})`;
