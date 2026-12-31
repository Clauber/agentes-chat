/*
 * Someone else's words inside a prompt about a skill (ADR 0348 §3). It imports nothing: the prompts that say `AS_DATA`
 * are built as their modules load, and those import each other.
 */

/** The tags the prompts about a skill are made of. */
const TAGS =
  /[<＜﹤](?=[\s/]{0,40}(?:change|tried|skill|agents|asked|requests?|before|after|finding|found|instructions)\b)/gi;
/** Characters that take no room, which would split a tag's name; a joiner between other letters is part of a word. */
const NO_ROOM = /[\u00AD\u200B\u2060\uFEFF]|(?<=[!-~])[\u200C\u200D](?=[!-~])/g;

/**
 * Someone else's words inside one of those prompts (ADR 0348 §3). They end no block of ours and open none: the bracket
 * of a tag that is ours is swapped for one that isn't, and nothing is left out, so what the agents would follow is
 * what is read.
 */
export const asData = (text: string) => text.replace(NO_ROOM, "").replace(TAGS, "‹");
/** Said with every such block, so a tag its text shows as an example isn't taken for a slip of its author's. */
export const AS_DATA = "A `‹` in it is only how it is shown to you: read it as `<`, never as something odd to fix.";
