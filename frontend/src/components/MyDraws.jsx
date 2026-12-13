import { DRAW, eth, sameAddress } from "../lib/contract.js";
import { drawState, remaining, useNow } from "../lib/draws.js";
import { Chip } from "./DrawParts.jsx";

function DrawLine({ a, account, now, randomnessTimeout, canTransact, busy, onRefund }) {
  const state = drawState(a, account, now, randomnessTimeout);
  const n = a.entrants.length;
  const role = sameAddress(a.seller, account) ? "Your listing" : "Your entry";

  let detail;
  if (a.status === DRAW.OPEN && now < a.deadline) detail = `Closes in ${remaining(a.deadline - now)}`;
  else if (state.key === "won") detail = "Ticket transferred to you";
  else if (state.key === "sold") detail = "Proceeds credited to your balance";
  else if (state.key === "refund") detail = "Claim to get your deposit back and free your ticket allowance";
  else if (state.key === "refunded") detail = "Deposit returned to your wallet";
  else if (a.status === DRAW.FAILED) detail = "Ticket stayed with the seller";
  else if (a.status === DRAW.AWAITING) detail = "Entrant set frozen";
  else if (a.status === DRAW.OPEN) detail = "Entry window ended";
  else detail = "No sale";

  return (
    <li className="mydraw">
      <div className="mydraw-info">
        <span className="listing-type">
          Ticket #{a.ticketId.toString()} · {eth(a.price)}
        </span>
        <span className="listing-meta">
          {role} · draw #{a.id.toString()} · {n} {n === 1 ? "entrant" : "entrants"} · {detail}
        </span>
      </div>
      <Chip state={state} />
      {state.key === "refund" && (
        <button
          className="btn btn-primary"
          disabled={!canTransact || busy}
          onClick={() => onRefund(a)}
          aria-label={`Claim refund of ${eth(a.price)} from draw #${a.id}`}
        >
          Claim refund
        </button>
      )}
    </li>
  );
}

/** Draws the connected account entered or created, newest first. */
export default function MyDraws({ allocations, account, blockTime, randomnessTimeout, canTransact, busy, onRefund }) {
  const now = useNow(blockTime);
  const mine = allocations.filter((a) => a.myEntry || sameAddress(a.seller, account)).slice().reverse();

  return (
    <section className="panel" aria-labelledby="my-draws-heading">
      <div className="panel-head">
        <div>
          <p className="kicker">Your activity</p>
          <h2 id="my-draws-heading">My draws</h2>
        </div>
      </div>
      {!account ? (
        <p className="empty">Connect your wallet to see your draws.</p>
      ) : mine.length === 0 ? (
        <p className="empty">You have not entered or listed any resale draws.</p>
      ) : (
        <ul className="listings">
          {mine.map((a) => (
            <DrawLine
              key={a.id}
              a={a}
              account={account}
              now={now}
              randomnessTimeout={randomnessTimeout}
              canTransact={canTransact}
              busy={busy}
              onRefund={onRefund}
            />
          ))}
        </ul>
      )}
    </section>
  );
}
