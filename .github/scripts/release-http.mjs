import { sign } from "node:crypto";
import { readFileSync } from "node:fs";

class StoreError extends Error {}
export function check(condition, message) {
  if (!condition) throw new StoreError(message);
}
// An answer worth asking again a little later: the service's own error (5xx), a rate limit or no answer at all.
export function transient(e) {
  if (e instanceof StoreError) return / HTTP (?:5\d\d|429)\b/.test(e.message);
  return e?.name === "TimeoutError" || (e?.name === "TypeError" && /fetch failed/i.test(e?.message ?? ""));
}
export async function run(task) {
  try {
    await task();
  } catch (e) {
    // Our own checks say what stopped; anything else says only where it broke, never its message (which may hold
    // account details).
    const where =
      e?.stack
        ?.split("\n")
        .find((line) => line.includes("/.github/scripts/"))
        ?.trim() ?? "";
    console.error(e instanceof StoreError ? e.message : `Cannot complete the store request (${e?.name} ${where})`);
    process.exitCode = 1;
  }
}

function code(value) {
  return /^[A-Z_.]{1,72}$/.test(value) ? value : "UNKNOWN";
}
// Keep the original service messages and account data off the Actions log.
const hints = [
  [
    "caller lacks permission",
    /caller does not have permission|insufficient permission|not (?:authorized|allowed|permitted)|does not have (?:the )?(?:right|permission)|do not have (?:the )?(?:right|permission)|permission denied|access denied/i,
  ],
  [
    "production release permission",
    /permission.{0,120}production|production.{0,120}permission|release to production|access to production/i,
  ],
  ["production access required", /apply for production|production access|closed test|testing requirements/i],
  ["pending agreement", /agreement|terms of service|developer terms/i],
  [
    "app declaration",
    /declaration|declare|permissions form|privacy policy|data safety|content rating|app content|financial features/i,
  ],
  ["policy", /policy|policies|suspended/i],
  ["account verification", /verify your|verification|developer profile/i],
  ["app availability", /unpublished|unavailable|availability|not available/i],
  ["api level", /target sdk|target api|api level|targetSdkVersion/i],
  ["testing track", /testing track|test track/i],
  ["managed publishing", /managed publishing|publishing overview/i],
  // Play Console's App content declarations a release can wait on, each by its own name.
  ["foreground service declaration", /foreground service/i],
  ["full-screen intent declaration", /full[- ]screen intent/i],
  ["photo and video permissions declaration", /photo and video|READ_MEDIA_(?:IMAGES|VIDEO)/i],
  ["exact alarm declaration", /exact alarm|SCHEDULE_EXACT_ALARM|USE_EXACT_ALARM/i],
  ["location permissions declaration", /background location|ACCESS_BACKGROUND_LOCATION/i],
  ["sms or call log declaration", /call log|READ_SMS|SEND_SMS|READ_CALL_LOG/i],
  ["accessibility declaration", /accessibility/i],
  ["health permissions declaration", /health connect|health permissions/i],
  ["all-packages declaration", /QUERY_ALL_PACKAGES|package visibility/i],
  ["review state", /review state|under review|already submitted/i],
  [
    "review information",
    /contact information|review information|beta app description|review details|test information/i,
  ],
  ["export compliance", /encryption|export compliance/i],
  ["quota", /rate limit|quota|too many/i],
  ["app status", /app status|status of your app/i],
];
export async function request(label, url, method, token, payload, form = false) {
  const headers = {};
  if (token) headers.Authorization = `Bearer ${token}`;
  if (payload) headers["Content-Type"] = form ? "application/x-www-form-urlencoded" : "application/json";
  const response = await fetch(url, {
    method,
    headers,
    body: form ? payload : JSON.stringify(payload),
    signal: AbortSignal.timeout(45000),
    redirect: "error",
  });
  const text = await response.text();
  let data;
  try {
    data = text ? JSON.parse(text) : {};
  } catch {
    throw new StoreError(`${label} HTTP ${response.status} without JSON`);
  }
  if (!response.ok) {
    const flags = data.errors?.map((e) => code(e.code)) ?? [code(data.error?.status)];
    const explanation = [
      data.error?.message,
      ...[data.error?.errors, data.error?.details, data.errors].flatMap((list) =>
        Array.isArray(list) ? list.flatMap((d) => [d?.reason, d?.message, d?.title, d?.detail]) : [],
      ),
    ]
      .filter((e) => typeof e === "string")
      .join(" ");
    const hint = [
      "in review",
      "permissions",
      "draft",
      "changesNotSentForReview",
      "rolled out",
      "already been used",
      "no active",
      "not found",
      "shadowed",
      "country",
      "changes in review",
    ].filter((word) => explanation.toLowerCase().includes(word.toLowerCase()));
    for (const [tag, pattern] of hints) if (pattern.test(explanation)) hint.push(tag);
    throw new StoreError([label, "HTTP", response.status, ...flags, ...hint].join(" "));
  }
  return data;
}

// The id the build was made under (app.config.ts has the same default).
export const bundle = process.env.APP_ID || "chat.agentes.app";

// Characters each store takes for a version's text in one language.
const limits = { ios: 4000, android: 500 };
/** TestFlight's test notes (ios) or Google Play's "What's new" (android) for this version, as [language, text]. */
export function storeNotes(store, version) {
  const written = JSON.parse(readFileSync(new URL("store-notes.json", import.meta.url), "utf8"))[store];
  check(
    written.version === version,
    `store-notes.json has the ${store} texts of ${written.version}, not of ${version}: change them on main, then start a new run`,
  );
  return Object.entries(written.notes).map(([language, lines]) => {
    const text = lines.join("\n");
    check(
      text && text.length <= limits[store],
      `The ${store} text in ${language} is empty or over ${limits[store]} characters`,
    );
    return [language, text];
  });
}

const encode = (value) => Buffer.from(JSON.stringify(value)).toString("base64url");
const now = () => Math.floor(Date.now() / 1000);
function jwt(algorithm, header, claims, key) {
  const data = `${encode(header)}.${encode(claims)}`;
  const signature = sign(algorithm, Buffer.from(data), { key, dsaEncoding: "ieee-p1363" });
  return `${data}.${signature.toString("base64url")}`;
}

export async function apple(label, path, method = "GET", body) {
  const iat = now();
  const { ASC_API_ISSUER_ID: iss, ASC_API_KEY_ID: kid, ASC_API_KEY_P8: key } = process.env;
  // Apple accepts a scope claim only for GET. Writes are limited to the TestFlight steps of an external release.
  const read = method === "GET";
  if (!read) {
    const allowed =
      (method === "PATCH" && /^\/v1\/(?:betaBuildLocalizations|buildBetaDetails)\/[a-zA-Z0-9_=-]+$/.test(path)) ||
      (method === "POST" &&
        /^\/v1\/(?:betaBuildLocalizations|betaAppReviewSubmissions|buildBetaNotifications|betaGroups\/[a-zA-Z0-9_-]+\/relationships\/builds)$/.test(
          path,
        ));
    check(process.env.MODE === "external" && allowed && body?.data, "Unexpected TestFlight write");
  }
  const token = jwt(
    "sha256",
    { alg: "ES256", kid, typ: "JWT" },
    { iss, iat, exp: iat + 60, aud: "appstoreconnect-v1", ...(read ? { scope: [`GET ${path}`] } : {}) },
    key,
  );
  return request(label, `https://api.appstoreconnect.apple.com${path}`, method, token, body);
}
export async function publisher() {
  const account = JSON.parse(process.env.PLAY_SERVICE_ACCOUNT_JSON);
  const iat = now();
  const aud = "https://oauth2.googleapis.com/token";
  const assertion = jwt(
    "RSA-SHA256",
    { alg: "RS256", typ: "JWT" },
    { iss: account.client_email, aud, scope: "https://www.googleapis.com/auth/androidpublisher", iat, exp: iat + 600 },
    account.private_key,
  );
  const form = new URLSearchParams({ assertion, grant_type: "urn:ietf:params:oauth:grant-type:jwt-bearer" });
  const { access_token: token } = await request("Play authentication", aud, "POST", null, form, true);
  check(token, "Missing Play authorization");
  const url = `https://androidpublisher.googleapis.com/androidpublisher/v3/applications/${bundle}`;
  return (label, path, method = "GET", body) => request(label, url + path, method, token, body);
}
