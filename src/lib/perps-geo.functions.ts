import { createServerFn } from "@tanstack/react-start";

import { countryFromHeaders } from "@/domain/perps-geo";

/** Country from the request headers only. No account row and no secret. */
export const readPerpsLocation = createServerFn({ method: "GET" }).handler(
  async (): Promise<{ requestCountry: string | null }> => {
    const { getRequestHeader } = await import("@tanstack/react-start/server");
    return {
      requestCountry: countryFromHeaders({
        "x-vercel-ip-country": getRequestHeader("x-vercel-ip-country"),
        "cf-ipcountry": getRequestHeader("cf-ipcountry"),
        "cloudfront-viewer-country": getRequestHeader("cloudfront-viewer-country"),
        "x-appengine-country": getRequestHeader("x-appengine-country"),
        "x-country-code": getRequestHeader("x-country-code"),
        "x-geo-country": getRequestHeader("x-geo-country"),
      }),
    };
  },
);
