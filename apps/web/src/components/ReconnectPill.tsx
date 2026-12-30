import { type ReconnectCause, reconnectCause, useReconnectCause } from "@agenteschat/client";
import { Button, Icon } from "@agenteschat/ui";
import { useNavigate, useRouterState } from "@tanstack/react-router";
import { useTranslation } from "react-i18next";
import { useApi } from "@/api/context";
import { browserOffline } from "@/chat/offline";
import { useConnectionStatus, useRealtimeConnection } from "@/realtime/context";

const ICON = { device: "globe", server: "cloud", signedOut: "lock" } as const satisfies Record<ReconnectCause, string>;

/** The strip a narrow window keeps for the pill (layout.css), as tall as its words need. */
function keepRoom(pill: HTMLDivElement | null) {
  if (!pill) return;
  const { style } = pill.ownerDocument.documentElement;
  const measure = () => style.setProperty("--reconnect-room", `calc(${pill.offsetHeight}px + 2 * var(--space-2))`);
  measure();
  const watch = new ResizeObserver(measure);
  watch.observe(pill);
  return () => {
    watch.disconnect();
    style.removeProperty("--reconnect-room");
  };
}

/**
 * A dropped live connection, said small and late: nothing for its first two minutes (it retries by itself), then a
 * pill with why (no internet here, the server not answering, signed out) and one way out. It leaves once it reconnects.
 */
export function ReconnectPill() {
  const { t } = useTranslation();
  const api = useApi();
  const connection = useRealtimeConnection();
  const status = useConnectionStatus();
  const navigate = useNavigate();
  const here = useRouterState({ select: (s) => s.location.href });
  const { cause, recheck } = useReconnectCause(status, () => reconnectCause(browserOffline(), () => api.account.me()));
  if (!cause) return null;
  return (
    <div ref={keepRoom} className="reconnect-pill" role="status">
      <span className="reconnect-pill__text ac-iconline">
        <Icon name={ICON[cause]} size={16} />
        <span>{t(`reconnect.${cause}`)}</span>
      </span>
      {cause === "signedOut" ? (
        <Button size="sm" variant="default" onClick={() => void navigate({ to: "/login", search: { redirect: here } })}>
          {t("reconnect.signIn")}
        </Button>
      ) : (
        <Button
          size="sm"
          variant="default"
          onClick={() => {
            connection?.checkAlive();
            recheck();
          }}
        >
          {t("reconnect.retry")}
        </Button>
      )}
    </div>
  );
}
