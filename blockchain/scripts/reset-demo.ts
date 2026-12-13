// Usage: npm run reset:local. Restores the state right after deploy:local (same contract address)
// by reverting to the EVM snapshot deploy.ts saved, then taking a fresh one,
// because a snapshot can only be used once.

import { readFile, writeFile } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { network } from "hardhat";

const LOCAL_CHAIN_ID = 31337n;
const here = path.dirname(fileURLToPath(import.meta.url));
const SNAPSHOT_FILE = path.resolve(here, "../.demo-snapshot.json");

const { ethers } = await network.create();

const { chainId } = await ethers.provider.getNetwork();
if (chainId !== LOCAL_CHAIN_ID) {
  throw new Error(
    `Refusing to reset: chain ID is ${chainId}, expected local Hardhat chain ${LOCAL_CHAIN_ID}.`,
  );
}

const fail = (reason: string): never => {
  console.error(`Cannot reset: ${reason}`);
  console.error("Redeploy instead with: npm run deploy:local");
  process.exit(1);
};

let saved: { snapshotId: string; address: string };
try {
  saved = JSON.parse(await readFile(SNAPSHOT_FILE, "utf8"));
} catch {
  fail("no saved snapshot found (has the demo been deployed?).");
}

const reverted: boolean = await ethers.provider.send("evm_revert", [
  saved!.snapshotId,
]);
if (!reverted) {
  fail("the snapshot is not known to this node (was the node restarted?).");
}

// Sanity check: the contract exists again in the reverted state.
if ((await ethers.provider.getCode(saved!.address)) === "0x") {
  fail(`no contract found at ${saved!.address} after revert.`);
}

const snapshotId: string = await ethers.provider.send("evm_snapshot", []);
await writeFile(
  SNAPSHOT_FILE,
  JSON.stringify({ snapshotId, address: saved!.address }, null, 2) + "\n",
);

const tickets = await ethers.getContractAt("TicketResale", saved!.address);
const all = await tickets.getAllTickets();
console.log("Demo reset to freshly seeded state.");
console.log(`Contract address : ${saved!.address} (unchanged)`);
console.log(
  `Tickets          : ${all.length} total, ${all.filter((t) => t.isSold).length} sold`,
);
