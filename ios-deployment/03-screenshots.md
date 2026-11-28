# Screenshots

## What Apple accepts here
- The upload box on your page: **iPhone 6.1" / 6.3"** at 1179 × 2556 or 1206 × 2622 (portrait), PNG or JPEG.
- The 6.9" size (1260 × 2736 portrait, iPhone 16/17 Pro Max) is the one Apple scales down from. If you upload 6.9" shots, they cover every smaller iPhone.
- 1 to 10 screenshots. Use **6**. The first 3 show in search results, so they carry the most weight.
- No iPad shots, because the app is iPhone-only.
- They must show the app in use. Splash or login screens alone are rejected under 2.3.3.

## How to take them
1. Run the app on your iPhone or the iOS Simulator (Xcode → Open Developer Tool → Simulator → iPhone 17 Pro Max).
2. Sign in with the demo account, then switch to dark mode (Profile → Appearance → Dark). Make one realistic bill, e.g. "Taco Night" with 6 items, tax and tip, and 3 friends who've claimed items, plus one group like "Lisbon trip".
3. Simulator: **⌘S** saves a full-size PNG. iPhone: side button + volume up.
4. Optional: add a caption band in Figma, Canva or Keynote. Captions roughly double how well screenshots convert, according to the `aso` skill's benchmarks. Keep the app UI large: at least 70% of the frame.

## The 6 shots, in order (setup → value → proof)

| # | Screen to capture | Caption (2–5 words) | Sub-caption (optional) |
|---|---|---|---|
| 1 | Bill screen after a scan, items listed, a few claimed, with your total at the bottom | **Snap. Tap. Settled.** | Everyone claims what they had |
| 2 | The scan screen with a receipt being read (or the item list right after a scan) | **Scan any receipt** | Read on your phone in seconds |
| 3 | A shared item split between two people, showing each share | **Share a dish fairly** | Tax and tip split by what you ordered |
| 4 | The invite: "Invite friends" or the QR code popup | **Invite with a link or QR** | Friends join from the table |
| 5 | Settle up with "Pay $X back" (Venmo) | **Pay back in one tap** | Opens Venmo with the amount filled in |
| 6 | A group with balances and "suggested payments" | **Trips and roommates too** | One balance for every receipt |

Keep caption 1 matching the subtitle ("Snap a receipt, everyone taps"), so the listing tells one story.

Before using caption 2's "in seconds", time a real scan on your phone. If it's slower, use "Read right on your phone".

## Dark mode (your choice, 2026-11-28)
Take all 6 in **dark mode**:
- set Profile → Appearance → **Dark**, or set the Simulator/iPhone to Dark;
- use dark for every shot, never a mix of light and dark.

To make dark screenshots work on the App Store's light pages:
- **Caption band:** use a dark background close to the app's dark screen colour, with white caption text. The shot then reads as one dark tile instead of a black hole on a white page.
- **Check the colours:** the light amber, green and orange markers and tints are designed for dark mode too, so they show well. Still check the dispute orange and the claim tint on the device before you capture.
- **Test the other look later:** with Product Page Optimization, you can try a light set against this dark one once you have traffic.

## App preview video (optional, later)
15–30 seconds, recorded on the device: scan → claim → total → pay. It autoplays muted, so add the captions on screen.

## Generated drafts (2026-11-29), in `screenshots/`
These were made from the web app on :8081 in dark mode, at 1260 × 2736 (6.9" iPhone), with sample people (Jordan Lee viewing, Maya Chen, Sam Patel, Ana Ruiz). The sample data was deleted afterwards. The captions follow the plan above.

| File | Use |
|---|---|
| `01-bill.png` | Shot 1: "Everyone taps what they had" |
| `02-scan.png` | Shot 2: "Scan any receipt" (the choice screen; ideally swap for a real scan result taken on your phone) |
| `03-qr.png` | Shot 3: "Invite with a QR code" (the link text reads splitit-app-kappa.vercel.app) |
| `04-settle.png` | Shot 4: "Pay back in one tap" |
| `05-group.png` | Shot 5: "Trips and roommates too" |
| `06-activity.png` | Shot 6: "Always know what changed" |
| `header-3840x1646.png` | The "Header and Search Results" asset |
| `raw/` | Uncaptioned captures, plus Home (`7-home.png`) |

Apple asks for screenshots that show the real app. These come from the web build, which looks nearly identical. For the final upload, retake them on your iPhone in dark mode with the same data and screens, then drop them into the same caption layout. The script that made them is in this session's scratchpad (`shotgen/compose.mjs`).

**Spotted while capturing:** on a narrow screen, the bill screen's top-right "Activity" link touches the right edge (see `raw/1-bill.png`). It needs a small layout fix before you take the final shots.
