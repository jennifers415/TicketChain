# TicketChain

TicketChain is a blockchain-based ticket resale platform developed for ECO 416. The project explores how smart contracts can enforce ticket resale price caps and use randomized draws to allocate resale tickets.

The application consists of a Solidity smart contract and a React frontend that interacts with the contract through MetaMask. All ticket ownership, resale restrictions, payments, and refunds are managed on-chain without a backend server or database.

The project runs on a local Hardhat network using test ETH. No real funds are involved.

## Getting Started

### Prerequisites

- Node.js 22 or newer
- npm
- Google Chrome
- [MetaMask](https://metamask.io/) browser extension
- Python 3 (optional, for the economic analysis)

### 1. Install dependencies

From the root of the repository, run:

```bash
cd blockchain
npm install

cd ../frontend
npm install
```

### 2. Start the local blockchain

Open a terminal from the root of the repository and run:

```bash
cd blockchain
npm run chain
```

Keep this terminal running. Hardhat will start a local blockchain and display the available test accounts and their private keys.

### 3. Deploy the smart contracts

Open a second terminal from the root of the repository:

```bash
cd blockchain
npm run deploy:local
```

This deploys the contracts, registers the demo participants, and creates five tickets priced at 0.10 ETH each.

The deployment script also generates `frontend/src/contracts/TicketResale.json`, which contains the contract addresses, ABIs, and public demo account addresses needed by the frontend.

### 4. Start the frontend

In the second terminal, after deployment completes, run:

```bash
cd ../frontend
npm run dev
```

Open [http://localhost:5173](http://localhost:5173) in Chrome.

### 5. Configure MetaMask

Click **Connect wallet** on the website, followed by **Switch to Hardhat Local**.

If the network is not added automatically, add it manually in MetaMask using the following settings:

| Setting | Value |
|---|---|
| Network name | Hardhat Local |
| RPC URL | `http://127.0.0.1:8545` |
| Chain ID | `31337` |
| Currency symbol | ETH |

Import the following accounts into MetaMask using the private keys printed in the Hardhat terminal.

| Role | Hardhat account | Participant ID |
|---|---|---|
| Organizer / admission verifier | #0 | - |
| Buyer | #1 | P-001 |
| Second buyer | #2 | P-002 |
| Unregistered user | #3 | - |
| Third buyer | #4 | P-003 |
| Fourth buyer | #5 | P-004 |

These are publicly known Hardhat test keys, do not use them on a public network or with real funds.

Make sure all imported accounts are connected to `localhost:5173` through MetaMask. This allows the frontend to update when switching between accounts.

### 6. Try the application

Switch between the imported accounts in MetaMask to explore the ticket resale process.

1. Connect as the Buyer and purchase a ticket from the marketplace.
2. Open **My tickets** and attempt to list the ticket above the resale cap. The contract should reject the listing.
3. List the ticket at an allowed price.
4. Switch to other registered buyers and enter the resale draw.
5. After the entry window ends, close the draw and fulfill the simulated randomness request using the demo controls.
6. Check the winner's ticket ownership, losing participants' refunds, and the seller's available withdrawal.
7. Switch to the organizer account to test ticket redemption.

The unregistered account can also be used to test participant eligibility restrictions.

## Deployment Settings

By default, tickets can only be resold at or below their original purchase price, and resale draws remain open for 60 seconds.

These settings can be changed at deployment.

For a 5% maximum resale markup:

```bash
RESALE_MARKUP_BPS=500 npm run deploy:local
```

For a 20% maximum resale markup:

```bash
RESALE_MARKUP_BPS=2000 npm run deploy:local
```

For a 30-second entry window:

```bash
ENTRY_WINDOW_SECONDS=30 npm run deploy:local
```

Settings can also be combined:

```bash
RESALE_MARKUP_BPS=2000 ENTRY_WINDOW_SECONDS=30 npm run deploy:local
```

Run these commands from `blockchain/` while the local Hardhat node is running. The resale cap is fixed once the contract is deployed.

## Resetting the Demo

To restore the original deployment state, run the following from `blockchain/`:

```bash
npm run reset:local
```

If the Hardhat node has been stopped or restarted, deploy the contracts again instead:

```bash
npm run deploy:local
```

After resetting or redeploying, clear MetaMask's cached transaction activity to avoid nonce errors:

**MetaMask → Settings → Developer Tools → Clear activity tab data**

## How It Works

### Resale price cap

The organizer specifies a maximum resale markup when deploying the contract. The cap is calculated relative to the original ticket price, rather than the most recent resale price. This prevents repeated resales from gradually increasing the maximum permitted price.

### Participant registry

The organizer registers wallets under participant IDs. Only registered participants can purchase tickets or enter resale draws. Each participant is limited to one ticket or one pending draw entry at a time.

### Resale draws

Instead of selling a listed ticket to the first available buyer, the contract opens an entry window. Interested participants deposit the listing price to enter the draw.

Once the window closes, a randomness request is submitted. The selected winner receives the ticket, the seller receives a withdrawable credit, and unsuccessful entrants can claim full refunds.

If randomness is not fulfilled within one hour, the draw fails, the ticket remains with the seller, and all entrants can recover their deposits.

### Admission

The organizer also acts as the admission verifier. Tickets can be redeemed for the participant associated with their current owner. Once redeemed, a ticket cannot be resold.

### Frontend

The frontend provides marketplace, ticket management, and resale draw views, along with an on-chain verification panel.

Before requesting a MetaMask signature, the frontend simulates the transaction to identify potential contract rejections. The smart contract enforces the same restrictions regardless of whether a transaction is submitted through the website.

## Repository Structure

| Directory | Contents |
|---|---|
| [`blockchain/`](blockchain/) | Solidity contracts, Hardhat configuration, deployment scripts, and contract tests |
| [`frontend/`](frontend/) | React application, frontend tests, and browser-check script |
| [`analysis/`](analysis/) | Illustrative economic scenarios and generated results |

The project uses Solidity 0.8.39, Hardhat 3, ethers.js 6, React 19, and Vite.

## Testing

The following results were obtained during project evaluation:

| Test | Result |
|---|---|
| Smart contract tests | 74 passing |
| Frontend tests | 32 passing |
| Scripted browser checks | 77 passing |
| Manual end-to-end testing with MetaMask | Completed successfully |

### Smart contract tests

From the repository root:

```bash
cd blockchain
npm test
npx tsc --noEmit
```

### Frontend tests

From the repository root:

```bash
cd frontend
npm test
npm run lint
npm run build
```

### Browser checks

The browser-check script tests the application in headless Chrome using a stand-in wallet connected to Hardhat's unlocked test accounts. It does not use MetaMask.

The checks cover ticket purchases, resale cap enforcement, draw settlement, refunds, seller withdrawals, randomness timeouts, admission, and the accuracy of the on-chain verification panel.

Start with a fresh deployment before running the script.

**Terminal 1 - Start the blockchain:**

```bash
cd blockchain
npm run chain
```

Skip this step if the local node is already running.

**Terminal 2 - Deploy the contracts and serve the frontend:**

```bash
cd blockchain
npm run deploy:local

cd ../frontend
npm run build
npm run preview
```

The preview server runs at `http://localhost:4173`.

**Terminal 3 - Run the browser checks:**

```bash
cd frontend
node scripts/browser-checks.mjs
```

An optional screenshot output directory can be passed to the script.

The script also supports the following environment variables:

- `APP_URL`
- `RPC_URL`
- `CONFIG_FILE`
- `CHROME_PATH`

The default Chrome path is based on a macOS installation. Set `CHROME_PATH` if Chrome is installed elsewhere.

The browser checks modify blockchain state. Run `npm run reset:local` from `blockchain/` afterwards to restore the demo.

### Gas measurements

From the repository root:

```bash
cd blockchain
npx hardhat run scripts/measure-gas.ts
```

The script measures gas consumption across a complete ticket lifecycle, including purchase, resale listing, draw entry, settlement, refunds, withdrawal, and redemption.

Measurements use an in-process network with the Solidity compiler optimizer disabled. Results are reported in gas units rather than ETH or USD.

### Economic analysis

From the repository root:

```bash
python3 analysis/economic_scenarios.py
```

Results are saved in `analysis/output/`. The scenarios use illustrative assumptions rather than observed consumer or market data.

## Limitations

- **Identity verification:** The participant registry associates wallets with organizer-assigned IDs but does not establish that participants are unique individuals.
- **Randomness:** The mock randomness coordinator is intended for local testing only. A production deployment would require a secure, verifiable randomness service.
- **Security:** The contracts have not undergone a production security audit and have not been deployed to a public network.
- **Off-chain transactions:** The contract cannot prevent side payments, wallet sharing, or the sale of wallet control.
- **Organizer trust:** Participant registration and admission depend on the organizer.

The accompanying project paper discusses the economic motivation, mechanism design, evaluation, and limitations in more detail.

## Troubleshooting

| Problem | Solution |
|---|---|
| Frontend cannot connect to the blockchain | Check that `npm run chain` is running and deploy the contracts again. |
| No contract found at the configured address | Run `npm run deploy:local`. |
| Nonce errors after resetting | Clear MetaMask's activity tab data. |
| RPC endpoint returns too many errors | Remove and re-add the Hardhat Local network, then restart Chrome. |
| Switching accounts does not update the page | Make sure the selected account is connected to `localhost:5173` in MetaMask. |
| Participant limit reached | Check whether the participant owns a ticket, has a pending draw entry, or has an unclaimed refund under **My draws**. |
| Missing or unknown snapshot when resetting | Run `npm run deploy:local` instead. |

## Credits

The event, ticket prices, and demo participant identities are fictional.

The hero image is from Unsplash (photo ID `1470229722913-7c0e2dbbafd3`) and is used under the [Unsplash License](https://unsplash.com/license).