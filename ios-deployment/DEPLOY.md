# Deploying SplitIt

Three parts, always in this order: **database → web → iPhone app**. The app and the website both expect the database to already have the latest changes (migrations). An app build that's newer than the database fails to load groups and the feed.

Values marked `<…>` are yours. **Never paste a secret into a file in this repo.** The repo is public on GitHub. Secrets go only into the Supabase dashboard, the Vercel dashboard, EAS, or your local `supabase/.env` (which is gitignored).

---

## 0. Before every release
- [ ] `npm test -- --maxWorkers=4` and `npm run typecheck` are green.
- [ ] `git status` is clean, and the release is merged to `main` through a pull request.
- [ ] Read the new items in `docs/before-production.md`. If the release changes what data leaves the phone, update the **App Privacy** answers in App Store Connect first (see `04-app-privacy-and-compliance.md`).

## 1. Database: the hosted Supabase project
Run from the repo root:
```
npx supabase link --project-ref <your-project-ref>   # once per machine
npx supabase migration list --linked                  # what's applied vs. pending
npx supabase db push --dry-run                        # preview the pending migrations
npx supabase db push                                  # apply them
```
- **Backup first** (recommended): `npx supabase db dump --remote -f ~/splitit-backups/schema-<date>.sql` and `npx supabase db dump --remote --data-only -f ~/splitit-backups/data-<date>.sql`. Keep backups **outside** the repo; they contain users' data.
- **Never** run `supabase db reset` against the hosted project.

**One-time dashboard settings** (Supabase → Authentication):
- **Providers → Google:** turn it on and paste the Google OAuth **Client ID** and **Client secret**. These live only in the dashboard, never in the repo.
- **URL Configuration:**
  - **Site URL:** your web address, e.g. `https://splitit-app-kappa.vercel.app`.
  - **Redirect URLs:** that address, `<web>/**` and `splitit://**`.
- **Google Cloud console:** set the OAuth consent screen to **In production** (it's in *Testing* until then, which only lets listed test users sign in). The authorized redirect URI is `https://<project-ref>.supabase.co/auth/v1/callback`.

## 2. Web: Vercel
The build settings are already in `vercel.json` (install `npm ci`, build `npm run export:web`, output `dist`).

**Environment variables** (Vercel → Project → Settings → Environment Variables → Production):

| Name | Value |
|---|---|
| `EXPO_PUBLIC_SUPABASE_URL` | `https://<project-ref>.supabase.co` |
| `EXPO_PUBLIC_SUPABASE_ANON_KEY` | the **publishable** key (`sb_publishable_…`). Never the secret or service-role key. |
| `EXPO_PUBLIC_WEB_URL` | `https://splitit-app-kappa.vercel.app` (or your domain) |
| `EXPO_PUBLIC_IOS_APP_STORE_URL` | `https://apps.apple.com/app/id6840330356`. Add it **after the app is live**; it turns on the "Get the app" banner. |

These are baked in at build time, so **redeploy after any change**.

**Deploy:**
- Merging to `main` deploys automatically if the Vercel project is connected to GitHub.
- Otherwise: `vercel deploy --prod`, or use the dashboard's Redeploy.

**Check after deploying:**
- [ ] Leak check: build locally with the same values (`npm run export:web`), then run `grep -rE "service_role|sb_secret_" dist/`. It must print nothing. One `cdn.jsdelivr.net` match in the `webOcrEngine-*` chunk is expected.
- [ ] Open the site on a phone, sign in with Google, open a bill link, and claim an item.

## 3. iPhone app: EAS and App Store Connect
`eas.json` has a `production` profile that auto-increments the build number, and `submit.production.ios.ascAppId = 6840330356` is already set.

**Environment variables for the app** (EAS → Project → Environment variables → **production**; the same three as Vercel):
```
eas env:create --environment production --name EXPO_PUBLIC_SUPABASE_URL --value https://<project-ref>.supabase.co --visibility plaintext
eas env:create --environment production --name EXPO_PUBLIC_SUPABASE_ANON_KEY --value <sb_publishable_…> --visibility plaintext
eas env:create --environment production --name EXPO_PUBLIC_WEB_URL --value https://splitit-app-kappa.vercel.app --visibility plaintext
```
They're public values (they ship inside the app), so "plaintext" is fine. **Never** add a secret key as an `EXPO_PUBLIC_` variable.

**Build and send to Apple:**
```
eas build -p ios --profile production      # builds in the cloud; signing is handled by EAS
eas submit -p ios --profile production     # uploads that build to App Store Connect
```

**Then in App Store Connect:**
1. Wait for the build to finish processing (you get an email, usually 10–30 min).
2. **TestFlight:** install it on your iPhone and try it: sign in, scan, share, claim, pay link, groups.
3. **Distribution → iOS App → (version):** choose the build under **Build**.
4. Check the listing, screenshots and privacy answers (everything is in this folder).
5. **Add for Review → Submit.** Choose **Manually release** so you control when it goes live.

**For each new version:**
- Bump `version` in `app.json`, e.g. 1.0.0 → 1.0.1.
- Create the new version in App Store Connect, and fill in **What's New**.
- Then repeat this section.

### 3b. Or: build and upload from Xcode (no EAS)
Full step-by-step guide, with fixes for common problems: **`XCODE-RELEASE.md`**. The short version:
1. **Version:** in `app.json`, set `expo.version` (e.g. `1.0.1`). Keep it the same if the previous build of this version was rejected and you're resubmitting a fix.
2. **Production values:** your local `.env` must have the production `EXPO_PUBLIC_SUPABASE_URL`, the publishable key and `EXPO_PUBLIC_WEB_URL`. They're baked in at build time.
3. **Regenerate and open:**
   ```
   npx expo prebuild -p ios --clean
   open ios/SplitIt.xcworkspace
   ```
   Don't set `APPLE_PERSONAL_TEAM`; it hides Sign in with Apple.
4. **In Xcode** (target **SplitIt**):
   - **Signing & Capabilities:** your **paid** team, with automatic signing on. "Sign In with Apple" should be listed.
   - **General:** set **Version** to match `app.json`, and **Build** higher than every upload so far (3, 4, …).
5. **Archive:** choose the device **Any iOS Device (arm64)**, then **Product → Archive**.
6. **Upload:** in the Organizer, **Validate App**, then **Distribute App → App Store Connect → Upload**. Encryption: exempt.
7. **App Store Connect:**
   - wait for processing, then test in **TestFlight**;
   - in the version's **Build** section, pick the new build;
   - fill in **What's New** (for versions after 1.0);
   - **Add for Review → Submit**.

## 4. Android (later)
- **One-time:**
  - create a Google Play Console account ($25);
  - create the app, package `com.yashs3090.splitit` (permanent);
  - fill in Data safety. It mirrors the App Privacy answers.
- **Build:** `eas build -p android --profile production`, then `eas submit -p android --profile production` (add a `submit.production.android` entry with the service-account key path; keep that JSON key **outside** the repo).
- **After it's live:** set `EXPO_PUBLIC_ANDROID_PLAY_STORE_URL` on Vercel and redeploy.

## 5. If something goes wrong
- **Web:** Vercel → Deployments → pick the last good one → **Promote to Production** (instant rollback).
- **iPhone:** you can't pull a build back from people's phones. Fix it and submit a new version. You can use "Remove from sale" in Pricing and Availability if it's serious.
- **Database:**
  - migrations only go forward, so write a new migration that undoes the change;
  - only in an emergency, restore from the backup from step 1, or from Supabase's daily backups on paid plans.
