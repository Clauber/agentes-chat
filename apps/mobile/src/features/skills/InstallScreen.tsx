import {
  type Agent,
  type Connection,
  keys,
  type SkillDetail,
  useApi,
  useCatalog,
  useSkillAction,
} from "@agenteschat/client";
import { errorText } from "@agenteschat/client/lib/errors";
import {
  formatBytes,
  SKILL_ASSET_MB,
  SKILL_TEXT_MB,
  SKILL_ZIP_BYTES,
  SKILL_ZIP_MB,
} from "@agenteschat/client/lib/files";
import { formatPercent } from "@agenteschat/client/lib/format";
import { can } from "@agenteschat/client/lib/permissions";
import { teamSkillsLocked } from "@agenteschat/client/lib/right-hand";
import {
  hiddenRepoOf,
  hiddenRepoText,
  skillPickOf,
  skillRefusalText,
  skillRepo,
  skillTitle,
} from "@agenteschat/client/lib/skills";
import { useQueryClient } from "@tanstack/react-query";
import { File } from "expo-file-system";
import { useIsFocused } from "expo-router";
import { useCallback, useEffect, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import { StyleSheet, View } from "react-native";
import { useOrg } from "@/providers/org";
import { Button, EmptyState, GroupedFooter, GroupedList, GroupedRow, Locked, PageChip, RowBones, useToast } from "@/ui";
import { SocialMark } from "@/ui/auth/SocialMarks";
import { router } from "@/ui/navigation";
import { SCREEN_X } from "@/ui/rhythm";
import { Note } from "../ai/parts";
import { useConnectNow } from "../connectors/connect";
import { openLink } from "../links/open-link";
import { useFailed } from "../routines/hooks";
import { useStepText } from "../settings/hooks";
import { Gap } from "../settings/parts";
import { LoadFailed } from "../shared/FirstUse";
import { useDirectory, useOrgId } from "../shared/hooks";
import { useKeptText } from "../shared/kept-text";
import { PaperScreen } from "../shared/PaperScreen";
import { errorHaptic, goBack, Loaded, successHaptic, useLatest } from "../shared/parts";
import { SheetHostProvider, useSheet } from "../shared/SheetHost";
import { installHref, type SkillOffer, type SkillSource } from "./install";
import { KEPT_LINK, LinkTray } from "./LinkTray";
import { OfferLine, SkillChoices, usePicks } from "./SkillChoices";
import { usePickZip } from "./usePickZip";
import { skillHref } from "./useSkillActs";
import { useSkillScopes, WhoseRow } from "./WhoseRow";

type From<Way extends SkillSource["from"]> = Extract<SkillSource, { from: Way }>;

/**
 * Skills that exist already, before they come in (ADR 0339). A skill is what agents will follow, so what a link holds
 * is read as its page opens and shown before anything is installed: the one there is with what it is for, or all of
 * them to pick from, with those that can't be installed and why. Installed, a skill's own page takes this one's place,
 * where it is given to the agents.
 *
 * `forAgentId`: opened from that agent's card, which asked for it. A switch, on, turns what installs on for them.
 */
export function InstallScreen({ source, forAgentId }: { source: SkillSource; forAgentId?: string | undefined }) {
  return (
    <SheetHostProvider>
      {source.from === "zip" ? <FromPhone {...source} /> : <FromAfar source={source} forAgentId={forAgentId} />}
    </SheetHostProvider>
  );
}

/** From a link on GitHub, or from a .zip an agent sent, which the server reads from Drive. */
function FromAfar({ source, forAgentId }: { source: From<"link" | "file">; forAgentId?: string | undefined }) {
  const { t } = useTranslation();
  const qc = useQueryClient();
  const { orgId, org } = useOrg();
  const { admin } = useSkillScopes();
  const action = useSkillAction(orgId);
  const failed = useFailed();
  const { landed } = useLanding();
  const { forget } = useKeptText(KEPT_LINK);
  const url = source.from === "link" ? source.url : undefined;
  const [personal, setPersonal] = useState(!admin);
  const [turnOn, setTurnOn] = useState(true);
  // One archived or gone since they sent the card gets nothing.
  const theirs = useDirectory().agentById.get(forAgentId ?? "");
  const agent = personal || !teamSkillsLocked(theirs) ? theirs : undefined;
  const { offer, error, reading, again } = useOffer(source, personal, (skill) => landed([skill]));
  const picks = usePicks(offer);
  // The link answered: the tray it was typed in is ready for another one.
  const answered = offer !== null;
  const letGo = useLatest(forget);
  useEffect(() => {
    if (answered) letGo();
  }, [answered, letGo]);

  const github = useCatalog().data?.connectors.find((d) => d.id === "github");
  const connectNow = useConnectNow();
  const mayConnect = can(org, "manage_connectors") && github !== undefined;
  const hidden = offer ? null : hiddenRepoOf(error);
  const said = hidden && hiddenRepoText(t, hidden, mayConnect);
  // Straight to GitHub's own page; back with it connected, the link is read again.
  const connect = async () => {
    if (!github) return;
    await connectNow.run({ def: github });
    const now = qc.getQueryData<Connection[]>(keys.connections(orgId)) ?? [];
    if (now.some((x) => x.connector === "github" && !x.revokedAt)) again();
  };

  const install = async () => {
    const to = {
      paths: picks.chosen,
      ...(turnOn && agent ? { forAgentId: agent.id } : {}),
      ...(personal ? { personal } : {}),
    };
    try {
      const installed = await action.mutateAsync(
        source.from === "link"
          ? { type: "importPicked", url: source.url, ...to }
          : { type: "importPickedFile", fileId: source.id, ...to },
      );
      landed(installed as SkillDetail[]);
    } catch (refusal) {
      failed(refusal);
    }
  };

  const nothing = error !== null && !offer;
  return (
    <PaperScreen
      title={url ? (skillRepo({ source: "url", sourceUrl: url }) ?? url) : source.from === "file" ? source.name : ""}
      {...(url
        ? {
            chips: (
              <PageChip
                label={t("skills.source.github")}
                leading={(color) => <SocialMark provider="github" size={16} color={color} />}
                onPress={() => openLink(url)}
              />
            ),
          }
        : {})}
      {...picks.page}
      {...(said?.connect
        ? {
            foot: (
              <Button
                variant="primary"
                wide
                label={t("skills.hidden.connectButton")}
                leading={(color) => <SocialMark provider="github" size={18} color={color} />}
                loading={connectNow.busy}
                onPress={() => void connect()}
              />
            ),
          }
        : nothing
          ? {}
          : {
              foot: (
                <Button
                  variant="primary"
                  wide
                  label={picks.label}
                  loading={action.isPending}
                  disabled={reading || error !== null || picks.chosen.length === 0}
                  onPress={() => void install()}
                />
              ),
            })}
    >
      {said ? (
        <EmptyState size="page" icon="lock" title={said.lead} subtitle={said.next} />
      ) : nothing ? (
        <LoadFailed error={error} onRetry={again} size="page" />
      ) : (
        <Locked when={action.isPending} style={styles.page}>
          <ForWhom
            personal={personal}
            onPersonal={setPersonal}
            {...(agent ? { agent, count: picks.chosen.length, on: turnOn, onAgent: setTurnOn } : {})}
          />
          {error ? (
            <>
              <Gap />
              <Note icon="x" live>
                {skillRefusalText(t, error, mayConnect)}
              </Note>
            </>
          ) : null}
          {offer ? (
            <Loaded>
              <SkillChoices offer={offer} picks={picks} {...(url ? { url } : {})} />
            </Loaded>
          ) : (
            <Reading />
          )}
        </Locked>
      )}
    </PaperScreen>
  );
}

/**
 * What a link or a .zip in Drive holds, read as its page opens, and again when whom it is for changes: what it would
 * take the place of isn't the same. The last answer stays until the next one. `installed`: a server from before there
 * was anything to pick installs the one it finds.
 */
function useOffer(source: From<"link" | "file">, personal: boolean, installed: (skill: SkillDetail) => void) {
  const api = useApi();
  const orgId = useOrgId();
  const [read, setRead] = useState<{ offer: SkillOffer | null; error: unknown; reading: boolean }>({
    offer: null,
    error: null,
    reading: true,
  });
  const [tries, setTries] = useState(0);
  const done = useLatest(installed);
  const [url, fileId] = source.from === "link" ? [source.url, ""] : ["", source.id];
  // biome-ignore lint/correctness/useExhaustiveDependencies: `tries` asks for the same again
  useEffect(() => {
    const stop = new AbortController();
    setRead((was) => ({ ...was, error: null, reading: true }));
    api.skills
      .import(
        orgId,
        { ...(url ? { url } : { fileId }), list: true, ...(personal ? { personal } : {}) },
        { signal: stop.signal },
      )
      .then(
        (result) => {
          if (stop.signal.aborted) return;
          const offer = skillPickOf(result);
          if (offer) setRead({ offer, error: null, reading: false });
          else done(result as SkillDetail);
        },
        (error) => {
          if (!stop.signal.aborted) setRead((was) => ({ ...was, error, reading: false }));
        },
      );
    return () => stop.abort();
  }, [api, orgId, url, fileId, personal, tries, done]);
  return { ...read, again: useCallback(() => setTries((n) => n + 1), []) };
}

/** The skills on their way, and what is being done for them. */
function Reading() {
  const { t } = useTranslation();
  const steps = [t("skills.installStep.fetching"), t("skills.installStep.reading")];
  const step = useStepText(true, steps);
  return (
    <>
      <OfferLine>{step ?? steps[0]}</OfferLine>
      <GroupedList>
        <RowBones bare name={42} />
        <RowBones bare name={56} />
        <RowBones bare name={36} />
      </GroupedList>
    </>
  );
}

/**
 * A .zip from the phone. It is sent as it is installed: one skill comes in at once, and of several the ones to install
 * are picked here first. Left meanwhile, it goes on, and what came of it is said wherever the person is. Only Cancel
 * stops it.
 */
function FromPhone({ zip: first, offer: known, personal: whose }: From<"zip">) {
  const { t, i18n } = useTranslation();
  const orgId = useOrgId();
  const sheet = useSheet();
  const toast = useToast();
  const pickZip = usePickZip();
  const { admin } = useSkillScopes();
  const action = useSkillAction(orgId);
  const { here, landed } = useLanding();
  const [zip, setZip] = useState(first);
  const [personal, setPersonal] = useState(whose ?? !admin);
  const [offer, setOffer] = useState(known ?? null);
  /** The share of it that was sent, from the press until the server answers. */
  const [sent, setSent] = useState<number | null>(null);
  const [refusal, setRefusal] = useState<string | null>(null);
  const stop = useRef<AbortController | null>(null);
  const picks = usePicks(offer);
  const size = zip.size === undefined ? "" : formatBytes(i18n.language, zip.size);
  const tooBig = (zip.size ?? 0) > SKILL_ZIP_BYTES;
  const busy = sent !== null;

  const send = async (paths: string[] | null, mine: boolean) => {
    const stopper = new AbortController();
    stop.current = stopper;
    setRefusal(null);
    setSent(0);
    const own = mine ? { personal: true } : {};
    const upload = { signal: stopper.signal, onProgress: setSent };
    try {
      const zipBase64 = await new File(zip.uri).base64();
      if (stopper.signal.aborted) return;
      const result = await action.mutateAsync(
        paths
          ? { type: "importPickedZip", zipBase64, paths, ...own, upload }
          : { type: "import", input: { zipBase64, ...own }, upload },
      );
      const several = paths ? null : skillPickOf(result);
      if (!several) landed(paths ? (result as SkillDetail[]) : [result as SkillDetail]);
      else if (here()) setOffer(several);
      else
        toast({
          title: t("skills.pickLeadZip", { count: several.choices.length + several.skipped.length }),
          icon: "info",
          action: {
            label: t("island.open"),
            onPress: () => router.push(installHref.zip({ zip, offer: several, personal: mine }) as never),
          },
        });
    } catch (error) {
      if (stopper.signal.aborted) return;
      const why = errorText(t, error, i18n.language, { maxMb: SKILL_ZIP_MB });
      errorHaptic();
      if (here()) setRefusal(why);
      else toast({ title: why, icon: "x" });
    } finally {
      setSent(null);
    }
  };
  const choose = async () => {
    const next = await pickZip();
    if (!next) return;
    setZip(next);
    setOffer(null);
    picks.clear();
    setRefusal(null);
  };
  const problem = tooBig ? t("skills.zipTooLarge", { name: zip.name, size, max: SKILL_ZIP_MB }) : refusal;
  return (
    <PaperScreen
      title={t("skills.page.fromZip")}
      {...picks.page}
      {...(busy ? { actions: [], action: { label: t("common.cancel"), onPress: () => stop.current?.abort() } } : {})}
      foot={
        tooBig ? (
          <Button
            variant="primary"
            wide
            label={t("skills.zipUseLink")}
            leading={(color) => <SocialMark provider="github" size={18} color={color} />}
            onPress={() => sheet.open(<LinkTray replaces />)}
          />
        ) : (
          <Button
            variant="primary"
            wide
            label={picks.label}
            loading={busy}
            disabled={offer !== null && picks.chosen.length === 0}
            onPress={() => void send(offer ? picks.chosen : null, personal)}
          />
        )
      }
    >
      <View style={styles.page}>
        <Locked when={busy}>
          <Gap />
          <GroupedList>
            <GroupedRow
              icon="file"
              label={zip.name}
              labelLines={0}
              {...(size ? { value: size } : {})}
              chevron
              onPress={() => void choose()}
            />
          </GroupedList>
        </Locked>
        {sent !== null ? (
          <GroupedFooter>
            {sent < 1
              ? t("skills.zipSending", { percent: formatPercent(i18n.language, sent * 100) })
              : t("skills.installStep.saving")}
          </GroupedFooter>
        ) : problem ? (
          <Note icon="x" live inset>
            {problem}
          </Note>
        ) : (
          <GroupedFooter
            hint={{
              name: t("common.about", { label: t("skills.tab.zip") }),
              text: t("skills.zipAbout", { text: SKILL_TEXT_MB, assets: SKILL_ASSET_MB }),
            }}
          >
            {t("skills.zipHelp", { max: SKILL_ZIP_MB })}
          </GroupedFooter>
        )}
        <Locked when={busy}>
          <ForWhom
            personal={personal}
            onPersonal={(mine) => {
              setPersonal(mine);
              // What it would take the place of isn't the same: it is asked again.
              if (offer) void send(null, mine);
            }}
          />
          {offer ? (
            <Loaded>
              <SkillChoices offer={offer} picks={picks} />
            </Loaded>
          ) : null}
        </Locked>
      </View>
    </PaperScreen>
  );
}

/** Whose the skills will be, and whether the agent who asked for them gets them on. */
function ForWhom({
  personal,
  onPersonal,
  agent,
  count = 1,
  on = false,
  onAgent,
}: {
  personal: boolean;
  onPersonal: (personal: boolean) => void;
  agent?: Pick<Agent, "name">;
  /** How many are to be installed. */
  count?: number;
  on?: boolean;
  onAgent?: (on: boolean) => void;
}) {
  const { t } = useTranslation();
  const { splits, admin } = useSkillScopes();
  const chooses = splits && admin;
  return (
    <>
      {chooses || agent ? (
        <>
          <Gap />
          <GroupedList>
            {chooses ? <WhoseRow personal={personal} onChange={onPersonal} /> : null}
            {agent ? (
              <GroupedRow
                label={t("skills.forAgent", { agent: agent.name, count: Math.max(count, 1) })}
                labelLines={0}
                toggle={on}
                onPress={() => onAgent?.(!on)}
              />
            ) : null}
          </GroupedList>
        </>
      ) : null}
      {splits && !admin ? (
        <>
          <Gap />
          <Note icon="lock">{t("skills.personal.note")}</Note>
        </>
      ) : null}
    </>
  );
}

/**
 * Where one is once skills came in: on the page of the one installed, in this one's place, or back where this was
 * opened from when they are several. Whoever left meanwhile stays where they are, and is told with a way there.
 */
function useLanding() {
  const { t } = useTranslation();
  const toast = useToast();
  const focused = useIsFocused();
  const there = useRef(false);
  useEffect(() => {
    there.current = focused;
    return () => {
      there.current = false;
    };
  }, [focused]);
  const landed = (skills: SkillDetail[]) => {
    const [first, ...others] = skills;
    if (!first) return;
    const several = others.length > 0;
    const href = (several ? "/settings/skills" : `${skillHref(first.id)}?teach=1`) as never;
    successHaptic();
    toast({
      title: several
        ? t("skills.installedMany", { count: skills.length })
        : t("skills.installed", { name: skillTitle(first) }),
      icon: "check",
      ...(there.current ? {} : { action: { label: t("island.open"), onPress: () => router.push(href) } }),
    });
    if (!there.current) return;
    if (several) goBack("/settings/skills");
    else router.replace(href);
  };
  return { here: () => there.current, landed };
}

const styles = StyleSheet.create({ page: { paddingHorizontal: SCREEN_X } });
