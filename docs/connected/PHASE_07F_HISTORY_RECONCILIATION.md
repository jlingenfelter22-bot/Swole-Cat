# Phase 07f historical reconciliation proposal (D134)

This branch is review preparation only. It does not rename active repository migrations, repair a hosted ledger, or apply DDL to the existing hosted project.

D131 recorded the actual hosted manifest. Backup is already version-aligned. The two sharing migrations have equivalent source SQL but different filenames; the map aligns them to the actual hosted versions. Sync has live objects but no recorded migration. The proposed historical version 20261005000000 is a deterministic date-only normalization of the existing 20261005 source name, NOT an actual observed execution timestamp. It requires review before adoption.

Stage exact original SQL with explicit observed sync and backup privilege overlays in an empty disposable CLI project, apply and verify versions through local migration up/list, and compare metadata against the hosted baseline. The helper deliberately treats every catalog discrepancy except the expected ledger representation and separately checked server major as unresolved. It reports differences, never silently edits the hosted database. Even a green replay does not authorize production ledger repair.

Run the proof only on a fresh, unlinked CI stack without the Connected bootstrap migration. Integrate a dedicated replay job after active 87e8181 validation finishes, to avoid cancellation. The new helper has not been executed yet. Do not reuse the candidate proof's existing local database. No production credentials or user rows. No changes to existing migration files.

Before any hosted installation: review replay results and resolve differences, review actual backup/recovery availability (database and Storage), complete Connected candidate validation, and obtain approved migration-history alignment. Preserve existing broad backup grants only as a reproduction of current state; separately evaluate least-privilege hardening. 
