import type { TypedData } from "@/domain/signing";

/**
 * The wallet seam. One function, one job: hand a typed-data struct to the
 * holder's own wallet and return what the holder did.
 *
 * The app holds no private key, no API key and no credential, and there is no
 * transfer or withdrawal path anywhere in this codebase. A real provider
 * (injected EIP-1193, WalletConnect, whatever the holder uses) implements
 * `signTypedData` later; nothing else in the app changes.
 */

export interface SignatureReceipt {
  readonly signature: string;
  readonly digest: string;
  readonly signer: string;
  readonly at: number;
  /** Always false: this app never manufactures a signature. */
  readonly demo: boolean;
}

export class SignatureRejected extends Error {
  constructor(message = "The holder rejected the signature request.") {
    super(message);
    this.name = "SignatureRejected";
  }
}

export interface WalletProvider {
  readonly label: string;
  readonly demo: boolean;
  signTypedData(data: TypedData, nowMs: number): Promise<SignatureReceipt>;
}

/**
 * Live provider seam. Left unimplemented on purpose: this project installs no
 * wallet library and invents no key.
 */
export const liveWallet: WalletProvider = {
  label: "Live — wallet provider not connected",
  demo: false,
  async signTypedData() {
    throw new Error(
      "No wallet provider is connected. Signing is a request to the holder's own wallet.",
    );
  },
};

export const NO_WALLET_NOTICE =
  "No wallet provider is connected, so nothing here can be signed yet. Approval to fill arrives with the email approval path.";
