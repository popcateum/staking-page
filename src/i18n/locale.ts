export type Locale = "en" | "ko";
export type LocalizedText = Record<Locale, string>;

export function preferredLanguageTag(
  languages: readonly string[],
  language?: string,
): string {
  for (const tag of [...languages, language ?? ""]) {
    const base = tag.toLowerCase().split("-")[0];
    if (base === "en" || base === "ko") return tag;
  }
  return "en";
}

export function localized(en: string, ko: string): LocalizedText {
  return { en, ko };
}

export function formatTimestamp(value: string, languageTag: string): string {
  const date = new Date(value);
  return Number.isNaN(date.getTime())
    ? value
    : date.toLocaleString(languageTag);
}

export class LocalizedError extends Error {
  readonly text: LocalizedText;

  constructor(en: string, ko: string) {
    super(ko);
    this.text = localized(en, ko);
  }
}

function walletRpcFetchFailed(value: unknown): boolean {
  const rpc = value as {
    code?: unknown;
    message?: unknown;
    data?: { cause?: { message?: unknown } };
  } | null;
  return (
    rpc?.code === -32603 &&
    (rpc.message === "Failed to fetch" ||
      rpc.data?.cause?.message === "Failed to fetch")
  );
}

export function errorText(error: unknown): LocalizedText {
  if (error instanceof LocalizedError) return error.text;
  if (typeof error === "object" && error !== null && "code" in error) {
    switch (error.code) {
      case 4001:
      case "ACTION_REJECTED":
        return localized(
          "You declined the request in your wallet.",
          "지갑에서 요청을 거절했습니다.",
        );
      case 4100:
        return localized(
          "Authorize this account in your wallet.",
          "지갑에서 이 계정에 대한 접근을 허용하세요.",
        );
      case 4200:
        return localized(
          "Your wallet does not support this request.",
          "이 지갑은 해당 요청을 지원하지 않습니다.",
        );
      case 4900:
      case 4901:
        return localized(
          "Reconnect your wallet to the requested network.",
          "요청한 네트워크에 지갑을 다시 연결하세요.",
        );
      case "NETWORK_ERROR":
      case "TIMEOUT":
        return localized(
          "Could not reach the network. Check your connection and try again.",
          "네트워크에 연결하지 못했습니다. 연결 상태를 확인한 뒤 다시 시도하세요.",
        );
    }
    const wrapped = error as { error?: unknown; info?: { error?: unknown } };
    if (
      walletRpcFetchFailed(error) ||
      walletRpcFetchFailed(wrapped.error) ||
      walletRpcFetchFailed(wrapped.info?.error)
    )
      return localized(
        "Your wallet could not reach its Popcateum RPC. Check the RPC URL in your wallet’s network settings and whether the server is online.",
        "지갑에서 Popcateum RPC에 연결할 수 없습니다. 지갑의 네트워크 설정에서 RPC 주소를 확인하고 서버가 온라인인지 확인하세요.",
      );
  }
  const detail =
    typeof error === "object" && error !== null && "message" in error
      ? String(error.message)
      : String(error);
  return localized(
    `The request failed. ${detail}`,
    `요청을 처리하지 못했습니다. ${detail}`,
  );
}
