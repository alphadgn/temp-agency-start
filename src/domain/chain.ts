/**
 * The chain the collection actually lives on. These are read from the live
 * contract, not guessed, and nothing here talks to an indexer.
 */

export const TEMP_CHAIN_ID = 4663;
export const TEMP_CHAIN_NAME = "Robinhood Chain";
export const TEMP_CONTRACT = "0xc60283eBe17F6A6d7b49C1Df3602f440D98f5d25" as const;
export const MULTICALL3 = "0xcA11bde05977b3631167028862bE2a173976CA11" as const;
export const TEMP_EXPLORER = "https://robinhoodchain.blockscout.com";
export const TEMP_TOTAL_SUPPLY = 2222;
/** Where a TEMP can be bought. */
export const TEMP_OPENSEA_URL = "https://opensea.io/collection/tempagency";

/** The contract is ERC-721 but NOT ERC721Enumerable: no tokenOfOwnerByIndex. */
export const OWNERSHIP_METHOD =
  "Ownership is read from the contract: ‘balanceOf’ first, then ‘ownerOf’ across ids 1 to 2222, batched through Multicall3. A revert means the token is not held.";

export const SIGNING_MEANS =
  "Signing proves you control this address. It does not prove ownership of anything: the TEMPs below are read from the contract itself.";

export function shortAddress(address: string): string {
  return address.length > 12 ? `${address.slice(0, 6)}…${address.slice(-4)}` : address;
}

export function sameAddress(a: string | null, b: string | null): boolean {
  return !!a && !!b && a.toLowerCase() === b.toLowerCase();
}

export function challengeText(address: string, nonce: string): string {
  return [
    "TEMP Agency: prove you control this address.",
    "",
    `Address: ${address}`,
    `Chain: ${TEMP_CHAIN_NAME} (${TEMP_CHAIN_ID})`,
    `Nonce: ${nonce}`,
    "",
    "This signature authorises nothing. It moves no funds and places no order.",
  ].join("\n");
}
