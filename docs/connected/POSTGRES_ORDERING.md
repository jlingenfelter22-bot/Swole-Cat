# Phase 00.2a | Database ordering experiment and repair options
2026-12-04. Scope: disposable PostgreSQL, no production access or migration.

## Experiment
The existing migration allocates server_change_seq in a BEFORE INSERT/UPDATE trigger. The deployed provider queries records with seq > cursor, ascending. A concurrent transaction can allocate a smaller sequence and commit after the reader has advanced beyond it.
Run scripts/connected-postgres-order-proof.py only against its hard-coded disposable localhost database; CI supplies PostgreSQL 16 with a fixture password. It executes the exact repository migration with two synthetic owners, devices and a minimal auth.uid fixture shim. Separate connections reproduce the delayed-commit gap, then install a temporary modified trigger within the ephemeral database only. A blocked second writer is observed through pg_blocking_pids, while a different owner can commit independently. The script also exercises bounded cursor pages, rollback, optimistic version checks, tombstones, foreign-owner reads/writes and foreign-device denial. The auth shim does not prove Supabase JWT authentication, deployed RLS parity or real-device behavior.
Workflow: .github/workflows/connected-postgres-proof.yml. No application secrets, no public deployment, no package version or runtime change. Test source commit 009087e0, workflow commit 72ec45a9. Actual code/workflow head 72ec45a9 passed [run 47358238938](https://github.com/jlingenfelter22-bot/Swole-Cat/actions/runs/47358238938), all 11 workflow steps. Logs confirm legacy cursor-gap reproduction, serialized order, rollback/version/tombstone handling and synthetic owner isolation. Documentation-only follow-up changes do not alter tested code.

## Candidate A: compatible ordering bridge (experimental)
Keep existing table, version and global sequence/cursor contract. Acquire a transaction-scoped advisory lock derived from the immutable owner ID before allocating the authoritative change sequence in the trigger; hold it until commit/rollback. Sequence cache must be 1; gaps from aborts or pre-trigger defaults are acceptable. Legacy direct INSERT/UPDATE paths already invoke the trigger. Distinct owner locks normally permit independent throughput; a 64-bit hash collision could serialize two unrelated owners, not expose data.
This does not repair an existing skipped record. Must design an atomic cutover that drains prior writers, maintains monotonically increasing sequence values, forces safe reconciliation/resnapshot for every affected device, and does not overwrite unsynced edits or tombstones. Verify all writers including service/admin jobs and old clients. Triggers on UPDATE can acquire row locks before owner lock, so multi-row writes or multiple same-owner row updates can deadlock with concurrent transactions. Test lock ordering, deadlock/retry, hot accounts, bulk writes, timeouts, sequence cache and failover assumptions. Avoid unlimited lock wait. No trigger is approved for live installation.

## Candidate B: versioned per-owner journal (preferred design to evaluate)
Transactional owner revision counter or row lock, explicit mutation RPC, authenticated owner scope, expected record version, operation UUID and durable acknowledgement, atomic record + event commit. A reader can consume ordered revisions or a consistent versioned snapshot. Retain tombstones/operation receipts with bounded retention and define resnapshot if cursor is too old. For legacy private sync, do not switch existing sequence cursors to new revision values; versioned protocol and old writer exclusion or compatibility bridge required. Reconciliation must preserve queued local edits and conflict semantics. Requires full migration and data provenance review.
For new Connected sessions use a separate per-session revision/command journal from day one, with membership/role checks inside the same serialized transaction. No private sync payload sharing. Realtime notifications are hints, snapshot/event fetch is authoritative. New schema not implemented here.

## Reference
- https://www.postgresql.org/docs/16/functions-sequence.html (sequence allocation and rollback)
- https://www.postgresql.org/docs/16/sql-createsequence.html (sequence cache semantics)
- https://www.postgresql.org/docs/16/functions-admin.html (transaction advisory locks)
- https://www.postgresql.org/docs/16/transaction-iso.html (read committed visibility)

## Gates and next steps
1. Completed: initial disposable database proof passed; repeat on later code changes.
2. Add adversarial tests for legacy direct update contention, multi-row transactions, deadlock recovery, repeated changes to same record and migration cutover/resnapshot; choose bridge vs new protocol based on evidence.
3. Inventory measurement fields and owners, including session config, load modes, overrides, routine copy, backups, share imports and summary units; define explicit immutable units for Connected.
4. Deployed policy metadata and real isolated Supabase A/B/C tests remain outstanding. Prior production connection timed out; do not deploy or use real account history to validate this experiment.
