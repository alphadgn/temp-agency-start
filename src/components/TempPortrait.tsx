import { useEffect, useRef, useState } from "react";
import { padTokenId, portraitProxyUrl, portraitUrls } from "@/domain/token";
import { cn } from "@/lib/utils";

const TIMEOUT_MS = 30_000;

/**
 * Square portrait frame. Falls through the gateway list on error or timeout.
 * The frame never collapses: a failed portrait leaves the cream placeholder.
 */
export function TempPortrait({ tokenId, className }: { tokenId: number; className?: string }) {
  const sources = [portraitProxyUrl(tokenId), ...portraitUrls(tokenId)];
  const [index, setIndex] = useState(0);
  const [loaded, setLoaded] = useState(false);
  const exhausted = index >= sources.length;
  const indexRef = useRef(index);
  indexRef.current = index;

  useEffect(() => {
    if (loaded || exhausted) return;
    const t = setTimeout(() => {
      setIndex((i) => (i === indexRef.current ? i + 1 : i));
    }, TIMEOUT_MS);
    return () => clearTimeout(t);
  }, [index, loaded, exhausted]);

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
