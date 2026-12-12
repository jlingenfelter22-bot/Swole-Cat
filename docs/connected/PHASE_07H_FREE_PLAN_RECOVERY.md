# Free-plan recovery gate (D149)

Owner confirmed on 2026-12-09 that the hosted Swole Cat Free project dashboard reports no project backups. Do not upgrade or enable paid services solely for this development milestone. Managed backup availability is not a prerequisite if an independently verified manual recovery package is available; absence of managed backups is NOT a waiver of recovery readiness.

Official references (reviewed 2026-12-09):
- https://supabase.com/docs/guides/platform/backups
- https://supabase.com/docs/guides/platform/migrating-within-supabase/backup-restore
- https://supabase.com/docs/guides/storage/management/download-objects

## Owner-local recovery package before any hosted mutation
1. Use a private, encrypted directory outside the repository and outside synced/shared folders. Use the Supabase CLI and Docker on the owner's machine. Check installed CLI version and db dump --help; CLI v3 uses explicit --remote, while pinned v2 CI uses older flags. Obtain the existing project's direct or session pooler connection details from Connect; use the existing password without sharing it in chat, GitHub, CI, or logs. Do not reset credentials unless actually necessary and separately approved.
2. Follow the official CLI backup guide to capture roles, schema, data (including relevant Auth and Storage metadata), migration ledger and any custom managed-schema modifications. Review omissions/exclusions in the dump; preserve project configuration and Edge Function deployment/settings inventory separately. Never treat the catalog-only preflight as a data backup.
3. Independently download all actual objects in the private swole-cat-backups bucket through supported Storage tooling, retaining paths and bytes; verify counts, sizes and hashes against inventory. Database dumps alone do not contain these files. Do not turn the bucket public or export secret keys into shared files.
4. Coordinate a quiet change window; multiple CLI dumps and Storage copies are not a single atomic snapshot. Recheck completeness/consistency and record any writes after capture. Verify restoration in an isolated owner-controlled environment, not against the live database; include Auth identity references, app tables, migration history, private Storage access and representative object retrieval. Avoid placing real data in shared CI or developer chat. If using a disposable local stack, keep it secured, then remove sensitive restored copies after verification.
5. Record only non-sensitive evidence in the decision log: UTC capture time, success, encrypted backup location description (not credentials), completeness/counts, restore check results and known limitations. Retain a separate secure copy. No backup contents or credentials in Git.
6. Re-run hosted catalog preflight and candidate validation, review local candidate security findings and approve ledger alignment. Install only additive disabled-by-default migration after all gates. Roll back via rollout disable/revoke and forward correction; full restore is a separate last resort and can lose post-backup writes.

Current state (D150, 2026-12-11): owner-local logical database restore and separate private Storage API round trip passed. See [owner-local recovery evidence](PHASE_07I_OWNER_RECOVERY_EVIDENCE.md) for verified results, limitations and remaining gates. Updated checksum recheck, separate encrypted copy, capture consistency and settings inventory remain open. No production schema, billing or release change authorized by this decision.
