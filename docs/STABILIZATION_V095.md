# v0.95 stabilization checkpoint | 2026-12-03

## Objective
Make existing core functionality dependable before expanding UI/features. Commercial/store preparation is deferred, with no fixed 1.0 deadline. All implementation targets Testing first; Beta remains unchanged.

## Baseline (read-only inspection)
- main: a0fe70a1dba0fbb9a0ae44f85969756d07ac8a92; Testing 0.94.1 / 147; enabled testing manifest.
- beta: 1a3a04670b1f0bfb991b28d845a6f53ae7ccc2d2; Beta 0.94.2 / 148; enabled beta manifest.
- GitHub compare reports 30 Beta commits and 14 changed paths. Branch differences include release workflows, package/version configuration, auth scheme, updater, documentation and tests. Do not merge beta wholesale into main.
- Confirmed native updater difference: main trusts a broad main/updates/ prefix; beta selects the exact installed-channel manifest path. Backport only that method in this checkpoint and extend the existing Testing updater regression. Testing JavaScript still selects only the Testing manifest intentionally. No package, signing, feed, auth or workflow changes.
- Existing Validate workflow defines 123 named steps (including setup and artifact collection, not 123 independent tests). Static performance guards include JS <1.5 MB and CSS <300 KB, local-only high-frequency workout saves, batched select enhancement and sync allocation reuse. These are not actual device latency measurements.
- Existing cloud sync stress suite checks local-only active workouts, queue/conflict behavior, owner isolation and row-level-security migration contract. Live deployment and device behavior have not been independently tested in this checkpoint.
- APK byte availability/signature/hash, full fresh CI, device acceptance and complete code audit remain unverified. No matching push workflow runs were returned for the main manifest commit; that does not establish a failure.

## Prioritized next checkpoints
| Priority | Area | Required evidence |
| --- | --- | --- |
| P0 | Update and release isolation | Full PR CI green, channel-specific native and JS contracts, signed Testing APK hash/certificate/package verification, successful in-place device update, Beta unchanged |
| P0 | Workout data integrity | Kill/reopen active workout, set edit/undo, finish exactly once, session/routine/history consistency, offline persistence, mixed measurement modes |
| P0 | Cloud and backup | Synthetic A/B/A switching, failed/offline exit, conflicting edits and deletes, backup round-trip, no cross-account writes; real test accounts only with explicit consent |
| P1 | Progression | Golden fixtures for all four modes, weighted/bodyweight/assisted/timed exercises, deload boundaries, unit changes, missing history |
| P1 | Performance | Baseline cold/warm launch, set-completion responsiveness, navigation and long-history rendering on fixed data sizes; record median/p95 with device and build context before setting thresholds |
| P1 | Coach | Deterministic program matrix, duration calibration, weekly coverage, substitutions, no saved-state changes without confirmation |
| P2 | UX and accessibility | Inventory friction, small screen/keyboard, tap targets, contrast, color-independent cues, timer and modal consistency; preserve current flows unless evidence warrants change |

## Release gates
Do not advance Testing until exact-head validation is green, source version/build is deliberately bumped for release, and signed artifact verification completes. Keep existing Testing package and signing identity; no Beta promotion or account/data mutations. Document device acceptance separately from CI. Do not uninstall/reset for update testing. This first checkpoint is not a completed comprehensive audit or published v0.95 release.


## Pass 7: deload guidance and unit conversion

- Pass 6 head 7e368138 passed application validation (126 steps, run 47222600468) and synthetic performance (11 steps, run 47222600448).
- Use one deload recommendation for initial sets, live targets, guidance, added sets, clearing overrides, and today-only exercise changes. Keep existing reduced-volume approach; suppress ordinary progression and stall guidance during deload. Permanent exercise add/substitution during a deload is rejected; edit normal routine separately.
- Local unit conversion also converts historical configuration increments and preserves explicitly configured zero increment. New regression tests check load roundtrip and invariance of logged distance, duration and reps.
- **Outstanding release gate: synchronized units.** Existing records contain unit-dependent load numbers while the profile unit is an independently synchronized singleton. A bulk unit conversion can be observed partially or conflict with concurrent edits on another device. Do not infer per-record units from mixed data or silently rewrite live history. Before certifying cross-device conversion, design backward-compatible explicit units or canonical load storage, versioned migration, and mixed-client compatibility. Test two-device offline edits, interruption, conflict resolution, backup/share import and old clients; require verified safety snapshots and a controlled rollout. This pass does not claim to solve that architecture issue.
- Live Supabase policy metadata verification remains blocked by prior connection timeouts. No live database changes were made.
- Pass 7 requires exact-head CI before release; physical Android acceptance remains outstanding.


## Pass 9: synchronized unit containment and migration design

- Pass 8 application CI (47223891764) failed the existing Phase 4 read-only mixed-evidence reason assertion; performance passed. Fix the evidence guard to inspect raw history before adaptive filtering, keeping the existing test and refusal semantics.
- Temporary safety boundary: linked local workspaces (including signed-out metadata with an owner or pending account exit) cannot change stored units through settings, file import, cloud restore, or pre-import restore. Local-only unit conversion is unchanged. An untouched fresh workspace may adopt the existing cloud unit on initial import.
- Verify the cloud profile unit before applying a staged pull, and again before uploading. Reject known unit mismatches and unit-changing profile conflicts rather than silently converting or overwriting data. Preserve local data and cursor when mismatch is detected. Regression covers linked settings and a legacy mismatched batch.
- These client-side checks cannot prove that old clients have not uploaded a mixture of numeric weights under the same unit label, nor make independent legacy writes atomic. This is containment, not completion of the canonical-load migration. Advise all testers not to change units in older builds while cloud-linked.
- Proposed architecture: versioned, explicit physical load representation (e.g. integer milligrams or sufficiently precise canonical kg values), including working-set resistance/assistance, increments, bodyweight and session overrides. Preserve distance in metres and duration in seconds. A per-device display preference must not modify synchronized training payloads. Keep legacy records intact until independently validated; distinguish known source units from unknown/mixed provenance.
- Before migration: verified owner-specific backup, audit legacy metadata and compare device/cloud state. Unknown or conflicting provenance requires review, never guessed conversion. Use idempotent, resumable transformation and explicit schema/version markers, ensure unsupported clients cannot write canonical records using legacy assumptions, and preserve rollback capability. Do not enable mixed-client writes or execute production migrations in this draft. Test fresh adoption, lb/kg display parity, offline edits, concurrent devices, lost acknowledgements, restore and share compatibility, and interruption/restart. Existing Beta remains untouched. Canonical migration and server-side version enforcement are still release gates.


## Pass 10: isolated canonical load codec

- Pass 9 exact head 61e80509 passed application validation (126 steps, run 47224632188) and synthetic performance (11 steps, run 47224632184). This confirms the corrected read-only Coach evidence check and the linked-workspace unit containment regression in the full suite.
- New isolated ES module `src/measurement/canonical-load.mjs`: versioned draft envelope with integer milligrams (1 lb = 453592.37 mg), explicit source-unit/provenance inputs, nonmutating conversion and independent display projection. Physical rounding is at most 0.5 mg per initial conversion; projection retains precision. Only known load-bearing fields are converted. Missing values stay missing and explicit zero stays zero. Reps, RIR, time, distance, deload decisions, percentages, IDs and program references are not rescaled.
- Covers known workspace, routine, session, active workout, settings, bodyweight, version-1 backup and shared routine/program shapes. Rejects unknown units, mismatched declared/source units, unsupported formats, already-encoded input, invalid load numbers and unsafe integers. Provenance is a caller assertion, not a proof that older cloud records are homogeneous.
- `scripts/canonical-load-stress.mjs` added to CI: deterministic encoding, 100 alternating display projections, independently encoded synthetic phone/web measurements, records, backup/share projection, invalid input and a 5,000-session synthetic history. Does not test the real multi-device transport, Android runtime or a deployed migration.
- **Not activated in the app.** The draft module is intentionally absent from the production bundle and no live sync payload uses it. Existing local/cloud schema and existing releases remain unchanged. Legacy backups and shares are exercised only through the isolated codec. Stored PR strings are derived labels; rebuild them during future activation rather than treating them as canonical measurements.
- Next gate: inventory all live load readers/writers and additional stored field variants, separate canonical persistence from display state, create a verified immutable migration snapshot, validate record provenance, design atomic/versioned account cutover and server-side rejection of legacy writes, and exercise rollback plus interrupted/real two-device sync. No automatic conversion of ambiguous records. Keep existing unit containment until those gates are satisfied.
- After exact-head CI: performance/responsiveness and UI audits remain, followed by physical device acceptance. New feature development stays separate from stabilization.


## Pass 11: isolated migration and recovery coordinator

- Pass 10 canonical-load CI step succeeded and performance run 47225321579 completed successfully; full application run 47225321599 was still underway at initial inspection.
- New `src/measurement/canonical-migration.mjs` implements a single-attempt migration journal with exact source bytes, SHA-256 source and candidate digests, explicit owner and reviewed source-unit provenance, prepare/stage/commit/abort/rollback transitions and deterministic source-to-candidate verification. Commit and rollback require explicitly approved digests. Repeated successful calls are idempotent while data remain unchanged. An abort does not replace active data. Rollback refuses to discard any newer canonical edits.
- The coordinator requires an atomic compare-and-swap storage adapter. Its revision token must identify the complete owner-bound workspace, never reset/reuse across owner changes or edits, and cover the active pointer plus journal in a single transaction. Every writer must honor that contract. Separate localStorage read/write operations cannot provide this guarantee. The synthetic adapter is not production persistence.
- New `scripts/canonical-migration-stress.mjs` exercises interruption immediately before and after prepare, stage, commit and rollback (eight cases), lost acknowledgements, reopen/retry, corrupt source and candidate bytes, a semantically invalid candidate with a recomputed digest, wrong owner, concurrent revisions and post-commit edits. Original legacy bytes remain unchanged through staging; rollback is exact byte restoration. The new step is wired into full CI.
- Runtime integration inventory reviewed: core normalization/persistence and workout initialization (01); analytics, PR summaries and bodyweight (02); routine configuration (05); shared plan boundaries (05b); workout target math, plate calculations, input editing, set creation and overrides (06); historical editing and PR reconstruction (07); substitutions/additions (08); settings and backup import (09); backup restore (10d); record projection/application (10f); adaptive recommendations (04b3). This is an initial reader/writer map, not exhaustive field provenance or an integrated change.
- Future activation requires a transactional browser/Android persistence adapter (e.g. IndexedDB transaction), a versioned owner-bound cloud cutover with old-client write exclusion, verified immutable backups independent of the active store, complete provenance review, derived PR label reconstruction, unit-aware runtime inputs/targets, and end-to-end mixed-device acceptance. A local CAS transaction alone cannot coordinate remote clients.
- Scope decision: keep the codec and coordinator out of the production bundle and live sync. Do not migrate real records, change schema, or enable legacy/canonical mixed-client writes. Continue performance and UI stabilization independently; canonical activation remains an explicit release gate rather than a reason to repeatedly redesign the isolated prototype.
