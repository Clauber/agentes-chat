import { ApiError, type Message, outbox } from "@agenteschat/client";
import { answerWithin, sendRetries, sendWaits } from "@agenteschat/client/lib/errors";
import * as Notifications from "expo-notifications";
import { createApi } from "@/lib/api";
import { outboxStoreFor } from "@/lib/outbox";
import { type PushData, readPushData } from "@/lib/push-payload";
import { placeAccounts, placeKey, placeOfPush } from "@/lib/server";
import { setupI18n } from "@/providers/i18n";

/** What was done with a message's notification in Android Auto (`CarService` in modules/push-faces, ADR 0354). */
export interface CarNotice {
  /** The push's data, as it came. */
  push: string;
  /** Who the message is from. */
  name?: string;
  /** The answer as the car made it out, and the id it goes with. None: the message was heard, and that's all. */
  words?: string;
  clientId?: string;
}

/** How long it goes on trying, a tunnel's worth: Android stops the service that runs this soon after. */
const TRIES_MS = 45_000;
const ANSWER_MS = 12_000;
const AGAIN_MS = 3_000;

const sleep = (ms: number) => new Promise<void>((done) => setTimeout(done, ms));

/**
 * What the server answers `send` with, sent again while no answer comes. It throws the server's refusal or, once it has
 * been too long, the last failure. A slow answer counts whichever try it is to: told that their words didn't go, the
 * person would say them again.
 */
async function untilAnswered<T>(send: () => Promise<T>, wait: (ms: number) => Promise<void>): Promise<T> {
  const until = Date.now() + TRIES_MS;
  let answered: (answer: { value: T }) => void = () => undefined;
  const late = new Promise<{ value: T }>((resolve) => {
    answered = resolve;
  });
  for (;;) {
    const sent = send().then((value) => ({ value }));
    sent.then(answered, () => undefined);
    try {
      return (await answerWithin(Promise.race([sent, late]), ANSWER_MS)).value;
    } catch (error) {
      if ((!sendWaits(error) && !sendRetries(error)) || Date.now() + AGAIN_MS > until) throw error;
      const answer = await Promise.race([late, wait(AGAIN_MS)]);
      if (answer) return answer.value;
    }
  }
}

function dataOf(push: string): PushData {
  try {
    return readPushData(JSON.parse(push));
  } catch {
    return {};
  }
}

/**
 * Tells the server, as the account the push was for, what the person did with a message in their car: they heard it, or
 * they answered it. An answer waits in the app's outbox from before its first try, so none is lost: whatever keeps it
 * from going, the app sends it when it opens there, and until then a notification says so.
 */
export async function carNotice({ push, name, words, clientId }: CarNotice, wait = sleep): Promise<void> {
  const data = dataOf(push);
  const { orgId, channelId, threadId, messageId, dmId, notificationId } = data;
  const place = placeOfPush(data);
  if (!place || !orgId || !channelId) return;
  const api = createApi(place);

  if (words && clientId) {
    const me = placeAccounts()[place]?.id ?? data.user ?? "";
    const kept = keep(place, orgId, {
      id: `local-${clientId}`,
      channelId,
      threadId: threadId ?? null,
      author: { type: "person", id: me },
      body: words,
      mentionedAgentIds: [],
      agentRunId: null,
      meta: { aloud: true },
      clientId,
      createdAt: new Date().toISOString(),
    });
    const post = (replyTo?: string) =>
      untilAnswered(
        () =>
          api.chat.post(orgId, channelId, {
            body: words,
            clientId,
            aloud: true,
            ...(threadId ? { threadId } : {}),
            ...(replyTo ? { replyTo } : {}),
          }),
        wait,
      );
    try {
      // In a channel, what it answers: others read there too, and whoever is quoted is who it is for. A run that failed
      // names what the person asked themselves.
      const own = data.kind === "run_failed";
      await post(dmId || threadId || own ? undefined : messageId).catch((error: unknown) => {
        if (error instanceof ApiError && error.code === "message.reply_not_found") return post();
        throw error;
      });
      kept.drop();
    } catch {
      await tellUnsent(data, name);
      return;
    }
  }

  // Heard: the conversation with them, or that thread, up to that message. In a channel only that message was.
  const read = async () => {
    try {
      if (notificationId && messageId) return await api.car?.heard(orgId, notificationId, messageId);
    } catch (error) {
      // A server from before the car reads all of it.
      if (!(error instanceof ApiError) || error.status !== 404) throw error;
    }
    if (threadId) return api.reads?.markThreadRead(orgId, threadId);
    if (dmId) return api.dms.markRead(orgId, channelId);
    if (notificationId) await api.notifications.read(orgId, notificationId, true);
  };
  await untilAnswered(read, wait).catch(() => undefined);
}

/** Leaves an answer in the outbox of its place: the one on screen, or the file it opens from. */
function keep(place: string, orgId: string, message: Message) {
  const clientId = message.clientId ?? "";
  const here = () => outbox.open && place === placeKey();
  if (here()) outbox.add(orgId, message);
  else outbox.leaveIn(outboxStoreFor(place), orgId, message);
  return {
    // The app may have opened there meanwhile, and taken it up.
    drop: () => (here() ? outbox.remove(clientId) : outbox.takeFrom(outboxStoreFor(place), clientId)),
  };
}

async function tellUnsent(data: PushData, name = "") {
  const i18n = setupI18n();
  await Notifications.scheduleNotificationAsync({
    content: {
      title: i18n.t("mobile.car.unsentTitle", { name }),
      body: i18n.t("mobile.car.unsentText"),
      data: { ...data },
    },
    trigger: { channelId: "default" },
  }).catch(() => undefined);
}
