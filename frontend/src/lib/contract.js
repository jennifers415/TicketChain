// Everything the UI needs to talk to the TicketResale contract.
// Reads go straight to the local Hardhat node, so on-chain data shows before a wallet connects.
// Writes are signed by the user's MetaMask account.

import { BrowserProvider, Contract, JsonRpcProvider, formatEther } from "ethers";
import deployment from "../contracts/TicketResale.json";

export { deployment };
export const EXPECTED_CHAIN_ID = deployment.chainId; // 31337
export const EXPECTED_CHAIN_HEX = "0x" + EXPECTED_CHAIN_ID.toString(16);

// cacheTimeout -1: always ask the node, never show cached (stale) values.
export const readProvider = new JsonRpcProvider(
  deployment.rpcUrl,
  EXPECTED_CHAIN_ID,
  { staticNetwork: true, cacheTimeout: -1 },
);

export const readContract = new Contract(
  deployment.address,
  deployment.abi,
  readProvider,
);

// Mock randomness coordinator (LOCAL TESTING ONLY, not secure randomness).
export const readCoordinator = new Contract(
  deployment.randomness.address,
  deployment.randomness.abi,
  readProvider,
);

// Allocation (resale draw) status, mirrors TicketResale.Status.
export const DRAW = { NONE: 0, OPEN: 1, AWAITING: 2, SETTLED: 3, CANCELLED: 4, FAILED: 5 };

/**
 * Fresh contract instance bound to the account the page shows, so it never signs with a stale account.
 * Throws if MetaMask has not authorized `account` for this site.
 */
export async function getSignerContract(account, target = "market") {
  const provider = new BrowserProvider(window.ethereum);
  const signer = await provider.getSigner(account);
  return target === "randomness"
    ? new Contract(deployment.randomness.address, deployment.randomness.abi, signer)
    : new Contract(deployment.address, deployment.abi, signer);
}

/** Load the full dashboard state from the blockchain. */
export async function loadChainState(account) {
  const code = await readProvider.getCode(deployment.address);
  if (code === "0x") {
    throw new Error(
      `No contract at ${deployment.address}. Run "npm run deploy:local" in the blockchain folder.`,
    );
  }

  const [eventName, organizer, maxTickets, maxMarkupBps, entryWindow, timeout, rawTickets, rawAllocations, latest] =
    await Promise.all([
      readContract.eventName(),
      readContract.organizer(),
      readContract.maxTickets(),
      readContract.maxMarkupBps(),
      readContract.entryWindow(),
      readContract.RANDOMNESS_TIMEOUT(),
      readContract.getAllTickets(),
      readContract.getAllAllocations(),
      readProvider.getBlock("latest"),
    ]);

  // Participant registry entry for the connected wallet (opaque ID, no personal data).
  const participantId = account ? await readContract.participantOf(account) : null;
  const registered = !!participantId && participantId !== ZERO_ID;
  const [holdings, limit] = await Promise.all([
    registered ? readContract.holdings(participantId) : 0n,
    readContract.MAX_PER_PARTICIPANT(),
  ]);

  const allocations = await Promise.all(
    rawAllocations.map(async (a) => {
      const myEntry = !!account && a.entrants.some((e) => sameAddress(e, account));
      return {
        id: a.id,
        ticketId: a.ticketId,
        seller: a.seller,
        price: a.price,
        deadline: Number(a.deadline),
        status: Number(a.status),
        requestId: a.requestId,
        requestedAt: Number(a.requestedAt),
        winner: a.winner,
        randomWord: a.randomWord,
        entrants: [...a.entrants],
        myEntry,
        myRefundClaimed: myEntry ? await readContract.refundClaimed(a.id, account) : false,
      };
    }),
  );

  // Max resale price comes from the contract itself (same integer maths).
  const caps = await Promise.all(
    rawTickets.map((t) => readContract.maxResalePrice(t.id)),
  );

  const tickets = rawTickets.map((t, i) => ({
    id: t.id,
    originalPrice: t.originalPrice,
    owner: t.owner,
    isSold: t.isSold,
    isListed: t.isListed,
    resalePrice: t.resalePrice,
    maxResalePrice: caps[i],
    redeemed: t.redeemed,
    allocation: allocations.find((a) => a.id === t.allocationId && t.allocationId !== 0n) ?? null,
  }));

  const credit = account ? await readContract.pendingWithdrawals(account) : 0n;

  return {
    eventName,
    organizer,
    maxTickets,
    maxMarkupBps,
    entryWindow: Number(entryWindow),
    randomnessTimeout: Number(timeout),
    maxPerParticipant: limit, // MAX_PER_PARTICIPANT (same for every account)
    tickets,
    allocations,
    participant: { id: registered ? participantId : null, holdings, limit },
    credit,
    account: account ?? null, // which account `credit` and `participant` belong to
    blockNumber: latest.number,
    blockTime: latest.timestamp,
  };
}

// Formatting helpers

export const eth = (wei) => `${formatEther(wei)} ETH`;

const ZERO_ID = "0x" + "0".repeat(64);

/** Resale policy as text, e.g. "+20%" or "+0% (face value)". `bps` is basis points. */
export const markupText = (bps) => {
  const pct = Number(bps) / 100;
  return pct === 0 ? "+0% (face value)" : `+${pct}%`;
};

/** Cap as a phrase: "no higher than face value" or "at most 20% over face value". */
export const capPhrase = (bps) =>
  Number(bps) === 0 ? "no higher than face value" : `at most ${Number(bps) / 100}% over face value`;

/** Participant label from the deployment export ("P-001"), or a short ID. */
export function participantLabel(id) {
  const p = (deployment.participants ?? []).find((x) => x.id.toLowerCase() === (id ?? "").toLowerCase());
  return p ? p.label : id ? `${id.slice(0, 10)}…` : "";
}

export const shortAddress = (a) => (a ? `${a.slice(0, 6)}…${a.slice(-4)}` : "");

export const sameAddress = (a, b) =>
  !!a && !!b && a.toLowerCase() === b.toLowerCase();

const ROLE_LABELS = {
  organizer: "Organizer",
  buyer: "Buyer",
  secondBuyer: "Second buyer",
  unauthorized: "Unregistered user",
  thirdBuyer: "Third buyer",
  fourthBuyer: "Fourth buyer",
};

/** Demo role for an address (from the deployment export), if any. */
export function roleOf(address) {
  for (const [key, addr] of Object.entries(deployment.demoAccounts ?? {})) {
    if (sameAddress(addr, address)) return ROLE_LABELS[key];
  }
  return null;
}

// Turning errors into explanations for the audience

// Every `require(...)` message in TicketResale.sol, with a plain explanation.
const CONTRACT_ERRORS = {
  "Price above resale cap":
    "Resale restriction: the price is above this event's cap, which is set relative to the ticket's ORIGINAL price. The contract enforces it on every resale.",
  "Not a registered participant":
    "This wallet is not in the event's participant registry, so it cannot buy tickets or enter resale draws.",
  "Participant limit reached":
    "Each participant may hold one ticket or one pending draw entry at a time. Claim any refunds owed to you to free your slot.",
  "Already entered": "This participant has already entered this draw.",
  "Seller cannot enter": "Sellers cannot enter the draw for their own ticket.",
  "Entry window closed": "The entry window for this draw has closed.",
  "Entry window still open": "The draw can be closed only after its entry window ends.",
  "Draw already closed": "This draw is already closed: the entrant set is frozen.",
  "Entries already received": "A listing cannot be cancelled after someone has entered its draw.",
  "Already listed": "This ticket already has an open resale draw. Its price cannot change once listed.",
  "Not awaiting randomness": "This draw is not waiting for randomness.",
  "Randomness not timed out": "Randomness can still arrive; the draw can be cancelled only after the timeout.",
  "Draw not finished": "Refunds open once the draw is settled or has failed.",
  "Did not enter": "This account did not enter this draw.",
  "Winner has no refund": "The winner's deposit paid for the ticket.",
  "Refund already claimed": "This refund was already paid.",
  "Ticket already redeemed": "This ticket was already used for admission and cannot be redeemed or resold.",
  "Ticket in a resale draw": "A ticket in an active resale draw cannot be redeemed.",
  "Participant does not hold this ticket":
    "The participant ID presented does not belong to the ticket's current holder.",
  "Only coordinator": "Only the randomness coordinator can deliver randomness.",
  "Unknown request": "The randomness coordinator has no such request.",
  "Already fulfilled": "Randomness for this draw was already delivered.",
  "Price must be > 0": "The resale price must be greater than zero.",
  "Ticket not purchased yet":
    "Only tickets bought from the organizer can be resold.",
  "Not ticket owner":
    "Only the current owner of this ticket can list it or cancel its listing.",
  "Ticket not listed":
    "This ticket has no open resale draw (it was cancelled or already settled).",
  "Ticket already sold":
    "This ticket was already sold by the organizer. Look for it in the resale marketplace instead.",
  "Organizer cannot buy": "The organizer cannot buy their own tickets.",
  "Incorrect payment":
    "The ETH sent does not exactly match the on-chain price. The price may have just changed; data has been refreshed.",
  "Nothing to withdraw": "This account has no credited ETH to withdraw.",
  "Ticket does not exist": "There is no ticket with this ID.",
  "Only organizer": "Only the event organizer can do this.",
  "All tickets created": "The event's ticket limit has been reached.",
  "Reentrant call": "Blocked by the contract's reentrancy protection.",
  "Transfer failed": "The ETH transfer to your account failed.",
};

/** Collect every message string nested anywhere inside an error object. */
function collectMessages(err, out = [], depth = 0) {
  if (!err || depth > 5) return out;
  if (typeof err === "string") {
    out.push(err);
    return out;
  }
  if (typeof err !== "object") return out;
  for (const key of ["reason", "shortMessage", "message", "data"]) {
    if (typeof err[key] === "string") out.push(err[key]);
  }
  for (const key of ["info", "error", "data", "cause", "payload"]) {
    if (err[key] && typeof err[key] === "object") {
      collectMessages(err[key], out, depth + 1);
    }
  }
  return out;
}

/**
 * The most specific message in a wrapped error. MetaMask/ethers often wrap the
 * real cause in generic text like "Internal JSON-RPC error" or
 * "could not coalesce error", so skip those.
 */
function innermostMessage(err) {
  const generic = /internal json-rpc error|could not coalesce error|^0x[0-9a-f]*$/i;
  const specific = collectMessages(err).filter((m) => m && !generic.test(m));
  return specific.at(-1) ?? err?.shortMessage ?? err?.message ?? String(err);
}

/**
 * Classify an error from ethers / MetaMask.
 * Returns { kind: "rejected" | "reverted" | "failed", title, message }.
 */
export function explainError(err) {
  const code = err?.code ?? err?.info?.error?.code ?? err?.error?.code;
  if (code === "ACTION_REJECTED" || code === 4001) {
    return {
      kind: "rejected",
      title: "Rejected in MetaMask",
      message: "You declined the request in MetaMask. Nothing was sent.",
    };
  }

  const text = collectMessages(err).join(" | ");

  for (const [reason, explanation] of Object.entries(CONTRACT_ERRORS)) {
    if (text.includes(reason)) {
      return {
        kind: "reverted",
        title: `Rejected by the smart contract: "${reason}"`,
        message: explanation,
      };
    }
  }

  if (/insufficient funds/i.test(text)) {
    return {
      kind: "failed",
      title: "Insufficient funds",
      message: "This account does not have enough test ETH for the price plus gas.",
    };
  }
  // MetaMask's own circuit breaker after repeated failed RPC requests.
  if (/too many errors|circuit/i.test(text)) {
    return {
      kind: "failed",
      title: "MetaMask paused its connection to Hardhat Local",
      message:
        "MetaMask saw repeated errors from the local network (usually after the chain was restarted) and is temporarily refusing requests. " +
        "In MetaMask, delete the Hardhat Local network, then click \"Switch to Hardhat Local\" here to add it again, and clear activity tab data. " +
        "If it persists, fully quit and reopen the browser.",
    };
  }

  // MetaMask still holds data from a previous run of the local chain.
  if (/nonce|block tag|block number|blockhash/i.test(text)) {
    return {
      kind: "failed",
      title: "MetaMask has stale data from an earlier local chain",
      message:
        "The local blockchain was restarted or reset. In MetaMask: Settings → Advanced → Clear activity tab data, then retry. " +
        `(Details: ${innermostMessage(err)})`,
    };
  }
  if (/failed to fetch|ECONNREFUSED|connection refused/i.test(text)) {
    return {
      kind: "failed",
      title: "Cannot reach the local blockchain",
      message: `Is "npm run chain" running at ${deployment.rpcUrl}?`,
    };
  }

  return {
    kind: "failed",
    title: "Transaction failed",
    message: innermostMessage(err),
  };
}
