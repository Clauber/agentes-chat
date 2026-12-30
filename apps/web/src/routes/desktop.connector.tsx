import { createFileRoute } from "@tanstack/react-router";
import { DesktopConnectorPage } from "@/pages/DesktopConnectorPage";

const text = (value: unknown, max = 2000) => (typeof value === "string" && value.length <= max ? value : undefined);

/**
 * The app's window, opened by the app with what a connector's provider sent back to the browser
 * (`agenteschat://desktop/connectors/oauth`, deep_link.rs): it finishes the connection with the window's session.
 */
export const Route = createFileRoute("/desktop/connector")({
  validateSearch: (
    search: Record<string, unknown>,
  ): { org?: string; state?: string; code?: string; iss?: string; error?: string } => ({
    org: text(search.org),
    state: text(search.state),
    code: text(search.code, 8000),
    iss: text(search.iss),
    error: text(search.error),
  }),
  component: function DesktopConnector() {
    return <DesktopConnectorPage {...Route.useSearch()} />;
  },
});
