/**
 * A cell's colors as drawn (ADR 0198), the same in every app: they are chosen on one theme's page and read on the
 * other's too, so a fill is softened in the dark one and words and borders never vanish on what is behind them.
 */
import { colorChannels, contrastRatio, readableOn, relativeLuminance } from "../colors";

/** The page the cells are drawn on, and the app's own inks there. */
export interface CellTheme {
  dark: boolean;
  /** The ground of a cell with no fill. */
  cell: string;
  ink: string;
  danger: string;
}

/** How much of a fill stays in the dark theme, over the page: as chosen it would glare. */
const FILL_IN_DARK = 0.55;
/** Under this contrast words are as good as gone: the color they were given gives way. */
const WORDS_LOST = 1.6;
/** The inks for words on a fill, whichever stands out more. */
const ON_FILL = ["#151514", "#f4f4f1"];
/** A border darker than this would vanish on the dark theme's cells. */
const NEAR_BLACK = 0.05;

/** A cell's fill as drawn. */
export function cellFill(fill: string, theme: CellTheme): string {
  const chosen = colorChannels(fill);
  const page = colorChannels(theme.cell);
  if (!theme.dark || !chosen || !page) return fill;
  const mixed = [0, 1, 2].map((i) =>
    Math.round((chosen[i] as number) * FILL_IN_DARK + (page[i] as number) * (1 - FILL_IN_DARK)),
  );
  return `#${mixed.map((v) => v.toString(16).padStart(2, "0")).join("")}`;
}

/** What color a cell's words take: the one they were given (by the cell or its number format) where it reads there. */
export function cellInk(
  cell: { color?: string | undefined; fill?: string | undefined; error?: boolean | undefined },
  theme: CellTheme,
): string {
  if (cell.error) return theme.danger;
  const behind = cell.fill ? cellFill(cell.fill, theme) : theme.cell;
  if (cell.color && contrastRatio(cell.color, behind) >= WORDS_LOST) return cell.color;
  return cell.fill ? readableOn(behind, ON_FILL) : theme.ink;
}

/** What color a cell's border takes: with none said, or one that would vanish, the page's ink. */
export function cellLine(color: string | undefined, theme: CellTheme): string {
  if (!color || (theme.dark && (relativeLuminance(color) ?? 1) <= NEAR_BLACK)) return theme.ink;
  return color;
}
