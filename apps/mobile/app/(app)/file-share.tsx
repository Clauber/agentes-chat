import { useLocalSearchParams } from "expo-router";
import { FileShareSheet } from "@/features/files/ShareSheet";
import { isSafeId } from "@/features/shared/logic";
import { LandOn } from "@/ui/navigation";

/**
 * Compartilhar a file (`?id=`), in a tray over the file or the Drive (presentation set in `_layout`); none: the Drive
 * tab, gone back down to (never a second copy of the tabs).
 */
export default function FileShareRoute() {
  const { id } = useLocalSearchParams<{ id?: string }>();
  if (!isSafeId(id)) return <LandOn href="/drive" />;
  return <FileShareSheet id={id} />;
}
