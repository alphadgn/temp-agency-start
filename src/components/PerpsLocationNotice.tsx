import { useQuery } from "@tanstack/react-query";
import { useServerFn } from "@tanstack/react-start";

import { PERPS_BLOCKED_COUNTRIES, perpsAccess, type PerpsAccess } from "@/domain/perps-geo";
import { readPerpsLocation } from "@/lib/perps-geo.functions";
import { useDeclaredResidence } from "@/components/useTradingType";

const LABELS: Record<string, string> = {
  US: "United States",
  PR: "Puerto Rico",
  GU: "Guam",
  VI: "US Virgin Islands",
  AS: "American Samoa",
  MP: "Northern Mariana Islands",
  UM: "US Minor Outlying Islands",
};

export function usePerpsLocation(): {
  access: PerpsAccess;
  declared: string | null;
  setDeclared: (next: string | null) => void;
} {
  const read = useServerFn(readPerpsLocation);
  const [declared, setDeclared] = useDeclaredResidence();
  const q = useQuery({ queryKey: ["perps-location"], queryFn: () => read(), retry: false });
  return {
    access: perpsAccess({
      requestCountry: q.data?.requestCountry ?? null,
      declaredResidence: declared,
    }),
    declared,
    setDeclared,
  };
}

/** Disabled perps row for a US request or a declared US residence. Unknown stays available and shows the notice. */
export function PerpsLocationNotice({
  access,
  declared,
  onResidence,
}: {
  access: PerpsAccess;
  declared: string | null;
  onResidence: (next: string | null) => void;
}) {
  return (
    <div
      className={`mt-3 border-2 border-line p-3 text-sm ${access.blocked ? "bg-sunk" : "bg-paper"}`}
      role="note"
    >
      <p className="stencil text-xs">{access.blocked ? "Perps unavailable" : "Perps location"}</p>
      {access.notice ? (
        <p className="mt-1">{access.notice}</p>
      ) : (
        <p className="mt-1">
          This request is outside the US list, so perps settings stay available. Live perps orders
          are still blocked.
        </p>
      )}
      <label className="mt-2 grid max-w-sm gap-1">
        <span className="stencil text-[10px] text-ink-muted">
          Declared residence (this browser)
        </span>
        <select
          aria-label="Declared residence"
          className="min-h-11 border-2 border-line bg-paper px-2 font-mono text-sm text-ink"
          value={declared ?? "none"}
          onChange={(e) => onResidence(e.target.value === "none" ? null : e.target.value)}
        >
          <option value="none">Not stated</option>
          {PERPS_BLOCKED_COUNTRIES.map((c) => (
            <option key={c} value={c}>
              {LABELS[c] ?? c}
            </option>
          ))}
          <option value="ZZ">Somewhere else</option>
        </select>
      </label>
      <p className="mt-1 font-mono text-[10px] text-ink-muted">
        Residence is not a column on the account, so this choice stays in this browser and is sent
        only when you save perps settings. A US request header blocks the save even if this says
        otherwise.
      </p>
    </div>
  );
}
