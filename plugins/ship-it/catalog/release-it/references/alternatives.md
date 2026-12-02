# Reuse a tested release

## Promote a Play build

Check Play Console for a successful closed-test release of the intended package and version code. Match its AAB and source commit to the requested release, including any changes since the beta. A beta tag or a preview APK alone cannot establish this. Prepare the production recap with that exact version code, commit and rollout.

Run production preflight at the tested commit with `--promote`. Verify the destination and available rollout in Play Console. After confirmation, use the closed release's **Promote release → Production** action and select the approved rollout (normally 5%). If the user must operate Play Console, give them the version code and steps. Wait for the resulting track and rollout to be verified before reporting success or tagging the promoted commit.

## Publish an OTA update

Offer a preview OTA when testers already have an update-enabled Android APK and the changes are JS/assets only. Production OTA requires an explicit hotfix request. Match the installed binary's platform, project/update URL, channel mapping and runtime to the intended update. If native compatibility is uncertain, propose a new binary.

Run preflight with `--ota`. Verify the update receives the build's variant and environment, including its public API endpoint. Build-profile `env` is not inherited by EAS Update. Use the same EAS environment and explicitly supply any required profile-only values. In a project with `make mobile-ota`, inspect the target and use it if the platform, channel and variables match. [Expo environment guidance](https://docs.expo.dev/eas/environment-variables/usage/)

After confirmation, use the verified wrapper or the command for the approved route. For a production hotfix, check CLI support with `update --help` if needed. Stop if staging is unavailable.

```bash
# Android preview
npx eas-cli update --platform android --channel "$channel" --environment "$environment" --message "$summary" --non-interactive

# Production hotfix on the selected platform
npx eas-cli update --platform "$platform" --channel "$channel" --environment "$environment" --message "$summary" --rollout-percentage 10 --non-interactive
```

Record the update group, channel, runtime and rollout. An OTA reuses the installed binary version and needs no new binary tag.
