import { beforeAll, describe, expect, test } from "@jest/globals";
import {
  deserializeAddress,
  MeshWallet,
  type BrowserWallet,
} from "@meshsdk/core";
import { APP_NETWORK } from "@/constants/enviroments";
import { getDeployment, getProvider } from "../lib/cardano/config";
import {
  feeForNextCycle,
  fetchVaultFromTransaction,
  type VaultRecord,
} from "../lib/cardano/subscriptions";
import { SubvaultTxBuilder } from "../txbuilders/subvault.txbuilder";
import {
  recordEvidence,
  type EvidenceKey,
} from "../../scripts/preprod-evidence";

let meshWallet: MeshWallet;
const runCardanoIntegrationTests =
  process.env.RUN_CARDANO_INTEGRATION_TESTS === "true";
const BATCH_SIZE = 3;
const BATCH_SUBSCRIPTION_BUDGET_ADA = "24";
const DUE_POLL_INTERVAL_MS = 30_000;
const LATE_CHARGE_DELAY_MS = 11 * 60_000;
const UTXO_SYNC_TIMEOUT_MS = 120_000;
const VAULT_SYNC_TIMEOUT_MS = 15 * 60_000;

if (typeof globalThis.XMLHttpRequest === "undefined") {
  Object.defineProperty(globalThis, "XMLHttpRequest", {
    value: class XMLHttpRequest {
      static [Symbol.hasInstance](): boolean {
        return true;
      }
    },
  });
}

type RedeemerResponse = {
  purpose?: string;
  unit_mem?: string;
  unit_steps?: string;
};

async function fetchTransactionMetrics(txHash: string): Promise<{
  feeLovelace: string;
  exUnits: { memory: string; cpu: string };
}> {
  const projectId =
    process.env.BLOCKFROST_PREPROD_PROJECT_ID?.trim() ||
    process.env.BLOCKFROST_API_KEY?.trim();
  if (!projectId) {
    throw new Error("BLOCKFROST_PREPROD_PROJECT_ID is required to record transaction metrics.");
  }

  const transaction = await getProvider().fetchTxInfo(txHash);
  const response = await fetch(
    `https://cardano-preprod.blockfrost.io/api/v0/txs/${txHash}/redeemers`,
    {
      headers: { project_id: projectId },
      cache: "no-store",
    },
  );
  if (!response.ok) {
    throw new Error(`Blockfrost redeemer lookup failed with HTTP ${response.status}.`);
  }

  const payload: unknown = await response.json();
  if (!Array.isArray(payload) || payload.length === 0) {
    throw new Error(`Blockfrost returned no script execution units for ${txHash}.`);
  }

  const totals = (payload as RedeemerResponse[]).reduce(
    (sum, redeemer) => {
      if (
        !/^\d+$/.test(redeemer.unit_mem ?? "") ||
        !/^\d+$/.test(redeemer.unit_steps ?? "")
      ) {
        throw new Error(`Blockfrost returned invalid execution units for ${txHash}.`);
      }
      return {
        memory: sum.memory + BigInt(redeemer.unit_mem ?? "0"),
        cpu: sum.cpu + BigInt(redeemer.unit_steps ?? "0"),
      };
    },
    { memory: BigInt(0), cpu: BigInt(0) },
  );

  return {
    feeLovelace: transaction.fees,
    exUnits: {
      memory: totals.memory.toString(),
      cpu: totals.cpu.toString(),
    },
  };
}

async function confirmAndRecord(
  key: EvidenceKey,
  txHash: string,
): Promise<string> {
  if (!/^[0-9a-fA-F]{64}$/.test(txHash)) {
    throw new Error(`Transaction builder returned an invalid transaction hash: ${txHash}`);
  }

  await confirmTransaction(txHash);
  const metrics = await fetchTransactionMetrics(txHash);
  const explorerUrl = `https://${APP_NETWORK}.cexplorer.io/tx/${txHash}`;
  await recordEvidence(key, {
    txHash,
    ...metrics,
    confirmedAt: new Date().toISOString(),
    explorerUrl,
  });
  console.log(explorerUrl);
  return txHash;
}

async function waitForVault(
  builder: SubvaultTxBuilder,
  memberId: number,
  predicate: (vault: VaultRecord) => boolean,
): Promise<VaultRecord> {
  const deadline = Date.now() + VAULT_SYNC_TIMEOUT_MS;
  while (true) {
    try {
      const vault = (await builder.getVaults()).vaults.find(
        (item) => item.id === memberId,
      );
      if (vault && predicate(vault)) return vault;
    } catch (error) {
      if (Date.now() >= deadline) throw error;
      console.warn("Vault polling failed; retrying.", error);
    }
    if (Date.now() >= deadline) {
      throw new Error(`Vault #${memberId} did not update in the provider.`);
    }
    await new Promise<void>((resolve) =>
      setTimeout(resolve, DUE_POLL_INTERVAL_MS),
    );
  }
}

function isStaleUtxoError(error: unknown): boolean {
  const cause =
    error instanceof Error && error.cause !== undefined
      ? `\n${String(error.cause)}`
      : "";
  const message = `${error instanceof Error ? error.message : String(error)}${cause}`;
  return (
    /Unknown transaction input.*missing from UTxO set/.test(message) ||
    /All inputs are spent/.test(message) ||
    /BadInputsUTxO/.test(message)
  );
}

async function subscribeWithSyncRetry(
  builder: SubvaultTxBuilder,
  budgetAda: string,
): Promise<string> {
  const deadline = Date.now() + VAULT_SYNC_TIMEOUT_MS;
  while (true) {
    try {
      return await builder.subscribe(budgetAda);
    } catch (error) {
      if (!isStaleUtxoError(error) || Date.now() >= deadline) throw error;
      console.warn("Wallet UTxOs are not synchronized; retrying subscription.", error);
      await new Promise<void>((resolve) =>
        setTimeout(resolve, DUE_POLL_INTERVAL_MS),
      );
    }
  }
}

async function createOwnedVault(
  builder: SubvaultTxBuilder,
  budgetAda = "24",
): Promise<VaultRecord> {
  await meshWallet.init();
  const before = await builder.getWalletVaults();
  const beforeIds = new Set(before.map((vault) => vault.id));
  const previousRegistryRef = await fetchRegistryRef();
  const txHash = await subscribeWithSyncRetry(builder, budgetAda);
  await confirmAndRecord("subscribe", txHash);
  await waitForRegistryUpdate(previousRegistryRef);

  while (true) {
    try {
      const vault = (await builder.getWalletVaults()).find(
        (item) => !beforeIds.has(item.id),
      );
      if (vault) return vault;
    } catch (error) {
      console.warn("Wallet-vault polling failed; retrying.", error);
    }
    await new Promise<void>((resolve) =>
      setTimeout(resolve, DUE_POLL_INTERVAL_MS),
    );
  }
}

async function fetchRegistryRef(): Promise<string> {
  const deployment = await getDeployment();
  const registry = (
    await getProvider().fetchAddressUTxOs(deployment.registryAddress)
  ).find((utxo) =>
    utxo.output.amount.some(
      (asset) =>
        asset.unit === deployment.registryUnit &&
        BigInt(asset.quantity) === BigInt(1),
    ),
  );
  if (!registry) throw new Error("The registry UTxO is unavailable.");
  return `${registry.input.txHash}#${registry.input.outputIndex}`;
}

async function waitForRegistryUpdate(previousRef: string): Promise<void> {
  const deadline = Date.now() + UTXO_SYNC_TIMEOUT_MS;
  while (Date.now() < deadline) {
    try {
      if ((await fetchRegistryRef()) !== previousRef) return;
    } catch (error) {
      // Provider (Demeter) có thể reset pooled connection; thử lại ở vòng sau.
      console.warn("Registry polling failed; retrying.", error);
    }
    await new Promise<void>((resolve) =>
      setTimeout(resolve, DUE_POLL_INTERVAL_MS),
    );
  }
  throw new Error("The registry UTxO did not update in the provider.");
}

async function waitForDueVaultBatch(
  builder: SubvaultTxBuilder,
): Promise<VaultRecord[]> {
  while (true) {
    let vaults: VaultRecord[];
    try {
      vaults = (await builder.getVaults()).vaults;
    } catch (error) {
      console.warn("Due-vault polling failed; retrying.", error);
      await new Promise<void>((resolve) =>
        setTimeout(resolve, DUE_POLL_INTERVAL_MS),
      );
      continue;
    }
    const dueVaults = vaults.filter((vault) => vault.status === "due");
    if (dueVaults.length >= BATCH_SIZE) {
      return dueVaults.slice(0, BATCH_SIZE);
    }

    const fundedActiveVaults = vaults.filter(
      (vault) =>
        vault.status === "active" &&
        vault.balance - feeForNextCycle(vault.cycles) >=
          vault.minimumContinuingLovelace,
    );
    const subscriptionsToCreate =
      BATCH_SIZE - dueVaults.length - fundedActiveVaults.length;

    if (subscriptionsToCreate > 0) {
      for (let index = 0; index < subscriptionsToCreate; index += 1) {
        await createOwnedVault(builder, BATCH_SUBSCRIPTION_BUDGET_ADA);
      }
      continue;
    }

    await new Promise<void>((resolve) =>
      setTimeout(resolve, DUE_POLL_INTERVAL_MS),
    );
  }
}

async function createBuilder(): Promise<SubvaultTxBuilder> {
  await meshWallet.init();
  return new SubvaultTxBuilder({
    wallet: meshWallet as unknown as BrowserWallet,
  });
}

async function createCollectionBuilder(): Promise<SubvaultTxBuilder> {
  await meshWallet.init();
  const providerAddress = process.env.APP_WALLET_ADDRESS?.trim();
  if (!providerAddress) {
    throw new Error("APP_WALLET_ADDRESS is required for collection.");
  }
  const paymentKeyHash = deserializeAddress(providerAddress).pubKeyHash;
  if (!paymentKeyHash) {
    throw new Error("APP_WALLET_ADDRESS must have a public-key payment credential.");
  }
  const mnemonic = process.env.APP_MNEMONIC?.trim();
  if (!mnemonic) throw new Error("APP_MNEMONIC is required for collection.");
  const changeWallet = new MeshWallet({
    accountIndex: 1,
    networkId: 0,
    fetcher: getProvider(),
    submitter: getProvider(),
    key: {
      type: "mnemonic",
      words: mnemonic.split(/\s+/),
    },
  });
  await changeWallet.init();
  const changeAddress = await changeWallet.getChangeAddress();
  const baseAddress = await meshWallet.getChangeAddress();
  const collectionWallet = {
    getNetworkId: meshWallet.getNetworkId.bind(meshWallet),
    getChangeAddress: async () => changeAddress,
    getUsedAddresses: async () => [baseAddress, changeAddress],
    getUnusedAddresses: async () => [],
    getUtxos: meshWallet.getUtxos.bind(meshWallet),
    getCollateral: meshWallet.getCollateral.bind(meshWallet),
    getBalance: meshWallet.getBalance.bind(meshWallet),
    signTx: meshWallet.signTx.bind(meshWallet),
    submitTx: meshWallet.submitTx.bind(meshWallet),
  } as unknown as BrowserWallet;
  const builder = new SubvaultTxBuilder({ wallet: collectionWallet });
  await builder.initialize();
  return builder;
}

async function createInitializedBuilder(): Promise<SubvaultTxBuilder> {
  const builder = await createBuilder();
  await builder.initialize();
  const deployment = await getDeployment();
  const registry = (
    await getProvider().fetchAddressUTxOs(deployment.registryAddress)
  ).some((utxo) =>
    utxo.output.amount.some(
      (asset) =>
        asset.unit === deployment.registryUnit &&
        BigInt(asset.quantity) === BigInt(1),
    ),
  );
  if (!registry) {
    const txHash = await builder.initializeRegistry();
    await confirmAndRecord("initializeRegistry", txHash);
  }
  return builder;
}

(runCardanoIntegrationTests ? describe : describe.skip)("Subvault Cardano integration", () => {
  beforeAll(async () => {
    const mnemonic = process.env.APP_MNEMONIC?.trim();
    if (!mnemonic || mnemonic.split(/\s+/).length < 12) {
      throw new Error(
        "APP_MNEMONIC must contain a funded Preprod wallet mnemonic.",
      );
    }

    meshWallet = new MeshWallet({
      accountIndex: 0,
      networkId: 0,
      fetcher: getProvider(),
      submitter: getProvider(),
      key: {
        type: "mnemonic",
        words: mnemonic.split(/\s+/),
      },
    });
    await meshWallet.init();
  });

  test(
    "initializes the Subvault registry",
    async () => {
      const builder = await createInitializedBuilder();
      const state = await builder.getVaults();
      if (state.initialized) {
        console.log("Registry is already initialized; skipping redundant initialization.");
        return;
      }
      throw new Error("The registry initialization did not persist.");
    },
    600_000,
  );

  test(
    "subscribes to a vault",
    async () => {
      const builder = await createInitializedBuilder();
      const txHash = await builder.subscribe("12");
      await confirmAndRecord("subscribe", txHash);
      expect(txHash).toMatch(/^[0-9a-f]{64}$/);
    },
    600_000,
  );

  test(
    "tops up a vault owned by the test wallet",
    async () => {
      const builder = await createInitializedBuilder();
      const vault =
        (await builder.getWalletVaults()).at(0) ??
        (await createOwnedVault(builder));

      const txHash = await builder.topUp(vault, "1");
      await confirmAndRecord("topUp", txHash);
      expect(txHash).toMatch(/^[0-9a-f]{64}$/);
    },
    600_000,
  );

  test(
    "cancels a vault owned by the test wallet",
    async () => {
      const builder = await createInitializedBuilder();
      const vault =
        (await builder.getWalletVaults()).at(0) ??
        (await createOwnedVault(builder));

      const txHash = await builder.cancel(vault);
      await confirmAndRecord("cancel", txHash);
      expect(txHash).toMatch(/^[0-9a-f]{64}$/);
    },
    600_000,
  );

  test(
    "charges one vault on time at a discounted tier",
    async () => {
      const builder = await createInitializedBuilder();
      const collectionBuilder = await createCollectionBuilder();
      const vault = await createOwnedVault(builder, "34");
      const firstDue = await waitForVault(
        builder,
        vault.id,
        (item) => item.status === "due",
      );
      const firstChargeHash = await collectionBuilder.charge([firstDue]);
      await confirmTransaction(firstChargeHash);
      const chargedVault = await fetchVaultFromTransaction(
        firstChargeHash,
      );
      const waitMs = Math.max(
        0,
        chargedVault.nextChargeAt - Date.now() + 30_000,
      );
      await new Promise<void>((resolve) => setTimeout(resolve, waitMs));
      const txHash = await collectionBuilder.charge([chargedVault]);
      await confirmAndRecord("chargeOnTime", txHash);

      expect(chargedVault.cycles).toBe(2);
      expect(feeForNextCycle(chargedVault.cycles)).toBe(BigInt(9_000_000));
      expect(txHash).toMatch(/^[0-9a-f]{64}$/);
    },
    1_800_000,
  );

  test(
    "collects one newly subscribed vault",
    async () => {
      const builder = await createInitializedBuilder();
      const vault = await createOwnedVault(builder);
      const due = await waitForVault(
        builder,
        vault.id,
        (item) => item.status === "due",
      );

      const collectionBuilder = await createCollectionBuilder();
      const txHash = await collectionBuilder.charge([due]);
      await confirmAndRecord("collectSingle", txHash);
      const collected = await waitForVault(
        builder,
        vault.id,
        (item) => item.cycles === due.cycles + 1,
      );

      expect(due.cycles).toBe(1);
      expect(collected.cycles).toBe(2);
      expect(collected.balance).toBe(
        due.balance - feeForNextCycle(due.cycles),
      );
      expect(txHash).toMatch(/^[0-9a-f]{64}$/);
    },
    1_800_000,
  );

  test(
    "charges one overdue vault exactly once",
    async () => {
      const builder = await createInitializedBuilder();
      const vault = await createOwnedVault(builder);
      await waitForVault(
        builder,
        vault.id,
        (item) => item.status === "due",
      );
      await new Promise<void>((resolve) =>
        setTimeout(resolve, LATE_CHARGE_DELAY_MS),
      );
      const overdue = await waitForVault(
        builder,
        vault.id,
        (item) => item.status === "due",
      );

      const collectionBuilder = await createCollectionBuilder();
      const txHash = await collectionBuilder.charge([overdue]);
      await confirmAndRecord("chargeLate", txHash);
      const charged = await waitForVault(
        builder,
        vault.id,
        (item) => item.cycles === overdue.cycles + 1,
      );

      expect(overdue.nextChargeAt).toBeLessThan(Date.now() - 10 * 60_000);
      expect(charged.cycles).toBe(overdue.cycles + 1);
      expect(txHash).toMatch(/^[0-9a-f]{64}$/);
    },
    1_800_000,
  );

  test(
    "charges exactly three due vaults in one batch",
    async () => {
      const builder = await createInitializedBuilder();
      const batch = await waitForDueVaultBatch(builder);
      const collectionBuilder = await createCollectionBuilder();
      const txHash = await collectionBuilder.charge(batch);
      await confirmAndRecord("batchCollect", txHash);

      expect(batch).toHaveLength(BATCH_SIZE);
      expect(new Set(batch.map((vault) => vault.id)).size).toBe(BATCH_SIZE);
      expect(txHash).toMatch(/^[0-9a-f]{64}$/);
    },
    1_800_000,
  );
});

async function confirmTransaction(txHash: string): Promise<void> {
  console.log(`Waiting for transaction ${txHash}`);
  const deadline = Date.now() + 600_000;
  while (Date.now() < deadline) {
    try {
      const transaction = await getProvider().fetchTxInfo(txHash);
      if (transaction.block) return;
    } catch {
      // The transaction can remain in the mempool briefly after submission.
    }
    await new Promise<void>((resolve) => setTimeout(resolve, 5_000));
  }
  throw new Error(`Transaction ${txHash} was not confirmed within 10 minutes.`);
}
