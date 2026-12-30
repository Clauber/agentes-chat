# 0352. Two-step sign-in

- Status: Accepted
- Date: 2026-12-29
- Extends [0006](0006-auth-and-tenancy.md) (sign-in), [0088](0088-workspace-and-account-deletion.md) §2 (proof that it's
  the person) and [0183](0183-several-accounts-on-one-server.md) (several accounts on one browser)
- Code: `apps/server/src/two-step.ts`, `apps/server/src/routes/app/two-step.ts`, `packages/engine/src/two-step.ts`; web
  `SecondStep.tsx` and `TwoStep.tsx`, phone `features/auth/SecondStep.tsx` and `features/me/TwoStepPage.tsx`

## Context

An account opens mailboxes, repositories, computers and a vault. A password guarded it alone, and for an account without
one, a code sent to its mailbox.

## Decision

### Signing in

1. **An authenticator app's code (TOTP), or one of ten recovery codes, after the password or the emailed code.** Better
   Auth's two-factor plugin holds the sign-in, counts the tries and remembers the device; we wrote none of that. No codes
   by email or text message as the second step: the mailbox is often the first one.
2. **Google, Apple and GitHub sign-ins aren't asked, once linked.** Each asks for its own second step, which its owner
   sets there, and two apps' codes in a row would only teach people to turn ours off. It is Better Auth's default, and
   Slack too sends who signs in with Google to Google's own. **A new one is linked only from inside the account** (Your
   account): elsewhere a provider joins by its address alone, and whoever holds the mailbox could open one there and skip
   our step. Its sign-in is refused, saying so, and the person is told by email of each one linked. Who wants only our
   step unlinks the provider, and it stays unlinked.
3. **Nor is a sign-in that comes from one that passed**: another device's QR code, link or typed code, the
   browser handing over to the desktop app, and the key or link of a server's owner. API tokens, AI apps, agents'
   connections and computers never sign in, so nothing changes for them.
4. **A confirmation link confirms the address and signs nobody in** when the account has a second step: it proves the
   mailbox alone.
5. A sign-in that waits is no sign-in: no session is left, no event, access record or notice says one happened, no phone
   can register for pushes, and the account already open in the browser stays open. It lasts 10 minutes. Once it stands
   it is on record as the second step's ([0353](0353-access-records-and-recent-sign-ins.md)): by the app's code or a
   remembered device, or by a recovery code. A wrong code is counted there as a wrong password is.
6. **"Remember this device for 30 days"** on the web, counted from its last sign-in there, for each of the accounts
   a browser holds. Turning two-step sign-in off forgets every device, and so do "Sign out other devices", a new password
   (set from inside the account or by the emailed link) and "This wasn't me", the browser that asks included. Each also
   ends the sign-ins that wait for a code: one begun with the old password isn't finished after it. The phone doesn't offer it: it stays signed in,
   and signing out clears what would remember it.

### Limits

7. 5 wrong codes end the sign-in. 10 in a row, over any number of sign-ins, close the second step for 15 minutes; only
   somebody with the password gets that far. A code from the app works once, whatever for: the one that signed
   in, or turned it on, neither turns it off nor makes new recovery codes. A signed-in person has 5 wrong codes or
   passwords in 15 minutes to change it, and Better Auth's own paths for that, and for trying a code with a session, are
   closed. Whoever has the password can keep the second step closed so, recovery codes included, for as long as it works:
   the account is told by email when wrong codes close it, once a day at most, and a new password by email ends it.

### Setting it up and turning it off

8. **Setting it up takes proof that it's them**: a sign-in in the last 10 minutes, else the password, else (no password) a
   code by email. Somebody at an open session can't lock its owner out. It is on from the app's first right code, which
   answers the recovery codes, once. **Where the server sends email, the address is confirmed first**: whoever signed up with
   somebody else's address would otherwise lock its owner out, whom a reset by email gives the account back to
   ([0006](0006-auth-and-tenancy.md)). A server that sent none and later does keeps the second steps set up before.
9. **Turning it off, or new recovery codes, takes a code**, never the password or the session alone.
10. Every change is a line in the audit log of each of the person's workspaces (`auth.two_step`) and an email to them. A
    recovery code used to sign in counts as one, with how many are left, and so does a provider linked.
11. The secret and the recovery codes are encrypted (authenticated, XChaCha20-Poly1305, by Better Auth) with a key derived
    from `AGENTES_SECRET`, as the server's own key for its other secrets is. A copy of the database opens none of them. A new
    `AGENTES_SECRET` makes them unreadable, with everything else it protects.
12. **"This wasn't me"** (ADR 0088) takes back a second step set up since the change of address it undoes, with its line in
    the audit logs and no email: the page it was pressed on says it. One set up
    before stays, even minutes before: its press proves the old mailbox alone, and somebody who sets up two steps and then
    leaves a mailbox others read would lose both to them. Its cost: a thief with the password who set theirs up first
    leaves the owner to the 7 days below.

### The app and the codes are lost

13. A recovery code is the way in. With those lost too, there is one way, the same for everybody: after the password, a
    code emailed to the account's address, then **7 days**. Then the second step goes off by itself. The email says the
    day, every device still signed in shows it over its pages and keeps it on with one press, and so does a sign-in with
    the app. **The mailbox alone can start it**, since it resets the password too. What holds against a stolen mailbox is
    the 7 days and that the reset signs every device out: the owner is asked to sign in again, and their app's code then
    stops it.
14. **Nobody can make it sooner, support and the operator API included**: there is no screen, call or tool for it. What
    can't be done can't be talked into. Support's answer is to point to "I lost the app and the codes".
15. On a server that sends no email the way isn't offered. Whoever has the database says so there (`SELF_HOSTING.md`),
    which they could always do.

### A workspace that asks for it

16. **An owner may ask it of everybody** (Settings › Workspace), once their own is on, and sees how many people have none.
    Whoever has none meets it when they next open the workspace: set it up, go to another workspace, or sign out. Whoever
    hasn't confirmed their address yet meets it once they have.
17. **The apps lead, the server refuses nothing.** Nobody loses access: work in progress isn't interrupted, and an older
    phone app that knows nothing of it keeps working. The cost is that a member can go around the screen with their own
    session and the API. It isn't a protection against a stolen password either way: whoever has it, on an account with
    no second step, would set theirs up.

## Consequences

- No setup on any server: no variable, no service. The table `two_factors` holds one row a person.
- An app from before this reads a sign-in that waits as done and then finds nobody signed in. The way in there is another
  device's QR code, or updating the app.
- Not done: passkeys, a list of remembered devices, and asking for a second step again before a sensitive action.
