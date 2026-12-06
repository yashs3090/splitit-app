# iOS deployment: App Store Connect answers

Everything needed to fill in SplitIt's App Store Connect pages (2026-11-28).

Written with Corey Haines' marketing skills (https://github.com/coreyhaines31/marketingskills, https://marketing-skills.com), MIT licence: `aso`, `copywriting`, `product-marketing` and `launch`. They're copied into `.claude/skills/` (markdown only, no scripts) and were used as guides. Store limits come from the `aso` skill's Apple specs reference.

| File | What it covers |
|---|---|
| `01-app-store-listing.md` | Version 1.0 page: subtitle, promotional text, description, keywords, URLs, copyright, release choice |
| `02-app-review-information.md` | Sign-in info, contact info, reviewer notes, and **two rejection risks** |
| `03-screenshots.md` | Sizes, the 6 shots and their captions, how to capture them |
| `04-app-privacy-and-compliance.md` | Privacy label answers, age rating, categories, encryption, pricing, availability, accessibility |
| `05-support-and-privacy-pages.md` | Drafts for the required Support URL and Privacy Policy URL |
| `06-limits-check.txt` | Character and byte counts against Apple's limits (all OK) |
| `DEPLOY.md` | Step-by-step deployment: hosted database, then web (Vercel), then the iPhone app (EAS and App Store Connect), plus rollback |
| `VERSIONING.md` | Version vs build number, where they're set (`app.json`), and the steps for every upload |
| `XCODE-RELEASE.md` | Releasing a new version from Xcode: prebuild, sign, archive, upload, TestFlight, new App Store version, submit |
| `product-marketing.md` | Positioning and voice that the marketing skills read |

## Already answered (earlier in setup)

| Question | Answer |
|---|---|
| Name | SplitIt: Scan & Split Bills |
| Bundle ID | com.yashs3090.splitit (permanent) |
| SKU | splitit-ios |
| User access | Full Access |
| China security assessment / AIGC | No / No |
| Third-party content | No |
| EULA | Apple's standard |
| Tax category | App Store software, with "requires a server" ticked |
| Category | Finance (primary), Food & Drink (secondary) |

## Before you press "Add for Review"
1. **Fix the two rejection risks** (`02-app-review-information.md`):
   - Sign in with Apple (guideline 4.8);
   - in-app account deletion (guideline 5.1.1(v)).
2. **Publish `/support` and `/privacy`,** and paste both URLs.
3. **Set up the review account:**
   - create the dedicated Google account for review, with 2-step verification off;
   - sign in once and choose its username;
   - add a sample bill.
4. **Fill in the listing:**
   - take the 6 screenshots;
   - paste the listing text, re-checking each claim against the build.
5. **Production backend:**
   - the hosted Supabase project has every migration (pushed 2026-11-28);
   - point the production build's `EXPO_PUBLIC_SUPABASE_URL` and anon key at it;
   - set the Google OAuth consent screen to "In production" (`docs/before-production.md`).
6. **Build and submit:**
   - optionally add `ITSAppUsesNonExemptEncryption: false` to `app.json`;
   - build and upload: `eas build -p ios --profile production`, then `eas submit -p ios`;
   - select the build on the version page.
7. **Fill in App Privacy and Accessibility** from `04-…`.
8. **Choose "Manually release this version"**, then Add for Review.
