import type { UTxO } from "@meshsdk/core";

export type Tier = "Bronze" | "Silver" | "Gold";
export type VaultStatus = "active" | "due" | "insufficient";

export type VaultReference = {
  txHash: string;
  outputIndex: number;
};

export type VaultRecord = {
  id: number;
  cycles: number;
  tier: Tier;
  balance: bigint;
  nextChargeAt: number;
  referenceUnit: string;
  userUnit: string;
  utxo: UTxO;
  status: VaultStatus;
  minimumContinuingLovelace: bigint;
};
