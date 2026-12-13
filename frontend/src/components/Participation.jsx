import { participantLabel, sameAddress } from "../lib/contract.js";
import { pendingEntries } from "../lib/draws.js";

/** Compact eligibility status for the connected wallet. */
export default function Participation({ account, organizer, participant, allocations }) {
  let chip = null;
  let body;
  if (!account) body = <p className="empty">Connect your wallet to see your eligibility.</p>;
  else if (sameAddress(account, organizer)) {
    chip = <span className="chip chip-neutral">Organizer</span>;
    body = <p className="card-text">Manages the registry and admission. Cannot buy tickets.</p>;
  } else if (!participant) body = <p className="card-text muted">Loading…</p>;
  else if (!participant.id) {
    chip = <span className="chip chip-bad">Not registered</span>;
    body = <p className="card-text">This wallet cannot buy tickets or enter resale draws.</p>;
  } else {
    const full = participant.holdings >= participant.limit;
    chip = <span className={`chip ${full ? "chip-warn" : "chip-success"}`}>{full ? "Limit reached" : "Eligible"}</span>;
    body = (
      <dl className="kv">
        <div>
          <dt>Participant ID</dt>
          <dd title={participant.id}>{participantLabel(participant.id)}</dd>
        </div>
        <div>
          <dt>Ticket allowance</dt>
          <dd>
            {participant.holdings.toString()} / {participant.limit.toString()} used
          </dd>
        </div>
        <div>
          <dt>Pending entries</dt>
          <dd>{pendingEntries(allocations).length}</dd>
        </div>
      </dl>
    );
  }

  return (
    <section className="panel panel-side" aria-labelledby="participation-heading">
      <div className="card-head">
        <h2 id="participation-heading">Eligibility</h2>
        {chip}
      </div>
      {body}
      <details className="disclosure">
        <summary>Simulated identity verification</summary>
        <p>
          The organizer links each wallet to an opaque participant ID, standing in for an external
          identity check. Holdings and draw entries count against that ID. It does not prove that
          participants are unique people.
        </p>
      </details>
    </section>
  );
}
