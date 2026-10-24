// Test-only signer for the wallet browser end-to-end check: signs the raw
// bytes a dapp hands to personal_sign with a throwaway test key.
import { privateKeyToAccount } from "viem/accounts";

const [key, msgHex] = process.argv.slice(2) as [`0x${string}`, `0x${string}`];
const account = privateKeyToAccount(key);
if (msgHex === "address") console.log(account.address);
else console.log(await account.signMessage({ message: { raw: msgHex } }));
