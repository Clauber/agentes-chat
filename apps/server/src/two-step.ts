import type { RateLimiter } from "@agenteschat/adapters";
import type { Config } from "@agenteschat/config";
import { and, type Database, eq, schema } from "@agenteschat/db";
import {
  askTwoStepOff,
  ConflictError,
  type EmailLocale,
  ForbiddenError,
  generateConnectCode,
  hasPassword,
  isAgentesCloud,
  isEmailVerified,
  keepTwoStep,
  normalizeUserCode,
  RECOVERY_CODES,
  sendProofCode,
  sha256,
  spendProofCode,
  TooManyError,
  type TwoStepDeps,
  tellTwoStep,
  turnTwoStepOff,
  turnTwoStepOn,
  twoStepRow,
  twoStepWentOff,
  ValidationError,
} from "@agenteschat/engine";
import { createOTP } from "@better-auth/utils/otp";
import type { BetterAuthPlugin } from "better-auth";
import { APIError, createAuthEndpoint, createAuthMiddleware, formCsrfMiddleware, isAPIError } from "better-auth/api";
import { deleteSessionCookie, type setSessionCookie } from "better-auth/cookies";
import { generateRandomString, symmetricDecrypt, symmetricEncrypt } from "better-auth/crypto";
import { twoFactor } from "better-auth/plugins/two-factor";
import { z } from "zod";
import { type Auth, signedInLately } from "./auth";

/**
 * Two-step sign-in (ADR 0352): after the password, or the code that stands in for one, a code from the person's
 * authenticator app or a recovery code. Better Auth's two-factor plugin holds a sign-in until the code is right, counts
 * the tries (5 a sign-in, then 10 wrong ones in a row lock the account's second step for 15 minutes) and remembers a
 * device for 30 days. Setting it up and turning it off go through `/api/app/me/two-step`, with our own proofs, so the
 * plugin's paths for them are off over HTTP.
 */
type Ctx = Parameters<typeof setSessionCookie>[0];

/**
 * The sign-ins that prove one thing alone. A provider's asks for its own second step (one not linked yet joins such an
 * account only from inside it: auth.ts `account.create`), and a sign-in one device hands another already passed ours.
 */
const HELD_PATHS = new Set(["/sign-in/email", "/sign-in/email-code"]);
const waitsForSecondStep = (path: string | undefined) => path !== undefined && HELD_PATHS.has(path);
const CONFIRM_LINK = "/verify-email";
/** The paths whose session may be taken back within the request: it signs in only once their hooks here let it stand. */
export const mayNotStand = (path: string | undefined) => waitsForSecondStep(path) || path === CONFIRM_LINK;
/** A session that stands, with the request that made it and, where its path doesn't say it, how it was proven. */
export type SignedIn = (
  session: { id: string; userId: string },
  context: { path?: string; params?: unknown; body?: unknown; headers?: Headers | null } | null | undefined,
  way?: schema.AccessWay,
) => Promise<void>;
const VERIFY_TOTP = "/two-factor/verify-totp";
const VERIFY_RECOVERY = "/two-factor/verify-backup-code";
/** What the plugin answers to a code that isn't right. */
const WRONG_CODES: ReadonlySet<unknown> = new Set(["INVALID_CODE", "INVALID_BACKUP_CODE"]);
const isVerify = (path: string | undefined) => path === VERIFY_TOTP || path === VERIFY_RECOVERY;

export const TWO_STEP_CLOSED_PATHS = [
  "/two-factor/enable",
  "/two-factor/disable",
  "/two-factor/get-totp-uri",
  "/two-factor/generate-backup-codes",
  "/two-factor/send-otp",
  "/two-factor/verify-otp",
];

/** Turning it on with an address never confirmed (mirrored in packages/client errors.ts). */
const TWO_STEP_CONFIRM_EMAIL = "two_step.confirm_email";
/** An authenticator's code is good for the 30 seconds before and after its own: used once, it is spent for all of them. */
const CODE_LIVES_MS = 90_000;
/** A right code of the app's, used already (`spendAppCode`): the next one works. */
const CODE_USED = "two_step.code_used";
const CODE_USED_MESSAGE = "This code was already used. Wait for the app's next one.";
/** How often an account is told that wrong codes closed its second step: whoever closes it can again every 15 minutes. */
const LOCK_TOLD = { limit: 1, windowMs: 86_400_000 };
/** Codes a signed-in person may try in 15 minutes to change their second step. */
const PROOF_TRIES = { limit: 5, windowMs: 15 * 60_000 };

const sessionCookie = (ctx: Ctx) => ctx.context.authCookies.sessionToken;

/** Who the sign-in under way is, by the cookie the password left; null when it ran out. */
async function heldUser(ctx: Ctx) {
  const cookie = ctx.context.createAuthCookie("two_factor");
  const id = await ctx.getSignedCookie(cookie.name, ctx.context.secret);
  const held = id ? await ctx.context.internalAdapter.findVerificationValue(id) : null;
  if (!held || held.expiresAt <= new Date()) return null;
  return ctx.context.internalAdapter.findUserById(held.value);
}

/** The session this browser came with stays its own when the sign-in it asked for waits for a code (ADR 0183). */
async function keepSessionBefore(ctx: Ctx) {
  const { name, attributes } = sessionCookie(ctx);
  const token = await ctx.getSignedCookie(name, ctx.context.secret);
  if (token) await ctx.setSignedCookie(name, token, ctx.context.secret, attributes);
}

/** The app's 6 digits as typed, some with the space their app shows. */
const appDigits = (typed: string) => typed.replace(/\s/g, "");

/**
 * Whether this code of `userId`'s app was still unused, which it no longer is: one code signs in, or proves one change,
 * never both (RFC 6238 §5.2).
 */
const spendAppCode = async (rateLimiter: RateLimiter, userId: string, typed: string) =>
  (
    await rateLimiter.consume(`two-step-code:${userId}:${sha256(appDigits(typed))}`, {
      limit: 1,
      windowMs: CODE_LIVES_MS,
    })
  ).allowed;

/**
 * Better Auth keeps one "remember this device" a browser, which the next account to sign in there throws away: a browser
 * holds several (ADR 0183), so each account gets a cookie of its own.
 */
const trustCookieOf =
  (ctx: Ctx, userId: string): Ctx["context"]["createAuthCookie"] =>
  (name, attributes) =>
    ctx.context.createAuthCookie(
      name === "trust_device" ? `trust_device_${sha256(userId).slice(0, 16)}` : name,
      attributes,
    );

/**
 * The plugins, first in Better Auth's list: the multi-session one after them must see no session of a sign-in that
 * waits. `onSignedIn`: a session that stands, told only once no code is missing. `refused`: a wrong code at the second
 * step, counted on the account as a wrong password is.
 */
export function twoStepSignIn(deps: {
  db: Database;
  config: Config;
  rateLimiter: RateLimiter;
  emailDelivers: boolean;
  onSignedIn: SignedIn;
  refused: (email: string, headers: Headers | undefined) => void;
}): BetterAuthPlugin[] {
  const { db, config, rateLimiter } = deps;
  const told: TwoStepDeps = { db, publicUrl: config.PUBLIC_URL, emailDelivers: deps.emailDelivers };
  const plugin = twoFactor({ issuer: issuerOf(config) });
  // Better Auth's own gate, on our paths: it knows only its own sign-ins.
  const [gate] = plugin.hooks.after;
  const signedIn = createAuthMiddleware(async (ctx) => {
    const fresh = ctx.context.newSession;
    if (fresh) {
      // A confirmation link opened where its account is signed in already makes no session.
      if (fresh.session.token === (await ctx.getSignedCookie(sessionCookie(ctx).name, ctx.context.secret))) return;
      // It asked for no code: this device was remembered at an earlier second step.
      const remembered = waitsForSecondStep(ctx.path) && fresh.user.twoFactorEnabled;
      await deps.onSignedIn(fresh.session, ctx, remembered ? "second_step" : undefined);
    } else if ((ctx.context.returned as { twoFactorRedirect?: unknown } | null)?.twoFactorRedirect)
      await keepSessionBefore(ctx);
  });
  return [
    {
      id: "two-step-before",
      hooks: {
        before: [
          {
            matcher: (ctx) => isVerify(ctx.path),
            handler: createAuthMiddleware(async (ctx) => {
              const typed = String((ctx.body as { code?: unknown } | undefined)?.code ?? "");
              const user = await heldUser(ctx);
              if (user && ctx.path === VERIFY_TOTP) {
                if (!(await spendAppCode(rateLimiter, user.id, typed))) {
                  deps.refused(user.email, ctx.headers);
                  throw new APIError("UNAUTHORIZED", { code: CODE_USED, message: CODE_USED_MESSAGE });
                }
              }
              // Without the browser's session the plugin checks the sign-in that waits, never the account already in:
              // with one it would tell whoever holds it whether a code is right, uncounted.
              const cookie = (ctx.headers?.get("cookie") ?? "")
                .split(/;\s*/)
                .filter((pair) => !pair.startsWith(`${sessionCookie(ctx).name}=`))
                .join("; ");
              const code = ctx.path === VERIFY_RECOVERY ? recoveryCode(typed) : appDigits(typed);
              // A variable: Better Auth merges `context` too, which its type leaves out.
              const changed = {
                headers: new Headers({ cookie }),
                body: { ...ctx.body, code },
                ...(user ? { context: { createAuthCookie: trustCookieOf(ctx, user.id) } } : {}),
              };
              return { context: changed };
            }),
          },
        ],
        after: [
          {
            // Asked to go off days ago (`askTwoStepOff`): it goes before this sign-in is asked for a code.
            matcher: (ctx) => waitsForSecondStep(ctx.path),
            handler: createAuthMiddleware(async (ctx) => {
              const fresh = ctx.context.newSession;
              if (!fresh?.user.twoFactorEnabled || !(await twoStepWentOff(told, fresh.user.id))) return;
              ctx.context.setNewSession({ ...fresh, user: { ...fresh.user, twoFactorEnabled: false } });
            }),
          },
        ],
      },
    },
    {
      ...plugin,
      hooks: {
        after: [
          ...(gate
            ? [
                {
                  matcher: (ctx: { path?: string }) => waitsForSecondStep(ctx.path),
                  handler: ((ctx: Ctx) => {
                    const userId = ctx.context.newSession?.user.id;
                    if (!userId) return gate.handler(ctx);
                    const context = {
                      ...ctx.context,
                      createAuthCookie: trustCookieOf(ctx, userId),
                      setNewSession: (session: Parameters<Ctx["context"]["setNewSession"]>[0]) =>
                        ctx.context.setNewSession(session),
                    };
                    return gate.handler({ ...ctx, context } as Ctx);
                  }) as typeof gate.handler,
                },
              ]
            : []),
          {
            // A right code: whoever asked for it to go off didn't lose everything, or wasn't them. A wrong one is
            // counted; past the tries it isn't looked at, so it isn't.
            matcher: (ctx) => isVerify(ctx.path),
            handler: createAuthMiddleware(async (ctx) => {
              const userId = ctx.context.newSession?.user.id;
              if (!userId) {
                const { returned } = ctx.context;
                if (!isAPIError(returned) || !WRONG_CODES.has(returned.body?.code)) return;
                const user = await heldUser(ctx);
                if (!user) return;
                deps.refused(user.email, ctx.headers);
                // The one that closes it for a while: whoever typed them got past the password, so its owner hears it.
                const lockedUntil = (await twoStepRow(db, user.id))?.lockedUntil;
                if (!lockedUntil || lockedUntil <= new Date()) return;
                if ((await rateLimiter.consume(`two-step-locked:${user.id}`, LOCK_TOLD)).allowed)
                  await tellTwoStep(db, told, user.id, "locked");
                return;
              }
              await keepTwoStep(told, userId);
              if (ctx.path !== VERIFY_RECOVERY) return;
              const left = (await recoveryCodes(ctx.context.secretConfig, db, userId)).length;
              await db.transaction((tx) => tellTwoStep(tx, told, userId, "recovery", { left }));
            }),
          },
          {
            // A confirmation link signs in whoever opens it: it reached the mailbox alone, so with a second step it
            // confirms the address and signs nobody in.
            matcher: (ctx) => ctx.path === CONFIRM_LINK,
            handler: createAuthMiddleware(async (ctx) => {
              const fresh = ctx.context.newSession;
              if (!fresh?.user.twoFactorEnabled) return;
              const before = await ctx.getSignedCookie(sessionCookie(ctx).name, ctx.context.secret);
              if (before === fresh.session.token) return;
              deleteSessionCookie(ctx, true);
              await ctx.context.internalAdapter.deleteSession(fresh.session.token);
              ctx.context.setNewSession(null);
              await keepSessionBefore(ctx);
            }),
          },
          // Last: what the ones above took back signed nobody in.
          { matcher: (ctx) => mayNotStand(ctx.path), handler: signedIn },
        ],
      },
    } satisfies BetterAuthPlugin,
    ...(deps.emailDelivers ? [lostEverything(told, config, rateLimiter, deps.refused)] : []),
  ];
}

/**
 * `POST /api/auth/two-factor/lost`, in a sign-in that waits for its code: the app and every recovery code are lost.
 * Without `code` it emails one to the account's address; with it, two-step sign-in goes off in 7 days (`offAt`). Nobody
 * can make it sooner, and an account already waiting answers its day at once.
 */
function lostEverything(
  told: TwoStepDeps,
  config: Config,
  rateLimiter: RateLimiter,
  refused: (email: string, headers: Headers | undefined) => void,
) {
  const { db } = told;
  return {
    id: "two-step-lost",
    endpoints: {
      twoStepLost: createAuthEndpoint(
        "/two-factor/lost",
        { method: "POST", body: z.object({ code: z.string().max(32).optional() }), use: [formCsrfMiddleware] },
        async (ctx) => {
          const user = await heldUser(ctx);
          if (!user) {
            throw new APIError("UNAUTHORIZED", {
              code: "INVALID_TWO_FACTOR_COOKIE",
              message: "Sign in again to go on",
            });
          }
          const row = await twoStepRow(db, user.id);
          if (row?.offAt) return ctx.json({ offAt: row.offAt.toISOString() });
          try {
            if (ctx.body.code) {
              await spendProofCode({ db }, user.id, "two-step", ctx.body.code.replace(/\D/g, ""), user.email);
              const offAt = await askTwoStepOff(told, user.id);
              return ctx.json({ offAt: offAt?.toISOString() ?? null });
            }
            const sent = await sendProofCode({ db, rateLimiter }, user.id, "two-step", {
              bound: user.email,
              template: (code, account) => codeEmail(config, code, account),
            });
            return ctx.json(sent);
          } catch (error) {
            if (ctx.body.code && error instanceof ValidationError) refused(user.email, ctx.headers);
            throw proofRefusal(error);
          }
        },
      ),
    },
  } satisfies BetterAuthPlugin;
}

const codeEmail = (config: Config, code: string, account: { email: string; locale: EmailLocale }) => ({
  kind: "two_step_code" as const,
  locale: account.locale,
  code,
  email: account.email,
  support: config.SUPPORT_EMAIL ?? null,
  url: config.PUBLIC_URL.replace(/\/$/, ""),
});

/** An emailed code's refusal (`reauth.code_*`) as Better Auth answers, its code kept for the apps. */
export function proofRefusal(error: unknown): unknown {
  if (error instanceof TooManyError) {
    const retryIn = typeof error.params?.retryIn === "number" ? error.params.retryIn : undefined;
    return new APIError(
      "TOO_MANY_REQUESTS",
      { code: error.code, message: error.message, ...(retryIn ? { retryIn } : {}) },
      retryIn ? { "Retry-After": String(retryIn) } : undefined,
    );
  }
  if (error instanceof ValidationError)
    return new APIError("BAD_REQUEST", { code: error.code, message: error.message });
  if (error instanceof ConflictError) return new APIError("CONFLICT", { code: error.code, message: error.message });
  return error;
}

/** The account's name in the authenticator app: a self-hosted server's says which one, for who has several. */
const issuerOf = (config: Config) =>
  isAgentesCloud(config.PUBLIC_URL) ? "agentes.chat" : `agentes.chat ${new URL(config.PUBLIC_URL).hostname}`;

type SecretKey = Parameters<typeof symmetricDecrypt>[0]["key"];
const recoveryCode = (typed: string) => {
  const code = normalizeUserCode(typed);
  return `${code.slice(0, 4)}-${code.slice(4)}`;
};
const newRecoveryCodes = () => Array.from({ length: RECOVERY_CODES }, generateConnectCode);
const sealCodes = (key: SecretKey, codes: string[]) => symmetricEncrypt({ key, data: JSON.stringify(codes) });
async function recoveryCodes(key: SecretKey, db: Database, userId: string): Promise<string[]> {
  const row = await twoStepRow(db, userId);
  return row ? (JSON.parse(await symmetricDecrypt({ key, data: row.backupCodes })) as string[]) : [];
}

const isRight = async (key: SecretKey, sealed: string, code: string) =>
  createOTP(await symmetricDecrypt({ key, data: sealed })).verify(appDigits(code));

/** A signed-in person's second step (`/api/app/me/two-step`). */
export function twoStepAccount(auth: Auth, told: TwoStepDeps, rateLimiter: RateLimiter, config: Config) {
  const { db } = told;
  const { twoFactors, users } = schema;
  const key = async () => (await auth.$context).secretConfig;
  const wrong = () => new ValidationError("That code isn't right.", "two_step.code_wrong");
  /** Runs `check` within the account's tries, giving the try back when the code was right. */
  const counted = async (userId: string, check: () => Promise<boolean>) => {
    const tries = `two-step-proof:${userId}`;
    if (!(await rateLimiter.consume(tries, PROOF_TRIES)).allowed) {
      throw new TooManyError("Too many tries. Try again in a few minutes.", "two_step.tries");
    }
    if (!(await check())) throw wrong();
    await rateLimiter.release(tries);
  };
  /** Whether the app's `code` is right, spending it. */
  const appCodeRight = async (userId: string, sealed: string, code: string) => {
    if (!(await isRight(await key(), sealed, code))) return false;
    if (!(await spendAppCode(rateLimiter, userId, code))) throw new ValidationError(CODE_USED_MESSAGE, CODE_USED);
    return true;
  };
  /** Proves it is them with a code from the app or a recovery code, which is spent. */
  const prove = (userId: string, typed: string) =>
    counted(userId, async () => {
      const row = await twoStepRow(db, userId);
      if (!row?.verified) return false;
      if (/^\d{6}$/.test(appDigits(typed))) return appCodeRight(userId, row.secret, typed);
      const codes = await recoveryCodes(await key(), db, userId);
      const code = recoveryCode(typed);
      if (!codes.includes(code)) return false;
      const left = await sealCodes(
        await key(),
        codes.filter((c) => c !== code),
      );
      // Only over the codes just read: the same one sent twice at once is spent once.
      const spent = await db
        .update(twoFactors)
        .set({ backupCodes: left })
        .where(and(eq(twoFactors.id, row.id), eq(twoFactors.backupCodes, row.backupCodes)))
        .returning({ id: twoFactors.id });
      return spent.length > 0;
    });

  return {
    async state(userId: string) {
      await twoStepWentOff(told, userId);
      const row = await twoStepRow(db, userId);
      if (!row?.verified) return { on: false, codesLeft: 0, offAt: null };
      const codes = await recoveryCodes(await key(), db, userId);
      return { on: true, codesLeft: codes.length, offAt: row.offAt?.toISOString() ?? null };
    },
    /**
     * A new secret to put in the app; nothing asks for it until its first right code (`confirm`). Somebody at an open
     * session must not be able to lock its owner out, so past a fresh sign-in it takes the password, or for an account
     * with none the code emailed to it.
     */
    async start(
      { id: userId, email }: { id: string; email: string },
      headers: Headers,
      proof: { password?: string; code?: string },
    ) {
      // Whoever made an account with somebody else's address must not lock its owner out: until the address is
      // confirmed, a reset by email gives the account to who holds the mailbox (ADR 0006), and a second step stops it.
      if (told.emailDelivers && !(await isEmailVerified(db, userId)))
        throw new ForbiddenError("Confirm your email first", TWO_STEP_CONFIRM_EMAIL);
      if (!(await signedInLately(auth, headers, userId))) {
        if (await hasPassword(db, userId)) {
          const { password } = proof;
          if (!password) throw new ForbiddenError("Give your password to confirm it's you", "reauth.password");
          await counted(userId, () =>
            auth.api.verifyPassword({ body: { password }, headers }).then(
              () => true,
              () => false,
            ),
          ).catch((error: unknown) => {
            if (error instanceof ValidationError)
              throw new ForbiddenError("That password isn't right", "reauth.password");
            throw error;
          });
        } else if (told.emailDelivers) {
          if (!proof.code) throw new ForbiddenError("Type the code we emailed you", "reauth.code");
          await spendProofCode({ db }, userId, "two-step-on", proof.code, email);
        } else throw new ForbiddenError("Sign in again to turn on two-step sign-in", "reauth.sign_in");
      }
      // 160 bits, as RFC 4226 asks: 32 characters where it has to be typed.
      const secret = generateRandomString(20);
      const sealed = {
        secret: await symmetricEncrypt({ key: await key(), data: secret }),
        backupCodes: await sealCodes(await key(), []),
        createdAt: new Date(),
      };
      const [row] = await db
        .insert(twoFactors)
        .values({ id: crypto.randomUUID(), userId, ...sealed })
        .onConflictDoUpdate({ target: twoFactors.userId, set: sealed, setWhere: eq(twoFactors.verified, false) })
        .returning({ id: twoFactors.id });
      if (!row) throw new ConflictError("Two-step sign-in is already on", "two_step.on");
      const uri = createOTP(secret).url(issuerOf(config), email);
      return { uri, secret: new URL(uri).searchParams.get("secret") ?? "" };
    },
    async sendCode(userId: string) {
      if (!told.emailDelivers) throw new ConflictError("This server sends no email");
      const [user] = await db.select({ email: users.email }).from(users).where(eq(users.id, userId));
      return sendProofCode({ db, rateLimiter }, userId, "two-step-on", {
        bound: user?.email,
        template: (code, account) => ({ ...codeEmail(config, code, account), on: true as const }),
      });
    },
    /** The app's first right code turns it on; its recovery codes are answered this once. */
    async confirm(userId: string, code: string) {
      const row = await twoStepRow(db, userId);
      if (!row || row.verified) throw new ConflictError("Start again to turn it on", "two_step.start_again");
      await counted(userId, () => appCodeRight(userId, row.secret, code));
      const codes = newRecoveryCodes();
      if (!(await turnTwoStepOn(told, userId, await sealCodes(await key(), codes))))
        throw new ConflictError("Two-step sign-in is already on", "two_step.on");
      return codes;
    },
    async newCodes(userId: string, code: string) {
      await prove(userId, code);
      const codes = newRecoveryCodes();
      const backupCodes = await sealCodes(await key(), codes);
      await db.transaction(async (tx) => {
        await tx.update(twoFactors).set({ backupCodes }).where(eq(twoFactors.userId, userId));
        await tellTwoStep(tx, told, userId, "codes");
      });
      return codes;
    },
    async off(userId: string, code: string) {
      await prove(userId, code);
      await turnTwoStepOff(told, userId);
    },
    keep: (userId: string) => keepTwoStep(told, userId),
  };
}
