/**
 * Public Coinbase ticker. This is the Fact Checker's independent source.
 * It is not the Researcher's Kraken read, and it does not place an order.
 */

export async function readIndependentSpot(
  asset: string,
  fetchImpl: typeof fetch = fetch,
): Promise<{ readonly price: number; readonly source: string } | null> {
  const product = `${asset.trim().toUpperCase()}-USD`;
  try {
    const response = await fetchImpl(`https://api.exchange.coinbase.com/products/${product}/ticker`, {
      headers: { accept: "application/json" },
      signal: AbortSignal.timeout(2500),
    });
    if (!response.ok) return null;
    const body = (await response.json()) as { price?: unknown };
    const price = typeof body.price === "string" || typeof body.price === "number" ? Number(body.price) : NaN;
    if (!Number.isFinite(price) || price <= 0) return null;
    return { price, source: `Coinbase Exchange ${product} ticker` };
  } catch {
    return null;
  }
}
