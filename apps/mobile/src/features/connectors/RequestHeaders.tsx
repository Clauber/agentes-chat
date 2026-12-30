import type { RequestHeader } from "@agenteschat/client";
import { errorText } from "@agenteschat/client/lib/errors";
import {
  HEADER_NAME_EXAMPLE,
  type HeaderRefused,
  type HeaderRow,
  MAX_HEADER_NAME,
  MAX_REQUEST_HEADERS,
  savedHeadersLine,
} from "@agenteschat/client/lib/request-headers";
import { useRef } from "react";
import { useTranslation } from "react-i18next";
import { StyleSheet, type TextInputInstance, View } from "react-native";
import Animated, { FadeIn } from "react-native-reanimated";
import { Button, CODE_INPUT, IconButton, Text, TextField, TOOL_H, UnderGroup, useTheme } from "@/ui";
import { SPACE } from "@/ui/rhythm";
import { headerNamesText } from "./logic";

/**
 * The request headers of a server by address (ADR 0186), under its key: one line that opens them. A name and a value
 * per row, the value typed as a secret. On Reconectar the saved ones come first, by name: "Remover" sends none of them
 * any more, and typing a row replaces them all, which its line then says. Saved ones that couldn't be read
 * (`unreadable`) are no longer said to stay: that refusal takes the line, over "Remover". A header the server refused
 * says so under its row.
 */
export function RequestHeaders({
  rows,
  saved,
  dropSaved,
  open,
  refused,
  unreadable,
  onOpen,
  onChange,
}: {
  rows: HeaderRow[];
  /** Reconectar: the names the account has. */
  saved: string[];
  dropSaved: boolean;
  open: boolean;
  refused: HeaderRefused | null;
  unreadable: HeaderRefused | null;
  onOpen: (open: boolean) => void;
  onChange: (rows: HeaderRow[], dropSaved: boolean) => void;
}) {
  const { t, i18n } = useTranslation();
  const { reducedMotion } = useTheme();
  // The keyboard's "next" on a name goes to its value, by the row's id.
  const values = useRef(new Map<number, TextInputInstance | null>());
  const appear = reducedMotion ? undefined : FadeIn.duration(160);
  const full = rows.length >= MAX_REQUEST_HEADERS;
  const line = savedHeadersLine(rows, dropSaved, unreadable !== null);
  const tooMany = t("errors.connector.headersTooMany", { max: MAX_REQUEST_HEADERS });
  const set = (id: number, patch: Partial<RequestHeader>) =>
    onChange(
      rows.map((row) => (row.id === id ? { ...row, ...patch } : row)),
      dropSaved,
    );
  const why = (refusal: HeaderRefused) => (
    <Text variant="footnote" tone="danger" accessibilityRole="alert" accessibilityLiveRegion="polite">
      {errorText(t, refusal.error, i18n.language)}
    </Text>
  );
  return (
    <View>
      <UnderGroup>
        <Button
          variant="text"
          size="sm"
          label={t("connectFlow.headers.title")}
          expanded={open}
          onPress={() => onOpen(!open)}
        />
      </UnderGroup>
      {open ? (
        <Animated.View entering={appear} style={styles.body}>
          <Text variant="small" tone="muted" style={styles.words}>
            {t("connectFlow.headers.help")}
          </Text>
          {saved.length > 0 ? (
            <View style={styles.words}>
              {line.says === "unreadable" && unreadable ? (
                why(unreadable)
              ) : (
                <Text variant="small" tone="ink">
                  {headerNamesText(
                    t,
                    line.says === "saved" ? "connectFlow.headers.saved" : "connectFlow.headers.dropping",
                    saved,
                  )}
                </Text>
              )}
              {line.action ? (
                <Button
                  variant="text"
                  size="sm"
                  label={t(line.action === "drop" ? "connectFlow.headers.drop" : "connectFlow.headers.undo")}
                  onPress={() => onChange(rows, line.action === "drop")}
                />
              ) : null}
            </View>
          ) : null}
          {rows.length > 0 ? (
            <View style={styles.labeled}>
              {/* Each field says its own name and row to a screen reader. */}
              <View aria-hidden style={styles.row}>
                <Text variant="footnote" tone="faint" style={[styles.name, styles.words]}>
                  {t("connectFlow.name")}
                </Text>
                <Text variant="footnote" tone="faint" style={[styles.value, styles.words]}>
                  {t("connectFlow.headers.value")}
                </Text>
                <View style={styles.removeRoom} />
              </View>
              <View style={styles.rows}>
                {rows.map((row, i) => {
                  const wrong = refused?.row === row.id ? refused : null;
                  return (
                    <Animated.View key={row.id} entering={appear} style={styles.entry}>
                      <View style={styles.row}>
                        <TextField
                          bare
                          label={t("connectFlow.headers.nameOf", { n: i + 1 })}
                          value={row.name}
                          onChangeText={(name) => set(row.id, { name })}
                          placeholder={HEADER_NAME_EXAMPLE}
                          maxLength={MAX_HEADER_NAME}
                          {...CODE_INPUT}
                          returnKeyType="next"
                          submitBehavior="submit"
                          onSubmitEditing={() => values.current.get(row.id)?.focus()}
                          invalid={wrong?.field === "name"}
                          style={styles.name}
                        />
                        <TextField
                          bare
                          secret
                          ref={(input) => {
                            values.current.set(row.id, input);
                          }}
                          label={t("connectFlow.headers.valueOf", { n: i + 1 })}
                          value={row.value}
                          onChangeText={(value) => set(row.id, { value })}
                          invalid={wrong?.field === "value"}
                          style={styles.value}
                        />
                        <IconButton
                          icon="x"
                          small
                          label={t("connectFlow.headers.remove", { n: i + 1 })}
                          onPress={() =>
                            onChange(
                              rows.filter((other) => other.id !== row.id),
                              dropSaved,
                            )
                          }
                        />
                      </View>
                      {wrong ? <View style={styles.words}>{why(wrong)}</View> : null}
                    </Animated.View>
                  );
                })}
              </View>
            </View>
          ) : null}
          {refused && refused.row === null ? <View style={styles.words}>{why(refused)}</View> : null}
          <View style={styles.add}>
            <Button
              variant="secondary"
              size="sm"
              label={t("connectFlow.headers.add")}
              disabled={full}
              {...(full ? { hint: tooMany } : {})}
              onPress={() =>
                onChange(
                  [...rows, { id: Math.max(0, ...rows.map((row) => row.id)) + 1, name: "", value: "" }],
                  dropSaved,
                )
              }
            />
            {full ? (
              <Text variant="footnote" tone="muted" style={styles.words}>
                {tooMany}
              </Text>
            ) : null}
          </View>
        </Animated.View>
      ) : null}
    </View>
  );
}

const styles = StyleSheet.create({
  body: { gap: 12 },
  // On the edge of the page's headings, its fields on their cards'.
  words: { paddingHorizontal: SPACE[1] },
  labeled: { gap: 6 },
  rows: { gap: 8 },
  // A row with what the server said about it, right under.
  entry: { gap: 4 },
  row: { flexDirection: "row", alignItems: "center", gap: 8 },
  // A name is read, a value only shows dots: the name gets the wider field.
  name: { flex: 3, minWidth: 0 },
  value: { flex: 2, minWidth: 0 },
  // The remove button's column, kept over the labels so each stands over its field.
  removeRoom: { width: TOOL_H },
  add: { gap: 6 },
});
