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
