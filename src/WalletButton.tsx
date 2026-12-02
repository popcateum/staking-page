import { useEffect, useId, useRef, useState } from "react";
import { short } from "./lib/config";

export function WalletButton({
  account,
  disabled,
  onConnect,
  onDisconnect,
}: {
  account: string;
  disabled: boolean;
  onConnect: () => void;
  onDisconnect: () => void;
}) {
  const [open, setOpen] = useState(false);
  const menuId = useId();
  const containerRef = useRef<HTMLDivElement>(null);
  const buttonRef = useRef<HTMLButtonElement>(null);
  const disconnectRef = useRef<HTMLButtonElement>(null);

  useEffect(() => {
    if (!open) return;
    disconnectRef.current?.focus();
    const dismissOutside = (event: Event) => {
      if (!containerRef.current?.contains(event.target as Node)) setOpen(false);
    };
    const dismissEscape = (event: KeyboardEvent) => {
      if (event.key !== "Escape") return;
      event.preventDefault();
      setOpen(false);
      buttonRef.current?.focus();
    };
    document.addEventListener("pointerdown", dismissOutside);
    document.addEventListener("focusin", dismissOutside);
    document.addEventListener("keydown", dismissEscape);
    return () => {
      document.removeEventListener("pointerdown", dismissOutside);
      document.removeEventListener("focusin", dismissOutside);
      document.removeEventListener("keydown", dismissEscape);
    };
  }, [open]);

  useEffect(() => {
    setOpen(false);
  }, [account, disabled]);

  return (
    <div className="wallet-control" ref={containerRef}>
      <button
        ref={buttonRef}
        className="wallet"
        disabled={disabled}
        onClick={() => (account ? setOpen(!open) : onConnect())}
        title={account || undefined}
        aria-expanded={account ? open : undefined}
        aria-controls={account && open ? menuId : undefined}
      >
        <span className="wallet-icon" aria-hidden="true" />
        {account ? short(account, 4) : "Connect wallet"}
        {account && <span className="wallet-chevron" aria-hidden="true" />}
      </button>
      {account && open && (
        <div
          id={menuId}
          className="wallet-menu"
          role="group"
          aria-label="Wallet actions"
        >
          <button
            ref={disconnectRef}
            disabled={disabled}
            onClick={() => {
              setOpen(false);
              onDisconnect();
              buttonRef.current?.focus();
            }}
          >
            Disconnect
          </button>
        </div>
      )}
    </div>
  );
}
