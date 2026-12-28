import { type FoundKey, withoutApiKeys } from "@agenteschat/client/lib/api-key-text";
import { useCallback } from "react";
import { router } from "@/ui/navigation";
import { handKeyToConnectAi } from "../ai/connect-flow";
import { openConnectAi } from "../ai/NoAiCard";
import type { SheetHost } from "../shared/SheetHost";
import { vaultHref } from "../vault/logic";
import { KeyGuardSheet } from "./KeyGuardSheet";
import { handKeyToVault } from "./key-guard";

/**
 * A key in what someone is about to say (`KeyGuardSheet`, the web's `KeyGuardDialog`): the field already let the words
 * go, so nothing is sent until the person picks, and they come back to it (`back`) unless they are sent as typed
 * (`send`).
 */
export function useKeyGuard(sheet: SheetHost) {
  return useCallback(
    (text: string, found: FoundKey, { back, send }: { back: (words: string) => void; send: () => void }) => {
      let picked = false;
      sheet.open(
        <KeyGuardSheet
          found={found}
          onPick={(choice) => {
            picked = true;
            sheet.close(() => {
              if (choice === "send") return send();
              back(withoutApiKeys(text));
              if (choice === "vault") {
                handKeyToVault(found);
                router.push(vaultHref.create("personal") as never);
              } else if (choice === "ai") {
                handKeyToConnectAi(found.key);
                openConnectAi({ intent: "api_key" });
              }
            });
          }}
        />,
        { onClose: () => !picked && back(text) },
      );
    },
    [sheet],
  );
}
