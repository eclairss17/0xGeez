# 0xGeez

**Gas-Efficient Endorsements for ZK-aggregated agents.** Quantum-safe payments for AI agents on Hedera.

> Status: under active development. Everything on testnet. Simulated inputs are labeled as simulated.

## Layers
1. `contracts/` - hash-based (WOTS+/XMSS) signature verifier, settlement + request-bound escrow, optimistic aggregation pool (Solidity, Foundry)
2. `agent/` - signer, key-state manager, aggregator, guardian state machine, evidence feeds (TypeScript)
3. `spec/` - TLA+ model of the guardian
4. `dashboard/` - live view of agents, gas, and the decision trace
5. `bench/` - gas and throughput measurements

## How it's made
Built with AI coding assistance (see this section in the final submission for details).
