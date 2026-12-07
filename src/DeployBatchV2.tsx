import { useCallback, useEffect, useRef, useState } from "react";
import { getAddress, toQuantity } from "ethers";
import { WindowBar } from "./StakingLayout";
import { errorText } from "./i18n/locale";
import { CHAIN_ID } from "./lib/config";
import { checkWallet, walletRpc, pop, type Wallet } from "./lib/network";
import {
  deploymentArtifact,
  deploymentConfig,
  deploymentStorageKey,
  loadDeployment,
  prepareDeployment,
  saveDeployment,
  sendDeployment,
  verifyDeployment,
  type DeploymentIntent,
  type DeploymentQuote,
  type VerifiedDeployment,
} from "./lib/deployV2";

type Injected = Wallet & { isMetaMask?: boolean; providers?: Injected[] };
type Choice = { id: string; name: string; provider: Wallet };

function download(value: unknown, filename: string) {
  const url = URL.createObjectURL(
    new Blob([JSON.stringify(value, null, 2) + "\n"], {
      type: "application/json",
    }),
  );
  const a = document.createElement("a");
  a.href = url;
  a.download = filename;
  a.click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

export function DeployBatchV2() {
  const [choices, setChoices] = useState<Choice[]>([]);
  const [selection, setSelection] = useState("");
  const wallet = (choices.find((c) => c.id === selection) ?? choices[0])
    ?.provider;
  const [account, setAccount] = useState("");
  const [quote, setQuote] = useState<DeploymentQuote | null>(null);
  const [record, setRecord] = useState<DeploymentIntent | null>(null);
  const [verified, setVerified] = useState<VerifiedDeployment | null>(null);
  const [recovery, setRecovery] = useState("");
  const [confirmations, setConfirmations] = useState(0);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const generation = useRef(0),
    working = useRef(false);

  useEffect(() => {
    const add = (choice: Choice) =>
      setChoices((old) =>
        old.some((c) => c.provider === choice.provider)
          ? old
          : [...old, choice],
      );
    const announce = (event: Event) => {
      const detail = (event as CustomEvent).detail;
      if (
        !detail?.provider?.request ||
        !/^io\.metamask(?:\.|$)/.test(detail?.info?.rdns ?? "")
      )
        return;
      add({
        id: detail.info.uuid,
        name: detail.info.name || "MetaMask",
        provider: detail.provider,
      });
    };
    window.addEventListener("eip6963:announceProvider", announce);
    window.dispatchEvent(new Event("eip6963:requestProvider"));
    const legacy = window.ethereum as Injected | undefined;
    for (const p of legacy?.providers ?? (legacy ? [legacy] : []))
      if (p.isMetaMask)
        add({ id: "legacy-metamask", name: "MetaMask", provider: p });
    return () =>
      window.removeEventListener("eip6963:announceProvider", announce);
  }, []);

  const restore = useCallback((a: string) => {
    setAccount(a);
    setQuote(null);
    setVerified(null);
    setRecovery("");
    setConfirmations(0);
    const saved = loadDeployment(a);
    setRecord(saved);
    setNotice(
      saved
        ? "저장된 배포 기록을 복구했습니다. 거래 상태를 확인하세요."
        : "지갑이 연결되었습니다. 배포 내용을 검토하세요.",
    );
  }, []);

  useEffect(() => {
    generation.current++;
    const current = generation.current;
    setAccount("");
    setQuote(null);
    setRecord(null);
    setVerified(null);
    setError("");
    setNotice("");
    if (!wallet) return;
    const changed = () => {
      generation.current++;
      setAccount("");
      setQuote(null);
      setRecord(null);
      setVerified(null);
      setNotice(
        "MetaMask 계정 또는 네트워크가 변경되었습니다. 다시 연결하세요.",
      );
    };
    wallet.on?.("accountsChanged", changed);
    wallet.on?.("chainChanged", changed);
    wallet.on?.("disconnect", changed);
    Promise.all([
      wallet.request({ method: "eth_accounts" }),
      wallet.request({ method: "eth_chainId" }),
    ])
      .then(([accounts, id]) => {
        if (
          generation.current === current &&
          accounts[0] &&
          BigInt(id) === BigInt(CHAIN_ID)
        ) {
          try {
            restore(getAddress(accounts[0]));
          } catch (e) {
            setError(errorText(e).ko);
          }
        }
      })
      .catch(() => {});
    return () => {
      generation.current++;
      wallet.removeListener?.("accountsChanged", changed);
      wallet.removeListener?.("chainChanged", changed);
      wallet.removeListener?.("disconnect", changed);
    };
  }, [wallet, restore]);

  useEffect(() => {
    const storage = (e: StorageEvent) => {
      if (account && (!e.key || e.key === deploymentStorageKey(account))) {
        generation.current++;
        setQuote(null);
        setVerified(null);
        try {
          setRecord(loadDeployment(account));
          setNotice("다른 탭의 배포 기록을 반영했습니다.");
        } catch (e) {
          setError(errorText(e).ko);
        }
      }
    };
    window.addEventListener("storage", storage);
    return () => window.removeEventListener("storage", storage);
  }, [account]);

  async function action(fn: () => Promise<void>) {
    if (working.current) return;
    working.current = true;
    setBusy(true);
    setError("");
    try {
      await fn();
    } catch (e) {
      setError(errorText(e).ko);
    } finally {
      working.current = false;
      setBusy(false);
    }
  }

  async function connect() {
    await action(async () => {
      if (!wallet)
        throw new Error(
          "MetaMask 확장 프로그램을 설치하고 페이지를 새로고침하세요.",
        );
      await wallet.request({ method: "eth_requestAccounts" });
      if (
        BigInt(await wallet.request({ method: "eth_chainId" })) !==
        BigInt(CHAIN_ID)
      ) {
        try {
          await wallet.request({
            method: "wallet_switchEthereumChain",
            params: [{ chainId: toQuantity(CHAIN_ID) }],
          });
        } catch (e) {
          if ((e as { code?: number }).code !== 4902) throw e;
          await wallet.request({
            method: "wallet_addEthereumChain",
            params: [
              {
                chainId: toQuantity(CHAIN_ID),
                chainName: "Popcateum",
                nativeCurrency: { name: "POP", symbol: "POP", decimals: 18 },
                rpcUrls: ["https://dataseed.popcateum.org"],
              },
            ],
          });
          await wallet.request({
            method: "wallet_switchEthereumChain",
            params: [{ chainId: toQuantity(CHAIN_ID) }],
          });
        }
      }
      const accounts = await wallet.request({ method: "eth_accounts" });
      if (!accounts[0]) throw new Error("MetaMask에서 배포 계정을 선택하세요.");
      const a = getAddress(accounts[0]);
      await checkWallet(wallet, a, deploymentConfig);
      restore(a);
    });
  }

  async function review() {
    await action(async () => {
      if (!wallet || !account) return;
      setQuote(null);
      setVerified(null);
      const saved = loadDeployment(account);
      if (saved) {
        setRecord(saved);
        throw new Error("기존 배포 기록을 먼저 확인하세요.");
      }
      const current = generation.current,
        p = walletRpc(wallet);
      try {
        await checkWallet(wallet, account, deploymentConfig);
        const next = await prepareDeployment(p, account);
        if (current !== generation.current)
          throw new Error("지갑 연결이 변경되었습니다. 다시 검토하세요.");
        setQuote(next);
        setNotice(
          "메인넷과 표준 예치 계약을 확인했습니다. 아래 배포 내용을 검토하세요.",
        );
      } finally {
        p.destroy();
      }
    });
  }

  async function send() {
    await action(async () => {
      if (!wallet || !quote) return;
      if (!navigator.locks)
        throw new Error(
          "최신 브라우저에서 localhost 또는 127.0.0.1 주소로 접속하세요.",
        );
      const current = generation.current;
      await navigator.locks.request(
        deploymentStorageKey(quote.account),
        { ifAvailable: true },
        async (lock) => {
          if (!lock)
            throw new Error("다른 탭에서 이 계정의 배포를 진행 중입니다.");
          const p = walletRpc(wallet);
          try {
            setNotice(
              "전송 조건을 다시 확인한 뒤 MetaMask에서 배포 승인을 요청합니다.",
            );
            await sendDeployment(
              p,
              wallet,
              quote,
              () => current === generation.current,
              (next) => {
                if (current === generation.current) {
                  setRecord(next);
                  setQuote(null);
                }
              },
            );
            if (current === generation.current)
              setNotice(
                "거래를 전송했습니다. 3개 블록 확인 후 배포 코드를 검증합니다.",
              );
          } finally {
            p.destroy();
          }
        },
      );
    });
  }

  const check = useCallback(async () => {
    if (!wallet || !account) return;
    await action(async () => {
      const saved = loadDeployment(account);
      if (!saved) throw new Error("확인할 배포 기록이 없습니다.");
      const candidate = { ...saved, hash: saved.hash ?? recovery.trim() };
      const current = generation.current,
        p = walletRpc(wallet);
      try {
        await checkWallet(wallet, account, deploymentConfig);
        const result = await verifyDeployment(p, candidate);
        if (current !== generation.current) return;
        setConfirmations(result.confirmations);
        if (result.matched) {
          const next: DeploymentIntent = { ...candidate, state: result.state };
          saveDeployment(next);
          setRecord(next);
        }
        setVerified(result.state === "verified" ? result : null);
        setNotice(
          result.state === "verified"
            ? "배포 주소와 런타임 검증이 완료되었습니다."
            : result.state === "reverted"
              ? "배포 거래가 실패했습니다. 가스비는 소비될 수 있습니다."
              : result.matched
                ? `블록 확인 중: ${result.confirmations} / 3`
                : "아직 RPC에서 거래를 찾지 못했습니다. MetaMask의 거래 해시를 확인하세요.",
        );
      } finally {
        p.destroy();
      }
    });
  }, [wallet, account, recovery]);

  useEffect(() => {
    if (
      !record?.hash ||
      record.state !== "pending" ||
      busy ||
      error ||
      !account
    )
      return;
    const timer = setTimeout(() => {
      void check();
    }, 4000);
    return () => clearTimeout(timer);
  }, [record, busy, error, account, check]);

  async function clearFailed() {
    await action(async () => {
      if (!wallet || !account) return;
      await navigator.locks.request(
        deploymentStorageKey(account),
        { ifAvailable: true },
        async (lock) => {
          if (!lock) throw new Error("다른 탭에서 배포를 진행 중입니다.");
          const saved = loadDeployment(account),
            p = walletRpc(wallet);
          try {
            if (
              !saved ||
              (await verifyDeployment(p, saved)).state !== "reverted"
            )
              throw new Error("실패가 확정된 배포 기록만 해제할 수 있습니다.");
            localStorage.removeItem(deploymentStorageKey(account));
            setRecord(null);
            setQuote(null);
            setNotice("실패한 배포 기록을 해제했습니다. 새 배포를 검토하세요.");
          } finally {
            p.destroy();
          }
        },
      );
    });
  }

  return (
    <div className="deploy-page">
      <header className="deploy-header">
        <a href="./">POPCATEUM</a>
        <span className="deploy-tag">LOCAL DEPLOY</span>
      </header>
      <section className="deploy-intro">
        <p className="eyebrow">Popcateum Mainnet · Chain 1213</p>
        <h1>BatchDepositV2 배포</h1>
        <p>
          MetaMask로 계약을 배포하고, 예치 페이지에 적용할 설정 파일을 받으세요.
        </p>
      </section>
      <ol className="deploy-steps">
        <li>
          <b>1</b> MetaMask 연결
        </li>
        <li>
          <b>2</b> 배포 검토와 승인
        </li>
        <li>
          <b>3</b> 결과 확인과 설정 저장
        </li>
      </ol>
      <div className="deploy-grid">
        <section className="window">
          <WindowBar>
            <h2>배포할 계약</h2>
          </WindowBar>
          <div className="window-body deploy-body">
            <dl className="deploy-details">
              <div>
                <dt>계약</dt>
                <dd>BatchDepositV2</dd>
              </div>
              <div>
                <dt>지원 예치</dt>
                <dd>검증자 최대 100개 · 복리형 각각 32~2,048 POP</dd>
              </div>
              <div>
                <dt>기존 표준 예치 계약</dt>
                <dd>
                  <code>{deploymentConfig.depositAddress}</code>
                </dd>
              </div>
              <div>
                <dt>배포 송금액</dt>
                <dd>
                  <strong>0 POP</strong> · 가스비만 지불
                </dd>
              </div>
            </dl>
            <p className="deploy-hint">
              예치금은 배포 후 예치 페이지에서 전송합니다.
            </p>
            <details>
              <summary>빌드 정보</summary>
              <p>컴파일러 {deploymentArtifact.compiler}</p>
              <p>
                소스 SHA-256 <code>{deploymentArtifact.sourceSHA256}</code>
              </p>
            </details>
          </div>
        </section>
        <section className="window">
          <WindowBar>
            <h2>MetaMask</h2>
          </WindowBar>
          <div className="window-body deploy-body">
            {choices.length > 1 && (
              <label>
                지갑 선택
                <select
                  disabled={busy}
                  value={selection || choices[0]?.id}
                  onChange={(e) => setSelection(e.target.value)}
                >
                  {choices.map((c) => (
                    <option key={c.id} value={c.id}>
                      {c.name}
                    </option>
                  ))}
                </select>
              </label>
            )}
            {account ? (
              <>
                <p className="deploy-hint">연결된 배포 계정</p>
                <code className="deploy-account">{account}</code>
              </>
            ) : (
              <p>브라우저의 MetaMask 확장 프로그램을 연결하세요.</p>
            )}
            <button disabled={busy} onClick={connect}>
              {account ? "MetaMask 다시 연결" : "MetaMask 연결"}
            </button>
            {!choices.length && (
              <p className="deploy-hint">
                MetaMask를 찾지 못했습니다. 확장 프로그램을 켠 뒤
                새로고침하세요.
              </p>
            )}
          </div>
        </section>
      </div>
      {error && (
        <div className="alert error" role="alert">
          {error}
        </div>
      )}
      {notice && (
        <p className="deploy-notice" role="status">
          {notice}
        </p>
      )}
      {!record && (
        <section className="window deploy-review">
          <WindowBar>
            <h2>배포 검토</h2>
          </WindowBar>
          <div className="window-body deploy-body">
            {quote ? (
              <>
                <dl className="deploy-details">
                  <div>
                    <dt>배포 계정</dt>
                    <dd>
                      <code>{quote.account}</code>
                    </dd>
                  </div>
                  <div>
                    <dt>예상 계약 주소</dt>
                    <dd>
                      <code>{quote.address}</code>
                    </dd>
                  </div>
                  <div>
                    <dt>최대 가스비</dt>
                    <dd>{pop(quote.fee)} POP</dd>
                  </div>
                  <div>
                    <dt>지갑 잔액</dt>
                    <dd>{pop(quote.balance)} POP</dd>
                  </div>
                </dl>
                <p className="deploy-hint">
                  수수료나 계정이 바뀌면 다시 검토합니다. MetaMask의 승인 창에서
                  최종 내용을 확인하세요.
                </p>
              </>
            ) : (
              <p>
                메인넷 이력과 표준 예치 계약을 확인하고 배포 가스비를
                계산합니다.
              </p>
            )}
            <div className="deploy-buttons">
              <button disabled={busy || !account} onClick={review}>
                {quote ? "다시 계산" : "배포 내용 확인"}
              </button>
              {quote && (
                <button className="primary" disabled={busy} onClick={send}>
                  MetaMask에서 배포 승인
                </button>
              )}
            </div>
          </div>
        </section>
      )}
      {record && (
        <section className="window deploy-result">
          <WindowBar>
            <h2>
              {verified
                ? "배포 완료"
                : record.state === "reverted"
                  ? "배포 실패"
                  : "배포 거래 확인"}
            </h2>
          </WindowBar>
          <div className="window-body deploy-body">
            {record.hash ? (
              <>
                <p>배포 거래 해시</p>
                <code className="deploy-account">{record.hash}</code>
                <p>확인 블록 {confirmations} / 3</p>
              </>
            ) : (
              <>
                <p>
                  아직 거래 해시를 받지 못했습니다. MetaMask 활동 기록의 배포
                  거래 해시로 확인하세요. 확인 전에는 추가 배포를 진행하지
                  않습니다.
                </p>
                <label>
                  배포 거래 해시
                  <input
                    value={recovery}
                    onChange={(e) => setRecovery(e.target.value)}
                    placeholder="0x…"
                    autoComplete="off"
                    spellCheck={false}
                  />
                </label>
              </>
            )}
            <div className="deploy-buttons">
              <button
                disabled={
                  busy || !account || (!record.hash && !recovery.trim())
                }
                onClick={check}
              >
                배포 상태 확인
              </button>
              <button
                onClick={() =>
                  download(record, "batch-v2-deployment-record.json")
                }
              >
                거래 기록 저장
              </button>
              {record.state === "reverted" && (
                <button disabled={busy} onClick={clearFailed}>
                  실패 기록 해제
                </button>
              )}
            </div>
            {verified && (
              <div className="deploy-success">
                <h3>검증된 계약 주소</h3>
                <code className="deploy-account">
                  {verified.manifest.batch_contract_address}
                </code>
                <p>3개 이상의 블록 확인과 계약 코드 검증을 완료했습니다.</p>
                <div className="deploy-buttons">
                  <button
                    className="primary"
                    onClick={() => download(verified.manifest, "batch-v2.json")}
                  >
                    배포 manifest 다운로드
                  </button>
                  <button
                    onClick={() => download(verified.network, "network.json")}
                  >
                    network.json 다운로드
                  </button>
                </div>
                <p>
                  받은 <code>network.json</code>을{" "}
                  <code>deposit-page/public/network.json</code>에 적용한 뒤
                  사이트를 빌드·게시하세요.
                </p>
                <p className="deploy-hint">
                  기존 설정을 유지하며 적용하려면 받은 manifest 경로로 아래
                  명령을 실행하세요.
                </p>
                <pre>
                  npm run config -- --network popstar --batch-v2
                  ~/Downloads/batch-v2.json
                </pre>
              </div>
            )}
          </div>
        </section>
      )}
      <footer className="deploy-footer">
        <a href="./">예치 페이지로 돌아가기</a>
        <span>지갑의 서명은 MetaMask에서 처리합니다.</span>
      </footer>
    </div>
  );
}
