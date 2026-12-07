import {
  LocalizedError,
  formatTimestamp,
  localized,
  errorText,
  type LocalizedText,
} from "./i18n/locale";
import { useLocale } from "./i18n/useLocale";
import { depositCopy } from "./i18n/deposit";
import {
  lazy,
  Suspense,
  useCallback,
  useEffect,
  useRef,
  useState,
} from "react";
import { toQuantity } from "ethers";
import {
  parseConfig,
  configIssues,
  short,
  PRAGUE_BLOCK,
  type NetworkConfig,
} from "./lib/config";
import { type Deposit } from "./lib/deposits";
import {
  ACTIVATION_GWEI,
  depositGroups,
  formatDepositAmount,
  totalGwei,
} from "./lib/depositAmounts";
import type { ValidationReply } from "./lib/validator.worker";
import { StakingHero, WindowBar } from "./StakingLayout";
import { WalletButton } from "./WalletButton";
import {
  readWalletPreference,
  saveWalletPreference,
  walletPreferenceKey,
} from "./lib/walletPreference";
import {
  walletRpc,
  walletAccount,
  prepare,
  checkWallet,
  checkWalletActivation,
  saveIntent,
  loadIntent,
  storageKey,
  verifyIntent,
  pop,
  type Wallet,
  type Intent,
  type Quote,
} from "./lib/network";
const ValidatorActions = lazy(() => import("./ValidatorActions"));
import "./style.css";
declare global {
  interface Window {
    ethereum?: Wallet;
  }
}
type Choice = { name: string; id: string; rdns?: string; provider: Wallet };
function matchesWallet(candidate: Choice, id: string) {
  return id === "injected"
    ? candidate.provider === window.ethereum
    : (candidate.rdns ?? candidate.id) === id;
}
function resumeSelection(fileKeys: Set<string>, saved: Intent | null) {
  if (!saved?.remainingKeys) return null;
  const keys = [
    ...(saved.state === "confirmed" ? [] : saved.rows.map((row) => row.pubkey)),
    ...saved.remainingKeys,
  ];
  return keys.length && keys.every((key) => fileKeys.has(key))
    ? new Set(keys)
    : null;
}
function download(value: unknown, name: string) {
  const url = URL.createObjectURL(
    new Blob([JSON.stringify(value, null, 2)], { type: "application/json" }),
  );
  const a = document.createElement("a");
  a.href = url;
  a.download = name;
  a.click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}
export default function App() {
  const { locale, languageTag } = useLocale();
  const t = depositCopy[locale];
  const [actionsPage, setActionsPage] = useState(
    window.location.hash === "#validator-actions",
  );
  useEffect(() => {
    const changed = () =>
      setActionsPage(window.location.hash === "#validator-actions");
    window.addEventListener("hashchange", changed);
    return () => window.removeEventListener("hashchange", changed);
  }, []);
  const [config, setConfig] = useState<NetworkConfig | null>(null),
    [error, setError] = useState<LocalizedText | null>(null),
    [notice, setNotice] = useState<LocalizedText | null>(null);
  const [choices, setChoices] = useState<Choice[]>([]),
    [choice, setChoice] = useState(""),
    [account, setAccount] = useState("");
  const [rows, setRows] = useState<Deposit[]>([]),
    [selected, setSelected] = useState<Set<string>>(new Set()),
    [busy, setBusy] = useState(false),
    [progress, setProgress] = useState<LocalizedText | null>(null);
  const [quote, setQuote] = useState<Quote | null>(null),
    [review, setReview] = useState(false),
    [ack, setAck] = useState(false),
    [intent, setIntent] = useState<Intent | null>(null),
    [recovery, setRecovery] = useState("");
  const fileRef = useRef<HTMLInputElement>(null),
    epoch = useRef(0);
  const [previousWallet] = useState(readWalletPreference);
  const mayRestore = useRef(true);
  const connectionRequest = useRef(0);
  const remembered =
    previousWallet && previousWallet !== "disconnected"
      ? choices.filter((c) => matchesWallet(c, previousWallet.provider))
      : [];
  const restoreChoice =
    remembered.length === 1
      ? remembered[0]
      : previousWallet === null && choices.length === 1
        ? choices[0]
        : undefined;
  const selectedWallet =
    choices.find((c) => c.id === choice) ?? restoreChoice ?? choices[0];
  const wallet = selectedWallet?.provider;
  const picked = rows.filter((r) => selected.has(r.pubkey));
  const groups = depositGroups(picked, !!config?.batchV2);
  const currentRows = groups[0] || [];
  const showAmount = (gwei: bigint | number) =>
    formatDepositAmount(gwei, languageTag);
  const issues = config ? configIssues(config, locale) : [t.loadingConfig];
  useEffect(() => {
    fetch("./network.json", { cache: "no-store" })
      .then((r) => {
        if (!r.ok)
          throw new LocalizedError(
            "Unable to load network.json.",
            "network.json 설정을 읽지 못했습니다.",
          );
        return r.json();
      })
      .then((v) => setConfig(parseConfig(v)))
      .catch((e) => setError(errorText(e)));
    const listener = (event: Event) => {
      const d = (event as CustomEvent).detail;
      if (!d?.info?.uuid || !d?.provider) return;
      setChoices((old) => {
        if (
          old.some(
            (x) =>
              x.id === d.info.uuid || (x.provider === d.provider && x.rdns),
          )
        )
          return old;
        const announced = {
          id: d.info.uuid,
          name: d.info.name,
          rdns: d.info.rdns,
          provider: d.provider,
        };
        return old.some((x) => x.provider === d.provider)
          ? old.map((x) =>
              x.provider === d.provider ? { ...announced, id: x.id } : x,
            )
          : [...old, announced];
      });
    };
    window.addEventListener("eip6963:announceProvider", listener);
    window.dispatchEvent(new Event("eip6963:requestProvider"));
    function detectInjected() {
      const provider = window.ethereum;
      if (provider)
        setChoices((old) =>
          old.length ? old : [{ id: "injected", name: "", provider }],
        );
    }
    detectInjected();
    window.addEventListener("ethereum#initialized", detectInjected);
    return () => {
      window.removeEventListener("eip6963:announceProvider", listener);
      window.removeEventListener("ethereum#initialized", detectInjected);
    };
  }, []);
  const finishConnection = useCallback(
    (network: NetworkConfig, candidate: Choice, address: string) => {
      const saved = loadIntent(network, address);
      const resumed = resumeSelection(
        new Set(rows.map((row) => row.pubkey)),
        saved,
      );
      if (resumed) setSelected(resumed);
      setChoice(candidate.id);
      setAccount(address);
      setIntent(saved);
      setQuote(null);
      mayRestore.current = false;
      saveWalletPreference({
        provider:
          candidate.rdns ??
          (candidate.provider === window.ethereum ? "injected" : candidate.id),
        account: address,
      });
    },
    [rows],
  );
  useEffect(() => {
    if (
      !mayRestore.current ||
      !config ||
      !restoreChoice ||
      selectedWallet !== restoreChoice
    )
      return;
    const candidate = restoreChoice;
    const network = config;
    const version = epoch.current;
    let cancelled = false;
    const current = () =>
      !cancelled && mayRestore.current && version === epoch.current;
    async function restore() {
      let address: string;
      try {
        address = await walletAccount(candidate.provider);
        if (
          !/^0x[0-9a-f]{40}$/i.test(address) ||
          (previousWallet &&
            previousWallet !== "disconnected" &&
            previousWallet.account.toLowerCase() !== address.toLowerCase())
        )
          return;
        await checkWallet(candidate.provider, address, network);
      } catch {
        // A locked wallet, another chain or an unavailable RPC leaves manual connect available.
        return;
      }
      if (!current()) return;
      const latest = readWalletPreference();
      if (
        latest === "disconnected" ||
        (latest &&
          (!matchesWallet(candidate, latest.provider) ||
            latest.account.toLowerCase() !== address.toLowerCase()))
      )
        return;
      try {
        finishConnection(network, candidate, address);
      } catch (e) {
        setError(errorText(e));
      }
    }
    void restore();
    return () => {
      cancelled = true;
    };
  }, [config, restoreChoice, selectedWallet, previousWallet, finishConnection]);
  useEffect(() => {
    if (!wallet) return;
    const changed = () => {
      epoch.current++;
      setAccount("");
      setQuote(null);
      setReview(false);
      setIntent(null);
      setNotice(
        localized(
          "Your wallet account or network changed. Reconnect your wallet.",
          "지갑 계정 또는 네트워크가 변경되었습니다. 다시 연결하세요.",
        ),
      );
    };
    wallet.on?.("accountsChanged", changed);
    wallet.on?.("chainChanged", changed);
    return () => {
      wallet.removeListener?.("accountsChanged", changed);
      wallet.removeListener?.("chainChanged", changed);
    };
  }, [wallet]);
  useEffect(() => {
    if (!review) return;
    const dialog = document.querySelector<HTMLElement>('[role="dialog"]');
    const before = document.activeElement as HTMLElement | null;
    const focusable = () =>
      Array.from(
        dialog?.querySelectorAll<HTMLElement>(
          "button:not(:disabled),input:not(:disabled)",
        ) || [],
      );
    focusable()[0]?.focus();
    const trap = (event: KeyboardEvent) => {
      if (event.key === "Escape" && !busy) setReview(false);
      if (event.key === "Tab") {
        const nodes = focusable();
        const first = nodes[0],
          last = nodes[nodes.length - 1];
        if (event.shiftKey && document.activeElement === first) {
          event.preventDefault();
          last?.focus();
        } else if (!event.shiftKey && document.activeElement === last) {
          event.preventDefault();
          first?.focus();
        }
      }
    };
    document.addEventListener("keydown", trap);
    return () => {
      document.removeEventListener("keydown", trap);
      before?.focus();
    };
  }, [review, busy]);
  async function action(fn: () => Promise<void>) {
    setBusy(true);
    setError(null);
    setNotice(null);
    try {
      await fn();
    } catch (e) {
      setError(errorText(e));
    } finally {
      setBusy(false);
      setProgress(null);
    }
  }
  function disconnect() {
    saveWalletPreference("disconnected");
    resetConnection();
  }
  function resetConnection() {
    mayRestore.current = false;
    connectionRequest.current++;
    epoch.current++;
    setAccount("");
    setQuote(null);
    setReview(false);
    setAck(false);
    setIntent(null);
    setRecovery("");
    setError(null);
    setNotice(null);
  }
  useEffect(() => {
    const changed = (e: StorageEvent) => {
      if (
        e.key === walletPreferenceKey &&
        readWalletPreference() === "disconnected"
      )
        resetConnection();
    };
    window.addEventListener("storage", changed);
    return () => window.removeEventListener("storage", changed);
  }, []);
  async function connect() {
    mayRestore.current = false;
    const request = ++connectionRequest.current;
    await action(async () => {
      if (!wallet || !selectedWallet || !config)
        throw new LocalizedError(
          "Install a browser wallet extension, then refresh this page.",
          "브라우저 확장 지갑을 설치한 뒤 새로고침하세요.",
        );
      setChoice(selectedWallet.id);
      await wallet.request({ method: "eth_requestAccounts" });
      if (BigInt(await wallet.request({ method: "eth_chainId" })) !== 1213n) {
        try {
          await wallet.request({
            method: "wallet_switchEthereumChain",
            params: [{ chainId: "0x4bd" }],
          });
        } catch (e) {
          if ((e as { code: number }).code !== 4902) throw e;
          if (!config.rpcUrl)
            throw new LocalizedError(
              "Add Popcateum Mainnet (chain ID 1213) to your wallet with your preferred RPC, then reconnect.",
              "지갑에 사용할 RPC로 Popcateum Mainnet(체인 ID 1213)을 추가한 뒤 다시 연결하세요.",
            );
          await wallet.request({
            method: "wallet_addEthereumChain",
            params: [
              {
                chainId: "0x4bd",
                chainName: config.chainName,
                nativeCurrency: { name: "POP", symbol: "POP", decimals: 18 },
                rpcUrls: [config.rpcUrl],
                ...(config.explorerUrl
                  ? { blockExplorerUrls: [config.explorerUrl] }
                  : {}),
              },
            ],
          });
          await wallet.request({
            method: "wallet_switchEthereumChain",
            params: [{ chainId: "0x4bd" }],
          });
        }
      }
      const version = epoch.current;
      const address = await walletAccount(wallet);
      if (!address)
        throw new LocalizedError(
          "Select an account in your wallet.",
          "선택된 지갑 계정이 없습니다.",
        );
      await checkWalletActivation(wallet, config);
      if (version !== epoch.current || request !== connectionRequest.current)
        return;
      finishConnection(config, selectedWallet, address);
    });
  }
  async function upload(files: FileList | null) {
    if (!files || !config) return;
    await action(async () => {
      setQuote(null);
      setReview(false);
      setRows([]);
      setSelected(new Set());
      if (
        files.length > 20 ||
        Array.from(files).some((f) => f.size > 2_000_000)
      )
        throw new LocalizedError(
          "Select up to 20 public JSON files, each 2 MB or smaller.",
          "2 MB 이하 공개 JSON 파일을 최대 20개 선택하세요.",
        );
      if (!config.genesisForkVersion)
        throw new LocalizedError(
          "You can load deposit data once the operator sets the beacon fork version.",
          "운영자가 비콘 포크 버전을 확정한 후 데이터를 불러올 수 있습니다.",
        );
      const data = await Promise.all(
        Array.from(files).map(async (f) => ({
          name: f.name,
          text: await f.text(),
        })),
      );
      const result = await new Promise<Deposit[]>((resolve, reject) => {
        const worker = new Worker(
          new URL("./lib/validator.worker.ts", import.meta.url),
          { type: "module" },
        );
        worker.onmessage = (e: MessageEvent<ValidationReply>) => {
          if (e.data.type === "progress")
            setProgress(
              localized(
                `Verifying BLS signatures ${e.data.done} / ${e.data.total}`,
                `BLS 서명 확인 ${e.data.done} / ${e.data.total}`,
              ),
            );
          else {
            worker.terminate();
            e.data.type === "result"
              ? resolve(e.data.deposits)
              : reject(
                  new LocalizedError(e.data.message.en, e.data.message.ko),
                );
          }
        };
        worker.onerror = () => {
          worker.terminate();
          reject(
            new LocalizedError(
              "Unable to start the signature verifier.",
              "서명 검증기를 실행할 수 없습니다.",
            ),
          );
        };
        worker.postMessage({ files: data, fork: config.genesisForkVersion });
      });
      setRows(result);
      const fileKeys = new Set(result.map((r) => r.pubkey));
      setSelected(resumeSelection(fileKeys, intent) ?? fileKeys);
      setNotice(
        localized(
          `Verified SSZ roots and BLS signatures for ${result.length} ${result.length === 1 ? "validator" : "validators"}.`,
          `검증자 ${result.length}개의 SSZ 루트와 BLS 서명을 확인했습니다.`,
        ),
      );
    });
    if (fileRef.current) fileRef.current.value = "";
  }
  async function preflight() {
    await action(async () => {
      if (!config || !wallet || !account) return;
      const version = epoch.current;
      const p = walletRpc(wallet);
      try {
        await checkWallet(wallet, account, config);
        const q = await prepare(p, config, account, picked, (n, total) =>
          setProgress(
            localized(
              `Checking deposit history: ${n.toLocaleString("en")} / ${total.toLocaleString("en")} blocks`,
              `기존 예치 이력 확인 ${n.toLocaleString("ko")} / ${total.toLocaleString("ko")} 블록`,
            ),
          ),
        );
        if (version !== epoch.current)
          throw new LocalizedError(
            "Your wallet has changed.",
            "지갑이 변경되었습니다.",
          );
        setQuote(q);
        setAck(false);
        setReview(true);
      } finally {
        p.destroy();
      }
    });
  }
  async function send() {
    await action(async () => {
      if (!config || !wallet || !account || !ack || !quote) return;
      const c = config,
        a = account,
        ds = picked,
        version = epoch.current;
      if (!navigator.locks)
        throw new LocalizedError(
          "Open this page over HTTPS or on localhost in a current browser.",
          "HTTPS 또는 localhost의 최신 브라우저에서 실행하세요.",
        );
      await navigator.locks.request(
        storageKey(c, a),
        { ifAvailable: true },
        async (lock) => {
          if (!lock)
            throw new LocalizedError(
              "Another tab is processing a deposit.",
              "다른 탭에서 예치를 처리 중입니다.",
            );
          const old = loadIntent(c, a);
          if (old?.state === "pending")
            throw new LocalizedError(
              "A transaction is awaiting confirmation. Check its status before continuing.",
              "미확인 거래가 있습니다. 먼저 거래 결과를 확인하세요.",
            );
          const p = walletRpc(wallet);
          try {
            setProgress(
              localized(
                "Rechecking your balance and deposit history before sending",
                "전송 직전 잔액·예치 이력 재확인",
              ),
            );
            const fresh = await prepare(p, c, a, ds);
            await checkWallet(wallet, a, c);
            if (version !== epoch.current)
              throw new LocalizedError(
                "Your wallet has changed.",
                "지갑이 변경되었습니다.",
              );
            if (fresh.fee > quote.fee)
              throw new LocalizedError(
                "The gas fee has increased. Close the review and check the deposit again.",
                "수수료가 증가했습니다. 검토 창을 닫고 다시 확인하세요.",
              );
            if (
              fresh.transaction.data !== quote.transaction.data ||
              fresh.transaction.value !== quote.transaction.value ||
              fresh.transaction.to !== quote.transaction.to
            )
              throw new LocalizedError(
                "The deposit changed. Review the transaction again.",
                "예치 내용이 바뀌었습니다. 거래를 다시 검토하세요.",
              );
            const next: Intent = {
              account: a,
              rows: currentRows,
              batchV2: fresh.batchV2,
              remainingKeys: groups
                .slice(1)
                .flat()
                .map((row) => row.pubkey),
              created: new Date().toISOString(),
              state: "pending",
            };
            saveIntent(c, next);
            setIntent(next);
            setReview(false);
            setProgress(
              localized(
                "Confirm the deposit in your wallet",
                "지갑에서 예치 거래를 확인하세요",
              ),
            );
            try {
              const hash = await wallet.request({
                method: "eth_sendTransaction",
                params: [
                  {
                    chainId: "0x4bd",
                    from: a,
                    ...fresh.transaction,
                    value: toQuantity(fresh.transaction.value),
                    gas: toQuantity(fresh.gas),
                    gasPrice: toQuantity(fresh.gasPrice),
                  },
                ],
              });
              if (typeof hash !== "string" || !/^0x[0-9a-fA-F]{64}$/.test(hash))
                throw new LocalizedError(
                  "Your wallet did not return a valid transaction hash.",
                  "지갑에서 올바른 거래 해시를 받지 못했습니다.",
                );
              next.hash = hash;
              setIntent({ ...next });
              saveIntent(c, next);
              setNotice(
                localized(
                  "Transaction sent. Check the result below after the block is confirmed.",
                  "거래를 전송했습니다. 블록 확인 후 아래에서 결과를 확인하세요.",
                ),
              );
            } catch (e) {
              if ((e as { code: number }).code === 4001) {
                if (old) saveIntent(c, old);
                else localStorage.removeItem(storageKey(c, a));
                setIntent(old);
              } else
                setNotice(
                  localized(
                    "The transaction may have been sent. Recover it with the hash from your wallet before sending again.",
                    "전송 여부가 불확실합니다. 재전송하지 말고 지갑의 거래 해시로 복구하세요.",
                  ),
                );
              throw e;
            }
          } finally {
            p.destroy();
          }
        },
      );
    });
  }
  async function recover() {
    await action(async () => {
      if (!config || !intent || !wallet || !account) return;
      const next: Intent = { ...intent, hash: intent.hash || recovery.trim() };
      const version = epoch.current;
      const p = walletRpc(wallet);
      try {
        const result = await verifyIntent(p, config, next);
        if (version !== epoch.current) return;
        next.state = result.state;
        next.blockNumber = result.blockNumber;
        if (result.matched === false && !intent.hash) delete next.hash;
        const updateRecord = () => {
          const latest = loadIntent(config, account);
          if (
            !latest ||
            latest.created !== intent.created ||
            (latest.hash && latest.hash !== next.hash)
          )
            throw new LocalizedError(
              "The deposit record changed in another tab. Reconnect to load it.",
              "다른 탭에서 예치 기록이 변경되었습니다. 지갑을 다시 연결하세요.",
            );
          saveIntent(config, next);
        };
        if (navigator.locks)
          await navigator.locks.request(
            storageKey(config, account),
            updateRecord,
          );
        else updateRecord();
        if (version !== epoch.current) return;
        setIntent(next);
        if (result.state === "confirmed") {
          const done = new Set(next.rows.map((row) => row.pubkey));
          setSelected(
            (previous) =>
              new Set([...previous].filter((key) => !done.has(key))),
          );
        }
        setNotice(
          result.state === "confirmed"
            ? localized(
                `Deposit events verified in execution block ${result.blockNumber} (${result.confirmations} ${result.confirmations === 1 ? "confirmation" : "confirmations"}).`,
                `실행 블록 ${result.blockNumber}에서 예치 이벤트를 확인했습니다 (블록 확인 ${result.confirmations}개).`,
              )
            : result.state === "reverted"
              ? localized(
                  "The transaction reverted. No POP was deposited, but the gas used is still charged.",
                  "거래가 실패하여 예치금은 전달되지 않았습니다. 사용된 가스 수수료는 부과됩니다.",
                )
              : localized(
                  `Awaiting confirmation · ${result.confirmations} / ${config.confirmations} blocks`,
                  `거래 확인 대기 · ${result.confirmations} / ${config.confirmations}개 블록`,
                ),
        );
        setQuote(null);
      } finally {
        p.destroy();
      }
    });
  }
  const locked = busy || (!!intent && intent.state === "pending");
  return (
    <>
      <header className="site-header" lang="en" translate="no">
        <div className="header-inner page-width">
          <a className="brand" href="/" aria-label="Popcateum staking home">
            <img src="./arcade/popcateum.png" width="304" height="399" alt="" />
            <span className="wordmark">
              Popcateum
              <span>Staking</span>
            </span>
          </a>
          <nav className="staking-nav" aria-label="Staking menu">
            <button
              disabled={busy}
              aria-current={!actionsPage ? "page" : undefined}
              onClick={() => {
                window.location.hash = "deposit";
              }}
            >
              New Deposit
            </button>
            <button
              disabled={busy}
              aria-current={actionsPage ? "page" : undefined}
              onClick={() => {
                window.location.hash = "validator-actions";
              }}
            >
              Validator Actions
            </button>
          </nav>
          <div className="header-actions">
            {choices.length > 1 && (
              <select
                aria-label="Choose a wallet"
                disabled={busy}
                value={selectedWallet?.id ?? ""}
                onChange={(e) => {
                  disconnect();
                  setChoice(e.target.value);
                }}
              >
                {choices.map((c) => (
                  <option key={c.id} value={c.id}>
                    {c.name || "Browser wallet"}
                  </option>
                ))}
              </select>
            )}
            <WalletButton
              account={account}
              disabled={busy || !config}
              onConnect={connect}
              onDisconnect={disconnect}
            />
          </div>
        </div>
      </header>
      <main>
        <StakingHero
          actionsPage={actionsPage}
          config={config}
          locale={locale}
        />
        {!actionsPage && (
          <div className="step-strip">
            <ol className="steps page-width" aria-label={t.steps}>
              <li
                className={account ? "done" : ""}
                aria-current={!account ? "step" : undefined}
              >
                <b>01</b>
                <span>
                  {t.connectWallet}
                  <small>{t.verifyNetwork}</small>
                </span>
              </li>
              <li
                className={rows.length ? "done" : ""}
                aria-current={account && !rows.length ? "step" : undefined}
              >
                <b>02</b>
                <span>
                  {t.verifyData}
                  <small>{t.verifyDataHint}</small>
                </span>
              </li>
              <li aria-current={account && rows.length ? "step" : undefined}>
                <b>03</b>
                <span>
                  {t.batchDeposit}
                  <small>{t.oneTransaction}</small>
                </span>
              </li>
            </ol>
          </div>
        )}
        <div className="work-area page-width">
          {!actionsPage && issues.length > 0 && (
            <section className="setup" role="status">
              <span className="tag">{t.setupPending}</span>
              <div>
                <strong>{t.depositsUnavailable}</strong>
                <p>
                  {issues.join(" / ")}. {t.operatorConfig}
                </p>
              </div>
            </section>
          )}
          {error && (
            <div className="alert error" role="alert">
              {error[locale]}
            </div>
          )}
          {notice && (
            <div className="alert" role="status">
              {notice[locale]}
            </div>
          )}
          {!actionsPage && busy && (
            <div className="alert" role="status">
              <span className="spinner" /> {progress?.[locale] || t.checking}
            </div>
          )}
          {actionsPage ? (
            config?.deploymentMode === "popstar" &&
            !config.beaconGenesisValidatorsRoot ? (
              <p className="alert" role="status">
                {t.actionsPendingMainnet}
              </p>
            ) : config ? (
              <Suspense fallback={<p>{t.openingActions}</p>}>
                <ValidatorActions
                  key={choice + ":" + account}
                  config={config}
                  locale={locale}
                  wallet={wallet}
                  account={account}
                  onBusy={setBusy}
                />
              </Suspense>
            ) : (
              <p>{t.loadingConfig}…</p>
            )
          ) : (
            <>
              <div className="workspace">
                <section className="window data-window">
                  <WindowBar>
                    <h2>{t.registration}</h2>
                  </WindowBar>
                  <div className="window-body">
                    <label
                      className={`dropzone ${locked ? "disabled" : ""}`}
                      onDragOver={(e) => e.preventDefault()}
                      onDrop={(e) => {
                        e.preventDefault();
                        if (!locked) void upload(e.dataTransfer.files);
                      }}
                    >
                      <span className="folder-icon" aria-hidden="true">
                        <i />
                      </span>
                      <strong>{t.addData}</strong>
                      <span className="drop-help">
                        {locale === "ko" ? (
                          <>
                            <code>deposit_data.json</code>을 여기에 끌어
                            놓으세요.
                          </>
                        ) : (
                          <>
                            Drop <code>deposit_data.json</code> here.
                          </>
                        )}
                      </span>
                      <span className="file-button">{t.chooseFiles}</span>
                      <small>{t.fileLimits}</small>
                      <input
                        ref={fileRef}
                        type="file"
                        aria-label={t.fileLabel}
                        accept=".json,application/json"
                        multiple
                        disabled={locked}
                        onChange={(e) => void upload(e.target.files)}
                      />
                    </label>
                    <p className="privacy">
                      <span className="info-icon" aria-hidden="true">
                        i
                      </span>{" "}
                      {t.privacy}
                    </p>
                    {rows.length > 0 ? (
                      <>
                        <div className="table-heading">
                          <h3>
                            {t.verifiedValidators} <span>{rows.length}</span>
                          </h3>
                          <button
                            className="text-button"
                            disabled={locked}
                            onClick={() => {
                              setSelected(
                                selected.size === rows.length
                                  ? new Set()
                                  : new Set(rows.map((r) => r.pubkey)),
                              );
                              setQuote(null);
                            }}
                          >
                            {selected.size === rows.length
                              ? t.deselectAll
                              : t.selectAll}
                          </button>
                        </div>
                        <div className="table-scroll">
                          <table>
                            <thead>
                              <tr>
                                <th>{t.select}</th>
                                <th>{t.publicKey}</th>
                                <th>{t.withdrawalDestination}</th>
                                <th>{t.depositAmount}</th>
                              </tr>
                            </thead>
                            <tbody>
                              {rows.map((d, i) => (
                                <tr key={d.pubkey}>
                                  <td>
                                    <input
                                      aria-label={t.selectValidator(i + 1)}
                                      type="checkbox"
                                      disabled={locked}
                                      checked={selected.has(d.pubkey)}
                                      onChange={() => {
                                        setSelected((s) => {
                                          const next = new Set(s);
                                          next.has(d.pubkey)
                                            ? next.delete(d.pubkey)
                                            : next.add(d.pubkey);
                                          return next;
                                        });
                                        setQuote(null);
                                      }}
                                    />
                                  </td>
                                  <td>
                                    <code title={d.pubkey}>
                                      {short(d.pubkey, 7)}
                                    </code>
                                    <small>
                                      #{String(i + 1).padStart(2, "0")} ·{" "}
                                      {t.signatureVerified}
                                    </small>
                                  </td>
                                  <td>
                                    <code
                                      title={
                                        d.withdrawalAddress ||
                                        d.withdrawal_credentials
                                      }
                                    >
                                      {d.withdrawalAddress
                                        ? short(d.withdrawalAddress)
                                        : t.blsCredentials}
                                    </code>
                                    {d.withdrawal_credentials.startsWith(
                                      "0x02",
                                    ) && <small>{t.compounding}</small>}
                                  </td>
                                  <td>{showAmount(d.amount)} POP</td>
                                </tr>
                              ))}
                            </tbody>
                          </table>
                        </div>
                      </>
                    ) : (
                      <div className="empty">
                        <span>{t.noValidators}</span>
                        <small>{t.noValidatorsHint}</small>
                      </div>
                    )}
                  </div>
                </section>
                <aside className="window summary">
                  <WindowBar>
                    <h2>{t.summary}</h2>
                  </WindowBar>
                  <div className="window-body">
                    <div className="balance-display">
                      <span>{t.totalDeposit}</span>
                      <div className="total">
                        {showAmount(totalGwei(picked))}
                        <span>POP</span>
                      </div>
                    </div>
                    <dl>
                      <div>
                        <dt>{t.selectedValidators}</dt>
                        <dd>{t.itemCount(picked.length)}</dd>
                      </div>
                      <div>
                        <dt>{t.transactions}</dt>
                        <dd>{t.transactionCount(groups.length)}</dd>
                      </div>
                      <div>
                        <dt>{t.maxGas}</dt>
                        <dd>
                          {quote
                            ? `${pop(quote.fee, languageTag)} POP`
                            : t.checkedBeforeSending}
                        </dd>
                      </div>
                    </dl>
                    <button
                      className="primary"
                      disabled={
                        locked ||
                        issues.length > 0 ||
                        !account ||
                        !picked.length
                      }
                      onClick={preflight}
                    >
                      {t.reviewDeposit}
                    </button>
                    <p className="summary-help">
                      {!account ? t.connectFirst : t.preflightHint}
                    </p>
                    <div className="contract">
                      <span>{t.standardContract}</span>
                      <code title={config?.depositAddress}>
                        {config?.depositAddress
                          ? short(config.depositAddress, 9)
                          : t.addressPending}
                      </code>
                      <span>
                        {config?.batchV2 ? "BatchDepositV2" : t.batchContract}
                      </span>
                      <code
                        title={config?.batchV2?.address ?? config?.batchAddress}
                      >
                        {config?.batchAddress
                          ? short(
                              config.batchV2?.address ?? config.batchAddress,
                              9,
                            )
                          : t.addressPending}
                      </code>
                      <span>{t.forkVersion}</span>
                      <code>{config?.genesisForkVersion || t.forkPending}</code>
                    </div>
                  </div>
                </aside>
                <div className="info-grid">
                  <section>
                    <h3>{t.beaconRecords}</h3>
                    <p>
                      {config?.batchV2
                        ? t.batchV2Explanation
                        : t.batchExplanation}
                    </p>
                    {config?.deploymentMode === "popstar" && (
                      <p>{t.depositRequests}</p>
                    )}
                  </section>
                  <section>
                    <h3>{t.afterDeposit}</h3>
                    <p>{t.activationHint}</p>
                  </section>
                </div>
              </div>
              {intent && (
                <section className="window history">
                  <WindowBar>
                    <h2>
                      {intent.state === "confirmed"
                        ? t.depositComplete
                        : intent.state === "reverted"
                          ? t.transactionFailed
                          : t.transactionRecovery}
                    </h2>
                  </WindowBar>
                  <div className="window-body">
                    <button
                      className="text-button"
                      onClick={() =>
                        download(
                          { network: config, ...intent },
                          "popcateum-deposit-receipt.json",
                        )
                      }
                    >
                      {t.saveRecord}
                    </button>
                    <p>
                      {t.validatorCount(intent.rows.length)} ·{" "}
                      {showAmount(totalGwei(intent.rows))} POP ·{" "}
                      <time dateTime={intent.created}>
                        {formatTimestamp(intent.created, languageTag)}
                      </time>
                    </p>
                    <code className="hash">{intent.hash || t.missingHash}</code>
                    {!intent.hash && (
                      <input
                        className="recovery"
                        aria-label={t.recoveryHash}
                        placeholder={t.hashPlaceholder}
                        value={recovery}
                        onChange={(e) => setRecovery(e.target.value)}
                      />
                    )}
                    <button disabled={busy} onClick={recover}>
                      {t.checkResult}
                    </button>
                    {intent.state === "confirmed" && (
                      <p className="muted">
                        {config?.deploymentMode === "popstar" &&
                        intent.blockNumber !== undefined &&
                        intent.blockNumber < PRAGUE_BLOCK
                          ? t.legacyReceipt
                          : t.confirmedReceipt}
                      </p>
                    )}
                    {intent.state === "pending" && (
                      <p className="muted">{t.recoveryHint}</p>
                    )}
                    {!!intent.remainingKeys?.length && (
                      <p>{t.remainingDeposits(intent.remainingKeys.length)}</p>
                    )}
                  </div>
                </section>
              )}
            </>
          )}
        </div>
      </main>
      <footer className="site-footer" lang="en" translate="no">
        <div className="page-width">
          <span>Powered by Popcateum</span>
          <span>Validator Staking</span>
        </div>
      </footer>
      {review && quote && (
        <div className="modal-backdrop">
          <section
            className="window modal"
            role="dialog"
            aria-modal="true"
            aria-labelledby="review-title"
          >
            <WindowBar>
              <h2 id="review-title">{t.reviewTitle}</h2>
            </WindowBar>
            <div className="window-body">
              {error && (
                <div className="alert error" role="alert">
                  {error[locale]}
                </div>
              )}
              <p>
                <strong>
                  {t.validatorCount(currentRows.length)} ·{" "}
                  {showAmount(totalGwei(currentRows))} POP
                </strong>
              </p>
              <p>
                {t.contractForTransaction} <code>{quote.transaction.to}</code>
              </p>
              {groups.length > 1 && <p>{t.splitReview(groups.length - 1)}</p>}
              <p>
                {t.maxGas} {pop(quote.fee, languageTag)} POP
              </p>
              <div className="review-addresses">
                {currentRows.map((r, i) => (
                  <div key={r.pubkey}>
                    <small>
                      #{i + 1} {short(r.pubkey)} · {showAmount(r.amount)} POP
                    </small>
                    <code>
                      {r.withdrawalAddress || r.withdrawal_credentials}
                    </code>
                    {r.withdrawal_credentials.startsWith("0x02") && (
                      <small>{t.compounding}</small>
                    )}
                    {r.withdrawalAddress?.toLowerCase() !==
                      account.toLowerCase() && (
                      <small>
                        {r.withdrawalAddress
                          ? t.differentAddress
                          : t.keepBlsKeys}
                      </small>
                    )}
                  </div>
                ))}
              </div>
              <label className="ack">
                <input
                  type="checkbox"
                  checked={ack}
                  disabled={busy}
                  onChange={(e) => setAck(e.target.checked)}
                />
                <span>{t.acknowledgment}</span>
              </label>
              <div className="modal-actions">
                <button disabled={busy} onClick={() => setReview(false)}>
                  {t.close}
                </button>
                <button
                  className="primary"
                  disabled={busy || !ack}
                  onClick={send}
                >
                  {quote.batchV2 || currentRows[0]?.amount === ACTIVATION_GWEI
                    ? t.sendDeposit
                    : t.sendDirect}
                </button>
              </div>
            </div>
          </section>
        </div>
      )}
    </>
  );
}
