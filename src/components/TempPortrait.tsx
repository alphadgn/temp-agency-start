import { useEffect, useRef, useState } from "react";
import { padTokenId, portraitProxyUrl, portraitUrls } from "@/domain/token";
import { cn } from "@/lib/utils";

/**
 * The app's own proxy is given long enough to pull a cold image from IPFS
 * (Filebase can take most of a minute the first time); a direct gateway gets
 * less. A frame that runs out of sources tries once more a little later.
 */
const PROXY_TIMEOUT_MS = 75_000;
const GATEWAY_TIMEOUT_MS = 30_000;
const RETRY_AFTER_MS = 20_000;

/**
 * Square portrait frame. The app's proxy first (the image the token's metadata
 * names, via tokenURI), then the gateways directly, on error or timeout.
 * The frame never collapses: a failed portrait leaves the cream placeholder.
 */
export function TempPortrait({
  tokenId,
  className,
  src,
}: {
  tokenId: number;
  className?: string;
  /** A known image URL (e.g. Alchemy's CDN copy), tried before the proxy. */
  src?: string | null | undefined;
}) {
  const sources = [...(src ? [src] : []), portraitProxyUrl(tokenId), ...portraitUrls(tokenId)];
  const [index, setIndex] = useState(0);
  const [loaded, setLoaded] = useState(false);
  const exhausted = index >= sources.length;
  const indexRef = useRef(index);
  indexRef.current = index;

  const [retried, setRetried] = useState(false);

  useEffect(() => {
    if (loaded || exhausted) return;
    const t = setTimeout(
      () => {
        setIndex((i) => (i === indexRef.current ? i + 1 : i));
      },
      sources[index] === portraitProxyUrl(tokenId) ? PROXY_TIMEOUT_MS : GATEWAY_TIMEOUT_MS,
    );
    return () => clearTimeout(t);
  }, [index, loaded, exhausted]);

  // One more round once everything has failed: the proxy has usually cached it by then.
  useEffect(() => {
    if (!exhausted || retried) return;
    const t = setTimeout(() => {
      setRetried(true);
      setIndex(0);
    }, RETRY_AFTER_MS);
    return () => clearTimeout(t);
  }, [exhausted, retried]);

  return (
    <div
      className={cn(
        "relative aspect-square w-full overflow-hidden border-2 border-line bg-sunk",
        className,
      )}
    >
      {!loaded && (
        <div className="absolute inset-0 flex items-center justify-center">
          <span className="stencil text-ink-faint">
            {exhausted ? "no portrait" : padTokenId(tokenId)}
          </span>
        </div>
      )}
      {!exhausted && (
        <img
          key={sources[index]}
          src={sources[index]}
          alt={`Portrait of TEMP ${padTokenId(tokenId)}`}
          loading="lazy"
          decoding="async"
          onLoad={() => setLoaded(true)}
          onError={() => setIndex((i) => i + 1)}
          className={cn(
            "absolute inset-0 h-full w-full object-cover transition-opacity duration-200",
            loaded ? "opacity-100" : "opacity-0",
          )}
        />
      )}
    </div>
  );
}
