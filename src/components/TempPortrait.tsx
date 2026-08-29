import { useState } from "react";
import { portraitUrl } from "@/domain/seed";
import { cn } from "@/lib/utils";

export function TempPortrait({ tokenId, className }: { tokenId: number; className?: string }) {
  const [loaded, setLoaded] = useState(false);

  return (
    <div
      className={cn(
        "relative aspect-square w-full overflow-hidden border-2 border-line bg-sunk",
        className,
      )}
    >
      <img
        src={portraitUrl(tokenId)}
        alt={`TEMP ${tokenId.toString().padStart(4, "0")} portrait`}
        loading="lazy"
        decoding="async"
        onLoad={() => setLoaded(true)}
        className={cn(
          "absolute inset-0 h-full w-full object-cover transition-opacity duration-200",
          loaded ? "opacity-100" : "opacity-0",
        )}
      />
    </div>
  );
}
