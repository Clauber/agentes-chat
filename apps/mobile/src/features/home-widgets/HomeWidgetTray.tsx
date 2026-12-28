import { keys, useApi, type Widget } from "@agenteschat/client";
import { errorText } from "@agenteschat/client/lib/errors";
import { useQueryClient } from "@tanstack/react-query";
import { useEffect, useRef, useState, useSyncExternalStore } from "react";
import { useTranslation } from "react-i18next";
import { Platform } from "react-native";
import { Button, GroupedList, GroupedRow, type HeaderMenuItem, SheetFoot, SheetTitle, Text } from "@/ui";
import { useDirectory } from "../shared/hooks";
import { successHaptic } from "../shared/parts";
import { useSheet } from "../shared/SheetHost";
import { cardLook } from "./appearance";
import { homeCard } from "./card";
import { useWidgetScope } from "./HomeWidgetWork";
import { type Choice, type HomeStore, inScope } from "./logic";
import { homeWidgets } from "./store";

const android = Platform.OS === "android";
const canChoose = !android && Number.parseInt(String(Platform.Version), 10) >= 17;

/** Where this phone keeps none. */
const NONE: Choice[] = [];
const never = () => () => undefined;

/** Whether this widget is one the person let the phone's home screen show. */
function useChoice(store: HomeStore | null, widgetId: string) {
  const scope = useWidgetScope();
  const choices = useSyncExternalStore(store?.subscribe ?? never, store?.choices ?? (() => NONE));
  return { scope, choice: choices.find((c) => inScope(c, scope) && c.widgetId === widgetId) };
}

/**
 * The way to put a widget on the phone's home screen, in the widget's menu: readers have it too. Null where the phone
 * shows none (an older build), and for a test nobody kept. It opens on the page's own sheet.
 */
export function useHomeWidgetItem({ id, draft }: Pick<Widget, "id" | "draft">): HeaderMenuItem | null {
  const { t } = useTranslation();
  const sheet = useSheet();
  const store = draft ? null : homeWidgets;
  const { scope, choice } = useChoice(store, id);
  if (!store || !scope) return null;
  return {
    icon: "phone",
    sf: "plus.app",
    label: t(choice ? "mobile.dashboards.widget.screenTitle" : "mobile.dashboards.widget.screenAdd"),
    onPress: () => sheet.open(<HomeWidgetTray store={store} id={id} />),
  };
}

/** Opting in shares a reading with the system, independently of placing a widget. */
function HomeWidgetTray({ store, id }: { store: HomeStore; id: string }) {
  const { t, i18n } = useTranslation();
  const api = useApi();
  const dir = useDirectory();
  const qc = useQueryClient();
  const sheet = useSheet();
  const { scope, choice } = useChoice(store, id);
  const [pending, setPending] = useState(false);
  const [failed, setFailed] = useState<string | null>(null);
  const [manual, setManual] = useState(false);
  const attempt = useRef(0);
  // Closed before the answer came, nothing is shared.
  useEffect(() => {
    const drop = () => {
      attempt.current++;
    };
    const quiet = sheet.subscribe((open) => {
      if (!open) drop();
    });
    return () => {
      quiet();
      drop();
    };
  }, [sheet]);
  if (!scope) return null;

  const add = async () => {
    const current = ++attempt.current;
    setPending(true);
    setFailed(null);
    try {
      // Check read access again before sending anything from a possibly cached screen to the system.
      const w = await qc.fetchQuery({
        queryKey: keys.widget(scope.orgId, id),
        queryFn: () => api.dashboards.widget(scope.orgId, id),
        staleTime: 0,
        retry: false,
      });
      if (current !== attempt.current) return;
      if (w.id !== id) return setFailed(t("mobile.app.failed"));
      const key = store.choose(scope, w, (key) =>
        homeCard(key, w, cardLook(dir, w.agentId), i18n.language, (k) => t(k)),
      );
      if (!key) return setFailed(t("mobile.app.failed"));
      successHaptic();
      if (android && store.requestPin(key)) sheet.close();
      else setManual(true);
    } catch (error) {
      if (current === attempt.current) setFailed(errorText(t, error));
    } finally {
      if (current === attempt.current) setPending(false);
    }
  };
  const withdraw = () => {
    if (!choice || !store.withdraw(scope, choice.key)) return setFailed(t("mobile.app.failed"));
    successHaptic();
    sheet.close();
  };

  const guide = choice && (!android || manual);
  return (
    <>
      <SheetTitle title={t("mobile.dashboards.widget.screenTitle")} />
      {guide ? (
        <>
          <Text variant="body" tone="ink2">
            {t(android ? "mobile.dashboards.widget.screenAndroid" : "mobile.dashboards.widget.screenIos")}
          </Text>
          {!android ? (
            <Text tone="muted">
              {t(canChoose ? "mobile.dashboards.widget.screenChoose" : "mobile.dashboards.widget.screenLatest")}
            </Text>
          ) : null}
        </>
      ) : (
        <Text variant="body" tone="ink2">
          {t("mobile.dashboards.widget.screenPrivacy")}
        </Text>
      )}
      {failed ? <Text tone="danger">{failed}</Text> : null}
      {choice ? (
        <GroupedList>
          <GroupedRow
            label={t("mobile.dashboards.widget.screenStop")}
            labelLines={0}
            danger
            disabled={pending}
            onPress={withdraw}
          />
        </GroupedList>
      ) : null}
      <SheetFoot>
        {guide ? (
          <Button variant="primary" wide label={t("mobile.common.done")} onPress={() => sheet.close()} />
        ) : (
          <Button
            variant="primary"
            wide
            wrap
            label={t(choice ? "mobile.dashboards.widget.screenAdd" : "mobile.dashboards.widget.screenAllow")}
            loading={pending}
            onPress={() => void add()}
          />
        )}
      </SheetFoot>
    </>
  );
}
