import type { SkillDetail, SkillUse } from "@agenteschat/client";
import { relativeTime } from "@agenteschat/client/lib/format";
import { agentGrammar } from "@agenteschat/client/lib/grammar";
import { messagePath } from "@agenteschat/client/lib/message-links";
import { type SkillVersionRow, skillAccessRows } from "@agenteschat/client/lib/skill-changes";
import { Button, type ButtonProps, Icon, Menu, MenuHeading, MenuItem, RoleMark } from "@agenteschat/ui";
import { useNavigate } from "@tanstack/react-router";
import { forwardRef, type ReactNode, useState } from "react";
import { useTranslation } from "react-i18next";
import { AgentAvatar } from "@/components/AgentAvatar";
import { useOrg } from "@/components/org-context";
import { useDirectory } from "@/hooks/useDirectory";
import { ByFace, PersonFace, useSkillNames } from "./common";
import { Glyph } from "./SkillAccessDialog";

/*
 * Beside a skill's text: the agents that know it, who has access and its versions, three lists of one shape.
 */

/** How many rows a list shows before the rest. */
const ROWS = 6;

/** A list beside the text; its heading opens the whole of it. */
function SideList({ title, onOpen, children }: { title: string; onOpen?: () => void; children: ReactNode }) {
  return (
    <section className="sk-side" aria-label={title}>
      <h2>
        {onOpen ? (
          <Button variant="bare" className="sk-side__open" onClick={onOpen}>
            {title}
            <Icon name="chevronRight" size={16} />
          </Button>
        ) : (
          title
        )}
      </h2>
      <ul>{children}</ul>
    </section>
  );
}

/** A row of a list beside the text: whose, and one word on it. */
const SideRow = forwardRef<
  HTMLButtonElement,
  Omit<ButtonProps, "name"> & { lead?: ReactNode; name: string; end?: string }
>(function SideRow({ lead, name, end, ...rest }, ref) {
  return (
    <Button ref={ref} variant="bare" className="sk-side__row" {...rest}>
      <span className="sk-side__lead">{lead}</span>
      <span className="sk-side__name">{name}</span>
      {end && <span className="sk-side__end">{end}</span>}
    </Button>
  );
});

/** The agents that know it, each with how often it used it this week; a press shows its last times, to open where. */
export function SkillAgents({ s, onOpen }: { s: SkillDetail; onOpen?: () => void }) {
  const { t, i18n } = useTranslation();
  const { org } = useOrg();
  const navigate = useNavigate();
  const names = useSkillNames();
  const ids = s.agentIds ?? [];
  const place = (u: SkillUse) => {
    const agent = names.agent(u.agentId);
    const where =
      u.channelKind === "channel" && u.channelName
        ? t("skills.one.inChannel", { agent, channel: u.channelName, ...agentGrammar(agent) })
        : u.channelKind === "dm"
          ? t("skills.one.inDm", agentGrammar(agent))
          : u.channelKind === "task"
            ? t("skills.one.inTask", agentGrammar(agent))
            : t("skills.one.somewhere", agentGrammar(agent));
    return `${where} · ${relativeTime(t, i18n.language, u.at)}`;
  };
  return (
    <SideList title={t("skills.one.agents")} onOpen={onOpen}>
      {ids.length === 0 && <li className="sk-side__none">{t("skills.one.nobody")}</li>}
      {ids.map((id) => {
        const name = names.agent(id);
        const week = s.weekByAgent?.[id] ?? 0;
        const uses = (s.uses ?? []).filter((u) => u.agentId === id);
        return (
          <li key={id}>
            <Menu
              label={t("skills.one.timesOf", { name })}
              trigger={
                <SideRow
                  lead={<AgentAvatar agentId={id} name={name} size="sm" />}
                  name={name}
                  end={week > 0 ? t("skills.one.weekTimes", { count: week }) : t("skills.one.notYet")}
                />
              }
            >
              <MenuHeading>{t("skills.one.lastTimes")}</MenuHeading>
              {uses.length === 0 && <MenuItem disabled>{t("skills.one.noTimes")}</MenuItem>}
              {uses.map((u) => {
                const { channelId, messageId, threadId } = u;
                if (!channelId || !messageId)
                  return (
                    <MenuItem key={`${u.at}${u.messageId ?? ""}`} disabled icon="message" description={place(u)}>
                      {t("skills.one.usedPrivately")}
                    </MenuItem>
                  );
                return (
                  <MenuItem
                    key={`${u.at}${u.messageId ?? ""}`}
                    icon="message"
                    description={place(u)}
                    onSelect={() =>
                      void navigate({ href: messagePath(org.id, { id: messageId, channelId, threadId }) })
                    }
                  >
                    {u.excerpt ? t("skills.one.quoted", { words: u.excerpt }) : t("skills.one.openConversation")}
                  </MenuItem>
                );
              })}
            </Menu>
          </li>
        );
      })}
    </SideList>
  );
}

/** Who has access, in the order of the list its heading opens. */
export function SkillAccessList({ s, onOpen }: { s: SkillDetail; onOpen?: () => void }) {
  const { t } = useTranslation();
  const { org } = useOrg();
  const dir = useDirectory(org.id);
  const names = useSkillNames();
  const rows = skillAccessRows(t, s, names);
  const lead = (r: (typeof rows)[number]) => {
    const role = r.kind === "role" && r.id ? dir.roleById.get(r.id) : undefined;
    if (role) return <RoleMark color={role.color} icon={role.icon} size={24} />;
    if (r.kind === "person" && r.id) return <PersonFace id={r.id} />;
    if (r.kind === "agent" && r.id) return <AgentAvatar agentId={r.id} name={r.name} size="sm" />;
    return <Glyph icon={r.kind === "managers" ? "shield" : "members"} />;
  };
  return (
    <SideList title={t("skills.access.title")} onOpen={onOpen}>
      {rows.slice(0, ROWS).map((r) => (
        <li key={r.key}>
          <SideRow lead={lead(r)} name={r.name} end={r.level} disabled={!onOpen} onClick={onOpen} />
        </li>
      ))}
      {rows.length > ROWS && onOpen && (
        <li>
          <SideRow name={t("skills.access.more", { count: rows.length - ROWS })} onClick={onOpen} />
        </li>
      )}
    </SideList>
  );
}

export function SkillVersions({
  rows,
  chosen,
  onChoose,
}: {
  rows: SkillVersionRow[];
  chosen: string | null;
  onChoose: (id: string) => void;
}) {
  const { t } = useTranslation();
  const [all, setAll] = useState(false);
  if (rows.length === 0) return null;
  return (
    <SideList title={t("skills.versions.title")}>
      {(all ? rows : rows.slice(0, ROWS)).map((r) => (
        <li key={r.id}>
          <SideRow
            lead={<ByFace by={r.event.by} />}
            name={r.name}
            end={r.end}
            aria-current={chosen === r.id || undefined}
            disabled={!r.readable}
            onClick={() => onChoose(r.id)}
          />
        </li>
      ))}
      {!all && rows.length > ROWS && (
        <li>
          <SideRow name={t("skills.versions.more")} onClick={() => setAll(true)} />
        </li>
      )}
    </SideList>
  );
}
