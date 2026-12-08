# Connected provider integration gate (Phase 06a)

Status: design only, 2026-12-07. No deployed schema, project creation, production access or new billing. Do not deploy disposable SQL fixtures as migrations. This plan is contingent on a successful cumulative onboarding regression.

## Existing app boundaries reviewed

- `scripts/build-web.mjs` bundles the current classic JS modules and replaces cloud configuration tokens. The Connected modules and dev/connected UI are not in the production bundle.
- `src/js/10a-cloud-config.js` resolves configured provider URL and publishable key. A separate opt-in Connected testing configuration must fail closed if missing or inconsistent. No fallback to production on missing staging config.
- `src/js/10b-cloud-identity.js` owns the identity service, `identity:changed` event, Google login, sign-out, account deletion and secure auth storage. Do not implement another login or expose provider email/name to Connected. Public identity is one unique username only (D107).
- `src/js/10c-supabase-auth-provider.js` has a pinned SDK loader, cached client, PKCE and native/web session restoration. Reuse the configured client in its own environment; never store another refresh token in Connected storage. Validate session subject and environment against the captured context before every request; no trust in client-supplied owner IDs, cached user metadata or decoded unsigned JWT. The server independently validates the JWT and derives the actor from auth.uid().
- `src/js/10f-cloud-sync.js`: syncAssertAccount and foreign-owner guard; prepareAccountExit flushes saves and requires confirmed final sync, no active workout, no conflicts/queued mutations, writable storage; markAccountSignedOut and completeAccountExit preserve owner-specific safety snapshot and clear ordinary recovery keys before the new workspace. identity:changed can fire before completeAccountExit, so the Connected gate must remain closed until the workspace transition is settled. Do not bypass existing private sync/backup rules.
- `src/js/01-core-runtime.js` strips Connected private proof fields from ordinary transfers. Keep shared receipts/journal separate from normal cloud data, backups and imports. Existing fixture writer lease is not proof of ordinary app multi-tab isolation.

## Environment and credential boundary

Use a dedicated disposable/non-production Supabase project or equivalent local stack for the first real JWT/RLS proof. Verify its identity before any mutation. No copies of production user records or tokens. Test accounts in a separate environment can have different auth UUIDs even with the same Google identity; never match or migrate by email. Later Beta integration with actual existing accounts requires an explicitly reviewed migration/release path. Do not send production JWTs to another issuer. No extra Google login in normal same-environment onboarding.

Staging-only allowlist/entitlement managed server-side, separate from commercial billing. Client gets only publishable key and own access token; no admin/service-role secret. Direct table access denied to ordinary roles, private schemas and RLS; narrow reviewed invoker entry points with explicit EXECUTE grants for authenticated, private fixed-search_path privileged implementation only when necessary. Every operation validates subject, entitlement, consent, relationship, block and membership as appropriate; narrow cleanup may remain available after revocation. No user_metadata authorization. Exposed schema allowlist and function grants must be checked against actual Data API settings. Explicitly test anon, invalid/expired/wrong-issuer JWT, foreign UUID and unauthorized role. Check actual advisors and migration diff before promotion.

## Ordered implementation checkpoints

1. Finish isolated onboarding regression (including real DOM stale actions and active solo host). Implement provider-neutral identity epoch/ready bridge driven by identity:changed plus explicit account-transition barrier, not state:saved alone. Invalidate on sign-out/restore/switch, before any await; captured owner/generation/environment must still match after every await. Same-owner token refresh need not discard local progress but must never accept stale actor. Old view actions and responses become inert. No cloud call until workspace verified.
2. Establish isolated provider configuration and test-only auth identities; prove verified bearer token/role and RLS via actual Data API. Start with own profile mine/create/discovery/consent only; demonstrate canonical username, explicit opt-in, collision handling, revoked entitlement and actor rejection. Do not expand into session commands before identity proof.
3. Integrate Friends and drop-in transport using explicit endpoint allowlist; preserve journal, revision and receipt contracts, validate exact response shape. Prove actual provider behavior for lost responses, account change, revoke, offline, retry, private history/backup boundaries. Retain polling first; Realtime is a separate authorization/delivery gate.
4. Wire opt-in nonproduction app build, real Android/PWA sign-in and legacy first-use Friends setup, account transition and restore/erase verification; preserve original data, avoid auto-adoption of unbound or foreign storage. Full supported catalog and ordinary cross-context coordination required. Only then propose Testing and closed Beta release. No production release by implication.

## Verification sources

Reviewed 2026-12-07:
- https://supabase.com/changelog.md (current CLI init configuration defaults differ by version; verify installed CLI help if used)
- https://supabase.com/docs/guides/api/securing-your-api
- https://supabase.com/docs/guides/auth/jwts

Actual provider/environment and migration not yet verified. Before deployment inspect current docs, config, advisors and use fresh test credentials. No project provisioning or SQL deployment authorized by this document.
