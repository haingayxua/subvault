"use client";

import { BrowserWallet, deserializeAddress, type Wallet } from "@meshsdk/core";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { getProviderPaymentKeyHash } from "@/lib/cardano/config";
import {
  fetchVaults,
  feeForNextCycle,
  formatAda,
  formatCountdown,
  tierForCycles,
  type VaultRecord,
} from "@/lib/cardano/subscriptions";
import { getProtocolState } from "@/lib/cardano/protocol-state";
import { SubvaultTxBuilder } from "@/txbuilders/subvault.txbuilder";

type Dialog = "subscribe" | "topup" | "cancel" | null;
type UtilityDialog = "settings" | "profile" | null;
type Theme = "light" | "dark";
type BlockfrostConfirmation = {
  status: "confirmed";
  transactionHash: string;
  blockHash: string;
  blockHeight: number;
};
type IconName =
  | "grid"
  | "card"
  | "activity"
  | "settings"
  | "help"
  | "arrow"
  | "chevron"
  | "wallet"
  | "plus"
  | "clock"
  | "shield"
  | "bolt"
  | "more"
  | "check"
  | "close"
  | "external"
  | "users"
  | "coins"
  | "layers"
  | "spark"
  | "sun"
  | "moon";

const VAULTS_PER_PAGE = 10;

function Icon({
  name,
  size = 18,
  className,
}: {
  name: IconName;
  size?: number;
  className?: string;
}) {
  const paths: Record<IconName, React.ReactNode> = {
    grid: <><rect x="3" y="3" width="7" height="7" rx="1.5" /><rect x="14" y="3" width="7" height="7" rx="1.5" /><rect x="3" y="14" width="7" height="7" rx="1.5" /><rect x="14" y="14" width="7" height="7" rx="1.5" /></>,
    card: <><rect x="3" y="5" width="18" height="14" rx="2" /><path d="M3 10h18M7 15h3" /></>,
    activity: <><path d="M3 12h4l3-8 4 16 3-8h4" /></>,
    settings: <><circle cx="12" cy="12" r="3" /><path d="m19.4 15 .1.1 1.4 1.1-1.4 2.4-1.7-.7a8 8 0 0 1-1.6.9l-.3 1.8h-2.8l-.3-1.8a8 8 0 0 1-1.6-.9l-1.7.7-1.4-2.4 1.4-1.1a7 7 0 0 1 0-1.9l-1.4-1.2 1.4-2.4 1.7.7a8 8 0 0 1 1.6-.9l.3-1.8h2.8l.3 1.8a8 8 0 0 1 1.6.9l1.7-.7 1.4 2.4-1.4 1.2a7 7 0 0 1 0 1.8Z" /></>,
    help: <><circle cx="12" cy="12" r="9" /><path d="M9.6 9a2.5 2.5 0 1 1 4.2 1.8c-1.2 1.1-1.8 1.4-1.8 3M12 17h.01" /></>,
    arrow: <><path d="M5 12h14M13 6l6 6-6 6" /></>,
    chevron: <path d="m9 18 6-6-6-6" />,
    wallet: <><rect x="3" y="5" width="18" height="15" rx="2" /><path d="M3 8V6a2 2 0 0 1 2-2h13M16 14h5" /><circle cx="16" cy="14" r=".7" fill="currentColor" /></>,
    plus: <><path d="M12 5v14M5 12h14" /></>,
    clock: <><circle cx="12" cy="12" r="9" /><path d="M12 7v5l3 2" /></>,
    shield: <><path d="M12 22s8-4 8-11V5l-8-3-8 3v6c0 7 8 11 8 11Z" /><path d="m9 12 2 2 4-4" /></>,
    bolt: <path d="m13 2-3 9h7L11 22l2-9H6l7-11Z" />,
    more: <><circle cx="5" cy="12" r="1" /><circle cx="12" cy="12" r="1" /><circle cx="19" cy="12" r="1" /></>,
    check: <path d="m5 12 4 4L19 6" />,
    close: <><path d="m18 6-12 12M6 6l12 12" /></>,
    external: <><path d="M14 3h7v7M10 14 21 3" /><path d="M19 13v6a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V7a2 2 0 0 1 2-2h6" /></>,
    users: <><path d="M16 21v-2a4 4 0 0 0-4-4H8a4 4 0 0 0-4 4v2M10 11a4 4 0 1 0 0-8 4 4 0 0 0 0 8ZM20 8v6M23 11h-6" /></>,
    coins: <><ellipse cx="12" cy="5" rx="8" ry="3" /><path d="M4 5v6c0 1.7 3.6 3 8 3s8-1.3 8-3V5M4 11v6c0 1.7 3.6 3 8 3s8-1.3 8-3v-6" /></>,
    layers: <><path d="m12 3 9 5-9 5-9-5 9-5ZM3 12l9 5 9-5M3 16l9 5 9-5" /></>,
    spark: <><path d="m12 3 1.8 5.2L19 10l-5.2 1.8L12 17l-1.8-5.2L5 10l5.2-1.8L12 3ZM19 15l1 2.5 2.5 1-2.5 1L19 22l-1-2.5-2.5-1 2.5-1L19 15Z" /></>,
    sun: <><circle cx="12" cy="12" r="4" /><path d="M12 2v2M12 20v2M4.93 4.93l1.42 1.42M17.66 17.66l1.41 1.41M2 12h2M20 12h2M4.93 19.07l1.42-1.42M17.66 6.34l1.41-1.41" /></>,
    moon: <path d="M21 12.8A9 9 0 1 1 11.2 3 7 7 0 0 0 21 12.8Z" />,
  };

  return (
    <svg
      aria-hidden="true"
      className={className}
      width={size}
      height={size}
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.7"
      strokeLinecap="round"
      strokeLinejoin="round"
    >
      {paths[name]}
    </svg>
  );
}

function Ada({ amount, className = "" }: { amount: string | number; className?: string }) {
  return <span className={`ada ${className}`}><span className="ada-mark">₳</span>{amount}</span>;
}

function WalletLogo({ icon, name }: { icon: string; name: string }) {
  const [failed, setFailed] = useState(false);

  return (
    <span className="wallet-option-icon" aria-hidden="true">
      {!failed && icon ? (
        // Wallet extensions provide dynamic data URLs that Next.js image optimization cannot process.
        // eslint-disable-next-line @next/next/no-img-element
        <img src={icon} alt="" onError={() => setFailed(true)} />
      ) : (
        name.slice(0, 1).toUpperCase()
      )}
    </span>
  );
}

async function verifyWithBlockfrost(txHash: string): Promise<string> {
  try {
    const response = await fetch(`/api/preprod/transactions/${txHash}`, { cache: "no-store" });
    if (response.status === 404) return "Blockfrost has not indexed it yet";
    if (!response.ok) return `Blockfrost verification unavailable (HTTP ${response.status})`;
    const payload: unknown = await response.json();
    if (!payload || typeof payload !== "object" || !("status" in payload) || payload.status !== "confirmed") {
      return "Blockfrost returned an invalid confirmation response";
    }
    const confirmation = payload as BlockfrostConfirmation;
    if (
      typeof confirmation.transactionHash !== "string" ||
      typeof confirmation.blockHash !== "string" ||
      !Number.isSafeInteger(confirmation.blockHeight)
    ) {
      return "Blockfrost returned incomplete confirmation data";
    }
    return `Blockfrost confirmed in block ${confirmation.blockHeight} (${confirmation.blockHash})`;
  } catch (error) {
    return `Blockfrost verification failed: ${error instanceof Error ? error.message : "network error"}`;
  }
}

export default function SubvaultApp() {
  const [section, setSection] = useState<"member" | "provider">("member");
  const [theme, setTheme] = useState<Theme>("light");
  const [dialog, setDialog] = useState<Dialog>(null);
  const [utilityDialog, setUtilityDialog] = useState<UtilityDialog>(null);
  const [walletList, setWalletList] = useState<Wallet[]>([]);
  const [wallet, setWallet] = useState<BrowserWallet | null>(null);
  const [showWalletMenu, setShowWalletMenu] = useState(false);
  const [walletAddress, setWalletAddress] = useState("");
  const [walletName, setWalletName] = useState("");
  const [walletIcon, setWalletIcon] = useState("");
  const [walletNetwork, setWalletNetwork] = useState<number | null>(null);
  const [isProvider, setIsProvider] = useState(false);
  const [connecting, setConnecting] = useState(false);
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState("");
  const [protocolLoadStatus, setProtocolLoadStatus] = useState<
    "loading" | "ready" | "unavailable"
  >("loading");
  const [protocolLoadError, setProtocolLoadError] = useState("");
  const [filter, setFilter] = useState<"all" | "due" | "insufficient">("all");
  const [search, setSearch] = useState("");
  const [vaultPage, setVaultPage] = useState(1);
  const [vaults, setVaults] = useState<VaultRecord[]>([]);
  const [memberVaults, setMemberVaults] = useState<VaultRecord[]>([]);
  const [selectedMemberId, setSelectedMemberId] = useState<number | null>(null);
  const [initialized, setInitialized] = useState(false);
  const [budget, setBudget] = useState("30");
  const [topupAmount, setTopupAmount] = useState("10");
  const [topupMemberId, setTopupMemberId] = useState("");
  const [now, setNow] = useState<number | null>(null);
  const submissionLock = useRef(false);

  useEffect(() => {
    const savedTheme = window.localStorage.getItem("subvault-theme");
    const initialTheme: Theme =
      savedTheme === "dark" || savedTheme === "light"
        ? savedTheme
        : window.matchMedia("(prefers-color-scheme: dark)").matches
          ? "dark"
          : "light";
    document.documentElement.dataset.theme = initialTheme;
    const timer = window.setTimeout(() => setTheme(initialTheme), 0);
    return () => window.clearTimeout(timer);
  }, []);

  function toggleTheme() {
    const nextTheme: Theme = theme === "light" ? "dark" : "light";
    setTheme(nextTheme);
    document.documentElement.dataset.theme = nextTheme;
    window.localStorage.setItem("subvault-theme", nextTheme);
  }

  useEffect(() => {
    const timer = window.setInterval(() => setNow(Date.now()), 1000);
    return () => window.clearInterval(timer);
  }, []);

  useEffect(() => {
    function handleEscape(event: KeyboardEvent) {
      if (event.key !== "Escape") return;
      if (!busy) setDialog(null);
      setUtilityDialog(null);
      setShowWalletMenu(false);
    }
    window.addEventListener("keydown", handleEscape);
    return () => window.removeEventListener("keydown", handleEscape);
  }, [busy]);

  const refreshVaults = useCallback(async () => {
    let snapshot;
    try {
      snapshot = await fetchVaults();
    } catch (error) {
      setProtocolLoadStatus("unavailable");
      setProtocolLoadError(
        error instanceof Error ? error.message : "Could not read the Preprod protocol state.",
      );
      throw error;
    }
    setVaults(snapshot.vaults);
    setInitialized(snapshot.initialized);
    setProtocolLoadStatus("ready");
    setProtocolLoadError("");
    if (wallet) {
      if ((await wallet.getNetworkId()) !== 0) {
        throw new Error("Connect a testnet wallet to view memberships and submit transactions.");
      }
      const assets = await wallet.getBalance();
      const heldUnits = new Set(
        assets.filter((asset) => BigInt(asset.quantity) > BigInt(0)).map((asset) => asset.unit),
      );
      setMemberVaults(snapshot.vaults.filter((vault) => heldUnits.has(vault.userUnit)));
    } else {
      setMemberVaults([]);
    }
  }, [wallet]);

  useEffect(() => {
    let active = true;
    const refresh = async () => {
      try {
        await refreshVaults();
      } catch (error) {
        if (active) {
          setProtocolLoadStatus("unavailable");
          setProtocolLoadError(
            error instanceof Error ? error.message : "Could not read the Preprod protocol state.",
          );
        }
      }
    };
    void refresh();
    const timer = window.setInterval(() => void refresh(), 20_000);
    return () => {
      active = false;
      window.clearInterval(timer);
    };
  }, [refreshVaults]);

  const selectedMember = memberVaults.find((vault) => vault.id === selectedMemberId) ?? memberVaults[0];
  const topupVault =
    vaults.find((vault) => vault.id === Number(topupMemberId)) ?? null;
  const nextTier = selectedMember
    ? tierForCycles(selectedMember.cycles + 1)
    : "Bronze";
  const nextFee = selectedMember
    ? feeForNextCycle(selectedMember.cycles)
    : BigInt(10_000_000);
  const visibleVaults = useMemo(
    () => vaults.filter((vault) => {
      const matchesFilter = filter === "all" || vault.status === filter;
      const query = search.trim().toLowerCase();
      const matchesSearch = !query || `member ${vault.id}`.toLowerCase().includes(query);
      return matchesFilter && matchesSearch;
    }),
    [filter, search, vaults],
  );
  const vaultPageCount = Math.max(1, Math.ceil(visibleVaults.length / VAULTS_PER_PAGE));
  const currentVaultPage = Math.min(vaultPage, vaultPageCount);
  const visibleVaultPage = useMemo(() => {
    const start = (currentVaultPage - 1) * VAULTS_PER_PAGE;
    return visibleVaults.slice(start, start + VAULTS_PER_PAGE);
  }, [currentVaultPage, visibleVaults]);
  const visibleVaultStart = visibleVaults.length === 0
    ? 0
    : (currentVaultPage - 1) * VAULTS_PER_PAGE + 1;
  const visibleVaultEnd = Math.min(
    currentVaultPage * VAULTS_PER_PAGE,
    visibleVaults.length,
  );
  const eligibleVaults = vaults.filter((vault) => vault.status === "due");
  const eligibleCount = eligibleVaults.length;
  const countdown = selectedMember && now !== null
    ? formatCountdown(selectedMember.nextChargeAt, now)
    : "--:--";
  const protocolState = getProtocolState(
    protocolLoadStatus,
    initialized,
    protocolLoadError,
  );

  function openWalletSelection() {
    const providers = BrowserWallet.getInstalledWallets();
    if (providers.length === 0) {
      setNotice("No CIP-30 wallet found. Install a Cardano wallet and select Preprod.");
      return;
    }
    setWalletList(providers);
    setShowWalletMenu(true);
  }

  async function connectWallet(option: Wallet) {
    setConnecting(true);
    setNotice("");
    try {
      const instance = await BrowserWallet.enable(option.id);
      const [address, network] = await Promise.all([
        instance.getChangeAddress(),
        instance.getNetworkId(),
      ]);
      if (network !== 0) throw new Error("Select a testnet account in the wallet.");
      setWallet(instance);
      setWalletAddress(address);
      setWalletName(option.name);
      setWalletIcon(option.icon);
      setWalletNetwork(network);
      let providerWarning = "";
      try {
        const keyHash = deserializeAddress(address).pubKeyHash;
        setIsProvider(Boolean(keyHash && keyHash === getProviderPaymentKeyHash()));
      } catch (error) {
        setIsProvider(false);
        providerWarning = error instanceof Error ? error.message : "Provider configuration is unavailable.";
      }
      setShowWalletMenu(false);
      let snapshot;
      let assets;
      try {
        [snapshot, assets] = await Promise.all([fetchVaults(), instance.getBalance()]);
      } catch (error) {
        setProtocolLoadStatus("unavailable");
        setProtocolLoadError(
          `Connected to ${option.name}, but chain data is unavailable: ${
            error instanceof Error ? error.message : "unknown error"
          }`,
        );
        return;
      }
      const heldUnits = new Set(
        assets.filter((asset) => BigInt(asset.quantity) > BigInt(0)).map((asset) => asset.unit),
      );
      setVaults(snapshot.vaults);
      setInitialized(snapshot.initialized);
      setProtocolLoadStatus("ready");
      setProtocolLoadError("");
      setMemberVaults(snapshot.vaults.filter((vault) => heldUnits.has(vault.userUnit)));
      setNotice(
        providerWarning
          ? `Connected to ${option.name}. Provider actions unavailable: ${providerWarning}`
          : `Connected to ${option.name}. Data is read from Cardano Preprod.`,
      );
    } catch (error) {
      setNotice(error instanceof Error ? `Wallet connection failed: ${error.message}` : "Wallet connection failed.");
    } finally {
      setConnecting(false);
    }
  }

  async function runTransaction(action: string, submit: () => Promise<string>, closeDialog = false) {
    if (submissionLock.current) return;
    submissionLock.current = true;
    setBusy(true);
    try {
      const txHash = await submit();
      const verification = await verifyWithBlockfrost(txHash);
      const message = `${action} submitted to Preprod. TxHash: ${txHash}. ${verification}.`;
      setNotice(message);
      if (closeDialog) setDialog(null);
      try {
        await refreshVaults();
      } catch (error) {
        setNotice(
          `${message}. Refresh failed: ${error instanceof Error ? error.message : "unknown error"}`,
        );
      }
    } catch (error) {
      setNotice(error instanceof Error ? error.message : `${action} failed.`);
    } finally {
      submissionLock.current = false;
      setBusy(false);
    }
  }

  async function createTxBuilder(): Promise<SubvaultTxBuilder> {
    if (!wallet) throw new Error("Connect a Preprod wallet before submitting a transaction.");
    const builder = new SubvaultTxBuilder({ wallet });
    await builder.initialize();
    return builder;
  }

  function performDialogAction() {
    if (!wallet) {
      setNotice("Connect a Preprod wallet before submitting a transaction.");
      return;
    }
    if (dialog === "subscribe") {
      void runTransaction("Subscribe", async () => (await createTxBuilder()).subscribe(budget), true);
    } else if (dialog === "topup" && topupVault) {
      void runTransaction("Top-up", async () => (await createTxBuilder()).topUp(topupVault, topupAmount), true);
    } else if (dialog === "cancel" && selectedMember) {
      void runTransaction("Cancel", async () => (await createTxBuilder()).cancel(selectedMember), true);
    }
  }

  function collectVault(vault: VaultRecord) {
    if (!wallet || !isProvider) {
      setNotice("Connect the configured provider wallet before collecting.");
      return;
    }
    void runTransaction(`Collect Member #${vault.id}`, async () => (await createTxBuilder()).charge([vault]));
  }

  function collectBatch() {
    if (!wallet || !isProvider) {
      setNotice("Connect the configured provider wallet before collecting.");
      return;
    }
    void runTransaction(
      `Batch collect ${eligibleCount} subscriptions`,
      async () => (await createTxBuilder()).charge(eligibleVaults),
    );
  }

  function deployReferenceScripts() {
    if (!wallet || !isProvider) {
      setNotice("Connect the configured provider wallet to deploy reference scripts.");
      return;
    }
    void (async () => {
      setBusy(true);
      try {
        const builder = await createTxBuilder();
        const refs = await builder.deployReferenceScripts();
        setNotice(
          `Reference scripts deployed in ${refs.txHash}. Set REGISTRY_REFERENCE_UTXO=${refs.registryRef} and SUBSCRIPTION_REFERENCE_UTXO=${refs.subscriptionRef} (plus NEXT_PUBLIC_ variants), then restart the app.`,
        );
      } catch (error) {
        setNotice(error instanceof Error ? error.message : "Deploy reference scripts failed.");
      } finally {
        setBusy(false);
      }
    })();
  }

  function initializeRegistry() {
    if (!wallet || !isProvider) {
      setNotice("Connect the configured provider wallet to initialize the registry.");
      return;
    }

    void runTransaction("Initialize registry", async () => (await createTxBuilder()).initializeRegistry());
  }

  function openTopUp() {
    setTopupMemberId(selectedMember ? String(selectedMember.id) : "");
    setDialog("topup");
  }

  function retryVaults() {
    void refreshVaults().catch((error: unknown) => {
      setProtocolLoadStatus("unavailable");
      setProtocolLoadError(
        error instanceof Error ? error.message : "Could not read the Preprod protocol state.",
      );
    });
  }

  async function copyWalletAddress() {
    if (!walletAddress) {
      setNotice("Connect a wallet before copying its address.");
      return;
    }
    try {
      await navigator.clipboard.writeText(walletAddress);
      setNotice("Wallet address copied to clipboard.");
    } catch {
      setNotice("Could not copy the wallet address. Select it from your wallet instead.");
    }
  }

  const isPreprod = walletNetwork === 0;

  return (
    <main className="app-shell">
      <aside className="sidebar">
        <a className="brand" href="#" aria-label="Subvault home">
          <span className="brand-mark"><span /></span>
          <span>subvault<span className="brand-period">.</span></span>
        </a>
        <div className="workspace-label">WORKSPACE</div>
        <nav className="side-nav" aria-label="Main navigation">
          <button className={`nav-item ${section === "member" ? "selected" : ""}`} aria-current={section === "member" ? "page" : undefined} onClick={() => setSection("member")}>
            <Icon name="grid" /><span>Member portal</span>
          </button>
          <button className={`nav-item ${section === "provider" ? "selected" : ""}`} aria-current={section === "provider" ? "page" : undefined} onClick={() => setSection("provider")}>
            <Icon name="layers" /><span>Provider dashboard</span>            <span className="nav-count">{vaults.length}</span>
          </button>
        </nav>
        <div className="sidebar-bottom">
          <button className="network-card" onClick={() => setNotice("Subvault is configured for Cardano Preprod. Wallet transactions and chain reads use testnet data.")}><span className="network-dot" /><span><b>Cardano Preprod</b><small>Test network</small></span><Icon name="chevron" size={15} /></button>
          <div className="side-divider" />
          <a className="nav-item muted" href="https://docs.cardano.org/" target="_blank" rel="noreferrer"><Icon name="help" /><span>Documentation</span><Icon name="external" size={14} /></a>
          <button className="nav-item muted" onClick={() => setUtilityDialog("settings")}><Icon name="settings" /><span>Settings</span></button>
          <button className="profile-row" onClick={() => setUtilityDialog("profile")}><div className="avatar">{(walletName || "S").slice(0, 1).toUpperCase()}</div><span className="profile-copy"><b>{walletName || "Subvault"}</b><small>{isProvider ? "Provider wallet" : "Preprod workspace"}</small></span><Icon name="more" size={17} /></button>
        </div>
      </aside>

      <section className="main-column">
        <header className="topbar">
          <div className="breadcrumbs"><span>Workspace</span><Icon name="chevron" size={14} /><b>{section === "member" ? "Member portal" : "Provider dashboard"}</b></div>
          <div className="topbar-right">
            <span className={`network-pill ${walletAddress && !isPreprod ? "network-warning" : ""}`}><span className="network-dot" />{walletAddress ? (isPreprod ? "Testnet · Preprod" : "Wrong network") : "Preprod"}</span>
            <button className="icon-button topbar-settings" aria-label={theme === "light" ? "Bật chế độ tối" : "Bật chế độ sáng"} title={theme === "light" ? "Chế độ tối" : "Chế độ sáng"} onClick={toggleTheme}><Icon name={theme === "light" ? "moon" : "sun"} size={17} /></button>
            <button className="icon-button topbar-settings" aria-label="Open settings" onClick={() => setUtilityDialog("settings")}><Icon name="settings" size={17} /></button>
            <button className={`wallet-button ${walletAddress ? "wallet-connected" : ""}`} onClick={() => walletAddress ? setNotice("Ví đang kết nối: " + walletAddress) : showWalletMenu ? setShowWalletMenu(false) : openWalletSelection()}>
              {walletAddress ? <WalletLogo icon={walletIcon} name={walletName} /> : <Icon name="wallet" size={16} />}{walletAddress ? `${walletName} · ${walletAddress.slice(0, 7)}…${walletAddress.slice(-5)}` : "Connect wallet"}
            </button>
            {!walletAddress && showWalletMenu && walletList.length > 0 && (
              <div className="wallet-menu">
                <span className="wallet-menu-label">Chọn ví CIP-30</span>
                {walletList.map((option) => <button key={option.id} onClick={() => connectWallet(option)} disabled={connecting}><WalletLogo icon={option.icon} name={option.name} /><span>{option.name}</span>{connecting ? "Connecting…" : <Icon name="chevron" size={14} />}</button>)}
              </div>
            )}
          </div>
        </header>

        <div className="content">
          {notice && <div className="notice" role="status"><Icon name="activity" size={16} /><span>{notice}</span><button aria-label="Đóng thông báo" onClick={() => setNotice("")}><Icon name="close" size={15} /></button></div>}
          <div className="page-intro">
            <div><div className="eyebrow"><span className="eyebrow-dot" />SUBVAULT PROTOCOL <span className="intro-separator">/</span> {section === "member" ? "MEMBERSHIP" : "OPERATIONS"}</div><h1>{section === "member" ? "Your membership" : "Provider dashboard"}</h1><p>{section === "member" ? "One small deposit. Your membership, always on." : "A real-time view of every subscription vault."}</p></div>
            {section === "member" ? <button className="button button-primary" disabled={busy || !wallet || !initialized || protocolState.kind !== "ready"} onClick={() => setDialog("subscribe")}><Icon name="plus" size={16} />Subscribe to a plan</button> : protocolState.kind === "uninitialized" ? <button className="button button-primary" disabled={busy || !isProvider} onClick={initializeRegistry}><Icon name="spark" size={16} />Initialize registry</button> : protocolState.kind === "ready" ? <button className="button button-primary" disabled={busy || !isProvider || eligibleCount === 0} onClick={collectBatch}><Icon name="bolt" size={16} />Collect eligible <span className="button-count">{eligibleCount}</span></button> : null}
            {section === "provider" && <button className="button" disabled={busy || !isProvider} onClick={deployReferenceScripts}>Deploy reference scripts</button>}
          </div>

          {section === "member" ? (
            <>
              {protocolState.kind === "loading" && <div className="protocol-state loading" role="status"><Icon name="activity" size={17} /><span>{protocolState.message}</span></div>}
              {protocolState.kind === "unavailable" && <div className="protocol-state unavailable" role="alert"><Icon name="help" size={17} /><span>{protocolState.message}</span><button className="text-button" onClick={retryVaults}>Retry</button></div>}
              {protocolState.kind === "uninitialized" && <div className="demo-banner"><span className="demo-banner-icon"><Icon name="shield" size={17} /></span><span><b>Registry not initialized</b><span>{protocolState.message}</span></span></div>}
              {protocolState.kind === "ready" && !walletAddress && <div className="demo-banner"><span className="demo-banner-icon"><Icon name="spark" size={17} /></span><span><b>Connect a wallet</b><span>Membership and vault data is read from the Preprod chain. No sample data is displayed.</span></span><button onClick={openWalletSelection}>Connect <Icon name="arrow" size={14} /></button></div>}
              {protocolState.kind === "ready" && initialized && !selectedMember && <div className="demo-banner"><span className="demo-banner-icon"><Icon name="plus" size={17} /></span><span><b>Top up someone else&apos;s vault</b><span>You can add ADA to any on-chain vault by Member #, even if this wallet does not hold the membership NFT.</span></span><button onClick={openTopUp} disabled={busy || !wallet}>Top up <Icon name="arrow" size={14} /></button></div>}
              {protocolState.kind === "ready" && memberVaults.length > 1 && <label className="filter-button">Membership <select value={selectedMember?.id ?? ""} onChange={(event) => setSelectedMemberId(Number(event.target.value))}>{memberVaults.map((vault) => <option key={vault.id} value={vault.id}>Member #{vault.id}</option>)}</select></label>}
              {protocolState.kind === "ready" && selectedMember ? (
                <>
                  <div className="member-grid">
                    <article className="member-card">
                      <div className="member-card-top"><span className="member-chip"><span className="chip-dot" />{selectedMember.status === "active" ? "ACTIVE MEMBERSHIP" : "PAYMENT DUE"}</span><span className="member-number">№ {String(selectedMember.id).padStart(3, "0")}</span></div>
                      <div className="membership-emblem"><span className="emblem-ring"><span className="emblem-inner">S</span></span><span className="emblem-orbit orbit-one" /><span className="emblem-orbit orbit-two" /></div>
                      <div className="member-card-title">Subvault Membership</div><div className="member-card-tier"><span className="tier-gem">✦</span> {selectedMember.tier.toUpperCase()} MEMBER</div>
                      <div className="member-card-bottom"><span>MEMBER #{selectedMember.id}</span><span>CIP-68 · 222</span></div>
                    </article>
                    <article className="balance-panel">
                      <div className="panel-heading"><div><span className="panel-kicker">VAULT BALANCE</span><h2>Subscription vault</h2></div><button className="icon-button" aria-label="Refresh vault data" disabled={busy} onClick={() => void refreshVaults().catch((error: unknown) => setNotice(error instanceof Error ? error.message : "Could not refresh vault data."))}><Icon name="activity" /></button></div>
                      <div className="balance-amount"><Ada amount={formatAda(selectedMember.balance)} /><span className="balance-usd">Prepaid ADA</span></div>
                      <div className="balance-track"><span /></div>
                      <div className="balance-foot">
                        <span>{formatAda(nextFee)} ADA per next cycle</span>
                        <span className="balance-actions">
                          <button className="balance-action balance-action-primary" disabled={busy} onClick={openTopUp}><Icon name="plus" size={13} />Add funds</button>
                          <button className="balance-action balance-action-danger" disabled={busy} onClick={() => setDialog("cancel")}>Cancel</button>
                        </span>
                      </div>
                      <div className="balance-divider" />
                      <div className="next-charge"><span className="next-charge-icon"><Icon name="clock" size={17} /></span><span className="next-charge-copy"><b>{selectedMember.status === "active" ? "Next charge in" : "Charge is due"}</b><small>{nextTier} plan · {formatAda(nextFee)} ADA per cycle</small></span><span className="countdown">{countdown}</span></div>
                    </article>
                  </div>
                  <div className="metric-grid">
                    <div className="metric-card"><span className="metric-icon purple"><Icon name="activity" /></span><span className="metric-label">PAID CYCLES</span><div className="metric-value">{String(selectedMember.cycles).padStart(2, "0")} <span>cycles</span></div><div className="metric-note">Recorded in the CIP-68 datum</div></div>
                    <div className="metric-card"><span className="metric-icon green"><Icon name="spark" /></span><span className="metric-label">MEMBER TIER</span><div className="metric-value">{selectedMember.tier} <span className="discount-tag">−{selectedMember.tier === "Gold" ? 20 : selectedMember.tier === "Silver" ? 10 : 0}%</span></div><div className="metric-note">Discount applies to future charges</div></div>
                    <div className="metric-card"><span className="metric-icon blue"><Icon name="shield" /></span><span className="metric-label">MEMBERSHIP NFT</span><div className="metric-value">#{String(selectedMember.id).padStart(3, "0")} <span>CIP-68</span></div><div className="metric-note">Ownership is determined by the #222 token</div></div>
                  </div>
                  <section className="section-card">
                    <div className="section-head"><div><h2>Recent activity</h2><p>Transactions will appear after confirmation.</p></div></div>
                    <div className="activity-list"><div className="empty-row">No activity index is available yet.</div></div>
                  </section>
                  <div className="footnote"><Icon name="shield" size={14} /> The User NFT holder can cancel and receive the remaining ADA balance.</div>
                </>
              ) : protocolState.kind === "ready" && initialized && walletAddress ? (
                <section className="section-card">
                  <div className="section-head">
                    <div>
                      <h2>No membership found</h2>
                      <p>{walletAddress ? "This wallet does not hold a CIP-68 #222 token for a known vault." : "Connect a Preprod wallet to view or create a membership."}</p>
                    </div>
                    <div className="section-actions">
                      <button className="button button-secondary" disabled={busy || !wallet || !initialized} onClick={openTopUp}>
                        <Icon name="plus" size={16} />Top up a vault
                      </button>
                    </div>
                  </div>
                </section>
              ) : null}
            </>
          ) : (
            <>
              {protocolState.kind === "loading" && <div className="protocol-state loading" role="status"><Icon name="activity" size={17} /><span>{protocolState.message}</span></div>}
              {protocolState.kind === "unavailable" && <div className="protocol-state unavailable" role="alert"><Icon name="help" size={17} /><span>{protocolState.message}</span><button className="text-button" onClick={retryVaults}>Retry</button></div>}
              {protocolState.kind !== "loading" && protocolState.kind !== "unavailable" && <>
              <div className="stats-grid">
                <div className="stat-card"><span className="stat-label">TOTAL SUBSCRIPTIONS</span><div className="stat-value">{vaults.length}<span className="stat-trend"><Icon name="users" size={13} /> on-chain</span></div><span className="stat-sub">Indexed from the vault address</span></div>
                <div className="stat-card"><span className="stat-label">READY TO COLLECT</span><div className="stat-value">{eligibleCount}<span className="stat-trend neutral"><Icon name="clock" size={13} /> of {vaults.length} vaults</span></div><span className="stat-sub">Due with a valid continuing output</span></div>
                <div className="stat-card"><span className="stat-label">TOTAL VAULTED</span><div className="stat-value"><Ada amount={formatAda(vaults.reduce((sum, item) => sum + item.balance, 0n))} /></div><span className="stat-sub">Prepaid member funds</span></div>
                <div className="stat-card"><span className="stat-label">PROVIDER STATUS</span><div className="stat-value">{isProvider ? "Connected" : "Read-only"}</div><span className="stat-sub">{isProvider ? "Provider wallet recognized" : "Connect the configured provider wallet to collect"}</span></div>
              </div>
              {!isProvider && <div className="demo-banner"><span className="demo-banner-icon"><Icon name="shield" size={17} /></span><span><b>Provider actions locked</b><span>Connect the provider wallet configured for this contract to initialize or collect.</span></span></div>}
              <section className="section-card provider-card">
                <div className="section-head provider-section-head"><div><h2>Subscription vaults <span className="table-count">{vaults.length}</span></h2><p>Each charge processes exactly one cycle, even if overdue.</p></div><div className="table-tools"><label className="search-box"><span>⌕</span><input aria-label="Search members" placeholder="Search members" value={search} onChange={(event) => { setSearch(event.target.value); setVaultPage(1); }} />{search && <button type="button" aria-label="Clear search" onClick={() => { setSearch(""); setVaultPage(1); }}><Icon name="close" size={13} /></button>}</label><button className={`filter-button ${filter !== "all" ? "filter-active" : ""}`} onClick={() => { setFilter(filter === "all" ? "due" : filter === "due" ? "insufficient" : "all"); setVaultPage(1); }}><Icon name="activity" size={15} />{filter === "all" ? "All status" : filter === "due" ? "Due only" : "Needs funds"}<span className="filter-chevron">⌄</span></button></div></div>
                <div className="vault-table-wrap"><table className="vault-table"><thead><tr><th>MEMBER</th><th>TIER</th><th>PAID CYCLES</th><th>VAULT BALANCE</th><th>STATUS</th><th>NEXT CHARGE</th><th><span className="sr-only">Actions</span></th></tr></thead><tbody>
                  {visibleVaultPage.map((vault) => <tr key={vault.id}><td><span className="member-id"><span className="table-avatar">{String(vault.id).padStart(2, "0")}</span><span><b>Member #{vault.id}</b><small>CIP-68 · 100</small></span></span></td><td><span className={`tier-label ${vault.tier.toLowerCase()}`}><span />{vault.tier}</span></td><td>{String(vault.cycles).padStart(2, "0")} <span className="muted-cell">cycles</span></td><td><b className="balance-cell">{formatAda(vault.balance)} ₳</b><small className="min-utxo-note">Min. continuing output {formatAda(vault.minimumContinuingLovelace)} ₳</small></td><td><span className={`status-label ${vault.status}`}>{vault.status === "active" ? <><span className="status-dot" />Active</> : vault.status === "due" ? <><span className="status-dot" />Due · funded</> : <><span className="status-dot" />Due · low balance</>}</span></td><td className={vault.status === "active" ? "next-time" : "late-time"}>{vault.status === "active" ? (now === null ? "--:--" : `in ${formatCountdown(vault.nextChargeAt, now)}`) : "Due"}</td><td><button className="row-action" disabled={busy || !isProvider || vault.status !== "due"} onClick={() => collectVault(vault)}>{vault.status === "due" ? "Collect" : <Icon name="more" size={16} />}</button></td></tr>)}
                  {visibleVaults.length === 0 && <tr><td className="empty-row" colSpan={7}>No on-chain subscriptions match this filter.</td></tr>}
                </tbody></table></div>
                <div className="table-footer"><span>Showing <b>{visibleVaultStart}-{visibleVaultEnd}</b> of {visibleVaults.length} subscriptions</span><nav className="pagination" aria-label="Subscription pages"><button type="button" disabled={currentVaultPage === 1} onClick={() => setVaultPage((page) => Math.max(1, page - 1))}>Previous</button><span aria-current="page">Page {currentVaultPage} of {vaultPageCount}</span><button type="button" disabled={currentVaultPage === vaultPageCount} onClick={() => setVaultPage((page) => Math.min(vaultPageCount, page + 1))}>Next</button></nav><span>Minimum uses Preprod protocol parameters and 2 ADA contract floor <Icon name="help" size={14} /></span></div>
              </section>
              <div className="footnote"><Icon name="shield" size={14} /> Collection is enabled only for due vaults with enough ADA to preserve the minimum continuing output. Fees exclude transaction costs.</div>
              </>}
            </>
          )}
          <footer className="page-footer"><span>Subvault protocol <span>·</span> Built on Cardano</span><span><span className={`footer-status ${protocolState.kind === "unavailable" ? "offline" : ""}`} />{protocolState.kind === "unavailable" ? "Protocol state unavailable" : protocolState.kind === "loading" ? "Loading protocol state" : initialized ? "Registry initialized" : "Registry not initialized"} <span>·</span> Preprod</span></footer>
        </div>
      </section>

      {dialog && <div className="modal-backdrop" role="presentation" onMouseDown={(event) => { if (event.target === event.currentTarget && !busy) setDialog(null); }}>
        <section className="dialog" role="dialog" aria-modal="true" aria-labelledby="dialog-title">
          <button className="dialog-close" aria-label="Close dialog" disabled={busy} onClick={() => setDialog(null)}><Icon name="close" size={18} /></button>
          <span className="dialog-icon"><Icon name={dialog === "cancel" ? "shield" : dialog === "topup" ? "plus" : "spark"} size={20} /></span>
          <span className="panel-kicker">{dialog === "cancel" ? "MEMBERSHIP SETTINGS" : "SUBVAULT MEMBERSHIP"}</span>
          <h2 id="dialog-title">{dialog === "subscribe" ? "Start your membership" : dialog === "topup" ? "Add funds to your vault" : "Cancel membership?"}</h2>
          <p className="dialog-description">{dialog === "subscribe" ? "Pay the first 10 ADA cycle and leave at least 2 ADA in the vault for its continuing output." : dialog === "topup" ? "Add funds to any on-chain vault by Member #. The wallet does not need to own the membership NFT." : `The connected holder of User NFT #222 can cancel Member #${selectedMember?.id ?? "—"} and receive the remaining ADA. Both membership NFTs will be burned.`}</p>
          {dialog === "topup" && <label className="form-field"><span>Member number</span><span className="input-wrap"><input inputMode="numeric" placeholder="e.g. 1" value={topupMemberId} onChange={(event) => setTopupMemberId(event.target.value.replace(/\D/g, ""))} /></span>{topupMemberId && !topupVault && <small className="form-error">No vault exists for Member #{topupMemberId}.</small>}</label>}
          {dialog !== "cancel" && <label className="form-field"><span>{dialog === "subscribe" ? "Prepaid vault budget" : "Amount to add"} <small>(ADA)</small></span><span className="input-wrap"><input inputMode="decimal" value={dialog === "subscribe" ? budget : topupAmount} onChange={(event) => dialog === "subscribe" ? setBudget(event.target.value) : setTopupAmount(event.target.value)} /><span>₳</span></span></label>}
          {dialog === "cancel" && <div className="cancel-summary"><span>Current vault balance</span><b>{selectedMember ? formatAda(selectedMember.balance) : "—"} ₳</b></div>}
          {dialog === "subscribe" && <div className="fee-summary"><span>First cycle fee <b>10.00 ₳</b></span><span>Vault balance after fee <b>{Number.isFinite(Number(budget)) ? Math.max(0, Number(budget) - 10).toFixed(2) : "—"} ₳</b></span><span>First charge due <b>in 10 minutes</b></span></div>}
          {dialog === "topup" && <div className="fee-summary"><span>Target vault <b>{topupVault ? `Member #${topupVault.id}` : "Not selected"}</b></span><span>Current vault balance <b>{topupVault ? formatAda(topupVault.balance) : "—"} ₳</b></span><span>No change to the current plan or membership tier.</span></div>}
          {dialog === "cancel" && <div className="warning-box"><Icon name="help" size={15} /><span>This action is irreversible. The subscription will stop immediately.</span></div>}
          <div className="dialog-actions"><button className="button button-quiet" disabled={busy} onClick={() => setDialog(null)}>Go back</button><button className={`button ${dialog === "cancel" ? "button-danger" : "button-primary"}`} disabled={busy || !wallet || (dialog === "subscribe" && (!initialized || !Number.isFinite(Number(budget)) || Number(budget) < 12)) || (dialog === "topup" && (!topupVault || !Number.isFinite(Number(topupAmount)) || Number(topupAmount) <= 0)) || (dialog === "cancel" && !selectedMember)} onClick={performDialogAction}>{busy ? "Waiting for wallet…" : dialog === "subscribe" ? "Subscribe · 10 ₳ now" : dialog === "topup" ? "Add funds" : "Cancel and burn NFTs"}</button></div>
          <div className="demo-disclaimer"><Icon name="shield" size={13} /> Transaction is built locally and requires wallet approval.</div>
        </section>
      </div>}

      {utilityDialog && <div className="modal-backdrop" role="presentation" onMouseDown={(event) => { if (event.target === event.currentTarget) setUtilityDialog(null); }}>
        <section className="dialog utility-dialog" role="dialog" aria-modal="true" aria-labelledby="utility-dialog-title">
          <button className="dialog-close" aria-label="Close dialog" onClick={() => setUtilityDialog(null)}><Icon name="close" size={18} /></button>
          <span className="dialog-icon"><Icon name={utilityDialog === "settings" ? "settings" : "wallet"} size={20} /></span>
          <span className="panel-kicker">{utilityDialog === "settings" ? "WORKSPACE" : "CONNECTED ACCOUNT"}</span>
          <h2 id="utility-dialog-title">{utilityDialog === "settings" ? "Workspace settings" : "Wallet profile"}</h2>
          {utilityDialog === "settings" ? (
            <>
              <p className="dialog-description">Current runtime configuration for this Subvault workspace.</p>
              <div className="settings-list">
                <div><span>Network</span><b>Cardano Preprod</b></div>
                <div><span>Chain refresh</span><b>Every 20 seconds</b></div>
                <div><span>Protocol</span><b>CIP-68 · 222 / 100</b></div>
                <div><span>Appearance</span><button className="theme-switch" type="button" aria-pressed={theme === "dark"} onClick={toggleTheme}><Icon name={theme === "light" ? "moon" : "sun"} size={14} />{theme === "light" ? "Dark mode" : "Light mode"}</button></div>
              </div>
              <div className="dialog-actions"><button className="button button-primary" onClick={() => setUtilityDialog(null)}>Done</button></div>
            </>
          ) : (
            <>
              <p className="dialog-description">{walletAddress ? `Connected with ${walletName || "your Cardano wallet"}.` : "No wallet is connected yet."}</p>
              <div className="settings-list">
                <div><span>Role</span><b>{isProvider ? "Provider" : "Member"}</b></div>
                <div><span>Network</span><b>{walletAddress ? (isPreprod ? "Preprod" : "Wrong network") : "Not connected"}</b></div>
                <div><span>Address</span><b className="address-value">{walletAddress || "—"}</b></div>
              </div>
              <div className="dialog-actions">
                {walletAddress && <button className="button button-quiet" onClick={() => void copyWalletAddress()}>Copy address</button>}
                <button className="button button-primary" onClick={() => { setUtilityDialog(null); if (!walletAddress) openWalletSelection(); }}>{walletAddress ? "Done" : "Connect wallet"}</button>
              </div>
            </>
          )}
        </section>
      </div>}
    </main>
  );
}
