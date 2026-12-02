import { describe, it, expect } from "vitest";
import {
  available,
  buildRequest,
  consolidationBudget,
  contracts,
  type Validator,
  type Snapshot,
  type Kind,
} from "../src/lib/actions";
const owner = "0x" + "11".repeat(20),
  g = 10n ** 9n;
const a: Validator = {
  index: "3",
  key: "0x" + "ab".repeat(48),
  owner,
  prefix: "0x01",
  credentials: "0x01" + "00".repeat(11) + owner.slice(2),
  active: true,
  balance: 40n * g,
  effective: 32n * g,
  activated: 0n,
  pending: 0n,
};
const b: Validator = {
  ...a,
  index: "4",
  key: "0x" + "cd".repeat(48),
  prefix: "0x02",
  credentials: "0x02" + "00".repeat(11) + owner.slice(2),
};
const s: Snapshot = {
  depositAddress: "0x" + "22".repeat(20),
  validators: [a, b],
  epoch: 256n,
  slot: "8192",
  min: 32n * g,
  age: 256n,
  churn: 33n * g,
  activeBalance: 2048n * g,
  partialFull: false,
  consolidationFull: false,
  delay: 256n,
};
const req = (kind: Kind, source = a.key, amount = "", target = b.key) => ({
  source,
  target,
  amount,
  kind,
});
describe("Electra requests", () => {
  it("switches with the same public key regardless of consolidation churn and age", () => {
    expect(
      buildRequest({ ...s, churn: 0n, epoch: 1n }, owner, req("upgrade")),
    ).toEqual({
      to: contracts.consolidation.address,
      data: a.key + a.key.slice(2),
    });
    expect(() => buildRequest(s, owner, req("upgrade", b.key))).toThrow();
  });
  it("encodes the EIP-7002 amount as unsigned big-endian Gwei, including the full-exit sentinel", () => {
    expect(
      buildRequest(s, owner, req("partial", b.key, "1.000000001")),
    ).toEqual({
      to: contracts.withdrawal.address,
      data: b.key + "000000003b9aca01",
    });
    expect(buildRequest(s, owner, req("exit")).data).toBe(
      a.key + "0000000000000000",
    );
    for (const amount of ["0", "0.0000000001", "8.000000001", "-1", "1e2"])
      expect(() =>
        buildRequest(s, owner, req("partial", b.key, amount)),
      ).toThrow();
    expect(() => buildRequest(s, owner, req("partial", a.key, "1"))).toThrow();
    expect(() =>
      buildRequest({ ...s, epoch: 255n }, owner, req("exit")),
    ).toThrow();
    expect(() =>
      buildRequest(
        { ...s, partialFull: true },
        owner,
        req("partial", b.key, "1"),
      ),
    ).toThrow();
    expect(available({ ...b, pending: g }, s)).toBe(7n * g);
    expect(() =>
      buildRequest(
        { ...s, validators: [{ ...a, pending: g }] },
        owner,
        req("exit"),
      ),
    ).toThrow();
  });
  it("requires a distinct active owned compounding target and adequate consolidation churn", () => {
    const limit = (n: bigint) =>
      consolidationBudget(n * g, 65536n, 128n * g, g, 256n * g);
    expect(limit(2048n)).toBe(0n);
    expect(limit(18939903n)).toBe(32n * g);
    expect(limit(18939904n)).toBe(33n * g);
    expect(buildRequest(s, owner, req("consolidate")).data).toBe(
      a.key + b.key.slice(2),
    );
    for (const overrides of [
      { churn: 32n * g },
      { consolidationFull: true },
      { validators: [{ ...a, pending: g }, b] },
      { validators: [a, { ...b, owner: "0x" + "22".repeat(20) }] },
    ])
      expect(() =>
        buildRequest({ ...s, ...overrides }, owner, req("consolidate")),
      ).toThrow();
    expect(() => buildRequest(s, owner, req("consolidate", b.key))).toThrow();
    expect(() => buildRequest(s, b.key, req("exit"))).toThrow();
  });
});

it("permits existing active compounding top-ups independently of exit age or consolidation churn", () => {
  const early = { ...s, epoch: 1n, churn: 0n };
  expect(
    buildRequest(early, owner, req("topup", b.key, "1.000000001")).to,
  ).toBe(s.depositAddress);
  for (const amount of [
    "0.999999999",
    "1.0000000001",
    "18446744074",
    "-1",
    "1e3",
  ])
    expect(() =>
      buildRequest(early, owner, req("topup", b.key, amount)),
    ).toThrow();
  expect(() => buildRequest(early, owner, req("topup", a.key, "1"))).toThrow();
  expect(() =>
    buildRequest(
      { ...early, validators: [{ ...b, active: false }] },
      owner,
      req("topup", b.key, "1"),
    ),
  ).toThrow();
  expect(() =>
    buildRequest(early, "0x" + "ff".repeat(20), req("topup", b.key, "1")),
  ).toThrow();
});
