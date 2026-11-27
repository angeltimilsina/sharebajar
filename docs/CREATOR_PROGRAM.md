# BAJAR Creator Program

**Discover. Create. Fund. Launch. Trade.**

The Creator Program lets creators, developers and communities set up a project,
design its tokenomics, open transparent community pools with milestone escrow,
govern decisions with their community, and launch tokens across chains — inside
the existing BAJAR app, with its design system, single authentication gateway
and wallet infrastructure.

This document is the source of truth for what is built, what is simulated, how
to run it, and what remains unresolved. **Status: testnet MVP.**

---

## What's built

| Area | Where | Status |
| --- | --- | --- |
| Creator Studio (`/create`) | `src/components/creator/CreatorStudio.tsx` | Live: project creation, tokenomics + vesting editor, workflow, public project directory |
| Creator dashboard (`/create/[slug]`) | `CreatorDashboard.tsx` | Live: Overview, Projects, Community, Pools, Tokenomics, Governance, Analytics, Treasury, Settings |
| Public project pages (`/p/[slug]`) | `ProjectPage.tsx` | Live: about, verification, roadmap, tokenomics chart, pools, announcements, governance, join/leave |
| Community pools (`/pools`, `/pools/[id]`) | `PoolsExplorer.tsx`, `PoolPage.tsx` | **Testnet (Base Sepolia)**: deploy, contribute, signer approvals, cancel, refunds, history |
| Escrow contract | `contracts/CommunityPool.sol` | Written + tested on a local EVM; **not audited**; not yet deployed to a public testnet from here |
| Governance (`/proposals/[id]`) | `src/lib/creator/governance.ts` | Live: proposals, wallet-signed votes, two voting modes, public voting record, discussion |
| Verification & compliance review | Admin → *Creator review* | Live: reviewer queue (treasury admins), decisions audited |
| Tamper-evident audit log | `src/lib/creator/audit.ts` | Live: hash-chained, verifiable, shown per project |
| Token discovery | existing `/discover`, `/token/*`, `/api/v1/*` | Live (unchanged) |
| Token launch | existing `/launchpad` (Solana SPL + EVM ERC-20) | Live (unchanged); a launch can be linked to a project after on-chain verification |
| Swap fee | `PLATFORM_FEE_BPS` default **50 (0.50%)** | Applies to newly registered treasuries; disclosed before signing |

Primary navigation is now **Home · Discover · Create · Pools · Wallet**. Launchpad,
Trade, Agents, Tokens, Intelligence and Learn are in the Account menu.

---

## Launch workflow

`Create Project → Configure Tokenomics → Establish Community Pools → Verify Project → Compliance Review → Launch Token → Establish Liquidity → Marketplace Listing`

- **Create / Tokenomics** — any signed-in wallet. Allocations must total exactly
  100%; each allocation has a cliff and linear vesting (months). Tokenomics are a
  *disclosure*; on-chain enforcement depends on the contracts used.
- **Pools** — owners/admins define terms, then deploy the escrow **from their own
  wallet**. Terms are immutable once deployed.
- **Verify** — owner submits; a platform reviewer (operator+) approves at
  *basic* or *verified* level, or requests changes. Material edits after
  verification (name, tokenomics) send the project back to draft.
- **Compliance review** — requested at submission; reviewers record approved
  jurisdictions. It gates mainnet pools (see below).
- **Launch** — via the existing Launchpad; the owner then links the token, which is
  accepted only if the launch record (verified on-chain by the Launchpad) was made by
  the project owner's wallet.
- **Liquidity** — existing token manager pool creation (Raydium / Uniswap / PancakeSwap).
- **Listing** — verified projects appear in the public directory; sponsored
  placements are always labeled **Sponsored**.

---

## Community pools

Each pool is its own `CommunityPool` contract holding a stablecoin (USDC).

**What the contract enforces** (also shown on every pool page):
1. Funds are held by the contract — not BAJAR, not the creator.
2. The creator (beneficiary) is paid **one milestone at a time**, in order, after
   `threshold` of the independent signers approve on-chain. The beneficiary can't be a signer.
3. Contributions stop at the goal (hard cap).
4. If the goal isn't reached by the deadline, every contributor can reclaim their full contribution.
5. If signers cancel (same threshold), contributors reclaim a pro-rata share of everything not yet released.
6. No owner, no admin, no upgrade path, no fee inside the contract.

**Pool types:** Development, Liquidity, Rewards, Treasury, Custom. Each pool page
shows objective, total contributions, participants, fund allocation (milestones),
transaction history, withdrawal conditions, milestone progress, contract address,
risks and contributor rights.

**Truthful data:** pool figures are read from the contract (`readChainState`), and
history is indexed from the contract's own events (`syncPoolEvents`, idempotent,
resumable). A deployment is accepted only if its creation calldata matches the
pool's published terms **byte for byte** (`expectedDeployData`). If the chain is
unreachable, the page says so — nothing is estimated.

**Contributions are not investments.** The UI states this wherever contributions
are possible; no returns are promised or projected.

---

## Networks and the compliance gate

| Network | Environment | Stablecoin | Status |
| --- | --- | --- | --- |
| Base Sepolia (84532) | testnet | Circle test USDC `0x036C…CF7e` (faucet.circle.com) | **Enabled** |
| Base (8453) | mainnet | USDC `0x8335…2913` | **Disabled** |

Mainnet pools require **all** of: `CREATOR_MAINNET_POOLS=1` on the server, an
approved compliance review for the project, a verified project, and ≥2 signers with
≥2 approvals. Public fundraising and token sales remain disabled by default.

Solana pools need a dedicated on-chain program (Anchor) and are not built yet.

---

## Governance

- Proposal types: general, treasury expenditure, milestone approval, parameter change.
- Who can propose: moderators+ (general), admins+ (everything about money or parameters).
- Voting modes: **one member, one vote** or **weighted by net contribution** to a pool
  (from indexed on-chain events).
- Every vote is a wallet signature over the exact proposal, choice, voter, time and
  domain; the server verifies it and publishes the message and signature, so anyone
  can re-check the tally. One vote per wallet per proposal; signatures expire after 10 minutes.
- Milestone and treasury votes are **advisory**: funds move only when the pool's signers approve on-chain.

---

## Roles (RBAC)

| Role | Can |
| --- | --- |
| Owner | everything below + submit for review, change roles, link a launch |
| Admin | edit project, tokenomics, roadmap; define and deploy pools; money/parameter proposals; analytics |
| Moderator | announcements, general proposals |
| Member | join, vote (one-member mode), comment |
| Platform reviewer | treasury admins: viewer (read queue), operator+ (decide; needs a fresh sign-in) |

Every write is same-site checked, rate-limited and recorded in the audit chain.

---

## Revenue infrastructure

| Stream | Status |
| --- | --- |
| 0.50% swap fee | Default `PLATFORM_FEE_BPS=50`; provider rules apply (Jupiter referral 50–255 bps, 0x ≤ 1000) |
| Token deployment fees | Existing launch-fee schedule (Admin → Launch fees) |
| Creator subscriptions, advanced analytics | Existing Pro plan (USDC, verified on-chain); creator tiers not yet priced |
| Premium / sponsored listings | `creator_projects.sponsored` flag, always labeled "Sponsored"; no self-serve purchase yet |
| Developer API access | Existing `/api/v1` with `BAJAR_API_KEYS` for higher limits; no billing yet |
| Enterprise launch services | Not productized |

The `CommunityPool` contract takes **no fee**; pool contributions are never a BAJAR revenue source.

---

## Configuration

| Variable | Purpose |
| --- | --- |
| `RPC_URL_BASE_SEPOLIA` | Server RPC for pool verification/indexing (default `https://sepolia.base.org`; use a dedicated provider in production) |
| `RPC_URL_BASE` | Server RPC for mainnet pools (only when the gate opens) |
| `CREATOR_MAINNET_POOLS` | `1` to allow mainnet pools for compliance-approved, verified projects. Default off |
| `PLATFORM_FEE_BPS` | Swap fee in bps (default 50) |
| `DATABASE_URL` | Postgres (tables are created automatically) |

Database tables: `creator_projects`, `creator_members`, `creator_announcements`,
`community_pools`, `pool_events`, `governance_proposals`, `governance_votes`,
`governance_comments`, `creator_audit`.

---

## Testing

- `tests/unit/community-pool.contract.test.ts` — the escrow on a local EVM (Ganache,
  Shanghai): unsafe configs rejected, hard cap, in-order threshold releases, full
  refunds after a missed deadline, pro-rata refunds after cancellation, no double refunds.
- `tests/unit/creator.integration.test.ts` — server code end to end against a local
  EVM standing in for Base Sepolia: project → pool → wallet deployment → byte-exact
  verification (tampered terms rejected) → contributions → event indexing → live
  state → signed contribution-weighted vote (forged signature rejected) → audit chain
  verified, and detected after tampering.
- `tests/unit/creator.model.test.ts` — validation rules.
- `tests/e2e/creator.spec.ts` — browser flow with a wallet that signs for real.
- `npm run contracts:check` — committed ABI/bytecode match `contracts/*.sol` (solc 0.8.28); runs in CI.

---

## Architectural decisions

- **Built into the existing app**, reusing the auth gateway (wallet-signed sessions),
  profiles, database, design system and EVM wallet helpers — no parallel stack.
- **Escrow per pool, deployed by the creator's wallet** (no factory, no BAJAR-held keys).
  BAJAR never custodies funds and can't move them.
- **Contracts compiled with pinned solc 0.8.28 via npm** and tested on Ganache, because
  Foundry binaries couldn't be downloaded in this environment. Bytecode targets the
  Shanghai EVM for broad chain compatibility.
- **Off-chain governance with signed votes** for the MVP; on-chain governance (e.g. a
  Governor contract controlling signer actions) is a later step.

---

## Unresolved requirements (must be done before mainnet)

**Security**
- Independent smart-contract **audit** of `CommunityPool.sol` (and a bug bounty).
- Public-testnet deployment and soak test (this environment can't reach testnet RPCs).
- Monitoring/alerting on pool events (large releases, cancellations) and on audit-chain integrity.
- Anti-fraud: impersonation checks on project names/symbols beyond today's review,
  wash-contribution and sybil detection for contribution-weighted votes.
- Rate limits are per instance; use a shared store (Redis) when running multiple instances.

**Regulatory**
- Legal opinion per jurisdiction on community pools: they may be treated as
  crowdfunding, donations or securities depending on terms and marketing.
- **KYC/AML provider** integration (not built) and jurisdiction eligibility checks for
  contributors (today: reviewer-recorded jurisdictions only; contributor location is not verified).
- Terms of service, contributor disclosures and creator obligations reviewed by counsel.
- Tax treatment of contributions and releases.
- Public token sales and fundraising remain **disabled** until the above is complete.

**Product**
- Solana community pools (Anchor program).
- Creator subscription pricing and sponsored-listing purchase flow.
- Real-time push for pool events (today: 20-second refresh + on-view indexing; the
  indexer service can be extended to index pool contracts continuously).
