import { useState } from "react";
import { deployment, roleOf, shortAddress } from "../lib/contract.js";

function AdmitRow({ t, canTransact, busy, onRedeem }) {
  const participants = deployment.participants ?? [];
  const [pid, setPid] = useState(participants[0]?.id ?? "");

  return (
    <li className="listing">
      <div className="listing-info">
        <span className="listing-type">Ticket #{t.id.toString()}</span>
        <span className="listing-meta">
          Holder <code title={t.owner}>{shortAddress(t.owner)}</code>
          {roleOf(t.owner) && <span className="muted"> · {roleOf(t.owner)}</span>}
        </span>
      </div>
      {t.redeemed ? (
        <span className="status status-listed">Redeemed · admitted</span>
      ) : (
        <>
          <label className="input-wrap">
            <select value={pid} onChange={(e) => setPid(e.target.value)} aria-label={`Participant ID presented for ticket ${t.id}`}>
              {participants.map((p) => (
                <option key={p.id} value={p.id}>
                  {p.label} presented
                </option>
              ))}
            </select>
          </label>
          <button className="btn btn-primary" disabled={!canTransact || busy || t.isListed} onClick={() => onRedeem(t, pid)}>
            Verify &amp; admit
          </button>
        </>
      )}
    </li>
  );
}

/** Simulated venue check, shown to the organizer (who acts as admission verifier). */
export default function Admission({ tickets, ...rest }) {
  const sold = tickets.filter((t) => t.isSold);
  return (
    <section className="panel" aria-labelledby="admission-heading">
      <div className="panel-head">
        <div>
          <p className="kicker">Venue entry (simulated)</p>
          <h2 id="admission-heading">Admission check</h2>
        </div>
        <p className="panel-note">
          The organizer acts as a trusted admission verifier: they record which participant ID was
          presented at the gate. A real venue would need to check the attendee&apos;s real-world
          identity or a verifiable credential; a wallet alone does not prove who is at the door.
        </p>
      </div>
      {sold.length === 0 ? (
        <p className="empty">No tickets have been sold yet.</p>
      ) : (
        <ul className="listings">
          {sold.map((t) => (
            <AdmitRow key={t.id} t={t} {...rest} />
          ))}
        </ul>
      )}
    </section>
  );
}
