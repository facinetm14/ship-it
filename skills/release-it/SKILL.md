---
name: release-it
description: Prepare and run an Expo mobile release with EAS for Android testers, Google Play, TestFlight, or App Store Connect. Check the selected destination and confirm the release before publishing.
argument-hint: <android|ios> [beta]
disable-model-invocation: true
---

# Release an Expo app

Parse the platform and mode in `$ARGUMENTS` case-insensitively in either order. Use any accompanying release instructions to select destinations. Accept one platform (`apple` aliases `ios`) and one mode. `bêta`, `test`, `testing` and `apk` alias `beta`. `prod`, `production` and an omitted mode mean production. For missing platform, conflicting arguments or unknown words, show the choices and ask. Announce production explicitly.

| Command | Build profile | Destination |
| --- | --- | --- |
| `android beta` | `preview` internal APK | Tester install link. Add a separate `production` AAB and `beta` submit only if Play closed testing is requested or accepted. |
| `android` | `production` AAB | Google Play production, staged at 5% by default. |
| `ios beta` | `production` | `beta` submit to App Store Connect for TestFlight. |
| `ios` | `production` | `production` submit to App Store Connect for subsequent App Review. |

## Select the release

Run commands from the directory containing the Expo app's `package.json`. Set `SKILL_DIR` to the absolute directory containing this file. Use the app's established tag prefix and release branch. In the mobile monorepo where `v*` deploys the API/web, use `mobile/` and **`mobile-v`**. A standalone app using `v1.2.3` uses `v`. Resolve ambiguous namespaces before proposing a tag.

Choose the route before running the checks. A matching `.eas/workflows/` file can perform the release if its jobs, profiles, source revision and destinations match the request. Inspect it before offering it. For a tested Play AAB or a JS-only update, see [alternative release paths](references/alternatives.md).

## Check and confirm

Run the bundled preflight once for the selected route. Substitute the actual platform, mode and prefix. Add `--play-closed` for APK **plus** closed testing, or `--ota` for an update. Use `--rollout <fraction>` only for an explicitly requested change to the Play production percentage.

```bash
node "$SKILL_DIR/scripts/preflight.mjs" --platform "$platform" --mode "$mode" --tag-prefix "$prefix" --json
```

- Exit 1 lists blockers and any deferred checks. Explain the fixes, then rerun after corrections. Use [eas.json](templates/eas.json) and [app.config.ts](templates/app.config.ts) to propose targeted config edits for approval. Preserve existing identifiers, plugins and project settings. Keep credentials out of output and Git.
- For a previously released version, agree on the bump and preview it with `node "$SKILL_DIR/scripts/bump-version.mjs" patch --dry-run`. The helper supports patch/minor/major with decimal carry (`1.0.9 → 1.1.0`), or an explicit higher `X.Y.Z` for other conventions. Apply the agreed version, commit the release edit and rerun. Leave native build numbers to EAS.
- Surface warnings and explicitly clear production Git warnings in the recap. Confirm remote Play credentials when `playConfigured` is `unknown` and a Play submission is planned. Honor an explicitly agreed diagnostic skip only for its named check. Production runs all available quality checks and Expo Doctor. Surface missing quality coverage in the recap.
- Generate notes from the preflight revision with `node "$SKILL_DIR/scripts/release-notes.mjs" --from "$lastTag" --to "$commit" --json`, using `facts.lastTag` and `facts.commit`. When there is no prior tag, replace `--from "$lastTag"` with `--all-history`. In a monorepo, repeat `--path` for the app and relevant shared directories if known. Review `short` for accuracy and tester language. If it is empty, describe only verified changes. Keep `full` for the tag. For a beta without Git history, prepare notes from known changes and omit the tag.

For a first Play production launch, staged rollout is unavailable. If the requested percentage cannot be honored, pause for a revised release decision. [Google Play staged rollouts](https://support.google.com/googleplay/android-developer/answer/6346149)

**Wait for explicit confirmation** of the version, source revision, build or update route, profiles, destinations, rollout, notes, warnings, and proposed tag/push. This gate also covers workflows, OTA publication and manual promotion. If scope or source changes, refresh the affected checks and recap.

## Execute and verify

Use the approved workflow **or** the following manual commands for a binary release. Run the build once per approved build profile. Capture each successful build's ID, source revision and install/artifact URL.

```bash
npx eas-cli build --platform "$platform" --profile "$buildProfile" --non-interactive --wait --json
npx eas-cli submit --platform "$platform" --profile "$submitProfile" --id "$storeBuildId" --non-interactive --wait
```

Before submitting, verify the EAS artifact type, platform and application ID against the approved store build. An APK-only release finishes at the install link. For APK plus closed testing, submit the **production AAB's ID**. For an approved workflow use `npx eas-cli workflow:run <file>` and follow its jobs through completion.

On interruption, look up the existing job by ID before retrying. Inspect a failed build with `npx eas-cli build:view <id>`. Retry at most once after a verified fix, reusing successful artifacts. Missing initial signing credentials require interactive `eas credentials -p <platform>`. For a first Play upload that requires Play Console, provide the AAB link and record submission as pending. For CLI flag errors, inspect that command's `--help`.

After the confirmed destinations succeed, create the approved annotated tag at the **released commit** with `full` as its message and push that tag. Verify that the commit represents the artifact, especially for dirty beta builds and promotions. Reuse a matching tag on resume. Stop on a collision. Avoid force, deletion and tags for pending or partial releases.

Report each destination's observed status, ID/link, rollout, warnings and skips. For an APK, fill the [tester message](templates/tester-message.md) in the testers' language. For Play closed testing, provide the opt-in link when known. For production Play, verify the rollout in Console and monitor Android Vitals before increasing exposure. For iOS, distinguish upload, processing, TestFlight availability and App Review. Supply paste-ready notes when the store needs them. Check source-map upload in build logs when crash reporting is configured.
