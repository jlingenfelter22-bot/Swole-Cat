# D153 reverse-block index proof

D152 exact-head CI was active when staged. Add a standalone review fixture containing only a nonunique btree index on connected_identity_private.blocks(blocked), separate from the pinned identity foundation. Generate the timestamp using the existing pinned Supabase CLI in the guarded disposable project, replay twice with --local, verify both ledger and catalog, and produce a separate candidate artifact with SHA-256 and foundation lineage. No invented timestamp or active hosted migration file.

The proof reuses two newly created synthetic accounts from D152 with their original local Auth tokens, after the fixture issuer is restored. It verifies discoverability before blocking, one-direction block hides both parties before and after index, reverse edge hides both, synthetic account deletion cascades both block FKs and profile, deleted session cannot use RPC, unchanged legacy rows/policies/grants and continued private table restrictions. Capture post-index advisors, require prior missing-index finding reproduced then removed, no new WARN/ERROR, and preserve complete reports for review. Additional unused-index INFO may be workload-dependent. The test has not run yet; do not claim the index is deployed or the advisor cleared. No hosted changes or app release.

The original foundation SQL and manifest are unchanged. Only synthetic data in CI. Recovery housekeeping, explicit ledger alignment and live provider/browser/device gates remain.

D155: exact D153 provider and cumulative PASS; generated artifact 16551708085 independently hash-verified and pinned outside active migrations. Subsequent proof replays exact pinned bytes; no production install.
