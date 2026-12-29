import type { SkillChoice } from "@agenteschat/client";
import { pickableCount, pickSkills, skillViaText, skippedSkillText } from "@agenteschat/client/lib/skills";
import { type ReactNode, useState } from "react";
import { useTranslation } from "react-i18next";
import { StyleSheet, View } from "react-native";
import { GroupedFooter, GroupedList, GroupedRow, type HeaderAction, haptics } from "@/ui";
import { SPACE } from "@/ui/rhythm";
import { Gap, Lead } from "../settings/parts";
import { useGrowingList } from "../shared/hooks";
import type { SkillOffer } from "./install";

/** As many are drawn as the page opens, and as many more each time their end comes near: a link may hold hundreds. */
const FIRST = 24;

/**
 * Which of the skills on offer are to be installed: the ones picked, or the only one there is. `all` is the page's word
 * in the bar, which picks every one or lets them all go.
 */
export function usePicks(offer: SkillOffer | null) {
  const { t } = useTranslation();
  const [picked, setPicked] = useState<ReadonlySet<string>>(new Set());
  const { rows, more } = useGrowingList("", FIRST);
  const choices = offer?.choices ?? [];
  const several = choices.length > 1;
  const chosen = choices.flatMap((c) => (!several || picked.has(c.path) ? c.path : []));
  const pick = (paths: string[], on: boolean) => setPicked(pickSkills(picked, paths, on, choices));
  const paths = choices.map((c) => c.path);
  const all: HeaderAction =
    chosen.length < pickableCount(choices)
      ? {
          icon: "checks",
          sf: "checkmark.circle",
          text: true,
          label: t("mobile.picks.all"),
          onPress: () => pick(paths, true),
        }
      : { icon: "x", sf: "xmark", text: true, label: t("threads.clearSelection"), onPress: () => pick(paths, false) };
  const held = choices.length + (offer?.skipped.length ?? 0);
  return {
    chosen,
    pick,
    /** Lets go of what was picked: another file's skills may be at the same places. */
    clear: () => setPicked(new Set()),
    /** What `PaperScreen` takes: the bar's word, and more rows as the last one comes near. */
    page: {
      ...(several ? { actions: [all] } : {}),
      ...(held > rows ? { grows: { of: String(rows), more } } : {}),
    },
    /** The button that installs them. */
    label:
      several && chosen.length > 0
        ? t("mobile.skills.installMany", { count: chosen.length })
        : t("skills.installSubmit"),
    rows,
  };
}

/** The line over what a link or a .zip holds: that it is being read, then how many there are. */
export const OfferLine = ({ children }: { children: ReactNode }) => (
  <View style={styles.line} accessibilityLiveRegion="polite">
    <Lead>{children}</Lead>
  </View>
);

/**
 * The skills a link or a .zip holds, before they are installed: what each is called and what it is for, to pick from
 * when there are several, and under them those that can't be installed, with why. `url`: the link they were read from.
 */
export function SkillChoices({
  offer: { choices, skipped, via },
  picks: { chosen, pick, rows },
  url,
}: {
  offer: SkillOffer;
  picks: ReturnType<typeof usePicks>;
  url?: string;
}) {
  const { t } = useTranslation();
  const several = choices.length > 1;
  const count = choices.length + skipped.length;
  const refused = skipped.slice(0, Math.max(0, rows - choices.length));
  // What else is to know of one before it is picked: which of two of the same name it is, and what it takes the place of.
  const about = (c: SkillChoice) =>
    [
      c.sameName ? c.path : null,
      c.replaces
        ? t(c.replaces === "removed" ? "skills.pickReplacesRemoved" : "skills.pickReplaces", { name: c.name })
        : null,
    ]
      .filter(Boolean)
      .join(" · ");
  return (
    <>
      {several ? <OfferLine>{t(url ? "skills.pickLead" : "skills.pickLeadZip", { count })}</OfferLine> : <Gap />}
      <GroupedList>
        {choices.slice(0, rows).map((c) => {
          const on = chosen.includes(c.path);
          const more = about(c);
          return (
            <GroupedRow
              key={c.path}
              label={c.name}
              labelLines={0}
              sub={c.description}
              subLines={several ? 3 : 0}
              {...(more ? { belowText: more } : {})}
              {...(several
                ? {
                    checked: on,
                    many: true,
                    onPress: () => {
                      haptics.selection();
                      pick([c.path], !on);
                    },
                  }
                : {})}
            />
          );
        })}
      </GroupedList>
      {via && url ? <GroupedFooter>{skillViaText(t, via, url)}</GroupedFooter> : null}
      {refused.length > 0 ? (
        <>
          <Gap />
          <GroupedList>
            {refused.map((s) => (
              <GroupedRow key={s.path} label={s.path} labelLines={0} faint sub={skippedSkillText(t, s)} subLines={0} />
            ))}
          </GroupedList>
        </>
      ) : null}
    </>
  );
}

const styles = StyleSheet.create({
  line: { paddingTop: SPACE[4], paddingBottom: SPACE[3] },
});
