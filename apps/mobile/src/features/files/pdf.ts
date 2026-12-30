import type { PageDim } from "react-native-pdf-light";

/** Android downloads directly to the destination. An interrupted transfer can leave a non-empty prefix there. */
export function completePdf(bytes: number | null, expected: number): boolean {
  return bytes !== null && bytes > 0 && bytes === expected;
}

/** Empty or malformed documents need the same retry path as the native reader rejecting the file. */
export function readablePages(sizes: readonly PageDim[]): boolean {
  return (
    sizes.length > 0 &&
    sizes.every(({ width, height }) => Number.isFinite(width) && width > 0 && Number.isFinite(height) && height > 0)
  );
}
