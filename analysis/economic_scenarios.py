"""Illustrative economic scenarios for TicketChain resale mechanisms; outputs go to analysis/output/.
Every number follows from the hypothetical ASSUMPTIONS below (not estimated from data or real behaviour).
Models capped price p = F(1+c), random draw vs FCFS, speculator return, side-payment odds and escrow cost."""

from __future__ import annotations

import csv
import os

# ASSUMPTIONS (all hypothetical; change them here)
F = 100.0  # face value ($), as in the presentation example
P_MARKET = 400.0  # unrestricted market-clearing resale price ($), as in the presentation
V_LO, V_HI = 50.0, 450.0  # range of secondary buyers' valuations ($)
N_BUYERS = 40  # interested secondary buyers per resale ticket
SALE_PROB = 0.9  # probability a speculator's listing sells
COST = 5.0  # speculator's / seller's transaction cost per resale ($): gas, fees, effort
BARGAIN_SHARE = 0.5  # share of the side-payment surplus the seller captures
COORD_FCFS = 0.9  # chance a coordinated FCFS hand-off reaches the intended buyer
ANNUAL_RATE = 0.05  # opportunity cost of escrowed funds (annual)
ESCROW_DAYS = 1.0  # entry window in a hypothetical real deployment (the demo uses 60 s)
CAPS = [0.00, 0.05, 0.10, 0.20, 0.50]  # sensitivity analysis
WALLETS = [1, 2, 5, 10, 20]  # wallets controlled by one speculator
SPLITS = [0.0, 0.25, 0.5, 1.0]  # share of the positive markup paid to the organizer

OUT = os.path.join(os.path.dirname(os.path.abspath(__file__)), "output")


# Formulas
def willing(p: float) -> float:
    """Expected number of buyers with valuation >= p."""
    return N_BUYERS * max(0.0, min(1.0, (V_HI - p) / (V_HI - V_LO)))


def mean_val_above(p: float) -> float:
    """E[v | v >= p] for v ~ U[V_LO, V_HI]."""
    p = max(p, V_LO)
    return (p + V_HI) / 2


def expected_max() -> float:
    """E[max v] over N_BUYERS draws from U[V_LO, V_HI] (highest-valuation benchmark)."""
    return V_LO + (V_HI - V_LO) * N_BUYERS / (N_BUYERS + 1)


def spec_net(p: float, buy_price: float = F) -> float:
    return SALE_PROB * (p - buy_price) - COST


def side_payment(p: float, random_draw: bool) -> float:
    """Expected side payment a seller captures by targeting a high-valuation buyer."""
    surplus = max(0.0, expected_max() - p)
    reach = 1 / max(willing(p), 1) if random_draw else COORD_FCFS
    return reach * BARGAIN_SHARE * surplus


def escrow_cost(p: float) -> float:
    return p * ANNUAL_RATE * ESCROW_DAYS / 365


def mechanism_row(name, p, random_draw, organizer_extra=0.0, primary_buyer_change=0.0, buy_price=F, side=True):
    recipient = mean_val_above(p)
    return {
        "Mechanism": name,
        "Resale price ($)": p,
        "Max gross speculative markup ($)": max(0.0, p - buy_price),
        "Markup (% of original price)": 100 * max(0.0, p - buy_price) / buy_price,
        "Expected net speculative return ($)": spec_net(p, buy_price),
        "Seller net gain on resale ($)": p - buy_price - COST,
        "Willing buyers at price": willing(p),
        "Expected recipient valuation ($)": recipient,
        "Allocation efficiency (% of E[max v])": 100 * recipient / expected_max(),
        "Secondary buyer consumer surplus ($)": recipient - p,
        "Organizer additional revenue ($)": organizer_extra,
        "Primary buyer surplus change ($)": primary_buyer_change,
        "Expected targeted side payment ($)": side_payment(p, random_draw) if side else None,
        "Escrow cost per entrant ($)": escrow_cost(p) if random_draw else 0.0,
    }


def mechanisms():
    cap20 = F * 1.2
    return [
        mechanism_row("1. Unrestricted resale", P_MARKET, False, side=False),
        mechanism_row("2. FCFS resale, 20% cap (original TicketChain)", cap20, False),
        mechanism_row("3. Randomized resale, 20% cap", cap20, True),
        mechanism_row("4. Randomized face-value resale (0% cap)", F, True),
        # Market-clearing primary pricing: tickets sold at P_MARKET, resale capped at
        # that original price, so there is no arbitrage margin; the organizer collects
        # P_MARKET - F per ticket that primary buyers no longer keep as surplus.
        mechanism_row(
            "5. Market-clearing primary pricing (benchmark)",
            P_MARKET,
            False,
            organizer_extra=P_MARKET - F,
            primary_buyer_change=-(P_MARKET - F),
            buy_price=P_MARKET,
            side=False,
        ),
    ]


def cap_sensitivity():
    rows = []
    for c in CAPS:
        p = F * (1 + c)
        rows.append({
            "Cap (%)": 100 * c,
            "Resale price ($)": p,
            "Max gross speculative markup ($)": p - F,
            "Expected net speculative return ($)": spec_net(p),
            "Seller net gain on resale ($)": p - F - COST,
            "Willing buyers at price": willing(p),
            "Expected recipient valuation ($)": mean_val_above(p),
            "Allocation efficiency (% of E[max v])": 100 * mean_val_above(p) / expected_max(),
            "Secondary buyer consumer surplus ($)": mean_val_above(p) - p,
            "Side payment captured, FCFS ($)": side_payment(p, False),
            "Side payment captured, random draw ($)": side_payment(p, True),
        })
    return rows


def multiple_wallets():
    n = willing(F)  # honest entrants in a face-value draw
    rows = []
    for w in WALLETS:
        rows.append({
            "Wallets controlled": w,
            "Honest entrants": n,
            "Win probability, no registry": w / (n + w),
            "Win probability, one participant = one entry": 1 / (n + 1),
            "Honest entrant win probability, no registry": 1 / (n + w),
        })
    return rows


def markup_split():
    p = F * 1.2
    markup = p - F
    rows = []
    for theta in SPLITS:
        rows.append({
            "Organizer share of markup (%)": 100 * theta,
            "Buyer pays ($)": p,
            "Seller receives ($)": F + (1 - theta) * markup,
            "Seller net gain ($)": (1 - theta) * markup - COST,
            "Organizer receives ($)": theta * markup,
            "Speculator net return ($)": SALE_PROB * (1 - theta) * markup - COST,
            "Total surplus change ($)": 0.0,
        })
    return rows


def escrow_table():
    rows = []
    for c in CAPS:
        p = F * (1 + c)
        n = willing(p)
        rows.append({
            "Cap (%)": 100 * c,
            "Deposit per entrant ($)": p,
            "Expected entrants": n,
            "Total escrowed ($)": p * n,
            "Liquidity cost per entrant ($)": escrow_cost(p),
            "Total liquidity cost ($)": escrow_cost(p) * n,
        })
    return rows


# Output helpers
def fmt(v):
    if v is None:
        return "n/a"
    if isinstance(v, float):
        return f"{v:,.4f}" if abs(v) < 1 and v != 0 else f"{v:,.2f}"
    return str(v)


def write_table(name, title, rows, note=""):
    cols = list(rows[0].keys())
    with open(os.path.join(OUT, f"{name}.csv"), "w", newline="") as f:
        w = csv.DictWriter(f, fieldnames=cols)
        w.writeheader()
        for r in rows:
            w.writerow({k: ("" if v is None else v) for k, v in r.items()})
    lines = [f"### {title}", ""]
    if note:
        lines += [note, ""]
    lines.append("| " + " | ".join(cols) + " |")
    lines.append("|" + "---|" * len(cols))
    for r in rows:
        lines.append("| " + " | ".join(fmt(r[c]) for c in cols) + " |")
    return "\n".join(lines) + "\n"


def svg_line_chart(path, title, xlabel, ylabel, xs, series, y_fmt="{:.0f}"):
    """Minimal dependency-free SVG line chart. series: [(label, ys, color)]."""
    W, H, L, R, T, B = 640, 400, 70, 170, 50, 60
    ys_all = [y for _, ys, _ in series for y in ys]
    y0, y1 = min(0.0, min(ys_all)), max(ys_all) * 1.1 or 1
    x0, x1 = min(xs), max(xs)
    px = lambda x: L + (x - x0) / (x1 - x0) * (W - L - R)
    py = lambda y: H - B - (y - y0) / (y1 - y0) * (H - T - B)
    out = [f'<svg xmlns="http://www.w3.org/2000/svg" width="{W}" height="{H}" font-family="Arial, sans-serif" font-size="12">',
           f'<rect width="{W}" height="{H}" fill="white"/>',
           f'<text x="{W/2}" y="24" text-anchor="middle" font-size="15" font-weight="bold">{title}</text>']
    for i in range(6):
        yv = y0 + (y1 - y0) * i / 5
        out.append(f'<line x1="{L}" x2="{W-R}" y1="{py(yv):.1f}" y2="{py(yv):.1f}" stroke="#e5e5e5"/>')
        out.append(f'<text x="{L-8}" y="{py(yv)+4:.1f}" text-anchor="end" fill="#444">{y_fmt.format(yv)}</text>')
    if y0 < 0:
        out.append(f'<line x1="{L}" x2="{W-R}" y1="{py(0):.1f}" y2="{py(0):.1f}" stroke="#888"/>')
    for x in xs:
        out.append(f'<text x="{px(x):.1f}" y="{H-B+18}" text-anchor="middle" fill="#444">{x:g}</text>')
    out.append(f'<line x1="{L}" x2="{W-R}" y1="{H-B}" y2="{H-B}" stroke="#333"/>')
    out.append(f'<line x1="{L}" x2="{L}" y1="{T}" y2="{H-B}" stroke="#333"/>')
    out.append(f'<text x="{(L+W-R)/2}" y="{H-14}" text-anchor="middle">{xlabel}</text>')
    out.append(f'<text transform="translate(18,{(T+H-B)/2}) rotate(-90)" text-anchor="middle">{ylabel}</text>')
    for k, (label, ys, color) in enumerate(series):
        pts = " ".join(f"{px(x):.1f},{py(y):.1f}" for x, y in zip(xs, ys))
        out.append(f'<polyline points="{pts}" fill="none" stroke="{color}" stroke-width="2.5"/>')
        for x, y in zip(xs, ys):
            out.append(f'<circle cx="{px(x):.1f}" cy="{py(y):.1f}" r="3.5" fill="{color}"/>')
        ly = T + 10 + 22 * k
        out.append(f'<line x1="{W-R+14}" x2="{W-R+34}" y1="{ly}" y2="{ly}" stroke="{color}" stroke-width="2.5"/>')
        out.append(f'<text x="{W-R+40}" y="{ly+4}">{label}</text>')
    out.append(f'<text x="{L}" y="{H-2}" font-size="10" fill="#777">Illustrative assumptions; not estimated from data.</text>')
    out.append("</svg>")
    with open(path, "w") as f:
        f.write("\n".join(out))


def main():
    os.makedirs(OUT, exist_ok=True)
    md = ["# TicketChain illustrative economic scenarios", "",
          "Generated by `analysis/economic_scenarios.py`. Hypothetical assumptions (top of the script); "
          "not empirical evidence. Values are per resale ticket.", "",
          f"Assumptions: F = ${F:.0f}; unrestricted resale price ${P_MARKET:.0f}; valuations U[${V_LO:.0f}, ${V_HI:.0f}]; "
          f"{N_BUYERS} interested buyers (E[max v] = ${expected_max():.2f}); sale probability {SALE_PROB}; "
          f"transaction cost ${COST:.0f}; seller's bargaining share {BARGAIN_SHARE}; FCFS coordination success {COORD_FCFS}; "
          f"escrow opportunity cost {ANNUAL_RATE:.0%}/yr for {ESCROW_DAYS:g} day.", ""]
    md.append(write_table("mechanism_comparison", "Table 1. Mechanism comparison", mechanisms(),
        "FCFS and random draws have the same expected recipient valuation here because we assume purchase speed is unrelated to valuation. "
        "They differ in how easily a seller can steer the ticket to a buyer paying off-platform (last columns). "
        "Mechanism 5 is a conceptual benchmark (Budish & Bhave 2023), not implemented."))
    md.append(write_table("cap_sensitivity", "Table 2. Sensitivity to the resale cap (randomized allocation unless noted)", cap_sensitivity()))
    md.append(write_table("multiple_wallets", "Table 3. One speculator with many wallets in a face-value draw", multiple_wallets(),
        "Without a registry each wallet is a separate entry. With the participant registry the speculator gets one entry, "
        "provided the registry really links each person to one ID (it does not prove this; see the Sybil-attack discussion)."))
    md.append(write_table("markup_split", "Table 4. Splitting the 20% markup between seller and organizer (not implemented)", markup_split(),
        "A split only moves money between seller and organizer: total surplus is unchanged. A larger organizer share lowers speculative "
        "returns, but also lowers the seller's incentive to resell rather than leave the seat empty."))
    md.append(write_table("escrow_liquidity", "Table 5. Temporary liquidity cost of escrow", escrow_table()))
    with open(os.path.join(OUT, "tables.md"), "w") as f:
        f.write("\n".join(md))

    caps = [100 * c for c in CAPS]
    sens = cap_sensitivity()
    svg_line_chart(os.path.join(OUT, "fig_cap_returns.svg"), "Speculative return and side payments vs. resale cap",
                   "Resale cap (% over original price)", "$ per ticket", caps,
                   [("Net speculative return", [r["Expected net speculative return ($)"] for r in sens], "#C4513A"),
                    ("Side payment, FCFS", [r["Side payment captured, FCFS ($)"] for r in sens], "#434343"),
                    ("Side payment, random", [r["Side payment captured, random draw ($)"] for r in sens], "#2E7D4F")])
    svg_line_chart(os.path.join(OUT, "fig_cap_efficiency.svg"), "Allocation efficiency and buyer surplus vs. resale cap",
                   "Resale cap (% over original price)", "Percent / $", caps,
                   [("Efficiency (% of E[max v])", [r["Allocation efficiency (% of E[max v])"] for r in sens], "#1F4E79"),
                    ("Buyer surplus ($)", [r["Secondary buyer consumer surplus ($)"] for r in sens], "#C4513A")])
    mw = multiple_wallets()
    svg_line_chart(os.path.join(OUT, "fig_multiple_wallets.svg"), "Win probability with multiple wallets",
                   "Wallets controlled by one speculator", "Win probability", WALLETS,
                   [("No registry", [r["Win probability, no registry"] for r in mw], "#C4513A"),
                    ("Participant registry", [r["Win probability, one participant = one entry"] for r in mw], "#2E7D4F")],
                   y_fmt="{:.2f}")
    print(f"Wrote tables and figures to {OUT}")


if __name__ == "__main__":
    main()
