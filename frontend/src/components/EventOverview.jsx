import heroImage from "../assets/festival-hero.jpg";
import { eth } from "../lib/contract.js";

function uniform(values) {
  const unique = [...new Set(values)];
  return unique.length === 1 ? unique[0] : null;
}

function priceRange(values) {
  if (values.length === 0) return "—";
  const sorted = [...new Set(values)].sort((a, b) => (a < b ? -1 : 1));
  return sorted.length === 1 ? eth(sorted[0]) : `${eth(sorted[0])} – ${eth(sorted.at(-1))}`;
}

/** Resale policy headline from the contract's basis points. */
const policyText = (bps) => (Number(bps) === 0 ? "Face value only" : `Up to +${Number(bps) / 100}%`);

/** Hero banner with the event name and the key on-chain facts. */
export default function EventOverview({ state }) {
  const eventName = state?.eventName ?? "Loading event…";

  return (
    <section className="hero-wrap" id="top">
      <div className="hero">
        <img
          className="hero-img"
          src={heroImage}
          alt="Festival crowd in front of a brightly lit outdoor stage at night"
        />
        <div className="hero-shade" aria-hidden="true" />
        <div className="hero-content">
          <p className="hero-eyebrow">Mock event</p>
          <h1 className="hero-title">{eventName}</h1>
          <p className="hero-sub">Fan-to-fan resale with a price cap and random allocation. Test ETH only.</p>
        </div>
      </div>

      {state && <EventFacts state={state} />}
    </section>
  );
}

function EventFacts({ state }) {
  const { tickets, maxMarkupBps } = state;
  const available = tickets.filter((t) => !t.isSold).length;
  const cap = uniform(tickets.map((t) => t.maxResalePrice));

  return (
    <div className="facts-bar">
      <div className="fact">
        <span className="fact-label">Original ticket price</span>
        <span className="fact-value">{priceRange(tickets.map((t) => t.originalPrice))}</span>
      </div>
      <div className="fact">
        <span className="fact-label">Tickets available</span>
        <span className="fact-value">
          {available} <span className="fact-of">of {tickets.length}</span>
        </span>
      </div>
      <div className="fact fact-cap">
        <span className="fact-label">Resale policy</span>
        <span className="fact-value">{policyText(maxMarkupBps)}</span>
        <span className="fact-note">
          {cap !== null ? `Max ${eth(cap)}` : `Max +${Number(maxMarkupBps) / 100}% of face value`} · random draw
        </span>
      </div>
    </div>
  );
}
