# Phase 00.3 | Threat model and acceptance matrix
Draft 2026-12-04. Threats assume a malicious authenticated client, manipulated app, replayed request, stale session or compromised local cache, not only accidental UI misuse. Existing personal-sync protection remains separate. All server and device tests here are planned unless explicitly linked to an observed passing run.

## Assets and trust
Private histories, unfinished sets, routines, account identity, entitlements, role/consent state, session plan integrity, invitation privacy, crew activity and operation receipts. Trusted boundary: verified server auth identity + current DB state under transaction; clients, client IDs/role claims, Realtime messages, local cache, provider callbacks and JWT user_metadata are untrusted. User can falsify own workout input; no claim of verified athletic achievement. Service credentials only in server environment; minimal logs and no personal records. Admin/support access separately controlled and audited.

## Negative authorization matrix (isolated backend A host, B participant/editor, C outsider, D blocked, E expired/opted-out)
| Test | Expected |
| --- | --- |
| Anonymous/missing/invalid/expired auth token | Generic deny; no profile/session existence disclosed |
| Google email or guessed auth ID search, bulk handle enumeration | Deny; exact discoverable handle only, rate limits |
| Client forges owner/host/entitlement in JSON or JWT user_metadata | Reject unexpected fields; derive actor and permissions from server |
| Direct REST/SQL table writes to roles, plan, receipts, consent, entitlement | Deny authenticated/anon grants; verify RLS/grants/catalog |
| C guesses session, participant, invite, event, receipt, crew IDs | Deny reads/writes without matching scope; no metadata leak |
| C uses B invite or expired/replayed invite | Deny; recipient, expiry, membership, state checked atomically |
| B attempts edit without grant, then editor grant, revoke and old proof | deny / allow / deny; stale revision cannot override current role |
| B editor tries grant role, remove member, start/close or assign host | Deny; no role escalation |
| Host/editor targets another owner's finish, log, consent or summary | Deny; local personal log not in remote data model |
| Concurrent edits with same expected revision | Only one commits; no last-writer-wins |
| Accepted command response lost; identical retry; changed-payload replay | One mutation and receipt, same minimal reply; changed request ID reuse denied |
| Removed actor retries previously accepted operation | Generic deny, no historical receipt/plan disclosed |
| Block/opt-out/entitlement revoke races accepted command | Serialized outcome; any operation after revocation denied; self withdrawal/exit permitted |
| Host finishes or leaves while B active | Shared edits freeze; B retains local active workout, can finish independently |
| Remove B while offline; B reconnects with stale role/plan | No shared read/write; local logs retained, detach safely |
| B tries receive new messages on old topic after removal | No new hints published to retired topic; new topic unavailable; authenticated snapshot denied |
| Client forges Broadcast/Presence or subscribes broad topic | Deny client publication and unauthorized topic subscriptions |
| Missed/duplicated/out-of-order Realtime hint | Authenticated latest snapshot; no application of raw event or stale revision |
| Invalid/unknown catalog or mixed-unit plan, reused slot ID, excessive payload | Reject atomically; no partial mutation |
| Host substitutes/removes slot with partner's completed/in-progress sets | Actual logged set preserved with original exercise; explicit reconcile/decline; no rewritten history |
| A/B/A device identity switch mid-request or storage commit | No cross-owner publication or stale callback; original owner data recoverable |
| Summary before durable local completion, no consent, stale consent revision | Client blocks precommit; server checks current consent and membership, treats own reported stats as user-provided, never raw log |
| Summary has private fields, incompatible units or overflow | Reject; only whitelist canonical metrics, bounded values |
| Duplicate summary in session/crew, corrections, withdrawal | Dedup owner+workout, revisioned correction, remove future visibility; withheld metric not zero |
| Crew outsider/removed member/blocked pair reads activities | Deny at snapshot projection; no broad feed or cached unauthorized refresh |
| Account deletion/opt-out, export and retention | Revoke access, preserve eligible personal copies, execute scoped cleanup; do not delete unrelated history |
| Rate flood, oversized commands, many invite attempts | Bounded work, backoff/quotas, no account enumeration or raw error leak |

## Operational checks
- Isolated PostgreSQL tests with independent transactions for ordering and rollback are already established; extend them for real command receipt + revision + permission mutation atomicity. Do not use production credentials or data. Synthetic auth shim does not prove JWT authentication.
- Verify dedicated API schema exposure, default privilege revocation, functions EXECUTE privileges, RLS on exposed objects, invoker views, fixed search_path on privileged code, role scope and secret storage. Check actual Supabase project policies/advisors before any release. No global RLS relaxation.
- Verify Realtime subscription policy and cached-revocation behavior on actual service; old channel authorization can persist until token update or reconnect. Rotate topic, no content in hints, ensure old notification queue does not leak new events; timing residual risk documented.
- Exercise physical Android/PWA app kill, reopen, storage quota, eviction, multiple tabs, native network loss, expired auth, old client compatibility and account switch. Current prototype CAS is in memory only. Privacy, accessibility, battery/performance and price/cost review before release.
- Adversarial load: hot session, concurrent unrelated accounts, graph lock contention, multi-scope block/opt-out, lock ordering and deadlock retry, bounded event/receipt retention and replay expiry.
- Blocking release gates: durable device adapter/core integration, existing private sync/canonical legacy cutover and reconciliation, authenticated isolated backend, real two-device acceptance, live permission parity. Never merge/activate solely because design tests pass.

## Design-only evidence
Phase 00.3 command-contract.mjs and stress test validate strict envelope and reference authorization decisions with synthetic trusted state. They cannot prove actual database or transport security. Next Phase 00.4 implement a pure session reducer with command receipts and plan-to-personal reconciliation, then isolated database spike; verify above negative tests with actual server authority before wiring live users.
