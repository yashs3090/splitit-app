# App Review Information

## ⚠️ Two rejection risks to fix before you press "Add for Review"

**1. Sign in with Apple (App Review Guideline 4.8).**
- SplitIt's only sign-in is Google (`supabase/config.toml`: Google on, Apple off).
- Apple requires apps that use a third-party login like Google to also offer a login option that:
  - asks only for name and email;
  - lets people hide their email;
  - doesn't track them for ads.

  Sign in with Apple meets all three.
- Without it, expect a 4.8 rejection.
- **The fix:**
  - turn on `[auth.external.apple]` in Supabase;
  - add `expo-apple-authentication`;
  - show an "Sign in with Apple" button above Google on the sign-in screen.

  It needs a development build and your Apple Developer account. I can plan and build it.

**2. In-app account deletion (Guideline 5.1.1(v)).**
- Apps that let people create an account must let them start deleting it inside the app. A "contact us" link isn't enough.
- This isn't built yet. It's already the top item in `docs/before-production.md`.
- It's also harder than usual: group membership currently blocks account deletion (the GR-26 item).
- Expect a rejection without it. It needs a small spec of its own: what happens to your bills, groups and the payments others marked to you.

## Sign-In Information

Tick **Sign-in required.**

- The reviewer needs a real account. Since SplitIt signs in with Google, create a **separate Google account just for App Review**:
  - e.g. `splitit.appreview@gmail.com`;
  - turn off 2-step verification on it, so the reviewer isn't blocked by a code;
  - don't use your own account.
- If you add Sign in with Apple, still give the Google test account. Reviewers use what you give them.
- **User name:** the test Gmail address.
- **Password:** its password.

**Before you submit, sign in once with that account** on your phone:
- choose its username, so the reviewer isn't stopped by the "Choose your username" step;
- create one sample bill with a few items, so the reviewer sees real content straight away.

## Contact Information

| Field | Value |
|---|---|
| First name | Yash |
| Last name | Saraiya |
| Phone number | your phone, with country code (e.g. +1 …) |
| Email | an address you check daily (Apple writes here if something's unclear) |

## Notes (paste this, then edit the bracketed parts)

```
Thanks for reviewing SplitIt.

WHAT IT DOES
SplitIt splits a restaurant receipt between friends. The person who paid scans the receipt (or types the items), shares a link, and each friend signs in and taps the items they ordered. Tax and tip are shared by what each person ordered. Groups collect several receipts and costs (for a trip) and show one balance per person.

SIGNING IN
Use the test account in Sign-In Information. [If you added Sign in with Apple: You can also use Sign in with Apple.]

HOW TO TRY IT
1. Tap the + button at the bottom. Choose "Scan receipt" to photograph any receipt, or "Enter items" to type a few items and a total.
2. On the bill, use "Invite friends" for the link, or "Show QR code". A second account can join with it, but you can also claim items yourself to see the totals.
3. Tap an item to claim it. Your share, including tax and tip, appears at the bottom.
4. "Settle up" shows who owes whom. The pay button (e.g. "Pay $12.40 back") opens the Venmo app (or venmo.com) with the amount filled in. SplitIt never moves money itself; payments happen in Venmo, and people mark them as paid in SplitIt.
5. The Groups tab lets you create a group for several receipts. The Activity tab lists changes on your bills and groups.

PERMISSIONS
• Camera / Photos: only to read a receipt. The text is recognised on the device; the photo is not uploaded.
• Contacts (optional): only to pick a friend to text an invite link to. Contacts are not uploaded.
• Notifications (optional): local reminders on this device after you open Venmo to pay, asking whether the payment went through.

ACCOUNT DELETION
[Profile → Delete account]   ← add once built (Guideline 5.1.1(v))

The demo account already has a sample bill: "[name of the sample bill]".
```

Check two lines in the notes against the build before you submit:
- **Contacts:** confirm `components/ContactInvite.tsx` never sends contacts to the server. It reads them to pick a number and opens the SMS app.
- **Notifications:** the app has no push entitlement (the `withoutPushEntitlement` plugin), so "local reminders" is accurate. Confirm that's still what it does.

## Attachment
Optional. A 30–60 second screen recording of scan → share → claim → settle helps the reviewer a lot, and it's the most common way to avoid "we couldn't find the feature" rejections.

## Chinese permits note
Leave it empty. SplitIt has no news, religious, book or magazine content.
