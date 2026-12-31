import type { ApiClient, MailAccount } from "@agenteschat/client";
import type { Meta, StoryObj } from "@storybook/react-vite";
import { fakeMailOf } from "../../test/fake-api";
import { MAIL_PROVIDERS } from "../../test/fakes/mail";
import { ADA_ID, ORG_ID, screen } from "../app";
import { dialogOpen, press } from "../plays";
import { edited } from "../shell/shell";

const meta = {
  title: "Web/AI accounts/Mail connect",
  parameters: {
    covers: { route: "/org/$orgId/settings/$section", files: ["components/MailConnect.tsx"] },
  },
} satisfies Meta;
export default meta;

/** The app store over Settings › Apps (ADR 0016, addendum of 2026-12-13), at a service's page with `app`. */
const STORE = `/org/${ORG_ID}/settings/connectors?apps=store`;

/** A server that connects mailboxes: Gmail and Outlook by their sign-in, iCloud and any other by app password. */
const mailOn = (api: ApiClient) => {
  const mail = fakeMailOf.get(api);
  if (mail) mail.providers = MAIL_PROVIDERS;
};

const connect = (name: string): StoryObj =>
  screen(`${STORE}&app=mail-${name.toLowerCase()}`, {
    prepare: mailOn,
    play: async () => {
      await dialogOpen();
      await press(`Connect ${name}`);
      await dialogOpen(new RegExp(`Connect ${name}`));
    },
  });

/** iCloud: the address and an app password, with where to make one. */
export const ICloud: StoryObj = connect("iCloud");

/** Gmail: signing in happens on Google's page. */
export const Gmail: StoryObj = connect("Gmail");

/** Back from Google: which agent uses the mailbox. `adaIs`: whose agent Ada is, who leads the list. */
const whichAgent = (adaIs: string): StoryObj =>
  screen(`/org/${ORG_ID}/settings/connectors?mail=connected&account=mail-1`, {
    state: edited((s) => {
      const ada = s.agents.find((a) => a.id === ADA_ID);
      if (ada) ada.ownerUserId = adaIs;
    }),
    prepare: (api) => {
      mailOn(api);
      const mail = fakeMailOf.get(api);
      if (mail)
        mail.accounts = [
          {
            id: "mail-1",
            provider: "gmail",
            via: "composio",
            preset: null,
            address: "walter@example.com",
            label: "walter@example.com",
            offActions: [],
            askActions: [],
            aliases: [],
            defaultFrom: null,
            status: "active",
            lastError: null,
            createdAt: new Date().toISOString(),
            ownerUserId: "u-walter",
            agents: [],
          } satisfies MailAccount,
        ];
    },
    play: async () => {
      await dialogOpen(/Which agent uses it/);
    },
  });

/** An agent of the person's own is picked, with the routine that starts with them. */
export const WhichAgent: StoryObj = whichAgent("u-walter");

/** No agent of the person's own: nobody is picked until they pick. */
export const WhichAgentNoneOfMine: StoryObj = whichAgent("u-joao");
