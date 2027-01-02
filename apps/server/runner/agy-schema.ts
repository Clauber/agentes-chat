import type { McpToolInfo } from "@agenteschat/adapters/machine-protocol";

type Schema = Record<string, unknown>;
const isSchema = (v: unknown): v is Schema => typeof v === "object" && v !== null && !Array.isArray(v);

/** The keywords whose value is one schema, a list of them, or schemas by name. Anything else isn't walked into. */
const ONE = ["items", "additionalProperties", "not", "contains", "propertyNames", "if", "then", "else"];
const LIST = ["anyOf", "oneOf", "allOf", "prefixItems", "items"];
const NAMED = ["properties", "patternProperties", "$defs", "definitions", "dependentSchemas"];

/** What limits a value of one type only: it goes with that type when a list of types becomes one schema each. */
const LIMITS: Record<string, readonly string[]> = {
  string: ["enum", "minLength", "maxLength", "pattern", "format"],
  number: ["minimum", "maximum", "exclusiveMinimum", "exclusiveMaximum", "multipleOf"],
  integer: ["minimum", "maximum", "exclusiveMinimum", "exclusiveMaximum", "multipleOf"],
  array: ["items", "prefixItems", "minItems", "maxItems", "uniqueItems", "contains"],
  object: [
    "properties",
    "required",
    "additionalProperties",
    "patternProperties",
    "propertyNames",
    "minProperties",
    "maxProperties",
  ],
};
const LIMITING = new Set(Object.values(LIMITS).flat());

const jsonType = (v: unknown) =>
  v === null ? "null" : Array.isArray(v) ? "array" : Number.isInteger(v) ? "integer" : typeof v;

/** The one type all of an enum's values have, whole numbers among others counting as numbers. */
function typeOfAll(values: readonly unknown[]): string | undefined {
  const types = new Set(values.map(jsonType));
  if (types.has("number")) types.delete("integer");
  return types.size === 1 ? [...types][0] : undefined;
}

/**
 * An `enum` of texts, or its values said in the description: Gemini takes an `enum` only on a text, and none with an
 * empty value. `null` among them is a type of its own, so it leaves the list for `type`.
 */
function plainEnum(schema: Schema): Schema {
  if (!Array.isArray(schema.enum)) return schema;
  const { enum: all, ...rest } = schema as Schema & { enum: unknown[] };
  const values = all.filter((v) => v !== null);
  const nullable = values.length < all.length;
  const given = Array.isArray(rest.type) ? rest.type : rest.type === undefined ? [] : [rest.type];
  const typed = given.filter((t) => t !== "null");
  const own = typed.length > 0 ? typed : [typeOfAll(values)].filter((t) => t !== undefined);
  // A type given without `null` never took it, whatever the list says.
  const types = [...own, ...(nullable && (given.length === 0 || given.includes("null")) ? ["null"] : [])];
  const type = types.length > 1 ? { type: types } : types.length === 1 ? { type: types[0] } : {};
  if (values.length === 0) return { ...rest, ...type };
  if (own.length === 1 && own[0] === "string" && values.every((v) => typeof v === "string" && v !== ""))
    return { ...rest, ...type, enum: values };
  const said = typeof rest.description === "string" ? rest.description.trim() : "";
  const one = `One of: ${values.map((v) => JSON.stringify(v)).join(", ")}.`;
  return { ...rest, ...type, description: said ? `${said}${/[.!?:]$/.test(said) ? "" : "."} ${one}` : one };
}

/** `type: ["string", "null"]` as `anyOf`, a schema for each type with what limits it. */
function oneTypeEach(schema: Schema): Schema {
  if (!Array.isArray(schema.type)) return schema;
  const { type, ...rest } = schema as Schema & { type: unknown[] };
  if (type.length === 1) return { ...rest, type: type[0] };
  // Already a choice of its own: two can't be one list, so it stays as its author wrote it.
  if (type.length === 0 || rest.anyOf !== undefined) return schema;
  const common = Object.fromEntries(Object.entries(rest).filter(([key]) => !LIMITING.has(key)));
  const limits = (t: unknown) => (LIMITS[String(t)] ?? []).filter((key) => key in rest).map((key) => [key, rest[key]]);
  return { ...common, anyOf: type.map((t) => ({ type: t, ...Object.fromEntries(limits(t)) })) };
}

/**
 * A tool's schema in the words the Gemini API takes, meaning the same. It refuses the whole request, with every other
 * tool in it, for one field it can't read (`INVALID_ARGUMENT`: `enum: only allowed for STRING type`), so one number
 * with a list of values in one connected app's tool is enough to keep the agent from answering anything. What it may
 * not take and this writes another way: an `enum` of anything but texts, an empty text or `null` in one, and a list of
 * types.
 */
export function geminiSchema(schema: unknown): unknown {
  if (!isSchema(schema)) return schema;
  const out: Schema = { ...schema };
  for (const key of ONE) if (isSchema(out[key])) out[key] = geminiSchema(out[key]);
  for (const key of LIST) {
    const list = out[key];
    if (Array.isArray(list)) out[key] = list.map(geminiSchema);
  }
  for (const key of NAMED) {
    const named = out[key];
    if (isSchema(named))
      out[key] = Object.fromEntries(Object.entries(named).map(([name, inner]) => [name, geminiSchema(inner)]));
  }
  return oneTypeEach(plainEnum(out));
}

/** `tool` as the Antigravity CLI lists it: it hands our schemas to the Gemini API as they come. */
export const forGemini = (tool: McpToolInfo): McpToolInfo => ({
  ...tool,
  inputSchema: geminiSchema(tool.inputSchema) as McpToolInfo["inputSchema"],
});

/** The Antigravity CLI, by the name it says in `initialize` (`antigravity-client`, 1.5.14). */
export const isAgyClient = (clientInfo: unknown) =>
  isSchema(clientInfo) && typeof clientInfo.name === "string" && /^antigravity/i.test(clientInfo.name);
