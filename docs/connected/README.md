# Swole Cat Connected | Development entry point

**Always read this file first when resuming Connected development.**
Last updated: 2026-12-05. Branch: connected-phase-00-foundation.
Baseline: installed v0.95.0 Testing candidate, Android 149, source f509820fbdc7ec640802292ed389d49671381834. Stabilization PR #105 remains separate. Published Testing feed observed v0.94.1/147; Beta v0.94.2/148. Do not assume manual candidate installation means main or feed advanced.

## Source of truth
- [Product specification](PRODUCT_SPEC.md) — scope, owner-approved rules, roles, privacy, co-op lifecycle, offline behavior, recaps, Crews, acceptance.
- [Safety inventory](SAFETY_INVENTORY.md) — current runtime source anchors, dependencies, cloud ordering and measurement concerns, next engineering work.
- [Stabilization history](../STABILIZATION_V095.md) — v0.95 foundation, prior CI, migration draft and outstanding release gates.
- [Ordering model](../../scripts/connected-sync-order-model.mjs) — first synthetic engineering experiment. Run `node scripts/connected-sync-order-model.mjs`.

- [PostgreSQL ordering proof](POSTGRES_ORDERING.md): disposable real-transaction test and candidate repair designs.

- [Connected measurement contract](MEASUREMENT_CONTRACT.md): explicit units, plan targets, completed sets, summary math, privacy and legacy inventory.

- [Owner isolation and local durability](OWNER_ISOLATION.md): account-bound workspace, fault injection, consent and integration requirements.

- [Technical architecture](TECHNICAL_ARCHITECTURE.md): relational model, lifecycle, commands, server permissions, Realtime and durability boundaries.
- [Threat model](THREAT_MODEL.md): negative authorization and integration acceptance matrix.

- [Co-op prototype](COOP_PROTOTYPE.md): validated two-person simulation, local reconciliation and backend experiment gates.

- [Database session proof](DATABASE_SESSION_PROOF.md): validated independent PostgreSQL connections, atomic commands and permission checks.

- [Online identity foundation](IDENTITY_FOUNDATION.md): profile contract, unique handles, privacy and isolated database tests.

- [Profile experience](PROFILE_FLOW.md): isolated onboarding, owner-bound controller, preview and recovery tests.

- [Friendship foundation](FRIENDSHIP_FOUNDATION.md): quick add/invite UX, relationship consent, privacy and database tests.

- [Functional Friends experience](FRIENDS_FLOW.md): owner-approved functionality-first direction, validated controller and minimal test interface.

- [Workout lobby integration](WORKOUT_LOBBY.md): validated friendship-backed invitations and atomic session launch.

- [Functional lobby flow](LOBBY_FLOW.md): tested pre-start invitation controller and launch handoff.
- [Drop-in Co-op and shared programs](SHARED_PROGRAMS_AND_DROP_IN.md): owner-approved requirements and roadmap impact.

- [Existing workout promotion](WORKOUT_PROMOTION.md): validated local association contract, existing engine integration boundaries and late-join gates.

- [Drop-in lifecycle](DROPIN_LIFECYCLE.md): validated isolated active-host invitations, late join and guest handoff.

- [Core local integration](CORE_LOCAL_INTEGRATION.md): actual bundled runtime save/reload/finish proof, developer-only.

- [Guest core integration](GUEST_CORE_INTEGRATION.md): actual personal recommendation engine, safe guest initialization and recovery proof.

- [Persistent journal](PERSISTENT_JOURNAL.md): transactional owner-bound operation recovery and backup/privacy projection tests.

- [Integrated recovery](INTEGRATED_RECOVERY.md): guest journal-to-core binding, interrupted commit recovery and ordinary app regressions.

- [Host recovery](HOST_RECOVERY.md): verified host journal-to-core association, interruption and detachment.

## Roadmap and evidence
| Phase | Status | Exit criteria |
| --- | --- | --- |
| 00.1 Product specification | Initial spec committed | Owner direction recorded; proposed details distinguishable from approved requirements. |
| 00.2 Cloud/local safety | 00.2a/b/c/d initial safety prototypes passed; production integration gates open | Source inventory, actual isolated transaction tests, private sync repair design, explicit measurement and migration plan, account isolation tests. |
| 00.3 Technical architecture | Draft architecture and reference command tests passed; implementation pending | Schema/command/state-machine contracts, threat model, RLS/role test matrix, isolated environment. |
| 00.4 Prototype | 00.4a simulation and 00.4b isolated database proof passed; live integration pending | Synthetic and isolated two-device co-op reconciliation, independent logs, permissions, failure recovery. |
| 01 Identity | 01a/b isolated identity persistence and profile flow passed; live integration pending | Explicit opt-in, private auth, unique handle, entitlement boundary. |
| 02 Friends/invites | 02a/b isolated database and functional controller passed; live integration pending | Consent, block, revoke, rate limit, secure membership. |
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

- D010 ENGINEERING 2026-12-04: Phase 00.2c strict versioned canonical measurement and plan-slot prototype, reuse existing load codec, working-set-only external recorded load volume, explicit assistance/bodyweight/metric separation, consent-filtered aggregates with unknown values and owner+workout deduplication. Source commits 01d5d063/9e462c90, test b94b8295, CI head f5bab7c3 passed run 47360095132 (13 successful steps). Full field inventory and caveats in MEASUREMENT_CONTRACT.md. No runtime wiring or legacy migration; owner, catalog conventions, consent and permissions must be validated separately.

- D011 ENGINEERING 2026-12-04: Phase 00.2d isolated owner workspace CAS prototype; identity generation/epoch, A/B/A isolation, role downgrade/removal, private offline completion, consent-filtered summary outbox and stable retries. Source b965859e/e56d40d2, tests ac58d6c9, CI 78f837f7. Combined run 47415755562 at head 0c6d5a31 passed all 14 workflow steps, including owner fault injection and previous database/measurement regressions. In-memory storage adapter and trusted identity/authority fixtures only; no real auth, transport, runtime persistence or server revocation implemented. See OWNER_ISOLATION.md.

- D012 ENGINEERING 2026-12-04: Phase 00.3 architecture, threat model and versioned command/reference authorization contract. Docs 87870440/ab0d6c49; command contract 97f88bd9, 3c69d30c, 6147cab0; tests f4cbffe2/4d5f9100; exact code/workflow head 4b7001de passed run 47416801450, 15 successful steps including CONNECTED_COMMAND_CONTRACT_PASS and earlier safety regressions. Preferred private server-controlled schema, session lock-first commands/receipts, coarse graph fence in isolated prototype, no raw private logs in server, Realtime invalidation hints only with topic generation rotation (authorization cache risk); no actual endpoint, RLS implementation, receipt engine or migration. Architecture choices remain draft, pricing open. Reference policy is synthetic trusted state only, not authentication or deployed security.

- D013 ENGINEERING 2026-12-04: Phase 00.4a pure two-person session reducer (1af80bf3/f9f4c603), local plan reconciliation (a7754d6b), integration test (94bc2bb7), combined workflow head d0665b3f passed run 47417579626, all 16 workflow steps. Invite/accept/start, scoped actor/permissions, stable receipt replay, conflicting edit rejection, skipped replacement chain, private completed and draft preservation, explicit review, independent finish, consent-limited recap/withdrawal and removal/detach tested. No runtime, authenticated transport, database command implementation or actual device storage. See COOP_PROTOTYPE.md for limitations.

- D014 ENGINEERING 2026-12-04: Phase 00.4b isolated PostgreSQL private-schema session commands/snapshots (65af54b8/d8db991c), independent connection tests (74ea44a1/25070638), CI def21c1e. Initial run 47418426308 failed on literal SQL %rowtype interpolation in Python driver, fixed fixture loading. Combined corrected head 25070638 run 47418566015 passed all 17 workflow steps, including CONNECTED_DB_SESSION_PROOF_PASS and seven detailed DB markers. Actual transactions prove same-revision conflict, unrelated session concurrency, duplicate receipts, atomic rollback, editor revocation, independent finish, removal and graph fence; direct private access denied. Active sessions seeded; subset of commands only, mock auth and coarse locks. No actual Supabase auth/Realtime/runtime integration or production migration. See DATABASE_SESSION_PROOF.md.

- D015 ENGINEERING 2026-12-04: Phase 01a profile contract a7550c01, isolated PostgreSQL identity fixture 0131e995, contract/DB tests b0405801/56776d08; exact code/workflow head aefb16ed passed run 47419645711, all 19 steps. Verified concurrent username uniqueness, stable separate public identity, one profile per owner, explicit opt-in, exact-handle discovery, revisioned owner edits, symmetric block denial, opt-out, entitlement checks and limited lookup budget. Initial username immutable; display name editable; proposed discovery default private. Mock auth only, distinct fixture identity and session graph, no production account/billing/runtime changes. See IDENTITY_FOUNDATION.md.

- D016 ENGINEERING 2026-12-04: Phase 01b profile controller 91df6268/f2e655e8, synthetic transport 88dc9cb3, standalone preview fbe0437a/9efac4c2, tests 1c9ec6e4. Exact code/workflow head 1ae3bc73 run 47433128317 passed all 20 workflow steps including CONNECTED_PROFILE_FLOW_PASS and four detailed recovery markers. Explicit opt-in, private discovery, profile edits, access changes, lost response recovery and stale owner callbacks validated in controller/mock. Preview outside app build; browser/device/accessibility tests and actual authenticated transport remain pending. See PROFILE_FLOW.md.

- D017 OWNER-APPROVED 2026-12-04: global, case-normalized username uniqueness, first successful committed claim owns the handle. Duplicate claim must explicitly say username already taken; allow correction after confirmed own profile state, never overwrite another owner. Display names may duplicate; opt-out retains claim. Handle rename/deletion reuse remains deferred. Isolated DB constraint distinguishes P1001 (taken) from P1002 (own profile exists), mock and controller aligned, tests include simultaneous claims, case variants and opt-out reservation. Code/test head 0b367a90; combined CI run 47433977881 passed all 20 workflow steps, including identity database and profile flow tests. Production migration/auth/runtime still gated.

- D018 OWNER DIRECTION / ENGINEERING 2026-12-04: fast uncluttered friend add and training invitation UX, exact username search, one-tap send/accept, accepted friend picker, compact dark design. Proposed lobby-only workout invite first; active-workout shortcut later. Phase 02a relationship DB fixture eca6f317, tests b84560ed, code/workflow head 23e09120 passed run 47440127964, 21 successful steps and four CONNECTED_FRIEND markers. Crossed sends share one pending pair; no automatic acceptance; recipient only accepts, sender cancels, either removes, block denies both ways and removes relationship, unblock never restores. Identity graph shared for discovery; co-op session fixture still separate. Opt-out cancels pending, masks accepted relationships; accepted links resume on eligible re-enable (proposed). See FRIENDSHIP_FOUNDATION.md. No real app/network/session invitation integration.

- D019 OWNER-APPROVED / ENGINEERING 2026-12-04: prioritize functional front-end workflows, reliability and integration before extensive appearance polish; keep interface basic, quick and usable until owner comfortable with functionality. Phase 02b Friends controller 0032bad2/5ac80e7e, synthetic transport f0584b28, minimal preview 59f63f1a, tests 93d3a8b1, own-block list e00e8c94/647156cc and DB tests a696d1cd. Initial run 47446407350 failed SQL dollar quote syntax, corrected. Exact code/workflow head 647156cc run 47446508633 passed all 22 steps, including friends actions/recovery/owner markers and DB regressions. Controller and preview not live integrated or browser/device tested. See FRIENDS_FLOW.md. No production or release changes.

- D020 ENGINEERING 2026-12-04: Phase 03a isolated friendship-backed lobby fixture bbb6f736, tests 592c9a13, exact code/workflow head d7766206 passed run 47449858104, all 23 steps. Accepted friends only, scoped expiring invitations, duplicate retry, explicit recipient acceptance, host start, atomic session/member creation, existing commands and graph revocation validated. Provisional two-person and one active/outstanding co-op per account, ten-minute lobby expiry. Existing active session fixture shares canonical graph for new lobbies; legacy seeded fallback test-only. Revocation prevents stale lobby/session resurrection, personal workout independent. See WORKOUT_LOBBY.md. No actual runtime/network/auth integration.

- D021 OWNER-APPROVED 2026-12-04: invite accepted friends before or during an ongoing workout, no restart/forced simultaneous start. Persistent shared programs across solo and together training, independent personal workout logs and progression. Scope supersedes earlier late-join/linked-program deferrals. Detailed requirements and proposed defaults in SHARED_PROGRAMS_AND_DROP_IN.md (ad35740b), PRODUCT_SPEC.md updated (8f729dc3). Late join and shared programs not yet implemented.
- D022 ENGINEERING 2026-12-04: Phase 03b functional pre-start lobby controller 767bd437, mock transport 86504ba0, tests 7f12f6d8, workflow 49d25728, minimal preview 60ac0e38. Exact tested head 60ac0e38 run 47459296685 passed all 24 workflow steps including CONNECTED_LOBBY_FLOW_PASS and prior actual PostgreSQL regressions. Earlier run cancelled by preview commit. Safe launch handoff only, no actual workout creation, browser/device testing or real transport. Existing active-workout guard intentionally retained pending promotion proof. See LOBBY_FLOW.md.

- D023 ENGINEERING 2026-12-04: Phase 04a isolated active-workout promotion adapter 3408c453/9763aaba/44abda9c, tests 2445cd43/bc87277c, CI 47122207. Initial run 47459815794 failed synchronous invalid-proof rejection; corrected async interface. Exact tested head 44abda9c run 47459918705 passed all 25 steps including CONNECTED_PROMOTION_PASS and three detailed markers. Metadata-only CAS transition preserves original core-shaped active workout, private config, sets, focus, program/history, distinct occurrence mapping, exact retry, cancellation/cleanup gate, stale structure and finish rejection, concurrent logging and account isolation. Mock store, trusted proof, simulated finish, external timer fixture only; actual core, timers, durable storage and transport not integrated. See WORKOUT_PROMOTION.md.

- D024 ENGINEERING 2026-12-04: Phase 04b isolated drop-in DB lifecycle c87fbf2c/e02d5f23, tests 90177e48, guest handoff d5153544 and tests ffeef956. Exact tested head 5e9f380c run 47460530820 passed all 27 workflow steps on first combined run. Host-only promotion, pending guest denied, latest-plan join, atomic guest membership/receipt retry, terminal cancellation tombstone, finish/expiry/block races, independent completion and active guest workout refusal/stale owner handoff verified. DB and JS separate fixtures, no actual runtime/network integration. See DROPIN_LIFECYCLE.md for remaining cleanup and mode/transport gates.

- D025 ENGINEERING 2026-12-04: Phase 04c.1 inactive core save/finish hooks 1dcc497f/3b07fca6, dev-only bridge 85098edd, actual bundle DOM tests bc059ca9/bfd53006 and CI 9b7ffb7a. Initial run 47461169345 passed live reference proof, failed routine comparison after existing default archivedAt normalization; corrected test baseline. Exact tested head bfd53006 run 47461335771 passed all 30 steps, CONNECTED_CORE_LOCAL_PROOF_PASS and two detailed markers. Actual local save, stable reorder identity, stale set-count rejection, live rest deadline/set references, storage failure rollback, reload, stale owner rejection, one history and program advance verified. Dev bridge excluded normal build; synthetic identity, single-context localStorage, no actual network or full runtime adapter. See CORE_LOCAL_INTEGRATION.md.

- D026 ENGINEERING 2026-12-04: Phase 04c.2a actual guest launch proof 526669b9, tests 5e11d353/87729d9c, workflow 24e38e65. Initial run 47472173215 passed personal progression, failed hold test because nonfocused exercise stops clock by design; test corrected. Exact head 87729d9c run 47472287943 passed all 31 steps, CONNECTED_GUEST_PERSONAL_PROGRESSION_PASS, CONNECTED_GUEST_RECOVERY_PASS and CONNECTED_GUEST_CORE_PASS. Same shared plan yields separate 65/145 lb history-based recommendations; guest workout ID, repeated exercise occurrences, real hold/draft references, local save rollback/reload, one history record, no saved routine/program mutation, substitution reconciliation flag verified. Developer-only bridge, no actual network, cross-context durability, plan application or production privacy. See GUEST_CORE_INTEGRATION.md.

- D027 ENGINEERING 2026-12-04: Phase 04c.2b.1 isolated IndexedDB journal 18be369a/a18271a7, core backup/sync projection 7daa22f2/01f8a6be, journal and actual guest regression fa15aae1/8804655c, CI 19521cd9. Exact tested head 19521cd9 run 47475222974 passed all 32 workflow steps, including CONNECTED_JOURNAL_PASS and CONNECTED_PRIVATE_PROJECTION_PASS. Exact interrupted intent recovery, separate connection transaction serialization, owner selection fencing, receipt checks, terminal cleanup and actual backup/sync/import projection verified. Fake IndexedDB and JSDOM only; not a real durable core transaction or complete privacy/lifecycle proof. See PERSISTENT_JOURNAL.md.

- D028 ENGINEERING 2026-12-04: Phase 04c.2b.2a conditional journal bind/one-shot reservation 581a039a, stale rebind test 797ed180, actual guest operation binding/evidence 0e2fae33, coordinator 11d5fe37, tests caf965c5. Exact code/workflow head b24ccba4 passed run 47475580180 (33 steps); expanded workflow f20921dd passed run 47475671476 (38 steps), including CONNECTED_GUEST_RECOVERY_INTEGRATION_PASS and existing normal workout/account/backup/private-sync regression suites. Interrupted confirmation recovers same durable workout, uncertain save without evidence never relaunches, state replacement and stale owner denied, completed history confirms original ID. Developer-only, fake IndexedDB/JSDOM, separate commit domains, no actual identity/transport integration. See INTEGRATED_RECOVERY.md.

- D029 ENGINEERING 2026-12-04: Phase 04c.2b.2b host journal/core binding 89f1d06e, coordinator c171490c/ab8be612, tests 74838f411, workflow d3186bc6. Initial run 47477089814 failed cross-realm intent validation, fixed by cloning trusted adapter output before strict validation. Exact tested head ab8be612 run 47477240345 passed all 39 steps, including CONNECTED_HOST_RECOVERY_INTEGRATION_PASS, live logging/timer preservation, stale structure and workspace rejection, interrupted confirmation recovery, one completed history record, detach rollback/retry and cleanup. Developer-only JSDOM/fake IndexedDB; no unified transaction, remote cleanup or authenticated transport. See HOST_RECOVERY.md.

- D030 ENGINEERING 2026-12-05: Phase 04c.2b.3 actual browser storage and owner-bound writer proof, including real browser close/reopen, native IndexedDB, Web Locks, guest/host recovery and backup import. Exact crash test head be4af32d30f39ea0acef777bc2d7e794976d84ab, run 47479837423 verified successful with CONNECTED_BROWSER_ABRUPT_PROCESS_TERMINATED_PASS, CONNECTED_BROWSER_ABRUPT_HOST_RECOVERY_PASS and CONNECTED_BROWSER_STORAGE_PASS. Linux isolated process-group SIGKILL after eight-second settling window; not instantaneous power loss, native Android crash or production lifecycle validation. Restore/erase/account transition and ordinary app cross-context wiring remain gates.

- D031 ENGINEERING 2026-12-05: Phase 04c.3a isolated HTTP transport proof implemented (15e34b00, CI b29fd9ef). Loopback HTTP server, random test-only bearer credentials mapped server-side to separate fixture identities, explicit RPC allowlist, exact request fields, independent PostgreSQL transactions, two-account invitation/start, distinct workout IDs, host-only edit, deliberately lost committed response and exact retry, third-party denial and graph revocation. CI result pending. This is a fixture server with synthetic credentials, not real Supabase JWT validation, a deployable endpoint, browser/client adapter, Realtime or device acceptance. No production actions.

## Next checkpoint
Phase 04c.3a: verify isolated HTTP transport CI and fix any failures before advancing. Then build an owner/generation-bound client adapter and integrate authenticated isolated transport with shared plan reconciliation and actual core workout storage; use a dedicated non-production auth environment for real JWT and RLS verification. Restore/erase/account transition, cross-context coordination with ordinary app, device acceptance, shared recaps, persistent shared programs and Crews remain required. Full catalog/commands, cleanup/retention, legacy private sync/measurement cutover, actual JWT/API/RLS/Realtime and physical acceptance remain release gates. No live accounts/database, billing or Testing/Beta promotion. Update hub each checkpoint.
