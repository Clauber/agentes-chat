/**
 * What JSON text may hold that Postgres refuses in `jsonb`: an escaped NUL, half a surrogate pair. `JSON.stringify`
 * writes both as escapes, and leaves whole pairs as they are.
 */
const REFUSED = /\\u(?:0000|[Dd][89A-Fa-f])/;
/** Each escape whole, so that a backslash of the text's own is never taken for the start of one. */
const ESCAPES =
  /\\(?:u0000|(u[Dd][89ABab][\dA-Fa-f]{2}\\u[Dd][C-Fc-f][\dA-Fa-f]{2})|u[Dd][89A-Fa-f][\dA-Fa-f]{2}|([\s\S]))/g;

/** Whether `jsonb` refuses this JSON text (an escaped backslash before `u0000` counts too: a false alarm). */
export const refusedByJsonb = (json: string) => REFUSED.test(json);

/** JSON text that `jsonb` takes: what it refuses is the replacement character, all else is as it was. */
export const storableJson = (json: string) =>
  refusedByJsonb(json) ? json.replace(ESCAPES, (found, pair, other) => (pair || other ? found : "\\ufffd")) : json;

/** Text that a `text` column takes. Half a surrogate pair becomes the replacement character on its way out, in UTF-8. */
const storableText = (text: string) => text.replaceAll("\0", "\ufffd");

/** By a parameter's type in Postgres: json, jsonb; text, text[], varchar. */
const STORABLE = { 114: storableJson, 3802: storableJson, 25: storableText, 1009: storableText, 1043: storableText };

/**
 * A database client's `serializers`, made to never send text Postgres refuses: a command that printed a binary, a page
 * or a file with a NUL in it would otherwise fail the whole write, and with it an answer someone waits for. The NUL is
 * replaced, not dropped: dropped, two halves of a word that a check saw apart (a secret to hide, a name not allowed)
 * would be stored as one.
 *
 * Both drivers set the arrays' serializers once connected, and Drizzle the JSON ones: an accessor keeps what they set.
 */
export function storeAnyText(serializers: Record<number, (value: never) => unknown>) {
  for (const [type, storable] of Object.entries(STORABLE)) {
    let own: ((value: unknown) => unknown) | undefined = serializers[Number(type)] as never;
    const serialize = (value: unknown) => {
      const text = own ? own(value) : value;
      return typeof text === "string" ? storable(text) : own ? text : String(text);
    };
    Object.defineProperty(serializers, type, {
      configurable: true,
      enumerable: true,
      get: () => serialize,
      set: (given) => {
        own = given;
      },
    });
  }
}
