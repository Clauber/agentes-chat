/**
 * The scale of a view that stands in another scaled one, or holds one: across and down alone. React Native's `scale`
 * stretches the depth too, and in two such views one inside the other an iPhone draws words, lines and uneven corners
 * at one dot a point, not at its screen's three.
 */
export function flat(by: number) {
  "worklet";
  return [{ scaleX: by }, { scaleY: by }] as const;
}
