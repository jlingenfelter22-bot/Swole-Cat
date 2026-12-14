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

## D232 observed combined-signing evidence and D233 local fixtures

D232 exact b9d6f5f1a747977464e425ac582d580549ec0b67: provider run 49409778052 PASS, cumulative run 49409778045 initial strict job 152083467610 PASS on attempt 1, permanent four-file evidence PASS, exact inventory and unsigned APK digest reproduced. Signed APK 3699017 bytes, SHA-256 a1de5e9237e9585aa88358959f87b6c982c10c7979f7a7505f2e024dbbe83e85; certificate SHA-256 287a48fa5b08abf3fc4f2bdeb461ec5cf6773de77cf1a759ce35c4fd4c66a4dc. v2/v3, alignment, content and nine assets verified; key and APK discarded, no device approval. Combined report gate PASS. Fresh upstream job 152083467560 failed 870/871; downloaded artifact 16816529687 identifies kotlin-compiler-embeddable-2.2.20.jar HTTP 301, no checksum mismatch established. Targeted rerun requested, no redirects enabled. D233 local Node fixtures executed successfully: one synthetic positive and 41 rejected cases, with exact Git blobs 798039c7bdc7216845698762d451fe788b1126dd and f6a282f5d233b6026202de2e83c2f1aeae895f5b. This is a structural authorization gate only, not proof of actual CI authenticity or retention; real approval, trusted CI evidence retrieval, and byte-copy implementation remain separate. D233 stays isolated until D232 exact dual green.

## D234 two-phase retained APK exporter

Repaired D232 exact 5ba5b32f34f20b05a070f3d25ffedf64fa1c3488: cumulative 49417228376 all seven jobs PASS, provider 49417228089 all three PASS. Fresh upstream 152109877587 matched 871/871 after reported 75-second cooldown; combined strict 152109877622 PASS. Fast-forwarded D233 exact 66080cd218c030fcef7b60f34324d2efba921e4a after checking ancestry and exact four-file diff. D233 cumulative 49419255452 and provider 49419255451 pending. D234 on a separate descendant: native generation has a programmatic retention option only, requiring strict compile, signing, inventory, explicit repository approval and reviewed-run evidence. Default retained-lab-approval.json is locked (false, no approved runs). No CLI mode or workflow invokes retention. Exporter accepts fixed signed.apk path under the disposable stage, rejects overlap, symlink, hardlink, incorrect bytes and existing destination, creates an exclusive output directory and copies only verified signed APK. Final report is written only after the disposable stage is removed and APK is rehashed; failed cleanup removes pending output. Synthetic tests cover eight file lifecycle cases and real default lock before build inputs; new tests not yet executed. Trusted CI evidence retrieval and explicit approval/retained artifact workflow remain outstanding. No actual APK retained, no install approval, no production provider, Testing or Beta changes.

## D234 trusted CI evidence reader

D233 core job 152115009339 in 49419255452 explicitly passed the retention gate synthetic positive and 41 negative fixtures. Provider 49419255451 all three jobs PASS. Fresh upstream 152116426287 matched 407, failed 464 after bounded Central cooldown. Both downstream jobs failed in initial attempt; requested failed-job rerun 49419255452, no bypass. D234 adds separate read-only GitHub API evidence reader with fixed repo/branch/workflow IDs, exact approved head SHA, completed-success conclusions, expected successful job names and IDs, no redirects or proxy, bounded response, redacted errors. Locked approval blocks API access. Network-free fixtures registered in core CI. No live API test, no credentials persisted, no retention invocation or approved run selected. Requires future reviewed workflow wiring and exact D233 dual green before promotion. No device or production changes.

## D234 dedicated retained artifact workflow

D233 exact 66080cd218c030fcef7b60f34324d2efba921e4a: retry of cumulative 49419255452 combined strict signing 152118795008 PASS; upstream 152118795373 matched 870/871. Downloaded exact failure report artifact 16822822204 and inspected the JSON: only org.jetbrains.kotlin:kotlin-compiler-embeddable:2.2.20 JAR returned HTTP 301. No checksum mismatch established. D233 remains blocked by the fresh review requirement; do not waive it. New D234 workflow .github/workflows/connected-retained-offline-lab.yml is a separate PR-106-only job; default locked approval executes preflight only, without build, API evidence or upload. Repository visibility observed public; retained distribution requires private repository, so no public artifact is uploaded. No repository visibility change was made. Future explicit retention approval must be a single-parent child of the exact dual-green reviewed D234 commit and change only retained-lab-approval.json. Read-only Actions API evidence must confirm the reviewed parent and exact successful job sets; credentials scoped to that one step. Build entrypoint independently checks exact Git ancestry, clean checkout, isolated CI context, strict dependency metadata and build identity; exporter records actual source SHA, run ID/attempt and job. Final upload rechecks the exact two files and signed APK checksum after stage cleanup, retention three days, no signing key or credentials. Existing normal workflows remain non-retaining. Nine synthetic export cases and trusted evidence fixtures registered; not yet executed on D234. Real approved retention still requires a separate private distribution decision (or explicitly reviewed alternative), dual CI validation, and activation. No device approval, production provider, Testing or Beta changes.

## D234 local exact-byte exporter verification

Replayed D234 onto canonical endpoint repair 08ca65c0c3f2ace2b8f6c8d4497eff8c8a0a9272. Independently reconstructed exact committed Node modules and fixtures in an isolated local directory; Git blob hashes matched. Node 22.16.0 executed the gate and export-only portion of the suite: one positive and 41 rejected authorization cases, nine synthetic file lifecycle cases PASS. Discovered duplicate finalization could delete an already finalized output because exclusive report creation failed inside cleanup. Added pre-cleanup refusal when a report already exists; repeated finalization now preserves original APK and report. Updated exact exporter blob 66e8c4d5e7b752f8249560618b6208601cef6fa4 and fixture blob d1665a7e9853f39bb93f0fb610b48ab348f2eaad match local bytes. Re-executed gate and all ten synthetic lifecycle cases PASS. The final native generation default-lock integration assertion was excluded from the local subset because the full checkout is not available locally; it and Python CI evidence tests still require CI. No actual signed APK or key produced in these fixtures. Public repository retention remains locked. No device approval or production changes.

## D234 independent evidence-reader test

Reconstructed both Python files locally and verified their Git blob hashes exactly: reader 415cbc9073ee7ca044d0f8c55fc6544e5dd3de1e and tests be63a5710bd50d3f61738eeea87dc92d464dd39b. Executed PYTHONDONTWRITEBYTECODE=1 python3 scripts/connected-retained-lab-ci-evidence-stress.py -v: all five unittest methods PASS, including positive evidence, locked no-network behavior, run identity mismatches, job coverage/identity mismatches and fixed API path checks. This proves mocked evidence handling only; no real GitHub API request or approval activation. The prior native default-lock integration test still requires full checkout CI. No public artifact upload, no device or release approval.
