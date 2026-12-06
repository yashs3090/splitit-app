# Setting up Sign in with Apple (iOS)

SplitIt's iPhone app offers **Sign in with Apple** next to Google, because App Store guideline 4.8 asks apps with a third-party login to offer an equivalent privacy-focused option ([ADR 0028](../learning/decisions/0028-sign-in-with-apple.md)). It is **native iOS only**: the button appears only in the iPhone app, and web and Android keep Google alone. Everything below runs from the repo root.

**Status: unverified.** Written 2026-12-01 from Apple's, Expo's and Supabase's documentation and the installed packages (`expo-apple-authentication` 57.0.2, `expo-crypto` 57.0.4). Nobody has clicked through these steps or signed in on a phone yet. Steps marked **(unverified)** may not match the current consoles exactly. Fix this file once you've done them.

## How it works (one paragraph)
The app makes a random **nonce**, hashes it with SHA-256, and opens Apple's sheet with the hash (`lib/appleSignIn.ts`). Apple returns an **identity token** (a signed JWT) that contains the hash. The app sends the token and the *raw* nonce to Supabase (`signInWithIdToken({ provider: 'apple', token, nonce })`). Supabase Auth checks Apple's signature, that the token's audience is one of its Apple **Client IDs** (our bundle id), and that SHA-256(raw nonce) matches. Then it creates or finds the user and returns a session. No redirect, no web page, and **no Apple secret key**: that key is only for Apple's web (OAuth redirect) flow, which we don't use.

Apple sends the person's **name only on the first sign-in** (and they can edit or clear it). The token never carries a name. So the app writes the name itself right after that first sign-in, and if there's no name, it asks once: "What should friends call you?" ([ADR 0028](../learning/decisions/0028-sign-in-with-apple.md) §3).

| What | Value |
| --- | --- |
| App ID / bundle id | `com.yashs3090.splitit` |
| Supabase Apple "Client IDs" | `com.yashs3090.splitit` |
| Supabase Apple secret | none (native only) |
| Local client ID | written in `supabase/config.toml` (nothing to add to `supabase/.env`) |
| Entitlement (from `app.json`) | `com.apple.developer.applesignin = ["Default"]`, on by default |
| Free Personal Team build | `APPLE_PERSONAL_TEAM=1` takes the entitlement out and hides the button (§4) |

## 1. Apple Developer portal: turn on the capability (unverified)
You need the **paid** Apple Developer Program team. A free Personal Team can't sign the Sign in with Apple capability *(from memory of Apple's capability table; check it)*; for a free-team build, set `APPLE_PERSONAL_TEAM=1` (§4).

1. Go to https://developer.apple.com/account → **Certificates, Identifiers & Profiles** → **Identifiers**.
2. Click the App ID **`com.yashs3090.splitit`** (type App IDs).
3. Under **Capabilities**, tick **Sign In with Apple**. If an **Edit** button appears next to it, click it and choose **Enable as a primary App ID**, then **Save**.
4. Click **Save** (top right), then **Confirm**. Apple warns that provisioning profiles using this App ID become invalid; Xcode's automatic signing or EAS makes new ones on the next build.

You do **not** need a Services ID, a return URL, or a Sign in with Apple key for sign-in. (A key *will* be needed later to revoke tokens when account deletion is built; see §6.)

## 2. Hosted Supabase: enable the Apple provider (unverified)
1. Open https://supabase.com/dashboard → the SplitIt project → **Authentication** → **Sign In / Providers** (older dashboards: **Providers**).
2. Click **Apple** and switch **Enable Sign in with Apple** on.
3. **Client IDs:** enter `com.yashs3090.splitit`. (The field takes a comma-separated list, for when a web Services ID is ever added.)
4. Leave **Secret Key (for OAuth)** empty: native sign-in doesn't use it. If the dashboard refuses to save without it, stop and check Supabase's current Apple guide rather than generating a key.
5. **Save.**

Nothing else changes on the hosted project. No migration is needed: the app writes the name through the existing `update (display_name)` grant on your own profile row.

## 3. Local Supabase (for testing against your Mac)
`supabase/config.toml` has `[auth.external.apple] enabled = true` with `client_id = "com.yashs3090.splitit"` written in the file. The client ID isn't a secret, and the CLI refuses to start when an enabled provider's client ID is empty, so writing it there means the stack starts with nothing added to `supabase/.env`. The `secret` line still reads `env(SUPABASE_AUTH_EXTERNAL_APPLE_SECRET)` and stays empty (the native flow doesn't use it).

1. Restart the stack so it reads the new config: `npm run db:stop && npm run db:start`.
2. The phone must reach your Mac's Supabase by its LAN IP, not `127.0.0.1` (lessons log, 2026-11-21). The local Auth container also needs internet access to fetch Apple's signing keys.

## 4. The app build: the entitlement comes from `app.json`
- `app.json` has `"ios": { "usesAppleSignIn": true }` and the `"expo-apple-authentication"` plugin. At prebuild they add the `com.apple.developer.applesignin` entitlement (`__tests__/appConfig.test.ts` checks it), unless `APPLE_PERSONAL_TEAM=1` (below). Never add it in Xcode by hand: `ios/` is generated (CNG, ADR 0012).
- After pulling this change, regenerate the native project: `npx expo prebuild --clean --platform ios`, then build. Expo Go can't run it; you need a development build.
- **Xcode:** open `ios/SplitIt.xcworkspace` → SplitIt target → **Signing & Capabilities**. Team = your **paid** team. "Sign in with Apple" should already be listed (it came from the entitlement). Automatic signing should register the capability if step 1 wasn't done *(unverified)*.
- **EAS:** `eas build -p ios` syncs capabilities from the entitlements to the App ID when it manages credentials *(unverified; if the build fails on the capability, do step 1 by hand)*.

### Free Personal Team builds: `APPLE_PERSONAL_TEAM=1`
Sign in with Apple is **on by default**. A Personal Team can't sign its entitlement, so for a free-team device build set the opt-out at native build time:
```
APPLE_PERSONAL_TEAM=1 npx expo prebuild --clean --platform ios
APPLE_PERSONAL_TEAM=1 npx expo run:ios --device
```
`app.config.ts` (`lib/appleSignInConfig.ts`) then removes `ios.usesAppleSignIn`, the `expo-apple-authentication` plugin and the entitlement, and sets `extra.appleSignIn = false`, so the sign-in screen hides the Apple button (Google only). Only `1` or `true` turn it off; leave it unset for every release or TestFlight build. Going back to the paid team: unset it and run `npx expo prebuild --clean --platform ios` again, or the old native project keeps the free-team settings. `__tests__/appConfig.test.ts` checks both paths.

## 5. Test on a device
Use a real iPhone signed in to an Apple ID (the Simulator works too when it's signed in to an Apple ID, but is less reliable *(unverified)*).

1. Install a fresh development build (step 4) pointed at the Supabase you set up (hosted, or local by LAN IP).
2. **First sign-in, sharing the name:** tap **Continue with Apple** (black button in light mode, white in dark mode, above "Continue with Google"; "Signing in…" shows under it while Apple's sheet is open). Keep your name, choose **Share My Email** or **Hide My Email**. Expect: Home (or the username step for a new account), **no** "What should friends call you?". Profile shows your name.
3. **Cancel:** tap the button and close Apple's sheet. Expect: nothing happens, no error.
4. **Hidden name:** revoke (§6), then sign in again and clear the name fields in Apple's sheet. Expect: "What should friends call you?" appears before Home (and before "Choose your username"). Continue is off until you type a name; **Skip for now** goes on without one (bills show "A friend"), and the step doesn't come back on later launches. Profile then shows **Add your name**.
   - **Slow network:** if the server takes over 15 seconds, the screen says "Apple sign-in is taking longer than usual…" and the Apple button stays off; if the sign-in then goes through, you're signed in and the name Apple sent is still saved.
5. **Second sign-in on another device or after reinstall:** Apple sends no name. Expect: no name step, because the profile already has the name.
6. **Hide My Email:** fine. The `@privaterelay.appleid.com` address is stored on the auth user only; the app never shows email to other people.
7. **Google still works** next to it, on the phone and on web (where there's no Apple button).

## 6. Revoking, to test the first sign-in again
Apple sends the name only the first time you use Sign in with Apple **for this app**. To get that "first time" again:

1. On the iPhone: **Settings → [your name] → Sign-In & Security → Sign in with Apple → SplitIt → Stop Using Apple ID** *(menu names vary by iOS version)*. Or on the web: https://account.apple.com → **Sign-In and Security → Sign in with Apple**.
2. Delete the Supabase user too, or the old profile (with its name) is reused: local Studio http://127.0.0.1:54323 → **Authentication → Users** → the user → **Delete user**. (A user who belongs to a group can't be deleted yet; use a fresh Apple ID or one with no groups.)
3. Sign in again; Apple shows the name and email sheet again.

**Production rule (not built yet):** when in-app account deletion is built, Apple requires the app to **revoke** the user's Sign in with Apple tokens (Apple's REST endpoint `https://appleid.apple.com/auth/revoke`). That needs a Sign in with Apple **key** (.p8), the Key ID and the Team ID to sign a client secret, so it can't run in the app: it would be a Supabase Edge Function. It's in `docs/before-production.md` §6.

## 7. App Review notes
Paste into App Store Connect → the version → **App Review Information → Notes** (adapt as needed):

> Sign in with Apple is offered on the sign-in screen of the iOS app ("Continue with Apple"), above Google, using Apple's standard button. Reviewers can use their own Apple ID, or the Google demo account below. The app never requires a name or email after Sign in with Apple: people who share their name with Apple are never asked; people who don't share it see an optional "What should friends call you?" screen with "Skip for now", and can add a name later on Profile. Email is never shown to other users, so "Hide My Email" works fully.

Why it's optional: App Review guideline 4 rejects apps that *require* people to enter a name or email after Sign in with Apple. The step is an offer, never a requirement (decision SIWA-13).

## Troubleshooting
| Symptom | Likely cause |
| --- | --- |
| "Apple sign-in isn't set up on the server yet." | The Apple provider is off, or `com.yashs3090.splitit` isn't in its Client IDs (hosted §2, local §3) |
| "Apple sign-in didn't go through. Please try again." right after Apple's sheet | The entitlement/capability is missing from the build (§1, §4), or the token's audience doesn't match the Client IDs |
| No Apple button on the iPhone | Built with `APPLE_PERSONAL_TEAM=1`, not a development build with this change, or the device reports Sign in with Apple as unavailable |
| Xcode: "Personal development teams ... do not support the Sign in with Apple capability" | Building with the free Personal Team without `APPLE_PERSONAL_TEAM=1` (§4) |
