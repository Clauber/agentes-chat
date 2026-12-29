/** The first `max` characters. Half of an emoji left at the end is text no database keeps. */
export const cut = (text: string, max: number) => text.slice(0, max).replace(/[\uD800-\uDBFF]$/, "");

/** A file's name, cut before the end that says what the file is. */
export function cutName(name: string, max: number) {
  const end = /\.\w{1,10}$/.exec(name)?.[0] ?? "";
  return name.length > max ? cut(name, max - end.length) + end : name;
}
