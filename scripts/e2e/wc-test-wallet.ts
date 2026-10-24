// Test-only WalletConnect wallet for the saved-app end-to-end check. Pairs
// with the wc: URI written to argv[2], approves with a throwaway test key, and
// answers personal_sign. With --late-first-sign it answers the first
// signature request only after 10 seconds, while the test has closed and
// reopened the page (as if iOS closed the saved app mid-way): that answer
// reaches no one, and the reopened page must ask again.
import { readFileSync, existsSync, appendFileSync } from "node:fs";
import { SignClient } from "@walletconnect/sign-client";
import { privateKeyToAccount } from "viem/accounts";

const [uriFile, key, logFile] = process.argv.slice(2) as [string, `0x${string}`, string];
const lateFirst = process.argv.includes("--late-first-sign");
// --chain N: approve an account on that chain only (default 1, Ethereum mainnet),
// as a wallet may approve any subset of the optional chains, or another chain.
const chainArg = process.argv.indexOf("--chain");
const CHAIN = chainArg > 0 ? Number(process.argv[chainArg + 1]) : 1;
const account = privateKeyToAccount(key);
const log = (line: string) => appendFileSync(logFile, `${line}\n`);

const client = await SignClient.init({
  projectId: process.env["REOWN_PROJECT_ID"]!,
  metadata: { name: "E2E test wallet", description: "test", url: "https://example.invalid", icons: [] },
});

client.on("session_proposal", async ({ id, params }) => {
  log(`proposal required=${JSON.stringify(params.requiredNamespaces)} optional=${JSON.stringify(params.optionalNamespaces)}`);
  const req = { ...params.optionalNamespaces, ...params.requiredNamespaces } as Record<string, { methods?: string[]; events?: string[]; chains?: string[] }>;
  const eip = req["eip155"] ?? {};
  const methods = Array.from(new Set([...(params.requiredNamespaces["eip155"]?.methods ?? []), ...(eip.methods ?? []), "personal_sign"]));
  const events = Array.from(new Set([...(eip.events ?? []), "chainChanged", "accountsChanged"]));
  const { acknowledged } = await client.approve({
    id,
    namespaces: { eip155: { accounts: [`eip155:${CHAIN}:${account.address}`], chains: [`eip155:${CHAIN}`], methods, events } },
  });
  await acknowledged();
  log(`approved eip155:${CHAIN} (dapp asked for ${JSON.stringify(eip.chains ?? [])})`);
});

let signs = 0;
client.on("session_request", async ({ id, topic, params }) => {
  const { method, params: p } = params.request as { method: string; params: unknown[] };
  log(`request ${method} on ${params.chainId}`);
  if (method !== "personal_sign") {
    await client.respond({ topic, response: { id, jsonrpc: "2.0", error: { code: 4200, message: `unsupported ${method}` } } });
    return;
  }
  signs += 1;
  if (lateFirst && signs === 1) {
    log("holding first personal_sign");
    await new Promise((r) => setTimeout(r, 10_000));
  }
  const signature = await account.signMessage({ message: { raw: p[0] as `0x${string}` } });
  await client.respond({ topic, response: { id, jsonrpc: "2.0", result: signature } });
  log("signed");
});

log(`ready ${account.address}`);
for (let i = 0; i < 600; i++) {
  if (existsSync(uriFile)) {
    const uri = readFileSync(uriFile, "utf8").trim();
    if (uri.startsWith("wc:")) {
      await client.core.pairing.pair({ uri });
      log("paired");
      break;
    }
  }
  await new Promise((r) => setTimeout(r, 200));
}
setTimeout(() => process.exit(0), 150_000);
