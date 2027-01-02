import { expect, test } from "bun:test";
import { geminiSchema, isAgyClient } from "../../runner/agy-schema";

const field = (schema: Record<string, unknown>) => {
  const out = geminiSchema({ type: "object", properties: { field: schema } }) as {
    properties: { field: Record<string, unknown> };
  };
  return out.properties.field;
};

test("an enum of texts stays, with its type said", () => {
  const enumOf = { type: "string", enum: ["day", "week"], description: "How wide." };
  expect(field(enumOf)).toEqual(enumOf);
  expect(field({ enum: ["day", "week"] })).toEqual({ type: "string", enum: ["day", "week"] });
});

test("an enum Gemini refuses is said in the description instead, the field's type kept", () => {
  expect(field({ type: "integer", enum: [1, 2, 3], description: "Days back" })).toEqual({
    type: "integer",
    description: "Days back. One of: 1, 2, 3.",
  });
  expect(field({ enum: [0.5, 1], default: 1 })).toEqual({ type: "number", default: 1, description: "One of: 0.5, 1." });
  expect(field({ enum: [true] })).toEqual({ type: "boolean", description: "One of: true." });
  expect(field({ type: "string", enum: ["", "asc"], description: "Order." })).toEqual({
    type: "string",
    description: 'Order. One of: "", "asc".',
  });
  // Of more than one type: no type is made up.
  expect(field({ enum: ["auto", 1] })).toEqual({ description: 'One of: "auto", 1.' });
  expect(field({ type: "string", enum: [] })).toEqual({ type: "string" });
});

test("a field that also takes null is a choice of two, each with its own limits", () => {
  const either = { description: "The color.", anyOf: [{ type: "string", enum: ["red", "blue"] }, { type: "null" }] };
  expect(field({ type: ["string", "null"], enum: ["red", "blue", null], description: "The color." })).toEqual(either);
  expect(field({ enum: ["red", "blue", null], description: "The color." })).toEqual(either);
  expect(field({ type: ["integer", "null"], enum: [1, 2, null] })).toEqual({
    description: "One of: 1, 2.",
    anyOf: [{ type: "integer" }, { type: "null" }],
  });
  expect(field({ type: ["string", "number", "null"], maxLength: 9, minimum: 0, default: null })).toEqual({
    default: null,
    anyOf: [{ type: "string", maxLength: 9 }, { type: "number", minimum: 0 }, { type: "null" }],
  });
  expect(field({ type: ["string"], maxLength: 9 })).toEqual({ type: "string", maxLength: 9 });
  // Its type never took null, whatever its list says.
  expect(field({ type: "string", enum: ["red", null] })).toEqual({ type: "string", enum: ["red"] });
});

test("it reaches every schema inside one, and nothing that only looks like one", () => {
  const level = { type: "integer", enum: [1, 2] };
  const plain = { type: "integer", description: "One of: 1, 2." };
  expect(
    geminiSchema({
      type: "object",
      properties: {
        // A field named as a keyword is a field.
        enum: { type: "array", items: level },
        type: { anyOf: [level, { type: "string" }] },
        pair: { type: "array", prefixItems: [level, level] },
        ref: { $ref: "#/$defs/level" },
      },
      additionalProperties: level,
      $defs: { level },
      required: ["enum"],
      default: { enum: [1, 2] },
    }),
  ).toEqual({
    type: "object",
    properties: {
      enum: { type: "array", items: plain },
      type: { anyOf: [plain, { type: "string" }] },
      pair: { type: "array", prefixItems: [plain, plain] },
      ref: { $ref: "#/$defs/level" },
    },
    additionalProperties: plain,
    $defs: { level: plain },
    required: ["enum"],
    default: { enum: [1, 2] },
  });
  expect(geminiSchema({ type: "object", additionalProperties: false })).toEqual({
    type: "object",
    additionalProperties: false,
  });
  expect(geminiSchema({})).toEqual({});
});

test("the schema it was given is left as it was", () => {
  const given = { type: "object", properties: { days: { type: ["integer", "null"], enum: [1, 2, null] } } };
  const before = structuredClone(given);
  geminiSchema(given);
  expect(given).toEqual(before);
});

test("only the Antigravity CLI is told apart by its name", () => {
  expect(isAgyClient({ name: "antigravity-client", version: "v1.0.0" })).toBe(true);
  for (const other of [{ name: "claude-code" }, { name: 1 }, null, undefined, "antigravity"])
    expect(isAgyClient(other)).toBe(false);
});
