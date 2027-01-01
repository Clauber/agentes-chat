import { expect, test } from "bun:test";
import {
  type CustomWidgetSpec,
  validateWidgetSpec,
  type WidgetKind,
  type WidgetSpec,
} from "@agenteschat/ui/widgets/spec";
import { createDashboardToolSource, presentTools, type ToolContext, type ToolDefinition } from "../src";
import { createBlockToolSource } from "../src/blocks";
import { metaAds } from "../src/connectors/native/meta-ads";
import { createScheduleToolSource } from "../src/schedule-tools";
import { requestSecretTool } from "../src/secret-request-tool";
import { compactSchema, WHOLE_SCHEMA_CHARS } from "../src/tools/directory";
import { type JsonSchema, validateJson } from "../src/tools/json-schema";
import { withWhy } from "../src/tools/run-policy";
import { toBrainSchema } from "../src/tools/schema-compat";
import { workspaceActionTool } from "../src/workspace-actions";

/*
 * Some hosts of open models hold the model to a tool's schema while it writes the call (guided decoding): a field the
 * schema doesn't declare can't be written at all, at any depth, and some take a bare `{ type: "object" }` as an empty one.
 */

const isObject = (v: unknown): v is Record<string, unknown> => typeof v === "object" && v !== null && !Array.isArray(v);

/** The member of an `anyOf` a value is written under; any other schema as it is. */
const memberFor = (schema: JsonSchema, value: unknown): JsonSchema =>
  (schema.anyOf as JsonSchema[] | undefined)?.find((s) => validateJson(s, value).length === 0) ?? schema;

/** A map under keys the model picks. An open object that names fields has to name them all: not every host reads "open". */
const isFreeMap = (schema: JsonSchema) => schema.additionalProperties === true && !schema.properties;

/** What is left of `value` once such a host wrote it: nothing of another type than its schema's, nor out of its order. */
function asStrictHost(given: JsonSchema, value: unknown): unknown {
  const schema = memberFor(given, value);
  if (schema.anyOf || validateJson(schema, value).length > 0) return undefined;
  if (Array.isArray(value)) return value.map((v) => asStrictHost((schema.items ?? {}) as JsonSchema, v));
  if (!isObject(value) || isFreeMap(schema)) return value;
  const declared = (schema.properties ?? {}) as Record<string, JsonSchema>;
  const order = Object.keys(declared);
  let last = -1;
  return Object.fromEntries(
    Object.entries(value).flatMap(([key, v]) => {
      const at = order.indexOf(key);
      if (at <= last) return [];
      last = at;
      return [[key, asStrictHost(declared[key] ?? {}, v)]];
    }),
  );
}

/** `value` as an object that notes in `missing` each field read from it that its schema doesn't declare. */
function watched(given: JsonSchema, value: unknown, missing: Set<string>, path: string): unknown {
  if (typeof value !== "object" || value === null) return value;
  const schema = memberFor(given, value);
  if (isFreeMap(schema)) return value;
  return new Proxy(value, {
    get(target, key) {
      const v = Reflect.get(target, key);
      if (typeof key === "symbol") return v;
      if (Array.isArray(target))
        return /^\d+$/.test(key) ? watched((schema.items ?? {}) as JsonSchema, v, missing, `${path}[]`) : v;
      const field = (schema.properties as Record<string, JsonSchema> | undefined)?.[key];
      if (!field) missing.add(`${path}.${key}`);
      return watched(field ?? {}, v, missing, `${path}.${key}`);
    },
  });
}

const delta = { text: "+12%", up: true };
const custom = (spec: Omit<CustomWidgetSpec, "kind">): CustomWidgetSpec => ({ kind: "custom", ...spec });
const data = {
  days: 12,
  until: "2027-03-01T09:00:00Z",
  chosen: "Ana",
  names: ["Ana", "Bia"],
  todo: [{ text: "Tests", done: false, who: "Ana" }],
};

/** Every kind with every field it has. */
const FULL: { [K in Exclude<WidgetKind, "custom">]: [Required<Extract<WidgetSpec, { kind: K }>>] } & {
  custom: CustomWidgetSpec[];
} = {
  kpi: [
    {
      kind: "kpi",
      value: 18420,
      prefix: "$",
      suffix: "%",
      delta,
      note: "vs. yesterday",
      spark: [1, 2],
      sparkLabels: ["Mon", "Tue"],
    },
  ],
  goal: [{ kind: "goal", pct: 62, line: "248 of 400", note: "On pace" }],
  bars: [{ kind: "bars", labels: ["A", "B"], values: [1, 2], unit: "runs", note: "B leads", alertIndex: 1 }],
  line: [{ kind: "line", labels: ["A", "B"], values: [1, 2], unit: "ms", note: "Up" }],
  list: [{ kind: "list", rows: [{ text: "Order 12", meta: "2 h ago", tone: "warn" }] }],
  text: [{ kind: "text", items: ["All quiet."] }],
  stats: [
    {
      kind: "stats",
      items: [
        { label: "Visits", value: 5, prefix: "$", suffix: "%", delta, spark: [1, 2] },
        { label: "Sales", value: 2 },
      ],
      note: "Since Monday",
    },
  ],
  rank: [{ kind: "rank", rows: [{ label: "Search", value: 9, delta }], unit: "visits", note: "Search leads" }],
  days: [{ kind: "days", end: "2027-01-01", values: [1, 2], unit: "orders", note: "Two days" }],
  status: [
    { kind: "status", rows: [{ label: "API", state: "warn", value: "slow", checks: [1, 0.5] }], note: "One is slow" },
  ],
  funnel: [
    {
      kind: "funnel",
      steps: [
        { label: "Visited", value: 9 },
        { label: "Paid", value: 2 },
      ],
      note: "Most leave",
    },
  ],
  share: [
    {
      kind: "share",
      parts: [
        { label: "Team", value: 4 },
        { label: "Free", value: 6 },
      ],
      unit: "%",
      note: "Free leads",
    },
  ],
  custom: [
    custom({
      parts: [
        { type: "number", value: 12, prefix: "$", unit: "days" },
        { type: "word", text: "Ana" },
        { type: "caption", text: "Record: {days} days" },
        { type: "countdown", to: "2027-03-01T09:00:00Z", done: "Now" },
        { type: "progress", value: 7, max: 10 },
        { type: "bars", values: [1, 2], labels: ["A", "B"] },
        { type: "line", values: [1, 2] },
        { type: "dots", values: [1, 0], columns: 2 },
      ],
      buttons: [
        { label: "Open", primary: true, action: { open: "https://example.com/" } },
        { label: "Tasks", action: { go: "tasks" } },
      ],
      data,
      note: "Going well",
    }),
    custom({
      parts: [
        { type: "list", rows: [{ text: "Order 12", meta: "late", tone: "warn" }] },
        { type: "people", names: ["Ana"], caption: "On call" },
        { type: "stars", value: 4 },
        { type: "tape" },
      ],
      buttons: [
        { label: "Ask", action: { ask: "@nina", text: "What changed?" } },
        { label: "Reset", action: { set: { days: 0 } } },
      ],
      data,
    }),
    custom({
      parts: [
        { type: "number", key: "days" },
        { type: "word", key: "chosen" },
        { type: "countdown", key: "until" },
        { type: "progress", key: "days" },
        { type: "checklist", key: "todo" },
        { type: "people", key: "names" },
        { type: "stars", key: "days" },
      ],
      buttons: [
        { label: "One more", action: { add: { days: 1 } } },
        { label: "Pick", action: { pick: "names", into: "chosen" } },
      ],
      data,
    }),
  ],
};

const named = (tools: readonly ToolDefinition[], name: string) => {
  const tool = tools.find((t) => t.name === name);
  if (!tool) throw new Error(`no ${name}`);
  return tool;
};
const nobody = {} as ToolContext;
const dashboards = createDashboardToolSource({} as never);
/** The run of a widget's own update, which lists `update_widget` alone. */
const widgetRun = {
  orgId: "org",
  triggerMessageId: "message",
  background: true,
  db: {
    select: () => ({
      from: () => ({
        where: async () => [
          {
            meta: {
              routineBrief: {
                routineId: "routine",
                routineRunId: "run",
                deliverTo: { channelId: "channel" },
                widget: { widgetId: "widget", dashboardId: "board" },
              },
            },
          },
        ],
      }),
    }),
  },
} as unknown as ToolContext;
const createWidget = named(await dashboards.tools(nobody), "create_widget").inputSchema;
const updateWidget = named(await dashboards.tools(widgetRun), "update_widget").inputSchema;
const field = (schema: JsonSchema, name: string) => (schema.properties as Record<string, JsonSchema>)[name] ?? {};

for (const [kind, specs] of Object.entries(FULL)) {
  test(`a ${kind} widget can be written whole by a host that holds the model to the schema`, () => {
    for (const data of [field(createWidget, "data"), field(updateWidget, "data")]) {
      for (const spec of specs) {
        expect(validateWidgetSpec(asStrictHost(data, spec))).toEqual({ ok: true, spec });
        const missing = new Set<string>();
        expect(validateWidgetSpec(watched(data, spec, missing, kind)).ok).toBe(true);
        expect([...missing]).toEqual([]);
      }
    }
  });
}

test("a widget's data is one plain object, and an `anyOf` inside it stands alone", () => {
  // Hosts read a parameter's own `type` to turn its text into JSON, and some providers refuse a field beside an `anyOf`.
  const data = field(createWidget, "data");
  expect(data).toMatchObject({ type: "object", required: ["kind"] });
  expect(data.anyOf).toBeUndefined();
  const alone = (v: unknown): boolean =>
    typeof v !== "object" ||
    v === null ||
    ((!("anyOf" in v) || Object.keys(v).length === 1) && Object.values(v).every(alone));
  expect(alone(data)).toBe(true);
});

test("find_tools shows create_widget's input whole", () => {
  // As an agent that always asks sees it, with the `why` its card shows.
  expect(compactSchema(withWhy(createWidget), WHOLE_SCHEMA_CHARS)).not.toEndWith("…");
});

test("update_widget's input is small enough for the Codex CLI to pass on whole", () => {
  // Over 5,000 bytes it drops every description, then empties deep objects (`json_schema/compaction.rs`).
  expect(Buffer.byteLength(JSON.stringify(toBrainSchema(updateWidget)))).toBeLessThan(5_000);
});

test("a tool that carries another's input, or a free map, leaves it open", async () => {
  const many: ToolDefinition[] = Array.from({ length: 60 }, (_, i) => ({
    name: `shop_get_${i}`,
    description: "Reads the shop",
    inputSchema: { type: "object", properties: {} },
    scope: "custom:read",
    connectionId: "0b5c7f3e-1d2a-4c8b-9e6f-2a7d4c1b9e00",
    connectorLabel: "Shop",
    execute: async () => ({ content: "" }),
  }));
  const held = many.slice(0, 3).map((t) => ({ ...t, connectionId: undefined, scope: "wiki:read" }));
  const big = presentTools(many).find((t) => t.name.endsWith("_use_tool"));
  const onDemand = presentTools(held, undefined, []).find((t) => t.name === "use_tool");
  const inside = { kind: { a: [1] } };
  for (const [schema, name] of [
    [big?.inputSchema, "arguments"],
    [onDemand?.inputSchema, "arguments"],
    [named(await createScheduleToolSource({} as never).tools(nobody), "schedule_action").inputSchema, "arguments"],
    [workspaceActionTool({} as never).inputSchema, "input"],
    [named(await createBlockToolSource({} as never).tools(nobody), "show_block").inputSchema, "spec"],
    [metaAds.tools.update?.input, "fields"],
    [metaAds.tools.create_ad_set?.input, "targeting"],
    [metaAds.tools.create_ad?.input, "creative"],
  ] as [JsonSchema, string][])
    expect(asStrictHost(field(schema, name), inside)).toEqual(inside);
});

test("request_secret can be called again with the words its answer asks for", () => {
  for (const browserOnly of [true, false]) {
    const { inputSchema } = requestSecretTool({
      scope: "browser:use",
      browserOnly,
      onComputer: async () => null as never,
    });
    const again = { purpose: "Read issues", person_said: "use this token" };
    expect(asStrictHost(inputSchema, again)).toEqual(again);
  }
});
