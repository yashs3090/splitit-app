# Support page and privacy policy (drafts to host)

Apple needs two public URLs: a **Support URL** and a **Privacy Policy URL**.
- **Simplest:** add two routes to the web app, already on Vercel at `splitit-app-kappa.vercel.app`: `/support` and `/privacy`. Use the text below. I can build them as real routes in `app/` if you want.
- **Or** host them anywhere you control: a GitHub Pages site, or a Notion page set to public.

Replace `[support email]` with an address you check.

---

## /support

```
SplitIt support

Need help splitting a bill? Email [support email] and we'll get back to you within two business days.

Common questions

How do friends join a bill?
Open the bill, tap "Invite friends" to share a link, or "Show QR code" for people at the table. They sign in and tap the items they had.

How are tax and tip split?
By default, each person pays tax and tip in proportion to what they ordered. The person who scanned the bill can switch it to an even split. Shares always add up to the bill total, to the cent.

Does SplitIt move money?
No. SplitIt opens Venmo with the amount filled in. You pay inside Venmo, then mark it as paid in SplitIt.

Someone added me to a bill I wasn't at.
On a group bill, tap "I wasn't part of this" and it stops reminding you. On a regular bill, you can leave it from the bill screen.

How do I delete my account?
[Profile → Delete account, once built.] Until then, email [support email] from your sign-in address and we'll delete it.
```

---

## /privacy

**This is a starting draft, not legal advice. Have it reviewed before launch,** especially if you open to the EU or UK (GDPR) or California (CCPA).

```
SplitIt Privacy Policy
Last updated: [date]

SplitIt ("we") helps friends split bills. This policy explains what we collect and why.

What we collect
• Account details from Google sign-in: your name and email address. Your name is shown to people on bills and groups you share; your email is not.
• Your SplitIt username, and your Venmo username if you add it, so friends on your bills can pay you.
• What you put into the app: bills, items, prices, who claimed what, groups, shared costs, and payments you mark as sent or received.
• When you last opened each bill, so we can show you what changed. Only you can see this.

What we don't collect
• Receipt photos. Receipts are read on your phone; the photo is never uploaded.
• Your contacts. If you choose a contact to invite, we only use it on your phone to open a text message.
• Card or bank details. SplitIt never holds or moves money. Payments happen in Venmo or other apps, under their own privacy policies.
• We don't use advertising, ad identifiers, or third-party tracking, and we don't sell your data.

Who can see your data
• Bills and groups are visible only to the people on them.
• Our service providers process data for us: Supabase (database and sign-in) and Vercel (the web app). [Add any others, e.g. crash reporting, if you add them.]

How long we keep it
We keep your data while your account exists. When you delete your account, we delete your profile and the bills you host. [Describe what happens to shared bills and groups once account deletion is built.]

Your choices
You can edit your Venmo username in Profile, leave bills and groups, and delete your account [in Profile → Delete account]. To ask for a copy of your data or for deletion, email [support email].

Children
SplitIt isn't directed to children under 13, and we don't knowingly collect their data.

Changes
If we change this policy, we'll update the date above and, for big changes, tell you in the app.

Contact
[support email]
```
