import { useState } from "react";
import { formatEther, parseEther } from "ethers";
import { DRAW, eth, markupText, sameAddress, shortAddress } from "../lib/contract.js";

// Preset prices make it quick to demo valid and invalid listings.
// All maths is integer wei, like in the contract.
// The cap comes from the event's resale policy (basis points).
const presets = (bps) => [
  { label: "−20%", valid: true, price: (t) => (t.originalPrice * 80n) / 100n },
  { label: "Face value", valid: true, price: (t) => t.originalPrice },
  ...(Number(bps) > 0 ? [{ label: `${markupText(bps)} (cap)`, valid: true, price: (t) => t.maxResalePrice }] : []),
  { label: "cap + 1 wei", valid: false, price: (t) => t.maxResalePrice + 1n },
  { label: "+50%", valid: false, price: (t) => (t.originalPrice * 150n) / 100n },
];

function drawStatus(t) {
  const a = t.allocation;
  if (!a) return null;
  const n = a.entrants.length;
  if (a.status === DRAW.OPEN) return `Resale draw open at ${eth(a.price)} · ${n} ${n === 1 ? "entry" : "entries"}`;
  return `Draw closed · ${n} ${n === 1 ? "entry" : "entries"} · awaiting randomness`;
}

function parsePrice(text) {
  if (!text || !text.trim()) return { wei: null, error: null };
  try {
    return { wei: parseEther(text.trim()), error: null };
  } catch {
    return { wei: null, error: "Enter a number in ETH, e.g. 0.11" };
  }
}

function TicketRow({ t, account, eventName, maxMarkupBps, canTransact, busy, onList, onCancel }) {
  const [input, setInput] = useState("");
  const { wei, error } = parsePrice(input);
  const aboveCap = wei !== null && wei > t.maxResalePrice;

  return (
    <li className={`eticket my-ticket ${t.isListed ? "is-listed" : ""}`}>
      {/* Left stub, like a printed ticket */}
      <div className="eticket-stub">
        <span className="eticket-brand">TicketChain</span>
        <span className="eticket-event">{eventName}</span>
        <span className="ticket-id">Ticket #{t.id.toString()}</span>
        <span className="eticket-type">General admission</span>
      </div>

      <div className="eticket-body">
        <div className="eticket-top">
          <div className="eticket-owner">
            <span className="field-label">Owner · verified on-chain</span>
            <span className="eticket-owner-value">
              You <code title={account}>{shortAddress(account)}</code>
            </span>
          </div>
          {t.redeemed ? (
            <span className="status status-listed">Redeemed at venue</span>
          ) : t.isListed ? (
            <span className="status status-listed">{drawStatus(t)}</span>
          ) : (
            <span className="status status-idle">Not listed</span>
          )}
        </div>

        <dl className="facts">
          <div><dt>Original price</dt><dd>{eth(t.originalPrice)}</dd></div>
          <div><dt>Maximum resale price</dt><dd>{eth(t.maxResalePrice)}</dd></div>
        </dl>

        {t.redeemed ? (
          <p className="hint">This ticket was used for admission and can no longer be resold.</p>
        ) : t.isListed ? (
          <div className="resale">
            <p className="hint">
              The price is fixed while the draw runs. You can cancel only before anyone enters;
              afterwards the ticket stays yours until the draw settles.
            </p>
            <button
              type="button"
              className="btn btn-secondary"
              disabled={!canTransact || busy || t.allocation?.status !== DRAW.OPEN || t.allocation?.entrants.length > 0}
              onClick={() => onCancel(t)}
            >
              Cancel listing
            </button>
          </div>
        ) : (
        <div className="resale">
          <div className="resale-head">
            <span className="field-label">Resell this ticket (opens a random draw)</span>
            <div className="presets" role="group" aria-label="Quick prices">
              {presets(maxMarkupBps).map((p) => (
                <button
                  key={p.label}
                  type="button"
                  className={`preset ${p.valid ? "" : "preset-invalid"}`}
                  onClick={() => setInput(formatEther(p.price(t)))}
                  title={p.valid ? "Allowed by the cap" : "Exceeds the cap: the contract will reject it"}
                >
                  {p.label}
                </button>
              ))}
            </div>
          </div>

          <form
            className="list-form"
            onSubmit={async (e) => {
              e.preventDefault();
              if (wei !== null && (await onList(t, wei))) setInput("");
            }}
          >
            <label className={`input-wrap ${aboveCap ? "input-over" : ""}`}>
              <input
                type="text"
                inputMode="decimal"
                placeholder="Resale price"
                value={input}
                onChange={(e) => setInput(e.target.value)}
                aria-label={`Resale price for ticket ${t.id}`}
              />
              <span className="unit">ETH</span>
            </label>
            <button className="btn btn-primary" disabled={!canTransact || busy || wei === null}>
              List for resale
            </button>
          </form>

          {error && <p className="hint hint-bad">{error}</p>}
          {aboveCap && (
            <p className="hint hint-warn">
              {eth(wei)} is above the cap of {eth(t.maxResalePrice)}. You can still submit it: the
              smart contract will reject the listing.
            </p>
          )}
        </div>
        )}
      </div>
    </li>
  );
}

export default function MyTickets({ tickets, account, organizer, eventName, maxMarkupBps, ...actions }) {
  const head = (
    <div className="panel-head">
      <div>
        <p className="kicker">Your wallet</p>
        <h2 id="my-tickets-heading">My tickets</h2>
      </div>
    </div>
  );

  if (!account) {
    return (
      <section className="panel" aria-labelledby="my-tickets-heading">
        {head}
        <p className="empty">Connect your wallet to see the tickets you own.</p>
      </section>
    );
  }

  const mine = tickets.filter((t) => t.isSold && sameAddress(t.owner, account));

  return (
    <section className="panel" aria-labelledby="my-tickets-heading">
      {head}
      {mine.length === 0 ? (
        <p className="empty">
          {sameAddress(account, organizer)
            ? "Organizer accounts do not hold tickets."
            : "You don't own any tickets yet."}
        </p>
      ) : (
        <ul className="etickets">
          {mine.map((t) => (
            <TicketRow key={t.id} t={t} account={account} eventName={eventName} maxMarkupBps={maxMarkupBps} {...actions} />
          ))}
        </ul>
      )}
    </section>
  );
}
