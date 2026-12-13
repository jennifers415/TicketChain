import { EXPECTED_CHAIN_ID, deployment, roleOf, shortAddress } from "../lib/contract.js";

function NetworkStatus({ hasMetaMask, chainId, isCorrectNetwork }) {
  if (!hasMetaMask) return <span className="net net-muted">No wallet</span>;
  if (chainId === null) return <span className="net net-muted">Unknown network</span>;
  if (isCorrectNetwork)
    return (
      <span className="net net-ok" title={`Connected to the local Hardhat chain (ID ${chainId})`}>
        Hardhat Local · {chainId}
      </span>
    );
  return (
    <span className="net net-bad" title={`Expected chain ID ${EXPECTED_CHAIN_ID}`}>
      Wrong network · {chainId}
    </span>
  );
}

export default function Header({ wallet }) {
  const { hasMetaMask, account, chainId, isCorrectNetwork, connect, switchNetwork } = wallet;
  const role = roleOf(account);

  return (
    <header className="site-header">
      <div className="site-header-inner">
        <a className="wordmark" href="#top" aria-label="TicketChain home">
          Ticket<span>Chain</span>
        </a>

        <div className="header-right">
          <NetworkStatus hasMetaMask={hasMetaMask} chainId={chainId} isCorrectNetwork={isCorrectNetwork} />

          {account && (
            <details className="account-menu">
              <summary className="account" title="Account details">
                <span className="role">{role ?? "Connected"}</span>
                <code>{shortAddress(account)}</code>
              </summary>
              <div className="account-panel">
                <dl>
                  <div>
                    <dt>Connected account</dt>
                    <dd><code className="break">{account}</code></dd>
                  </div>
                  <div>
                    <dt>Demo role</dt>
                    <dd>{role ?? "Not a demo account"}</dd>
                  </div>
                  <div>
                    <dt>Network</dt>
                    <dd>
                      {isCorrectNetwork ? "Hardhat Local" : "Wrong network"} · chain {chainId ?? "?"}
                      {!isCorrectNetwork && <> (expected {deployment.chainId})</>}
                    </dd>
                  </div>
                </dl>
                <p className="account-note">
                  Switch accounts in MetaMask; this page follows automatically.
                </p>
              </div>
            </details>
          )}

          {!hasMetaMask ? (
            <a className="btn btn-primary" href="https://metamask.io/download/" target="_blank" rel="noreferrer">
              Install MetaMask
            </a>
          ) : !account ? (
            <button className="btn btn-primary" onClick={connect}>Connect wallet</button>
          ) : !isCorrectNetwork ? (
            <button className="btn btn-primary" onClick={switchNetwork}>Switch to Hardhat Local</button>
          ) : null}
        </div>
      </div>
    </header>
  );
}
