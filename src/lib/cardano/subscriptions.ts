import {
  BrowserWallet,
  deserializeAddress,
  deserializeDatum,
  serializeData,
  SLOT_CONFIG_NETWORK,
  slotToBeginUnixTime,
  type Asset,
  type UTxO,
} from "@meshsdk/core";
import { getUtxoMinLovelace, MeshTxBuilder } from "@meshsdk/transaction";
import {
  BASE_CYCLE_FEE,
  CIP68_100_PREFIX,
  CIP68_222_PREFIX,
  getDeployment,
  getProvider,
  getProviderPaymentKeyHash,
  MINIMUM_VAULT_LOVELACE,
  type Deployment,
} from "./config";

const CYCLE_MS = 600_000;
const MAX_TX_WINDOW_MS = 120_000;
const LOVELACE = "lovelace";
const SUBSCRIPTION_TIER_FEES = {
  Bronze: BigInt(10_000_000),
  Silver: BigInt(9_000_000),
  Gold: BigInt(8_000_000),
} as const;

export type Tier = keyof typeof SUBSCRIPTION_TIER_FEES;
export type VaultStatus = "active" | "due" | "insufficient";

export const subscriptionRedeemers = {
  burnPair: { constructor: 1, fields: [] },
  topUp: { constructor: 0, fields: [] },
  charge: { constructor: 1, fields: [] },
  cancel: { constructor: 2, fields: [] },
  batchCollect: { constructor: 0, fields: [] },
  certificate: { constructor: 0, fields: [] },
} as const;

export const registryMintRedeemer = { constructor: 0, fields: [] };
export const registrySpendRedeemer = { constructor: 0, fields: [] };

export function subscribeRedeemer(ownerHash: string): object {
  return {
    constructor: 0,
    fields: [{ bytes: ownerHash }],
  };
}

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

type DataJson = {
  [key: string]: unknown;
  fields?: unknown[];
  map?: Array<{ k: DataJson; v: DataJson }>;
  bytes?: string;
  int?: number | string;
};

function asRecord(value: unknown): DataJson {
  if (!value || typeof value !== "object") {
    throw new Error("A vault has an invalid inline datum.");
  }
  return value as DataJson;
}

function asInteger(value: DataJson | undefined, field: string): number {
  if (!value || value.int === undefined) throw new Error(`Vault datum is missing ${field}.`);
  const number = Number(value.int);
  if (!Number.isSafeInteger(number)) throw new Error(`Vault datum has an invalid ${field}.`);
  return number;
}

function asBytes(value: DataJson | undefined, field: string): string {
  if (!value?.bytes || !/^(?:[0-9a-f]{2})+$/i.test(value.bytes)) {
    throw new Error(`Vault datum has an invalid ${field}.`);
  }
  return value.bytes.toLowerCase();
}

function metadata(datum: DataJson): Map<string, DataJson> {
  const constructor = Object.getOwnPropertyDescriptor(datum, "constructor")?.value;
  if (
    Number(constructor) !== 0 ||
    !Array.isArray(datum.fields) ||
    datum.fields.length !== 2
  ) {
    throw new Error(
      `Vault inline datum is not a CIP-68 metadata datum: constructor=${String(constructor)}, fields=${Array.isArray(datum.fields) ? datum.fields.length : "missing"}`,
    );
  }
  const metadataMap = asRecord(datum.fields[0]);
  if (!Array.isArray(metadataMap.map)) {
    throw new Error(
      `Vault datum metadata map is invalid: keys=${Object.keys(metadataMap).join(",") || "none"}`,
    );
  }
  return new Map(
    metadataMap.map.map(({ k, v }) => {
      const key = asBytes(k, "metadata key");
      return [key, v];
    }),
  );
}

function bytesFromString(value: string): string {
  return Array.from(new TextEncoder().encode(value), (byte) =>
    byte.toString(16).padStart(2, "0"),
  ).join("");
}

function bytesToString(value: string): string {
  const bytes = value.match(/.{2}/g)?.map((byte) => Number.parseInt(byte, 16)) ?? [];
  return new TextDecoder().decode(new Uint8Array(bytes));
}

function dataInt(value: number): DataJson {
  return { int: value };
}

function dataBytes(value: string): DataJson {
  return { bytes: value };
}

function metadataDatum(entries: Array<[string, DataJson]>): object {
  return {
    constructor: 0,
    fields: [
      {
        map: entries.map(([key, value]) => ({
          k: { bytes: bytesFromString(key) },
          v: value,
        })),
      },
      { int: 1 },
    ],
  };
}

function getField(map: Map<string, DataJson>, key: string): DataJson | undefined {
  return map.get(bytesFromString(key));
}

export function tierForCycles(cycles: number): Tier {
  return cycles >= 6 ? "Gold" : cycles >= 3 ? "Silver" : "Bronze";
}

export function feeForNextCycle(cycles: number): bigint {
  return SUBSCRIPTION_TIER_FEES[tierForCycles(cycles + 1)];
}

function nextDatumAfterCharge(current: DataJson, cycles: number, dueAt: number): object {
  const map = metadata(current);
  const retained = [...map.entries()].filter(
    ([key]) =>
      key !== bytesFromString("paid_cycles") &&
      key !== bytesFromString("next_charge_at"),
  );
  return metadataDatum([
    ...retained.map(([key, value]) => [bytesToString(key), value] as [string, DataJson]),
    ["paid_cycles", dataInt(cycles + 1)],
    ["next_charge_at", dataInt(dueAt)],
  ]);
}

function unitBalance(utxo: UTxO, unit: string): bigint {
  return BigInt(utxo.output.amount.find((asset) => asset.unit === unit)?.quantity ?? "0");
}

function utxoDatum(utxo: UTxO): DataJson {
  if (!utxo.output.plutusData) throw new Error("Vault UTxO is missing its inline datum.");
  return asRecord(deserializeDatum(utxo.output.plutusData));
}

function memberSuffixFromUnit(unit: string, prefix: string, policyId: string): string | undefined {
  if (!unit.startsWith(policyId + prefix)) return undefined;
  return unit.slice(policyId.length + prefix.length);
}

function memberUnits(id: number, policyId: string): { referenceUnit: string; userUnit: string } {
  const suffix = bytesFromString(`Member #${id}`);
  return {
    referenceUnit: policyId + CIP68_100_PREFIX + suffix,
    userUnit: policyId + CIP68_222_PREFIX + suffix,
  };
}

function getValiditySlots(latestBlock: {
  slot: string;
  time: number;
}): { start: number; end: number; endTime: number } {
  const config = SLOT_CONFIG_NETWORK.preprod;
  const elapsedSlots = Math.max(
    0,
    Math.ceil((Date.now() - chainTimeMs(latestBlock.time)) / config.slotLength),
  );
  const currentSlot = Number(latestBlock.slot) + elapsedSlots;
  const windowSlots = Math.ceil(MAX_TX_WINDOW_MS / config.slotLength);
  // Dành gần như toàn bộ cửa sổ 120 giây cho tương lai để transaction kịp
  // vào block; chỉ lùi 5 slot để bù lệch đồng hồ giữa client và chain.
  const start = Math.max(0, currentSlot - 5);
  const end = start + windowSlots;
  return { start, end, endTime: slotToBeginUnixTime(end, config) };
}

// Dịch cửa sổ validity để lower bound không sớm hơn thời điểm đến hạn.
// Charge yêu cầu lower >= next_charge_at, nên không thể dùng cửa sổ bắt đầu
// quá khứ như subscribe.
function validityNotBefore(
  validity: { start: number; end: number; endTime: number },
  notBeforeMs: number,
): { start: number; end: number; endTime: number } {
  const config = SLOT_CONFIG_NETWORK.preprod;
  const startTime = slotToBeginUnixTime(validity.start, config);
  if (startTime >= notBeforeMs) return validity;
  const shiftSlots = Math.ceil((notBeforeMs - startTime) / config.slotLength);
  const windowSlots = Math.ceil(MAX_TX_WINDOW_MS / config.slotLength);
  const start = validity.start + shiftSlots;
  const end = start + windowSlots;
  return { start, end, endTime: slotToBeginUnixTime(end, config) };
}

function datumBalanceAfter(
  utxo: UTxO,
  balance: bigint,
  datum: object,
  coinsPerUtxoSize: number,
): bigint {
  const encodedDatum = serializeData(datum, "JSON");
  return getUtxoMinLovelace(
    {
      address: utxo.output.address,
      amount: [
        ...utxo.output.amount.filter((asset) => asset.unit !== LOVELACE),
        { unit: LOVELACE, quantity: balance.toString() },
      ],
      plutusData: encodedDatum,
    },
    coinsPerUtxoSize,
  );
}

export async function fetchVaults(): Promise<{ initialized: boolean; vaults: VaultRecord[] }> {
  const deployment = await getDeployment();
  const provider = getProvider();
  const [vaultUtxos, registryUtxos, protocolParameters, latestBlock] =
    await Promise.all([
      provider.fetchAddressUTxOs(deployment.scriptAddress),
      provider.fetchAddressUTxOs(deployment.registryAddress),
      provider.fetchProtocolParameters(),
      provider.fetchLatestBlock(),
    ]);
  const coinsPerUtxoSize = protocolParameters.coinsPerUtxoSize;
  const initialized = registryUtxos.some(
    (utxo) => unitBalance(utxo, deployment.registryUnit) === BigInt(1),
  );
  const vaults: VaultRecord[] = [];

  for (const utxo of vaultUtxos) {
    const referenceAsset = utxo.output.amount.find((asset) =>
      memberSuffixFromUnit(asset.unit, CIP68_100_PREFIX, deployment.subscriptionHash),
    );
    if (!referenceAsset || BigInt(referenceAsset.quantity) !== BigInt(1)) continue;

    const datum = utxoDatum(utxo);
    const fields = metadata(datum);
    const id = asInteger(getField(fields, "member_id"), "member_id");
    const cycles = asInteger(getField(fields, "paid_cycles"), "paid_cycles");
    const nextChargeAt = asInteger(getField(fields, "next_charge_at"), "next_charge_at");
    const tier = tierForCycles(cycles);
    const { referenceUnit, userUnit } = memberUnits(id, deployment.subscriptionHash);
    const balance = unitBalance(utxo, LOVELACE);
    const fee = feeForNextCycle(cycles);
    const nextDatum = nextDatumAfterCharge(
      datum,
      cycles,
      nextChargeAt + CYCLE_MS + MAX_TX_WINDOW_MS,
    );
    const minimumOutput = datumBalanceAfter(
      utxo,
      balance > fee ? balance - fee : BigInt(0),
      nextDatum,
      coinsPerUtxoSize,
    );
    const minimumContinuingLovelace =
      minimumOutput > MINIMUM_VAULT_LOVELACE ? minimumOutput : MINIMUM_VAULT_LOVELACE;
    const due = nextChargeAt <= chainTimeMs(latestBlock.time);

    vaults.push({
      id,
      cycles,
      tier,
      balance,
      nextChargeAt,
      referenceUnit,
      userUnit,
      utxo,
      status: due
        ? balance - fee >= minimumContinuingLovelace
          ? "due"
          : "insufficient"
        : "active",
      minimumContinuingLovelace,
    });
  }

  return { initialized, vaults: vaults.sort((a, b) => a.id - b.id) };
}

export async function getWalletMemberVaults(wallet: BrowserWallet): Promise<VaultRecord[]> {
  if ((await wallet.getNetworkId()) !== 0) {
    throw new Error("Connect a testnet wallet to view Preprod memberships.");
  }
  const { vaults } = await fetchVaults();
  const balance = await wallet.getBalance();
  const heldAssets = new Set(balance.filter((asset) => BigInt(asset.quantity) > BigInt(0)).map((asset) => asset.unit));
  return vaults.filter((vault) => heldAssets.has(vault.userUnit));
}

type BlockfrostTxOutput = {
  output_index: number;
  address: string;
  amount: Array<{ unit: string; quantity: string }>;
  inline_datum?: string;
};

export async function fetchVaultFromTransaction(
  txHash: string,
): Promise<VaultRecord> {
  const projectId =
    process.env.BLOCKFROST_PREPROD_PROJECT_ID?.trim() ||
    process.env.BLOCKFROST_API_KEY?.trim();
  if (!projectId) {
    throw new Error("BLOCKFROST_PREPROD_PROJECT_ID is required.");
  }

  const response = await fetch(
    `https://cardano-preprod.blockfrost.io/api/v0/txs/${txHash}/utxos`,
    {
      headers: { project_id: projectId },
      cache: "no-store",
    },
  );
  if (!response.ok) {
    throw new Error(`Blockfrost transaction UTxO lookup failed with HTTP ${response.status}.`);
  }

  const payload: unknown = await response.json();
  if (!payload || typeof payload !== "object" || !("outputs" in payload)) {
    throw new Error("Blockfrost returned an invalid transaction UTxO response.");
  }
  const deployment = await getDeployment();
  const output = (payload.outputs as BlockfrostTxOutput[]).find(
    (item) =>
      item.inline_datum &&
      item.amount.some((asset) =>
        asset.unit.startsWith(deployment.subscriptionHash + CIP68_100_PREFIX),
      ),
  );
  if (!output?.inline_datum) {
    throw new Error(`Transaction ${txHash} has no continuing vault output.`);
  }
  const outputIndex = output.output_index;
  const utxo: UTxO = {
    input: { txHash, outputIndex },
    output: {
      address: output.address,
      amount: output.amount,
      plutusData: output.inline_datum,
    },
  };
  const datum = utxoDatum(utxo);
  const fields = metadata(datum);
  const id = asInteger(getField(fields, "member_id"), "member_id");
  const cycles = asInteger(getField(fields, "paid_cycles"), "paid_cycles");
  const nextChargeAt = asInteger(
    getField(fields, "next_charge_at"),
    "next_charge_at",
  );
  const tier = tierForCycles(cycles);
  const { referenceUnit, userUnit } = memberUnits(
    id,
    deployment.subscriptionHash,
  );
  const referenceAsset = output.amount.find(
    (asset) => asset.unit === referenceUnit,
  );
  if (!referenceAsset || BigInt(referenceAsset.quantity) !== BigInt(1)) {
    throw new Error(`Transaction ${txHash} output ${outputIndex} has no reference NFT.`);
  }

  const balance = unitBalance(utxo, LOVELACE);
  const fee = feeForNextCycle(cycles);
  const parametersResponse = await fetch(
    "https://cardano-preprod.blockfrost.io/api/v0/epochs/latest/parameters",
    {
      headers: { project_id: projectId },
      cache: "no-store",
    },
  );
  if (!parametersResponse.ok) {
    throw new Error(
      `Blockfrost protocol parameters lookup failed with HTTP ${parametersResponse.status}.`,
    );
  }
  const parameters = (await parametersResponse.json()) as {
    coins_per_utxo_size?: string;
  };
  const coinsPerUtxoSize = Number(parameters.coins_per_utxo_size);
  if (!Number.isFinite(coinsPerUtxoSize) || coinsPerUtxoSize <= 0) {
    throw new Error("Blockfrost returned invalid coins-per-UTxO size.");
  }
  const nextDatum = nextDatumAfterCharge(
    datum,
    cycles,
    nextChargeAt + CYCLE_MS + MAX_TX_WINDOW_MS,
  );
  const minimumOutput = datumBalanceAfter(
    utxo,
    balance > fee ? balance - fee : BigInt(0),
    nextDatum,
    coinsPerUtxoSize,
  );
  const minimumContinuingLovelace =
    minimumOutput > MINIMUM_VAULT_LOVELACE
      ? minimumOutput
      : MINIMUM_VAULT_LOVELACE;
  const due = nextChargeAt <= Date.now();
  return {
    id,
    cycles,
    tier,
    balance,
    nextChargeAt,
    referenceUnit,
    userUnit,
    utxo,
    status:
      due && balance - fee >= minimumContinuingLovelace
        ? "due"
        : due
          ? "insufficient"
          : "active",
    minimumContinuingLovelace,
  };
}

// Chuỗi ref của hai reference UTxO (nếu đã cấu hình CIP-33).
function referenceRefs(deployment: Deployment): Set<string> {
  return new Set(
    [deployment.registryReference, deployment.subscriptionReference]
      .filter((ref): ref is NonNullable<typeof ref> => Boolean(ref))
      .map((ref) => `${ref.txHash}#${ref.outputIndex}`),
  );
}

// Lọc reference UTxO khỏi danh sách ví: chúng chỉ được đọc tham chiếu,
// không bao giờ được chọn làm input tiêu tiền.
function excludeReferenceUtxos(utxos: UTxO[], deployment: Deployment): UTxO[] {
  const refs = referenceRefs(deployment);
  if (!refs.size) return utxos;
  return utxos.filter(
    (utxo) => !refs.has(`${utxo.input.txHash}#${utxo.input.outputIndex}`),
  );
}

async function buildBase(wallet: BrowserWallet): Promise<{
  builder: MeshTxBuilder;
  address: string;
  paymentKeyHash: string;
  collateral: UTxO;
  walletUtxos: UTxO[];
}> {
  if ((await wallet.getNetworkId()) !== 0) {
    throw new Error("Connect a testnet wallet. Mainnet transactions are not supported.");
  }
  const deployment = await getDeployment();
  const [address, collateralUtxos, allWalletUtxos] = await Promise.all([
    wallet.getChangeAddress(),
    wallet.getCollateral(),
    wallet.getUtxos(),
  ]);
  const walletUtxos = excludeReferenceUtxos(allWalletUtxos, deployment);
  const paymentKeyHash = deserializeAddress(address).pubKeyHash;
  const collateral = collateralUtxos[0];
  if (!paymentKeyHash) throw new Error("The connected wallet has no key-based payment address.");
  if (!collateral) throw new Error("The connected wallet must provide a pure-ADA collateral UTxO.");
  if (!walletUtxos?.length) throw new Error("The connected wallet has no spendable UTxOs.");

  return {
    builder: new MeshTxBuilder({
      fetcher: getProvider(),
      evaluator: getProvider(),
      network: "preprod",
    }),
    address,
    paymentKeyHash,
    collateral,
    walletUtxos,
  };
}

function addWalletFunding(
  builder: MeshTxBuilder,
  walletUtxos: UTxO[],
  collateral: UTxO,
  address: string,
  excluded: UTxO[] = [],
  changeAddress = address,
): void {
  const excludedRefs = new Set(
    [collateral, ...excluded].map((utxo) => `${utxo.input.txHash}#${utxo.input.outputIndex}`),
  );
  const fundable = walletUtxos.filter(
    (utxo) => !excludedRefs.has(`${utxo.input.txHash}#${utxo.input.outputIndex}`),
  );
  builder
    .txInCollateral(
      collateral.input.txHash,
      collateral.input.outputIndex,
      collateral.output.amount,
      collateral.output.address,
    )
    .selectUtxosFrom(fundable)
    .changeAddress(changeAddress);
}

function addVaultInput(builder: MeshTxBuilder, deployment: Deployment, vault: VaultRecord, redeemer: object): void {
  builder
    .spendingPlutusScriptV3()
    .txIn(
      vault.utxo.input.txHash,
      vault.utxo.input.outputIndex,
      vault.utxo.output.amount,
      vault.utxo.output.address,
    )
    .txInInlineDatumPresent()
    .txInRedeemerValue(redeemer, "JSON");
  // CIP-33: ưu tiên reference script khi đã cấu hình, fallback inline.
  if (deployment.subscriptionReference) {
    const ref = deployment.subscriptionReference;
    builder.spendingTxInReference(ref.txHash, ref.outputIndex);
  } else {
    builder.txInScript(deployment.subscription.code);
  }
}


// Gắn script witness theo CIP-33 khi đã cấu hình reference UTxO, ngược lại
// dùng inline script như cũ. Bỏ qua scriptSize/scriptHash để Mesh tự resolve
// script từ reference input trên chain (tránh lệch do double-CBOR encoding).
type ScriptKind = "registry" | "subscription";

function scriptCode(deployment: Deployment, kind: ScriptKind): string {
  return kind === "registry"
    ? deployment.registryPolicy.code
    : deployment.subscription.code;
}

function scriptReference(
  deployment: Deployment,
  kind: ScriptKind,
): Deployment["registryReference"] {
  return kind === "registry"
    ? deployment.registryReference
    : deployment.subscriptionReference;
}

function attachSpendingScript(
  builder: MeshTxBuilder,
  deployment: Deployment,
  kind: ScriptKind,
): void {
  const ref = scriptReference(deployment, kind);
  if (ref) builder.spendingTxInReference(ref.txHash, ref.outputIndex);
  else builder.txInScript(scriptCode(deployment, kind));
}

function attachMintScript(
  builder: MeshTxBuilder,
  deployment: Deployment,
  kind: ScriptKind,
): void {
  const ref = scriptReference(deployment, kind);
  if (ref) builder.mintTxInReference(ref.txHash, ref.outputIndex);
  else builder.mintingScript(scriptCode(deployment, kind));
}

function attachWithdrawalScript(
  builder: MeshTxBuilder,
  deployment: Deployment,
): void {
  const ref = deployment.subscriptionReference;
  if (ref) builder.withdrawalTxInReference(ref.txHash, ref.outputIndex);
  else builder.withdrawalScript(deployment.subscription.code);
}

function attachCertificateScript(
  builder: MeshTxBuilder,
  deployment: Deployment,
): void {
  const ref = deployment.subscriptionReference;
  if (ref) {
    builder.certificateTxInReference(
      ref.txHash,
      ref.outputIndex,
      undefined,
      undefined,
      "V3",
    );
  } else {
    builder.certificateScript(deployment.subscription.code, "V3");
  }
}

// Tạo hai UTxO chứa CIP-33 reference script (registry + subscription) tại địa
// chỉ của ví hiện tại. Provider chạy một lần sau mỗi lần đổi contract, rồi đặt
// REF đã trả về vào REGISTRY_REFERENCE_UTXO / SUBSCRIPTION_REFERENCE_UTXO.
// Output 0 là registry script, output 1 là subscription script.
export async function deployReferenceScripts(
  wallet: BrowserWallet,
): Promise<{ txHash: string; registryRef: string; subscriptionRef: string }> {
  const deployment = await getDeployment();
  if (deployment.registryReference && deployment.subscriptionReference) {
    throw new Error("Reference scripts are already configured for this deployment.");
  }
  const protocolParameters = await getProvider().fetchProtocolParameters();
  const { builder, address, collateral, walletUtxos } = await buildBase(wallet);

  const referenceAmount = (code: string): bigint => {
    const minimum = getUtxoMinLovelace(
      {
        address,
        amount: [lovelaceAsset(BigInt(1))],
        scriptRef: code,
      } as Parameters<typeof getUtxoMinLovelace>[0],
      protocolParameters.coinsPerUtxoSize,
    );
    // Cộng đệm 1 ADA cho an toàn trước biến động tính size của serializer.
    return minimum + BigInt(1_000_000);
  };

  builder
    .txOut(address, [lovelaceAsset(referenceAmount(deployment.registryPolicy.code))])
    .txOutReferenceScript(deployment.registryPolicy.code, "V3")
    .txOut(address, [lovelaceAsset(referenceAmount(deployment.subscription.code))])
    .txOutReferenceScript(deployment.subscription.code, "V3");
  addWalletFunding(builder, walletUtxos, collateral, address);

  const txHash = await signAndSubmit(builder, wallet);
  return {
    txHash,
    registryRef: `${txHash}#0`,
    subscriptionRef: `${txHash}#1`,
  };
}

function addInlineOutput(
  builder: MeshTxBuilder,
  address: string,
  amount: Asset[],
  datum: object,
): void {
  builder.txOut(address, amount).txOutInlineDatumValue(datum, "JSON");
}

async function signAndSubmit(builder: MeshTxBuilder, wallet: BrowserWallet): Promise<string> {
  const unsigned = await builder.complete();
  const signed = await wallet.signTx(unsigned);
  return wallet.submitTx(signed);
}

type ValiditySlots = {
  start: number;
  end: number;
  endTime: number;
};

function safeSlot(value: unknown): number | undefined {
  if (
    (typeof value !== "number" && typeof value !== "string") ||
    !/^\d+$/.test(String(value))
  ) {
    return undefined;
  }
  const slot = Number(value);
  return Number.isSafeInteger(slot) ? slot : undefined;
}

function nestedCurrentSlot(value: unknown, seen: Set<object>): number | undefined {
  if (!value || typeof value !== "object" || seen.has(value)) return undefined;
  seen.add(value);

  const record = value as Record<string, unknown>;
  const directSlot = safeSlot(record.currentSlot);
  if (directSlot !== undefined) return directSlot;

  for (const nested of Object.values(record)) {
    const slot = nestedCurrentSlot(nested, seen);
    if (slot !== undefined) return slot;
  }
  return undefined;
}

export function transactionSubmissionSlot(error: unknown): number | undefined {
  const objectSlot = nestedCurrentSlot(error, new Set());
  if (objectSlot !== undefined) return objectSlot;

  let serialized: string;
  try {
    serialized =
      error instanceof Error
        ? `${error.message}\n${JSON.stringify(error)}`
        : JSON.stringify(error);
  } catch {
    serialized = error instanceof Error ? error.message : String(error);
  }

  try {
    let parsed: unknown = JSON.parse(serialized);
    if (typeof parsed === "string") parsed = JSON.parse(parsed);
    const parsedSlot = nestedCurrentSlot(parsed, new Set());
    if (parsedSlot !== undefined) return parsedSlot;
  } catch {
    // Fall through to the textual formats used by provider errors.
  }

  const currentSlotMatch = serialized.match(
    /(?:["']currentSlot["']|currentSlot)\s*[:=]\s*["']?(\d+)/i,
  );
  const currentSlot = safeSlot(currentSlotMatch?.[1]);
  if (currentSlot !== undefined) return currentSlot;

  const slots = [...serialized.matchAll(/SlotNo\s+(\d+)/g)].map((match) =>
    safeSlot(match[1]),
  );
  return slots.at(-1);
}

function validityAroundSlot(slot: number): ValiditySlots {
  const config = SLOT_CONFIG_NETWORK.preprod;
  const windowSlots = Math.ceil(MAX_TX_WINDOW_MS / config.slotLength);
  const start = Math.max(0, slot - 5);
  const end = start + windowSlots;
  return { start, end, endTime: slotToBeginUnixTime(end, config) };
}

async function signAndSubmitWithValidity(
  build: (slots: ValiditySlots) => Promise<MeshTxBuilder>,
  wallet: BrowserWallet,
  initialSlots: ValiditySlots,
): Promise<string> {
  let slots = initialSlots;

  for (let attempt = 0; attempt < 2; attempt += 1) {
    const builder = await build(slots);
    const unsigned = await builder.complete();
    const signed = await wallet.signTx(unsigned);
    try {
      return await wallet.submitTx(signed);
    } catch (error) {
      const currentSlot = transactionSubmissionSlot(error);
      if (attempt === 1 || currentSlot === undefined) throw error;
      slots = validityAroundSlot(currentSlot);
    }
  }

  throw new Error("The transaction submission retry exhausted.");
}

function adaToLovelace(value: string): bigint {
  const match = /^(0|[1-9]\d*)(?:\.(\d{1,6}))?$/.exec(value.trim());
  if (!match) throw new Error("Enter an ADA amount with up to 6 decimal places.");
  const whole = BigInt(match[1]);
  const fraction = BigInt((match[2] ?? "").padEnd(6, "0"));
  return whole * BigInt(1_000_000) + fraction;
}

function lovelaceAsset(value: bigint): Asset {
  return { unit: LOVELACE, quantity: value.toString() };
}

export async function initializeProtocol(wallet: BrowserWallet): Promise<string> {
  const deployment = await getDeployment();
  const state = await fetchVaults();
  if (state.initialized) throw new Error("The subscription registry is already initialized.");

  const [latestBlock, protocolParameters] = await Promise.all([
    getProvider().fetchLatestBlock(),
    getProvider().fetchProtocolParameters(),
  ]);
  const slots = getValiditySlots(latestBlock);

  return signAndSubmitWithValidity(async (validity) => {
    const { builder, address, paymentKeyHash, collateral, walletUtxos } =
      await buildBase(wallet);
    const seedRef = `${deployment.registrySeed.txHash}#${deployment.registrySeed.outputIndex}`;
    const seedUtxo = walletUtxos.find(
      (utxo) => `${utxo.input.txHash}#${utxo.input.outputIndex}` === seedRef,
    );
    if (!seedUtxo) {
      throw new Error(
        `The configured REGISTRY_SEED_UTXO ${seedRef} is not available in the provider wallet. Configure an unspent pure-ADA UTxO controlled by the provider.`,
      );
    }
    if (
      seedUtxo.output.amount.length !== 1 ||
      seedUtxo.output.amount[0].unit !== LOVELACE
    ) {
      throw new Error("REGISTRY_SEED_UTXO must be a pure-ADA UTxO.");
    }

    // Registry datum chỉ lưu số đếm, bắt đầu từ 1.
    const registryDatum = { int: 1 };
    const registryMinimum = getUtxoMinLovelace(
      {
        address: deployment.registryAddress,
        amount: [
          lovelaceAsset(MINIMUM_VAULT_LOVELACE),
          { unit: deployment.registryUnit, quantity: "1" },
        ],
        plutusData: serializeData(registryDatum, "JSON"),
      },
      protocolParameters.coinsPerUtxoSize,
    );
    const registryLovelace =
      registryMinimum > MINIMUM_VAULT_LOVELACE ? registryMinimum : MINIMUM_VAULT_LOVELACE;
    builder
      .txIn(seedUtxo.input.txHash, seedUtxo.input.outputIndex, seedUtxo.output.amount, seedUtxo.output.address)
      .mintPlutusScriptV3()
      .mint("1", deployment.registryPolicyId, "5355425641554c542d494e444558");
    attachMintScript(builder, deployment, "registry");
    builder
      .mintRedeemerValue(registryMintRedeemer, "JSON")
      .txOut(deployment.registryAddress, [
        lovelaceAsset(registryLovelace),
        { unit: deployment.registryUnit, quantity: "1" },
      ])
      .txOutInlineDatumValue(registryDatum, "JSON")
      .registerStakeCertificate(deployment.rewardAddress);
    attachCertificateScript(builder, deployment);
    builder
      .certificateRedeemerValue(subscriptionRedeemers.certificate, "JSON")
      .requiredSignerHash(paymentKeyHash)
      .invalidBefore(validity.start)
      .invalidHereafter(validity.end);

    addWalletFunding(builder, walletUtxos, collateral, address, [seedUtxo]);
    return builder;
  }, wallet, slots);
}

export async function subscribe(wallet: BrowserWallet, budgetAda: string): Promise<string> {
  const deployment = await getDeployment();
  const state = await fetchVaults();
  if (!state.initialized) throw new Error("The provider must initialize the registry before subscriptions.");
  const budget = adaToLovelace(budgetAda);
  if (budget < BASE_CYCLE_FEE + MINIMUM_VAULT_LOVELACE) {
    throw new Error("The budget must cover the 10 ADA first fee and the 2 ADA minimum vault reserve.");
  }

  const [latestBlock, protocolParameters] = await Promise.all([
    getProvider().fetchLatestBlock(),
    getProvider().fetchProtocolParameters(),
  ]);
  const slots = getValiditySlots(latestBlock);

  return signAndSubmitWithValidity(async (validity) => {
    const { builder, address, paymentKeyHash, collateral, walletUtxos } =
      await buildBase(wallet);
    const registry = (await getProvider().fetchAddressUTxOs(deployment.registryAddress)).find(
      (utxo) => unitBalance(utxo, deployment.registryUnit) === BigInt(1),
    );
    if (!registry) throw new Error("The registry UTxO could not be found on Preprod.");
    const registryData = utxoDatum(registry);
    const nextId = asInteger(registryData, "registry_count");
    const { referenceUnit, userUnit } = memberUnits(nextId, deployment.subscriptionHash);
    const referenceName = referenceUnit.slice(deployment.subscriptionHash.length);
    const userName = userUnit.slice(deployment.subscriptionHash.length);
    const initialDatum = metadataDatum([
      ["member_id", dataInt(nextId)],
      ["paid_cycles", dataInt(1)],
      ["next_charge_at", dataInt(validity.endTime + CYCLE_MS)],
      ["name", dataBytes(bytesFromString(`Member #${nextId}`))],
      ["image", dataBytes(bytesFromString("ipfs://subvault-member"))],
    ]);
    // Registry datum chỉ lưu số đếm kế tiếp dạng Int.
    const updatedRegistryDatum = { int: nextId + 1 };
    const registryMin = getUtxoMinLovelace(
      {
        address: deployment.registryAddress,
        amount: [
          lovelaceAsset(unitBalance(registry, LOVELACE)),
          { unit: deployment.registryUnit, quantity: "1" },
        ],
        plutusData: serializeData(updatedRegistryDatum, "JSON"),
      },
      protocolParameters.coinsPerUtxoSize,
    );
    const userTokenMin = getUtxoMinLovelace(
      {
        address,
        amount: [{ unit: userUnit, quantity: "1" }],
      },
      protocolParameters.coinsPerUtxoSize,
    );

    builder
      .spendingPlutusScriptV3()
      .txIn(registry.input.txHash, registry.input.outputIndex, registry.output.amount, registry.output.address)
      .txInInlineDatumPresent()
      .txInRedeemerValue(registrySpendRedeemer, "JSON");
    attachSpendingScript(builder, deployment, "registry");
    builder
      .mintPlutusScriptV3()
      .mint("1", deployment.subscriptionHash, referenceName);
    attachMintScript(builder, deployment, "subscription");
    builder
      .mintRedeemerValue(subscribeRedeemer(paymentKeyHash), "JSON")
      .mintPlutusScriptV3()
      .mint("1", deployment.subscriptionHash, userName);
    attachMintScript(builder, deployment, "subscription");
    builder
      .mintRedeemerValue(subscribeRedeemer(paymentKeyHash), "JSON");

    addInlineOutput(
      builder,
      deployment.registryAddress,
      [
        lovelaceAsset(registryMin > unitBalance(registry, LOVELACE) ? registryMin : unitBalance(registry, LOVELACE)),
        { unit: deployment.registryUnit, quantity: "1" },
      ],
      updatedRegistryDatum,
    );
    addInlineOutput(
      builder,
      deployment.scriptAddress,
      [
        lovelaceAsset(budget - BASE_CYCLE_FEE),
        { unit: referenceUnit, quantity: "1" },
      ],
      initialDatum,
    );
    builder
      .txOut(deployment.providerAddress, [lovelaceAsset(BASE_CYCLE_FEE)])
      .txOut(address, [
        lovelaceAsset(userTokenMin),
        { unit: userUnit, quantity: "1" },
      ])
      .requiredSignerHash(paymentKeyHash)
      .invalidBefore(validity.start)
      .invalidHereafter(validity.end);

    addWalletFunding(builder, walletUtxos, collateral, address, [registry]);
    return builder;
  }, wallet, slots);
}

export async function topUp(
  wallet: BrowserWallet,
  vault: VaultRecord,
  amountAda: string,
): Promise<string> {
  const deployment = await getDeployment();
  const amount = adaToLovelace(amountAda);
  if (amount <= BigInt(0)) throw new Error("Top-up amount must be greater than zero.");
  const { builder, address, paymentKeyHash, collateral, walletUtxos } =
    await buildBase(wallet);
  const nextBalance = vault.balance + amount;

  addVaultInput(builder, deployment, vault, subscriptionRedeemers.topUp);
  addInlineOutput(
    builder,
    deployment.scriptAddress,
    [
      lovelaceAsset(nextBalance),
      { unit: vault.referenceUnit, quantity: "1" },
    ],
    utxoDatum(vault.utxo),
  );
  builder.requiredSignerHash(paymentKeyHash);
  addWalletFunding(builder, walletUtxos, collateral, address);
  return signAndSubmit(builder, wallet);
}

async function findOwnerAddress(wallet: BrowserWallet, ownerHash: string): Promise<string> {
  const [changeAddress, used, unused] = await Promise.all([
    wallet.getChangeAddress(),
    wallet.getUsedAddresses(),
    wallet.getUnusedAddresses(),
  ]);
  const addresses = [...new Set([changeAddress, ...used, ...unused])];
  const ownerAddress = addresses.find((address) => deserializeAddress(address).pubKeyHash === ownerHash);
  if (!ownerAddress) {
    throw new Error("The wallet does not expose an address controlled by the membership owner key.");
  }
  return ownerAddress;
}

export async function cancelSubscription(wallet: BrowserWallet, vault: VaultRecord): Promise<string> {
  const deployment = await getDeployment();
  const walletUtxos = await wallet.getUtxos();
  if (!walletUtxos) throw new Error("Unable to read the connected wallet UTxOs.");
  const userToken = walletUtxos.find((utxo) => unitBalance(utxo, vault.userUnit) === BigInt(1));
  if (!userToken) throw new Error("The connected wallet does not hold this membership User NFT (CIP-68 #222).");
  const holder = deserializeAddress(userToken.output.address).pubKeyHash;
  if (!holder) throw new Error("The User NFT must be held at a key-controlled wallet address.");
  const refundAddress = await findOwnerAddress(wallet, holder);
  const { builder, collateral } = await buildBase(wallet);
  const memberName = vault.referenceUnit.slice(deployment.subscriptionHash.length + CIP68_100_PREFIX.length);
  const userName = CIP68_222_PREFIX + memberName;
  const referenceName = vault.referenceUnit.slice(deployment.subscriptionHash.length);

  addVaultInput(builder, deployment, vault, subscriptionRedeemers.cancel);
  builder
    .txIn(userToken.input.txHash, userToken.input.outputIndex, userToken.output.amount, userToken.output.address)
    .mintPlutusScriptV3()
    .mint("-1", deployment.subscriptionHash, referenceName);
  attachMintScript(builder, deployment, "subscription");
  builder
    .mintRedeemerValue(subscriptionRedeemers.burnPair, "JSON")
    .mintPlutusScriptV3()
    .mint("-1", deployment.subscriptionHash, userName);
  attachMintScript(builder, deployment, "subscription");
  builder
    .mintRedeemerValue(subscriptionRedeemers.burnPair, "JSON")
    .txOut(refundAddress, [lovelaceAsset(vault.balance)])
    .requiredSignerHash(holder)
    .changeAddress(refundAddress)
    .txInCollateral(
      collateral.input.txHash,
      collateral.input.outputIndex,
      collateral.output.amount,
      collateral.output.address,
    );
  const excluded = new Set([
    `${vault.utxo.input.txHash}#${vault.utxo.input.outputIndex}`,
    `${userToken.input.txHash}#${userToken.input.outputIndex}`,
    `${collateral.input.txHash}#${collateral.input.outputIndex}`,
    ...referenceRefs(deployment),
  ]);
  builder.selectUtxosFrom(walletUtxos.filter(
    (utxo) => !excluded.has(`${utxo.input.txHash}#${utxo.input.outputIndex}`),
  ));
  return signAndSubmit(builder, wallet);
}

function chainTimeMs(blockTime: number): number {
  return blockTime > 10_000_000_000 ? blockTime : blockTime * 1_000;
}

export async function chargeVaults(wallet: BrowserWallet, vaults: VaultRecord[]): Promise<string> {
  if (!vaults.length) throw new Error("Select at least one due, funded subscription.");
  const deployment = await getDeployment();
  const latest = await getProvider().fetchLatestBlock();
  const slots = getValiditySlots(latest);
  for (const vault of vaults) {
    const fee = feeForNextCycle(vault.cycles);
    if (vault.balance - fee < vault.minimumContinuingLovelace) {
      throw new Error(`Member #${vault.id} does not have enough balance to continue.`);
    }
  }

  // Sắp xếp vaults theo (txHash, outputIndex) — đúng thứ tự ledger sắp xếp
  // transaction.inputs. Nhờ vậy output tiếp tục (tạo theo thứ tự này) khớp
  // 1-1 với member inputs và on-chain duyệt song song O(N) một vòng duy nhất
  // thay vì filter lại toàn bộ outputs cho từng vault như trước.
  const sortedVaults = [...vaults].sort((a, b) => {
    if (a.utxo.input.txHash !== b.utxo.input.txHash) {
      return a.utxo.input.txHash < b.utxo.input.txHash ? -1 : 1;
    }
    return a.utxo.input.outputIndex - b.utxo.input.outputIndex;
  });

  const totalFee = sortedVaults.reduce((sum, vault) => sum + feeForNextCycle(vault.cycles), BigInt(0));

  const notBefore = Math.max(...vaults.map((vault) => vault.nextChargeAt));

  return signAndSubmitWithValidity(async (rawValidity) => {
    const validity = validityNotBefore(rawValidity, notBefore);
    const { builder, address, collateral, walletUtxos } = await buildBase(wallet);
    for (const vault of sortedVaults) {
      const datum = utxoDatum(vault.utxo);
      const nextDue = validity.endTime + CYCLE_MS;
      addVaultInput(builder, deployment, vault, subscriptionRedeemers.charge);
      addInlineOutput(
        builder,
        deployment.scriptAddress,
        [
          lovelaceAsset(vault.balance - feeForNextCycle(vault.cycles)),
          { unit: vault.referenceUnit, quantity: "1" },
        ],
        nextDatumAfterCharge(datum, vault.cycles, nextDue),
      );
    }
    builder
      .withdrawalPlutusScriptV3()
      .withdrawal(deployment.rewardAddress, "0");
    attachWithdrawalScript(builder, deployment);
    builder
      .withdrawalRedeemerValue(subscriptionRedeemers.batchCollect, "JSON")
      .txOut(deployment.providerAddress, [lovelaceAsset(totalFee)])
      .requiredSignerHash(getProviderPaymentKeyHash())
      .invalidBefore(validity.start)
      .invalidHereafter(validity.end);
    addWalletFunding(builder, walletUtxos, collateral, address);
    return builder;
  }, wallet, slots);
}

export function formatAda(lovelace: bigint): string {
  const whole = lovelace / BigInt(1_000_000);
  const fraction = (lovelace % BigInt(1_000_000)).toString().padStart(6, "0");
  return `${whole}.${fraction}`;
}

export function formatCountdown(timestamp: number, now = Date.now()): string {
  const seconds = Math.max(0, Math.floor((timestamp - now) / 1_000));
  return `${String(Math.floor(seconds / 60)).padStart(2, "0")}:${String(seconds % 60).padStart(2, "0")}`;
}

export function memberNameFromDatum(utxo: UTxO): string {
  const fields = metadata(utxoDatum(utxo));
  return bytesToString(asBytes(getField(fields, "name"), "name"));
}
