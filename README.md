# Subscription Escrow

On-chain escrow for ERC20 subscription payments. A subscriber deposits tokens upfront; a designated provider claims one billing amount every 30 days; the subscriber can cancel anytime and recover unused funds.

Built with [Hardhat 3](https://hardhat.org/docs/getting-started#getting-started-with-hardhat-3), OpenZeppelin, and [viem](https://viem.sh/) integration tests on Monad-compatible networks.

## Architecture

```mermaid
flowchart TB
    subgraph Actors
        S[Subscriber]
        P[Provider]
        O[Contract Owner]
    end

    subgraph External
        T[(ERC20 Token<br/>e.g. USDC)]
    end

    subgraph OnChain["SubscriptionEscrow"]
        direction TB
        MAP["subscriptions[subscriber]<br/>provider · token · billingAmount<br/>balance · startedAt · lastClaimAt · active"]
        GUARD["Ownable · Pausable · ReentrancyGuard"]
    end

    S -->|"approve + subscribe(deposit)"| T
    T -->|"safeTransferFrom"| OnChain
    OnChain --> MAP

    P -->|"claim(subscriber)<br/>once per 30-day period"| OnChain
    OnChain -->|"safeTransfer(billingAmount)"| P

    S -->|"cancel()"| OnChain
    OnChain -->|"safeTransfer(remaining balance)"| S

    O -->|"pause() / unpause()"| GUARD
    GUARD -.->|"blocks subscribe & claim"| OnChain
    GUARD -.->|"cancel always allowed"| OnChain

    style OnChain fill:#1a1a2e,stroke:#4a9eff,color:#eee
    style T fill:#0f3460,stroke:#4a9eff,color:#eee
```

### Component roles

| Component | Responsibility |
|-----------|----------------|
| **Subscriber** | Deposits ERC20 via `subscribe`, holds one active subscription per address, can `cancel` for a full refund of unused balance |
| **Provider** | Calls `claim(subscriber)` to receive one `billingAmount` per 30-day billing period |
| **Owner** | Emergency `pause` / `unpause` of new subscriptions and claims |
| **SubscriptionEscrow** | Holds escrowed tokens, enforces schedule and access control, emits lifecycle events |

### Subscription lifecycle

```mermaid
stateDiagram-v2
    [*] --> Active: subscribe()
    Active --> Active: claim() after 30 days\n(balance ≥ billingAmount)
    Active --> Inactive: claim() leaves balance < billingAmount
    Active --> Refunded: cancel()
    Inactive --> [*]
    Refunded --> [*]

    note right of Active
        pause() blocks subscribe & claim
        cancel() works even when paused
    end note
```

### Core flows

1. **Subscribe** — Subscriber approves the escrow contract, then calls `subscribe(token, provider, billingAmount, depositAmount)`. Tokens move into escrow; `lastClaimAt` is set to `block.timestamp` (first claim is available after 30 days).
2. **Claim** — Provider calls `claim(subscriber)` after each billing period. One `billingAmount` is transferred to the provider; the subscription auto-deactivates when the remaining balance is less than one full billing period.
3. **Cancel** — Subscriber calls `cancel()` to receive all remaining escrowed tokens. Works even while the contract is paused.

## User stories

### Subscriber

| ID | Story | Acceptance criteria |
|----|-------|---------------------|
| US-1 | As a **subscriber**, I want to **prepay for a subscription in ERC20** so that my provider is paid on a predictable schedule without recurring approvals. | I can call `subscribe` with a token, provider, monthly amount, and deposit; tokens are held in escrow; I see a `Subscribed` event. |
| US-2 | As a **subscriber**, I want to **cancel anytime** so that I recover funds I have not yet paid out to the provider. | `cancel()` returns my full remaining balance; subscription becomes inactive; `Cancelled` event is emitted. |
| US-3 | As a **subscriber**, I want to **cancel even during an emergency pause** so that I am never locked out of my unused funds. | `cancel()` succeeds while `subscribe` and `claim` are paused. |
| US-4 | As a **subscriber**, I want **only one active subscription per wallet** so that escrow accounting stays simple and unambiguous. | A second `subscribe` while active reverts with `AlreadyActiveSubscription`. |

### Provider

| ID | Story | Acceptance criteria |
|----|-------|---------------------|
| US-5 | As a **provider**, I want to **claim my fee once per billing period** so that I am paid for service delivered on a monthly cadence. | Only my address can `claim` for my subscribers; each claim transfers exactly `billingAmount`; next claim is blocked until 30 days after the previous claim (`ClaimTooEarly` otherwise). |
| US-6 | As a **provider**, I want the subscription to **end automatically** when prepaid funds run out so that I do not claim against an exhausted balance. | After a claim that leaves `balance < billingAmount`, the subscription is marked inactive. |

### Contract owner

| ID | Story | Acceptance criteria |
|----|-------|---------------------|
| US-7 | As the **contract owner**, I want to **pause new subscriptions and claims** in an emergency so that we can respond to incidents without trapping subscriber refunds. | `pause()` blocks `subscribe` and `claim`; `unpause()` restores them; `cancel` remains available. |

### Integrator / observer

| ID | Story | Acceptance criteria |
|----|-------|---------------------|
| US-8 | As an **integrator**, I want to **read subscription state on-chain** so that my app can show balance, next claim time, and active status. | `getSubscription(subscriber)` returns provider, token, amounts, timestamps, `active`, and `nextClaimAt`. |

## Contract

| Item | Value |
|------|-------|
| Contract | `contracts/SubscriptionEscrow.sol` |
| Billing period | 30 days (`BILLING_PERIOD`) |
| Dependencies | OpenZeppelin `SafeERC20`, `Ownable`, `Pausable`, `ReentrancyGuard` |
| Fee-on-transfer | Deposit amount is measured by balance delta (transfer-safe) |

## Development

### Prerequisites

- Node.js 18+
- Copy `.env.example` to `.env` and set `PRIVATE_KEY` (and `ETHERSCAN_API_KEY` for verification) when deploying to live networks.

### Install

```shell
npm install
```

### Run tests

```shell
npx hardhat test
```

Run only the Node.js / viem integration tests:

```shell
npx hardhat test nodejs
```

### Networks

The Hardhat config includes local simulation, [Monad Testnet](https://testnet-rpc.monad.xyz) (`chainId: 10143`), and [Monad Mainnet](https://rpc.monad.xyz) (`chainId: 143`).

## License

MIT — see `SPDX-License-Identifier` in contract source.
