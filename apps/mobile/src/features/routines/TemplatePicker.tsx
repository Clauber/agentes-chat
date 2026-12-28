import { useCatalog, useConnections, useCustomServers } from "@agenteschat/client";
import { connectedItems } from "@agenteschat/client/lib/connected";
import {
  noAppWorks,
  type RoutineTemplateArea,
  type RoutineTemplateOption,
  routineTemplateOptions,
} from "@agenteschat/client/lib/routine-templates";
import { useMemo } from "react";
import { useTranslation } from "react-i18next";
import { StyleSheet, View } from "react-native";
import { Button, GroupedList, GroupedRow, type IconName, Text } from "@/ui";
import { router } from "@/ui/navigation";
import { SPACE } from "@/ui/rhythm";
import { ConnectorIcon } from "../connectors/ConnectorIcon";
import { useOrgId } from "../shared/hooks";
import { type PickOption, pickOne } from "../shared/PickerSheet";

const AREA_ICON: Record<RoutineTemplateArea, IconName> = {
  team: "members",
  sales: "target",
  support: "chat",
  marketing: "sound",
  finance: "chart",
  ops: "checkc",
  people: "person",
  tech: "code",
};

/**
 * "Começar de um modelo": a row that opens the templates, by area, with a search over them. One that needs an app says
 * which, in the list and, once picked, under the row, where one not connected yet has its way there.
 */
export function TemplatePicker({
  value,
  onPick,
}: {
  value: string | undefined;
  onPick: (option: RoutineTemplateOption) => void;
}) {
  const { t } = useTranslation();
  const orgId = useOrgId();
  const catalog = useCatalog().data?.connectors;
  const options = useMemo(() => routineTemplateOptions(t, catalog), [t, catalog]);
  const open = async () => {
    const key = await pickOne({
      title: t("routines.presets.list"),
      value: value ?? null,
      // What was written may be asked about first.
      acts: true,
      options: options.map((o, i): PickOption => {
        const app = o.apps[0];
        return {
          key: o.value,
          label: o.label,
          sub: o.needs ? `${o.text}\n${o.needs}` : o.text,
          subLines: 0,
          keywords: o.keywords,
          ...(o.group === options[i - 1]?.group ? {} : { section: o.group }),
          leading: app
            ? { kind: "logo", logo: <ConnectorIcon def={app} label={app.label} size="row" /> }
            : { kind: "icon", name: o.template.kind === "email" ? "mail" : AREA_ICON[o.template.area] },
        };
      }),
    });
    const picked = options.find((o) => o.value === key);
    if (picked) onPick(picked);
  };
  const chosen = options.find((o) => o.value === value);
  const needsApps = Boolean(chosen?.apps.length);
  const connections = useConnections(orgId, needsApps);
  const servers = useCustomServers(orgId, needsApps);
  const missing =
    chosen &&
    connections.data &&
    servers.data &&
    noAppWorks(chosen.apps, connectedItems(connections.data, servers.data, catalog ?? []));
  return (
    <>
      <GroupedList>
        <GroupedRow
          icon="sparkle"
          label={chosen?.label ?? t("routines.presets.title")}
          chevron
          onPress={() => void open()}
        />
      </GroupedList>
      {chosen && needsApps ? (
        <View style={styles.needs}>
          <View style={styles.marks}>
            {chosen.apps.map((d) => (
              <ConnectorIcon key={d.id} def={d} label={d.label} size={24} />
            ))}
          </View>
          <Text variant="small" tone="muted">
            {missing ? `${chosen.needs}\n${t("routines.presets.connectFirst")}` : chosen.needs}
          </Text>
          {missing ? (
            <Button
              variant="secondary"
              size="sm"
              label={t("mail.routine.openConnectors")}
              onPress={() => router.push("/connectors/store")}
            />
          ) : null}
        </View>
      ) : null}
    </>
  );
}

const styles = StyleSheet.create({
  needs: { paddingTop: SPACE[2], paddingHorizontal: SPACE[1], gap: SPACE[2], alignItems: "flex-start" },
  marks: { flexDirection: "row", flexWrap: "wrap", gap: SPACE[2] },
});
