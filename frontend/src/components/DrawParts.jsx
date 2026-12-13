import { roleOf, sameAddress, shortAddress } from "../lib/contract.js";

/** Status chip for a draw state from lib/draws.js. */
export function Chip({ state }) {
  return <span className={`chip chip-${state.tone}`}>{state.label}</span>;
}

/** Short address with demo role and a "you" marker. */
export function Party({ addr, account }) {
  return (
    <>
      <code title={addr}>{shortAddress(addr)}</code>
      {roleOf(addr) && <span className="muted"> · {roleOf(addr)}</span>}
      {sameAddress(addr, account) && <span className="you-label"> · you</span>}
    </>
  );
}
