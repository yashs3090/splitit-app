# 0028. Sign in with Apple

**Status:** Accepted (2026-12-01; the user approved building it). Built and unit/router-tested; **not yet run on a device** and not set up on the hosted project (guide: [docs/setup/sign-in-with-apple.md](../../setup/sign-in-with-apple.md)). Amends [ADR 0008](0008-google-only-sign-in.md) ("Google is the only sign-in method, for now") for the iOS app only. Decisions SIWA-1 to SIWA-17 in `docs/decisions-to-review.md` (the review on 2026-12-01 changed SIWA-2, -4, -7 and -11).

*Numbering note:* 0028 was reserved with a stub on 2026-12-01. This file fills that stub in place.

## Context
SplitIt's only login was Sign in with Google. App Store guideline 4.8 asks an app that uses a third-party login to also offer an equivalent login that limits data to name and email, lets people hide their email, and doesn't track them. Sign in with Apple is the standard way to meet it, and `ios-deployment/02-app-review-information.md` listed its absence as a rejection risk.

Two facts shape the design:
- **The name comes once.** Apple sends the person's name only on the *first* authorization for the app, and they can edit or clear it. The identity token never contains a name. Our sign-up trigger (`handle_new_user`) takes `display_name` from the token's metadata, so an Apple account starts with `display_name` null. Bills would then show "A friend" for that person.
- **No backend service** (ADR 0010). Whatever we build must work with the app plus Supabase.

## Options
1. **Native only (iOS), id-token flow.** The phone gets a token from Apple's own sheet and calls `supabase.auth.signInWithIdToken`. No secret key, no redirect URL, no Services ID.
2. **Also on web and Android, through Apple's OAuth redirect.** Needs a Services ID, a return URL, and a client secret (a JWT signed with a .p8 key) that expires every 6 months and must be rotated.
3. **A custom-drawn Apple button** to match the Google button exactly, versus **Apple's own button** (`AppleAuthenticationButton`, the system `ASAuthorizationAppleIDButton`).
4. For a missing name: **leave it blank** ("A friend"), **ask once** after sign-in, or **ask on Profile** whenever the person likes.

## Decision
### 1. Native iOS only (SIWA-1)
The button shows only when `Platform.OS === 'ios'`, the build has the entitlement (`extra.appleSignIn` isn't `false`, §5), and `AppleAuthentication.isAvailableAsync()` is true (`appleSignInAvailable` in `lib/appleSignIn.ts`). Web and Android keep Google alone. Guideline 4.8 is about the iOS app; option 2 adds a rotating secret and a redirect flow for no review benefit.

### 2. The nonce, and who checks what
`signInWithApple` (`lib/appleSignIn.ts`) makes 32 random bytes (hex) as the **raw nonce**, and passes **SHA-256(raw)** to Apple. Apple puts that hash in the token. Supabase gets the token and the **raw** nonce, hashes it itself and compares, and also checks Apple's signature and that the token's audience is in its Apple Client IDs (`com.yashs3090.splitit`). So a token stolen from another app or another attempt can't be replayed. All of it is injected (Apple, crypto, auth, the name write), like `lib/oauth.ts`, so it is unit-tested without a device.

Every ending is defined: closing Apple's sheet (`ERR_REQUEST_CANCELED`) is **silent**; any other Apple error, a missing token or a server error shows fixed copy (Apple's and the server's text are never shown); success hands over to the auth listener and the root layout's resume effect, the only place that navigates after sign-in.

**A late answer** (SIWA-14). Past 15 seconds the outcome is unknown, not failed: the screen says so and keeps the Apple button off, and the original request is kept. If it later succeeds, Apple's name (sent only this once) is still saved and the message clears; a second Apple try while it runs is refused without opening Apple's sheet.

**The resume runs once per user** (SIWA-15). The name write's `updateUser` makes Supabase emit `USER_UPDATED` with a new session object. The resume effect used to re-run on any new session object, so while still on the sign-in screen it could run a second time, find the invite already taken and send the person Home instead of to the invite. It now re-runs on the user id only.

### 3. The name: write it once, otherwise ask once (SIWA-4 to SIWA-6)
- **First sign-in with a name:** right after the session exists, the app writes it to the account's metadata (`updateUser({ data: { full_name } })`) and to `profiles.display_name` **only where it is still null** (one `UPDATE ... WHERE display_name IS NULL`), so an existing name is never overwritten. The name step's status is told about the write before it starts (`rememberDisplayNameWrite`), so the step never flashes up while the name is being saved.
- **No name** (hidden, or a write that failed): the (app) layout shows **"What should friends call you?"** in place of the app, before "Choose your username" ([ADR 0026](0026-usernames.md)). Same pattern as the username step (not a route; Sign out is there), but it is an **offer**: "Skip for now" goes on with no name (bills show "A friend"), remembered per user on the device, and Profile keeps an opt-in **"Add your name"** field (SIWA-13, SIWA-16). App Review guideline 4 rejects apps that *require* a name after Sign in with Apple. It applies to any account whose `display_name` is null, not just Apple ones.
- A **failed read** of the name doesn't block the app (unlike the username check): the name only decides "A friend" versus a name, so the person goes on and the step asks on the next launch.
- **No migration.** Owners already have `update (display_name)` on their own row (`20261119055012_init_profiles.sql`), and the 1–50 character rule is checked the same way in `lib/displayName.ts` (code points, like Postgres `char_length`).

### 4. Apple's own button, equal or more prominent (SIWA-2)
Apple's Human Interface Guidelines require the official look, so the screen uses `AppleAuthenticationButton` (type CONTINUE, "Continue with Apple", matching "Continue with Google"; black in light mode and white in dark mode), **above** Google, the same 44-pt height and full width, with pill corners matching Google's. While one sign-in is open the other button is off, and repeat taps are ignored with a ref (lesson 2026-11-27). The Apple button can't be restyled, so while blocked its wrapper dims it, blocks touches and reports it disabled; "Signing in…" shows in a polite live region while Apple's sheet is open.

### 5. The entitlement: on by default, with an opt-out (SIWA-7)
`ios.usesAppleSignIn: true` and the `expo-apple-authentication` config plugin in `app.json` add `com.apple.developer.applesignin` at prebuild. A free Personal Team can't sign that capability, so `APPLE_PERSONAL_TEAM=1` at native build time makes `app.config.ts` (`lib/appleSignInConfig.ts`) take out both and the entitlement and set `extra.appleSignIn = false`, which hides the button. Default on, because a release build quietly missing the entitlement would break Apple sign-in for everyone. `__tests__/appConfig.test.ts` checks both paths.

## Consequences
- The hosted project needs the Apple provider enabled with Client ID `com.yashs3090.splitit`, and the App ID needs the capability (setup guide §1–2). Locally the client ID is written in `supabase/config.toml` (not a secret), so the stack starts with nothing added to `supabase/.env`.
- **Account deletion must revoke Apple tokens.** Apple requires apps with Sign in with Apple to revoke the user's tokens through its REST API when the account is deleted. That needs a .p8 key, so it must run server-side (a Supabase Edge Function). Account deletion isn't built; it's in `docs/before-production.md`.
- **Review risk, reduced:** Apple rejects apps that require a name after Sign in with Apple. We never ask people who shared their name, and the step is skippable for the rest; the review notes say so.
- Apple accounts get a provisional username built from no name (`user` plus a number) and pick their own on the username step.
- Packages: `expo-apple-authentication` ~57.0.2 and `expo-crypto` ~57.0.4 (Expo SDK 57 modules, added with `npx expo install`).

See also: [auth and deep links](../concepts/auth-and-deep-links.md), [ADR 0008](0008-google-only-sign-in.md), [ADR 0026](0026-usernames.md).
