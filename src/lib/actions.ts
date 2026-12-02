import { LocalizedError } from "../i18n/locale";
import {
  concat,
  formatUnits,
  getAddress,
  getBytes,
  keccak256,
  parseUnits,
  toBeHex,
  toQuantity,
  type JsonRpcApiProvider,
} from "ethers";
import { depositRoots } from "./depositRoots";
import { DEPOSIT_CODE_HASH, GENESIS, type NetworkConfig } from "./config";
import { depositABI, checkNetwork, checkWallet, type Wallet } from "./network";

export type Kind = "topup" | "upgrade" | "partial" | "exit" | "consolidate";
export const contracts = {
  consolidation: {
    address: "0x0000BBdDc7CE488642fb579F8B00f3a590007251",
    hash: "0x78c6cb5202685228bbcbfb992b1c4e116c7ec5ef11e25b8e92716cfc628ddd60",
  },
  withdrawal: {
    address: "0x00000961Ef480Eb55e80D19ad83579A64c007002",
    hash: "0x0345a365d2f4c5975b9f1599abe0a2ee76b7a3a731bc68781bd04c84e4858f50",
  },
};
export function contractFor(k: Kind, depositAddress: string) {
  if (k === "topup")
    return { address: depositAddress, hash: DEPOSIT_CODE_HASH };
  return k === "upgrade" || k === "consolidate"
    ? contracts.consolidation
    : contracts.withdrawal;
}
export const pops = (n: bigint) => formatUnits(n, 9).replace(/\.0$/, "");
export interface Validator {
  index: string;
  key: string;
  owner: string;
  prefix: string;
  credentials: string;
  active: boolean;
  balance: bigint;
  effective: bigint;
  activated: bigint;
  pending: bigint;
}
export interface Snapshot {
  depositAddress: string;
  validators: Validator[];
  epoch: bigint;
  slot: string;
  min: bigint;
  age: bigint;
  churn: bigint;
  activeBalance: bigint;
  partialFull: boolean;
  consolidationFull: boolean;
  delay: bigint;
}
export interface RequestInput {
  kind: Kind;
  source: string;
  target: string;
  amount: string;
}
const far = 2n ** 64n - 1n;
const uint = (s: unknown) => {
  if (typeof s !== "string" || !/^\d+$/.test(s))
    throw new LocalizedError(
      "The beacon response contains an invalid numeric value.",
      "비콘 응답에서 수치를 확인할 수 없습니다.",
    );
  return BigInt(s);
};
export function consolidationBudget(
  total: bigint,
  quotient: bigint,
  minimum: bigint,
  increment: bigint,
  cap: bigint,
) {
  const proportional = total / quotient;
  const limit =
    ((proportional > minimum ? proportional : minimum) / increment) * increment;
  return limit > cap ? limit - cap : 0n;
}
interface BeaconValidator {
  index: string;
  balance: string;
  status: string;
  validator: {
    pubkey: string;
    withdrawal_credentials: string;
    effective_balance: string;
    activation_epoch: string;
    exit_epoch: string;
  };
}
type Reply<T> = {
  data: T;
  finalized?: boolean;
  execution_optimistic?: boolean;
  version?: string;
};
function beaconReader(c: NetworkConfig) {
  const url = new URL(c.beaconApiUrl || "/beacon-api", window.location.href);
  if (
    !["http:", "https:"].includes(url.protocol) ||
    url.username ||
    url.password ||
    url.search ||
    url.hash
  )
    throw new LocalizedError(
      "Check the beacon API configuration.",
      "비콘 API 설정을 확인하세요.",
    );
  async function get<T>(path: string): Promise<Reply<T>> {
    const r = await fetch(url.href.replace(/\/$/, "") + "/eth/v1/" + path, {
      cache: "no-store",
      signal: AbortSignal.timeout(15000),
    });
    if (!r.ok || !r.headers.get("content-type")?.includes("json"))
      throw new LocalizedError(
        `Unable to reach the beacon API at ${path} (${r.status}).`,
        `비콘 API에 연결할 수 없습니다. ${path} (${r.status})`,
      );
    const body = await r.json();
    if (body.execution_optimistic === true || body.data == null)
      throw new LocalizedError(
        "Wait for the beacon node to finish verifying the execution block.",
        "비콘 노드가 실행 블록 검증을 마칠 때까지 기다려 주세요.",
      );
    return body;
  }
  return get;
}
export async function loadSnapshot(
  c: NetworkConfig,
  p: JsonRpcApiProvider,
): Promise<Snapshot> {
  if (c.deploymentMode === "popstar") await checkNetwork(p, c);
  const get = beaconReader(c);
  const [gen, dep, sync, spec, head, id, elGenesis] = await Promise.all([
    get<{ genesis_validators_root: string; genesis_fork_version: string }>(
      "beacon/genesis",
    ),
    get<{ address: string; chain_id: string }>("config/deposit_contract"),
    get<{ is_syncing: boolean; el_offline: boolean; is_optimistic: boolean }>(
      "node/syncing",
    ),
    get<Record<string, string>>("config/spec"),
    get<{
      root: string;
      header: { message: { slot: string; state_root: string } };
    }>("beacon/headers/head"),
    p.send("eth_chainId", []),
    p.getBlock(0),
  ]);
  if (
    sync.data.is_syncing !== false ||
    sync.data.is_optimistic !== false ||
    sync.data.el_offline !== false
  )
    throw new LocalizedError(
      "Refresh after the beacon and execution nodes have synced.",
      "비콘 노드와 실행 노드가 동기화된 후 다시 조회하세요.",
    );
  if (
    BigInt(id) !== 1213n ||
    elGenesis?.hash !== GENESIS ||
    dep.data.chain_id !== "1213" ||
    dep.data.address.toLowerCase() !== c.depositAddress.toLowerCase() ||
    gen.data.genesis_fork_version !== c.genesisForkVersion ||
    (c.beaconGenesisValidatorsRoot &&
      gen.data.genesis_validators_root !== c.beaconGenesisValidatorsRoot)
  )
    throw new LocalizedError(
      "The beacon node does not match the Popcateum network configuration.",
      "비콘 노드와 Popcateum 네트워크 설정이 일치하지 않습니다.",
    );
  const s = spec.data,
    { slot, state_root } = head.data.header.message;
  const epoch = uint(slot) / uint(s.SLOTS_PER_EPOCH);
  if (s.ELECTRA_FORK_EPOCH === undefined || epoch < uint(s.ELECTRA_FORK_EPOCH))
    throw new LocalizedError(
      "Validator actions are available after Electra activates.",
      "Electra 활성화 후 검증자 관리를 사용할 수 있습니다.",
    );
  const base = "beacon/states/" + slot + "/";
  const [rows, pp, cc, block] = await Promise.all([
    get<BeaconValidator[]>(base + "validators"),
    get<{ validator_index: string; amount: string }[]>(
      base + "pending_partial_withdrawals",
    ),
    get<unknown[]>(base + "pending_consolidations"),
    get<{
      message: {
        body: {
          execution_payload_header: {
            block_number: string;
            block_hash: string;
          };
        };
      };
    }>("beacon/blinded_blocks/" + head.data.root),
  ]);
  if (!["electra", "fulu"].includes(block.version?.toLowerCase() || ""))
    throw new LocalizedError(
      "The supported beacon forks are Electra and Fulu.",
      "지원하는 비콘 포크는 Electra와 Fulu입니다.",
    );
  const payload = block.data.message.body.execution_payload_header;
  const [el, state] = await Promise.all([
    p.getBlock(toQuantity(uint(payload.block_number))),
    get<{ root: string }>(base + "root"),
  ]);
  if (el?.hash !== payload.block_hash || state.data.root !== state_root)
    throw new LocalizedError(
      "The nodes could not confirm the same canonical chain state. Refresh and try again.",
      "동일한 정규 체인 상태를 확인할 수 없습니다. 새로고침하세요.",
    );
  const pending = new Map<string, bigint>();
  for (const w of pp.data)
    pending.set(
      w.validator_index,
      (pending.get(w.validator_index) || 0n) + uint(w.amount),
    );
  let activeBalance = 0n;
  const validators = rows.data.map((row) => {
    const v = row.validator,
      creds = v.withdrawal_credentials.toLowerCase(),
      effective = uint(v.effective_balance);
    if (!/^0x[\da-f]{64}$/.test(creds) || !/^0x[\da-f]{96}$/i.test(v.pubkey))
      throw new LocalizedError(
        "The validator’s public data has an invalid format.",
        "검증자 공개 정보의 형식을 확인하세요.",
      );
    const activated = uint(v.activation_epoch),
      exit = uint(v.exit_epoch);
    if (activated <= epoch && epoch < exit) activeBalance += effective;
    return {
      index: row.index,
      key: v.pubkey.toLowerCase(),
      owner: getAddress("0x" + creds.slice(-40)),
      credentials: creds,
      prefix: creds.slice(0, 4),
      active:
        activated <= epoch && exit === far && row.status === "active_ongoing",
      balance: uint(row.balance),
      effective,
      activated,
      pending: pending.get(row.index) || 0n,
    };
  });
  return {
    validators,
    depositAddress: c.depositAddress,
    epoch,
    slot,
    min: uint(s.MIN_ACTIVATION_BALANCE),
    age: uint(s.SHARD_COMMITTEE_PERIOD),
    activeBalance,
    churn: consolidationBudget(
      activeBalance,
      uint(s.CHURN_LIMIT_QUOTIENT),
      uint(s.MIN_PER_EPOCH_CHURN_LIMIT_ELECTRA),
      uint(s.EFFECTIVE_BALANCE_INCREMENT),
      uint(s.MAX_PER_EPOCH_ACTIVATION_EXIT_CHURN_LIMIT),
    ),
    partialFull:
      BigInt(pp.data.length) >= uint(s.PENDING_PARTIAL_WITHDRAWALS_LIMIT),
    consolidationFull:
      BigInt(cc.data.length) >= uint(s.PENDING_CONSOLIDATIONS_LIMIT),
    delay: uint(s.MIN_VALIDATOR_WITHDRAWABILITY_DELAY),
  };
}

export function owned(v: Validator, account: string) {
  return (
    ["0x01", "0x02"].includes(v.prefix) &&
    v.owner.toLowerCase() === account.toLowerCase()
  );
}
export function available(v: Validator, s: Snapshot) {
  const spare = v.balance - s.min - v.pending;
  return spare > 0n ? spare : 0n;
}
// Electra credits an existing validator by public key without a new BLS signature.
const emptySignature = "0xc0" + "00".repeat(95);
export function topUpAmount(text: string) {
  if (!/^\d+(?:\.\d{1,9})?$/.test(text))
    throw new LocalizedError(
      "Enter the top-up amount in POP with up to 9 decimal places.",
      "추가 예치액을 POP 단위로 소수점 9자리까지 입력하세요.",
    );
  const gwei = parseUnits(text, 9);
  if (gwei < 1_000_000_000n || gwei > far)
    throw new LocalizedError(
      "Enter at least 1 POP and stay within the contract’s uint64 Gwei limit.",
      "추가 예치액은 최소 1 POP이며 컨트랙트의 uint64 Gwei 범위 안이어야 합니다.",
    );
  return gwei;
}
export function topUpData(pubkey: string, credentials: string, amount: string) {
  const { dataRoot } = depositRoots(
    getBytes(pubkey),
    getBytes(credentials),
    getBytes(emptySignature),
    topUpAmount(amount),
  );
  return depositABI.encodeFunctionData("deposit", [
    pubkey,
    credentials,
    emptySignature,
    dataRoot,
  ]);
}
export function buildRequest(
  s: Snapshot,
  account: string,
  input: RequestInput,
) {
  const { kind } = input,
    v = s.validators.find((v) => v.key === input.source);
  if (!v || !owned(v, account) || !v.active)
    throw new LocalizedError(
      "Select an active validator owned by the connected withdrawal wallet.",
      "연결한 출금 지갑의 활성 검증자를 선택하세요.",
    );
  if (kind === "topup") {
    if (v.prefix !== "0x02")
      throw new LocalizedError(
        "Select an active 0x02 validator to top up.",
        "추가 예치할 활성 0x02 검증자를 선택하세요.",
      );
    return {
      to: s.depositAddress,
      data: topUpData(v.key, v.credentials, input.amount),
    };
  }
  let tail: string;
  if (kind === "upgrade") {
    if (v.prefix !== "0x01")
      throw new LocalizedError(
        "Only 0x01 validators can switch to compounding.",
        "0x01 검증자만 복리형으로 전환할 수 있습니다.",
      );
    tail = v.key;
  } else {
    if (kind === "consolidate" && s.churn <= s.min)
      throw new LocalizedError(
        `The consolidation limit is ${pops(s.churn)} POP per epoch. It must exceed ${pops(s.min)} POP.`,
        `현재 통합 한도 ${pops(s.churn)} POP/에폭 · ${pops(s.min)} POP을 초과해야 합니다.`,
      );
    if (s.epoch < v.activated + s.age)
      throw new LocalizedError(
        `Validator #${v.index} can submit requests starting at epoch ${v.activated + s.age}.`,
        `검증자 #${v.index}는 에폭 ${v.activated + s.age}부터 요청할 수 있습니다.`,
      );
    if (kind === "consolidate") {
      const t = s.validators.find((v) => v.key === input.target);
      if (
        !t ||
        t.key === v.key ||
        t.prefix !== "0x02" ||
        !t.active ||
        !owned(t, account)
      )
        throw new LocalizedError(
          "Select a different active 0x02 validator owned by the same withdrawal wallet.",
          "같은 출금 지갑의 다른 활성 0x02 검증자를 대상으로 선택하세요.",
        );
      if (s.consolidationFull || v.pending > 0n)
        throw new LocalizedError(
          "The consolidation queue is full or the source validator has a pending withdrawal.",
          "통합 대기열이 가득 찼거나 보내는 검증자에 대기 중인 출금이 있습니다.",
        );
      tail = t.key;
    } else if (kind === "exit") {
      if (v.pending > 0n)
        throw new LocalizedError(
          "Wait for pending partial withdrawals to clear before exiting.",
          "대기 중인 부분 출금이 처리된 후 종료할 수 있습니다.",
        );
      tail = toBeHex(0n, 8);
    } else {
      if (v.prefix !== "0x02" || v.effective < s.min || s.partialFull)
        throw new LocalizedError(
          "A partial withdrawal requires an active compounding validator and space in the withdrawal queue.",
          "부분 출금에는 활성 복리형 검증자와 사용 가능한 출금 대기열이 필요합니다.",
        );
      if (!/^\d+(\.\d{1,9})?$/.test(input.amount))
        throw new LocalizedError(
          "Enter the withdrawal amount in POP with up to 9 decimal places.",
          "출금액을 POP 단위로 소수점 9자리까지 입력하세요.",
        );
      const amount = parseUnits(input.amount, 9);
      if (amount <= 0n || amount > available(v, s) || amount > far)
        throw new LocalizedError(
          `Enter an amount greater than zero and no more than ${pops(available(v, s))} POP.`,
          `부분 출금 가능 금액은 최대 ${pops(available(v, s))} POP입니다. 0보다 큰 금액을 입력하세요.`,
        );
      tail = toBeHex(amount, 8);
    }
  }
  return {
    to: contractFor(kind, s.depositAddress).address,
    data: concat([v.key, tail]),
  };
}

export async function quoteValue(
  c: NetworkConfig,
  p: JsonRpcApiProvider,
  input: RequestInput,
) {
  const { address, hash } = contractFor(input.kind, c.depositAddress);
  if (keccak256(await p.getCode(address)) !== hash)
    throw new LocalizedError(
      "The request contract code does not match the Popcateum standard.",
      "요청 컨트랙트의 코드가 Popcateum 표준과 다릅니다.",
    );
  if (input.kind === "topup") {
    const finalized = await beaconReader(c)<BeaconValidator>(
      "beacon/states/finalized/validators/" + input.source,
    );
    if (
      finalized.finalized !== true ||
      finalized.data.validator.pubkey.toLowerCase() !== input.source
    )
      throw new LocalizedError(
        "The finalized validator public key does not match.",
        "최종 확정된 검증자 공개키가 일치하지 않습니다.",
      );
    return topUpAmount(input.amount) * 1_000_000_000n;
  }
  const result = await p.call({ to: address, data: "0x" });
  if (!/^0x[0-9a-f]{64}$/i.test(result))
    throw new LocalizedError(
      "Unable to read the request fee.",
      "요청 수수료를 조회하지 못했습니다.",
    );
  return BigInt(result);
}
export async function sendAction(
  c: NetworkConfig,
  p: JsonRpcApiProvider,
  w: Wallet,
  account: string,
  input: RequestInput,
  value: bigint,
  stillCurrent: () => boolean,
  beforeSign: () => void,
) {
  const s = await loadSnapshot(c, p),
    { to, data } = buildRequest(s, account, input);
  if ((await quoteValue(c, p, input)) !== value)
    throw new LocalizedError(
      "The request fee has changed. Review the request again.",
      "요청 수수료가 변경되었습니다. 다시 검토하세요.",
    );
  const gas = await p.estimateGas({ from: account, to, data, value });
  if (input.kind === "topup") {
    const [balance, price] = await Promise.all([
      p.getBalance(account, "pending"),
      p.send("eth_gasPrice", []),
    ]);
    if (balance < value + gas * BigInt(price))
      throw new LocalizedError(
        "Your POP balance does not cover the deposit and estimated gas fee.",
        "지갑의 POP 잔액이 예치액과 예상 가스비를 충당하기에 부족합니다.",
      );
  }
  await checkWallet(w, account, c);
  if (!stillCurrent())
    throw new LocalizedError(
      "The page or wallet has changed. Review the request again.",
      "화면 또는 지갑이 변경되었습니다. 다시 검토하세요.",
    );
  beforeSign();
  const hash = await w.request({
    method: "eth_sendTransaction",
    params: [
      { from: account, to, data, value: toQuantity(value), chainId: "0x4bd" },
    ],
  });
  if (typeof hash !== "string" || !/^0x[0-9a-f]{64}$/i.test(hash))
    throw new LocalizedError(
      "Unable to verify the transaction hash. Check your wallet activity.",
      "거래 해시를 확인할 수 없습니다. 지갑의 활동 내역을 확인하세요.",
    );
  return hash;
}
