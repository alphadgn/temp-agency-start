import { createServerFn } from "@tanstack/react-start";
import { z } from "zod";

/**
 * Wallet sign-in. No password and no email: the holder connects a wallet,
 * signs an EIP-4361 message, and the server checks the signature before it
 * opens a session for that address.
 */

export const siweNonce = createServerFn({ method: "GET" }).handler(async (): Promise<string> => {
  const { issueNonce } = await import("@/lib/siwe.server");
  return issueNonce();
});

export const siweSignIn = createServerFn({ method: "POST" })
  .inputValidator((data: unknown) =>
    z
      .object({
        message: z.string().min(1).max(4_000),
        signature: z.string().regex(/^0x[0-9a-fA-F]+$/),
        intent: z.enum(["signin", "signup"]).optional(),
        profile: z
          .object({
            displayName: z.string().trim().max(60).optional(),
            email: z.union([z.literal(""), z.string().trim().email().max(254)]).optional(),
          })
          .optional(),
      })
      .parse(data),
  )
  .handler(async ({ data }) => {
    const { getRequest } = await import("@tanstack/react-start/server");
    const { signInWithSiwe } = await import("@/lib/siwe.server");
    const request = getRequest();
    const domains = new Set<string>();
    const configured = process.env["SIWE_DOMAINS"];
    if (configured) {
      for (const d of configured.split(",")) if (d.trim()) domains.add(d.trim());
    } else {
      domains.add(new URL(request.url).host);
      for (const h of ["host", "x-forwarded-host"]) {
        const v = request.headers.get(h);
        if (v) domains.add(v.split(",")[0]!.trim());
      }
    }
    return signInWithSiwe(data.message, data.signature as `0x${string}`, [...domains], {
      intent: data.intent ?? null,
      profile: data.profile ?? null,
    });
  });
