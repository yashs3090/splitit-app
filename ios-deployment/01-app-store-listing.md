# App Store listing: "iOS App Version 1.0" page

Copy-paste values for App Store Connect → SplitIt: Scan & Split Bills → Distribution → iOS App → 1.0 Prepare for Submission.

Written with the `aso` and `copywriting` skills (Corey Haines' marketingskills, in `.claude/skills/`). Character counts are checked against Apple's limits in `06-limits-check.txt`.

Rules followed (from the `aso` skill's Apple specs and App Review 2.3.x):
- **Name, subtitle and keywords are indexed for search; description and promotional text are not.** So keywords go in the indexed fields, and the description is written to convince a person.
- **No word is repeated across name, subtitle and keywords.** Apple already combines them, so a repeat wastes characters.
- **No other brands in keywords** (2.3.7 rejects trademarks and competitor names). Venmo is named in the description only, where it describes a real feature.
- **No "#1", "best", "instantly" or other claims we can't prove** (2.3.1).

---

## App name (already set)
`SplitIt: Scan & Split Bills` (27 / 30)

## Subtitle (App Information page, 30 max)

**Chosen (2026-11-29):** `No more doing math at dinner` (28 / 30)

The tagline `Scan the receipt. Claim your items. Split the bill.` goes on the header and the search-results image. It isn't used as the subtitle, because the name already says "Scan & Split".

Other options:
- `Receipts split by what you ate` (30 / 30)
- `Itemized tabs with friends` (26 / 30)

Why the recommended one: the name already says "scan & split". The subtitle should say how it works and why it's different. Each person taps their own items, instead of the payer typing everything in.

## Promotional text (170 max, change any time without a new build)

```
Snap the receipt, share a link, and everyone taps what they had. Tax and tip split by what each person ordered, and paying back is one tap to Venmo.
```

## Description (4,000 max, plain text, not indexed): 3,173 characters

```
Snap the receipt. Everyone taps what they had. Done.

SplitIt is for the friend who always ends up paying the whole bill. Scan the receipt, share a link, and let everyone claim their own items. SplitIt works out each person's share of tax, tip and fees, so nobody pays for the steak they didn't eat, and paying back is one tap to Venmo.

SCAN OR TYPE THE RECEIPT
• Point your camera at the receipt and SplitIt turns it into a list of items with prices.
• The receipt is read right on your phone. The photo is never uploaded.
• No receipt? Type the items in by hand.
• Fix anything before you share: rename an item, change a price, add tax, tip or a discount.

SHARE AT THE TABLE
• Send an invite link, or show a QR code that friends scan from across the table.
• Pick someone from your contacts to text the link.
• Friends sign in and see the same bill, live, as others claim.

EVERYONE CLAIMS THEIR OWN
• Tap the items you had. Your total updates as you go.
• Shared the nachos? Claim a share and the cost divides between everyone who had some.
• Discounts and coupons can be claimed too, so the person who used them gets the savings.
• Totals always add up to the bill, to the cent.

FAIR TAX AND TIP
• By default, tax, tip and fees are split by what each person ordered. A salad pays less tip than a steak.
• Prefer to split them evenly? The person who scanned the bill can switch with one tap.
• With an even split, totals stay hidden until every item is claimed, so nobody sees a number that's about to change.

PAY BACK IN ONE TAP
• See exactly what you owe and who to pay.
• Tap to open Venmo with the amount and a note already filled in.
• Paid in cash or another way? Mark it paid, and the person you paid sees it.
• Didn't get the money? Say so, and the bill goes back to "still owes".
• More than one person paid? SplitIt shows who should pay whom.

GROUPS FOR TRIPS AND HOUSES
• Put every receipt and shared cost from a trip in one group: dinners, the cab, the Airbnb, groceries.
• Add costs that don't have a receipt, split equally or by exact amounts.
• SplitIt keeps one running balance per person and suggests the fewest payments to settle everyone up.
• A receipt only counts once every item is claimed, so balances are never based on guesses.
• Weren't at one of the dinners? Tap "I wasn't part of this" and it stops reminding you.
• Anyone in the group can assign leftover items, so one forgetful friend doesn't hold everything up.
• When everyone's settled, you can delete the group.

ALWAYS KNOW WHAT CHANGED
• The Activity tab shows what's new: who added you to a bill, who marked a payment to you, new costs in your groups, and when an edit changes your share.
• Filter by money or groups.
• Badges on the tabs show bills that still need you and anything new in your groups.

YOUR MONEY STAYS WITH YOU
SplitIt never holds or moves money. Payments happen in the app you already use. Only the people on a bill or in a group can see it, and we don't show ads or sell your data.

DESIGNED FOR THE TABLE
• Big tap targets for one-handed use, in dim restaurants.
• Light and dark mode.
• Works with VoiceOver and larger text sizes.

SplitIt is free to use.
```

Before you paste it, check each line still matches the build you submit (App Review 2.3.1 rejects features the build doesn't have):
- [ ] **QR code invite:** in this build.
- [ ] **Dark mode / Appearance setting:** in this build (from session 96).
- [ ] **"free to use":** only true while there are no in-app purchases.
- [ ] **"Venmo":** SplitIt opens Venmo pay/request links. PayPal and Cash App aren't built, so they are not mentioned.

## Keywords (100 bytes max, commas, no spaces)

```
bill,check,restaurant,tip,tax,group,trip,friends,roommates,expense,share,owe,iou,itemized,calculator
```
(Let `06-limits-check.txt` confirm the byte count. Words already in the name and subtitle are left out: SplitIt, scan, split, bills, snap, receipt, everyone, taps.)

Why these:
- **bill / check / restaurant / tip / tax:** what people type when they search ("split check", "tip calculator").
- **group / trip / friends / roommates / dinner:** who and when.
- **expense / share / owe / iou / itemized:** expense-splitting searches.
- **Left out on purpose:** `venmo`, `splitwise` and `tricount` (trademarks, rejected under 2.3.7). Also the words already in the name.

## Support URL (required)
SplitIt has no public support page yet. Options:
- **Recommended:** add a small `/support` page to the web app on Vercel, e.g. `https://splitit-app-kappa.vercel.app/support`, using the text in `05-support-and-privacy-pages.md`.
- **Quick stopgap:** any page you control with a contact email. A `mailto:` link alone isn't accepted.

## Marketing URL (optional)
Leave blank for 1.0, or use the web app's home page once it has a landing section.

## Version
`1.0` (matches `expo.version` 1.0.0 in `app.json`).

## Copyright
`2026 Yash Saraiya`
(Your legal name or company name, no "©" symbol: Apple adds it.)

## Routing App Coverage File
Skip it. It's only for navigation apps that give directions.

## App Clip / iMessage App
Skip both. SplitIt has neither.

## Header asset (the new "Header and Search Results" section)
It's optional. Skip it for 1.0, and add one later once you have screenshots you like. Sizes are 5244 × 2950 or 3840 × 1646.

## App Previews and Screenshots
See `03-screenshots.md`. You need at least 1 and up to 10 for the iPhone size shown. iPad isn't needed, because the app is iPhone-only (`supportsTablet` isn't set in `app.json`).

## Build
Upload a build first (EAS: `eas build -p ios --profile production`, then `eas submit -p ios`), then pick it here.

The encryption question: SplitIt only uses standard HTTPS and the iOS keychain, which is exempt. To skip the question on every upload, add `"ITSAppUsesNonExemptEncryption": false` under `expo.ios.infoPlist` in `app.json`. That's a small code change I can make if you want.

## App Store Version Release
Choose **Manually release this version**. Approval can take a day or two, and manual release lets you check the live database, and send the web update, before people can download the app.
