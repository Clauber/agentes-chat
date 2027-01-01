import { type ReactNode, useMemo } from "react";
import { GestureDetector } from "react-native-gesture-handler";
import { StartPullContext } from "@/ui/start-pull";
import { type MenuControl, useMenu } from "./control";
import { shelfPull, usePull } from "./usePull";

/** A place's frame (`LargeTitleScreen`'s `frame`): the screen inside the pull that uncovers the menu under it. */
export function useMenuFrame(): ((screen: ReactNode) => ReactNode) | undefined {
  const menu = useMenu();
  return useMemo(() => (menu ? (screen: ReactNode) => <Pull menu={menu}>{screen}</Pull> : undefined), [menu]);
}

function Pull({ menu, children }: { menu: MenuControl; children: ReactNode }) {
  const pan = usePull(menu, { opening: true, enabled: true });
  const onShelves = useMemo(() => shelfPull(menu), [menu]);
  return (
    <GestureDetector gesture={pan}>
      <StartPullContext value={onShelves}>{children}</StartPullContext>
    </GestureDetector>
  );
}
