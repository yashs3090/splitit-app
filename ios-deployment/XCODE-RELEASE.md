# Releasing a new iOS version with Xcode

How to build SplitIt on your Mac with Xcode, upload it to App Store Connect, and publish it as a new App Store version. (For cloud builds with EAS instead, see `DEPLOY.md` §3. Pick one way per release.)

**Always do `DEPLOY.md` §1 (database) and §2 (web) first.** A new app build expects the hosted database to already have every migration.

---

## What you need (one time)
- **Paid Apple Developer Program** membership. The free Personal Team can't upload to the App Store.
- **Xcode 26.4 or newer** (Expo SDK 57's minimum). Apple will require the **iOS 27 SDK (Xcode 27) from April 2027**; see `docs/before-production.md`.
- **Your Apple ID added in Xcode:** Xcode → Settings → Accounts → **+** → Apple ID. Your paid team should appear.
- **CocoaPods** (`brew install cocoapods`) and the repo's dependencies (`npm install`).

## Important: the `ios/` folder is generated
SplitIt uses Expo's "continuous native generation". The `ios/` folder is **rebuilt from `app.json`**, and it isn't in git.
- Change the app's name, icon, bundle ID, permissions and version in **`app.json`**, never inside Xcode's project settings. Xcode-only edits are lost the next time `ios/` is regenerated.
- The exceptions are the **build number** and **signing team**, which you set in Xcode each release (steps 4–5).

---

## Steps for each release

### 1. Get the code ready
```
git checkout main && git pull
npm install
npm test -- --maxWorkers=4 && npm run typecheck
```

### 2. Set the version
In `app.json`, raise `expo.version`, e.g. `"1.0.0"` → `"1.0.1"` for a fix, or `"1.1.0"` for new features. This is the version people see on the App Store. It must be higher than the last one you released.

### 3. Put the production values in `.env`
The app reads `EXPO_PUBLIC_*` values **when it's built** and bakes them into the app. Open your local `.env` (only you edit it; it's not in git) and check that it points at **production**, not your local Docker database:
```
EXPO_PUBLIC_SUPABASE_URL=https://<project-ref>.supabase.co
EXPO_PUBLIC_SUPABASE_ANON_KEY=<sb_publishable_… key>
EXPO_PUBLIC_WEB_URL=https://splitit-app-kappa.vercel.app
```
Never the secret or service-role key; the app refuses to start with it. If `.env` normally points at local development, switch it for the build and switch it back afterwards.

### 4. Regenerate the native project and open it
```
npx expo prebuild -p ios --clean     # rebuilds ios/ from app.json (also runs pod install)
open ios/SplitIt.xcworkspace         # the .xcworkspace, NOT the .xcodeproj
```

### 5. Signing, version and build number (in Xcode)
1. Click **SplitIt** (blue icon) in the left sidebar, then select the **SplitIt** target.
2. **Signing & Capabilities:**
   - **Automatically manage signing:** on.
   - **Team:** your paid team (not "Personal Team").
   - **Bundle Identifier:** `com.yashs3090.splitit`. Don't change it.
3. **General → Identity:**
   - **Version:** matches `app.json` (e.g. 1.0.1).
   - **Build:** a number **higher than any build you've uploaded before**, for any version. Build 2 is already used, so start at 3. Find the last one in App Store Connect → TestFlight.

### 6. Archive
1. In the toolbar's device menu, choose **Any iOS Device (arm64)**. Archive is greyed out while a Simulator is selected.
2. **Product → Archive.** The first archive takes several minutes. The Release build bundles the JavaScript with your `.env` values.
3. The **Organizer** window opens with the new archive when it's done.

### 7. Validate and upload
In the Organizer, select the archive:
1. **Validate App** → App Store Connect → keep the defaults (automatic signing, upload symbols) → Validate. Fix anything it reports before uploading.
2. **Distribute App** → **App Store Connect** → **Upload** → keep the defaults → Upload.
3. **Export compliance:** if asked, SplitIt uses only standard encryption (HTTPS and the keychain), which is **exempt**. Adding `"ITSAppUsesNonExemptEncryption": false` under `expo.ios.infoPlist` in `app.json` skips this question for future builds.
4. "Upload Symbols Failed" warnings for `React.framework` or other precompiled frameworks are **expected**. They don't block the upload (see `docs/before-production.md`).

### 8. Test it with TestFlight
1. App Store Connect → your app → **TestFlight**. Wait for the build to finish **Processing** (10–30 minutes; you'll get an email).
2. Install it on your iPhone with the TestFlight app and run through the main flow:
   - sign in with Google;
   - scan a receipt, and type items by hand;
   - share the link or QR code, and claim items from a second account;
   - open "Pay … on Venmo";
   - create a group, add a cost, and check the balances;
   - Activity tab, badges, dark mode.

### 9. Create the new App Store version
1. App Store Connect → your app → **Distribution** → **+** next to "iOS App" → enter the version (e.g. `1.0.1`).
2. **What's New in This Version:** 1–3 short lines about what changed. It's required for every version after the first.
3. **Build:** click **+** and choose the build you just uploaded.
4. Check the screenshots, description and promotional text. The previous version's are copied over, so update any line the release made untrue.
5. If the release changes what data leaves the phone, update **App Privacy** first (see `04-app-privacy-and-compliance.md`).

### 10. Submit and release
1. **Add for Review → Submit.** Review usually takes 1–2 days.
2. Choose **Manually release this version**, then press **Release** when you're ready. Or choose a **Phased Release**, which rolls the update out to automatic updaters over 7 days and can be paused if something's wrong.

### 11. After it's live
- Tag the release: `git tag v1.0.1 && git push origin v1.0.1`.
- If you switched `.env` to production in step 3, switch it back for local development.
- Watch Ratings and Reviews and the email Apple sends about crashes.

---

## Common problems
| Problem | Fix |
|---|---|
| "Archive" is greyed out | Choose **Any iOS Device (arm64)**, not a Simulator. |
| "No profiles for 'com.yashs3090.splitit' were found" | Signing & Capabilities → pick your **paid** team, and keep "Automatically manage signing" on. |
| "The bundle version must be higher than the previously uploaded version" | Raise **Build** in General → Identity, then archive again. |
| The app talks to the local database / sign-in fails in TestFlight | `.env` had local values at build time. Fix `.env` (step 3), then rebuild from step 4. |
| "Missing Compliance" on the build in TestFlight | Answer the encryption question (exempt). See step 7.3 to stop it being asked. |
| Your Xcode changes disappeared | `ios/` was regenerated. Make the change in `app.json` instead. |
| Pod or build errors after an Expo upgrade | `npx expo prebuild -p ios --clean`, then archive again. |
| App rejected | Read the message in App Store Connect → Resolution Center, fix it, raise the build number, and repeat steps 6–10. |
