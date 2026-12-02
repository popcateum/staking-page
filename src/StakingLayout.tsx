import type { ReactNode } from "react";
import type { Locale } from "./i18n/locale";
import type { NetworkConfig } from "./lib/config";

export function WindowBar({ children }: { children: ReactNode }) {
  return (
    <div className="window-bar">
      <span className="window-icon" aria-hidden="true" />
      {children}
      <span className="window-grip" aria-hidden="true" />
    </div>
  );
}

export function StakingHero({
  actionsPage,
  config,
  locale,
}: {
  actionsPage: boolean;
  config: NetworkConfig | null;
  locale: Locale;
}) {
  const korean = locale === "ko";
  return (
    <section className="hero page-width">
      <div className="hero-copy">
        {config && (
          <p className="network-line">
            <span className="chain-id">
              {korean ? "체인" : "CHAIN"} {config.chainId}
            </span>
            <span>{config.chainName}</span>
          </p>
        )}
        <h1>
          <span>{korean ? "검증자" : "Validator"}</span>{" "}
          <span>
            {actionsPage
              ? korean
                ? "관리"
                : "Actions"
              : korean
                ? "예치"
                : "Deposit"}
          </span>
        </h1>
      </div>
      <p className="intro">
        {actionsPage ? (
          korean ? (
            "출금 지갑으로 검증자의 예치 방식과 잔액을 관리합니다."
          ) : (
            "Use your withdrawal wallet to manage validator balances and withdrawal credentials."
          )
        ) : korean ? (
          <>
            하나의 지갑에서 여러 검증자에게 <strong>32 POP</strong>씩 한 번에
            예치하세요.
          </>
        ) : (
          <>
            Deposit <strong>32 POP</strong> per validator in one transaction
            from your wallet.
          </>
        )}
      </p>
      <div className="mascot-scene" aria-hidden="true">
        <span className="spark spark-mint" />
        <div className="mascot-window">
          <WindowBar>
            <span className="logo-filename">popcateum.png</span>
          </WindowBar>
          <div className="mascot-canvas">
            <img
              className="logo-closed"
              src="/arcade/popcateum-closed.png"
              width="304"
              height="399"
              alt=""
            />
            <img
              className="logo-open"
              src="/arcade/popcateum.png"
              width="304"
              height="399"
              alt=""
            />
          </div>
        </div>
        <span className="spark spark-pink" />
        <span className="pixel-pointer" />
      </div>
    </section>
  );
}
