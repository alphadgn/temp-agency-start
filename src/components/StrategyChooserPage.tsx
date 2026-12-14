import { AssetClassBar } from "@/components/AssetClassBar";
import { SectionTabs } from "@/components/SectionTabs";
import { assetClassById } from "@/domain/asset-classes";

/** /strategy: the asset class bar alone. Venues and strategies appear only after a pick. */
export function StrategyChooserPage({ asset }: { asset: string }) {
  const cls = assetClassById(asset);
  return (
    <main className="mx-auto max-w-6xl px-4 py-6">
      <SectionTabs section="agency" />
      <h1 className="text-2xl">Strategy{cls ? `: ${cls.label}` : ""}</h1>
      <AssetClassBar selected={cls?.id ?? null} />
    </main>
  );
}
