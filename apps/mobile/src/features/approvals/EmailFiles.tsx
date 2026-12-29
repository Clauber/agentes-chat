import type { Approval, ApprovalEmailFile } from "@agenteschat/client";
import { useTranslation } from "react-i18next";
import { View } from "react-native";
import { Fact, Facts, Icon, Text } from "@/ui";
import { WHERE_MARK, WhereLine } from "../chat/asks";
import { fileRowOf, wrappingName } from "../files/file-row";
import { useOpenEmailFile } from "../files/open";
import { useColors } from "../shared/hooks";

/** A request as its title says it where the files its email carries are listed under it, each by its own name. */
export const filesApart = (a: Approval): Approval => (a.email ? { ...a, email: { ...a.email, files: undefined } } : a);

/** Each file in words, by its whole name, its kind and its size. */
export function useEmailFileLines(files: readonly ApprovalEmailFile[] = []) {
  const { t, i18n } = useTranslation();
  return files.map((file) => fileRowOf(t, i18n.language, { title: file.name, size: file.size }, undefined));
}

/** The files that leave with an email, one line each: a touch opens the ones this person sees. */
export function EmailFiles({ files }: { files: ApprovalEmailFile[] | undefined }) {
  const { t } = useTranslation();
  if (!files?.length) return null;
  return (
    <View>
      {files.length > 1 ? (
        <Text variant="footnote" tone="muted">
          {t("artifacts.files", { count: files.length })}
        </Text>
      ) : null}
      <Facts>
        {files.map((file, i) => (
          // biome-ignore lint/suspicious/noArrayIndexKey: an email's files never change, and two may have one name
          <EmailFile key={i} file={file} />
        ))}
      </Facts>
    </View>
  );
}

function EmailFile({ file }: { file: ApprovalEmailFile }) {
  const open = useOpenEmailFile(file);
  const [row] = useEmailFileLines([file]);
  return row ? <Fact icon={row.icon} label={wrappingName(row.name)} sub={row.meta} onPress={open} /> : null;
}

/** The same files on a card that opens whole where it is touched: quiet lines, nothing of their own to press. */
export function EmailFileLines({ files }: { files: ApprovalEmailFile[] | undefined }) {
  const c = useColors();
  return useEmailFileLines(files).map(({ name, meta, icon }, i) => (
    <WhereLine
      // biome-ignore lint/suspicious/noArrayIndexKey: an email's files never change, and two may have one name
      key={i}
      where={`${wrappingName(name)} · ${meta}`}
      mark={<Icon name={icon} size={WHERE_MARK} color={c.muted} />}
    />
  ));
}
