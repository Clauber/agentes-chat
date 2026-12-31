/**
 * The full-width punctuation that ends an address written in a text, for inside a pattern's `[…]`. Chinese and Japanese
 * put no space after a link (`https://example.com/a，然后`), so without it the address takes the rest of the sentence.
 * Letters of any script stay in an address typed raw (`https://example.com/文档`), and so do these marks when they are
 * percent-encoded.
 */
export const LINK_END = "、。〈-】〔-〛！（），．：；？［］｛｝｡-､";

/** A bare address among words, as a pattern's source, for a reader that skips it or takes it out. */
export const BARE_LINK = `https?:\\/\\/[^\\s${LINK_END}]+`;
