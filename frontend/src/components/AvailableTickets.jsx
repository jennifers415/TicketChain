import { eth, sameAddress } from "../lib/contract.js";

/**
 * Primary sale. Unsold tickets at the same price are identical general
 * admission tickets, so they are shown as one card; "Buy ticket" purchases
 * the lowest unsold ticket ID (IDs stay visible in My tickets and the ledger).
 */
export default function AvailableTickets({ tickets, participant, organizer, account, canTransact, busy, onBuy }) {
  const available = tickets.filter((t) => !t.isSold);
  const isOrganizer = sameAddress(account, organizer);
  const limit = participant?.limit ?? 1n;

  // One group per distinct face value (normally a single group).
  const groups = [];
  for (const t of available) {
    const g = groups.find((x) => x.price === t.originalPrice);
    if (g) g.tickets.push(t);
    else groups.push({ price: t.originalPrice, tickets: [t] });
  }

  let warning = null;
  if (isOrganizer) warning = "The organizer cannot buy tickets; the contract rejects it.";
  else if (participant && !participant.id) warning = "Not a registered participant: the contract will reject a purchase.";
  else if (participant?.id && participant.holdings >= participant.limit)
    warning = `Limit reached (${participant.limit.toString()} per participant): the contract will reject another purchase.`;

  return (
    <section className="panel" aria-labelledby="available-heading">
      <div className="panel-head">
        <div>
          <p className="kicker">Primary sale · sold by the organizer</p>
          <h2 id="available-heading">Tickets</h2>
        </div>
      </div>

      {groups.length === 0 ? (
        <p className="empty">Sold out. Check the resale draws below.</p>
      ) : (
        <ul className="listings">
          {groups.map((g) => {
            const next = g.tickets[0];
            return (
              <li key={g.price.toString()} className="listing sale-card">
                <div className="listing-info">
                  <span className="listing-type">General admission</span>
                  <span className="listing-meta">
                    {g.tickets.length} remaining · limit {limit.toString()} per participant
                  </span>
                </div>
                <div className="listing-price">
                  <span className="price">{eth(g.price)}</span>
                  <span className="price-note">Face value</span>
                </div>
                <button
                  className="btn btn-primary"
                  disabled={!canTransact || busy}
                  onClick={() => onBuy(next)}
                  aria-label={`Buy ticket #${next.id} for ${eth(g.price)}`}
                >
                  Buy ticket
                </button>
              </li>
            );
          })}
        </ul>
      )}
      {warning && groups.length > 0 && <p className="hint hint-warn sale-warning">{warning}</p>}
    </section>
  );
}
