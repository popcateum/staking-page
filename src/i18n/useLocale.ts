import { useLayoutEffect, useSyncExternalStore } from "react";
import { preferredLanguageTag, type Locale } from "./locale";

function subscribe(notify: () => void) {
  window.addEventListener("languagechange", notify);
  return () => window.removeEventListener("languagechange", notify);
}

function browserLanguageTag() {
  return preferredLanguageTag(navigator.languages ?? [], navigator.language);
}

export function useLocale(): { locale: Locale; languageTag: string } {
  const languageTag = useSyncExternalStore(subscribe, browserLanguageTag);
  const locale = languageTag.toLowerCase().startsWith("ko") ? "ko" : "en";
  useLayoutEffect(() => {
    document.documentElement.lang = locale;
    document.title =
      locale === "ko"
        ? "Popcateum · 검증자 스테이킹"
        : "Popcateum · Validator Staking";
    document
      .querySelector('meta[name="description"]')
      ?.setAttribute(
        "content",
        locale === "ko"
          ? "Popcateum 검증자 예치, 복리형 전환, 출금 및 통합"
          : "Deposit POP, switch to compounding, withdraw funds, and consolidate Popcateum validators.",
      );
  }, [locale]);
  return { locale, languageTag };
}
