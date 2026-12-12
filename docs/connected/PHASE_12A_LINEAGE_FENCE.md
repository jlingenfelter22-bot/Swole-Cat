# D190 workspace-lineage journal fence

D186 exact d43503c cumulative 48927178359 and provider 48927178109 running at initial review. D187 32dd36c, D188 b2ca619, D189 69c3b33 and D190 remain separate staged descendants; advance only exact dual-pass heads.

Guarded runtime now requires trusted verified owner/device/lineage marker, independently rechecks it across profile refresh, IndexedDB binding, every guarded transport/journal identity and runtime availability. Journal owner row records scope transactionally with selected context. A different lineage or legacy unscoped row cannot inherit unresolved operations or pending prestart create/cancel; old evidence is retained. Settled rows may bind a new reviewed lineage, preserving closed receipts. Unscoped fixture clients cannot read scoped rows. Existing same-lineage restart uses exact stored intents. Extend guarded session regression for same-account replacement while pending, original lineage recovery, settled rebind, foreign owner and mid-activation lineage change. Staged, unexecuted.

Known recovery blocker: ordinary personal saves while signed out can invalidate the review receipt. Subsequent explicit verification currently allocates a new lineage, potentially blocking original pending commands even if the private workspace was not replaced. Need a separately verified same-lineage continuation path that distinguishes ordinary offline writes from imports/restores/erase/account replacement. Never bypass provenance, clear journal or silently adopt. Existing session-only feature toggle/restart proof does not establish sign-out plus offline save plus sign-in continuity. Prior developer-only unscoped pending rows fail closed; no production migration or destructive cleanup attempted.

## Controlled device testing entry gates (all required)

- D186-D190 exact dual CI pass, full browser editing proof, real disposable provider proof, metric review and lineage fences; resolve any failures first.
- Prove same-workspace authentication loss/recovery with ordinary offline saves, account switching A/B/A and replacement/import fences; human-readable blocked recovery and explicit support path.
- Confirm real legacy Google sign-in using isolated provider environment and verified owner review; provider credentials never embedded in logs or release config beyond public key.
- Confirm native Android WebView/PWA writer locking, IndexedDB durability, app process kill/restart, connectivity loss and restored auth; no changes to offline core or existing sync.
- Verify isolated test environment configuration, exact migration manifest, least privilege and rollback/recovery drills including protected backup and storage checks. No hosted schema or rollout mutation without separately approved target and reviewed plan.
- Prepare private, distinct signed Testing artifact with default-off gates, explicit tester allowlist, release/rollback checklist, version/branch isolation and uninstall/data safety. Do not push normal Testing or Beta yet.
- Test two accounts on physical devices: before-start and ongoing invite, independent set logging, permissions, explicit review, conflict, departure/finish/closure, reconnect, recovery. Confirm no cross-account private data or history leakage. Shared persistent programs remain a separate feature.

No production activation, hosted writes, app builds or release in D190.
