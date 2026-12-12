# Phase 07d hosted migration preflight (D131, 2026-12-08)

Status: metadata baseline captured and reviewed, separate Git preparation branch; no production writes. Active provider run 48075967824 was starting containers when work began. Do not merge or deploy until exact candidate security proof passes.

Run scripts/connected-hosted-preflight.sql only against the intended project using a read-only connection; save the single manifest JSON object (or one-row array) to a private file. Compare with scripts/connected-hosted-preflight-compare.py. The checked-in baseline is schema metadata only, no account records or backup bytes. Compare immediately before and after migration; post-migration expected differences must be reviewed explicitly (Connected namespaces/new ledger entry). On unexpected drift, stop and investigate. Do not apply this SQL as a migration. No repair commands are authorized by this runbook.

## Reconciliation

- Backup recorded version 20261004150339 matches repository.
- Plan share 20261006155045 and deny 20261006155143 have equivalent SQL but repo timestamps differ; align filenames on a reviewed Git migration branch, retain provenance.
- Sync exists without ledger entry. Preserve live schema, including extra check, FK ON DELETE SET NULL, and three extra indexes. Generate reviewed canonical baseline from source plus verified drift; prove fresh disposable replay equals hosted schema metadata. Only then consider explicit migration-history alignment for already-existing objects; do not replay historical DDL blindly.
- Use a newly generated CLI migration version for Connected; keep default-disabled issuer unset, no seeded accounts. Validate fresh replay, catalog grants and recovery before hosted changes.
- Existing authenticated role holds backup_metadata TRUNCATE, TRIGGER, REFERENCES and UPDATE in addition to needed SELECT/INSERT/DELETE. RLS does not restrict TRUNCATE; PostgREST does not expose a direct TRUNCATE endpoint, but this broad SQL role privilege warrants separate least-privilege remediation. Preserve observed baseline for coexistence proof; do not revoke in Connected migration or claim an exploitable remote endpoint without evidence.
- Recovery inventory is not available in connector. Owner dashboard evidence required before hosted rollout, including separate Storage recovery. See PHASE_07_MIGRATION_PREP.md.

No private user rows, signing keys, new hosted project, actual migration, or release changes. Metadata equality alone is not authorization to deploy.
