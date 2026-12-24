# Radiant Day in the post-class email, and the after-purchase email

State on 2026-12-24 (block switched on that day). Decisions are Haidar's unless marked for Rafa. Facts about the code are in `src/handlers/radiantday.ts` and `src/handlers/followup.ts`. History is in `PLAN.md`.

Status key: **LIVE** runs now. **OFF** built but switched off. **DRAFT** exists in Klaviyo, not sending.

## 1. Why

The goal of the offer is to raise the average spend per guest (AoV). A guest who has just finished a class sees Radiant Day (3 classes, lunch, two workbooks and a pen, IDR 695k, Momence product `momence.com/m/999273`) inside the feedback email they already receive. This replaced the earlier idea of a separate offer email one day later.

## 2. Flowchart: from class to email to "shown"

```mermaid
flowchart TD
    A["Cron, every 30 min<br/>classes that ended 60 min to 3 h ago"] --> B["Each checked-in booking"]
    B --> C{"RADIANT_DAY_PROPS"}
    C -- "off" --> N["Send Class Follow-up Due<br/>no Radiant Day flag"]
    C -- "log or true" --> D{"Bought Radiant Day before?<br/>rdbought:memberId"}
    D -- "yes" --> N
    D -- "no" --> E{"Already shown?<br/>rdshown:memberId<br/>(unless repeat days set and aged)"}
    E -- "yes" --> N
    E -- "no" --> F{"Send pending?<br/>rdpending:hash(email) under 6 h"}
    F -- "yes" --> N
    F -- "no" --> G{"Mode"}
    G -- "log" --> L["Log the decision only<br/>send without the flag"]
    G -- "true" --> Y["Send Class Follow-up Due<br/>with show_radiant_day = true"]
    L --> N
    N --> K["Klaviyo flow SSy4dx<br/>re-entry 8 hours<br/>sends the one-tap email"]
    Y --> P["After a successful send:<br/>write rdpending for 3 days"]
    P --> K
    K --> R["Email has the Radiant Day block<br/>only if event.show_radiant_day"]
    R --> M["Next cron run reads Klaviyo<br/>Received Email events of flow SSy4dx"]
    M --> S["Email received: write rdshown:memberId<br/>(typo and bounced addresses never get marked)"]
    T["Payment event whose item name matches Radiant Day"] --> U["Write rdbought:memberId<br/>buyers are excluded from then on"]
```

Rules behind the chart:

- **Everyone sees the block once**, in the first post-class email after go-live (not "first-timers only").
- **Marked as shown only after Klaviyo reports the email received.** Reception sometimes enters wrong or typo addresses on purpose, so a send alone proves nothing.
- **Second chance after 60 days is built but OFF** (`RADIANT_DAY_REPEAT_DAYS="0"`): never again until there is a new brief.
- **Buyers are excluded.** No Radiant Day purchase appears in Klaviyo `Payment Succeeded` events since 2 Dec (1,818 events searched), so nothing needed seeding. The Worker records future buyers itself. Check Momence directly before reading much into that result: payments without a payer email are skipped.
- The Worker never subscribes anyone to marketing. Adding a guest to a list is not consent (D4).

## 3. The email

One template, one conditional: `{% if event.show_radiant_day %}`. Without the flag the email is the plain one-tap feedback email. With it, the block sits below the rating row (feedback first, Radiant Day second).

| Part | State |
|---|---|
| Subject "Two minutes: how was your class?", sender marketing@radiantlyalive.com, reply-to info@ | unchanged |
| One-tap rating row: "How do you feel after class?" (Drained to Radiant), five numbers linking to the signed feedback link plus `&r=N`; the form pre-selects the number and saves only on "Send my rating" | **LIVE** in flow `SSy4dx` since 2026-12-23 (Klaviyo copy `Y3TKpy` of draft `UPbLir`) |
| Design: logo header, Agrandir headline images with separate phone versions, 16 px phone padding, no full-width amber lines | **LIVE** |
| Radiant Day block: Plum banner (desktop with texture, larger phone version), four-part day, "Included" line, price image, solid Crimson button "See Radiant Day" (UTM `radiant-day-banner`, `radiant-day-block`) | **ON since 2026-12-24** (`RADIANT_DAY_PROPS="true"`, Worker version `0ef1c16e`; old copy, not Viva's v4). Inside a transactional email, which is the open consent issue |
| Flow re-entry | 8 hours (was 1 day), set by Haidar in the Klaviyo editor |
| Transactional status | rejected 2026-12-18, then **Accepted and on since 2026-12-23** (Haidar okayed it for the feedback email; API read-back `transactional: true`). Consent is D4 (Rafa, not yet told). **A promotional block must not sit inside a transactional email**, so the block stays off until this is decided: (1) a separate marketing email for the offer, (2) the feedback email back to marketing with the block inside, or (3) leave both, which is not recommended. |

## 4. Plan to go live (each step needs its own yes)

1. Azza reviews the block copy. Rafa approves the copy (Viva tagged him on 14 Dec).
2. Decide the preview text (proposed: "Tap one number to tell us how it was"; today it is the old one).
3. Haidar says yes to `RADIANT_DAY_PROPS="true"` and a deploy.
4. Claude checks the first send: `show_radiant_day` on the event, the Received Email event, and an `rdshown` mark.
5. One-week watch, then decide:
   - clicks on the Radiant Day links (`utm_content=radiant-day-banner` and `radiant-day-block`)
   - Radiant Day sales in Momence
   - feedback submissions (baseline 9 to 23 Dec: 1,016 sent, 870 delivered, 8.2% opened, 2.2% clicked, 16 submissions)
   - Gmail opens
6. Then decide whether to test the block above the rating row for half of the guests (split by a second event property).

Rollback: set `RADIANT_DAY_PROPS` back to `log` or `false` and deploy; or point the flow email back at template `UQwAHA`.

Open: the link target is the Momence product until a Radiant Day page exists; no end date in the copy; Rafa was told for information that targeting is "everyone once".

## 5. After-purchase email (Radiant Day guide)

Flow `Ty4JBa` "Radiant Day | After purchase guide | DRAFT" (trigger: Radiant Day purchase in Momence, membership 999273). **DRAFT, flow off.**

- The flow email uses the upgraded template: Klaviyo copy `RBSv6D` of draft `SmZ5G7` (first `V6rwV6`, replaced on 2026-12-23 when the lunch wording changed). Subject "Your Radiant Day begins here", preview "Choose your classes, and see how your day unfolds."
- Upgrade: separate larger phone images for the logo header, the Plum banner and all seven headings, 16 px phone padding, the three full-width amber lines removed.
- Lunch wording (2026-12-23): no menu in the email. Haidar first said guests choose lunch at reception; Viva wrote on monday that they "order directly to cafe", and the email now follows Viva: step 02 "You order your lunch directly at the cafe whenever you are ready to eat", timeline 04 "Order your lunch directly at the cafe whenever it suits you, and show your kit envelope". **Open:** Haidar to confirm cafe, not reception.
- Not changed, under a separate review: the afternoon classes line (Fly High, Yin, Biomagnetism and Sound Healing) and the class card lines.
- Abe asked on monday to mark this email transactional. Not done: that is the consent question (D4) for Rafa, and this flow stays marketing until he decides.
- To go live: Viva's phone check, the cafe confirmation, the lunch review, and Haidar's separate yes to turn the flow on. Rollback: `VSSqnS` (original) or `V6rwV6` (reception wording).

Review file for both emails (private): https://claude.ai/artifact/VDPMP97L35QcUSwzJNvS9n

## 6. Viva's new block copy (monday, 2026-12-23) and draft v4

Source: monday item "Offer Email Content" (RADIANT DAY PACKAGE Soft Launch), Viva's replies of 23 Dec 00:12, 07:32 and 08:02 UTC. She attached "Radiant Day thank-you page-selection.pdf", which Claude could not open; the typed text was used.

- **She agrees with one email:** the offer inside the feedback email with "proper wording and placement", not two emails close together.
- **She finds the current wording too shallow:** it sells the quantity (3 classes, 2 workbooks), not the inner journey.
- **New copy:** headline "A day to meet yourself"; "You just spent an hour with yourself. Radiant Day is a whole day to go further: an inner journey we have planned for you, from the first breath of the morning to the last quiet moment of the evening."; "Each class opens the way for the next step inward. All you need to do is arrive."; four steps Morning: Arrive, Midday: Let go, Afternoon: Look forward, Evening: Come home; "Your journey includes: three classes chosen to follow one another, two guided workbooks and a pen to keep, and lunch."; "IDR 695k per person. Tax included."
- **Her suggested opening** "Thank you for practicing with us, we have something for you" (open to discussion) is **not placed**: unclear whether it replaces the email opening or heads the offer block, and the email headline already says "Thank you for practising with us". Spelling "practicing" versus "practising" is Haidar's choice.
- **Draft v4 built 2026-12-23:** Klaviyo template `UZ6fkr` ("...Radiant Day block v4 (Viva copy) | 2026-12 | DRAFT"). Same email as the live one; only the block changed, with her copy word for word. Banner rebuilt in Canva (design `DAHeiZ4bIKM`) with her headline, desktop and phone (Klaviyo images `425722380`, `425722393`). Price image unchanged. Not in any flow; the live email and older drafts are untouched; `RADIANT_DAY_PROPS` stays `log`.
- **Decision still open:** Haidar earlier chose to keep the current copy; Viva's is a different source, so neither is chosen. Then Azza's review and Rafa's approval. The block stays off while the post-class email is transactional (section 3).
- **Side-by-side review file (private):** https://claude.ai/artifact/PeJ9UsghLqSgAkEKFNzmra
- **No newer feedback** on monday or in Haidar's inbox as of 2026-12-24 01:56 UTC. A separate thread from Abe to Rafa (23 Dec) asks for permission to delete Klaviyo profiles with hard bounces.

