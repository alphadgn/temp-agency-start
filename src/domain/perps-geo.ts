/**
 * Perpetual futures are unavailable in the US and its territories.
 * A request header can only add a restriction. A declared residence can only
 * add a restriction. Unknown location does not disable the row; the notice
 * still shows. Pure.
 */

export const PERPS_BLOCKED_COUNTRIES = ["US", "PR", "GU", "VI", "AS", "MP", "UM"] as const;

export const PERPS_US_NOTICE =
  "Perpetual futures aren't available to US residents (including US territories).";

export const PERPS_UNKNOWN_NOTICE =
  "Perpetual futures aren't available to US residents (including US territories). This request has no country, and no residence is declared, so the row stays available. If you live in the US or a US territory, leave it off.";

const UNKNOWN = new Set(["", "XX", "T1", "A1", "A2", "O1"]);

const HEADER_NAMES = [
  "x-vercel-ip-country",
  "cf-ipcountry",
  "cloudfront-viewer-country",
  "x-appengine-country",
  "x-country-code",
  "x-geo-country",
] as const;

export function normalizeCountry(raw: string | null | undefined): string | null {
  if (raw == null) return null;
  const code = raw.trim().toUpperCase();
  if (UNKNOWN.has(code) || code.length !== 2) return null;
  return code;
}

export function countryFromHeaders(
  headers: Record<string, string | null | undefined>,
): string | null {
  const seen: string[] = [];
  for (const name of HEADER_NAMES) {
    const code = normalizeCountry(headers[name] ?? headers[name.toLowerCase()]);
    if (code) seen.push(code);
  }
  const blocked = seen.find((c) => (PERPS_BLOCKED_COUNTRIES as readonly string[]).includes(c));
  return blocked ?? seen[0] ?? null;
}

export interface PerpsAccess {
  readonly blocked: boolean;
  readonly unknown: boolean;
  readonly notice: string;
  readonly requestCountry: string | null;
  readonly declaredResidence: string | null;
}

export function perpsAccess(args: {
  readonly requestCountry: string | null;
  readonly declaredResidence: string | null;
}): PerpsAccess {
  const requestCountry = normalizeCountry(args.requestCountry);
  const declaredResidence = normalizeCountry(args.declaredResidence);
  const blocked =
    (requestCountry !== null &&
      (PERPS_BLOCKED_COUNTRIES as readonly string[]).includes(requestCountry)) ||
    (declaredResidence !== null &&
      (PERPS_BLOCKED_COUNTRIES as readonly string[]).includes(declaredResidence));
  const unknown = requestCountry === null && declaredResidence === null;
  return {
    blocked,
    unknown,
    notice: blocked ? PERPS_US_NOTICE : unknown ? PERPS_UNKNOWN_NOTICE : "",
    requestCountry,
    declaredResidence,
  };
}
