import {
  LocalizedError,
  errorText,
  type LocalizedText,
  type Locale,
} from "./i18n/locale";
import { actionsCopy } from "./i18n/actions";
import { useEffect, useRef, useState } from "react";
import {
  concat,
  getBytes,
  hexlify,
  parseUnits,
  randomBytes,
  toBeHex,
  type JsonRpcApiProvider,
} from "ethers";
import { short, type NetworkConfig } from "./lib/config";
import { WindowBar } from "./StakingLayout";
import { checkWallet, depositABI, walletRpc, type Wallet } from "./lib/network";
import {
  supportsUpgradeBatch,
  sendUpgradeBatch,
  checkUpgradeBatch,
  confirmedUpgradeReceipts,
  matchUpgradeLogs,
  singleUpgradeData,
  sendSingleUpgrade,
  upgradeDelegate,
} from "./lib/upgradeBatch";
import {
  available,
  buildRequest,
  contractFor,
  loadSnapshot,
  owned,
  pops,
  quoteValue,
  topUpAmount,
  topUpData,
  sendAction,
  type Kind,
  type RequestInput,
  type Snapshot,
} from "./lib/actions";

type Props = {
  locale: Locale;
  config: NetworkConfig;
  wallet?: Wallet;
  account: string;
  onBusy: (busy: boolean) => void;
};
type Delivery = "single" | "wallet" | "individual";
type Draft = {
  requests: RequestInput[];
  value: bigint;
  atomic: boolean;
  delegate?: string;
  delivery: Delivery;
};
type RecordItem = {
  id: string;
  hash: string;
  batchId?: string;
  upgradeKeys?: string[];
  value?: string;
  fee?: string; // Earlier request journals stored the transaction value as fee.
  credentials?: string;
  source: string;
  index: string;
  kind: Kind;
  target: string;
  amount: string;
  status: "unknown" | "pending" | "included" | "reverted";
};
function blocksRequest(r: RecordItem, kind: Kind) {
  return (
    r.status === "unknown" ||
    r.status === "pending" ||
    (kind === "upgrade" && r.kind === "upgrade" && r.status === "included")
  );
}
export default function ValidatorActions({
  config,
  locale,
  wallet,
  account,
  onBusy,
}: Props) {
  const t = actionsCopy[locale];
  const titles = t.titles;
  const [kind, setKind] = useState<Kind>("upgrade"),
    [snap, setSnap] = useState<Snapshot>(),
    [sources, setSources] = useState<string[]>([]),
    [target, setTarget] = useState(""),
    [amount, setAmount] = useState("");
  const [review, setReview] = useState<Draft>(),
    [ack, setAck] = useState(false),
    [busy, setBusy] = useState(false),
    [error, setError] = useState<LocalizedText | null>(null),
    [loading, setLoading] = useState(false);
  const key =
    "pop-actions:v1:" +
    config.beaconGenesisValidatorsRoot +
    ":" +
    account.toLowerCase();
  function readHistory(): RecordItem[] {
    const data = JSON.parse(localStorage.getItem(key) || "[]");
    if (
      !Array.isArray(data) ||
      !data.every(
        (r) =>
          r &&
          typeof r.id === "string" &&
          typeof r.source === "string" &&
          (r.upgradeKeys === undefined ||
            (r.kind === "upgrade" &&
              Array.isArray(r.upgradeKeys) &&
              r.upgradeKeys.length >= 2 &&
              r.upgradeKeys[0] === r.source &&
              r.upgradeKeys.every(
                (k: unknown) =>
                  typeof k === "string" && /^0x[0-9a-f]{96}$/.test(k),
              ) &&
              new Set(r.upgradeKeys).size === r.upgradeKeys.length)) &&
          Object.hasOwn(titles, r.kind),
      )
    )
      throw new LocalizedError(
        "Unable to read the validator request history. Check your wallet activity.",
        "검증자 요청 기록을 읽지 못했습니다. 지갑에서 거래 내역을 확인하세요.",
      );
    return data;
  }
  const [history, setHistory] = useState<RecordItem[]>(() => {
    try {
      return readHistory();
    } catch {
      return [];
    }
  });
  const [recovery, setRecovery] = useState({ id: "", hash: "" });

  const alive = useRef(false),
    batchUnavailable = useRef(false),
    locked = useRef(false),
    seq = useRef(0);
  const refreshing = useRef<{
    wallet: Wallet;
    config: NetworkConfig;
    account: string;
    result: Promise<Snapshot>;
  } | null>(null);
  useEffect(() => {
    alive.current = true;
    const syncHistory = (event: StorageEvent) => {
      if (event.key === key || event.key === null) {
        try {
          setHistory(readHistory());
        } catch (e) {
          setError(errorText(e));
        }
      }
    };
    window.addEventListener("storage", syncHistory);
    return () => {
      window.removeEventListener("storage", syncHistory);
      alive.current = false;
      seq.current++;
    };
  }, [key]);
  function clearReview() {
    setReview(undefined);
    setAck(false);
    setError(null);
  }
  function storeItem(id: string, item?: RecordItem) {
    storeItems(item ? [item] : [], [id]);
  }
  function storeItems(items: RecordItem[], ids = items.map((r) => r.id)) {
    const remove = new Set(ids);
    const rows = [...items, ...readHistory().filter((r) => !remove.has(r.id))];
    localStorage.setItem(key, JSON.stringify(rows));
    if (alive.current) setHistory(rows);
  }
  function ensureNoPending(keys: string[]) {
    if (
      readHistory().some(
        (r) =>
          blocksRequest(r, kind) &&
          (r.upgradeKeys ?? [r.source]).some((k) => keys.includes(k)),
      )
    )
      throw new LocalizedError(
        "This validator already has a pending request. Check it in the request history first.",
        "이 검증자의 이전 요청이 확인 대기 중입니다. 요청 내역에서 먼저 확인하세요.",
      );
  }
  async function usingRpc<T>(run: (p: JsonRpcApiProvider) => Promise<T>) {
    if (!wallet || !account)
      throw new LocalizedError(
        actionsCopy.en.connectHint,
        actionsCopy.ko.connectHint,
      );
    const p = walletRpc(wallet);
    try {
      return await run(p);
    } finally {
      p.destroy();
    }
  }
  async function refresh() {
    if (!wallet || !account) return;
    const n = ++seq.current;
    setLoading(true);
    clearReview();
    let request = refreshing.current;
    if (
      !request ||
      request.wallet !== wallet ||
      request.config !== config ||
      request.account !== account
    ) {
      request = {
        wallet,
        config,
        account,
        result: usingRpc((p) => loadSnapshot(config, p)),
      };
      refreshing.current = request;
    }
    try {
      const data = await request.result;
      if (!alive.current || n !== seq.current) return;
      setSnap(data);
    } catch (e) {
      if (alive.current && n === seq.current) {
        setError(errorText(e));
        setSnap(undefined);
      }
    } finally {
      if (refreshing.current === request) refreshing.current = null;
      if (alive.current && n === seq.current) setLoading(false);
    }
  }
  useEffect(() => {
    void refresh();
  }, [config, wallet, account]);
  const mine = snap?.validators.filter((v) => owned(v, account)) || [];
  const source = mine.find((v) => v.key === sources[0]);
  const targets = mine.filter((v) => v.active && v.prefix === "0x02");
  const isConsolidation = kind === "consolidate";
  const isWithdrawal = kind === "exit" || kind === "partial";
  const isTopUp = kind === "topup";
  const isUpgrade = kind === "upgrade";
  const unavailable = new Set(
    history
      .filter((r) => blocksRequest(r, kind))
      .flatMap((r) => r.upgradeKeys ?? [r.source]),
  );
  const upgradeKeys = mine.filter((v) => v.active && v.prefix === "0x01");
  const eligibleUpgrades = upgradeKeys.filter((v) => !unavailable.has(v.key));
  const contract = contractFor(kind, config.depositAddress);
  const inputs = sources.map((source) => ({ source, kind, target, amount }));
  function blocked() {
    if (!snap || !account) return t.connectHint;
    if (isConsolidation && snap.churn <= snap.min)
      return t.churnHint(pops(snap.churn), pops(snap.min));
    if (isTopUp && !targets.length) return t.noCompounding;
    if (isUpgrade && !eligibleUpgrades.length) return t.noUpgrade;
    if (isUpgrade && !sources.length) return t.chooseUpgrade;
    if (!sources.length) return isTopUp ? t.chooseTopUp : t.chooseSource;
    try {
      ensureNoPending(sources);
      for (const i of inputs) buildRequest(snap, account, i);
    } catch (e) {
      return errorText(e)[locale];
    }
    return "";
  }
  const reason = blocked();
  function changeKind(next: Kind) {
    setKind(next);
    setSources([]);
    setTarget("");
    setAmount("");
    clearReview();
  }
  async function work(fn: () => Promise<void>) {
    if (locked.current) return;
    locked.current = true;
    setBusy(true);
    onBusy(true);
    setError(null);
    try {
      await fn();
    } catch (e) {
      if (alive.current) {
        setError(errorText(e));
        setReview(undefined);
        setAck(false);
      }
    } finally {
      locked.current = false;
      if (alive.current) setBusy(false);
      onBusy(false);
    }
  }
  async function preview() {
    await work(async () => {
      const draft = await usingRpc(async (p) => {
        const state = await loadSnapshot(config, p);
        ensureNoPending(sources);
        for (const input of inputs) buildRequest(state, account, input);
        const value = await quoteValue(config, p, inputs[0]);
        const multiple = isUpgrade && inputs.length > 1;
        const [atomic, delegate] = multiple
          ? await Promise.all([
              !batchUnavailable.current &&
                !!wallet &&
                supportsUpgradeBatch(wallet, account, config.chainId),
              upgradeDelegate(p, account),
            ])
          : ([false, undefined] as const);
        return { state, value, atomic, delegate, multiple };
      });
      if (alive.current) {
        setSnap(draft.state);
        setReview({
          value: draft.value,
          requests: inputs,
          atomic: draft.atomic,
          delegate: draft.delegate,
          delivery: draft.multiple ? "single" : "individual",
        });
        setAck(false);
      }
    });
  }
  async function submit() {
    if (
      !wallet ||
      !review ||
      !ack ||
      (review.delivery === "single" && !review.delegate)
    )
      return;
    const draft = review;
    const w = wallet;
    async function sendReviewed() {
      const remaining = [...draft.requests];
      const byKey = new Map(snap!.validators.map((v) => [v.key, v]));
      await usingRpc(async (p) => {
        do {
          const single = draft.delivery === "single";
          const inputs =
            draft.delivery === "individual" ? [remaining[0]] : [...remaining];
          const batchId =
            draft.delivery === "wallet" ? hexlify(randomBytes(32)) : undefined;
          const items: RecordItem[] = (single ? [inputs[0]] : inputs).map(
            (input) => ({
              id: hexlify(randomBytes(16)),
              hash: "",
              batchId,
              upgradeKeys: single ? inputs.map((i) => i.source) : undefined,
              value: String(draft.value),
              credentials: isTopUp
                ? byKey.get(input.source)!.credentials
                : undefined,
              index: byKey.get(input.source)!.index,
              ...input,
              status: "unknown",
            }),
          );
          let reserved = false;
          const reserve = () => {
            if (!alive.current)
              throw new LocalizedError(
                "Reconnect your wallet and review again.",
                "지갑을 다시 연결하고 요청을 검토하세요.",
              );
            ensureNoPending(inputs.map((i) => i.source));
            storeItems(items);
            reserved = true;
          };
          try {
            if (batchId) {
              const id = await sendUpgradeBatch(
                config,
                p,
                w,
                account,
                inputs,
                draft.value,
                batchId,
                reserve,
              );
              storeItems(
                items.map((item) => ({
                  ...item,
                  batchId: id,
                  status: "pending",
                })),
              );
            } else {
              const hash = single
                ? await sendSingleUpgrade(
                    config,
                    p,
                    w,
                    account,
                    inputs,
                    draft.value,
                    draft.delegate!,
                    reserve,
                  )
                : await sendAction(
                    config,
                    p,
                    w,
                    account,
                    inputs[0],
                    draft.value,
                    () => alive.current,
                    reserve,
                  );
              storeItem(items[0].id, { ...items[0], hash, status: "pending" });
            }
          } catch (err) {
            const code = (err as { code?: number })?.code;
            const unsupported =
              !!batchId && [-32601, 4200, 5700, 5710, 5760].includes(code ?? 0);
            const declinedBatch =
              !!batchId && [-32602, 4100, 5740, 5750].includes(code ?? 0);
            if (reserved && (code === 4001 || declinedBatch || unsupported))
              storeItems(
                [],
                items.map((item) => item.id),
              );
            else if (reserved && isUpgrade && alive.current)
              setSources(remaining.slice(inputs.length).map((i) => i.source));
            if (unsupported) {
              batchUnavailable.current = true;
              throw new LocalizedError(
                "Your wallet declined batch execution on this chain. Review again to choose a signing method.",
                "지갑이 이 체인의 일괄 호출을 지원하지 않습니다. 다시 검토하고 서명 방식을 선택하세요.",
              );
            }
            if (batchId && code === 5740)
              throw new LocalizedError(
                "The batch exceeds your wallet’s limit. Select fewer validators and review again.",
                "지갑의 일괄 요청 한도를 초과했습니다. 검증자를 더 적게 선택한 뒤 다시 검토하세요.",
              );
            throw err;
          }
          if (!alive.current) return;
          remaining.splice(0, inputs.length);
          setSources(remaining.map((r) => r.source));
          setReview(
            remaining.length
              ? { ...draft, requests: [...remaining] }
              : undefined,
          );
        } while (isUpgrade && remaining.length);
        if (alive.current) setAck(false);
      });
    }
    await work(async () => {
      if (!navigator.locks) return sendReviewed();
      await navigator.locks.request(
        key,
        { ifAvailable: true },
        async (lock) => {
          if (!lock)
            throw new LocalizedError(
              "Another tab is submitting validator requests.",
              "다른 탭에서 검증자 요청을 전송 중입니다.",
            );
          await sendReviewed();
        },
      );
    });
  }
  async function verifyRecord(
    p: JsonRpcApiProvider,
    row: RecordItem,
    hash: string,
  ): Promise<RecordItem> {
    if (!/^0x[0-9a-f]{64}$/i.test(hash))
      throw new LocalizedError(
        "Enter a valid transaction hash.",
        "올바른 거래 해시를 입력하세요.",
      );
    if (row.batchId) {
      await checkWallet(wallet!, account, config);
      const matched = await confirmedUpgradeReceipts(
        p,
        config.confirmations,
        account,
        [row.source],
        [hash],
      );
      if (!matched)
        throw new LocalizedError(
          "Wait for the receipt to be confirmed, then check again.",
          "영수증이 확정된 뒤 다시 확인하세요.",
        );
      return { ...row, hash, status: "included" };
    }
    const [tx, r] = await Promise.all([
      p.getTransaction(hash),
      p.getTransactionReceipt(hash),
    ]);
    if (!tx) {
      if (row.status === "unknown")
        throw new LocalizedError(
          "This RPC endpoint has no record of that transaction.",
          "이 RPC에 해당 거래가 없습니다.",
        );
      return { ...row, status: "pending" };
    }
    let expectedData: string;
    if (row.upgradeKeys) {
      expectedData = singleUpgradeData(row.upgradeKeys, BigInt(row.value!));
    } else if (row.kind === "topup") {
      if (
        !row.credentials ||
        row.credentials.slice(0, 4) !== "0x02" ||
        row.credentials.slice(-40) !== account.toLowerCase().slice(2)
      )
        throw new LocalizedError(
          "The saved top-up withdrawal credentials do not match.",
          "저장된 추가 예치 출금 자격이 일치하지 않습니다.",
        );
      expectedData = topUpData(row.source, row.credentials, row.amount);
    } else {
      const tail =
        row.kind === "upgrade"
          ? row.source
          : row.kind === "consolidate"
            ? row.target
            : toBeHex(row.kind === "exit" ? 0n : parseUnits(row.amount, 9), 8);
      expectedData = concat([row.source, tail]);
    }
    if (
      tx.chainId !== 1213n ||
      tx.from.toLowerCase() !== account.toLowerCase() ||
      tx.to?.toLowerCase() !==
        (row.upgradeKeys
          ? account
          : contractFor(row.kind, config.depositAddress).address
        ).toLowerCase() ||
      tx.data.toLowerCase() !== expectedData.toLowerCase() ||
      tx.value !==
        (row.kind === "topup"
          ? topUpAmount(row.amount) * 1_000_000_000n
          : row.upgradeKeys
            ? 0n
            : BigInt(row.value ?? row.fee!))
    )
      throw new LocalizedError(
        "The transaction account, public key, or amount does not match the request.",
        "거래의 계정·공개키·금액이 요청과 다릅니다.",
      );
    if (
      !r ||
      (await p.getBlock(r.blockNumber))?.hash !== r.blockHash ||
      (await r.confirmations()) < config.confirmations
    )
      return { ...row, hash, status: "pending" };
    if (row.upgradeKeys && r.status === 1)
      matchUpgradeLogs(account, row.upgradeKeys, [r]);
    if (row.kind === "topup" && r.status === 1) {
      const event = r.logs.find(
        (log) =>
          log.address.toLowerCase() === config.depositAddress.toLowerCase() &&
          log.topics[0] === depositABI.getEvent("DepositEvent")!.topicHash,
      );
      const args = event && depositABI.parseLog(event)?.args;
      if (
        !args ||
        args.pubkey.toLowerCase() !== row.source ||
        args.withdrawal_credentials.toLowerCase() !== row.credentials ||
        getBytes(args.amount).length !== 8 ||
        new DataView(getBytes(args.amount).buffer as ArrayBuffer).getBigUint64(
          0,
          true,
        ) !== topUpAmount(row.amount)
      )
        throw new LocalizedError(
          "The top-up deposit event does not match the request.",
          "추가 예치 이벤트가 요청과 일치하지 않습니다.",
        );
    }
    return { ...row, hash, status: r.status === 1 ? "included" : "reverted" };
  }
  async function checkRecords() {
    await work(async () => {
      await usingRpc(async (p) => {
        const batches = new Map<string, RecordItem[]>();
        for (const row of readHistory()) {
          if (row.status !== "pending" && row.status !== "unknown") continue;
          if (row.batchId) {
            const group = batches.get(row.batchId) ?? [];
            group.push(row);
            batches.set(row.batchId, group);
          } else if (row.hash)
            storeItem(row.id, await verifyRecord(p, row, row.hash));
        }
        for (const [id, rows] of batches) {
          const result = await checkUpgradeBatch(
            config,
            p,
            wallet!,
            account,
            id,
            rows.map((r) => r.source),
          );
          storeItems(
            rows.map((row) =>
              typeof result === "string"
                ? { ...row, status: result }
                : { ...row, status: "included", hash: result.get(row.source)! },
            ),
          );
        }
      });
      if (alive.current) await refresh();
    });
  }
  function recover(row: RecordItem) {
    void work(async () => {
      const result = await usingRpc((p) =>
        verifyRecord(p, row, recovery.hash.trim()),
      );
      storeItem(row.id, result);
      setRecovery({ id: "", hash: "" });
    });
  }
  return (
    <section className="actions-page">
      <div className="action-layout">
        <section className="window operation">
          <WindowBar>
            <h2>{t.heading}</h2>
          </WindowBar>
          <div className="window-body">
            <nav className="mode-bar" aria-label={t.taskMenu}>
              {(["upgrade", "topup", "partial", "consolidate"] as const).map(
                (k) => (
                  <button
                    key={k}
                    aria-pressed={k === "partial" ? isWithdrawal : kind === k}
                    disabled={busy}
                    onClick={() => changeKind(k)}
                  >
                    {k === "partial" ? t.withdraw : titles[k]}
                  </button>
                ),
              )}
            </nav>
            {isWithdrawal && (
              <div className="withdraw-options">
                {(["partial", "exit"] as const).map((k) => (
                  <label key={k}>
                    <input
                      type="radio"
                      name="withdraw-mode"
                      checked={kind === k}
                      disabled={busy}
                      onChange={() => changeKind(k)}
                    />
                    {titles[k]}
                  </label>
                ))}
              </div>
            )}
            <h3>{titles[kind]}</h3>
            <p className="action-description">{t.descriptions[kind]}</p>
            {error && (
              <div role="alert" className="alert error">
                {error[locale]}
              </div>
            )}
            <fieldset disabled={busy || !!review} className="action-fields">
              {isConsolidation && (
                <label>
                  {t.destination}
                  <select
                    aria-label={t.destination}
                    value={target}
                    onChange={(e) => {
                      setTarget(e.target.value);
                      setSources(sources.filter((k) => k !== e.target.value));
                      clearReview();
                    }}
                  >
                    <option value="">{t.chooseTarget}</option>
                    {targets.map((v) => (
                      <option key={v.key} value={v.key}>
                        #{v.index} · {short(v.key)} · {pops(v.balance)} POP
                      </option>
                    ))}
                  </select>
                </label>
              )}
              {isConsolidation || isUpgrade ? (
                <div className="source-list">
                  <strong>
                    {isUpgrade ? t.upgradeSelection(sources.length) : t.source}
                  </strong>
                  <button
                    type="button"
                    disabled={isUpgrade && !eligibleUpgrades.length}
                    onClick={() => {
                      setSources(
                        isUpgrade
                          ? eligibleUpgrades.map((v) => v.key)
                          : mine
                              .filter(
                                (v) =>
                                  v.active &&
                                  v.key !== target &&
                                  v.pending === 0n &&
                                  snap &&
                                  snap.epoch >= v.activated + snap.age,
                              )
                              .map((v) => v.key),
                      );
                      clearReview();
                    }}
                  >
                    {isUpgrade ? t.selectUpgrades : t.selectEligible}
                  </button>
                  {isUpgrade && sources.length > 0 && (
                    <button
                      type="button"
                      onClick={() => {
                        setSources([]);
                        clearReview();
                      }}
                    >
                      {t.clearSelection}
                    </button>
                  )}
                  {(isUpgrade
                    ? upgradeKeys
                    : mine.filter((v) => v.active && v.key !== target)
                  ).map((v) => (
                    <label key={v.key}>
                      <input
                        type="checkbox"
                        disabled={
                          isUpgrade &&
                          unavailable.has(v.key) &&
                          !sources.includes(v.key)
                        }
                        checked={sources.includes(v.key)}
                        onChange={(e) => {
                          setSources(
                            e.target.checked
                              ? [...sources, v.key]
                              : sources.filter((k) => k !== v.key),
                          );
                          clearReview();
                        }}
                      />{" "}
                      #{v.index} · {short(v.key)} · {pops(v.effective)} POP
                      {isUpgrade &&
                        unavailable.has(v.key) &&
                        ` · ${t.checkHistory}`}
                    </label>
                  ))}
                </div>
              ) : (
                <label>
                  {isTopUp ? t.topUpValidator : t.source}
                  <select
                    aria-label={isTopUp ? t.topUpValidator : t.source}
                    value={sources[0] || ""}
                    onChange={(e) => {
                      setSources(e.target.value ? [e.target.value] : []);
                      clearReview();
                    }}
                  >
                    <option value="">{t.chooseValidator}</option>
                    {(isTopUp ? targets : mine).map((v) => (
                      <option key={v.key} value={v.key}>
                        #{v.index} · {v.prefix} · {short(v.key)} ·{" "}
                        {pops(v.effective)} POP
                      </option>
                    ))}
                  </select>
                </label>
              )}
              {(kind === "partial" || isTopUp) && (
                <label>
                  {isTopUp ? t.topUpAmount : t.partialAmount}
                  <input
                    aria-label={isTopUp ? t.topUpAmount : t.partialAmount}
                    inputMode="decimal"
                    placeholder="0.000000000"
                    value={amount}
                    onChange={(e) => {
                      setAmount(e.target.value);
                      clearReview();
                    }}
                  />
                  {source && snap && (
                    <small>
                      {isTopUp
                        ? t.topUpHint(pops(source.balance))
                        : t.availableHint(pops(available(source, snap)))}
                    </small>
                  )}
                </label>
              )}
            </fieldset>
            {account && snap && !mine.length && <p>{t.noOwnedValidators}</p>}
            {isWithdrawal && snap && (
              <p className="action-description">
                {t.withdrawalTiming(snap.age, snap.delay)}
              </p>
            )}
            {!review && (
              <>
                <p role="status" className="action-hint">
                  {reason}
                </p>
                <button
                  className="primary"
                  disabled={!!reason || busy || loading}
                  onClick={preview}
                >
                  {t.review}
                </button>
              </>
            )}
            {review && (
              <section className="action-review">
                <h3>{t.reviewTitle}</h3>
                <p>
                  {titles[kind]} · {t.remaining(review.requests.length)}
                </p>
                <dl>
                  <dt>
                    {isUpgrade
                      ? t.upgradeSelection(review.requests.length)
                      : isTopUp
                        ? t.depositKey
                        : t.sourceKey}
                  </dt>
                  <dd>
                    {isUpgrade && review.requests.length > 1 ? (
                      <ul className="review-keys">
                        {review.requests.map((r) => (
                          <li key={r.source}>{r.source}</li>
                        ))}
                      </ul>
                    ) : (
                      review.requests[0].source
                    )}
                  </dd>
                  {isConsolidation && (
                    <>
                      <dt>{t.targetKey}</dt>
                      <dd>{target}</dd>
                    </>
                  )}
                  <dt>{t.withdrawalWallet}</dt>
                  <dd>{account}</dd>
                  {isWithdrawal && (
                    <>
                      <dt>{t.withdrawAmount}</dt>
                      <dd>
                        {kind === "exit" ? t.fullBalance : amount + " POP"}
                      </dd>
                    </>
                  )}
                  <dt>{isTopUp ? t.depositContract : t.requestContract}</dt>
                  <dd>{contract.address}</dd>
                  {review.delivery === "single" && review.delegate && (
                    <>
                      <dt>{t.walletRecipient}</dt>
                      <dd>{account}</dd>
                    </>
                  )}
                  <dt>{isUpgrade ? t.perRequestFee : t.transactionValue}</dt>
                  <dd>
                    {isTopUp
                      ? t.topUpValue(amount)
                      : t.requestFee(review.value)}
                  </dd>
                  {isUpgrade && review.requests.length > 1 && (
                    <>
                      <dt>{t.totalRequestFees}</dt>
                      <dd>
                        {t.requestFee(
                          review.value * BigInt(review.requests.length),
                        )}
                      </dd>
                    </>
                  )}
                </dl>
                {isUpgrade && review.requests.length > 1 && (
                  <fieldset className="upgrade-delivery" disabled={busy}>
                    <legend>{t.signingMethod}</legend>
                    {(["single", "wallet", "individual"] as const)
                      .filter((mode) => mode !== "wallet" || review.atomic)
                      .map((mode) => (
                        <label key={mode}>
                          <input
                            type="radio"
                            name="upgrade-delivery"
                            value={mode}
                            checked={review.delivery === mode}
                            onChange={() => {
                              setReview({ ...review, delivery: mode });
                              setAck(false);
                            }}
                          />
                          {mode === "single"
                            ? t.singleTx
                            : mode === "wallet"
                              ? t.walletBatch
                              : t.individual}
                        </label>
                      ))}
                    <p>
                      {review.delivery === "single"
                        ? review.delegate
                          ? t.singleAvailable
                          : t.singleUnavailable
                        : review.delivery === "wallet"
                          ? t.atomicReview
                          : t.sequentialReview}
                    </p>
                  </fieldset>
                )}
                <label className="ack">
                  <input
                    type="checkbox"
                    checked={ack}
                    disabled={
                      busy || (review.delivery === "single" && !review.delegate)
                    }
                    onChange={(e) => setAck(e.target.checked)}
                  />
                  {kind === "exit"
                    ? t.confirmExit
                    : isTopUp
                      ? t.confirmTopUp
                      : t.confirmRequest}
                </label>
                <div className="modal-actions">
                  <button disabled={busy} onClick={clearReview}>
                    {t.cancel}
                  </button>
                  <button
                    className="primary"
                    disabled={
                      !ack ||
                      busy ||
                      (review.delivery === "single" && !review.delegate)
                    }
                    onClick={submit}
                  >
                    {busy ? t.awaitingWallet : t.sign}
                  </button>
                </div>
              </section>
            )}
          </div>
        </section>
        <aside className="window action-summary">
          <WindowBar>
            <h2>{t.networkState}</h2>
          </WindowBar>
          <div className="window-body">
            <dl>
              <dt>{t.withdrawalWallet}</dt>
              <dd>{account || t.disconnected}</dd>
              <dt>{t.walletValidators}</dt>
              <dd>{account && snap ? t.validatorCount(mine.length) : "—"}</dd>
              <dt>{t.currentEpoch}</dt>
              <dd>{snap ? String(snap.epoch) : "—"}</dd>
              <dt>{t.totalBalance}</dt>
              <dd>{snap ? pops(snap.activeBalance) + " POP" : "—"}</dd>
              <dt>{t.churnLimit}</dt>
              <dd>{snap ? pops(snap.churn) + " POP" : "—"}</dd>
            </dl>
            <button disabled={!account || busy || loading} onClick={refresh}>
              {loading ? t.refreshing : t.refresh}
            </button>
          </div>
        </aside>
      </div>
      {history.length > 0 && (
        <section className="window action-history">
          <WindowBar>
            <h2>{t.history}</h2>
          </WindowBar>
          <div className="window-body">
            <button disabled={busy || loading} onClick={checkRecords}>
              {t.checkStatus}
            </button>
            <p>{t.historyHint}</p>
            {history.map((h) => (
              <p key={h.id}>
                <strong>
                  {h.upgradeKeys
                    ? t.groupSize(h.upgradeKeys.length)
                    : `#${h.index}`}{" "}
                  · {titles[h.kind]}
                  {h.kind === "topup" && " · " + h.amount + " POP"}
                </strong>{" "}
                · {t.statuses[h.status]}
                <br />
                <code>
                  {h.hash || (h.batchId && `${t.batchId} ${h.batchId}`)}
                </code>
                {(h.status === "unknown" ||
                  (h.batchId && h.status === "pending")) && (
                  <span className="request-recovery">
                    <input
                      aria-label={t.walletHash}
                      placeholder="0x…"
                      value={recovery.id === h.id ? recovery.hash : ""}
                      onChange={(e) =>
                        setRecovery({ id: h.id, hash: e.target.value })
                      }
                    />
                    <button
                      disabled={
                        busy || recovery.id !== h.id || !recovery.hash.trim()
                      }
                      onClick={() => recover(h)}
                    >
                      {t.checkHash}
                    </button>
                    {h.status === "unknown" && (
                      <button
                        disabled={busy}
                        onClick={() => {
                          if (window.confirm(t.confirmNotSent)) storeItem(h.id);
                        }}
                      >
                        {t.clearRecord}
                      </button>
                    )}
                  </span>
                )}
              </p>
            ))}
          </div>
        </section>
      )}
    </section>
  );
}
