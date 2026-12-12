# D196 controlled Android device lab preflight

D190 exact 612e05d cumulative 48930495086 and provider 48930495060 both PASS. D191 exact f650ef9 advanced isolated CI with expected D190 head. D192, D195, D196 remain staged descendants.

Reserve proposed distinct package com.jlingenfelter.swolecat.connectedlab and label Swole Cat Connected Lab, separate OAuth callback using that scheme, existing HTTPS localhost WebView origin in isolated Android app sandbox. Plan is intentionally unconfigured and locked: no provider URL/key, Google client ID, migration checksum, source approval or allowlist approval. Features default off, no updater and no Android system backup intended. No ordinary Testing/Beta source configuration changed.

Read-only preflight validates strict plan shape and independent evidence contract; negative regression rejects normal package and callback, live provider, HTTP origin, secret-key-shaped value, missing/mismatched migration/source CI evidence, missing server-side tester allowlist proof, native/web updater, backup and default-off/isolation failures. A structurally consistent synthetic fixture is not trusted release evidence. Preflight does not inspect APK, provision provider, enforce access at runtime, sign, or build anything. CI registration staged and not executed.

## Observed current packaging risks

- capacitor.config.json uses normal Testing application ID. prepare-android.mjs generates/syncs the native project in the regular checkout.
- configure-android.mjs and 10c-supabase-auth-provider.js hardcode the Testing auth scheme/callback; changing only app ID would break or misroute OAuth.
- 10a-cloud-config.js has a built-in live provider origin and publishable key; build-web.mjs only replaces placeholder tokens and cannot override those literals through its usual env mechanism. A future isolated build must explicitly eliminate live fallback before ordinary core starts, not simply layer Connected on top. Do not log keys or tokens.
- configure-android.mjs registers native updater and request-install permission; 09a-app-updater.js uses normal Testing manifest. Lab must omit native updater/receiver/permission, disable web updater and avoid touching normal update manifest. Verify Android backup disabled and no cross-package app-data migration.

## Next build preparation, not authorized execution

Use a fresh disposable checkout/staging directory at exact dual-green source. Implement dedicated lab-only packaging route and verify final merged Android manifest, bundled JS, native package/callback, app label, provider origin and disabled default flags; never reuse existing Testing/Beta signing or package identity accidentally. Require a reviewed complete migration manifest (current pinned identity/friends candidates do not establish that entire session migration chain is deployable), separately approved isolated provider, server-enforced allowlist and authenticated negative tests. Keep normal build scripts and live database untouched. Generate a private signed artifact only after explicit target/signing approval and record APK SHA-256, certificate fingerprint and verification evidence. Test install side-by-side, two test users, actual Google login, local history, storage restart, network loss and rollback by disabling Connected rather than clearing personal data. No device build, hosted writes or release in D196.
