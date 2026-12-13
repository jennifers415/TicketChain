import { eth } from "../lib/contract.js";

const STATUS = {
  checking: { label: "Checking", cls: "tx-pending", hint: "Checking the transaction against the contract…" },
  signing: { label: "Confirm in MetaMask", cls: "tx-pending", hint: "Approve the request in your MetaMask window." },
  pending: { label: "Pending", cls: "tx-pending" },
  success: { label: "Confirmed", cls: "tx-success" },
  rejected: { label: "Rejected", cls: "tx-rejected" },
  reverted: { label: "Rejected by contract", cls: "tx-reverted" },
  failed: { label: "Failed", cls: "tx-reverted" },
};

const STEPS = ["checking", "signing", "pending", "success"];
const STEP_LABELS = ["Check", "Sign", "Mine"];

const CAP_REASON = "Price above resale cap";
const VISIBLE = 3; // newest first; older entries stay dismissible but hidden

function Progress({ status }) {
  const at = STEPS.indexOf(status);
  if (at < 0) return null;
  return (
    <ol className="tx-steps" aria-hidden="true">
      {STEP_LABELS.map((label, i) => (
        <li key={label} className={i < at ? "done" : i === at ? "active" : ""}>{label}</li>
      ))}
    </ol>
  );
}

/** Extra-clear explanation for the central demo case: a resale price above the cap. */
function CapViolation({ tx }) {
  return (
    <div className="tx-cap-detail">
      <div>
        <span className="field-label">Requested</span>
        <span className="tx-cap-value tx-cap-bad">{tx.meta?.price !== undefined ? eth(tx.meta.price) : "—"}</span>
      </div>
      <div>
        <span className="field-label">Maximum allowed</span>
        <span className="tx-cap-value">{tx.meta?.cap !== undefined ? eth(tx.meta.cap) : "the event's cap"}</span>
      </div>
    </div>
  );
}

export default function TxFeedback({ txs, onDismiss }) {
  if (txs.length === 0) return null;

  return (
    <section className="tx-panel" aria-live="polite" aria-label="Transaction status">
      {txs.slice(0, VISIBLE).map((tx) => {
        const s = STATUS[tx.status];
        const done = !["checking", "signing", "pending"].includes(tx.status);
        const capViolation = tx.status === "reverted" && tx.title?.includes(CAP_REASON);
        return (
          <div key={tx.id} className={`tx ${s.cls} ${capViolation ? "tx-cap" : ""}`}>
            <div className="tx-main">
              <span className="tx-status">
                {!done && <span className="spinner" aria-hidden="true" />}
                {s.label}
              </span>
              {done && (
                <button className="tx-close" onClick={() => onDismiss(tx.id)} aria-label="Dismiss">
                  ×
                </button>
              )}
            </div>
            <div className="tx-label">{tx.label}</div>
            <Progress status={tx.status} />
            {capViolation && <div className="tx-cap-headline">Resale price above this event's cap</div>}
            {tx.title && <div className="tx-title">{tx.title}</div>}
            {capViolation && <CapViolation tx={tx} />}
            {(tx.message || s.hint) && <div className="tx-message">{tx.message ?? s.hint}</div>}
            {tx.hash && (
              <div className="tx-hash">
                Tx <code>{tx.hash.slice(0, 10)}…{tx.hash.slice(-8)}</code>
                {tx.block && <> · block #{tx.block}</>}
              </div>
            )}
          </div>
        );
      })}
    </section>
  );
}
