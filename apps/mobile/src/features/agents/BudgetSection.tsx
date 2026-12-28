import { type Agent, useSettings } from "@agenteschat/client";
import { usdSign } from "@agenteschat/client/lib/format";
import { agentGrammar } from "@agenteschat/client/lib/grammar";
import { workspaceBudgetText } from "@agenteschat/client/lib/new-agent";
import { useTranslation } from "react-i18next";
import { StyleSheet, TextInput, View } from "react-native";
import { fieldText, GROUPED_ROW, GroupedFooter, GroupedHeader, GroupedList, Text } from "@/ui";
import { useColors, useOrgId } from "../shared/hooks";

/**
 * A monthly budget in dollars as a field row of a grouped list: the dollar's sign before what is typed ("$" or "US$",
 * as the language writes amounts), "/mês" after it, on the
 * list's own surface (Edit agent's Orçamento mensal, a setup step's limit).
 */
export function BudgetField({
  value,
  onChangeText,
  onEndEditing,
  label,
  editable = true,
  placeholder,
}: {
  value: string;
  onChangeText: (value: string) => void;
  onEndEditing?: () => void;
  label: string;
  editable?: boolean;
  placeholder?: string;
}) {
  const { t, i18n } = useTranslation();
  const c = useColors();
  return (
    <GroupedList>
      <View style={styles.row}>
        <Text variant="body" tone="muted">
          {usdSign(i18n.language)}
        </Text>
        <TextInput
          value={value}
          onChangeText={onChangeText}
          {...(onEndEditing ? { onEndEditing } : {})}
          editable={editable}
          keyboardType="decimal-pad"
          {...(placeholder ? { placeholder } : {})}
          placeholderTextColor={c.faint}
          accessibilityLabel={label}
          style={[styles.amount, fieldText("body"), { color: c.ink }]}
        />
        <Text variant="body" tone="muted">
          {t("rightHand.settings.perMonth")}
        </Text>
      </View>
    </GroupedList>
  );
}

/**
 * The web's Orçamento mensal, where a spent budget's "Aumentar orçamento" lands: a group of the agent's form as every
 * other (its header, the field, the note under it), saved with it.
 */
export function BudgetSection({
  agent,
  value,
  onChangeText,
}: {
  agent: Agent;
  value: string;
  onChangeText: (value: string) => void;
}) {
  const { t, i18n } = useTranslation();
  const defaultBudget = useSettings(useOrgId()).data?.defaultAgentBudgetUsd;
  return (
    <>
      <GroupedHeader>{t("rightHand.settings.budget")}</GroupedHeader>
      <BudgetField
        value={value}
        onChangeText={onChangeText}
        label={t("rightHand.settings.budget")}
        placeholder={workspaceBudgetText(t, i18n.language, defaultBudget)}
      />
      <GroupedFooter>{t("agent.budgetHelp", { ...agentGrammar(agent.name), ownerNote: "" }).trim()}</GroupedFooter>
    </>
  );
}

const styles = StyleSheet.create({
  // A field row of the list, as Create agent's: its height and sides.
  row: {
    flexDirection: "row",
    alignItems: "center",
    gap: 8,
    minHeight: GROUPED_ROW.minHeight,
    paddingHorizontal: GROUPED_ROW.padX,
  },
  amount: { flex: 1, paddingVertical: GROUPED_ROW.tallPadY },
});
