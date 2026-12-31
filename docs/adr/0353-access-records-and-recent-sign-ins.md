# 0353. Access records and a person's recent sign-ins

- Status: Accepted
- Date: 2026-12-29
- Extends [0006](0006-auth-and-tenancy.md) (sign-in), [0056](0056-operator-api-and-external-provisioning.md) (the operator API) and
  [0088](0088-workspace-and-account-deletion.md) (deleting an account)
- Code: `packages/engine/src/access-records.ts`, `apps/server/src/http/access-from.ts`, the hooks in
  `apps/server/src/auth.ts`; web `apps/web/src/components/RecentSignIns.tsx`, phone
  `apps/mobile/src/features/me/RecentSignIns.tsx`

## Context

A session row says from which address it began and goes at sign-out, so nothing said afterwards from where an account had
been used. A person who suspects somebody else is in their account had nowhere to look. And whoever runs an internet
application for profit for people in Brazil has to keep the date, time and address of each use for 6 months, in secrecy
and in a controlled environment, and hand them over only by court order (Marco Civil da Internet, Lei 12.965/2014, arts.
5 VIII, 10, 11 and 15).

## Decision

### The record

1. **One row per account, day (UTC), address, program and way** (`access_records`), with its first and last time. The
   program is what the request says of itself in words (browser, desktop app, phone app, an AI app by its name; the
   system), never the whole User-Agent. The way is `used` for signed-in requests, `failed` for refused passwords and codes
   (counted), or how a sign-in was proven.
2. **No request waits for it and none runs a query more.** The use is noted in the process's memory where the session is
   read: `sessionOf` for our own routes, Better Auth's `after` hook for its routes and for a live connection as it opens
   (the chat's socket, a computer's screen, a terminal). Once a minute one statement writes, for everyone, the uses that are new and
   those whose last time moved and was written over 15 minutes ago. A stop writes the rest. A crash loses at most that:
   the last minute's new addresses, 15 minutes of a known one's last time. A test counts the queries of a request with
   the records on and off. AI apps and personal tokens are noted at their own gate, which already reads the grant, and at
   the one-time link an app sends a file to. A use Postgres refuses for what it says is dropped alone: the statement is
   everybody's.
3. **Sign-ins are written as they happen**, since they are few and the notice below depends on them. One that waits for its
   second step ([0352](0352-two-step-sign-in.md)) isn't one yet: nothing is written or told until the code is right.
4. **The address is the one every rate limit counts** (`requestIp`, past `TRUSTED_PROXIES`). It is stored sealed with a key
   derived from `AGENTES_SECRET`, so a copy of the database alone gives nobody's address. The nonce comes from the account
   and the address, so the day's row is found again. A new `AGENTES_SECRET` leaves older addresses unreadable.
5. **It has an end.** `ACCESS_RECORDS_DAYS`, 180 by default, pruned daily; 0 keeps none, and the next prune takes what
   there was. Six calendar months can be 184 days, so a server that owes them sets at least that. An account adds at most 500 rows a day of `used` and of `failed`, so a client that changes its address with
   every request can't grow it without end.

### It outlives signing out and the account

6. The rows have no foreign key and hold only the account's id. Deleting an account leaves them until their time is up.
   The laws that give a right to erasure except what a law orders kept (LGPD art. 16 I, with art. 7 II; GDPR art. 17(3)(b)
   for EU and member state law, and art. 17(3)(e) with art. 6(1)(f), security and legal claims, elsewhere). The exception
   covers these records and their period, nothing else. A server outside such a duty can shorten it or turn it off.

### Who reads it

7. **The person, their own**: Your account › Recent sign-ins, the last 10 with program, way, country where known and
   address, and how many tries were refused in 7 days. Refused tries never push sign-ins out of the list. A table,
   one line each, on the web and the phone: what doesn't fit goes as a whole column, and the whole of a line is in its
   detail.
   The country is its address's at the time, kept with the record and drawn as a flag. It comes only from Cloudflare in
   front (`CF-IPCountry`), and only with `COUNTRY_FROM_CLOUDFLARE`: on a server that isn't behind it anyone could write
   that header. Off by default: no country is kept, and nothing is ever asked outside. A
   session still open from before the records stands in the list too. The row of the device it is read on says so. A
   session handed over by another device keeps that one's `created_at` (it proves no fresher sign-in), so its own start
   is in `sessions.signed_in_at`.
8. **What to do is on the same screen**: sign out the other devices, done at once, and set a new password. A device signed
   out gets no more pushes either ([0071](0071-push-everywhere.md), amendment of 2026-12-29), and none is remembered at the
   second step any more. AI apps and tokens stay when
   devices are signed out; a new password cuts those (ADR 0119).
9. **Whoever runs the server, one account and a period at a time**: `GET /review/users/{userId}/access-records` of the
   operator API, with `OPERATOR_API_TOKEN` alone (the read-only token is refused), a reason and who asks. The read is
   recorded first, as an `access_records.viewed` event, whether events are on or not. That event is kept as long as the
   records are, past the 90 days of the others.
10. No workspace sees it, its owner included.

### A program never seen

11. A sign-in from a browser and system, or app, that the kept records of the account don't have is told: a row in the
    person's inbox (`new_sign_in`, which a sign-in handed over by QR code or link already had) and, where the server sends
    email, one mail with when, with what, from where and a button to the list. At most once a day, never on the first
    sign-in, not for a browser's new version or another network, and not for a handed-over sign-in, told already. With the
    records off there is nothing to compare with, so nothing is told.

## What it doesn't do

- **The source port.** Many people share one IPv4 address at a carrier, and only the port tells them apart. A proxy in
  front passes the address and not the port, so there is none to keep. If one comes, it is a nullable column.
- **When a live connection ended.** It is noted as it opens. What is asked while it is open is noted as any request.
- **Name the desktop app in every row.** Its requests say `desktop`, and those it makes outside its window are known by
  their library (`ureq`). Pictures and live connections of its window carry no header of ours: on a Mac they stand as a
  browser that said no name, on Windows as Edge, at the same address.
- **A hold** that keeps one account's records past their time.
- **Finding a deleted account by its old email.** The rows know its id, and the server keeps no email of it.

## Alternatives

- Keeping session rows after sign-out: they say where a session began, not where it was used, and hold its token.
- The operator's `session.created` events: sign-ins alone, only where the operator API is on, for 90 days.
- A write on each request, or on Better Auth's daily refresh of a session: the first costs every request a query, the
  second misses an address used in between.
