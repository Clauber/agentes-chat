import type { PlanMove } from "@agenteschat/client";
import { Button } from "@agenteschat/ui";
import { useTranslation } from "react-i18next";

/** A button per workspace the plan can go to, the one asked busy and every one disabled meanwhile. */
export function PlanMoveButtons({ plan, size }: { plan: PlanMove; size?: "sm" }) {
  const { t } = useTranslation();
  const { move } = plan;
  return plan.targets.map((to) => (
    <Button
      key={to.id}
      type="button"
      size={size}
      wrap
      loading={move.isPending && move.variables === to.id}
      disabled={move.isPending}
      onClick={() => plan.start(to)}
    >
      {t("planMove.button", { name: to.name })}
    </Button>
  ));
}
