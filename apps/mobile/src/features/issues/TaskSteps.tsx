import { type Issue, useIssueAction } from "@agenteschat/client";
import { keepWhole } from "@agenteschat/client/lib/format";
import { useTranslation } from "react-i18next";
import { StyleSheet, View } from "react-native";
import { corners, GroupedHeader, Icon, LineIcon, PAGE_X, RowPressable, SCREEN_X, Text, TOUCH } from "@/ui";
import { SPACE } from "@/ui/rhythm";
import { Face } from "../shared/Face";
import { useColors, useDirectory, useErrorToast, useOrgId } from "../shared/hooks";
import { errorHaptic, tapHaptic } from "../shared/parts";
import { criteriaProgress } from "./logic";

/**
 * What the task is done by ("Critérios de aceite", 3 of 5), a box each: whoever sees the task checks them, and so does
 * its agent, whose face ends the ones it did.
 */
export function TaskSteps({ issue: i }: { issue: Issue }) {
  const { t } = useTranslation();
  const c = useColors();
  const dir = useDirectory();
  const action = useIssueAction(useOrgId());
  const failed = useErrorToast();
  const progress = criteriaProgress(i);
  if (!progress) return null;
  return (
    <View>
      <View style={styles.head}>
        <GroupedHeader note={keepWhole(t("mobile.issues.criteriaOf", progress))}>{t("issues.criteria")}</GroupedHeader>
      </View>
      {i.criteria.map((x) => {
        const agent = x.done && x.doneBy?.type === "agent" ? x.doneBy : null;
        return (
          <RowPressable
            key={x.id}
            accessibilityRole="checkbox"
            accessibilityState={{ checked: x.done }}
            accessibilityLabel={agent ? `${x.text}, ${t("issues.checkedBy", { name: dir.nameOf(agent) })}` : x.text}
            onPress={() => {
              tapHaptic();
              action.mutate(
                { type: "criterion", id: i.id, criterionId: x.id, done: !x.done },
                {
                  onError: (err) => {
                    errorHaptic();
                    failed(err);
                  },
                },
              );
            }}
            lit={{ inset: SPACE[2], corner: LIT }}
            style={styles.step}
          >
            <LineIcon variant="body" size={BOX}>
              <View
                style={[styles.box, x.done ? { backgroundColor: c.ink } : { borderWidth: 1.6, borderColor: c.line2 }]}
              >
                {x.done ? <Icon name="check" size={15} color={c.bg} weight="semibold" /> : null}
              </View>
            </LineIcon>
            <Text variant="body" tone={x.done ? "muted" : "ink"} style={styles.words}>
              {x.text}
            </Text>
            {agent ? (
              <LineIcon variant="body" size={DOER}>
                <Face who={agent} size={DOER} live={false} />
              </LineIcon>
            ) : null}
          </RowPressable>
        );
      })}
    </View>
  );
}

const BOX = 24;
const LIT = 16;
const DOER = 20;
const styles = StyleSheet.create({
  head: { paddingHorizontal: SCREEN_X },
  step: {
    flexDirection: "row",
    alignItems: "flex-start",
    gap: SPACE[3],
    minHeight: TOUCH,
    paddingHorizontal: PAGE_X,
    paddingVertical: (TOUCH - BOX) / 2,
  },
  box: { width: BOX, height: BOX, ...corners(8, 8, 8, 3), alignItems: "center", justifyContent: "center" },
  words: { flex: 1, minWidth: 0 },
});
