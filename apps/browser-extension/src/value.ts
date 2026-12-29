/** Numbers as pages write them: `R$ 3.100,50`, `$1,299.00`, `1 234,5 kg`, `12%`. */
export interface Amount {
  value: number;
  /** The digits as written, to write another number the same way. */
  text: string;
  /** What separates its decimals, and how many it shows. */
  point: "," | "." | "";
  places: number;
}

const NUMBER = /\d(?:[\d.,'’]|[\s\u00a0\u202f](?=\d{3}(?!\d)))*/;

/** The first number in a text. One mark followed by three digits groups thousands, unless nothing stands before it. */
export function amountIn(text: string): Amount | null {
  const found = NUMBER.exec(text)?.[0].replace(/[.,'’]+$/, "");
  if (!found) return null;
  const last = Math.max(found.lastIndexOf(","), found.lastIndexOf("."));
  const mark = last < 0 ? "" : (found[last] as "," | ".");
  const after = found.slice(last + 1);
  const groups = !mark || found.split(mark).length > 2 || (/^\d{3}$/.test(after) && !/^0?$/.test(found.slice(0, last)));
  const both = found.includes(",") && found.includes(".");
  const point = mark && (!groups || (both && found.split(mark).length === 2)) ? mark : "";
  const places = point ? after.length : 0;
  const whole = (point ? found.slice(0, last) : found).replace(/\D/g, "");
  const minus = /[-−]\s?$/.test(text.slice(0, text.indexOf(found)).replace(/[^\d\s−-]+\s*$/, "")) ? -1 : 1;
  const value = minus * Number(point ? `${whole}.${after}` : whole);
  return Number.isFinite(value) ? { value, text: found, point, places } : null;
}

/** Another number, written as the one in `like` is. */
export function written(value: number, like: Amount) {
  const [whole = "0", part] = Math.abs(value).toFixed(like.places).split(".");
  // Its own thousands mark when it shows one, else the usual partner of its decimal mark.
  const used = like.text.slice(0, like.point ? like.text.lastIndexOf(like.point) : undefined).match(/\D/)?.[0];
  const mark = used ?? (like.point === "," ? "." : like.point === "." ? "," : "");
  const grouped = whole.length > 3 && mark ? whole.replace(/\B(?=(\d{3})+$)/g, mark) : whole;
  return `${value < 0 ? "-" : ""}${grouped}${part ? `${like.point}${part}` : ""}`;
}

/** A round number a little below or above, to start from: 3,10 gives 2,90 and 3,30. */
export function nearby(value: number, to: "below" | "above", places: number) {
  const side = to === "below" ? -1 : 1;
  const near = value + side * Math.abs(value) * 0.06;
  const size = near ? 10 ** Math.max(-places, Math.floor(Math.log10(Math.abs(near))) - 1) : 10 ** -places;
  const round = Math.round(near / size) * size;
  const moved = side * (round - value) > 0 ? round : value + side * size;
  return Number(moved.toFixed(places));
}

export type When = { kind: "change" } | { kind: "below" | "above"; value: number };

const same = (a: string, b: string) => a.replace(/\s+/g, " ").trim() === b.replace(/\s+/g, " ").trim();
/** Whether what the page shows now is news. */
export function reached(when: When, was: string, now: string) {
  if (when.kind === "change") return !same(was, now);
  const amount = amountIn(now);
  return !!amount && (when.kind === "below" ? amount.value <= when.value : amount.value >= when.value);
}
/** Money by its sign or code. */
export const isPrice = (text: string) => !!amountIn(text) && /[$€£¥₹₽₩]|\b(BRL|USD|EUR|GBP|ARS|CLP|MXN)\b/.test(text);
