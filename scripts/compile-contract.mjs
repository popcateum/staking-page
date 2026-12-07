import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { createHash } from "node:crypto";
import solc from "solc";
const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const sourcePath = path.resolve(
  root,
  "../go-popcateum/contracts/batch/BatchDeposit.sol",
);
const content = fs.readFileSync(sourcePath, "utf8");
const settings = {
  optimizer: { enabled: true, runs: 200 },
  evmVersion: "london",
  outputSelection: {
    "*": {
      "*": [
        "abi",
        "evm.bytecode.object",
        "evm.deployedBytecode.object",
        "evm.deployedBytecode.immutableReferences",
      ],
    },
  },
};
const result = JSON.parse(
  solc.compile(
    JSON.stringify({
      language: "Solidity",
      sources: { "BatchDeposit.sol": { content } },
      settings,
    }),
  ),
);
for (const e of result.errors ?? []) {
  if (e.severity === "error") throw new Error(e.formattedMessage);
  console.warn(e.formattedMessage);
}
const contract = result.contracts["BatchDeposit.sol"].BatchDeposit;
const artifact = {
  contractName: "BatchDeposit",
  compiler: solc.version(),
  evmVersion: "london",
  optimizerRuns: 200,
  sourceSHA256: createHash("sha256").update(content).digest("hex"),
  abi: contract.abi,
  bytecode: "0x" + contract.evm.bytecode.object,
  deployedBytecode: "0x" + contract.evm.deployedBytecode.object,
  immutableReferences: contract.evm.deployedBytecode.immutableReferences,
};
const json = JSON.stringify(artifact, null, 2) + "\n";
function output(file, data) {
  if (process.argv.includes("--check")) {
    if (fs.readFileSync(file, "utf8") !== data)
      throw new Error(`Artifact differs: ${file}`);
  } else fs.writeFileSync(file, data);
}

output(path.join(root, "src/generated/batch.json"), json);
output(
  path.resolve(root, "../go-popcateum/contracts/batch/artifact.json"),
  json,
);
const standard = fs.readFileSync(
  path.resolve(root, "../go-popcateum/contracts/deposit/deposit_contract.json"),
  "utf8",
);
output(
  path.join(root, "src/generated/deposit.json"),
  JSON.stringify({ abi: JSON.parse(standard).abi }, null, 2) + "\n",
);
console.log(
  "Built BatchDeposit:",
  solc.version(),
  "London target; artifact bytes",
  artifact.bytecode.length / 2 - 1,
);

// V2 is a separately deployed wrapper; never replace the Popstar V1 runtime.
const v2Content = fs.readFileSync(
  path.resolve(root, "../deposit-contracts/foundry/BatchDepositV2.sol"),
  "utf8",
);
const v2Result = JSON.parse(
  solc.compile(
    JSON.stringify({
      language: "Solidity",
      sources: { "BatchDepositV2.sol": { content: v2Content } },
      settings,
    }),
  ),
);
for (const e of v2Result.errors ?? []) {
  if (e.severity === "error") throw new Error(e.formattedMessage);
  console.warn(e.formattedMessage);
}
const v2Contract = v2Result.contracts["BatchDepositV2.sol"].BatchDepositV2;
const v2Artifact = {
  contractName: "BatchDepositV2",
  compiler: solc.version(),
  evmVersion: "london",
  optimizerRuns: 200,
  sourceSHA256: createHash("sha256").update(v2Content).digest("hex"),
  abi: v2Contract.abi,
  bytecode: "0x" + v2Contract.evm.bytecode.object,
  deployedBytecode: "0x" + v2Contract.evm.deployedBytecode.object,
  immutableReferences: v2Contract.evm.deployedBytecode.immutableReferences,
};
const v2Json = JSON.stringify(v2Artifact, null, 2) + "\n";
output(path.join(root, "src/generated/batch-v2.json"), v2Json);
output(
  path.resolve(root, "../deposit-contracts/artifacts/BatchDepositV2.json"),
  v2Json,
);
console.log(
  "Built BatchDepositV2:",
  v2Artifact.bytecode.length / 2 - 1,
  "bytes",
);
