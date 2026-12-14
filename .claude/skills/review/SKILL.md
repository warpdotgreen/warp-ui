---
name: review
description: Review the current branch's diff against master for warp-ui, using a repo-specific checklist (transaction construction, amount/tip/toll/fee math, cli puzzle and contract compatibility, mainnet vs testnet config, every supported wallet, SSR, deploy targets). Use when asked to review a branch, a PR, or local changes in this repo, or before opening a PR.
---

# /review — warp-ui branch review

This frontend builds and submits transactions that move real funds. Review for "can this lose, strand, or misdirect someone's money" first, and for code quality second.

Read `AGENTS.md` before starting; the invariants it lists are what you are checking against.

## 1. Get the diff

```bash
git fetch origin master
git diff --stat origin/master...HEAD        # scope
git diff origin/master...HEAD               # the review target (three dots: changes since the merge base)
git log --oneline origin/master..HEAD       # commits on the branch
git status --short                          # uncommitted work — include it, and say that you did
```

If the user names a PR, use `gh pr diff <number> --repo warpdotgreen/warp-ui` and `gh pr view <number>` instead. If the diff is empty, say so and stop.

Read every changed file in full, not only the hunks, and read the callers of anything whose signature or return shape changed. For changes under `src/app/bridge/drivers/`, also open the matching file in the sibling `cli` repo if it is checked out at `../cli` (or wherever the workspace keeps it); if it is not available, say the cross-check was not done.

## 2. Run the checks

```bash
npm run lint
npm run build
```

These are the only automated checks; the repo has no tests and no CI. Report the actual result of each. If you could not run one, say so — do not report it as passing.

## 3. Checklist

Go through every item. Each one ends up either as findings or as an explicit "considered, N/A" line in the output. Do not silently skip an item.

### A. Transaction construction
- Any change in `drivers/portal.tsx`, `drivers/erc20bridge.tsx`, `drivers/catbridge.tsx`, `drivers/offer.tsx`, `drivers/cat.tsx`, `drivers/singleton.tsx`, `drivers/util.tsx`, `drivers/rpc.tsx`: trace the spend bundle end to end. Are coin ids, puzzle hashes, parent info, announcements, `ASSERT_CONCURRENT_SPEND`, `reserveFeeCondition` and the aggregated signature still consistent with each other?
- EVM calls in `steps/StepOne.tsx` (`bridgeEtherToChia`, `bridgeToChia`, `bridgeBack`, `approve`) and `steps/StepThree.tsx` (`receiveMessage`): correct `address`, `abi`, `functionName`, argument order, `value`, and `chainId`? Is the `approve` spender still `erc20BridgeAddress` and the USDT ABI special case intact?
- Recipient handling: the zero-address guards in `StepOne.tsx`, `burnCATs` and `lockCATs`, the `addressToPuzzleHash` conversion for Chia recipients, and `ethers.getAddress` for EVM recipients. Can a malformed or empty recipient reach a transaction?
- `deploy/page.tsx`: salt, `WrappedCATBytecode`, constructor args (`tip` 30, `mojoToTokenRatio` 1e15, chain id `xch`), and the locker/unlocker puzzle hashes passed to `initializePuzzleHashes`. Any change alters the predicted CREATE2 address.

### B. Amounts, decimals, tip, toll, fee
- Decimals: CAT 3, XCH 12, ETH/milliETH 6 from EVM and 3 from Chia (`StepOne.tsx`). Does the change keep `parseUnits`/`formatUnits` pairs consistent in all three output-amount branches and in `offerReqString`?
- Is any on-chain amount passing through `Number`, `parseFloat` or `parseInt` where it was `bigint` before? The existing `parseInt(amountMojo.toString())` handoff to wallets and the global `BigInt.prototype.toJSON` in `drivers/rpc.tsx` are known limits; flag anything that widens them.
- Tip: 30 bps, `amount * 30 / 10000`. The displayed output must still equal what `cli/contracts/ERC20Bridge.sol`, `WrappedCAT.sol` and the Chia puzzles pay out.
- Toll: `messageToll` from `config.tsx`, sent as an exact `value` on EVM (contracts revert with `!toll` on mismatch) and included in the XCH the offer offers on Chia (`offerMojoAmount`, including the subtraction when CAT mojos are melted).
- Chia fee: `2500000000` appears in `StepOne.tsx`, `StepThree.tsx`, `wallets/sage.tsx`, `wallets/walletconnect.tsx`. Changed in one place only? `ChiaFeeWarning` in `StepThree.tsx` computes a recommended fee from the pending mempool bundle — still correct?
- Minimum-amount and dust checks ("Amount too low") still reachable for every direction?

### C. Compatibility with `cli` (puzzles, contracts, message format)
- Any edit to a `*_MOD` hex constant, `*_MOD_HASH`, `BRIDGING_PUZZLE(_HASH)`, `OFFER_MOD(_HASH)`, `CAT_MOD_HASH`, `SINGLETON_*` constant: is it byte-identical to the corresponding `cli/puzzles/**/*.clsp.hex` (or chia-blockchain puzzle) and was the change made there first? Treat an unexplained edit as blocking.
- Curry argument order and solution shape in the `get*Puzzle` / `get*Solution` functions versus the Python quoted in the comment above each one and `cli/drivers/{portal,wrapped_assets,wrapped_cats}.py`.
- `drivers/abis.tsx` versus `cli/contracts/*.sol`; the `MessageSent(bytes32,address,bytes3,bytes32,bytes32[])` signature and decode in `StepTwo.tsx`; the EIP-712 domain and `Message` type in `getSigsAndSelectors`.
- Message contents layout: Step 3 distinguishes native CATs from wrapped ERC-20s with `contents.length == 2` and reads the amount from `contents[2]`. Does the change respect that?
- Signature handling in `getSigsAndSelectors`: validator filter, local EVM signature verification, one signature per validator, ascending sort by signer address, truncation to `signatureThreshold`, and (Chia) a selector bitmask that names exactly the aggregated signatures.
- Network ids `xch` / `bse` / `eth` untouched.

### D. Mainnet vs testnet config (`src/app/bridge/config.tsx`)
- Does every new or changed value have both a testnet and a mainnet branch, and is each in the correct branch? Mainnet-only tokens must be only in the mainnet `TOKENS` array.
- Changed address, `chainId`, `portalLauncherId`, `aggSigData`, `signatureThreshold`, `multisigThreshold`, `validatorInfos`, `multisigInfos`, `NOSTR_CONFIG.validatorKeys`/`relays`, `rpcUrl`, `confirmationMinHeight`: is there a cited source (on-chain state, `docs/developers/contract-addresses.md`, a rekey)? Are the validator lists still index-aligned across Chia, Ethereum, Base and Nostr?
- Would the change alter `getWrappedERC20AssetID` output for existing tokens (it depends on `portalLauncherId`, network id, `erc20BridgeAddress`)?
- New `TESTNET` checks outside `config.tsx`? New hard-coded mainnet values such as the `8453`/`1` already in `wc/page.tsx`?
- Token listings: unique `symbol`; asset id is 64 hex chars; contract address is valid and matches the PR description and the docs PR; right `sourceNetworkType`; `getSpecificSymbol` uses the matching `makeCoinsetNativeToken`/`makeEVMNativeToken`; `memecoin` and `additionalWarning` set appropriately; token actually added to `TOKENS`; the PR template table (docs PR, watcher PR, test bridges in both directions) is filled in.

### E. Every supported wallet
For any change to connect/disconnect, address handling, offer creation, asset adding, or the UI around them, state the effect on each:
- **Sage** — `ChiaWalletManager/wallets/sage.tsx` (WalletConnect; `chia_getAddress`, `chia_createOffer`).
- **Goby** — `ChiaWalletManager/wallets/goby.tsx` (injected `window.chia`; returns a puzzle hash that is encoded with `CHIA_NETWORK.prefix`).
- **WalletConnect / Chia reference wallet** — `ChiaWalletManager/wallets/walletconnect.tsx` (`chia_getCurrentAddress`, `chia_getWallets`, `chia_createOfferForIds`, `chia_addCATToken`; needs a CAT wallet per asset).
- **Manual pasted offer** — `steps/OrOffer.tsx`, used from `StepOne.tsx` and `StepThree.tsx`.
- **EVM wallets via Web3Modal/wagmi** — `ClientProvider.tsx`, `EthereumWalletButton.tsx`, chain switching in `StepOne.tsx`/`StepTwo.tsx`/`StepThree.tsx`, injected and WalletConnect connectors. Note the MetaMask-only balance guard in `StepOne.tsx` and the direct `window.ethereum` call in `assets/components/AddERCTokenButton.tsx`.
- `WalletConfig` in `wallets/index.ts` and `createOfferParams`/`addCATParams` in `wallets/types.ts`: if the interface changed, did all three implementations and `WalletContext.tsx` change with it?
- Persistence: `walletConnected`/`walletAddress` in localStorage, the reconnect-on-load effect in `WalletContext.tsx`, the `sage-wc-data:` / `chia-wc-data:` stores, and the `localStorage.clear()` on Sage/WalletConnect disconnect.

### F. Error, loading and rejection states
- User rejects the wallet prompt (EVM tx, approval, chain switch, Chia offer): does the UI return to an actionable state? Look for `waitingForTx`/`status` flags that are set and never reset.
- RPC, Nostr relay, watcher API or `welcome-kits.kuhi.to` failure or slow response: handled, retried, or surfaced? No unhandled promise in a `useQuery` `queryFn` or effect.
- `pushTx` outcomes: `success: false`, the `INVALID_FEE_TOO_CLOSE_TO_ZERO` path, and `status !== "SUCCESS"`.
- BLS initialisation failure and the `bls_retries` reload loop in `StepOne.tsx`/`StepThree.tsx`.
- Fewer signatures than `signatureThreshold`; transaction replaced (`onReplaced` in `StepTwo.tsx`); user reloads mid-step or arrives from an explorer link — do the URL params still carry everything needed (`steps/urls.tsx`, `explorer/components/MessageTableBody.tsx`)? Were any param names or encodings changed?
- Toasts use `sonner` with a stable `id`; messages tell the user what to do next.

### G. SSR and rendering constraints
- `"use client"` present where hooks or browser APIs are used; no `window`/`localStorage`/`navigator` access during render or at module top level of code the server evaluates.
- `useSearchParams` only under a `<Suspense>` boundary (`bridge/layout.tsx`, or a local one as in `deploy/page.tsx` and `wc/page.tsx`).
- Hydration: nothing rendered differs between server and first client render (localStorage-derived state must be set in an effect, as `TopBanner.tsx` does).
- `next.config.mjs`: the `blsjs.wasm` CopyPlugin entry, the `/:path*/blsjs.wasm` rewrite, `resolve.fallback.fs`, and the `externals` list still intact; `public/blsjs.wasm` still present.
- New middleware, route handlers, server actions, `next/image` remote hosts or `rewrites` — the app currently has none beyond the wasm rewrite; anything new needs a reason.

### H. Every deploy target
- Does the change behave the same on every place this app is deployed (production today is Vercel; check the repo for any other target config added since)? Look for reliance on platform-specific behaviour: Node-only APIs, filesystem access, middleware/edge runtime differences, image optimisation, rewrites, `@vercel/analytics`.
- Build-time versus run-time: `NEXT_PUBLIC_*` values are inlined at build, so each target and each network needs its own build.
- `engines.node` (`24.x`) still satisfied by every target.

### I. Env vars and secrets
- New `process.env.*` usage: documented in `.env.example` and `AGENTS.md`, with a safe default? Remember unset `NEXT_PUBLIC_TESTNET` means mainnet.
- Nothing secret added to client code or `NEXT_PUBLIC_*`; no `.env*.local`, keys or tokens committed.

### J. Accessibility and mobile
- New interactive elements are real buttons/links with accessible names; inputs have labels; focus order and the "Skip Navigation" link in `bridge/layout.tsx` still work; information is not conveyed by colour or tooltip alone (`withToolTip` content is hover-only).
- Layout at narrow widths: `components/Nav/MovileNav.tsx`, `MultiStepForm.tsx`, the wallet modal (`WalletModal/`), long addresses and offer strings wrapping instead of overflowing.
- Warnings users must see (memecoin / `additionalWarning` in `StepZero.tsx`, testnet banner in `TopBanner.tsx`) still visible.

### K. Tests, lint, verification
- `npm run lint` and `npm run build` results (from step 2). New `eslint-disable` comments justified?
- No test suite exists, so ask: how was this verified? For anything in A–E, expect evidence of a testnet round trip in each affected direction, with each affected wallet. Say plainly if there is none.
- No generated output committed (`.next/`, `e2e/output/`, `test-results/`, screenshots).

### L. Docs
- `AGENTS.md` updated if the change touches anything it states (commands, env vars, file layout, wallets, invariants, localStorage keys, deploy targets)?
- `ChiaWalletManager/wallets/README.md` if the wallet-adding procedure changed; `.github/pull_request_template.md` if the listing process changed.
- Cross-repo follow-ups needed and mentioned: `docs` (contract addresses, user guides), `watcher` (token parsing), `cli`.

### M. Dependencies
- `package.json` and `package-lock.json` changed together, via npm; no second lockfile.
- Bumps to `wagmi`, `viem`, `@web3modal/wagmi`, `ethers`, `greenwebjs`, `nostr-tools`, `next`: read the changelog for breaking changes; these sit directly under transaction code.
- Undeclared imports that resolve only transitively — `@walletconnect/sign-client`, `@walletconnect/types`, `@walletconnect/ethereum-provider`, `clvm`, `bech32`, `date-fns` — still resolve after the change (`npm run build` proves it). New imports are declared.
- New dependency: maintained, necessary, and not pulling a second copy of `clvm`/BLS or wagmi/viem.

## 4. Output format

Write the review in this shape:

```
## Review: <branch> vs master

**Scope:** <N files, one-line summary of what the change does>
**Checks:** lint: <pass | fail | not run — why> · build: <pass | fail | not run — why>
**Verdict:** <Blocking issues | Needs changes | Looks good>

### Findings

1. [blocker] src/app/bridge/steps/StepOne.tsx:87 — <what is wrong>
   Why it matters: <concrete failure: who loses what, or what breaks>
   Suggested fix: <specific change>
2. [major] path:line — …
3. [minor] path:line — …
4. [nit] path:line — …

### Checklist

- A. Transaction construction — <findings #… | reviewed, no issues: what you checked | considered, N/A: reason>
- B. Amounts / tip / toll / fee — …
- C. cli compatibility — …
- D. Mainnet vs testnet config — …
- E. Wallets (Sage, Goby, WalletConnect, manual offer, EVM) — …
- F. Error / loading / rejection states — …
- G. SSR / rendering — …
- H. Deploy targets — …
- I. Env vars and secrets — …
- J. Accessibility / mobile — …
- K. Tests / lint / verification — …
- L. Docs / AGENTS.md — …
- M. Dependencies — …

### Not verified

<anything you could not check: cli repo unavailable, no testnet run, build not run, …>
```

Rules for the output:

- Every finding has a `path:line` in the post-change file, a severity, the concrete consequence, and a suggested fix.
- Severities: **blocker** — can lose, strand or misdirect funds, breaks a wallet or a direction of the bridge, breaks the build, or changes protocol constants without justification. **major** — wrong behaviour in a reachable state, or a missing mainnet/testnet branch. **minor** — correctness or UX issue with limited reach. **nit** — style or cleanup.
- Order findings by severity. If there are none, write "No findings" rather than inventing some.
- All thirteen checklist lines appear every time. An item that does not apply gets `considered, N/A: <reason>` — the reason is required.
- Separate what you confirmed (ran, traced, compared against `cli`) from what you inferred by reading. Unverified claims go under "Not verified".
- Do not fix anything as part of the review unless asked; do not post comments to GitHub unless asked.
