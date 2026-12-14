# Phase 07 migration preparation (2026-12-08)

REVIEW CANDIDATE ONLY. Separate Git branch from fcfaac78 to avoid cancelling Phase 06e CI, not a second Supabase project. Do not deploy or merge yet.

## Read-only reconciliation evidence

All three hosted migration ledger SQL texts match repository files after removing line comments, normalizing whitespace and ignoring final semicolon. Backup version matches 20261004150339. Sharing hosted 20261006155045 vs repo 20261006153500 and deny hosted 20261006155143 vs repo 20261006155300 are timestamp differences in this comparison. Sync 20261005 is absent from ledger; actual live differences recorded in D121/D122 remain authoritative. Never replay old migrations on production. No ledger changes.

## Candidate

Private global rollout switch defaults false, separate UUID tester allowlist defaults disabled with expiry. Five existing Auth/session-bound profile RPCs check gate after acquiring advisory fence; discovery target must also pass gate and entitlement. Statement-level gate write triggers share existing lock. RLS and explicit privilege revocation; no ordinary client access to controls. No new account, billing integration or changes to legacy tables. Disable gate to roll back while retaining profiles. Client gate and future Friends/session gates still required.

Local proof candidate extends Phase 06e real-provider script with initial closed state, excluded user, allowlist without entitlement, expiry, kill switch and retained profile. Run only in disposable stack with loopback guard. Not executed yet. This file is not a generated migration. 

## Release gates

- Exact Phase 06d/e CI green; resolve local startup before advancing. Do not cancel active compatibility validation.
- Reconcile ledger and observed live sync schema in reviewed non-destructive plan. No blind db push. Verify database recovery point and separate storage recovery; current connector does not expose backup inventory.
- Execute candidate proof with actual provider, add concurrent revocation tests, expired/wrong issuer token tests, security advisors, storage bytes and plan-share endpoint tests. Verify version parity. Generate permanent migration through pinned CLI only after validation. Current CI pins 2.75.0; CLI v3 behavior/config differs (https://supabase.com/changelog.md).
- Deploy additive reviewed schema only to existing hosted project, initially closed and with no seeded accounts or entitlements. Explicit schema exposure review, client gate, old-client compatibility and restricted real-device testing required.
- Rollback disable/revoke with forward correction, never drop existing data.

No hosted mutations, user row reads, new hosted project, release or billing changes.

D124 follow-up: candidate inherits empty local API bootstrap support and non-retryable PT409 stale profile/participation conflict handling. Provider exact-head startup and initial legacy round passed; stale conflict was the first failure. Candidate still unexecuted; integrate with current foundation only after exact-head provider pass. No production migration generated.

## D125 integration checkpoint

Phase 06d/e exact a3d4c75c passed both real provider run 48013055758 (all six PASS markers, including post-Connected and unentitled legacy operations) and cumulative run 48013055755. Integrate candidate into foundation with independent fresh-runner matrix proofs, fail-fast disabled; both baseline and candidate must pass. Fixed candidate SQL dollar quoting from authoring, added expiry/disabled-target discovery tests and real concurrent revocation HTTP test with observed advisory-lock wait. Candidate still not a generated or deployed migration. No live write. Remaining gates: verified backup/recovery, full migration history alignment, actual storage and Edge Function behavior, JWT expiry/issuer coverage, local advisors, app transport, real Google sign-in and device acceptance. Review current Supabase changelog; continue pinned v2 CLI.

D126: 8a85c2a rollout and baseline provider proofs plus cumulative regression all passed. Expanded actual storage and plan-share Edge Function validation in both isolated jobs; pending. Hosted plan-share metadata verify_jwt=false confirmed; no source parity claim or hosted mutation. Remaining release gates unchanged.

D127: full cloud coexistence passed; deployed plan-share source exact match. Hosted advisor only existing leaked-password warning. Candidate token context binds issuer/role/audience/expiry and fails closed if issuer unset; local signed controls and catalog grants assertions added. Pending CI; no production migration yet. Backup availability must be verified separately.

## D128 preflight and recovery gate

Exact ec67960 candidate failed before JWT assertions, due to an invalid single-dollar function body delimiter. Baseline and cumulative passed. Named quote correction plus source preflight committed. No security bypass, no hosted write, no deployment. Rerun exact-head candidate before creating the migration.

### Recovery verification (owner dashboard)

1. Open https://supabase.com/dashboard/project/tpdmcuhsvmffpycgwhqb/database/backups/scheduled and record whether scheduled backups exist, latest successful recovery point (UTC), retention and restoration options. If PITR is configured, record earliest/latest recoverable time and status. Do not restore or enable paid services just to inspect.
2. Database backups do not include Storage object bytes. Existing app backups are not a substitute for database recovery. Record the separate Storage recovery/export procedure and whether it has been verified. Do not copy live user data into development or chat.
3. Record recovery evidence and expected data-loss window before any hosted DDL. If no viable recovery exists, stop hosted rollout and agree on a safe backup strategy first.
4. Reconcile legacy migration ledger in a separately reviewed plan using verified SQL matches and live sync drift. Avoid blindly replaying existing DDL. Prepare a fresh disposable replay of the additive migration, catalog/advisor review, fail-closed controls and post-migration legacy compatibility. Keep hosted rollout off until approved.

No backup existence, restoration or paid plan is assumed.

D129: restored valid provider workflow from ec67960, with standalone source preflight. d3e1e39 provider run failed before scheduling any jobs; cumulative passed. Candidate SQL named delimiters inspected and paired; actual authorization test remains pending. No production changes.

D130: baseline and preflight green, candidate reached default denial then failed HS256 harness assumption. Algorithm-aware disposable signer added; pending CI, no production changes.

D132: enhanced security PASS at 855f1c6; D131 preflight re-run matches hosted baseline exactly. Disposable CLI-generated migration candidate workflow added, full provider proof targets generated file, only successful proof uploads SQL and hashes. Pending execution; no permanent deployment or migration ledger change. Separate fresh CLI replay and advisors, history alignment and recovery required.

D133: baseline and regression passed; candidate container startup failed binding mail port 54324. Exclude unused mailpit using CLI help-supported name. Generated candidate now replayed with local CLI and exact ledger check plus repeat up, rather than raw SQL only. No live changes, no verified artifact yet.

D135: generated migration and local CLI replay fully validated at 87e8181, artifact 16214819471. Integrated separate historical replay matrix, pending results. See PHASE_07F_HISTORY_RECONCILIATION.md. No hosted mutation.
