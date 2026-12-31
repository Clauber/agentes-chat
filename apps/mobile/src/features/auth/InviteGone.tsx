import { invitationStateQuery, keys, useApi, useAuthConfig, useMe, useTellInviter } from "@agenteschat/client";
import { errorText, knownErrorText } from "@agenteschat/client/lib/errors";
import { formatShortDate } from "@agenteschat/client/lib/format";
import { sendsEmail } from "@agenteschat/client/lib/join-requests";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useTranslation } from "react-i18next";
import { View } from "react-native";
import { firstName } from "@/features/shared/logic";
import { useOrgGate } from "@/providers/org";
import { Button, PersonAvatar, Text } from "@/ui";
import { AuthScaffold, CENTER } from "@/ui/auth/AuthScaffold";
import { router } from "@/ui/navigation";
import { ErrorLine, LeaveButton } from "./invite-parts";

/** An invitation that couldn't be read for a moment: never mistaken for one that's gone. */
export function InviteLoadFailed({ retry, retrying }: { retry: () => void; retrying: boolean }) {
  const { t } = useTranslation();
  return (
    <AuthScaffold title={t("common.loadFailed")} stepKey="failed">
      <Button variant="primary" wide label={t("common.retry")} loading={retrying} onPress={retry} />
      <LeaveButton />
    </AuthScaffold>
  );
}

/**
 * An invitation being read: the sign-in's own screen with its agent at work and the question's place pulsing (the
 * scaffold's bars stand in for a title not known yet), never a bare spinner on a blank page.
 */
export function InviteLoading() {
  return <AuthScaffold agentMode="run" stepKey="loading" />;
}

/**
 * The button that tells whoever invited, by email (`tell`), and what comes next once it went (`comes`). Nothing where no
 * email goes out: nobody would hear it. The sign-in or the app stays under it either way.
 */
function TellInviter({
  tell,
  label,
  comes,
  error,
}: {
  tell: ReturnType<typeof useTellInviter>;
  label: string;
  comes: string;
  error: string | null;
}) {
  const { t } = useTranslation();
  const emails = sendsEmail(useAuthConfig().data);
  const told = tell.isSuccess;
  return (
    <>
      <ErrorLine error={error} />
      {/* The two buttons 8 apart, as the kit's plated buttons are. */}
      <View style={{ gap: 8 }}>
        {emails ? (
          <>
            <Button
              variant="primary"
              wide
              label={told ? t("invite.askedNew") : label}
              disabled={told}
              loading={tell.isPending}
              onPress={() => tell.mutate()}
            />
            {told ? (
              <Text variant="small" tone="muted" style={CENTER}>
                {comes}
              </Text>
            ) : null}
          </>
        ) : null}
        <LeaveButton />
      </View>
    </>
  );
}

/**
 * An invitation or a link with no room left (ADR 0090, 0184): one press tells whoever invited, and the same link works
 * once there's room.
 */
export function InviteNoRoom({
  token,
  by,
  title,
  lead,
}: {
  token: string;
  /** Who invited, in full, where the server says it. */
  by?: string | null;
  title: string;
  lead: string;
}) {
  const { t, i18n } = useTranslation();
  const tell = useTellInviter(token);
  const told = tell.isSuccess;
  const name = by ? firstName(by) : null;
  return (
    <AuthScaffold
      title={title}
      subtitle={told ? (name ? t("invite.expiredAsked", { name }) : t("invite.expiredAskedNoName")) : lead}
      stepKey="full"
      expression={told ? "happy" : "closed"}
      hero={by ? <PersonAvatar name={by} size={72} /> : undefined}
    >
      <TellInviter
        tell={tell}
        label={name ? t("invite.tell", { name }) : t("invite.tellNoName")}
        comes={t("invite.tellComes")}
        error={tell.error ? errorText(t, tell.error, i18n.language) : null}
      />
    </AuthScaffold>
  );
}

/**
 * An email invitation the preview no longer opens (ADR 0090 §6): accepted (the workspace to open), expired (ask
 * whoever invited for a new one, where email goes out), or nothing known (cancelled, or never one), which says only
 * that.
 */
export function InviteGone({ token }: { token: string }) {
  const { t, i18n } = useTranslation();
  const api = useApi();
  const qc = useQueryClient();
  const gate = useOrgGate();
  const me = useMe();
  // Asking for a new one is an email to whoever invited: a server that sends none would never deliver it.
  const emails = sendsEmail(useAuthConfig().data);
  const state = useQuery(invitationStateQuery(api, token));
  const tell = useTellInviter(token);
  const asked = tell.isSuccess;

  if (state.isPending) return <InviteLoading />;
  if (state.isError) return <InviteLoadFailed retrying={state.isFetching} retry={() => void state.refetch()} />;
  const dead = state.data;
  if (!dead)
    return (
      <AuthScaffold title={t("invite.goneTitle")} subtitle={t("invite.goneLead")} expression="closed">
        <LeaveButton />
      </AuthScaffold>
    );
  const date = formatShortDate(i18n.language, dead.at);

  if (dead.state === "accepted") {
    const { orgId, orgName } = dead;
    const member = me.data?.organizations.some((o) => o.id === orgId) === true;
    const open = async () => {
      if (!member) return router.replace("/sign-in");
      await qc.invalidateQueries({ queryKey: keys.me });
      gate.choose(orgId);
      router.replace("/");
    };
    return (
      <AuthScaffold
        title={t("invite.usedTitle", { org: orgName })}
        subtitle={t("invite.usedLead", { date })}
        expression="happy"
      >
        {/* Signed in as someone else: opening it is that other account's. */}
        {me.data && !member ? (
          <LeaveButton />
        ) : (
          <Button variant="primary" wide label={t("invite.open", { org: orgName })} onPress={() => void open()} />
        )}
      </AuthScaffold>
    );
  }

  const by = dead.invitedBy ? firstName(dead.invitedBy) : null;
  const lead = !emails
    ? by
      ? t("invite.expiredNoEmail", { name: by })
      : t("auth.flow.expiredLeadAsk")
    : asked
      ? by
        ? t("invite.expiredAsked", { name: by })
        : t("invite.expiredAskedNoName")
      : by
        ? t("invite.expiredAsk", { name: by })
        : t("invite.expiredAskNoName");
  return (
    <AuthScaffold
      title={t("invite.expiredOn", { date })}
      subtitle={lead}
      stepKey={asked ? "asked" : "expired"}
      expression={asked ? "happy" : "closed"}
      // Who invited you, on the sky, when known: the one the new invitation is asked of.
      hero={dead.invitedBy ? <PersonAvatar name={dead.invitedBy} size={72} /> : undefined}
    >
      <TellInviter
        tell={tell}
        label={by ? t("mobile.invite.askNewOf", { name: by }) : t("invite.askNew")}
        comes={t("invite.expiredComes")}
        // A link replaced by a newer invitation, cancelled or already accepted has no one to ask.
        error={tell.error ? (knownErrorText(t, tell.error, i18n.language) ?? t("invite.askNewFailed")) : null}
      />
    </AuthScaffold>
  );
}
