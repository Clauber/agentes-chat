import { IsFocusedContext } from "expo-router/build/react-navigation/core/useIsFocused";
import { NavigationContext } from "expo-router/react-navigation";
import { type ComponentProps, type ReactNode, useEffect, useMemo, useRef } from "react";
import { useListInSight } from "./store";

type Navigation = NonNullable<ComponentProps<typeof NavigationContext.Provider>["value"]>;
type Hear = () => void;

/** What the router's navigation is asked here: the events it names a screen's focus by, and any other's as they are. */
interface Heard {
  isFocused(): boolean;
  addListener(event: string, hear: Hear): () => void;
}

/**
 * The places beside the page they opened (ADR 0212). The router has one screen in front at a time, the page, and tells
 * the places under it that they aren't on screen: their lists stopped asking for news, their faces stood still. In a
 * column they are in sight, so here they are focused for as long as the list is, and hear it come and go as focus.
 */
export function ListFocus({ navigation, children }: { navigation: object; children: ReactNode }) {
  const inSight = useListInSight();
  const now = useRef(inSight);
  now.current = inSight;
  const hears = useRef<Record<"focus" | "blur", Set<Hear>>>({ focus: new Set(), blur: new Set() });
  const own = useMemo(() => {
    const router = navigation as Heard;
    return {
      ...router,
      isFocused: () => now.current,
      addListener(event: string, hear: Hear) {
        if (event !== "focus" && event !== "blur") return router.addListener(event, hear);
        const set = hears.current[event];
        set.add(hear);
        return () => void set.delete(hear);
      },
    } as unknown as Navigation;
  }, [navigation]);
  const told = useRef(inSight);
  useEffect(() => {
    if (told.current === inSight) return;
    told.current = inSight;
    for (const hear of [...hears.current[inSight ? "focus" : "blur"]]) hear();
  }, [inSight]);
  return (
    <NavigationContext.Provider value={own}>
      <IsFocusedContext.Provider value={inSight}>{children}</IsFocusedContext.Provider>
    </NavigationContext.Provider>
  );
}
