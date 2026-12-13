import { eth } from "../lib/contract.js";
import { pendingEntries, refundsOwed } from "../lib/draws.js";

/**
 * Balances held by the contract for the connected account.
 * Proceeds are withdrawn with `withdraw()`; refunds are claimed per draw
 * with `claimRefund()` (see My draws). Escrowed entries are shown for context.
 */
export default function Credits({ account, credit, allocations, canTransact, busy, onWithdraw, onShowDraws }) {
  const sum = (list) => list.reduce((s, a) => s + a.price, 0n);
  const refunds = refundsOwed(allocations, account);
  const escrow = sum(pendingEntries(allocations));

  return (
    <section className="panel panel-side" aria-labelledby="credits-heading">
      <div className="card-head">
        <h2 id="credits-heading">Your balance</h2>
      </div>

      {!account ? (
        <p className="empty">Connect your wallet to see your balance.</p>
      ) : (
        <>
          <dl className="kv">
            <div>
              <dt>Sale proceeds</dt>
              {/* credit is null while this account's balance is still loading */}
              <dd className="kv-strong">{credit === null ? "…" : eth(credit)}</dd>
            </div>
            <div>
              <dt>Refundable deposits</dt>
              <dd className="kv-strong">{eth(sum(refunds))}</dd>
            </div>
            {escrow > 0n && (
              <div>
                <dt>In escrow (pending draws)</dt>
                <dd>{eth(escrow)}</dd>
              </div>
            )}
          </dl>
          <div className="card-actions">
            <button
              className="btn btn-primary btn-block"
              disabled={!canTransact || busy || !credit}
              onClick={onWithdraw}
            >
              Withdraw proceeds
            </button>
            {refunds.length > 0 && (
              <button className="btn btn-secondary btn-block" onClick={onShowDraws}>
                Claim refunds in My draws
              </button>
            )}
          </div>
        </>
      )}
    </section>
  );
}
