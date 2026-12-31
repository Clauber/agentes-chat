import { type ArtifactDetail, useApi } from "@agenteschat/client";
import { useQuery } from "@tanstack/react-query";
import { useTranslation } from "react-i18next";
import { Text, useFontScale } from "@/ui";
import { textLineOf } from "@/ui/Text";
import { LoadFailed } from "../../shared/FirstUse";
import { useOrgId } from "../../shared/hooks";
import { TextBones } from "../../shared/TextBones";
import { fileText } from "../source";

/** The words a file is made of, read once per version. */
export function useFileText(detail: ArtifactDetail, enabled = true) {
  const api = useApi();
  const orgId = useOrgId();
  return useQuery({
    queryKey: ["org", orgId, "artifacts", "text", detail.id, detail.shownVersion] as const,
    queryFn: () => fileText(api, orgId, detail),
    enabled,
    staleTime: Number.POSITIVE_INFINITY,
  });
}

/** In their place, while they come, once they didn't, or where there are none. */
export function NoText({ text }: { text: ReturnType<typeof useFileText> }) {
  const { t } = useTranslation();
  const { height } = textLineOf("body", useFontScale());
  if (text.isError)
    return <LoadFailed size="page" error={text.error} busy={text.isFetching} onRetry={() => void text.refetch()} />;
  return text.data === undefined ? <TextBones line={height} /> : <Text tone="muted">{t("missions.files.empty")}</Text>;
}
