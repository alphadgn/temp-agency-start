import { createHash, timingSafeEqual } from "node:crypto";
export function isGrokRelayAuthorized(request: Request, token: string): boolean {
  if (!token) return false;
  const given = /^Bearer\s+(\S+)$/i.exec(request.headers.get("authorization") ?? "")?.[1];
  if (!given) return false;
  return timingSafeEqual(createHash("sha256").update(given).digest(), createHash("sha256").update(token).digest());
}
