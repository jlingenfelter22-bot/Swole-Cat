# Swole Cat Connected | Development entry point

**Always read this file first when resuming Connected development.**
Last updated: 2026-12-04. Branch: connected-phase-00-foundation.
Baseline: installed v0.95.0 Testing candidate, Android 149, source f509820fbdc7ec640802292ed389d49671381834. Stabilization PR #105 remains separate. Published Testing feed observed v0.94.1/147; Beta v0.94.2/148. Do not assume manual candidate installation means main or feed advanced.

## Source of truth
- [Product specification](PRODUCT_SPEC.md) — scope, owner-approved rules, roles, privacy, co-op lifecycle, offline behavior, recaps, Crews, acceptance.
- [Safety inventory](SAFETY_INVENTORY.md) — current runtime source anchors, dependencies, cloud ordering and measurement concerns, next engineering work.
- [Stabilization history](../STABILIZATION_V095.md) — v0.95 foundation, prior CI, migration draft and outstanding release gates.
- [Ordering model](../../scripts/connected-sync-order-model.mjs) — first synthetic engineering experiment. Run `node scripts/connected-sync-order-model.mjs`.

- [PostgreSQL ordering proof](POSTGRES_ORDERING.md): disposable real-transaction test and candidate repair designs.

## Roadmap and evidence
| Phase | Status | Exit criteria |
| --- | --- | --- |
| 00.1 Product specification | Initial spec committed | Owner direction recorded; proposed details distinguishable from approved requirements. |
| 00.2 Cloud/local safety | 00.2a/b experiments passed; measurement and cutover gates open | Source inventory, actual isolated transaction tests, private sync repair design, explicit measurement and migration plan, account isolation tests. |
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

- D008 ENGINEERING 2026-12-04: new real-transaction proof uses PostgreSQL 16 disposable CI, exact legacy migration and mock auth identity. Candidate temporary trigger serializes authoritative sequence allocation per owner while retaining legacy API shape; compare against versioned journal before choosing production repair. No live migration. Test commit 009087e0, workflow 72ec45a9, design ab66879f. Code/workflow head 72ec45a9 passed run 47358238938 (11 successful workflow steps); logs contain CONNECTED_PG_LEGACY_GAP_PASS, CONNECTED_PG_SERIALIZED_ORDER_PASS, CONNECTED_PG_ROLLBACK_VERSION_TOMBSTONE_PASS, CONNECTED_PG_OWNER_ISOLATION_PASS and CONNECTED_PG_PROOF_PASS. Subsequent documentation-only edits leave tested code unchanged.

- D009 ENGINEERING 2026-12-04: Phase 00.2b actual PostgreSQL concurrent CAS, lost receipt, trigger lock inversion, lock-first multi-record and consistent snapshot boundary tests passed (d78a1f81, run 47358858392). Combined PostgreSQL and abstract reconciliation model run 47359019999 on code/workflow head 4332c468 passed all 12 workflow steps. Prefer per-session lock-first command protocol with current server permissions, expected revision and durable receipts for new Connected sessions. Do not deploy legacy trigger as standalone fix: it can deadlock and cannot recover previously missed rows. Non-destructive reconciliation model preserves local edits and flags divergent versions; production adapter and migration remain open. See POSTGRES_ORDERING.md and scripts/connected-reconciliation-model.mjs.

## Next checkpoint
Phase 00.2c: inventory load, distance, duration, repetitions, assistance, bodyweight and progression fields in current runtime, backups and shares; define explicit canonical units for new Connected payloads and compatible statistics. Prototype conversion and validation with synthetic mixed-unit users; do not migrate existing private records. Phase 00.2d owner-bound persistence, account switching and permission isolation, then Phase 00.3 technical architecture. Existing private-sync cutover, durable local reconciliation, legacy writer compatibility and live Supabase verification remain release gates. Do not deploy migrations, use real accounts or merge into Testing/Beta. Update this entry point after each checkpoint. Pricing remains open.
