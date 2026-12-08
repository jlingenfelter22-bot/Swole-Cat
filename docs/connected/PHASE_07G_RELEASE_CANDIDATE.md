# Connected release candidate (D136)

Pinned candidate: `20261208210755_connected_identity_foundation.sql`. Archive and embedded SQL SHA-256 independently verified from downloaded GitHub artifact 16217256112. Source proof commit `47446b129df86540747fe0cc519d64480b50603a`. All provider jobs plus cumulative passed. No production migration applied.

## Deployment gates
1. Owner supplies recovery availability from dashboard (latest backup, retention and restore option; Storage recovery separately). No user data in chat or CI.
2. Review local security advisors on candidate and resolve any Connected-specific findings. Existing hosted password-protection warning is a separate issue.
3. Verify pinned candidate hash and replay exact bytes in CI. Re-run read-only hosted preflight; stop on unexpected drift.
4. Explicitly approve history alignment: recorded backup unchanged, two recorded share filenames aligned, proposed sync version only represents verified existing state. Never run reconstructed historical DDL against the existing hosted database. Stage canonical repository migration paths only after review; use reviewed ledger repair procedure only for verified already-existing schema.
5. Install additive migration with global rollout disabled, issuer unset, no test accounts. Verify original catalog and ledger plus expected Connected objects. Keep private schema unexposed. Configure only intended API exposure and correct issuer when ready, with allowlist restricted. Confirm old client regression and staged Google-authenticated client acceptance before tester access.
6. Rollback is disabling/revoking Connected access and forward corrective migration, not destructive table drops or whole database restore unless independently justified.

This runbook is not authorization to execute hosted changes. The pinned artifact is stored outside active production migration paths to prevent accidental application. Proceed with client transport and mocked/isolated acceptance in parallel while recovery verification is pending.
