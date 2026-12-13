# TicketChain: smart contracts

Setup, commands and test results are in the [root README](../README.md).

| File | Purpose |
|---|---|
| `contracts/TicketResale.sol` | Fixed resale policy, participant registry, randomized resale draws with escrow and refunds, simulated admission |
| `contracts/IRandomness.sol` | Request/fulfil randomness interface |
| `contracts/mocks/MockRandomnessCoordinator.sol` | Randomness for the local demo (**not secure**) |
| `contracts/mocks/TestRandomnessCoordinator.sol`, `ReentrancyAttacker.sol` | Test-only helpers |
| `test/TicketResale.ts`, `MechanismDesign.ts`, `PresentationScenario.ts` | Regression, mechanism-design and demo-scenario tests (74) |
| `scripts/deploy.ts` | `npm run deploy:local`: deploy, register participants, seed tickets, export frontend config |
| `scripts/reset-demo.ts` | `npm run reset:local`: revert to the snapshot taken after deployment |
| `scripts/measure-gas.ts` | Gas used per lifecycle step (`npx hardhat run scripts/measure-gas.ts`) |
