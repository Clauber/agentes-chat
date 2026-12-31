import type { Skill } from "@agenteschat/client";
import { useSkillAction } from "@agenteschat/client";
import { skillRemovalText, skillTitle } from "@agenteschat/client/lib/skills";
import { useTranslation } from "react-i18next";
import { confirmAction, type HeaderMenuItem, useToast } from "@/ui";
import { useFailed } from "../routines/hooks";
import { useDirectory, useMeId, useOrgId } from "../shared/hooks";
import { PromptForm } from "../shared/PromptForm";
import { successHaptic } from "../shared/parts";
import { useSheet } from "../shared/SheetHost";
import { knowersOf } from "./logic";
import { SkillAgentsTray } from "./SkillAgentsTray";
import { SkillTextTray } from "./SkillTextTray";

/** As many letters as a skill's name for people takes (the server's own limit). */
const TITLE_MAX = 60;

/** A skill's page, on one of the changes that wait, or one of its versions over it. */
export const skillHref = (id: string, at: { change?: string; version?: string } = {}) => {
  const query = new URLSearchParams(at as Record<string, string>).toString();
  return `/settings/skills/${id}${query ? `?${query}` : ""}`;
};

/**
 * What is done to a skill, the same from its row and from its page: who knows it, the name people see, its text, and
 * taking it out, with the way back in what is said. `gone`: it was taken out.
 */
export function useSkillActs() {
  const { t } = useTranslation();
  const orgId = useOrgId();
  const meId = useMeId();
  const dir = useDirectory();
  const sheet = useSheet();
  const toast = useToast();
  const failed = useFailed();
  const action = useSkillAction(orgId);

  const teach = (s: Skill) => sheet.open(<SkillAgentsTray skill={s} />);
  const edit = (s: Pick<Skill, "id">) => sheet.open(<SkillTextTray id={s.id} />);
  const rename = (s: Skill) =>
    sheet.open(
      <PromptForm
        title={t("skills.one.rename")}
        intro={t("skills.one.nameHelp", { name: s.name })}
        placeholder={s.name}
        submitLabel={t("common.save")}
        initial={skillTitle(s)}
        allowEmpty
        limit={{ max: TITLE_MAX }}
        onSubmit={(title) =>
          action.mutateAsync({ type: "update", id: s.id, patch: { title } }).then(
            () => {
              successHaptic();
              sheet.close();
            },
            (error) => {
              failed(error);
              return false;
            },
          )
        }
      />,
    );
  const remove = (s: Skill, gone?: () => void) => {
    // Somebody else's own: only they bring it back.
    const theirs = Boolean(s.ownerUserId && s.ownerUserId !== meId);
    const name = skillTitle(s);
    const undo = () => void action.mutateAsync({ type: "restore", id: s.id }).catch(failed);
    confirmAction({
      title: t("skills.removeTitle", { name }),
      text: skillRemovalText(t, knowersOf(s, dir.agentById), { theirs }),
      action: t("skills.remove"),
      onConfirm: () =>
        void action.mutateAsync({ type: "remove", id: s.id }).then(() => {
          successHaptic();
          toast({
            title: t("skills.removed", { name }),
            icon: "check",
            ...(theirs ? {} : { action: { label: t("skills.undo"), onPress: undo } }),
          });
          gone?.();
        }, failed),
    });
  };

  /** Each as an item of a menu. */
  const items = (s: Skill, gone?: () => void) =>
    ({
      teach: {
        icon: "agent",
        sf: "person.crop.circle.badge.plus",
        label: t("skills.one.agents"),
        onPress: () => teach(s),
      },
      rename: { icon: "pen", sf: "pencil", label: t("skills.one.rename"), onPress: () => rename(s) },
      edit: {
        icon: "doc",
        sf: "doc.text",
        label: t("skills.edit"),
        onPress: () => edit(s),
      },
      remove: {
        icon: "trash",
        sf: "trash",
        label: t("skills.remove"),
        destructive: true,
        section: "out",
        onPress: () => remove(s, gone),
      },
    }) satisfies Record<string, HeaderMenuItem>;
  return { teach, edit, items };
}
