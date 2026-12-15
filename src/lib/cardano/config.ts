import {
  applyParamsToScript,
  deserializeAddress,
  resolveScriptHash,
  serializePlutusScript,
  serializeRewardAddress,
  mPubKeyAddress,
  type PlutusScript,
} from "@meshsdk/core";
import { BlockfrostProvider } from "@meshsdk/provider";

const NETWORK_ID = 0;
const REGISTRY_TOKEN_NAME = "5355425641554c542d494e444558";
const CYCLE_MILLISECONDS = 600_000;

export const CIP68_100_PREFIX = "000643b0";
export const CIP68_222_PREFIX = "000de140";
export const BASE_CYCLE_FEE = BigInt(10_000_000);
export const MINIMUM_VAULT_LOVELACE = BigInt(2_000_000);

export type RegistrySeed = {
  txHash: string;
  outputIndex: number;
};

// UTxO chứa CIP-33 reference script (registry hoặc subscription).
export type ReferenceScriptUtxo = {
  txHash: string;
  outputIndex: number;
};

export type Deployment = {
  providerAddress: string;
  registrySeed: RegistrySeed;
  registryPolicy: PlutusScript;
  registryPolicyId: string;
  registryAddress: string;
  subscription: PlutusScript;
  subscriptionHash: string;
  scriptAddress: string;
  rewardAddress: string;
  registryUnit: string;
  // CIP-33: khi cấu hình, builder dùng reference script thay vì inline
  // (giảm phí ~0.25-0.35 ADA/tx spend/mint/withdraw có script witness).
  registryReference?: ReferenceScriptUtxo;
  subscriptionReference?: ReferenceScriptUtxo;
};

type BlueprintValidator = {
  title: string;
  compiledCode: string;
};

type Blueprint = {
  validators: BlueprintValidator[];
};

let provider: BlockfrostProvider | undefined;
let deployment: Deployment | undefined;

export function getProvider(): BlockfrostProvider {
  if (!provider) {
    // Demeter (Blockfrost port): Mesh không gửi header khi dùng base URL,
    // nên đưa API key làm first label của host theo tài liệu Demeter.
    // Thứ tự ưu tiên: base URL tùy chỉnh > Demeter key > Blockfrost project ID.
    const demeterKey =
      process.env.NEXT_PUBLIC_DEMETER_API_KEY?.trim() ||
      process.env.DEMETER_BLOCKFROST_PREPROD_KEY?.trim() ||
      process.env.DEMETER_API_KEY?.trim();
    const customBaseUrl =
      process.env.NEXT_PUBLIC_BLOCKFROST_API_BASE_URL?.trim() ||
      process.env.BLOCKFROST_API_BASE_URL?.trim();
    if (customBaseUrl) {
      provider = new BlockfrostProvider(customBaseUrl.replace(/\/+$/, ""));
    } else if (demeterKey) {
      provider = new BlockfrostProvider(
        `https://${demeterKey}.cardano-preprod.blockfrost-m1.dmtr.host/api/v0`,
      );
    } else {
      const projectId =
        process.env.NEXT_PUBLIC_BLOCKFROST_PREPROD_PROJECT_ID?.trim() ||
        process.env.BLOCKFROST_PREPROD_PROJECT_ID?.trim() ||
        process.env.BLOCKFROST_API_KEY?.trim();
      if (!projectId) {
        throw new Error(
          "Missing provider credentials. Set DEMETER_API_KEY (Demeter Blockfrost port) or NEXT_PUBLIC_BLOCKFROST_PREPROD_PROJECT_ID.",
        );
      }
      provider = new BlockfrostProvider(projectId);
    }
  }
  return provider;
}

export function getProviderPaymentKeyHash(): string {
  const hash = deserializeAddress(requiredEnv("APP_WALLET_ADDRESS")).pubKeyHash;
  if (!hash) throw new Error("The configured provider address must have a public-key payment credential.");
  return hash;
}

function requiredEnv(name: string): string {
  const value =
    name === "APP_WALLET_ADDRESS"
      ? process.env.NEXT_PUBLIC_APP_WALLET_ADDRESS?.trim() || process.env.APP_WALLET_ADDRESS?.trim()
      : process.env[name]?.trim();
  if (!value) throw new Error(`Missing ${name}. Copy .env.example to .env.local and configure it.`);
  return value;
}

// Seed UTxO biến registry policy thành One-Shot NFT thực thụ.
// Có thể cấu hình qua biến môi trường công khai hoặc phía server.
function requiredRegistrySeed(): RegistrySeed {
  const raw =
    process.env.NEXT_PUBLIC_REGISTRY_SEED_UTXO?.trim() ||
    process.env.REGISTRY_SEED_UTXO?.trim();
  if (!raw) {
    throw new Error(
      "Missing REGISTRY_SEED_UTXO. Set it to <txHash>#<outputIndex> of a pure-ADA UTxO controlled by the provider wallet.",
    );
  }
  const match = /^([0-9a-fA-F]{64})#(0|[1-9]\d*)$/.exec(raw);
  if (!match) {
    throw new Error(
      "REGISTRY_SEED_UTXO must use the form <64-hex-tx-hash>#<output-index>.",
    );
  }
  const outputIndex = Number(match[2]);
  if (!Number.isSafeInteger(outputIndex)) {
    throw new Error("REGISTRY_SEED_UTXO has an invalid output index.");
  }
  return { txHash: match[1].toLowerCase(), outputIndex };
}

// Parse cấu hình reference UTxO dạng <txHash>#<index>; vắng mặt thì undefined.
function optionalReferenceUtxo(...names: string[]): ReferenceScriptUtxo | undefined {
  const raw = names
    .map((name) => process.env[name]?.trim())
    .find((value) => value);
  if (!raw) return undefined;
  const match = /^([0-9a-fA-F]{64})#(0|[1-9]\d*)$/.exec(raw);
  if (!match) {
    throw new Error(
      "Reference script UTxO must use the form <64-hex-tx-hash>#<output-index>.",
    );
  }
  const outputIndex = Number(match[2]);
  if (!Number.isSafeInteger(outputIndex)) {
    throw new Error("Reference script UTxO has an invalid output index.");
  }
  return { txHash: match[1].toLowerCase(), outputIndex };
}

async function loadBlueprint(): Promise<Blueprint> {
  if (typeof window === "undefined") {
    const blueprint = await import("../../../public/contracts/plutus.json");
    const validators = blueprint.default?.validators ?? blueprint.validators;
    if (!Array.isArray(validators)) {
      throw new Error("The generated Aiken blueprint has an invalid format.");
    }
    return { validators };
  }

  const response = await fetch("/contracts/plutus.json");
  if (!response.ok) {
    throw new Error("Aiken blueprint is missing. Run `bun run contracts:build` before starting the app.");
  }
  const blueprint: unknown = await response.json();
  if (
    !blueprint ||
    typeof blueprint !== "object" ||
    !("validators" in blueprint) ||
    !Array.isArray(blueprint.validators)
  ) {
    throw new Error("The generated Aiken blueprint has an invalid format.");
  }
  return blueprint as Blueprint;
}

function findValidator(blueprint: Blueprint, suffix: string): string {
  const validator = blueprint.validators.find((item) => item.title.endsWith(suffix));
  if (!validator?.compiledCode) {
    throw new Error(`Aiken blueprint is missing validator ${suffix}. Rebuild the contracts.`);
  }
  return validator.compiledCode;
}

export async function getDeployment(): Promise<Deployment> {
  if (deployment) return deployment;

  const providerAddress = requiredEnv("APP_WALLET_ADDRESS");
  const providerAddressParts = deserializeAddress(providerAddress);
  if (!providerAddressParts.pubKeyHash) {
    throw new Error("APP_WALLET_ADDRESS must have a public-key payment credential.");
  }

  const registrySeed = requiredRegistrySeed();
  const blueprint = await loadBlueprint();
  // Tham số thứ tư là base_fee dùng chống griefing ở registry spend.
  const registryParams = [
    providerAddressParts.pubKeyHash,
    REGISTRY_TOKEN_NAME,
    {
      alternative: 0,
      fields: [registrySeed.txHash, registrySeed.outputIndex],
    },
    Number(BASE_CYCLE_FEE),
  ] as unknown as Parameters<typeof applyParamsToScript>[1];
  const registryCode = applyParamsToScript(
    findValidator(blueprint, ".registry_policy.mint"),
    registryParams,
  );
  const registryPolicy: PlutusScript = { code: registryCode, version: "V3" };
  const registryPolicyId = resolveScriptHash(registryCode, "V3");
  const registryAddress = serializePlutusScript(
    registryPolicy,
    undefined,
    NETWORK_ID,
  ).address;

  const stakeHash =
    providerAddressParts.stakeCredentialHash ||
    providerAddressParts.stakeScriptCredentialHash ||
    undefined;
  const providerAddressData = mPubKeyAddress(
    providerAddressParts.pubKeyHash,
    stakeHash,
    Boolean(providerAddressParts.stakeScriptCredentialHash),
  );
  const subscriptionCode = applyParamsToScript(
    findValidator(blueprint, ".subscription.mint"),
    [
      providerAddressData,
      registryPolicyId,
      REGISTRY_TOKEN_NAME,
      CYCLE_MILLISECONDS,
      Number(BASE_CYCLE_FEE),
    ],
  );
  const subscription: PlutusScript = { code: subscriptionCode, version: "V3" };
  const subscriptionHash = resolveScriptHash(subscriptionCode, "V3");
  const scriptAddress = serializePlutusScript(subscription, undefined, NETWORK_ID).address;

  deployment = {
    providerAddress,
    registrySeed,
    registryPolicy,
    registryPolicyId,
    registryAddress,
    subscription,
    subscriptionHash,
    scriptAddress,
    rewardAddress: serializeRewardAddress(subscriptionHash, true, NETWORK_ID),
    registryUnit: registryPolicyId + REGISTRY_TOKEN_NAME,
    registryReference: optionalReferenceUtxo(
      "NEXT_PUBLIC_REGISTRY_REFERENCE_UTXO",
      "REGISTRY_REFERENCE_UTXO",
    ),
    subscriptionReference: optionalReferenceUtxo(
      "NEXT_PUBLIC_SUBSCRIPTION_REFERENCE_UTXO",
      "SUBSCRIPTION_REFERENCE_UTXO",
    ),
  };
  return deployment;
}
