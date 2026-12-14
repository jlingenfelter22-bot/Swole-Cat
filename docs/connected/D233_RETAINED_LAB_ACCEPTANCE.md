# D233 Retained Connected Lab APK acceptance

Status: candidate preparation only. No retained build, install or device approval is authorized by this document.

## First artifact scope

- Separate package: com.jlingenfelter.swolecat.connectedlab; label: Swole Cat Connected Lab.
- Offline-only bootstrap; provider origin, publishable key and Google client ID remain null. Connected remains unmounted and disabled.
- No updater, backup, production app signing key, hosted migration or release channel.
- First retained artifact is a disposable-signer smoke APK, not an update-compatible release. The private key is discarded. A later APK signed with another key cannot update it. Do not migrate test data into it; remove only the exact Lab package after confirming that any Lab-only data may be lost.
- Retain only signed APK plus minimal verification report, in an access-controlled Actions artifact with short retention. No keystore, passwords, raw environment, Gradle cache or ordinary application package. Never publish through the normal updater or release system.
- Use a separate explicit retention gate after repaired D231 and D232 dual CI success. The build must repeat the strict compile/sign pipeline, confirm exact reviewed unsigned APK and inventory, verify signed package/callback/backup/updater isolation, nine assets, alignment and v2/v3 signatures, then copy the APK while still inside the disposable stage. Verify copied bytes against the report and clean the stage. No implicit device approval.

## Evidence required before first installation

Record the exact source commit and CI run/job, SHA-256 and byte count of the retained signed APK, certificate SHA-256, strict verification success, pinned inventory and unsigned APK digests, package identity and all signed-content checks. Independently download the retained artifact and compare its bytes, signer and manifest to the evidence. If any check differs, stop. Separate human authorization is required before installation.

## Physical device smoke sequence (after explicit approval)

| Test | Expected result |
| --- | --- |
| Existing app safety | Testing and Beta remain installed and unchanged. Never uninstall, clear or update those packages. |
| Install Lab | Exact Lab package installs alongside existing app, unique label visible. Stop if Android reports a package conflict. |
| Cold launch offline | Launch succeeds in airplane mode, no login required, Connected disabled. |
| Ordinary workout | Create a disposable routine, log sets, finish workout and verify history. |
| Restart persistence | Close and relaunch, confirm the same Lab-only history and no changes to ordinary app data. |
| Isolation | No normal updater prompt, no hosted credentials, no cloud sync or Connected session. |
| Rollback | With tester consent, uninstall only the Lab package; existing apps and their data remain intact. |

Record Android version, device model (optional), exact artifact digest, test outcomes and any reproducible failure. Do not include account credentials or personal workout data in the report. Offline smoke success does not approve live OAuth, Connected sessions, a persistent signing key, or Beta deployment.

## Following gate

Only after the offline device acceptance is reviewed: provision an independently isolated provider, review its schema and policies and tester allowlist, configure exact Lab callback, then prove OAuth and two-device session behavior. Persistent Lab signing and update continuity are separate decisions. No production provider writes or release approval.
