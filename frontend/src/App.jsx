import { useCallback, useEffect, useState } from "react";
import "./App.css";
import { useWallet } from "./hooks/useWallet.js";
import {
  deployment,
  eth,
  explainError,
  getSignerContract,
  loadChainState,
  readContract,
  readCoordinator,
  sameAddress,
  shortAddress,
} from "./lib/contract.js";
import Header from "./components/Header.jsx";
import EventOverview from "./components/EventOverview.jsx";
import AvailableTickets from "./components/AvailableTickets.jsx";
import MyTickets from "./components/MyTickets.jsx";
import Marketplace from "./components/Marketplace.jsx";
import Credits from "./components/Credits.jsx";
import TxFeedback from "./components/TxFeedback.jsx";
import PriceProtection from "./components/PriceProtection.jsx";
import Verification from "./components/Verification.jsx";
import Participation from "./components/Participation.jsx";
import Admission from "./components/Admission.jsx";
import MyDraws from "./components/MyDraws.jsx";
import { pendingEntries, refundsOwed } from "./lib/draws.js";

const REFRESH_MS = 3000; // re-read the chain so changes by other accounts appear

export default function App() {
  const wallet = useWallet();
  const { account, hasMetaMask, isCorrectNetwork } = wallet;

  const [chain, setChain] = useState(null); // data read from the contract
  const [chainError, setChainError] = useState(null);
  const [txs, setTxs] = useState([]);
  const [busy, setBusy] = useState(false);
  const [tab, setTab] = useState("market"); // market | tickets | draws

  // Read everything from the blockchain
  // `isCurrent` guards against a slow read for a previous account
  // overwriting newer data after the user switched accounts.
  const refresh = useCallback(
    (isCurrent = () => true) =>
      loadChainState(account).then(
        (state) => {
          if (!isCurrent()) return;
          setChain(state);
          setChainError(null);
        },
        (err) => {
          if (!isCurrent()) return;
          setChainError(
            err.message?.startsWith("No contract")
              ? err.message
              : `Cannot read the local blockchain at ${deployment.rpcUrl}. Is "npm run chain" running?`,
          );
        },
      ),
    [account],
  );

  // Load now, then poll. Because `refresh` depends on `account`, switching
  // accounts in MetaMask immediately reloads "My tickets" and credits.
  useEffect(() => {
    let active = true;
    const isCurrent = () => active;
    refresh(isCurrent);
    const timer = setInterval(() => refresh(isCurrent), REFRESH_MS);
    return () => {
      active = false;
      clearInterval(timer);
    };
  }, [refresh]);

  // Send a transaction with clear feedback
  const updateTx = (id, patch) =>
    setTxs((list) => list.map((tx) => (tx.id === id ? { ...tx, ...patch } : tx)));

  // Simulate with eth_call so rejections are explained before MetaMask asks to sign, then send, wait and reload.
  // `meta` is display-only (e.g. requested price and cap for the notification).
  // `target` is "market" (TicketResale) or "randomness" (mock coordinator).
  async function runTx(label, method, args, value, meta, target = "market") {
    const id = crypto.randomUUID();
    setTxs((list) => [{ id, label, status: "checking", meta }, ...list].slice(0, 5));
    setBusy(true);

    const overrides = value === undefined ? {} : { value };
    try {
      // Make sure MetaMask is still on the account this page shows. If it
      // switched (and the page missed it), update the page instead of signing.
      const current = await wallet.syncAccount();
      if (!sameAddress(current, account)) {
        updateTx(id, {
          status: "failed",
          title: "MetaMask account changed",
          message: current
            ? `MetaMask is now using ${shortAddress(current)}. The page has switched to that account; check the details and try again.`
            : "No MetaMask account is connected. Connect your wallet and try again.",
        });
        return false;
      }

      try {
        const reader = target === "randomness" ? readCoordinator : readContract;
        await reader[method].staticCall(...args, { ...overrides, from: account });
      } catch (err) {
        const info = explainError(err);
        updateTx(id, {
          status: info.kind,
          title: info.title,
          message: `${info.message} (Checked on-chain before sending; no transaction was submitted.)`,
        });
        return false;
      }

      updateTx(id, { status: "signing" });
      const contract = await getSignerContract(account, target); // signs as the shown account
      const tx = await contract[method](...args, overrides);

      updateTx(id, { status: "pending", hash: tx.hash, message: "Waiting for the transaction to be mined…" });
      const receipt = await tx.wait();

      updateTx(id, { status: "success", block: receipt.blockNumber, message: null });
      return true;
    } catch (err) {
      console.error(`${label} failed:`, err); // full details for debugging (browser console)
      const info = explainError(err);
      updateTx(id, { status: info.kind, title: info.title, message: info.message });
      return false;
    } finally {
      setBusy(false);
      await refresh();
    }
  }

  // Every price comes from the latest on-chain data held in `chain`.
  const actions = {
    onBuy: (t) =>
      runTx(`Buy ticket #${t.id} for ${eth(t.originalPrice)}`, "buyTicket", [t.id], t.originalPrice),
    onList: (t, price) =>
      runTx(`List ticket #${t.id} for ${eth(price)}`, "listForResale", [t.id, price], undefined, {
        price,
        cap: t.maxResalePrice,
      }),
    onCancel: (t) => runTx(`Cancel listing of ticket #${t.id}`, "cancelListing", [t.id]),
    onEnter: (t) =>
      runTx(
        `Enter resale draw for ticket #${t.id} (deposit ${eth(t.resalePrice)})`,
        "enterResaleDraw",
        [t.id],
        t.resalePrice,
      ),
    onClose: (t) => runTx(`Close entries for ticket #${t.id} and request randomness`, "closeResaleDraw", [t.id]),
    onDraw: (a) =>
      runTx(`Deliver mock randomness for draw #${a.id}`, "fulfill", [a.requestId], undefined, undefined, "randomness"),
    onExpire: (a) => runTx(`Cancel draw #${a.id} (randomness timed out)`, "expireResaleDraw", [a.id]),
    onRefund: (a) => runTx(`Claim refund of ${eth(a.price)} from draw #${a.id}`, "claimRefund", [a.id]),
    onRedeem: (t, participantId) =>
      runTx(`Admit ticket #${t.id} holder`, "redeemTicket", [t.id, participantId]),
    onWithdraw: () => runTx(`Withdraw ${eth(credit)}`, "withdraw", []),
  };

  const canTransact = hasMetaMask && !!account && isCorrectNetwork && !chainError;

  // Credits are per account: only show them once loaded for the CURRENT
  // account, never the previous account's value during a switch.
  const forCurrent =
    chain && (chain.account ?? "").toLowerCase() === (account ?? "").toLowerCase();
  const credit = forCurrent ? chain.credit : null;
  const myAllocations = forCurrent ? chain.allocations : [];
  const isOrganizer = !!chain && sameAddress(account, chain.organizer);
  const counts = {
    tickets: forCurrent
      ? isOrganizer
        ? chain.tickets.filter((t) => t.isSold).length
        : chain.tickets.filter((t) => t.isSold && sameAddress(t.owner, account)).length
      : 0,
    draws: pendingEntries(myAllocations).length + refundsOwed(myAllocations, account).length,
  };

  // Render
  return (
    <>
      <Header wallet={wallet} />

      <div className="notices">
        {!hasMetaMask && (
          <div className="banner banner-warn">
            MetaMask was not detected. You can view on-chain data, but you need MetaMask to buy
            or list tickets.
          </div>
        )}
        {hasMetaMask && account && !isCorrectNetwork && (
          <div className="banner banner-warn">
            MetaMask is on the wrong network. Switch to Hardhat Local (chain ID{" "}
            {deployment.chainId}) to send transactions.
          </div>
        )}
        {wallet.error && <div className="banner banner-bad">{wallet.error}</div>}
        {chainError && <div className="banner banner-bad">{chainError}</div>}
      </div>

      <EventOverview state={chain} />

      <main className="page">
        {!chain ? (
          !chainError && <p className="loading">Loading on-chain data…</p>
        ) : (
          <>
            <Tabs tab={tab} setTab={setTab} counts={counts} />

            <div className="layout">
              <div className="layout-main" role="tabpanel" id={`panel-${tab}`} aria-labelledby={`tab-${tab}`}>
                {tab === "market" && (
                  <>
                    <AvailableTickets
                      tickets={chain.tickets}
                      participant={forCurrent ? chain.participant : null}
                      organizer={chain.organizer}
                      account={account}
                      canTransact={canTransact}
                      busy={busy}
                      onBuy={actions.onBuy}
                    />
                    <Marketplace
                      chain={chain}
                      account={account}
                      canTransact={canTransact}
                      busy={busy}
                      actions={actions}
                    />
                  </>
                )}

                {tab === "tickets" && (
                  <>
                    {isOrganizer && (
                      <Admission
                        tickets={chain.tickets}
                        canTransact={canTransact}
                        busy={busy}
                        onRedeem={actions.onRedeem}
                      />
                    )}
                    <MyTickets
                      tickets={chain.tickets}
                      account={account}
                      organizer={chain.organizer}
                      eventName={chain.eventName}
                      maxMarkupBps={chain.maxMarkupBps}
                      canTransact={canTransact}
                      busy={busy}
                      onList={actions.onList}
                      onCancel={actions.onCancel}
                    />
                  </>
                )}

                {tab === "draws" && (
                  <MyDraws
                    allocations={myAllocations}
                    account={account}
                    blockTime={chain.blockTime}
                    randomnessTimeout={chain.randomnessTimeout}
                    canTransact={canTransact}
                    busy={busy}
                    onRefund={actions.onRefund}
                  />
                )}
              </div>

              <aside className="layout-side">
                <Participation
                  account={account}
                  organizer={chain.organizer}
                  participant={forCurrent ? chain.participant : null}
                  allocations={myAllocations}
                />
                <Credits
                  account={account}
                  credit={credit}
                  allocations={myAllocations}
                  canTransact={canTransact}
                  busy={busy}
                  onWithdraw={actions.onWithdraw}
                  onShowDraws={() => setTab("draws")}
                />
              </aside>
            </div>

            <PriceProtection maxMarkupBps={chain.maxMarkupBps} entryWindow={chain.entryWindow} />

            <Verification state={chain} account={account} />
          </>
        )}
      </main>

      <TxFeedback txs={txs} onDismiss={(id) => setTxs((l) => l.filter((t) => t.id !== id))} />

      <footer className="footer">
        <span className="wordmark wordmark-small">Ticket<span>Chain</span></span>
      </footer>
    </>
  );
}

const TABS = [
  ["market", "Marketplace"],
  ["tickets", "My tickets"],
  ["draws", "My draws"],
];

/** Tab bar for the three main views (arrow keys move between tabs). */
function Tabs({ tab, setTab, counts }) {
  const onKey = (e) => {
    const i = TABS.findIndex(([k]) => k === tab);
    const step = e.key === "ArrowRight" ? 1 : e.key === "ArrowLeft" ? -1 : 0;
    if (!step) return;
    const next = TABS[(i + step + TABS.length) % TABS.length][0];
    setTab(next);
    document.getElementById(`tab-${next}`)?.focus();
  };
  return (
    <div className="tabs" role="tablist" aria-label="Views" onKeyDown={onKey}>
      {TABS.map(([key, label]) => (
        <button
          key={key}
          id={`tab-${key}`}
          role="tab"
          type="button"
          className="tab"
          aria-selected={tab === key}
          aria-controls={`panel-${key}`}
          tabIndex={tab === key ? 0 : -1}
          onClick={() => setTab(key)}
        >
          {label}
          {counts[key] > 0 && <span className="tab-count">{counts[key]}</span>}
        </button>
      ))}
    </div>
  );
}
