import { readFile, writeFile } from "node:fs/promises";
import {
  getAddress,
  isAddress,
  keccak256,
  getBytes,
  hexlify,
  zeroPadValue,
} from "ethers";
import popstar from "../src/lib/popstar.json" with { type: "json" };

const args = process.argv.slice(2),
  options = {};
for (let i = 0; i < args.length; i += 2) {
  if (
    ![
      "--network",
      "--deposit",
      "--batch",
      "--batch-v2",
      "--rpc",
      "--beacon-api",
      "--beacon-genesis-root",
      "--fork-version",
      "--explorer",
      "--confirmations",
      "--out",
    ].includes(args[i]) ||
    !args[i + 1]
  )
    throw new Error(
      "Usage: npm run config -- [--rpc URL] (--network popstar | --deposit FILE --batch FILE) [--out FILE]",
    );
  options[args[i]] = args[i + 1];
}
async function deploymentConfig() {
  if (options["--network"] !== undefined) {
    if (
      options["--network"] !== "popstar" ||
      options["--deposit"] ||
      options["--batch"] ||
      options["--fork-version"]
    )
      throw new Error(
        "For --network popstar the contract addresses, activation block and fork version are fixed",
      );
    return {
      deploymentMode: "popstar",
      chainName: "Popcateum Mainnet",
      ...popstar,
    };
  }
  if (!options["--deposit"] || !options["--batch"])
    throw new Error(
      "Provide both verified deployment manifests or choose --network popstar",
    );
  const [d, b, artifact] = await Promise.all(
    [
      options["--deposit"],
      options["--batch"],
      new URL("../src/generated/batch.json", import.meta.url),
    ].map(async (f) => JSON.parse(await readFile(f, "utf8"))),
  );
  const genesis =
      "0x07fd751edea3b3a2d790002e4712b14e2d0e43670f25952d4734ee31b526fa1b",
    standardHash =
      "0x6c029a231254fadb724d63be769f75eedd66362df034a3e663252b49d062a666";
  const address = (v) => {
    if (!isAddress(v) || /^0x0{40}$/i.test(v))
      throw new Error("Invalid contract address");
    return getAddress(v);
  };
  for (const r of [d, b]) {
    if (
      r.schema !== "popcateum-deposit-deployment-v1" ||
      r.phase !== "verified" ||
      String(r.chain_id) !== "1213" ||
      r.genesis_hash !== genesis ||
      !Number.isSafeInteger(r.confirmations) ||
      r.confirmations < 1
    )
      throw new Error("Use verified Popcateum deployment manifests");
  }
  if (
    (d.contract_kind && d.contract_kind !== "deposit") ||
    b.contract_kind !== "batch" ||
    d.runtime_code_keccak256 !== standardHash
  )
    throw new Error("Wrong manifest contract kind/runtime");
  const depositAddress = address(d.deposit_contract_address),
    batchAddress = address(b.batch_contract_address);
  if (address(b.deposit_contract_address) !== depositAddress)
    throw new Error("Batch target does not match standard deposit contract");
  const code = getBytes(artifact.deployedBytecode);
  for (const refs of Object.values(artifact.immutableReferences))
    for (const ref of refs)
      code.set(getBytes(zeroPadValue(depositAddress, 32)), ref.start);
  if (keccak256(hexlify(code)) !== b.runtime_code_keccak256)
    throw new Error("Batch runtime mismatch");
  if (
    !Number.isSafeInteger(d.deployment_block) ||
    d.deployment_block < 0 ||
    !/^0x[0-9a-f]{64}$/i.test(d.deployment_block_hash) ||
    !/^0x[0-9a-f]{64}$/i.test(d.transaction_hash)
  )
    throw new Error("Missing deployment receipt fields");
  const fork = options["--fork-version"] || "";
  if (fork && !/^0x[0-9a-f]{8}$/i.test(fork))
    throw new Error("Fork version must be exactly four bytes");
  return {
    deploymentMode: "transaction",
    chainName: "Popcateum",
    depositAddress,
    depositDeploymentBlock: d.deployment_block,
    depositDeploymentBlockHash: d.deployment_block_hash,
    depositDeploymentTxHash: d.transaction_hash,
    batchAddress,
    genesisForkVersion: fork.toLowerCase(),
  };
}
const deployment = await deploymentConfig();
if (options["--batch-v2"]) {
  const [manifest, artifact] = await Promise.all(
    [
      options["--batch-v2"],
      new URL("../src/generated/batch-v2.json", import.meta.url),
    ].map(async (f) => JSON.parse(await readFile(f, "utf8"))),
  );
  const validAddress = (v) =>
    typeof v === "string" && isAddress(v) && !/^0x0{40}$/i.test(v);
  if (
    manifest.schema !== "popcateum-deposit-deployment-v1" ||
    manifest.phase !== "verified" ||
    String(manifest.chain_id) !== "1213" ||
    manifest.contract_kind !== "batch-v2" ||
    manifest.genesis_hash !==
      "0x07fd751edea3b3a2d790002e4712b14e2d0e43670f25952d4734ee31b526fa1b" ||
    !Number.isSafeInteger(manifest.confirmations) ||
    manifest.confirmations < 1 ||
    !validAddress(manifest.batch_contract_address) ||
    !validAddress(manifest.deposit_contract_address) ||
    getAddress(manifest.deposit_contract_address) !==
      getAddress(deployment.depositAddress) ||
    !Number.isSafeInteger(manifest.deployment_block) ||
    manifest.deployment_block < 0 ||
    !/^0x[0-9a-f]{64}$/i.test(manifest.deployment_block_hash) ||
    !/^0x[0-9a-f]{64}$/i.test(manifest.transaction_hash)
  )
    throw new Error(
      "Use a verified BatchDepositV2 deployment manifest for this deposit contract",
    );
  const code = getBytes(artifact.deployedBytecode);
  for (const refs of Object.values(artifact.immutableReferences))
    for (const ref of refs)
      code.set(
        getBytes(zeroPadValue(deployment.depositAddress, 32)),
        ref.start,
      );
  if (keccak256(code) !== manifest.runtime_code_keccak256)
    throw new Error("BatchDepositV2 runtime mismatch");
  deployment.batchV2 = {
    address: getAddress(manifest.batch_contract_address),
    deploymentBlock: manifest.deployment_block,
    deploymentBlockHash: manifest.deployment_block_hash,
    deploymentTxHash: manifest.transaction_hash,
  };
}
const rpc = options["--rpc"] ? new URL(options["--rpc"]) : undefined;
if (
  rpc &&
  (!["http:", "https:"].includes(rpc.protocol) || rpc.username || rpc.password)
)
  throw new Error("Use a public HTTP(S) RPC without credentials");
const confirmations = Number(options["--confirmations"] || 3);
if (!Number.isInteger(confirmations) || confirmations < 1 || confirmations > 64)
  throw new Error("Confirmations must be 1..64");
const explorer = options["--explorer"] || "";
if (explorer && !["http:", "https:"].includes(new URL(explorer).protocol))
  throw new Error("Invalid explorer URL");
const config = {
  chainId: 1213,
  ...deployment,
  ...(rpc && { rpcUrl: rpc.href }),
  beaconApiUrl:
    options["--beacon-api"] || deployment.beaconApiUrl || "/beacon-api",
  beaconGenesisValidatorsRoot:
    options["--beacon-genesis-root"] ||
    deployment.beaconGenesisValidatorsRoot ||
    "",
  explorerUrl: explorer,
  confirmations,
};
const out =
  options["--out"] || new URL("../public/network.json", import.meta.url);
await writeFile(out, JSON.stringify(config, null, 2) + "\n");
console.log("Wrote network configuration:", String(out));
if (!deployment.genesisForkVersion)
  console.log("GENESIS_FORK_VERSION is unset: deposits remain blocked.");
