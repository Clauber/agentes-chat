import type { ComponentProps } from "react";
import { useTranslation } from "react-i18next";
import { ListRow, useRowSize } from "@/ui";
import { AppMark } from "./AppTile";
import { KindTag } from "./KindTag";
import type { AppState } from "./logic";
import type { StoreDef } from "./plugins";
import { kindOf, standingName, useAppSaid, useStoreWords } from "./store-words";

/** An app in a list of them (what a search found, a whole category): its mark, its name, what it is and what it does. */
export function AppRow({ def, state, onPress }: { def: StoreDef; state: AppState | null; onPress: () => void }) {
  const words = useStoreWords();
  const said = useAppSaid();
  const { avatar } = useRowSize();
  return (
    <ListRow
      leading={<AppMark def={def} state={state} size={avatar} />}
      title={words.name(def)}
      titleAside={<KindTag kind={kindOf(def)} />}
      sub={words.text(def)}
      accessibilityRole="button"
      accessibilityLabel={said(def, state)}
      onPress={onPress}
    />
  );
}

/** Something connected here: an account, a mailbox, a server or a computer's app, by the name it has in this workspace. */
export interface HeldApp extends Pick<ComponentProps<typeof AppMark>, "def" | "image"> {
  key: string;
  name: string;
  /** Whose account it is, or where. */
  line: string | null;
  state: AppState;
  /** The store's own app it is one of. */
  of?: string | undefined;
  open: () => void;
}

/** One of what is connected, found by its own name. */
export function HeldRow({ app: { name, line, state, open, ...mark } }: { app: HeldApp }) {
  const { t } = useTranslation();
  const { avatar } = useRowSize();
  const said = standingName(t, name, state);
  return (
    <ListRow
      leading={<AppMark def={mark.def} image={mark.image} state={state} size={avatar} />}
      title={name}
      sub={line ?? t("connectors.store.connected")}
      accessibilityRole="button"
      accessibilityLabel={line ? `${said}. ${line}` : said}
      onPress={open}
    />
  );
}

/** Looking for an address connects the server that is there. */
export function AddressRow({ url, onPress }: { url: string; onPress: () => void }) {
  const { t } = useTranslation();
  const { avatar } = useRowSize();
  return (
    <ListRow
      leading={<AppMark icon="plug" size={avatar} />}
      title={t("connectors.otherConnect")}
      sub={url}
      accessibilityRole="button"
      accessibilityLabel={`${t("connectors.otherConnect")}. ${url}`}
      onPress={onPress}
    />
  );
}
