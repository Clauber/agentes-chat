import { CUSTOM_PART_TYPES, type CustomListRow } from "@agenteschat/ui/widgets/custom";
import {
  type CustomAction,
  type CustomButton,
  type CustomPart,
  type ListTone,
  type StatusState,
  WIDGET_KINDS,
  type WidgetDelta,
  type WidgetKind,
  type WidgetSpec,
} from "@agenteschat/ui/widgets/spec";
import type { JsonSchema } from "../tools/json-schema";

/*
 * A widget's `data` as the tools declare it. A model host may hold a call to the declared fields, so every field any
 * kind reads is here, in one flat object: hosts read a field's own `type` to turn its text into JSON, and some
 * providers refuse a schema with anything beside an `anyOf`. Which fields go together is the kinds' manual
 * (`refresh-context.ts`) to say, and whether a value is right `validateWidgetSpec`'s, which takes more than these types.
 */

type Kind<K extends WidgetKind> = Extract<WidgetSpec, { kind: K }>;
type KeysOf<T> = T extends unknown ? keyof T : never;

/** An object with every field of `T` (of every member, when it is a union): one left out doesn't compile. */
const fieldsOf = <T extends object>(
  properties: Record<KeysOf<T>, JsonSchema>,
  rest: { required?: KeysOf<T>[]; additionalProperties?: true } = {},
): JsonSchema => ({ type: "object", properties, ...rest });
/** Every word of `T`: one left out doesn't compile. */
const wordOf = <T extends string>(words: Record<T, true>): JsonSchema => ({ type: "string", enum: Object.keys(words) });
const listOf = (items: JsonSchema): JsonSchema => ({ type: "array", items });
const either = (...anyOf: JsonSchema[]): JsonSchema => ({ anyOf });
const TEXT: JsonSchema = { type: "string" };
const NUMBER: JsonSchema = { type: "number" };
const BOOLEAN: JsonSchema = { type: "boolean" };
/** Named values under keys the agent picks. */
const OPEN: JsonSchema = { type: "object", additionalProperties: true };

const TONE = wordOf<ListTone>({ ok: true, warn: true });
const DELTA = fieldsOf<WidgetDelta>({ text: TEXT, up: BOOLEAN });

/** In one order every kind's example in the manual follows: such a host also writes the fields in the order declared. */
export const WIDGET_DATA_FIELDS = fieldsOf<WidgetSpec>(
  {
    kind: { type: "string", enum: [...WIDGET_KINDS] },
    value: NUMBER,
    prefix: TEXT,
    suffix: TEXT,
    delta: DELTA,
    pct: NUMBER,
    line: TEXT,
    end: TEXT,
    labels: listOf(TEXT),
    values: listOf(NUMBER),
    rows: listOf(
      fieldsOf<Kind<"list" | "rank" | "status">["rows"][number]>(
        {
          text: TEXT,
          meta: TEXT,
          tone: TONE,
          label: TEXT,
          state: wordOf<StatusState>({ ok: true, warn: true, down: true }),
          value: either(NUMBER, TEXT),
          delta: DELTA,
          checks: listOf(NUMBER),
        },
        { additionalProperties: true },
      ),
    ),
    items: listOf(
      either(
        TEXT,
        fieldsOf<Kind<"stats">["items"][number]>(
          { label: TEXT, value: NUMBER, prefix: TEXT, suffix: TEXT, delta: DELTA, spark: listOf(NUMBER) },
          { additionalProperties: true },
        ),
      ),
    ),
    steps: listOf(fieldsOf<Kind<"funnel">["steps"][number]>({ label: TEXT, value: NUMBER })),
    parts: listOf(
      fieldsOf<Kind<"share">["parts"][number] | CustomPart>(
        {
          label: TEXT,
          type: { type: "string", enum: [...CUSTOM_PART_TYPES] },
          value: NUMBER,
          key: TEXT,
          text: TEXT,
          to: TEXT,
          names: listOf(TEXT),
          prefix: TEXT,
          unit: TEXT,
          done: TEXT,
          max: NUMBER,
          values: listOf(NUMBER),
          labels: listOf(TEXT),
          columns: NUMBER,
          rows: listOf(fieldsOf<CustomListRow>({ text: TEXT, meta: TEXT, tone: TONE })),
          caption: TEXT,
        },
        { additionalProperties: true },
      ),
    ),
    unit: TEXT,
    buttons: listOf(
      fieldsOf<CustomButton>({
        label: TEXT,
        primary: BOOLEAN,
        action: fieldsOf<CustomAction>({
          open: TEXT,
          go: TEXT,
          ask: TEXT,
          text: TEXT,
          set: OPEN,
          add: OPEN,
          pick: TEXT,
          into: TEXT,
        }),
      }),
    ),
    data: OPEN,
    note: TEXT,
    spark: listOf(NUMBER),
    sparkLabels: listOf(TEXT),
    alertIndex: NUMBER,
  },
  { required: ["kind"] },
);
