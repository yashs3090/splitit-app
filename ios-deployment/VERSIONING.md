# Updating the app version and build number (iOS)

## Current state (update this line with each release)

- **Live / in review:** version **1.0.0**, build **5** (the 2026-12-06 3:35 PM archive). Build 4 (the 3:27 PM archive) crashed on launch in review: it was archived from an `ios/` folder generated before Sign in with Apple, so its JavaScript asked for a native module that wasn't compiled in.
- **Next release:** `app.json` is set to **1.0.1 (1)**. Its next archive is the first update after 1.0.0 is live.
- **If Apple rejects 1.0.0 again:** set `app.json` back to `"version": "1.0.0"` with `"buildNumber": "6"`, prebuild, archive and upload, then resubmit 1.0.0. Return to 1.0.1 (1) afterwards.

### Build history

| Build | Xcode archive | Status |
|---|---|---|
| 1.0.0 (5) | 2026-12-06, 3:35 PM | **Submit this one.** Sign in with Apple compiled in; tested on an iPhone 15 (iOS 26.6.2) and an iPad Pro simulator (iOS 26.5) |
| 1.0.0 (4) | 2026-12-06, 3:27 PM | Crashed on launch in App Review (guideline 2.1): archived from a stale `ios/` folder |
| 1.0.0 (3) | 2026-12-06, 3:18 PM | Same problem as build 4; never submit |
| 1.0.0 (1–2) | 2026-11-29 | First uploads, before Sign in with Apple |

### Publishing a build that's in TestFlight (resubmitting after a rejection)

1. **TestFlight:** the build shows under its version. If it says "Missing Compliance", click it → **Manage** → "None of the algorithms mentioned above" → **Save**.
2. **Distribution → iOS App *x.y.z*** (the version page):
   - **Version** field = `expo.version`.
   - **Build:** remove the old build (hover → minus), then **Add Build** and pick the tested one.
   - **App Review Information:** tick **Sign-in required**; the demo Google account and its password (2-Step Verification off on that account). Notes: "Sign in with Google using the account above, or Continue with Apple. To delete an account: Profile → Delete account (bottom of the page)."
   - **Save.**
3. **App Review** message → **Reply**: name the build and what it fixes, e.g. "Build 5 fixes the launch crash (a build missing a native module); tested on a physical iPhone and on iPad."
4. Click **Update Review** / **Resubmit to App Review**.

## Where the version and build appear (checklist for every release)

| # | Place | What to set or check | Version | Build |
|---|---|---|---|---|
| 1 | **Code: `app.json`** (the only place you edit) | `expo.version` and `expo.ios.buildNumber` (a string). Commit it on a branch and merge with a PR. | ✏️ set | ✏️ set |
| 2 | **Generated: `ios/SplitIt/Info.plist`** | Don't edit. After the prebuild, check `CFBundleShortVersionString` (version) and `CFBundleVersion` (build) with the PlistBuddy command in "Steps" below. | 👀 check | 👀 check |
| 3 | **Xcode → target SplitIt → General** | Ignore these fields. They can show template values (e.g. 1.0 / 1) and the app doesn't use them. Don't type numbers here. | ignore | ignore |
| 4 | **Xcode → Organizer → Distribute App** (upload options) | "Manage Version and Build Number" may **renumber the build** if the number is taken. Afterwards, read the real number with the `uploadedBuildNumber` command below. | — | 👀 may change |
| 5 | **App Store Connect → TestFlight → iOS builds** | The build appears under its version after about 10–30 minutes. Answer the encryption question ("None of the algorithms mentioned above"). | 👀 check | 👀 check |
| 6 | **App Store Connect → Distribution → iOS App *x.y.z*** (the version page) | **Version** field at the top: must equal `expo.version`. For a new release, create it first with **+** next to "iOS App". | ✏️ match | — |
| 7 | **Same page → Build** section | **Add Build** and pick the exact build you tested. Remove any older build attached there. | — | ✏️ pick |
| 8 | **Same page → What's New in This Version** | Required for every update after the first release (1.0.1 onwards). | ✏️ text | — |
| 9 | **App Review reply** (when resubmitting after a rejection) | Name the build: "Build 5 fixes …". | — | ✏️ mention |
| 10 | **`ios-deployment/VERSIONING.md` → "Current state"** | Update the live/in-review and next lines. | ✏️ update | ✏️ update |

Not needed anywhere else: the web app (Vercel) has no version number, and Supabase migrations have their own timestamps. Android (`expo.android.versionCode`, an integer that must go up on every upload) only matters once a Play Store build exists.

## The two numbers

| | **Version** (`1.0.0`) | **Build** (`4`) |
|---|---|---|
| Who sees it | Customers, on the App Store ("Version 1.0.0") | Only you and Apple (TestFlight, App Store Connect) |
| What it means | A release | One upload of that release |
| When to change it | Only for a **new release** (an update after the last one went live) | On **every** upload, even of the same version |
| Rule | Higher than the last version **released** on the App Store | Higher than every build already uploaded for that version |
| Set in | `app.json` → `expo.version` | `app.json` → `expo.ios.buildNumber` (a string) |

**A rejected or unreleased version keeps its number.** Fix the problem, upload a new **build** of the same version, attach that build on the same version page in App Store Connect, and resubmit. Only change the **version** once the current one is live on the App Store.

Examples:
- 1.0.0 was rejected (builds 1–3) → upload **1.0.0 (4)** and resubmit 1.0.0.
- 1.0.0 is live, and you ship the first update → **1.0.1 (1)**. Create version 1.0.1 in App Store Connect (**+** next to "iOS App").
- 1.0.1 (1) has a bug found in TestFlight before review → **1.0.1 (2)**.

Use semantic versions: `1.0.x` for fixes, `1.x.0` for new features, `x.0.0` for big changes. App Store Connect only checks that each version is higher than the last one released.

## Where the numbers come from

`app.json` is the single source. `ios/` is generated (CNG, ADR 0012), so never edit the version in Xcode or in `ios/`: the next `npx expo prebuild --clean` overwrites it.

- `expo.version` → `CFBundleShortVersionString` in `ios/SplitIt/Info.plist`.
- `expo.ios.buildNumber` → `CFBundleVersion` in the same file.

**Xcode's General tab can show different numbers** (e.g. Version 1.0, Build 1). That tab reads the project's `MARKETING_VERSION` / `CURRENT_PROJECT_VERSION` settings, while the app reads `Info.plist`, which has the real values written in. Trust the check in step 3 below, not that tab.

## Steps for each upload

1. **Edit `app.json`** (on a branch, then a PR):
   - Same release, new upload: raise `expo.ios.buildNumber` by one, e.g. `"4"` → `"5"`.
   - New release after the last one is live: set `expo.version` (e.g. `"1.0.1"`), and set `expo.ios.buildNumber` back to `"1"`.
2. **Regenerate the iOS project** from the repo root:
   ```
   APPLE_TEAM_ID=WVN4B88498 npx expo prebuild -p ios --clean
   ```
   `APPLE_TEAM_ID` keeps the share-link entitlement (docs/setup/app-links.md). Sign in with Apple is on by default (docs/setup/sign-in-with-apple.md).
3. **Check the numbers and entitlements** before archiving:
   ```
   /usr/libexec/PlistBuddy -c "Print CFBundleShortVersionString" -c "Print CFBundleVersion" ios/SplitIt/Info.plist
   plutil -p ios/SplitIt/SplitIt.entitlements
   ```
   The first command should print your version and build. The second should list `com.apple.developer.applesignin` and `com.apple.developer.associated-domains`.
4. **Archive and upload in Xcode** (`open ios/SplitIt.xcworkspace`, **Any iOS Device (arm64)**, **Product → Archive**, then **Distribute App → App Store Connect → Upload**). See `XCODE-RELEASE.md`.
   - On the upload options screen, **"Manage Version and Build Number"** lets Xcode raise the build number if it's already taken. That's a safety net, but then the uploaded build won't match `app.json`. Raise `buildNumber` in `app.json` yourself so they agree.
5. **Check the archive**, optionally, after archiving (macOS names archives with a special space before "PM", so use a wildcard):
   ```
   for A in ~/Library/Developer/Xcode/Archives/*/*.xcarchive; do echo "$A"; done | tail -1
   ```
   Then open it in Xcode's Organizer (Window → Organizer) to see its version and build.
6. **In App Store Connect:** the build appears in TestFlight after about 10–30 minutes. Answer the encryption question with "None of the algorithms mentioned above". Attach the build on the matching version page.

## Check the archive before uploading (catches a launch crash)

Xcode's upload can renumber builds ("Manage Version and Build Number"), so after uploading, the build number in App Store Connect may not match the archive. Each archive records what it was uploaded as:
```
for A in ~/Library/Developer/Xcode/Archives/*/*.xcarchive; do echo "$A"; /usr/libexec/PlistBuddy -c "Print :Distributions" "$A/Info.plist" 2>/dev/null | grep uploadedBuildNumber; done
```

Before uploading, check that every native module the JavaScript asks for is compiled in. A missing one crashes the app on launch ("Cannot find native module"):
```
A=$(ls -td ~/Library/Developer/Xcode/Archives/*/*.xcarchive | head -1)
for m in ExpoAppleAuthentication ExpoCrypto; do echo "$m native=$(strings "$A/Products/Applications/SplitIt.app/SplitIt" | grep -c $m) js=$(LC_ALL=C grep -ac $m "$A/Products/Applications/SplitIt.app/main.jsbundle")"; done
```
Each `native` count must be above 0 wherever `js` is above 0. If one is 0, run the prebuild (step 2) and archive again.

Best check of all: install the exact archive on your iPhone first (delete the app, then drag `Products/Applications/SplitIt.app` onto the device in Xcode → Window → Devices and Simulators), and open it once.

## Mistakes to avoid

- **Raising the version for a rejected release.** The new build won't attach to the existing version page. Keep the version and raise the build instead.
- **Re-using a build number.** The upload fails as a duplicate.
- **Changing numbers in Xcode.** The change is lost at the next prebuild, and can make Xcode disagree with `app.json`.
- **Archiving an old `ios/` folder** (this is what crashed build 4). Always run the prebuild in step 2 after pulling, or new native settings (like the Sign in with Apple entitlement) are missing from the build. Build 3 shipped without that entitlement for exactly this reason.
