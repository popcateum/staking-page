import { describe, it, expect } from "vitest";
import { bytesToHex, hexToBytes } from "@noble/hashes/utils.js";
import {
  depositRoots,
  validateFiles,
  validateDeposit,
} from "../src/lib/deposits";
import { parseConfig, configIssues } from "../src/lib/config";
import config from "../public/network.json";
import legacy from "./fixtures/legacy-deposit.json";
import { fixture, fork } from "./fixture";
describe("public deposit verification", () => {
  it("verifies historical external BLS and SSZ data with its original domain", () => {
    expect(
      validateFiles(
        [{ name: "legacy", text: JSON.stringify(legacy) }],
        "0x00000000",
      ),
    ).toHaveLength(legacy.length);
  });
  it("validates multiple keys with a Popcateum-specific test domain", () => {
    expect(
      validateFiles(
        [{ name: "fixture", text: JSON.stringify([fixture(1), fixture(2)]) }],
        fork,
      ),
    ).toHaveLength(2);
  });
  it("blocks unset and wrong fork domains", () => {
    expect(() => validateDeposit(fixture(), "", "file")).toThrow();
    expect(() => validateDeposit(fixture(), "0x00000000", "file")).toThrow(
      /포크 버전/,
    );
  });
  it("verifies a signed compounding deposit and extracts the execution address", () => {
    const d = validateDeposit(fixture(1, fork, 2), fork, "file");
    expect(d.withdrawal_credentials).toMatch(/^0x02/);
    expect(d.withdrawalAddress).toBe("0x" + "0".repeat(39) + "1");
    expect(() => validateDeposit(fixture(1, fork, 3), fork, "file")).toThrow(
      /출금 자격/,
    );
  });
  it("rejects invalid BLS even with internally consistent SSZ roots", () => {
    const f = fixture(),
      other = fixture(2);
    f.signature = other.signature;
    const hex = (v: string) => Uint8Array.from(Buffer.from(v, "hex"));
    f.deposit_data_root = bytesToHex(
      depositRoots(
        hex(f.pubkey),
        hex(f.withdrawal_credentials),
        hex(f.signature),
      ).dataRoot,
    );
    expect(() => validateDeposit(f, fork, "file")).toThrow(/BLS/);
  });
  it("validates the signed gwei amount for compounding keys", () => {
    for (const amount of [32_000_000_000, 64_000_000_001, 2_048_000_000_000]) {
      const f = fixture(1, fork, 2, amount);
      expect(
        validateDeposit({ ...f, amount: String(amount) }, fork, "file").amount,
      ).toBe(amount);
      expect(() =>
        validateDeposit({ ...f, amount: 32_000_000_001 }, fork, "file"),
      ).toThrow(/SSZ/);
    }
    const f = fixture(1, fork, 2);
    const alteredAmount = 64_000_000_000;
    const altered = depositRoots(
      hexToBytes(f.pubkey),
      hexToBytes(f.withdrawal_credentials),
      hexToBytes(f.signature),
      BigInt(alteredAmount),
    );
    expect(() =>
      validateDeposit(
        {
          ...f,
          amount: alteredAmount,
          deposit_data_root: bytesToHex(altered.dataRoot),
          deposit_message_root: bytesToHex(altered.messageRoot),
        },
        fork,
        "file",
      ),
    ).toThrow(/BLS/);
    for (const amount of [
      0,
      999_999_999,
      1_000_000_000,
      31_999_999_999,
      2_048_000_000_001,
      "0x773594000",
      "32000000000.5",
      null,
      true,
    ]) {
      expect(() => validateDeposit({ ...f, amount }, fork, "file")).toThrow(
        /gwei/,
      );
    }
  });
  it("rejects duplicates, wrong amounts, roots, credentials and secret files", () => {
    const f = fixture();
    expect(() =>
      validateFiles([{ name: "a", text: JSON.stringify([f, f]) }], fork),
    ).toThrow(/중복/);
    for (const change of [
      { amount: 64000000000 },
      { deposit_data_root: "00".repeat(32) },
      { withdrawal_credentials: "02" + "00".repeat(31) },
      { private_key: "test" },
    ])
      expect(() =>
        validateDeposit({ ...f, ...change }, fork, "file"),
      ).toThrow();
  });
  it("blocks missing configuration", () => {
    expect(
      configIssues(
        parseConfig({
          ...config,
          depositAddress: "",
          batchAddress: "",
          genesisForkVersion: "",
        }),
      ).length,
    ).toBeGreaterThan(0);
  });
});
