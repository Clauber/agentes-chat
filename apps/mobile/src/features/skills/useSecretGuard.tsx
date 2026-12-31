import { findSecret, readAfterRemoval, withoutSecret } from "@agenteschat/client/lib/api-key-text";
import { useCallback, useRef } from "react";
import { router } from "@/ui/navigation";
import { handKeyToConnectAi } from "../ai/connect-flow";
import { openConnectAi } from "../ai/NoAiCard";
import { KeyGuardSheet } from "../chat/KeyGuardSheet";
import { handKeyToVault } from "../chat/key-guard";
import { useSheet } from "../shared/SheetHost";
import { vaultHref } from "../vault/logic";

interface Guarded {
  /** What it was written from: a password there can come back in the text with no name before it. */
  told?: string;
  /** What everyone who opens the skill reads already: not asked about again. */
  saved?: string;
  /** Nothing more to ask about. */
  save: () => void;
  /**
   * The one asked about is to go: `out` takes it out of each text, which stays unsaved. `leaves`: the person is on the
   * way to where the key is kept, and the sheet closes.
   */
  onRemove: (out: (text: string) => string, leaves: boolean) => void;
}

/**
 * Before a skill's text is saved (the web's `useSkillSecretGuard`): each key or password in it is asked about, one at a
 * time, and nothing is saved until the person chooses. In a tray, the question is its next page.
 */
export function useSecretGuard() {
  const sheet = useSheet();
  const kept = useRef<string[]>([]);
  const guard = useCallback(
    (text: string, how: Guarded) => {
      const { told = "", saved = "", save, onRemove } = how;
      const found = findSecret(text, { told, saved, kept: kept.current });
      if (!found) return save();
      sheet.push(
        <KeyGuardSheet
          skill
          found={found}
          onPick={(choice) => {
            if (choice === "send") {
              kept.current.push(found.key);
              sheet.back();
              return guard(text, how);
            }
            kept.current.push(...readAfterRemoval(text, found));
            onRemove((from) => withoutSecret(from, found), choice !== "remove");
            if (choice === "remove") return sheet.back();
            sheet.close(() => {
              if (choice === "vault") {
                handKeyToVault(found);
                router.push(vaultHref.create("personal") as never);
              } else {
                handKeyToConnectAi(found.key);
                openConnectAi({ intent: "api_key" });
              }
            });
          }}
        />,
      );
    },
    [sheet],
  );
  return guard;
}
