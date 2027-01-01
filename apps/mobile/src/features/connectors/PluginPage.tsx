import { useWorkspaceApprovalsLevel } from "@agenteschat/client";
import { agentGrammar } from "@agenteschat/client/lib/grammar";
import { PLUGIN_OTHER, pluginCapabilities, pluginName, pluginWords } from "@agenteschat/client/lib/plugins";
import { modeKey } from "@agenteschat/client/lib/workspace-mode";
import { useState } from "react";
import { useTranslation } from "react-i18next";
import { StyleSheet, View } from "react-native";
import Animated from "react-native-reanimated";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import {
  Button,
  Disclosure,
  EmptyState,
  GroupedFooter,
  GroupedHeader,
  GroupedList,
  GroupedRow,
  IconTile,
  RowPressable,
  SkeletonList,
  Text,
  useTheme,
} from "@/ui";
import { useBleed } from "@/ui/area";
import { AgentFace } from "../shared/Face";
import { LoadFailed } from "../shared/FirstUse";
import { useDirectory, useOrgId } from "../shared/hooks";
import { PaperBar, usePaper } from "../shared/PaperPage";
import { pickOne } from "../shared/PickerSheet";
import { PushedHeader } from "../shared/parts";
import { agentOptions } from "../shared/pick-options";
import { SheetHostProvider } from "../shared/SheetHost";
import { BRAND_ART, BRAND_MARK, BrandHero } from "./BrandHero";
import { ConnectorIcon } from "./ConnectorIcon";
import { openService, useGallery } from "./ConnectorsScreen";
import { KindTag } from "./KindTag";
import { noticeIcon, PluginSheet } from "./PluginFlow";
import { defaultPluginAgent, type PluginTile, pluginAgents } from "./plugins";

/**
 * A plugin of the store (ADR 0280) on a page of its own, as a service's page and the web's plugin dialog: its mark on
 * its brand's art, its name with "Plugin" beside it, what it does; then the agent it goes on ("On ● <agent> ›", one
 * without it first, and any other a press away) and "Install on <agent>", which opens the install's sheet. Under them
 * what to know first (it isn't the service's own app; the person's account pays) with the store's other way to the
 * service, what the agent could do, and what it needs. Who manages connectors installs plugins; anyone else reads who
 * does.
 */
export function PluginPage({ id }: { id: string }) {
  return (
    <SheetHostProvider>
      <Plugin id={id} />
    </SheetHostProvider>
  );
}

function Plugin({ id }: { id: string }) {
  const { t } = useTranslation();
  const { colors } = useTheme();
  const g = useGallery("team");
  const plugin = g.plugins.find((p) => p.recipe.id === id);
  if (!plugin)
    return (
      <View style={[styles.fill, { backgroundColor: colors.grouped }]}>
        <PushedHeader title="" grouped />
        {!g.manages ? (
          <EmptyState
            size="inline"
            title={t(modeKey(g.org, "mobile.connectors.adminsOnly"), { org: g.org?.name ?? "" })}
          />
        ) : g.pluginCatalog.isLoading || g.installs.isLoading ? (
          <SkeletonList rows={4} />
        ) : g.pluginCatalog.isError ? (
          <LoadFailed error={g.pluginCatalog.error} onRetry={() => void g.pluginCatalog.refetch()} />
        ) : (
          <EmptyState size="inline" title={t("plugins.error.not_found")} />
        )}
      </View>
    );
  return <Page plugin={plugin} g={g} />;
}

function Page({ plugin, g }: { plugin: PluginTile; g: ReturnType<typeof useGallery> }) {
  const { t, i18n } = useTranslation();
  const { colors: c } = useTheme();
  const insets = useSafeAreaInsets();
  const dir = useDirectory();
  const { recipe } = plugin;
  const words = pluginWords(recipe.id);
  const name = pluginName(t, recipe.id);
  const agents = pluginAgents(dir.agents);
  const [picked, setPicked] = useState<string | null>(null);
  const agent = defaultPluginAgent(agents, plugin.on, picked);
  const grammar = agent ? agentGrammar(agent.name) : null;
  const level = useWorkspaceApprovalsLevel(useOrgId());
  const caps = pluginCapabilities(t, (k) => i18n.exists(k), recipe.id, level);
  // The store's other way to its service, when it opens here (WhatsApp Business, the X connector).
  const otherId = PLUGIN_OTHER[recipe.id];
  const other = otherId ? g.list.find((d) => d.id === otherId && d.available) : undefined;
  const notice = recipe.notice && (words === "whatsapp" || words === "xApi") ? recipe.notice : null;
  const choose = async () => {
    if (!agent) return;
    const id = await pickOne({ title: t("plugins.agentLabel"), options: agentOptions(agents), value: agent.id });
    if (id) setPicked(id);
  };
  const install = () => agent && g.sheet.open(<PluginSheet plugin={recipe.id} agentId={agent.id} />);
  const { paper, onScroll } = usePaper();
  const bleed = useBleed();

  return (
    <View style={[styles.fill, { backgroundColor: c.bg }]}>
      <Animated.ScrollView
        style={[styles.fill, bleed.out]}
        onScroll={onScroll}
        scrollEventThrottle={16}
        contentInsetAdjustmentBehavior="never"
        contentContainerStyle={[bleed.in, { paddingBottom: insets.bottom + 24 }]}
      >
        <BrandHero
          paper={paper}
          brand={plugin}
          mark={<ConnectorIcon def={plugin} label={name} size={BRAND_MARK} />}
          title={name}
          tag={<KindTag kind="plugin" />}
        >
          <Text variant="small" tone="muted" style={styles.center} numberOfLines={3}>
            {t(`plugins.${words}.text`)}
          </Text>
          <View style={styles.act}>
            {agent && grammar ? (
              <>
                <RowPressable
                  onPress={() => void choose()}
                  accessibilityRole="button"
                  accessibilityLabel={`${t("plugins.on")} ${agent.name}`}
                  accessibilityHint={t("plugins.agentLabel")}
                  style={styles.on}
                >
                  <Text variant="small" tone="muted">
                    {t("plugins.on")}
                  </Text>
                  <AgentFace agentId={agent.id} size={20} live={false} />
                  <Text variant="small" style={styles.bold} numberOfLines={1}>
                    {agent.name}
                  </Text>
                  <Disclosure />
                </RowPressable>
                <View style={styles.button}>
                  <Button variant="primary" size="md" wide label={t("plugins.install", grammar)} onPress={install} />
                </View>
              </>
            ) : (
              <Text variant="small" tone="muted" style={styles.center}>
                {t("plugins.noAgents")}
              </Text>
            )}
          </View>
        </BrandHero>

        <View style={styles.groups}>
          {/* What to know first, as a row of its own; the store's other way to the service under it. */}
          {notice ? (
            <GroupedList>
              <GroupedRow
                leading={<IconTile icon={noticeIcon(notice)} tint="orange" />}
                label={t(`plugins.${words}.notice.title`)}
                labelLines={0}
                sub={t(`plugins.${words}.notice.text`)}
                subLines={0}
              />
              {other ? (
                <GroupedRow
                  logo={<ConnectorIcon def={other} label="" size="row" />}
                  label={t(`plugins.${words}.notice.other`)}
                  labelLines={0}
                  chevron
                  onPress={() => openService(other.id, false)}
                />
              ) : null}
            </GroupedList>
          ) : null}
          {/* What the agent could do; what always asks for approval is the orange shield's row. */}
          {caps.length > 0 ? (
            <>
              <GroupedHeader>
                {grammar ? t("plugins.canTitle", grammar) : t("mobile.connectors.page.canTitle")}
              </GroupedHeader>
              <GroupedList>
                {caps.map((l) => (
                  <GroupedRow key={l.text} label={l.text} labelLines={0} />
                ))}
              </GroupedList>
            </>
          ) : null}
          <GroupedHeader>{t("plugins.needsTitle")}</GroupedHeader>
          <GroupedFooter>{t(`plugins.${words}.needs`)}</GroupedFooter>
        </View>
      </Animated.ScrollView>
      <PaperBar paper={paper} title={name} cover={BRAND_ART} />
    </View>
  );
}

const styles = StyleSheet.create({
  fill: { flex: 1 },
  center: { textAlign: "center" },
  act: { alignSelf: "stretch", alignItems: "center", gap: 4, marginTop: 12 },
  on: {
    flexDirection: "row",
    alignItems: "center",
    gap: 4,
    paddingVertical: 8,
    paddingHorizontal: 8,
    maxWidth: "100%",
  },
  button: { alignSelf: "stretch", marginTop: 8 },
  bold: { fontWeight: "600", flexShrink: 1 },
  // The grouped lists at the screen's sides, under the hero.
  groups: { paddingHorizontal: 16, paddingTop: 8 },
});
