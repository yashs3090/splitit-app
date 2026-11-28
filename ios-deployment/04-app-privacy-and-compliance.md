# App Privacy (privacy "nutrition label") and the other compliance answers

## App Privacy → Data collection
Answer **"Yes, we collect data from this app."** In Apple's terms, "collect" means data that leaves the phone and is kept on our server (Supabase).

| Apple data type | Collected? | What it is in SplitIt | Linked to the user? | Used for tracking? | Purpose |
|---|---|---|---|---|---|
| Contact Info → **Name** | Yes | Display name from Google sign-in, shown to people on your bills and groups | Yes | No | App Functionality |
| Contact Info → Phone Number | **No** | No phone numbers are stored, phone sign-in is off, and contact numbers stay on the phone | | | |
| Contact Info → **Email Address** | Yes | Google account email, used for sign-in (never shown to other users) | Yes | No | App Functionality |
| Contact Info → **Other User Contact Info** | Yes | Your Venmo username, which you choose to add so friends can pay you | Yes | No | App Functionality |
| Identifiers → **User ID** | Yes | Your account id and SplitIt username | Yes | No | App Functionality |
| User Content → **Other User Content** | Yes | Bills, item names and prices, claims, groups, expenses, payment marks | Yes | No | App Functionality |
| Usage Data → **Product Interaction** | Yes | When you last opened each bill, so the app can mark new changes (kept only for you) | Yes | No | App Functionality |
| Financial Info → Payment Info, Credit Info | **No** | Payments happen in Venmo or in cash. SplitIt never sees card, bank or credit details | | | |
| Financial Info → **Other Financial Info** | Yes | Balances and debts between friends (who owes whom, how much), and payments marked as sent or received | Yes | No | App Functionality |
| Purchases → **Purchase History** | Yes | Itemized receipts: what each person ordered and its price | Yes | No | App Functionality |
| Photos or Videos | **No** | Receipt photos are read on the phone and never uploaded | | | |
| Contacts | **No** | Read on the phone only to text an invite, never uploaded. Verify in `components/ContactInvite.tsx`. | | | |
| Location, Health, Browsing / Search History, Sensitive Info | **No** | | | | |
| Diagnostics (crash data, performance) | **No** | There's no crash reporting or analytics SDK today. Change this if you add one, such as Sentry. | | | |

## When these answers must change (update App Store Connect in the same release)
| If a future version… | Then tick / change |
|---|---|
| uploads receipt photos (saved with the bill, or a server-side AI reads them) | **Photos or Videos** |
| adds phone sign-in, or stores phone numbers | **Phone Number** |
| matches or uploads contacts ("find friends") | **Contacts** |
| adds crash reporting or analytics (e.g. Sentry, PostHog, Firebase) | **Diagnostics**, and probably **Usage Data** |
| adds ads or advertising IDs | **Tracking: Yes**, plus the App Tracking Transparency prompt |
| uses location (e.g. tagging a restaurant) | **Location** |
| adds new profile fields (photo, birthday…) | the matching category |

Also update the privacy policy and any listing line that the change makes untrue.

**Tracking:** answer **No**. There are no ads, no ad identifiers and no data brokers. You don't need an App Tracking Transparency prompt.

**Privacy Policy URL** (required): see `05-support-and-privacy-pages.md`.

## App Information page

| Question | Answer |
|---|---|
| Primary category | **Finance** |
| Secondary category | **Food & Drink** |
| Content rights ("third-party content?") | **No**: a Venmo link isn't content |
| Age rating questionnaire | Answer **None / No** to everything: no violence, gambling, mature themes, unrestricted web access or contests. The result should be **4+**. Bills are only shared with people you invite. If Apple asks whether users can share content with others, the honest answer is yes, privately, with invited people only. |
| China: security assessment | **No** |
| China: AIGC services | **No** |
| Encryption | Standard encryption only (HTTPS and the keychain), which is exempt. Add `ITSAppUsesNonExemptEncryption: false` to `app.json` to skip this question on every upload. |

## Pricing and Availability

| Question | Answer |
|---|---|
| Price | **Free** (USD 0.00) |
| Availability | Start with the **United States**. SplitIt formats money in USD, and Venmo is US-only. Add more countries once you support other currencies. |
| Tax category | **App Store software**, with **"Core functionality requires a server"** ticked |
| EULA | **Apple's standard EULA** |

## App Accessibility (the new section)
Only tick features you've checked in the real app. Based on what the code supports today:
- **VoiceOver:** yes. Every control has an accessibility label, and screen-reader text is tested.
- **Larger Text (Dynamic Type):** yes. Text scales, and layouts are tested at large sizes.
- **Dark Interface:** yes (the Appearance setting).
- **Sufficient Contrast:** yes. Colours are checked to WCAG AA (4.5:1).
- **Reduced Motion:** yes, since the app barely animates. Check on the device before you tick it.
- **Voice Control:** only if you've tested it.
- **Captions, Audio Descriptions:** not applicable, as there's no video.
