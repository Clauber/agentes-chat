/**
 * A view with nothing of its own to show, that holds others at places counted from its corner, outside its box. It is
 * one point large, never none. An iPhone gives a new view the native view of one that left, and what cut that one to
 * its uneven corners is taken off only a view that has a size: with none, all it holds would show through the old box.
 */
export const HOLDER = {
  position: "absolute",
  left: 0,
  top: 0,
  width: 1,
  height: 1,
  transformOrigin: "left top",
} as const;
