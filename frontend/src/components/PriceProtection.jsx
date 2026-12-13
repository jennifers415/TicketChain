// Small line icons (24×24, stroke = currentColor).
const ICONS = {
  list: <path d="M4 7h10M4 12h10M4 17h6M17 14l3 3-3 3" />,
  enter: <path d="M12 4v10m-4-4 4 4 4-4M5 20h14" />,
  draw: (
    <>
      <rect x="4" y="4" width="16" height="16" rx="2" />
      <circle cx="9" cy="9" r="1.2" />
      <circle cx="15" cy="15" r="1.2" />
      <circle cx="15" cy="9" r="1.2" />
      <circle cx="9" cy="15" r="1.2" />
    </>
  ),
  settle: <path d="M5 12.5l4.5 4.5L19 7.5" />,
};

/** Four-step summary of the resale mechanism (the rules themselves live in the contract). */
export default function PriceProtection({ maxMarkupBps, entryWindow }) {
  const bps = Number(maxMarkupBps);
  const steps = [
    ["list", "List", bps === 0 ? "Owners list at face value or less." : `Owners list at most ${bps / 100}% above face value.`],
    ["enter", "Enter", `Eligible fans escrow the price within ${entryWindow} s.`],
    ["draw", "Draw", "Randomness selects one entrant."],
    ["settle", "Settle", "Winner gets the ticket, seller is paid, others are refunded."],
  ];

  return (
    <section className="how" aria-labelledby="protect-heading">
      <h2 id="protect-heading">How resale works</h2>
      <ol className="how-steps">
        {steps.map(([icon, title, text]) => (
          <li key={icon}>
            <svg viewBox="0 0 24 24" aria-hidden="true" className="how-icon">
              {ICONS[icon]}
            </svg>
            <div>
              <span className="how-title">{title}</span>
              <span className="how-text">{text}</span>
            </div>
          </li>
        ))}
      </ol>
    </section>
  );
}
