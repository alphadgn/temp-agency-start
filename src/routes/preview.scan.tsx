import { createFileRoute } from "@tanstack/react-router";

import { MarketConditionsList } from "@/components/MarketConditionsList";
import { MOCK_SCAN_ROWS } from "@/domain/scan-preview";

/** Review aid. Mocked public-market rows only. No holder data and no orders. */
export const Route = createFileRoute("/preview/scan")({
  head: () => ({
    meta: [
      { title: "Mocked market scan preview: TEMP Agency" },
      {
        name: "description",
        content: "Mocked preview of the 20-pair market list. Not a live reading.",
      },
      { name: "robots", content: "noindex" },
    ],
  }),
  component: PreviewScan,
});

function PreviewScan() {
  return (
    <main className="mx-auto max-w-6xl px-4 py-6">
      <p className="border-2 border-line bg-amber p-3 text-sm">
        Mocked preview. Not a live reading. These 20 rows are sample data so the list can be
        reviewed without a wallet. Nothing here is a price, a setup, or an order.
      </p>
      <MarketConditionsList
        rows={MOCK_SCAN_ROWS}
        notice="Sample coins only. The live list is on Daily risk review after you sign in."
      />
    </main>
  );
}
