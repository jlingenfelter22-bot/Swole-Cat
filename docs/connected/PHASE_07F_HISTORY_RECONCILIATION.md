# Phase 07f historical reconciliation proposal (D134)

This branch is review preparation only. It does not rename active repository migrations, repair a hosted ledger, or apply DDL to the existing hosted project.

D131 recorded the actual hosted manifest. Backup is already version-aligned. The two sharing migrations have equivalent source SQL but different filenames; the map aligns them to the actual hosted versions. Sync has live objects but no recorded migration. The proposed historical version 20261005000000 is a deterministic date-only normalization of the existing 20261005 source name, NOT an actual observed execution timestamp. It requires review before adoption.

Stage exact original SQL with explicit observed sync and backup privilege overlays in an empty disposable CLI project, apply and verify versions through local migration up/list, and compare metadata against the hosted baseline. The helper deliberately treats every catalog discrepancy except the expected ledger representation and separately checked server major as unresolved. It reports differences, never silently edits the hosted database. Even a green replay does not authorize production ledger repair.

Run the proof only on a fresh, unlinked CI stack without the Connected bootstrap migration. Integrate a dedicated replay job after active 87e8181 validation finishes, to avoid cancellation. The new helper has not been executed yet. Do not reuse the candidate proof's existing local database. No production credentials or user rows. No changes to existing migration files.

Before any hosted installation: review replay results and resolve differences, review actual backup/recovery availability (database and Storage), complete Connected candidate validation, and obtain approved migration-history alignment. Preserve existing broad backup grants only as a reproduction of current state; separately evaluate least-privilege hardening. 

## D135 integration

Exact 87e8181 baseline and candidate provider jobs plus cumulative regression PASS. Generated migration 20261208210152_connected_identity_foundation.sql (run 48160144437, artifact 16214819471; archive SHA256 44aa67debd0d43ca612ef0a17281ebb689f0341ff375f6e319bf5ff5109c1825). Actual CLI replay, ledger once, second up, real security, legacy storage/share proof all passed. Artifact archive metadata verified; contents not downloaded or independently hashed in this turn. Integrate fresh history-only matrix job without Connected bootstrap, record full observed metadata and differences even on mismatch. Preserve all three recorded historical SQL files unchanged; no backup grant overlay appended to the recorded backup migration. If actual local default grants differ, report and review separately. Only proposed missing sync canonical file carries observed sync overlay. No active migration files renamed, no hosted ledger repair or DDL. History proof pending. Recovery remains a mandatory hosted release gate.

D136: historical replay 48161168171 PASS, only expected ledger difference. Generated candidate archive downloaded and all hashes verified; fixed version pinned, subsequent CI will replay exact SQL. Hosted ledger still unchanged. Recovery and local advisors remain gates.
