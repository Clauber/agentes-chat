import { AffixInput, Button, SwapLabel } from "@agenteschat/ui";
import { useTranslation } from "react-i18next";
import { useCopied } from "@/components/invite/copied";

/**
 * A value to copy as it is: in the kit's one-line field, read only, Copy inside its end. A long one scrolls in the
 * field, whole, and is copied whole.
 */
export function CopyLine({ value }: { value: string }) {
  const { t } = useTranslation();
  const [copied, copy] = useCopied();
  return (
    <AffixInput
      readOnly
      value={value}
      className="copy-line"
      onFocus={(e) => e.currentTarget.select()}
      action={
        <Button size="sm" variant="ghost" onClick={() => copy("value", value)}>
          <SwapLabel
            icon="copy"
            altIcon="check"
            label={t("common.copy")}
            alt={t("common.copied")}
            showAlt={copied === "value"}
          />
        </Button>
      }
    />
  );
}
