import { Button } from "@agenteschat/ui";
import { useEffect } from "react";
import { useTranslation } from "react-i18next";
import { useHeaderSearch, useHeaderSearchNow } from "@/hooks/useWorkspaceSearch";

export function HeaderSearch({ channelId, inMenu = false }: { channelId: string; inMenu?: boolean }) {
  const { t } = useTranslation();
  const searchNow = useHeaderSearchNow();
  const ws = useHeaderSearch();
  const place = ws?.placeOf(channelId);
  const find = () => {
    const current = searchNow();
    if (!current || !place) return;
    current.setMode("search");
    current.setChips([{ op: "in", place }, ...current.chips.filter((c) => c.op !== "in")]);
    current.field.current?.focus();
  };
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.defaultPrevented || e.shiftKey || e.altKey || !(e.metaKey || e.ctrlKey) || e.key.toLowerCase() !== "f")
        return;
      if (document.querySelector('[role="dialog"]')) return;
      const target = e.target instanceof Element ? e.target : document.activeElement;
      if (target?.closest(".cm-editor, .monaco-editor, [data-native-find]")) return;
      e.preventDefault();
      find();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  });
  if (!ws || inMenu) return null;
  return (
    <Button
      variant="ghost"
      iconOnly
      icon="search"
      className="channel__icon channel__search-icon"
      aria-label={t("searchPage.searchHere")}
      onClick={find}
    />
  );
}
