import { DRAW, eth } from "../lib/contract.js";
import { drawState, remaining, useNow } from "../lib/draws.js";
import { Chip, Party } from "./DrawParts.jsx";

/** Resale price relative to face value, e.g. "+20%" or "−20%" (one decimal max). */
function markupLabel(resale, original) {
  const bps = ((resale - original) * 10000n) / original; // basis points, integer maths
  const pct = Number(bps) / 100;
  const text = Number.isInteger(pct) ? String(Math.abs(pct)) : Math.abs(pct).toFixed(1);
  if (pct === 0) return "Face value";
  return `${pct > 0 ? "+" : "−"}${text}% vs face value`;
}

function DrawCard({ t, a, account, chainTime, entryWindow, randomnessTimeout, canTransact, busy, actions }) {
  const now = useNow(chainTime);
  const state = drawState(a, account, now, randomnessTimeout);
  const n = a.entrants.length;
  const disabled = !canTransact || busy;
  const left = a.deadline - now;
  const pct = left > 0 ? Math.min(100, (left / entryWindow) * 100) : 0;

  let timing;
  if (a.status === DRAW.OPEN && left > 0) timing = `Closes in ${remaining(left)}`;
  else if (a.status === DRAW.OPEN) timing = "Entry window ended";
  else timing = "Entries frozen";

  return (
    <li className="draw-card">
      <div className="draw-top">
        <div className="draw-title">
          <span className="listing-type">Ticket #{t.id.toString()} · General admission</span>
          <span className="listing-meta">
            Seller <Party addr={a.seller} account={account} />
          </span>
        </div>
        <Chip state={state} />
      </div>

      <div className="draw-mid">
        <div className="draw-price">
          <span className="price">{eth(a.price)}</span>
          <span className="price-note">
            {markupLabel(a.price, t.originalPrice)} · max {eth(t.maxResalePrice)}
          </span>
        </div>
        <dl className="draw-stats">
          <div>
            <dt>Time</dt>
            <dd>{timing}</dd>
          </div>
          <div>
            <dt>Entrants</dt>
            <dd>
              {n} · {eth(a.price * BigInt(n))} held
            </dd>
          </div>
        </dl>
      </div>

      {a.status === DRAW.OPEN && (
        <div
          className="draw-progress"
          role="progressbar"
          aria-label="Entry window remaining"
          aria-valuemin={0}
          aria-valuemax={100}
          aria-valuenow={Math.round(pct)}
        >
          <span style={{ width: `${pct}%` }} />
        </div>
      )}

      <div className="draw-actions">
        <p className="draw-note">
          {a.status === DRAW.AWAITING
            ? "Mock randomness (local testing). If none arrives in time, every entrant is refunded."
            : "Entering escrows the price. If you are not selected, it is refunded in full."}
        </p>
        {state.key === "open" && (
          <button
            className="btn btn-primary"
            disabled={disabled}
            onClick={() => actions.onEnter(t)}
            aria-label={`Enter resale draw for ticket #${t.id} (deposit ${eth(a.price)})`}
          >
            Enter draw
          </button>
        )}
        {state.key === "entered" && <span className="draw-hint">{eth(a.price)} in escrow</span>}
        {state.key === "closable" && (
          <button className="btn btn-primary" disabled={disabled} onClick={() => actions.onClose(t)}>
            Close entries &amp; request randomness
          </button>
        )}
        {state.key === "awaiting" && (
          <button className="btn btn-primary" disabled={disabled} onClick={() => actions.onDraw(a)}>
            Draw winner (mock randomness)
          </button>
        )}
        {state.key === "expired" && (
          <button className="btn btn-secondary" disabled={disabled} onClick={() => actions.onExpire(a)}>
            Cancel draw (randomness timed out)
          </button>
        )}
      </div>
    </li>
  );
}

function ResultRow({ a, account }) {
  let text;
  if (a.status === DRAW.SETTLED) {
    const n = a.entrants.length;
    text = (
      <>
        Allocated to <Party addr={a.winner} account={account} /> out of {n}{" "}
        {n === 1 ? "entrant" : "entrants"}{" "}
        <span className="muted">
          (entrant index {(a.randomWord % BigInt(n)).toString()} = random word mod {n})
        </span>
      </>
    );
  } else if (a.status === DRAW.FAILED) {
    text = "Failed: randomness timed out. Ticket stayed with the seller; entrants are refunded.";
  } else {
    text = "Cancelled by the seller before any entry.";
  }

  return (
    <li className="draw-result">
      <span className="listing-meta">
        Draw #{a.id.toString()} · Ticket #{a.ticketId.toString()} · {eth(a.price)}
      </span>
      <span>{text}</span>
    </li>
  );
}

export default function Marketplace({ chain, account, canTransact, busy, actions }) {
  const { tickets, allocations, entryWindow, randomnessTimeout, blockTime } = chain;
  const active = tickets.filter((t) => t.isListed && t.allocation);
  const finished = allocations
    .filter((a) => a.status === DRAW.SETTLED || a.status === DRAW.FAILED || a.status === DRAW.CANCELLED)
    .slice(-5)
    .reverse();

  return (
    <section className="panel panel-resale" aria-labelledby="resale-heading">
      <div className="panel-head">
        <div>
          <p className="kicker kicker-resale">Fan-to-fan resale</p>
          <h2 id="resale-heading">Resale draws</h2>
        </div>
        <p className="panel-note">Fixed price · {entryWindow} s entries · random winner</p>
      </div>

      {active.length === 0 ? (
        <p className="empty">No resale draws are open right now.</p>
      ) : (
        <ul className="draw-cards">
          {active.map((t) => (
            <DrawCard
              key={t.id}
              t={t}
              a={t.allocation}
              account={account}
              chainTime={blockTime}
              entryWindow={entryWindow}
              randomnessTimeout={randomnessTimeout}
              canTransact={canTransact}
              busy={busy}
              actions={actions}
            />
          ))}
        </ul>
      )}

      {finished.length > 0 && (
        <details className="results">
          <summary>Recent draw results ({finished.length})</summary>
          <ul className="draw-results">
            {finished.map((a) => (
              <ResultRow key={a.id} a={a} account={account} />
            ))}
          </ul>
        </details>
      )}
    </section>
  );
}
