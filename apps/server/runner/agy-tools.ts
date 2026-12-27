import { MCP_ALWAYS_LOAD, type McpToolInfo } from "@agenteschat/adapters/machine-protocol";

/**
 * Antigravity's word (`_meta`) for a tool the model has whole from its first step. A tool without it is a name in the
 * prompt: the model reads its schema from a file and calls it through `call_mcp_tool`, one step more. No other CLI
 * reads the word.
 */
export const AGY_ALWAYS_LOAD = "antigravity/alwaysLoad";

/**
 * How much of our tools' definitions the CLI takes up front, in bytes of their JSON. Past about 12,000 tokens (62 KB of
 * ours, on 1.6.4) it drops tools in silence, the largest first: creating a task, a routine or a file and running code
 * went before any small tool, and with every tool marked nothing says they exist. This keeps under it, with room for
 * the agent's skills, which share the same limit (ADR 0143, addendum of 2026-12-27).
 */
export const AGY_UP_FRONT_BYTES = 52_000;
/** What the tools this message brought (a connected app, the browser, live files) take of it before the everyday ones. */
const BROUGHT_BYTES = 20_000;

/** What people ask for all day, listed before anything else that is ours. */
const EVERYDAY: readonly string[] = [
  "find_tools",
  "use_tool",
  "say_now",
  "search_context",
  "read_conversation",
  "web_search",
  "web_fetch",
  "create_issue",
  "list_issues",
  "update_issue",
  "create_artifact",
  "read_artifact",
  "run_code",
  "remember",
  "update_memory",
  "ask_agent",
  "create_routine",
  "schedule_reminder",
  "react",
  "ask_choices",
  "ask_user",
  "request_approval",
  "tell_agent",
  "send_dm",
  "post_message",
  "work_in_background",
];

/** Ours that can wait a step: rare, or only after another of them. Anything in neither list came for this message. */
const CAN_WAIT: ReadonlySet<string> = new Set([
  "ask_location",
  "cancel_follow_up",
  "cancel_reminder",
  "cancel_task",
  "comment_issue",
  "computer_status",
  "create_wiki_page",
  "delete_files",
  "delete_routine",
  "expand",
  "export_file",
  "follow_up",
  "forget",
  "get_summary",
  "ignore_usage_limit",
  "import_file",
  "link_to_wiki",
  "list_artifacts",
  "list_files",
  "list_issue_columns",
  "list_reminders",
  "list_routines",
  "list_tasks",
  "list_wiki_pages",
  "load_skill",
  "move_files",
  "notebook_write",
  "organize_folder",
  "permission_prompt",
  "post_update",
  "product_help",
  "propose_mission",
  "read_file",
  "read_wiki_page",
  "release_waiting_agent",
  "request_folder_access",
  "request_permission",
  "request_public_link",
  "request_secret",
  "restore_files",
  "review_media",
  "run_routine_now",
  "run_skill_script",
  "save_how_to",
  "schedule_action",
  "search_files",
  "search_wiki",
  "send_file_to_url",
  "share_artifact",
  "show_block",
  "show_image",
  "start_poll",
  "start_task",
  "task_status",
  "update_artifact",
  "update_routine",
  "update_skill",
  "update_wiki_page",
  "vault_list",
  "vault_make_password",
  "write_file",
]);

const sizeOf = (t: McpToolInfo) => Buffer.byteLength(JSON.stringify([t.name, t.description, t.inputSchema]));

/** The names of `tools` the Gemini model has whole from its first step; the rest are named to it. */
export function agyUpFront(tools: readonly McpToolInfo[]): ReadonlySet<string> {
  const chosen = new Set<string>();
  let left = AGY_UP_FRONT_BYTES;
  const take = (list: readonly McpToolInfo[], most = left) => {
    let room = Math.min(most, left);
    for (const t of list) {
      const size = sizeOf(t);
      if (chosen.has(t.name) || size > room) continue;
      chosen.add(t.name);
      room -= size;
      left -= size;
    }
  };
  const everyday = EVERYDAY.flatMap((name) => tools.find((t) => t.name === name) ?? []);
  const brought = tools.filter((t) => !EVERYDAY.includes(t.name) && !CAN_WAIT.has(t.name));
  // What the server says this kind of run needs at once (a call to make, a widget to fill).
  take(tools.filter((t) => t._meta?.[MCP_ALWAYS_LOAD] === true));
  take(brought, BROUGHT_BYTES);
  take(everyday);
  take(brought);
  take(tools);
  return chosen;
}
