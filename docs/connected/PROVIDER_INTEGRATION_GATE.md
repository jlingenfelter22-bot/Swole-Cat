# Connected provider integration gate (Phase 06a)

Status: owner-approved single hosted backend, 2026-12-08. Local proof and read-only hosted baseline underway. No deployed Connected schema or new billing. Do not deploy disposable SQL fixtures as migrations.

## Owner-approved permanent architecture (2026-12-08, D118)

The existing hosted Swole Cat Supabase project is the sole intended production backend for both private training and Connected. The disposable local Supabase stack is only a repeatable development/CI environment, never a second user-facing backend or authentication system. Preserve existing Google authentication, auth user UUIDs, private records, backups, and legacy clients. No account copying or migration by email. Connected adds a distinct private data boundary and narrow authenticated API within the same project.

The owner approved deliberate permanent changes to the existing project when technically necessary, after validation. This supersedes earlier blanket no-production-write wording for the future reviewed deployment checkpoint, not the current safety gates. Do not deploy fixture SQL verbatim, automatically enable Connected for existing users, or treat architecture approval as proof of migration readiness.

Deployment sequence:
1. Verify local real Auth/Data API proof, then convert reviewed implementation into versioned migrations against a schema baseline representing the existing project.
2. Reconcile remote migration history with Git; never blindly replay missing historical migrations or reset live data. Verify backup/recovery options and pre-deployment schema/grant baseline. Validate migration locally, including old-client compatibility and account deletion dependencies; resolve new security advisor findings.
3. Apply additive, reviewed Connected foundation migrations to the existing hosted project. Keep feature access off by default, using server-side tester allowlist and an independent client enablement gate. Use the current Google session and existing project issuer; no second sign-in, no production credentials in CI, no automatic hosted deployment from feature branch.
4. Verify deployed grants/RLS, schema exposure, authenticated tester access, and old private sync/backup/sharing behavior; then integrate controlled Testing and physical Android/PWA acceptance before closed Beta.
5. Rollback strategy: disable Connected entry/entitlements and new API access safely; preserve user records and existing private features. Prefer corrective forward migrations to destructive table drops. Plan cleanup of active sessions before revocation. Commercial entitlement remains a separate release gate.

### Read-only hosted baseline (2026-12-08)

- Existing project: Swole Cat, PostgreSQL 17.11, healthy. Public tables: backup_metadata, devices, sync_records, plan_shares; all RLS enabled, no anon SELECT. Authenticated SELECT on the first three with owner-scoped policies, plan_shares direct access denied. Devices and sync_records update policies have USING and WITH CHECK; sync record writes require an owned source device. Backup metadata inserts require own object path. No Connected schemas/tables observed.
- Recorded migrations: 20261004150339 phase_8_2_cloud_backup; 20261006155045 phase_8_4_cloud_plan_sharing; 20261006155143 phase_8_4_plan_shares_explicit_deny. Live devices/sync_records and sync trigger function exist, but sync-foundation migration is not listed. Reconcile schema and history before deployment; do not assume missing ledger entry means missing SQL.
- Security advisor baseline: leaked password protection disabled (existing warning; review separately, no auth setting changes): https://supabase.com/docs/guides/auth/password-security#password-strength-and-leaked-password-protection
- Actual deployed Data API schema configuration, complete schema diff, storage/edge function deletion behavior, backup/recovery readiness, and real Google tester acceptance still need verification. Catalog queries only; no user records read or modified.

Reference: https://supabase.com/docs/guides/deployment/managing-environments

## Existing app boundaries reviewed

- `scripts/build-web.mjs` bundles the current classic JS modules and replaces cloud configuration tokens. The Connected modules and dev/connected UI are not in the production bundle.
- `src/js/10a-cloud-config.js` resolves configured provider URL and publishable key. A separate opt-in Connected testing configuration must fail closed if missing or inconsistent. No fallback to production on missing staging config.
- `src/js/10b-cloud-identity.js` owns the identity service, `identity:changed` event, Google login, sign-out, account deletion and secure auth storage. Do not implement another login or expose provider email/name to Connected. Public identity is one unique username only (D107).
- `src/js/10c-supabase-auth-provider.js` has a pinned SDK loader, cached client, PKCE and native/web session restoration. Reuse the configured client in its own environment; never store another refresh token in Connected storage. Validate session subject and environment against the captured context before every request; no trust in client-supplied owner IDs, cached user metadata or decoded unsigned JWT. The server independently validates the JWT and derives the actor from auth.uid().
- `src/js/10f-cloud-sync.js`: syncAssertAccount and foreign-owner guard; prepareAccountExit flushes saves and requires confirmed final sync, no active workout, no conflicts/queued mutations, writable storage; markAccountSignedOut and completeAccountExit preserve owner-specific safety snapshot and clear ordinary recovery keys before the new workspace. identity:changed can fire before completeAccountExit, so the Connected gate must remain closed until the workspace transition is settled. Do not bypass existing private sync/backup rules.
- `src/js/01-core-runtime.js` strips Connected private proof fields from ordinary transfers. Keep shared receipts/journal separate from normal cloud data, backups and imports. Existing fixture writer lease is not proof of ordinary app multi-tab isolation.

## Environment and credential boundary

Use a dedicated disposable/non-production Supabase project or equivalent local stack for the first real JWT/RLS proof. Verify its identity before any mutation. No copies of production user records or tokens. Test accounts in a separate environment can have different auth UUIDs even with the same Google identity; never match or migrate by email. Beta integration uses the existing hosted project after an explicitly reviewed migration/release path (D118). Do not send production JWTs to another issuer. No extra Google login in normal same-environment onboarding.

Test allowlist/entitlement managed server-side in each environment, including restricted hosted Beta, separate from commercial billing. Client gets only publishable key and own access token; no admin/service-role secret. Direct table access denied to ordinary roles, private schemas and RLS; narrow reviewed invoker entry points with explicit EXECUTE grants for authenticated, private fixed-search_path privileged implementation only when necessary. Every operation validates subject, entitlement, consent, relationship, block and membership as appropriate; narrow cleanup may remain available after revocation. No user_metadata authorization. Exposed schema allowlist and function grants must be checked against actual Data API settings. Explicitly test anon, invalid/expired/wrong-issuer JWT, foreign UUID and unauthorized role. Check actual advisors and migration diff before promotion.

## Ordered implementation checkpoints

1. Finish isolated onboarding regression (including real DOM stale actions and active solo host). Implement provider-neutral identity epoch/ready bridge driven by identity:changed plus explicit account-transition barrier, not state:saved alone. Invalidate on sign-out/restore/switch, before any await; captured owner/generation/environment must still match after every await. Same-owner token refresh need not discard local progress but must never accept stale actor. Old view actions and responses become inert. No cloud call until workspace verified.
2. Establish isolated provider configuration and test-only auth identities; prove verified bearer token/role and RLS via actual Data API. Start with own profile mine/create/discovery/consent only; demonstrate canonical username, explicit opt-in, collision handling, revoked entitlement and actor rejection. Do not expand into session commands before identity proof.
3. Integrate Friends and drop-in transport using explicit endpoint allowlist; preserve journal, revision and receipt contracts, validate exact response shape. Prove actual provider behavior for lost responses, account change, revoke, offline, retry, private history/backup boundaries. Retain polling first; Realtime is a separate authorization/delivery gate.
4. Reconcile and deploy reviewed additive migrations to the existing hosted project per D118; wire opt-in Testing app build, real Android/PWA sign-in and legacy first-use Friends setup, account transition and restore/erase verification; preserve original data, avoid auto-adoption of unbound or foreign storage. Full supported catalog and ordinary cross-context coordination required. Only then propose Testing and closed Beta release. No production release by implication.

## Verification sources

Reviewed 2026-12-07:
- https://supabase.com/changelog.md (current CLI init configuration defaults differ by version; verify installed CLI help if used)
- https://supabase.com/docs/guides/api/securing-your-api
- https://supabase.com/docs/guides/auth/jwts

Local provider proof and hosted migration readiness are not yet verified. Before deployment inspect current docs, config, advisors and use authorized tester credentials. D118 defines the approved permanent target and gated deployment approach; this checkpoint makes no hosted mutations.
