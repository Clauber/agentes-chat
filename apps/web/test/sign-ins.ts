import type { RecentSignIn } from "@agenteschat/client";

const ago = (minutes: number) => new Date(Date.now() - minutes * 60_000).toISOString();

/** The first is the device they are read on. */
const signIns = (list: Omit<RecentSignIn, "current">[]) => list.map((s, i) => ({ ...s, current: i === 0 }));

/** Made-up sign-ins to the account of the tests' and the catalog's workspace. */
export const SIGN_INS: RecentSignIn[] = signIns([
  {
    at: ago(4),
    client: "web",
    program: "chrome",
    os: "darwin",
    address: "203.0.113.7",
    country: "US",
    countryName: "Estados Unidos",
    way: "google",
  },
  {
    at: ago(130),
    client: "phone",
    program: null,
    os: "iOS",
    address: "203.0.113.7",
    country: "US",
    countryName: "Estados Unidos",
    way: "device",
  },
  {
    at: ago(1500),
    client: "desktop",
    program: null,
    os: "darwin",
    address: "203.0.113.7",
    country: "US",
    countryName: "Estados Unidos",
    way: "device",
  },
  {
    at: ago(8000),
    client: "web",
    program: "firefox",
    os: "windows",
    address: "198.51.100.9",
    country: "PT",
    countryName: "Portugal",
    way: "password",
  },
]);

const LONG = "2001:db8:4f3a:9c1e:7d20:11ff:fe82:a4b6";
export const WORST_SIGN_INS: RecentSignIn[] = signIns([
  { at: ago(0), client: "web", program: null, os: null, address: null, country: null, countryName: null, way: null },
  {
    at: ago(1440),
    client: "web",
    program: "chrome",
    os: "linux",
    address: LONG,
    country: "BA",
    countryName: "Bósnia e Herzegovina",
    way: "second_step",
  },
  {
    at: ago(40_000),
    client: "phone",
    program: null,
    os: "Android",
    address: LONG,
    country: "GB",
    countryName: "Reino Unido",
    way: "email_code",
  },
  ...Array.from({ length: 7 }, (_, i) => ({
    at: ago(60_000 + i * 9000),
    client: "desktop" as const,
    program: null,
    os: "windows",
    address: LONG,
    country: "VC",
    countryName: "São Vicente e Granadinas",
    way: "device",
  })),
]);
