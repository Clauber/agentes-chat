import { ApiError, useWikiAction, useWikiPage, type WikiPage } from "@agenteschat/client";
import { type AudienceChoice, EVERYONE } from "@agenteschat/client/lib/who-sees";
import { useState } from "react";
import { useTranslation } from "react-i18next";
import { Keyboard } from "react-native";
import { useToast } from "@/ui";
import { router } from "@/ui/navigation";
import { useFailed } from "../routines/hooks";
import { useUnsavedGuard } from "../settings/parts";
import { LoadFailed } from "../shared/FirstUse";
import { useOrgId } from "../shared/hooks";
import { PaperScreen } from "../shared/PaperScreen";
import { goBack, successHaptic } from "../shared/parts";
import { SheetHostProvider, useSheet } from "../shared/SheetHost";
import { PageBones } from "../shared/TextBones";
import { pathSaid, splitTitleHeading } from "./logic";
import { MarkdownPage } from "./MarkdownPage";
import { wikiPageHref } from "./open";
import { useSavedMeanwhile, WikiConflict } from "./WikiConflict";
import { NameTray, type PageName } from "./WikiNameTray";

/** How much a page's text holds (the server's own limit). */
const BODY = { max: 200_000 };

/** Writing a page of the wiki: one there is (`slug`), or a new one, which is made as it is saved. */
export function WikiWriteScreen(props: { slug: string } | { title: string; folder: string; who?: string }) {
  return (
    <SheetHostProvider>
      {"slug" in props ? (
        <OldPage slug={props.slug} />
      ) : (
        <NewPage
          name={{ title: props.title, folder: props.folder }}
          audience={props.who ? { mode: "people", userIds: props.who.split(",") } : EVERYONE}
        />
      )}
    </SheetHostProvider>
  );
}

function OldPage({ slug }: { slug: string }) {
  const { t } = useTranslation();
  const page = useWikiPage(useOrgId(), slug);
  const read = async () => {
    const { data } = await page.refetch({ throwOnError: true });
    if (!data) throw new Error("no page");
    return data;
  };
  if (page.data) return <Writer page={page.data} read={read} />;
  return (
    <PaperScreen title={t("wiki.edit")}>
      {page.error ? <LoadFailed error={page.error} onRetry={() => void page.refetch()} size="page" /> : <PageBones />}
    </PaperScreen>
  );
}

/** A page's text while it is written. */
interface Writing {
  /** A first heading that says the title again: it stays out of what one writes. */
  lead: string;
  words: string;
  /** What they were as one started, and the version that is. */
  from: string;
  version: number;
}

const begin = ({ body, title, version }: WikiPage): Writing => {
  const { lead, words } = splitTitleHeading(body, title);
  return { lead, words, from: words, version };
};

function Writer({ page: p, read }: { page: WikiPage; read: () => Promise<WikiPage> }) {
  const { t } = useTranslation();
  const sheet = useSheet();
  const toast = useToast();
  const action = useWikiAction(useOrgId());
  const meanwhile = useSavedMeanwhile(read);
  const [now, setNow] = useState(() => begin(p));
  const body = now.lead + now.words;
  const dirty = now.words !== now.from;
  // Nothing written yet: one starts from what the page says by now. After that it is saved over the version it began
  // from, so what somebody else wrote meanwhile is never lost without a word.
  if (!dirty && action.isIdle && p.version !== now.version) setNow(begin(p));
  const leave = useUnsavedGuard(dirty);
  const done = () => {
    leave();
    successHaptic();
    toast({ title: t("wiki.saved") });
    goBack();
  };
  const save = () => {
    Keyboard.dismiss();
    action.mutate(
      { type: "update", slug: p.slug, input: { body, baseVersion: now.version } },
      {
        onSuccess: done,
        onError: async (error) => {
          const theirs = await meanwhile(error);
          if (!theirs) return;
          const drop = () => {
            leave();
            goBack();
          };
          sheet.open(<WikiConflict mine={body} theirs={theirs} read={read} onMine={done} onTheirs={drop} />);
        },
      },
    );
  };
  return (
    <MarkdownPage
      title={p.title}
      line={pathSaid(p.folder)}
      label={t("wiki.editorLabel", { title: p.title })}
      placeholder={t("mobile.wiki.placeholder")}
      value={now.words}
      onChange={(words) => setNow((was) => ({ ...was, words }))}
      limit={{ max: BODY.max - now.lead.length }}
      saving={action.isPending}
      onSave={dirty ? save : null}
    />
  );
}

/** What the server says of a page's name, and no page can be saved under: another is asked for there and then. */
const NAME_REFUSED: string[] = ["slug_taken", "wiki.title_characters", "wiki.folder_depth"];

function NewPage({ name, audience }: { name: PageName; audience: AudienceChoice }) {
  const { t } = useTranslation();
  const sheet = useSheet();
  const toast = useToast();
  const failed = useFailed();
  const action = useWikiAction(useOrgId());
  const [body, setBody] = useState("");
  const leave = useUnsavedGuard(body.trim() !== "");
  const made = (as: PageName) => ({ type: "create" as const, input: { ...as, body, audience } });
  const open = (page: WikiPage) => {
    leave();
    toast({ title: t("wiki.created") });
    router.replace(wikiPageHref(page.slug));
  };
  const save = () => {
    Keyboard.dismiss();
    action.mutate(made(name), {
      onSuccess: (page) => {
        successHaptic();
        open(page);
      },
      onError: (error) => {
        failed(error);
        if (!(error instanceof ApiError && NAME_REFUSED.includes(error.code))) return;
        const again = async (as: PageName) => {
          const page = await action.mutateAsync(made(as));
          return () => open(page);
        };
        sheet.open(<NameTray name={name} save={again} />);
      },
    });
  };
  return (
    <MarkdownPage
      title={name.title}
      line={pathSaid(name.folder)}
      label={t("wiki.editorLabel", { title: name.title })}
      placeholder={t("mobile.wiki.placeholder")}
      value={body}
      onChange={setBody}
      limit={BODY}
      saving={action.isPending}
      onSave={save}
    />
  );
}
