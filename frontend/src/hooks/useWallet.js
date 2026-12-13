// MetaMask connection state: account, chain, and helpers to connect/switch.

import { useCallback, useEffect, useState } from "react";
import { EXPECTED_CHAIN_HEX, EXPECTED_CHAIN_ID, deployment } from "../lib/contract.js";

const WALLET_RECHECK_MS = 2000;

export function useWallet() {
  const ethereum = typeof window !== "undefined" ? window.ethereum : undefined;
  const hasMetaMask = !!ethereum;

  const [account, setAccount] = useState(null);
  const [chainId, setChainId] = useState(null);
  const [error, setError] = useState(null);

  /** Ask MetaMask which account is selected right now; update state; return it. */
  const syncAccount = useCallback(async () => {
    if (!ethereum) return null;
    try {
      const accounts = await ethereum.request({ method: "eth_accounts" });
      const current = accounts[0] ?? null;
      setAccount(current);
      return current;
    } catch {
      return null;
    }
  }, [ethereum]);

  // Restore an existing connection silently and react to wallet changes.
  useEffect(() => {
    if (!ethereum) return;

    const onAccounts = (accounts) => setAccount(accounts[0] ?? null);
    const onChain = (hex) => setChainId(parseInt(hex, 16));
    // Fallback in case an accountsChanged/chainChanged event is missed:
    // re-check when the tab regains focus (e.g. after using the MetaMask
    // popup) and every few seconds.
    const recheck = () => {
      ethereum.request({ method: "eth_accounts" }).then(onAccounts).catch(() => {});
      ethereum.request({ method: "eth_chainId" }).then(onChain).catch(() => {});
    };

    recheck();
    ethereum.on("accountsChanged", onAccounts);
    ethereum.on("chainChanged", onChain);
    window.addEventListener("focus", recheck);
    const timer = setInterval(recheck, WALLET_RECHECK_MS);
    return () => {
      ethereum.removeListener("accountsChanged", onAccounts);
      ethereum.removeListener("chainChanged", onChain);
      window.removeEventListener("focus", recheck);
      clearInterval(timer);
    };
  }, [ethereum]);

  const connect = useCallback(async () => {
    setError(null);
    try {
      const accounts = await ethereum.request({ method: "eth_requestAccounts" });
      setAccount(accounts[0] ?? null);
      setChainId(parseInt(await ethereum.request({ method: "eth_chainId" }), 16));
    } catch (err) {
      setError(err.code === 4001 ? "Connection request was rejected." : err.message);
    }
  }, [ethereum]);

  // Switch MetaMask to the local Hardhat chain, adding it first if unknown.
  const switchNetwork = useCallback(async () => {
    setError(null);
    try {
      await ethereum.request({
        method: "wallet_switchEthereumChain",
        params: [{ chainId: EXPECTED_CHAIN_HEX }],
      });
    } catch (err) {
      if (err.code === 4902 || err?.data?.originalError?.code === 4902) {
        try {
          await ethereum.request({
            method: "wallet_addEthereumChain",
            params: [
              {
                chainId: EXPECTED_CHAIN_HEX,
                chainName: "Hardhat Local",
                rpcUrls: [deployment.rpcUrl],
                nativeCurrency: { name: "Ether", symbol: "ETH", decimals: 18 },
              },
            ],
          });
        } catch (addErr) {
          setError(addErr.message);
        }
      } else if (err.code !== 4001) {
        setError(err.message);
      }
    }
  }, [ethereum]);

  return {
    hasMetaMask,
    account,
    chainId,
    isCorrectNetwork: chainId === EXPECTED_CHAIN_ID,
    error,
    connect,
    switchNetwork,
    syncAccount,
  };
}
