import { orderDigest, type TypedData } from "@/domain/signing";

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
  /** True when the signature is the demo placeholder, not an authorisation. */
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
 * Demo provider. It derives a deterministic placeholder from the struct's own
 * digest. There is no key here and none is invented: the value below cannot
 * authorise anything and the UI says so.
 */
export const demoWallet: WalletProvider = {
  label: "Demo — no wallet connected",
  demo: true,
  async signTypedData(data, nowMs) {
    const digest = orderDigest(data);
    return {
      signature: `${digest}${digest.slice(2)}00`,
      digest,
      signer: "0x0000000000000000000000000000000000000000",
      at: nowMs,
      demo: true,
    };
  },
};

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

export const DEMO_SIGNATURE_NOTICE =
  "This is a demo signature. It is derived from the struct and authorises nothing.";
