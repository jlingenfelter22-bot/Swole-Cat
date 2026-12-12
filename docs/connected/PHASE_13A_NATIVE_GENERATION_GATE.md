# D205 native generation handoff

D204 exact 7c5b078b6c6c185d3ff411fdd83507ab8806d2b3 cumulative 48994641021 and local provider 48994641005 both PASS. Actual two-browser startup test, interrupted ordinary-save markers, outstanding shared-edit recovery, independent personal sets, ordinary disabled workout/backup/private sync and credential-bound browser tests passed. Advance exact consolidated Lab 665ce9fa7eda10c18f59fd3740440ee585930698 to isolated CI (48998878875 cumulative and 48998878913 provider in progress). No downstream build until dual pass.

## Native toolchain observations

Exact package.json pins direct Capacitor dependencies and requires Node >=22. Fetch of root package-lock.json at exact Lab head returned 404. No verified full transitive lock available in this checkout. Standard prepare-android runs build:web, npx cap add/sync, asset generator and configure-android in ordinary checkout; do not use it for Lab directly. Normal build includes live provider and updater, so only transformed copies in a fresh disposable workspace are eligible.

## First real generation sequence

1. Verify exact Lab head dual-green and clean read-only checkout. Resolve native npm dependencies in a disposable workspace using package-lock-only and ignore-scripts; no inherited signing/cloud credentials, dotenv or normal app files. Inspect lock root versions against package.json, registry origins/integrities, dependency risks; pin reviewed lock bytes and hash before native install. A resolution run is not a build approval.
2. Reuse the existing verified offline Lab web source transform/build; keep generated assets only inside temporary stage. Install reviewed dependencies via npm ci using the locked versions. Run the locally installed Capacitor CLI (no npx auto-install) to add a fresh Android project and sync the exact built bundle. Run transformed configurator; verify actual appId/namespace, label, callback, secure storage, backup disabled, no updater permission/receiver/plugin, copied web digest. Do not run Gradle or produce APK at this step.
3. Separate compile gate: pin JDK, Android SDK, Gradle wrapper/distribution checksums and dependency evidence. Use a disposable workspace and no normal signing secrets. Inspect merged manifest, APK contents and package ID; record hash and independent signature evidence. Offline Lab still does not mount Connected or authorize online provider traffic. Require explicit separate artifact approval before installing or distributing anything.
4. Native installation/boot validation then isolated backend and real OAuth, not simultaneous with live release. Never install over current Testing/Beta, never reuse live cloud credentials, never publish an update manifest. Device data backup and rollback verified before actual Connected beta.

This handoff documents observed constraints and the intended evidence sequence; no npm resolution, actual Capacitor generation, Gradle or APK has been executed. Separate branch stays staged until the current Lab passes. No hosted writes or release.
