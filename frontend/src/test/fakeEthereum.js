// Minimal EIP-1193 provider that handles accounts like MetaMask: eth_accounts lists the selected
// account first, switching emits "accountsChanged" (unless `silent`), and
// eth_sendTransaction records the `from` it was asked to sign with.
export class FakeEthereum {
  constructor({ accounts, chainId = "0x7a69" }) {
    this.accounts = [...accounts];
    this.chainId = chainId;
    this.listeners = {};
    this.sent = [];
  }

  on(event, fn) {
    (this.listeners[event] ||= new Set()).add(fn);
  }

  removeListener(event, fn) {
    this.listeners[event]?.delete(fn);
  }

  listenerCount(event) {
    return this.listeners[event]?.size ?? 0;
  }

  emit(event, value) {
    this.listeners[event]?.forEach((fn) => fn(value));
  }

  /** Select another authorized account, as the user does in MetaMask. */
  switchAccount(address, { silent = false } = {}) {
    this.accounts = [address, ...this.accounts.filter((a) => a !== address)];
    if (!silent) this.emit("accountsChanged", [...this.accounts]);
  }

  async request({ method, params = [] }) {
    switch (method) {
      case "eth_accounts":
      case "eth_requestAccounts":
        return [...this.accounts];
      case "eth_chainId":
        return this.chainId;
      case "net_version":
        return String(parseInt(this.chainId, 16));
      case "eth_sendTransaction":
        this.sent.push(params[0]);
        return "0x" + "ab".repeat(32);
      default:
        throw new Error(`FakeEthereum: unsupported method ${method}`);
    }
  }
}
