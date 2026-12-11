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

## D148 pre-install review

Read-only hosted metadata recheck on 2026-12-08 matched D131 baseline exactly. Hosted security advisors still report only pre-existing auth_leaked_password_protection warning (https://supabase.com/docs/guides/auth/password-security#password-strength-and-leaked-password-protection). This is not candidate-local advisor evidence. Owner must supply actual available backup/retention/restore and independent Storage recovery evidence; no backup inventory action exists in the connected provider tool. Dashboard: https://supabase.com/dashboard/project/tpdmcuhsvmffpycgwhqb/database/backups/scheduled . No paid recovery option enabled, no ledger repair, no DDL. D147 provider green, cumulative browser failure corrected in D148 and awaiting rerun. Keep all deployment gates intact.

## D149 Free-plan recovery

Owner confirmed no managed backups. Substitute verified manual recovery package, not a paid upgrade or waived gate. See [Free-plan recovery gate](PHASE_07H_FREE_PLAN_RECOVERY.md). Manual backup/restore still outstanding. No hosted mutation.

## D150 owner-local recovery evidence

Logical database restoration and separate private Storage API round trip passed on owner PC. See [owner-local recovery evidence](PHASE_07I_OWNER_RECOVERY_EVIDENCE.md). Full original-bucket owner-authenticated recovery, secure second copy, updated manifest recheck, capture consistency and settings inventory remain open. All other deployment gates remain; no hosted schema/ledger change or release.

## D151 advisor preflight

Hosted catalog exact match 2026-12-11, only pre-existing Auth warning. Staged candidate-local before/after advisor capture for review; not yet executed or cleared. See [advisor preflight](PHASE_07J_ADVISOR_PREFLIGHT.md). All deployment gates remain.

## D152 candidate advisor review

Downloaded and reviewed the before/after local reports: no WARN/ERROR, six intentional private RLS/no-policy INFO notices and one reverse block FK index INFO. Track covering index before social rollout; pinned candidate unchanged. See PHASE_07J_ADVISOR_PREFLIGHT.md. No deployment authorization; recovery housekeeping, ledger approval and remaining integration gates still apply.
