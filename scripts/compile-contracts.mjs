// Compiles contracts/*.sol with the pinned solc (npm, 0.8.28) and writes ABI + bytecode
// artifacts. `--check` fails if the committed artifacts differ (reproducible builds in CI).
//   node scripts/compile-contracts.mjs          # write src/lib/creator/artifacts/*.json
//   node scripts/compile-contracts.mjs --check  # verify committed artifacts match source
import { readFileSync, writeFileSync, mkdirSync, existsSync } from "node:fs";
import path from "node:path";
import solc from "solc";

const ROOT = path.resolve(path.dirname(new URL(import.meta.url).pathname), "..");
const OUT = path.join(ROOT, "src/lib/creator/artifacts");
const TARGETS = { "CommunityPool.sol": ["CommunityPool"], "test/MockUSDC.sol": ["MockUSDC"] };

export function compile() {
  const sources = Object.fromEntries(Object.keys(TARGETS).map((f) => [f, { content: readFileSync(path.join(ROOT, "contracts", f), "utf8") }]));
  const input = {
    language: "Solidity",
    sources,
    settings: {
      // Shanghai keeps the bytecode deployable on every supported EVM chain and the test chain.
      evmVersion: "shanghai",
      optimizer: { enabled: true, runs: 200 },
      outputSelection: { "*": { "*": ["abi", "evm.bytecode.object"] } },
    },
  };
  const out = JSON.parse(solc.compile(JSON.stringify(input)));
  const errors = (out.errors ?? []).filter((e) => e.severity === "error");
  if (errors.length) throw new Error(errors.map((e) => e.formattedMessage).join("\n"));
  const artifacts = {};
  for (const [file, names] of Object.entries(TARGETS)) {
    for (const n of names) {
      const c = out.contracts[file][n];
      artifacts[n] = { contractName: n, compiler: solc.version(), evmVersion: "shanghai", abi: c.abi, bytecode: `0x${c.evm.bytecode.object}` };
    }
  }
  return artifacts;
}

if (import.meta.url === `file://${process.argv[1]}`) {
  const artifacts = compile();
  const check = process.argv.includes("--check");
  let drift = false;
  mkdirSync(OUT, { recursive: true });
  for (const [n, a] of Object.entries(artifacts)) {
    const file = path.join(OUT, `${n}.json`);
    const json = JSON.stringify(a, null, 2) + "\n";
    if (check) {
      if (!existsSync(file) || readFileSync(file, "utf8") !== json) { console.error(`artifact out of date: ${n}`); drift = true; }
    } else writeFileSync(file, json);
  }
  if (drift) process.exit(1);
  console.log(check ? "artifacts match source" : `wrote ${Object.keys(artifacts).join(", ")}`);
}
