import { type ReactNode, useMemo, useState } from "react";
import "./render";

const { BottomBar } = await import("../src/features/tabs/BottomBar");
const { barParts, barRoom } = await import("../src/features/tabs/bar");
const { BarContext, createBarControl } = await import("../src/features/tabs/control");
const { useBarMotion } = await import("../src/features/tabs/use-bar-motion");
const { TabFoot } = await import("../src/ui/tab-foot");

/** What the bar holds and what moves it. */
export interface Foot {
  control: ReturnType<typeof createBarControl>;
  motion: ReturnType<typeof useBarMotion>;
}

/**
 * The bar at a place's foot, as the tabs hold it, over Conversas at first, on a phone with this inset under it. `held`
 * is given what the bar holds.
 */
export function AtFoot({ children, inset = 34, held }: { children?: ReactNode; inset?: number; held?: Partial<Foot> }) {
  const parts = useMemo(() => barParts("ios", inset), [inset]);
  const [control] = useState(() => {
    const made = createBarControl();
    made.arrive("chats");
    return made;
  });
  const motion = useBarMotion(control, parts, false);
  if (held) Object.assign(held, { control, motion });
  return (
    <BarContext.Provider value={control}>
      <TabFoot.Provider value={{ height: barRoom("ios", inset, parts), bar: motion.foot }}>
        {children}
        <BottomBar control={control} motion={motion} parts={parts} glass={false} chats={0} waiting={0} />
      </TabFoot.Provider>
    </BarContext.Provider>
  );
}
