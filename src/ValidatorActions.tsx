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
  parseUnits,
  toBeHex,
  type JsonRpcApiProvider,
} from "ethers";
import { short, type NetworkConfig } from "./lib/config";
import { WindowBar } from "./StakingLayout";
import { depositABI, walletRpc, type Wallet } from "./lib/network";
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
type Draft = { requests: RequestInput[]; value: bigint };
type RecordItem = {
  id: string;
  hash: string;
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
  const [recovery, setRecovery] = useState("");

  const alive = useRef(false),
    locked = useRef(false),
    seq = useRef(0);
  useEffect(() => {
    alive.current = true;
    return () => {
      alive.current = false;
      seq.current++;
    };
  }, []);
  function clearReview() {
    setReview(undefined);
    setAck(false);
    setError(null);
  }
  function storeItem(id: string, item?: RecordItem) {
    const rows = readHistory().filter((r) => r.id !== id);
    if (item) rows.unshift(item);
    localStorage.setItem(key, JSON.stringify(rows));
    if (alive.current) setHistory(rows);
  }
  function ensureNoPending(keys: string[]) {
    if (
      readHistory().some(
        (r) =>
          keys.includes(r.source) &&
          (r.status === "pending" || r.status === "unknown"),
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
    try {
      const data = await usingRpc((p) => loadSnapshot(config, p));
      if (!alive.current || n !== seq.current) return;
      setSnap(data);
    } catch (e) {
      if (alive.current && n === seq.current) {
        setError(errorText(e));
        setSnap(undefined);
      }
    } finally {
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
  const contract = contractFor(kind, config.depositAddress);
  const inputs = sources.map((source) => ({ source, kind, target, amount }));
  function blocked() {
    if (!snap || !account) return t.connectHint;
    if (isConsolidation && snap.churn <= snap.min)
      return t.churnHint(pops(snap.churn), pops(snap.min));
    if (isTopUp && !targets.length) return t.noCompounding;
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
        for (const input of inputs) buildRequest(state, account, input);
        const value = await quoteValue(config, p, inputs[0]);
        return { state, value };
      });
      if (alive.current) {
        setSnap(draft.state);
        setReview({ value: draft.value, requests: inputs });
        setAck(false);
      }
    });
  }
  async function submit() {
    if (!wallet || !review || !ack) return;
    const [input, ...rest] = review.requests;
    await work(async () => {
      const id = Array.from(crypto.getRandomValues(new Uint32Array(4))).join(
        "-",
      );
      const item: RecordItem = {
        id,
        hash: "",
        value: String(review.value),
        credentials: isTopUp ? source?.credentials : undefined,
        kind: input.kind,
        source: input.source,
        index: snap!.validators.find((v) => v.key === input.source)!.index,
        target: input.target,
        amount: input.amount,
        status: "unknown",
      };
      let requested = false;
      try {
        const hash = await usingRpc((p) =>
          sendAction(
            config,
            p,
            wallet,
            account,
            input,
            review.value,
            () => alive.current,
            () => {
              ensureNoPending([input.source]);
              storeItem(id, item);
              requested = true;
            },
          ),
        );
        storeItem(id, { ...item, hash, status: "pending" });
      } catch (err) {
        if (requested && (err as { code?: number })?.code === 4001)
          storeItem(id);
        throw err;
      }
      if (!alive.current) return;
      setSources(rest.map((r) => r.source));
      setAck(false);
      setReview(rest.length ? { ...review, requests: rest } : undefined);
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
    if (row.kind === "topup") {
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
        contractFor(row.kind, config.depositAddress).address.toLowerCase() ||
      tx.data.toLowerCase() !== expectedData.toLowerCase() ||
      tx.value !==
        (row.kind === "topup"
          ? topUpAmount(row.amount) * 1_000_000_000n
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
        for (const row of readHistory().filter(
          (r) => r.hash && r.status === "pending",
        ))
          storeItem(row.id, await verifyRecord(p, row, row.hash));
      });
      if (alive.current) await refresh();
    });
  }
  function recover(row: RecordItem) {
    void work(async () => {
      const result = await usingRpc((p) =>
        verifyRecord(p, row, recovery.trim()),
      );
      storeItem(row.id, result);
      setRecovery("");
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
              {isConsolidation ? (
                <div className="source-list">
                  <strong>{t.source}</strong>
                  <button
                    type="button"
                    onClick={() => {
                      setSources(
                        mine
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
                    {t.selectEligible}
                  </button>
                  {mine
                    .filter((v) => v.active && v.key !== target)
                    .map((v) => (
                      <label key={v.key}>
                        <input
                          type="checkbox"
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
                  <dt>{isTopUp ? t.depositKey : t.sourceKey}</dt>
                  <dd>{review.requests[0].source}</dd>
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
                  <dt>{t.transactionValue}</dt>
                  <dd>
                    {isTopUp
                      ? t.topUpValue(amount)
                      : t.requestFee(review.value)}
                  </dd>
                </dl>
                <label className="ack">
                  <input
                    type="checkbox"
                    checked={ack}
                    disabled={busy}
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
                    disabled={!ack || busy}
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
                  #{h.index} · {titles[h.kind]}
                  {h.kind === "topup" && " · " + h.amount + " POP"}
                </strong>{" "}
                · {t.statuses[h.status]}
                <br />
                <code>{h.hash}</code>
                {h.status === "unknown" && (
                  <span className="request-recovery">
                    <input
                      aria-label={t.walletHash}
                      placeholder="0x…"
                      value={recovery}
                      onChange={(e) => setRecovery(e.target.value)}
                    />
                    <button disabled={busy} onClick={() => recover(h)}>
                      {t.checkHash}
                    </button>
                    <button
                      disabled={busy}
                      onClick={() => {
                        if (window.confirm(t.confirmNotSent)) storeItem(h.id);
                      }}
                    >
                      {t.clearRecord}
                    </button>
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
