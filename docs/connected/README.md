# Swole Cat Connected | Development entry point

**Always read this file first when resuming Connected development.**
Last updated: 2026-12-03. Branch: connected-phase-00-foundation.
Baseline: installed v0.95.0 Testing candidate, Android 149, source f509820fbdc7ec640802292ed389d49671381834. Stabilization PR #105 remains separate. Published Testing feed observed v0.94.1/147; Beta v0.94.2/148. Do not assume manual candidate installation means main or feed advanced.

## Source of truth
- [Product specification](PRODUCT_SPEC.md) — scope, owner-approved rules, roles, privacy, co-op lifecycle, offline behavior, recaps, Crews, acceptance.
- [Safety inventory](SAFETY_INVENTORY.md) — current runtime source anchors, dependencies, cloud ordering and measurement concerns, next engineering work.
- [Stabilization history](../STABILIZATION_V095.md) — v0.95 foundation, prior CI, migration draft and outstanding release gates.
- [Ordering model](../../scripts/connected-sync-order-model.mjs) — first synthetic engineering experiment. Run `node scripts/connected-sync-order-model.mjs`.

## Roadmap and evidence
| Phase | Status | Exit criteria |
| --- | --- | --- |
| 00.1 Product specification | Initial spec committed | Owner direction recorded; proposed details distinguishable from approved requirements. |
| 00.2 Cloud/local safety | Started | Source inventory, actual isolated transaction tests, private sync repair design, explicit measurement and migration plan, account isolation tests. |
| 00.3 Technical architecture | Pending | Schema/command/state-machine contracts, threat model, RLS/role test matrix, isolated environment. |
| 00.4 Prototype | Pending | Synthetic and isolated two-device co-op reconciliation, independent logs, permissions, failure recovery. |
| 01 Identity | Pending | Explicit opt-in, private auth, unique handle, entitlement boundary. |
| 02 Friends/invites | Pending | Consent, block, revoke, rate limit, secure membership. |
| 03 Co-op lifecycle | Pending | Create, invite, accept, start, leave, finish, recovery. |
| 04 Shared plan engine | Pending | Revisioned changes, stable slots, own progression, offline-safe logging. |
| 05 Recaps/copy | Pending | Minimal consented summary and independent routine copy. |
| 06 Crews | Pending | Private memberships, weekly activity, compatible statistics and milestones. |
| 07 Integration/acceptance | Pending | Device security, offline, usability, performance, cost and release review. |

## Decision log
- D001 APPROVED 2026-12-03: core offline tracker remains complete; Connected is optional paid online functionality, pricing not fixed.
- D002 APPROVED: Google sign-in ties to Swole Cat identity, display name, friends, shared live workouts, independent individual logs, shared recap, save workout, persistent private workout groups.
- D003 APPROVED: host controls shared session by default, explicit delegated editing to participants.
- D004 PROPOSED: private opt-in social identity, exact handle discovery, consent-limited sharing, independent copies rather than permanently linked routines, no chat/public feed in MVP.
- D005 PROPOSED: server-authoritative atomic revisioned commands, stable exercise slot IDs, preserve completed logs through edits, disable shared edits offline, allow local completion and rejoin.
- D006 ENGINEERING: stacked isolated branch from verified v0.95.0 candidate to retain fixes without promoting or merging the candidate into main. No user-data or live database changes.
- D007 ENGINEERING: first investigate existing commit-order cursor gap. Abstract model committed at 2aae8c1; locally executed exact Git blob baa6fb29514d564623e245275a33afd45de3f621, passing all assertions. This demonstrates the abstract failure and candidate serialization contract, not a real PostgreSQL proof or fix.

## Next checkpoint
Phase 00.2: reproduce ordering issue with actual independent transactions in an isolated PostgreSQL environment, compare safe revision/repair approaches and legacy compatibility. Then inventory unit fields/writers and account isolation. Do not activate production social features, change live accounts, deploy migrations or merge into Testing/Beta. Previous live Supabase metadata queries timed out; deployed security is not certified. Update this entry point and decision log after each checkpoint with exact commits, tests, unresolved issues and next action. No pricing change or billing implementation.
