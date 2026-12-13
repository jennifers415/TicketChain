// Deploys the mock coordinator and TicketResale locally, registers participants, seeds tickets
// and exports addresses, ABIs and chain ID for the frontend. Usage: npm run deploy:local
// (optional env: RESALE_MARKUP_BPS=2000 for a 20% cap, ENTRY_WINDOW_SECONDS=30).

import { mkdir, readFile, writeFile } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { network } from "hardhat";

// Demo configuration
const EVENT_NAME = "Summer Music Festival";
const TICKET_COUNT = 5;
const TICKET_PRICE_ETH = "0.10";
// Event resale policy in basis points (0 = face value only, 500 = 5%, 2000 = 20%).
// Fixed at deployment; the contract has no way to change it afterwards.
const RESALE_MARKUP_BPS = BigInt(process.env.RESALE_MARKUP_BPS ?? "0");
const ENTRY_WINDOW_SECONDS = BigInt(process.env.ENTRY_WINDOW_SECONDS ?? "60");
const LOCAL_CHAIN_ID = 31337n; // Hardhat's local chain ID

// The frontend imports this file. It contains NO private keys.
const here = path.dirname(fileURLToPath(import.meta.url));
const EXPORT_FILE = path.resolve(
  here,
  "../../frontend/src/contracts/TicketResale.json",
);
const SNAPSHOT_FILE = path.resolve(here, "../.demo-snapshot.json");
const ARTIFACT_FILE = path.resolve(
  here,
  "../artifacts/contracts/TicketResale.sol/TicketResale.json",
);
const COORDINATOR_ARTIFACT_FILE = path.resolve(
  here,
  "../artifacts/contracts/mocks/MockRandomnessCoordinator.sol/MockRandomnessCoordinator.json",
);

const { ethers } = await network.create();

// Safety check: local chain only
const { chainId } = await ethers.provider.getNetwork();
if (chainId !== LOCAL_CHAIN_ID) {
  throw new Error(
    `Refusing to deploy: chain ID is ${chainId}, expected local Hardhat chain ${LOCAL_CHAIN_ID}.`,
  );
}

const [organizer, buyer, secondBuyer, unauthorized, thirdBuyer, fourthBuyer] =
  await ethers.getSigners();
const ticketPrice = ethers.parseEther(TICKET_PRICE_ETH);

// Opaque participant IDs (hashes). They stand in for an external identity
// check; no names or personal data go on-chain. Account #3 stays unregistered.
const PARTICIPANTS = [
  { label: "P-001", wallet: buyer },
  { label: "P-002", wallet: secondBuyer },
  { label: "P-003", wallet: thirdBuyer },
  { label: "P-004", wallet: fourthBuyer },
].map((p) => ({ ...p, id: ethers.id(`ticketchain-participant:${p.label}`) }));

// Deploy
console.log("Deploying MockRandomnessCoordinator (LOCAL TESTING ONLY, not secure randomness)...");
const coordinator = await ethers.deployContract("MockRandomnessCoordinator", [], organizer);
await coordinator.waitForDeployment();
const coordinatorAddress = await coordinator.getAddress();

console.log(`Deploying TicketResale for "${EVENT_NAME}"...`);
const tickets = await ethers.deployContract(
  "TicketResale",
  [EVENT_NAME, TICKET_COUNT, RESALE_MARKUP_BPS, ENTRY_WINDOW_SECONDS, coordinatorAddress],
  organizer,
);
await tickets.waitForDeployment();
const address = await tickets.getAddress();
const deploymentBlock = (await tickets.deploymentTransaction()!.wait())!
  .blockNumber;

// Register participants (simulated identity check)
for (const p of PARTICIPANTS) {
  await (await tickets.connect(organizer).registerParticipant(p.wallet.address, p.id)).wait();
  console.log(`  Registered participant ${p.label} -> ${p.wallet.address}`);
}

// Seed tickets
for (let i = 1; i <= TICKET_COUNT; i++) {
  const tx = await tickets.connect(organizer).createTicket(ticketPrice);
  await tx.wait();
  console.log(`  Created ticket #${i} at ${TICKET_PRICE_ETH} ETH`);
}

// Export for the frontend
const artifact = JSON.parse(await readFile(ARTIFACT_FILE, "utf8"));
const coordinatorArtifact = JSON.parse(await readFile(COORDINATOR_ARTIFACT_FILE, "utf8"));

const exported = {
  contractName: "TicketResale",
  address,
  chainId: Number(chainId),
  rpcUrl: "http://127.0.0.1:8545",
  deploymentBlock,
  deployedAt: new Date().toISOString(),
  event: {
    name: EVENT_NAME,
    ticketCount: TICKET_COUNT,
    ticketPriceWei: ticketPrice.toString(), // string: JSON cannot hold bigint
    maxMarkupBps: Number(RESALE_MARKUP_BPS),
    entryWindowSeconds: Number(ENTRY_WINDOW_SECONDS),
  },
  // Public addresses only, so the UI can label demo roles. No private keys.
  demoAccounts: {
    organizer: organizer.address,
    buyer: buyer.address,
    secondBuyer: secondBuyer.address,
    unauthorized: unauthorized.address,
    thirdBuyer: thirdBuyer.address,
    fourthBuyer: fourthBuyer.address,
  },
  // Opaque participant IDs registered on-chain (public on-chain data anyway).
  participants: PARTICIPANTS.map((p) => ({ label: p.label, id: p.id, wallet: p.wallet.address })),
  abi: artifact.abi,
  randomness: {
    contractName: "MockRandomnessCoordinator",
    note: "Local testing infrastructure only; not secure randomness.",
    address: coordinatorAddress,
    abi: coordinatorArtifact.abi,
  },
};

await mkdir(path.dirname(EXPORT_FILE), { recursive: true });
await writeFile(EXPORT_FILE, JSON.stringify(exported, null, 2) + "\n");

// Snapshot for `npm run reset:local`
// Local-only file (gitignored); holds a node-side snapshot ID, no secrets.
const snapshotId: string = await ethers.provider.send("evm_snapshot", []);
await writeFile(
  SNAPSHOT_FILE,
  JSON.stringify({ snapshotId, address }, null, 2) + "\n",
);

// Summary
const maxResale = await tickets.maxResalePrice(1);
console.log("\n=== Deployment complete (local Hardhat chain) ===");
console.log(`Contract address : ${address}`);
console.log(`Chain ID         : ${chainId}`);
console.log(`RPC URL          : http://127.0.0.1:8545`);
console.log(`Event            : ${await tickets.eventName()}`);
console.log(`Tickets          : ${await tickets.ticketCount()} x ${TICKET_PRICE_ETH} ETH`);
console.log(`Resale policy    : max markup ${Number(RESALE_MARKUP_BPS) / 100}% (${RESALE_MARKUP_BPS} bps) -> max resale ${ethers.formatEther(maxResale)} ETH`);
console.log(`Entry window     : ${ENTRY_WINDOW_SECONDS} s per resale draw`);
console.log(`Randomness       : MockRandomnessCoordinator at ${coordinatorAddress} (local testing only)`);
console.log("\nDemo accounts (Hardhat default test accounts, test ETH only):");
console.table({
  "Organizer / verifier (#0)": organizer.address,
  "Buyer, P-001 (#1)": buyer.address,
  "Second buyer, P-002 (#2)": secondBuyer.address,
  "Unauthorized, not registered (#3)": unauthorized.address,
  "Third buyer, P-003 (#4)": thirdBuyer.address,
  "Fourth buyer, P-004 (#5)": fourthBuyer.address,
});
console.log(`Frontend config written to: ${path.relative(process.cwd(), EXPORT_FILE)}`);
console.log("Private keys for these accounts are printed by `npm run chain`; never put them in frontend files.");
console.log("Reset demo state at any time with: npm run reset:local");
