import { useState } from "react";
import { deployment, eth, roleOf, sameAddress, shortAddress } from "../lib/contract.js";

/** Ticket lifecycle state, from on-chain fields only. */
function status(t) {
  if (!t.isSold) return { key: "available", label: "Available" };
  if (t.redeemed) return { key: "redeemed", label: "Redeemed" };
  if (t.isListed) return { key: "listed", label: `In resale draw · ${eth(t.resalePrice)}` };
  return { key: "owned", label: "Owned" };
}

/** Short address with a button that copies the full address. */
function Address({ value, label }) {
  const [copied, setCopied] = useState(null); // null | "ok" | "fail"
  const copy = async () => {
    try {
      await navigator.clipboard.writeText(value);
      setCopied("ok");
    } catch {
      setCopied("fail");
    }
    setTimeout(() => setCopied(null), 1500);
  };
  return (
    <span className="addr">
      <code title={value}>{shortAddress(value)}</code>
      <button type="button" className="copy-btn" onClick={copy} aria-label={`Copy full ${label} address`}>
        {copied === "ok" ? "Copied" : copied === "fail" ? "Copy failed" : "Copy"}
      </button>
      <span className="sr-only" aria-live="polite">
        {copied === "ok" ? `${label} address copied` : ""}
      </span>
    </span>
  );
}

const percent = (bps) => {
  const pct = Number(bps) / 100;
  return pct === 0 ? "0% (face value only)" : `${pct}%`;
};

/** Collapsible technical details: contract, resale policy, ledger and assumptions. */
export default function Verification({ state, account }) {
  const { tickets, organizer, maxTickets, maxMarkupBps, entryWindow, randomnessTimeout, blockNumber } = state;
  const limit = state.maxPerParticipant ?? state.participant?.limit;

  return (
    <details className="ledger verification">
      <summary>
        <span className="verification-title">On-chain verification</span>
        <span className="verification-sub">Contract, resale policy and ticket ledger</span>
      </summary>

      <div className="verif-body">
        <h3 className="verif-head">Contract</h3>
        <dl className="tech-grid">
          <div><dt>Contract</dt><dd><Address value={deployment.address} label="contract" /></dd></div>
          <div><dt>Organizer</dt><dd><Address value={organizer} label="organizer" /></dd></div>
          <div><dt>Network</dt><dd>Hardhat Local · chain {deployment.chainId}</dd></div>
          <div><dt>Latest block read</dt><dd>#{blockNumber}</dd></div>
          <div><dt>Randomness provider</dt><dd>Mock coordinator (local testing only)</dd></div>
          <div><dt>Ticket capacity</dt><dd>{tickets.length} issued of {maxTickets.toString()}</dd></div>
        </dl>

        <h3 className="verif-head">Resale policy</h3>
        <dl className="tech-grid">
          <div><dt>Maximum markup</dt><dd>{percent(maxMarkupBps)}</dd></div>
          <div><dt>Entry window</dt><dd>{entryWindow} s</dd></div>
          {limit !== undefined && (
            <div><dt>Participant limit</dt><dd>{limit.toString()} ticket or pending entry</dd></div>
          )}
        </dl>

        <details className="subdetails">
          <summary>Advanced details</summary>
          <dl className="tech-grid tech-raw">
            <div><dt>RPC endpoint</dt><dd><code>{deployment.rpcUrl}</code></dd></div>
            <div><dt>Chain ID</dt><dd><code>{deployment.chainId}</code></dd></div>
            <div>
              <dt>Randomness coordinator</dt>
              <dd><Address value={deployment.randomness.address} label="randomness coordinator" /></dd>
            </div>
            <div><dt>maxMarkupBps</dt><dd><code>{maxMarkupBps.toString()}</code></dd></div>
            <div><dt>entryWindow</dt><dd><code>{entryWindow}</code> seconds</dd></div>
            {limit !== undefined && (
              <div><dt>MAX_PER_PARTICIPANT</dt><dd><code>{limit.toString()}</code></dd></div>
            )}
            <div><dt>RANDOMNESS_TIMEOUT</dt><dd><code>{randomnessTimeout}</code> seconds</dd></div>
            <div><dt>maxTickets</dt><dd><code>{maxTickets.toString()}</code></dd></div>
          </dl>
        </details>

        <h3 className="verif-head">
          Ticket ledger <span className="verif-count">· {tickets.length} issued</span>
        </h3>
        <div className="table-scroll">
          <table>
            <thead>
              <tr><th>ID</th><th>Original price</th><th>Owner</th><th>Status</th></tr>
            </thead>
            <tbody>
              {tickets.map((t) => {
                const s = status(t);
                const role = roleOf(t.owner);
                const mine = sameAddress(t.owner, account);
                return (
                  <tr key={t.id} className={mine ? "row-mine" : ""}>
                    <td>#{t.id.toString()}</td>
                    <td>{eth(t.originalPrice)}</td>
                    <td>
                      {role && <span className="owner-role">{role}</span>}
                      {mine && <span className="you-label"> · you</span>}
                      <code className={role ? "owner-addr" : ""} title={t.owner}>{shortAddress(t.owner)}</code>
                    </td>
                    <td><span className={`lifecycle lifecycle-${s.key}`}>{s.label}</span></td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>

        <details className="subdetails">
          <summary>Technical assumptions &amp; limitations</summary>
          <dl className="tech-notes">
            <div><dt>Environment</dt><dd>Local Hardhat network, test ETH only. The contract enforces the rules; this site cannot override them.</dd></div>
            <div><dt>Identity</dt><dd>Simulated: organizer-assigned participant IDs. Not proof of unique people.</dd></div>
            <div><dt>Randomness</dt><dd>Local mock that anyone can fulfil. Not secure; production needs verifiable randomness.</dd></div>
            <div><dt>Off-chain payments</dt><dd>Side payments outside the contract cannot be observed or prevented.</dd></div>
            <div><dt>Organizer trust</dt><dd>Controls the registry and admission. The resale cap is fixed at deployment.</dd></div>
          </dl>
        </details>
      </div>
    </details>
  );
}
