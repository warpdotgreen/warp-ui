# AGENTS.md — warp-ui

Guidance for coding agents working in this repo. Keep it current: if you change something this file describes, update it in the same PR.

## What this is

The warp.green web frontend (package name `bridge-ui`): the landing page, the message explorer, and the bridge interface people use to move real funds between Chia and Base/Ethereum. Next.js 16 App Router, React 18, strict TypeScript, Tailwind + shadcn/ui.

There is no backend in this repo (no API routes, no server actions). Every transaction is built in the user's browser:

- **EVM side**: wagmi v3 + Reown AppKit v2 (`@reown/appkit`, `@reown/appkit-adapter-wagmi`) + viem, with ethers v6 for encoding/parsing.
- **Chia side**: `greenwebjs` + `clvm` build spend bundles by hand from a wallet-provided *offer*, and push them to a coinset.org full-node RPC.
- **Validator signatures** are read from Nostr relays (`nostr-tools`).

Protocol background lives in the sibling `docs` repo (`docs/developers`); the puzzles and Solidity contracts this UI talks to live in the sibling `cli` repo.

## Commands

npm with `package-lock.json`. `package.json` pins `engines.node` to `24.x`.

| Command | What it does |
| --- | --- |
| `npm ci` | Install. |
| `npm run dev` | `next dev --webpack` on http://localhost:3000. |
| `npm run lint` | `eslint` (flat config in `eslint.config.mjs`, Next core-web-vitals). |
| `npm run build` | `next build --webpack` — also the only type-check. `--webpack` keeps the `CopyPlugin` wasm config in `next.config.mjs` working; Next 16 otherwise defaults to Turbopack. |
| `npm run start` | Serve the production build. |

Verified on Node v24.14.1: `npm ci`, `npm run lint` (clean) and `npm run build` (exit 0, all 7 routes prerendered as static) succeed. `npm run dev` and `npm run start` were not exercised.

`npm run build` prints a React 18 deprecation warning from Next 16; it is harmless until React 19. Under Node 26, it also prints a few `ExperimentalWarning: localStorage is not available because --localstorage-file was not provided` lines while prerendering. Trust the exit code and the route table. Wallet clients are created lazily on first use (Sage's `SignClient.init` used to run at module load and log a dozen `Cannot read properties of undefined (reading 'getItem')` errors during the build) — do not add module-level browser access.

A build with `NEXT_PUBLIC_TESTNET` unset bakes in mainnet config. That is fine for checking that the build passes; it does not deploy or send anything.

There are **no automated tests and no CI workflows**. `npm run lint` and `npm run build` are the whole safety net, so run both before pushing, and exercise the flow by hand on testnet for anything that touches transactions.

## Mainnet vs testnet

The network is chosen by one env var, read in one place:

```ts
// src/app/bridge/config.tsx
export const TESTNET = process.env.NEXT_PUBLIC_TESTNET === "true";
```

- It is inlined at build time: one build serves exactly one network.
- **Unset means mainnet.** A fresh checkout running `npm run dev` points at mainnet contracts and mainnet RPCs. For development, `cp .env.example .env.local` (it contains `NEXT_PUBLIC_TESTNET=true`).
- Testnet = Chia testnet11 + Sepolia + Base Sepolia. Mainnet = Chia + Ethereum + Base.
- Everything network-dependent is a `TESTNET ? … : …` ternary in `config.tsx`. Keep it that way; do not scatter network checks or addresses through components.
- If you add another env var, add it to `.env.example` and to this section.

The mainnet EVM RPC URLs, also inlined at build time and read only in `config.tsx`. Both are optional: if unset or empty, mainnet falls back to the legacy Infura URLs hard-coded there, so builds without them (Vercel, local dev) keep working.

| Variable | Used for |
| --- | --- |
| `NEXT_PUBLIC_ETHEREUM_RPC_URL` | `ETHEREUM_NETWORK.rpcUrl` (mainnet only) |
| `NEXT_PUBLIC_BASE_RPC_URL` | `BASE_NETWORK.rpcUrl` (mainnet only) |
| `NEXT_PUBLIC_WATCHER_API_ROOT` | Optional override of `WATCHER_API_ROOT` (explorer and landing-page data). Unset means `watcher-api.warp.green` (or the testnet one). In `.github/workflows/cloudflare.yml` it is set only for pull request previews, from the `PREVIEW_WATCHER_API_ROOT` repository variable. |

Testnet builds ignore them and keep the public Sepolia / Base Sepolia endpoints. They go to wagmi's `http()` transports and to the `rpcMap` in `wc/page.tsx`. Set them as GitHub repository *variables* (`vars.*`, not secrets; creating them needs repo admin) for `.github/workflows/cloudflare.yml`; a build only picks up a change when it is rebuilt. They are not set in Vercel, so Vercel builds keep using the Infura fallback while both deploys run. They hold the key of the site's own Alchemy app, `warp-green-ui` (WG-17). The key is public in the bundle, so it is protected by a domain allowlist in Alchemy: `warp.green`, `www.warp.green`, `warp-ui.chia-network.workers.dev` and the `pr-<n>-warp-ui-preview.chia-network.workers.dev` previews. Requests from any other origin, including `localhost`, are rejected, so for local development leave them unset (Infura fallback) or put a personal key in `.env.local`, and a new production or preview hostname has to be added to the allowlist before it goes live. Don't point these variables at the watcher's Alchemy key; that key is server-side and has no domain allowlist.

## Architecture map

```
src/app/
  page.tsx, landingPageComponents/   landing page (stats/messages from the watcher API)
  explorer/                          message explorer (watcher API); links back into /bridge steps
  bridge/
    config.tsx                       ALL network, token, validator, relay, WalletConnect config
    layout.tsx, ClientProvider.tsx   WagmiProvider + ChiaWalletProvider, AppKit, window.Buffer shim
    page.tsx, MultiStepForm.tsx      step router driven by URL query params
    steps/StepZero.tsx               pick token / networks / amount
    steps/StepOne.tsx                confirm + send source-chain tx (amount, tip, toll math lives here)
    steps/StepTwo.tsx                wait for source-chain confirmations
    steps/StepThree.tsx              collect validator sigs + claim on destination chain
    steps/OrOffer.tsx                manual "paste an offer" fallback for Chia
    steps/urls.tsx                   builders for the step URLs
    drivers/portal.tsx               portal singleton, message coins, Nostr signature lookup
    drivers/erc20bridge.tsx          wrapped ERC-20s on Chia: mintCATs / burnCATs, asset id derivation
    drivers/catbridge.tsx            native CATs/XCH: lockCATs / unlockCATs
    drivers/offer.tsx                offer string -> spend bundle, temp-key "security coin"
    drivers/cat.tsx, singleton.tsx   CAT / singleton puzzle helpers
    drivers/rpc.tsx                  coinset RPC (push_tx etc.), spend bundle JSON
    drivers/util.tsx                 BLS init, signature aggregation, hex helpers
    drivers/abis.tsx                 contract ABIs + WrappedCAT bytecode
    ChiaWalletManager/               Chia wallet abstraction (see "Wallets")
    assets/                          supported-assets page, "add token to wallet" buttons
    deploy/                          WrappedCAT deployment page (CREATE2 on Base)
    wc/                              WalletConnect auto-connect helper page
src/components/ui/                   shadcn/ui primitives (see components.json)
src/lib/utils.tsx                    cn(), tooltips, chain icons
public/blsjs.wasm                    BLS wasm; next.config.mjs copies it and adds a rewrite for it
```

### Bridge flow

All flow state is in the URL (`step`, `from`, `to`, `token`, `recipient`, `amount`, `offer`, `tx`, `nonce`, `source`, `destination`, `contents`, `portal_bootstrap_id`). Nothing is persisted server-side, so a URL is how a user resumes a half-finished transfer after a reload, and the explorer generates the same URLs via `steps/urls.tsx`. Treat the query-param names and encodings as a compatibility surface: a rename strands users who are mid-bridge.

1. **Step 0** — choose token, direction, amount; recipient comes from the connected wallet on the destination side.
2. **Step 1** — send on the source chain.
   - EVM source: `bridgeEtherToChia` / `bridgeToChia` on the ERC20Bridge, or `bridgeBack` on a WrappedCAT contract (after an ERC-20 `approve` where needed).
   - Chia source: the wallet creates an offer that offers assets and requests nothing; `burnCATs` / `lockCATs` turn it into a spend bundle that is pushed with `pushTx`.
3. **Step 2** — wait `confirmationMinHeight` confirmations. Base counts L1 blocks through the `L1Block` predeploy (`l1BlockContractAddress`), not L2 blocks.
4. **Step 3** — `getSigsAndSelectors` pulls validator signatures from Nostr; then either `receiveMessage` on the EVM Portal, or (Chia destination) a second offer funds `mintCATs` / `unlockCATs`.

### External services (all called from the browser)

coinset.org RPC (`CHIA_NETWORK.rpcUrl`), EVM RPCs (`rpcUrl` per network; mainnet Ethereum/Base come from `NEXT_PUBLIC_ETHEREUM_RPC_URL` / `NEXT_PUBLIC_BASE_RPC_URL`), the Nostr relays in `NOSTR_CONFIG.relays`, the watcher API (`WATCHER_API_ROOT`, sibling `watcher` repo), and WalletConnect. Because the code runs client-side, anything in `config.tsx` — including the RPC URLs with their keys and the WalletConnect project ids — is public. Never put a real secret in this repo or in a `NEXT_PUBLIC_*` variable.

The EVM RPC URLs serve only reads; transactions are signed and sent through the user's wallet. Through wagmi/viem the app calls `eth_call` (contract reads, `useReadContracts` multicalls, the simulation `writeContract` runs before sending, and historical reads of the Base `L1Block` predeploy at the transaction's block in Step 2), `eth_blockNumber` (polling), `eth_getBalance`, `eth_getTransactionReceipt`, `eth_getTransactionByHash`, `eth_getBlockByNumber` (replacement detection), and AppKit's ENS lookups on mainnet. It does not call `eth_getLogs` or install filters: the `MessageSent` event is read from the transaction receipt, and history comes from the watcher API. Keep it that way, or check the provider's `eth_getLogs` block-range limits first (Alchemy's free tier allows 10 blocks).

## Wallets

Chia wallets implement `WalletConfig` in `ChiaWalletManager/wallets/index.ts` (`connect`, `disconnect`, `createOffer`, `addCAT`) and are consumed through `useWallet()` from `WalletContext.tsx`. The UI never asks a Chia wallet to sign a transaction directly; it only asks for an offer.

| Wallet | File | Transport | Notes |
| --- | --- | --- | --- |
| Sage | `wallets/sage.tsx` | WalletConnect (`chia_getAddress`, `chia_createOffer`) | `addCAT` is a no-op |
| Goby | `wallets/goby.tsx` | injected `window.chia` | `disconnect` is a no-op |
| WalletConnect (Chia reference wallet) | `wallets/walletconnect.tsx` | WalletConnect (`chia_getCurrentAddress`, `chia_getWallets`, `chia_createOfferForIds`, `chia_addCATToken`) | maps asset ids to wallet ids; errors if a CAT wallet is missing |
| Manual offer | `steps/OrOffer.tsx` | user pastes `offer1…` | must keep working for every Chia-side action |

EVM wallets go through AppKit/wagmi (`ClientProvider.tsx`, `wagmiConfig` in `config.tsx`). Two spots bypass wagmi and behave differently per wallet: `AddERCTokenButton.tsx` calls `window.ethereum` directly, and the insufficient-balance guard in `StepOne.tsx` only runs when the wallet reports itself as MetaMask.

A wallet change has to be checked against all of the above; the three Chia wallets return addresses and offers in different shapes.

## Hazards and invariants

This UI constructs transactions for real money. A mistake here usually does not throw — it produces a spend that fails on-chain, or one that succeeds with the wrong amount or recipient.

**Units and decimals** (`StepOne.tsx`)
- Everything crossing the bridge is denominated in mojos. CATs have 3 decimals, XCH has 12.
- ETH is bridged as milliETH: the amount is parsed with 6 decimals when the source is EVM and 3 when the source is Chia. The on-chain contracts scale mojos by `10 ** (decimals - 3)` (ERC20Bridge) or by `mojoToTokenRatio` (WrappedCAT; the deploy page uses `1e15`).
- The "returning to EVM" display branch assumes 6 decimals for every non-ETH EVM token. The `approve` amount uses the token's on-chain `decimals()`.
- Amounts are `bigint` until they are handed to a Chia wallet, where they become JS `number`s (`parseInt(amountMojo.toString())`). `drivers/rpc.tsx` also patches `BigInt.prototype.toJSON` globally to return a `Number`. Both are only safe below 2^53.

**Tip, toll, fee** — three different things:
- *Tip*: 0.3% (30 bps), taken by the contracts/puzzles. `StepOne.tsx` re-implements it in three branches (flooring the tip at 1 unit) purely to display the output amount and reject dust, and `deploy/page.tsx` passes `30` to the WrappedCAT constructor. The UI math must match `cli/contracts` (`amount * tip / 10000`).
- *Toll*: `messageToll` per network in `config.tsx` (1,000,000,000 mojos on Chia, 0.00001 ETH on EVM). The contracts `require(msg.value == messageToll)`, so the value sent must be exact. On Chia the toll is part of what the offer offers.
- *Chia network fee*: `2500000000` mojos is hard-coded in `StepOne.tsx`, `StepThree.tsx`, `wallets/sage.tsx` and `wallets/walletconnect.tsx` (the last two ignore the `fee` they are passed). Change all four together.

**Protocol constants shared with `cli`**
- The hex puzzles in `drivers/*.tsx` (`PORTAL_MOD`, `MESSAGE_COIN_PUZZLE_MOD`, `BRIDGING_PUZZLE`, `LOCKER_MOD`, `UNLOCKER_MOD`, `CAT_MINTER_MOD`, `WRAPPED_TAIL_MOD`, …) are copies of `cli/puzzles/**/*.clsp.hex`, and the curry/solution builders mirror the Python in `cli/drivers` (the Python is quoted in comments above each function). They must stay byte-identical to what is deployed; a different byte is a different puzzle hash, which is a different address. Never edit them here first.
- `drivers/abis.tsx` mirrors `cli/contracts`. `WrappedCATBytecode` and the salt in `deploy/page.tsx` determine the CREATE2 address the page predicts and the locker/unlocker puzzle hashes it initialises the contract with.
- Network ids `xch`, `bse`, `eth` are the 3-byte chain ids in protocol messages (`stringToHex(network.id)`), puzzle curries and the EIP-712 payload. They are not display strings.
- The EIP-712 domain (`"warp.green Portal"`, version `"1"`, chain id, portal address) and `Message` type in `getSigsAndSelectors`, and the `MessageSent(bytes32,address,bytes3,bytes32,bytes32[])` event in `StepTwo.tsx`, must match `Portal.sol`.
- Wrapped ERC-20 asset ids are derived, not listed: `getWrappedERC20AssetID` depends on `portalLauncherId`, the EVM network id and `erc20BridgeAddress`. Touching any of those silently changes every derived asset id.

**Validator set and signatures** (`config.tsx`, `drivers/portal.tsx`)
- `NOSTR_CONFIG.validatorKeys[i]` and each network's `validatorInfos[i]` describe the same validator. The code maps Nostr pubkey to EVM address by index and builds the Chia signature bitmask in that order. Reordering one list without the others breaks claiming.
- For EVM destinations, signatures are verified locally, de-duplicated per validator, sorted ascending by signer address and truncated to `signatureThreshold`; the Portal reverts with `!order` otherwise. For Chia, the selector bitmask must name exactly the signatures that are aggregated. Both were production fixes (`f5171b9`, `2edfdc6`).
- `signatureThreshold`, `multisigThreshold`, `portalLauncherId`, `aggSigData` and all contract addresses are per-network facts about deployed state. Change them only to follow an on-chain change (e.g. a rekey), and cite the source in the PR.
- `bootstrapPortal` contains a hard-coded coin-id substitution left from downtime recovery (`07ba84a`). Leave it unless you know the history.

**Tokens** (`config.tsx`)
- Tokens are looked up by `symbol` (`TOKENS.find`), so symbols must be unique. Step 3 maps a message back to a CAT by matching `contractAddress` against the message source.
- A token is listed only if it is in the `TOKENS` array for that network; most community CATs are mainnet + Base only.
- Listing a CAT follows `.github/pull_request_template.md` and `docs/users/creating-a-new-wrapped-cat.md`, and comes with docs and watcher PRs. Set `memecoin: true` and/or an `additionalWarning` when the ticker could mislead.

**Browser state**
- localStorage keys in use: `walletConnected`, `walletAddress`, `bls_retries`, `beta-banner-closed`, the WalletConnect stores prefixed `sage-wc-data:` and `chia-wc-data:`, plus wagmi/AppKit's own keys.
- Disconnecting Sage or WalletConnect removes only that wallet's own `sage-wc-data:` / `chia-wc-data:` keys (`CustomWalletConnectStorage.clear()`); `WalletContext` then removes `walletConnected` and `walletAddress`. The EVM session and other keys are left alone.
- `wc/page.tsx` writes wagmi's store by hand (currently store `version: 3` for wagmi v3) plus AppKit's `@appkit/*` connection keys, using the chain ids of `BASE_NETWORK` and `ETHEREUM_NETWORK` from `config.tsx`. Keep the store version and connection keys in sync with the installed wagmi/AppKit versions.
- BLS runs from wasm. `initializeBLSWithRetries` plus the `bls_retries` reload loop in Steps 1 and 3 exist because initialisation fails intermittently. The wasm is served through the CopyPlugin entry and the `/:path*/blsjs.wasm` rewrite in `next.config.mjs`.

**Rendering constraints**
- Pages that call `useSearchParams` must sit under a `<Suspense>` boundary (`bridge/layout.tsx` provides one; `deploy/` and `wc/` add their own) or `next build` fails.
- Wallet, driver and step code is client-only. Anything touching `window`, `localStorage` or `navigator` belongs in a `"use client"` component, inside an effect or handler.
- The app relies on a Next.js server for `rewrites()`; it is not a static export.

## Conventions

- 2-space indent, `@/` alias for `src/`. Semicolon and quote style vary by file; match the file you are in.
- Driver files are `.tsx` even though they contain no JSX; keep the existing names.
- User-facing errors go through `sonner` toasts with a stable `id`.
- New UI primitives come from shadcn/ui into `src/components/ui`.
- Commit subjects are short and lower-case (`add EURe`, `sig lookup fix`); token listings are `Add <TICKER>` on a branch named after the token, merged by PR into `master`.
- `@walletconnect/sign-client`, `@walletconnect/types`, `@walletconnect/ethereum-provider`, `clvm`, `bech32` and `date-fns` are imported directly and declared in `package.json` (some also arrive transitively through `greenwebjs`/AppKit). Keep them declared and run `npm run build` after any change to `package.json` or the lockfile.
- `package.json` `overrides` hold `es-toolkit`, `zod` and AppKit's `semver` at patched versions to keep `npm audit` clean while AppKit 2.0.0 pins older ranges. Re-check whether they are still needed when upgrading AppKit, wagmi or viem.

## Deploys and incidents

- Production is moving from Vercel to the `warp-ui` Cloudflare Worker, which `.github/workflows/cloudflare.yml` deploys on every push to `master` (pull requests get `pr-<n>` previews). Vercel still builds, using the Infura fallback. `@vercel/analytics` is still mounted in `src/app/layout.tsx`. Treat `master` as what users get and keep it building.
- Precedent for an emergency shutdown: during the August 2026 incident, `80ad6f6` added a `src/middleware.ts` that redirected every route to `/` and replaced the landing page with a notice; `6f3afd1` reverted it.

## Do not

- Do not run a local build or dev server against mainnet by accident — check `.env.local` first.
- Do not change addresses, launcher ids, validator keys, thresholds, relays, puzzle hex, ABIs or bytecode as part of an unrelated change, or "tidy" them.
- Do not rename network ids, token symbols, or step URL parameters.
- Do not change amount, tip, toll or fee arithmetic without tracing every caller and checking it against `cli/contracts` and `cli/puzzles`.
- Do not introduce `Number`/`parseFloat` arithmetic on token amounts that are sent on-chain.
- Do not add secrets, and do not add an env var without documenting it.
- Do not commit generated output (`.next/`, `e2e/output/`, `test-results/`); `c7c4391` had to remove some.
- Do not edit the sibling repos from a task scoped to this one.
