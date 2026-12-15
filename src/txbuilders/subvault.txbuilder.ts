import type { BrowserWallet } from "@meshsdk/core";
import type { VaultRecord } from "../types/subvault";
import { SubvaultAdapter } from "../adapters/subvault.adapter";
import {
  cancelSubscription,
  chargeVaults,
  deployReferenceScripts,
  initializeProtocol,
  subscribe,
  topUp,
} from "../lib/cardano/subscriptions";

export class SubvaultTxBuilder extends SubvaultAdapter {
  constructor({ wallet }: { wallet: BrowserWallet }) {
    super({ wallet });
  }

  initializeRegistry = (): Promise<string> =>
    initializeProtocol(this.wallet);

  deployReferenceScripts = (): Promise<{
    txHash: string;
    registryRef: string;
    subscriptionRef: string;
  }> => deployReferenceScripts(this.wallet);

  subscribe = (budgetAda: string): Promise<string> =>
    subscribe(this.wallet, budgetAda);

  topUp = (vault: VaultRecord, amountAda: string): Promise<string> =>
    topUp(this.wallet, vault, amountAda);

  cancel = (vault: VaultRecord): Promise<string> =>
    cancelSubscription(this.wallet, vault);

  charge = (vaults: VaultRecord[]): Promise<string> =>
    chargeVaults(this.wallet, vaults);
}
