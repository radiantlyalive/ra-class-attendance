# Class list allowlist (PROPOSED, DEFERRED)

Status 2026-12-02: Haidar decided that events plus segments are enough for now. No lists are created and no mappings are seeded. This proposal is kept for when a specific class needs a list.

Decision D2 (approved by Rafa, relayed by Haidar, 2026-12-02): list names keep the Momence prefix, and the Worker only adds people to lists on an approved allowlist. It never creates lists (`AUTO_CREATE_LISTS=false`).

This file proposes that allowlist. Nothing here has been created in Klaviyo or written to KV.

Source: the weekly schedule graphics for Monday 7 to Sunday 13 December 2026 (title colour: red is a class, orange a workshop, green an event).

## Important: names are from the graphics, not from Momence

The Worker matches on the exact Momence session name, for example `Class | Hatha`. The graphics show titles without a prefix. The prefixes below are assumed from the three real sessions seen so far. They must be checked against Momence before any list is created.

Seen in real Momence data so far:

| Momence name | Momence type |
|---|---|
| Class \| Hatha | fitness |
| Class \| Black Lotus Vinyasa | fitness |
| Community \| Monk Meditation and Mantra Chanting | special-event-new |

## Classes in the schedule (red), 17 titles

| # | Schedule title | Assumed Momence name | Key in KV (`classlist:<slug>`) |
|---|---|---|---|
| 1 | Gentle Flow | Class \| Gentle Flow | class-gentle-flow |
| 2 | RA Vinyasa | Class \| RA Vinyasa | class-ra-vinyasa |
| 3 | Black Lotus Vinyasa | Class \| Black Lotus Vinyasa (seen) | class-black-lotus-vinyasa |
| 4 | Hatha | Class \| Hatha (seen) | class-hatha |
| 5 | Yin | Class \| Yin | class-yin |
| 6 | Yin & Meditation | Class \| Yin & Meditation | class-yin-meditation |
| 7 | Ashtanga Inspired | Class \| Ashtanga Inspired | class-ashtanga-inspired |
| 8 | Beginner Yoga | Class \| Beginner Yoga | class-beginner-yoga |
| 9 | Fly High Yoga | Class \| Fly High Yoga | class-fly-high-yoga |
| 10 | Vinyasa Krama | Class \| Vinyasa Krama | class-vinyasa-krama |
| 11 | Inside Flow | Class \| Inside Flow | class-inside-flow |
| 12 | Slow Flow | Class \| Slow Flow | class-slow-flow |
| 13 | Mindfulness & Meditation | Class \| Mindfulness & Meditation | class-mindfulness-meditation |
| 14 | Himalayan Kriya | Class \| Himalayan Kriya | class-himalayan-kriya |
| 15 | Candlelight Yin | Class \| Candlelight Yin | class-candlelight-yin |
| 16 | Biomagnetism & Sound Healing | unknown prefix | unknown |
| 17 | Free Open Shala | seen in Momence as `Open shala for self practice` (no prefix, type fitness) | open-shala-for-self-practice |

Row 17 is confirmed as type `fitness` but its Momence name differs from the graphic. Row 16 may not be `Class |` sessions or `fitness` type. If their Momence type is not in `CLASS_SESSION_TYPES` (`fitness`, `special-event-new`), they never reach a list even if allowlisted.

## Workshops and events (not red)

| Schedule title | Colour | Momence name |
|---|---|---|
| Arm Balance & Inversion Workshop | orange (workshop) | unknown |
| Somatic Breath | orange (workshop) | unknown |
| Monk Meditation & Mantra Chanting, Donation-Based | green (event) | seen as `Community \| Monk Meditation and Mantra Chanting` (the graphic wording differs from the Momence name) |
| Vocal Sound Healing | green (event) | unknown |
| Women's Circle, Donation-Based | green (event) | unknown |

## Questions for Rafa

1. Which of these get a list? Proposal: the 15 classes in rows 1 to 15, plus the Monk Meditation event. Hold rows 16 and 17, the other two events and the two workshops until their Momence names and types are known.
2. Is a separate list per class what he wants, or fewer, broader lists? Per-class is what the approved D2 describes.
3. Should workshops get lists? D5 only approved class-type sessions and the Community event type.
4. Events (green) are one-off or occasional, and several have different names each time. Which events get a list: only the recurring ones he names (Monk Meditation, Women's Circle, Vocal Sound Healing), or none beyond Monk Meditation?

## How the real names get confirmed

The Worker caches every session it sees (name and type, no personal data). After a few days in dry run, the cache holds the real Momence names and types for the sessions people book. Claude reads that cache, replaces the assumed names above with the real ones, and Rafa signs off the final list.

## Steps after sign-off (each needs an explicit yes)

1. Create the approved lists in Klaviyo, empty, named exactly as the Momence session name.
2. Write the `classlist:<slug>` mappings to KV.
3. Check one real check-in in dry run: the list result should say it would be added, not skipped.
