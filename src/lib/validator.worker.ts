import { errorText, type LocalizedText } from "../i18n/locale";
import { validateFiles, type PublicFile, type Deposit } from "./deposits";

export type ValidationReply =
  | { type: "progress"; done: number; total: number }
  | { type: "result"; deposits: Deposit[] }
  | { type: "error"; message: LocalizedText };

const report = (reply: ValidationReply) => self.postMessage(reply);

self.onmessage = (
  event: MessageEvent<{ files: PublicFile[]; fork: string }>,
) => {
  try {
    const deposits = validateFiles(
      event.data.files,
      event.data.fork,
      (done, total) => report({ type: "progress", done, total }),
    );
    report({ type: "result", deposits });
  } catch (error) {
    report({ type: "error", message: errorText(error) });
  }
};
