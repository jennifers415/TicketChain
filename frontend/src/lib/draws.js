import { useEffect, useState } from "react";
import { DRAW, sameAddress } from "./contract.js";

/** Current time in seconds, ticking once a second (for entry-window countdowns). */
export function useNow(chainTime = 0) {
  const [now, setNow] = useState(() => Math.floor(Date.now() / 1000));
  useEffect(() => {
    const timer = setInterval(() => setNow(Math.floor(Date.now() / 1000)), 1000);
    return () => clearInterval(timer);
  }, []);
  // Local Hardhat time can run ahead of the wall clock (evm_increaseTime).
  return Math.max(now, Number(chainTime));
}

/**
 * Display state of one resale draw for the connected account.
 * Derived only from on-chain fields; `tone` picks the status chip colour.
 */
export function drawState(a, account, now, randomnessTimeout) {
  const isSeller = sameAddress(a.seller, account);
  const won = a.status === DRAW.SETTLED && sameAddress(a.winner, account);

  if (a.status === DRAW.OPEN) {
    if (now >= a.deadline) return { key: "closable", label: "Entries closed", tone: "neutral" };
    if (isSeller) return { key: "own", label: "Your listing", tone: "neutral" };
    if (a.myEntry) return { key: "entered", label: "Entered", tone: "brand" };
    return { key: "open", label: "Open", tone: "success" };
  }
  if (a.status === DRAW.AWAITING) {
    if (now >= a.requestedAt + randomnessTimeout)
      return { key: "expired", label: "Expired · randomness timed out", tone: "warn" };
    return { key: "awaiting", label: "Awaiting randomness", tone: "warn" };
  }
  if (a.status === DRAW.SETTLED) {
    if (won) return { key: "won", label: "Allocated to you", tone: "success" };
    if (isSeller) return { key: "sold", label: "Settled · sold", tone: "success" };
    if (a.myEntry && !a.myRefundClaimed)
      return { key: "refund", label: "Not selected · refund available", tone: "brand" };
    if (a.myEntry) return { key: "refunded", label: "Not selected · refunded", tone: "neutral" };
    return { key: "settled", label: "Settled", tone: "neutral" };
  }
  if (a.status === DRAW.FAILED) {
    if (a.myEntry && !a.myRefundClaimed)
      return { key: "refund", label: "Failed · refund available", tone: "brand" };
    if (a.myEntry) return { key: "refunded", label: "Failed · refunded", tone: "neutral" };
    return { key: "failed", label: "Failed · no sale", tone: "bad" };
  }
  return { key: "cancelled", label: "Cancelled", tone: "neutral" };
}

/** Unclaimed refunds owed to the connected account (finished draws it entered but did not win). */
export const refundsOwed = (allocations, account) =>
  allocations.filter(
    (a) =>
      a.myEntry &&
      !a.myRefundClaimed &&
      (a.status === DRAW.SETTLED || a.status === DRAW.FAILED) &&
      !sameAddress(a.winner, account),
  );

/** Entries of the connected account still held in escrow (draw not finished). */
export const pendingEntries = (allocations) =>
  allocations.filter((a) => a.myEntry && (a.status === DRAW.OPEN || a.status === DRAW.AWAITING));

/** Compact remaining-time text: "42 s", "3 min 5 s". */
export function remaining(seconds) {
  const s = Math.max(0, Math.floor(seconds));
  if (s < 60) return `${s} s`;
  const m = Math.floor(s / 60);
  return s % 60 ? `${m} min ${s % 60} s` : `${m} min`;
}
