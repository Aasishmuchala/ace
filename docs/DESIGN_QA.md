# Design QA: the four screens against the locked design (T12)

Each screen was rendered from `design/*.dc.html` with headless Chrome at 390 x 844, device scale 3, and compared with
the app's screenshot on the 390 x 844 simulator (`ACE-T11`, iPhone 17e, iOS 27.2) from `scripts/shots.sh` on the
design fixture. Positions were measured from the pixels (ink bands per row and per column, 1/3 pt resolution), colours
by sampling fills. All values in points.

How to read the numbers: the design frame has no status bar, so on the phone everything under the header sits
47 pt lower (the status-bar inset). Top-anchored values below are given as "y from the top of the design frame"
for both, the app's minus 47; bottom-anchored ones (composer, nav) are absolute and need no offset.

Status: `pass` = matched before this pass; `fixed` = it did not match and was fixed here (the measured value
before and after). No row is open.

## Brief (design/Main.dc.html)

| # | Element | Design | Measured in the app | Status |
|---|---|---|---|---|
| 1 | Wordmark "ACE" | Manrope 500, 13, tracking 0.5em, #FAF9F5, x 22 | caps band 30.3–40.3 (design 30.0–40.3), x 22.3 | pass |
| 2 | Header date "Mon · 7 Dec" | Inter 11, 0.22em, capitals, #9C9A92, right edge 368 | right ink edge 364.7 (design 365.0) | pass |
| 3 | Greeting | Inter 11, 0.22em, capitals, #9C9A92, 30 below the header | band starts 76.3 (design 76.3) | pass |
| 4 | Greeting to count (known gap 2) | the count's line box is 0.86, so its top rises to about 2 pt under the greeting | same 2 pt: the greeting and the "3" occupy one merged band 76.3–169.3 in both | pass (as designed; see accepted differences) |
| 5 | Count "3" | Newsreader 300, 104, lining figures, line-height 0.86, #FAF9F5 | band 76.3–169.3 (design 76.3–169.3) | pass |
| 6 | Caption "need you / today" | Newsreader 400, 26, line-height 1.12, 14 right of the count, last baseline on the count's | caption x 99.3 (design 98.7), inside the same band | pass |
| 7 | Summary | Inter 15, line-height 1.45, #B0AEA5, 12 below | band 200.0–214.7 (design 199.3–214.3) | pass |
| 8 | Day card box | #1A1918, 1 pt #30302E border outside 16 padding, radius 12, shadow 0 20 50 rgba(0,0,0,.35) | fill #1A1918 sampled; content x 40.0 (design 39.7); `CardContainer` now puts the border outside the padding (was Brief's own `BriefCard.border`) | fixed |
| 9 | "Your day" + "1 h 40 m free" | Inter 11 0.22em #9C9A92; Manrope 300 20 -0.02em + Inter 12 #B0AEA5, one baseline | band 260.3–275.3 (design 260.0–275.3) | pass |
| 10 | Day bar | 10 high, 3 apart, radius 2, busy #3D3D3A, free #D97757 with 0 0 12px rgba(217,119,87,.5) | band 293.0–303.0 (design same); busy #3D3D3A, free #D97757 sampled | pass |
| 11 | Tick labels "8 12 4 8" | Inter 11, #9C9A92, spread edge to edge | band 317.3–326.0 (design same) | pass |
| 12 | Day line | Inter 14, line-height 1.45, #DEDCD1, accent part #D97757 | band 345.3–356.0 (design 344.7–355.7) | pass |
| 13 | Move it / Keep | 44 high, radius 8, 8 apart, ivory #FAF9F5 + Inter 14/500 ink #141413; outline 1 pt #73726C + Inter 14 | band 372.7–416.7 (design 372.3–416.3); fill #FAF9F5 sampled | pass |
| 14 | Rows card | one card, rows 14/16 padding, inset 1 pt #30302E divider, border outside padding | first row starts 460.7 (design 460.3); title x 40.0 (design 39.7) | fixed (same `CardContainer` change) |
| 15 | Yes / No | 52 x 44, 6 apart, primary + outline | x 241–293 and 299–351 (design the same) | pass |
| 16 | Row label and title | "Decide · 3 days" Inter 11 0.22em, detail accent; title Manrope 16 -0.01em ivory, 5 apart | x 40.0, same bands as design within 0.4 | pass |
| 17 | WhatsApp button | outline, padding 0 14 inside a 1 pt border (text + 30 wide), send glyph 16 stroke 2, gap 8 | was text + 28 (border inside the padding); now text + 30: x 228.3–351.0 (design 228.3–351.0) | fixed |
| 18 | Composer | 56 high inside a 1 pt #3D3D3A border (58 overall), radius 12, padding 0 16 0 8, mic 40 #D97757 glow 0 0 22px .45, "Tell ACE anything" Inter 15 #B0AEA5 | was 716–772 (56 overall); now 714–772, mic 723–763 at x 31–71 (design identical) | fixed |
| 19 | Bottom nav | Inter 11 0.24em capitals; active #FAF9F5 + 4 pt accent dot with glow; items 44 high, min 76 wide; 18 from the screen bottom | was 16 higher (labels 778.3, it kept clear of the home-indicator inset); now labels 794.3–803.0, dot 812.3–816.3 (design identical) | fixed |
| 20 | Resting layout with three rows (known gap 1) | two rows fit above the composer with 122 pt to spare | the fixture's third row ends 16 pt under the composer's top edge at rest; scrolls into view | accepted (see below) |
| 21 | Empty state (known gap 3) | not in the design | "Nothing to decide or chase." is written by the app; the state carries no such sentence | accepted, listed under "Copy from the app" |
| 22 | Tap targets | 44 | Move it / Keep / Yes / No / WhatsApp 44 high (BriefTests asserts >= 43.99); composer 58 x 346 | pass |
| 23 | Glow | radial 120% 55% at 50% -8%, rgba(217,119,87,.16) to 62% | `ScreenGlow.brief`, same stops; visually the same warm top centre | pass |

## Thread (design/Thread.dc.html)

| # | Element | Design | Measured in the app | Status |
|---|---|---|---|---|
| 1 | Header time label | Inter 11, 0.22em, capitals, #9C9A92 | same style; copy from `header.time_label` ("Mon · 08:00" on the fixture, the design shows 10:42) | pass |
| 2 | First message | 26 below the header | bubble top 70.0 (design 70.0) | pass |
| 3 | Bubble box | #30302E, 1 pt #3D3D3A border outside 10/14 padding, radius 12 12 2 12 | fill #30302E sampled; two-line bubble was 58.7 high (border inside, no line-box ends); now 64.0, 70.0–134.0 (design 70.0–134.0) | fixed |
| 4 | Bubble width | max-width 78% of the text box (+ 30): a wrapped bubble is exactly 300 wide, x 68.3 | was hugging its longest line (x 72.3 and 92.3); now x 69.0 for both wrapped bubbles | fixed |
| 5 | Line break in "Arun sends the render farm quote by / Thursday." (known gap 5) | "by" on line one (line one is 260 of the 270 available) | SwiftUI `Text` moved "by" down (it avoids one-word last lines; no API turns that off); bubble text is now a `UILabel` with `lineBreakStrategy = []`: "by" stays on line one | fixed |
| 6 | Bubble text | Inter 15, line-height 1.4 (21 pt lines), #FAF9F5 | lines at 85.3 and 107.0 (design 85.3 and 106.7); pair kerning kept (no explicit zero kern) | fixed |
| 7 | "ACE" mark | Manrope 500, 11, 0.4em, #9C9A92, 16 below the bubble | 150.7 (design 150.3) | pass |
| 8 | Assistant text | Inter 15, line-height 1.4, #E8E6DC, 6 under the mark | was missing the line box's 1.4 pt ends; now 173.0 (design 172.3) | fixed |
| 9 | Headline | Newsreader 400, 26, line-height 1.14, #FAF9F5 | lines 303.0 / 332.7 (design 301.7 / 331.3); was 3 pt tight to the next line, now 19.3 gap (design 19.0) | fixed |
| 10 | Reply buttons | 44 high, 6 apart, padding 0 14, outline border outside the padding | "Bank call" x 22.0–110.0 before, now 22.0–112.0 (design 22.0–111.7); "Site visit" 118.0–203.7, "You pick" 209.7–295.0 (design 117.7–203.3, 209.3–294.3); y 397.3–441.3 (design 396.3–440.3) | fixed |
| 11 | Gap between messages | 13 | 13 (bubble 2 at 202.7, design 202.0; drift stays under 1.7 by the last line) | pass |
| 12 | Source line | Inter 11, 0.2em, capitals, #9C9A92 | 582.3 (design 580.7, the 1.7 drift above) | pass |
| 13 | Two source lines in a row (known gap 6) | not in the design | they now join as one two-line footnote, 2 apart (6 between other blocks) | fixed |
| 14 | Composer, resting and typing | Brief's bar: 56 inside the border, 58 overall | was 56 overall (716–772); now 714–772 | fixed |
| 15 | Composer, listening | 60 inside a 1 pt rgba(217,119,87,.55) border (62 overall), glow 0 0 36px .16, stop circle 44 with 6 pt ring | was 60 overall; now 62 (design 710–772) | fixed |
| 16 | Mic and send tap targets | 44 | were 40 wide (the circles); the hit area now reaches 44 x 56 without moving anything | fixed |
| 17 | Bottom nav | as Brief (Brief active) | labels 794.3, dot 812.3 (design identical) | fixed (shared scaffold) |
| 18 | Glow | radial 110% 45% at 50% 108%, rgba(217,119,87,.14) | `ScreenGlow.thread`, warm bottom centre | pass |

## Today (design/Today.dc.html, open state "0 of 3 done")

| # | Element | Design | Measured in the app | Status |
|---|---|---|---|---|
| 1 | Title "Three things." | Newsreader 350, 42, line-height 1, 30 below the header | 74.3–115.7 (design identical) | pass |
| 2 | Subtitle | Inter 15, line-height 1.45, #B0AEA5, 8 below | 129.0 (design 128.7) | pass |
| 3 | "Your three" and progress | Inter 11, 0.22em, capitals; #9C9A92 and #D97757, one baseline, 24 below | 172.3 (design 172.0) | pass |
| 4 | Row card | #1A1918, 1 pt #30302E border outside padding 14 14 14 16, radius 12, 10 apart, no shadow | rows 208.3–252.3, 292.3–336.3, 376.3–420.3 (design 208/292/376, 44 each); fill #1A1918 sampled; `TodayLayout.cardBorderOutsidePadding` removed, `CardContainer` does it | fixed |
| 5 | Row number | Newsreader 300, 34, lining, #87867F, column 40 | x 40.3–74.7 (design 40.3–75.0) | pass |
| 6 | Row title and detail | Manrope 16 -0.01em ivory; Inter 13 #9C9A92; 4 apart; 10 from the number column | x 89.3 (design 89.0) | pass |
| 7 | Tick | 44 circle, 1 pt #73726C ring, 18 pt glyph stroke 2.4 | x 309.0–353.0 (design identical), 44 x 44 | pass |
| 8 | Done look | transparent card, #262624 border, struck #9C9A92 title, accent fill, glow 0 0 18px .45 | TodayRowView values unchanged; TodayTests tick / untick pass | pass |
| 9 | Tiles | margin 14, gap 10, padding 14 16 inside the border, count Newsreader 300 44 lining | count band 465.7–497.3 (design 465.0–497.0); x 41.3 and 221.3 (design identical); `tilePadding` workaround removed | fixed |
| 10 | Tile label and note | Inter 11 0.2em capitals #9C9A92; Inter 13, accent or #B0AEA5 | 514.7 / 532.7 (design 514.3 / 532.0) | pass |
| 11 | Day changed | 52 high (border-box), 1 pt #73726C, radius 12, padding 0 16, Inter 15 + hint #9C9A92 | border lines at 572.7 and 623.7 (design 572.0 and 623.3) | pass |
| 12 | Closed banner | 52 + 2 border, fill accent .14, border .6, glow 0 0 32px .2, Newsreader 18 | values unchanged (`bannerHeight` now a literal 52 + 2); TodayTests close-the-day passes | pass |
| 13 | Keep (pick mode, known gap 10) | outline button hugging its word | was padded by Today itself; the shared style now pads (14 + 1 border), so `Button("Keep")` hugs: 4 + 30 + word | fixed |
| 14 | Progress label after a tick (known gap 7) | "1 of 3 done" | changes when the server (or fixture) answers; the tick is instant | accepted (see below) |
| 15 | Bottom nav | Today active | labels 794.3, dot 812.3 (design identical; were 16 higher) | fixed |
| 16 | Tap targets | 44 | ticks 44 x 44, tiles full card, Day changed 52 high | pass |

## People (design/People.dc.html)

| # | Element | Design | Measured in the app | Status |
|---|---|---|---|---|
| 1 | Title "Who owes what." | Newsreader 350, 42, line-height 1 | 74.3–105.7 (design identical) | pass |
| 2 | Counts line | Inter 15, line-height 1.45, #B0AEA5 with the numbers #FAF9F5, 8 below | 129.3 (design 129.0) | pass |
| 3 | Expanded card | #1A1918, 1 pt #3D3D3A border outside 16 padding, radius 12, shadow, 22 below | top border 168.0 (design 167.7); content x 39.0 (design 39.0); fill #1A1918 sampled; `PeopleLayout.cardBorderOutsidePadding` removed | fixed |
| 4 | Avatar, large | 44 inside a 1 pt #4D4C48 ring (46), #30302E, Manrope 500 16 | 185.0–231.0, x 39–85 (design 184.7–230.7, x 39–85); #30302E sampled | pass |
| 5 | Name and summary | Manrope 20 -0.02em; Inter 13 #B0AEA5; 2 apart; 12 after the avatar | x 97.7 (design 97.7) | pass |
| 6 | Send square | 44 x 44 ivory, radius 8, 18 pt glyph stroke 2, aria-label "Open a WhatsApp reminder to Ravi" | x 307–351 (design identical), #FAF9F5 sampled; now the shared `ActionButton` with `iconSize: 18` (People's own copy removed), same VoiceOver label | fixed (known gap 9) |
| 7 | Divider | 1 pt #30302E, 10 below the header | 254.3 (design 254.0) | pass |
| 8 | "Owes you" | Inter 11 0.22em capitals #9C9A92 | 278.7 (design 278.0) | pass |
| 9 | List rows | Inter 15 ivory; due label Inter 11 0.22em, accent when flagged, #9C9A92 otherwise; 10 apart, one baseline | 307.0 / 363.0 (design 306.3 / 362.3) | pass |
| 10 | "You owe" | 4 more above | 338.3 (design 338.0) | pass |
| 11 | Compact rows | padding 10 16 inside the border, 8 apart, avatar 40 + ring (42), Manrope 16 name | 415.7–457.7, 487.7–529.7, 559.7–601.7 (design 415.3 / 487.3 / 559.3, 42 each); x 39–81, name 94.0 (design identical) | fixed (border via `CardContainer`) |
| 12 | Compact counts | Manrope 300 20 line-height 1 (accent when you owe, #87867F at 0); Inter 11 0.16em capitals; 18 apart | x 194.7–232 / 239.3–266 / 286.3–312.3 / 320.3–350 (design identical within 0.3) | pass |
| 13 | Bottom nav | People active | labels 794.3, dot 812.3 (design identical; were 16 higher) | fixed |
| 14 | Tap targets | 44 | send 44 x 44, compact rows 64 high (PeopleTests asserts >= 43.99) | pass |
| 15 | Glow | radial 120% 50% at 0% -6% | `ScreenGlow.people`, warm top left | pass |

## Desk card (no design file; T33)

The "Your desk" card has no design file. It was checked against the tokens and against the "Your day" card it
follows, on `scripts/shots.sh brief desk` (connected, `state.desk.json`, Brief scrolled so the card shows under the
rows card) and `scripts/shots.sh brief empty` (not connected), on `ACE-T10` (390 x 844). Values in points, absolute
(the card scrolls, so there is no design-frame offset); colours sampled from the pixels.

| # | Element | Token (from the "Your day" card or the named source) | Measured in the app | Status |
|---|---|---|---|---|
| 1 | Card box | `CardContainer`: #1A1918 fill, 1 pt #30302E border outside 16 padding, radius 12, shadow 0 20 50 rgba(0,0,0,.35); 12 below the rows card | fill #1A1918 and border #30302E sampled; border x 22.0–22.7 as the day card; 12.0 below the rows card's bottom border (472.3 to 484.3) | pass |
| 2 | Content inset | 16 + 1 from the card edge, as the day card (content x 40.0) | every row starts at x 39.3–40.0 (label, line, stats, deadline, source) | pass |
| 3 | "Your desk" label | Inter 11, 0.22em, capitals, #9C9A92 (`SmallLabel`, the day card's "Your day") | cap band 503.7–512.3 (8.6 high), the same height as "YOUR DAY" (313.7–322.3 on `brief.empty.png`); 19.0 below the card's top border (the day card's label sits 23.3 down because it shares a baseline with the 20 pt free figure, which this card does not have) | pass |
| 4 | Two-part line | Inter 14, line-height 1.45, #DEDCD1, accent part #D97757 first (`SplitLine`, the day card's line); 12 below the label | "One project late." samples #D97757, "Two wait on a client." #DEDCD1; one line at 390 wide; empty card's line wraps to two lines inside the padding | pass |
| 5 | Stats row | number Newsreader 34, 300, lining (Today's row numbers), caption Inter 11, 0.16em, capitals, #9C9A92 (People's count captions), 6 apart; accent #D97757 when flagged; four columns spread edge to edge | "1" Late and "1" Invoices sample #D97757, "4" and "3" #FAF9F5; captions break between words only ("CHANGES / OPEN", "INVOICES / TO CHASE"), 22 pt or more between columns, nothing clipped | pass |
| 6 | Deadline rows | Inter 13 (`ACEType.detail`): project #87867F on the left, "what · when" on the right in #DEDCD1, #D97757 when late; 8 between rows | "The Banyan Residences" left at x 39.7, "Still renders · In 4 days" right ink edge 350.3 (content edge 351); long pairs wrap on both sides, right-aligned value | pass |
| 7 | `more_label` | Inter 13, #87867F | drawn under the rows when present (checked on a scratch fixture with six deadlines: "+2 more") | pass |
| 8 | Suggestions | the Decide / Chase row: label with accent detail (Inter 11 0.22em), Manrope 16 title, 5 apart, rows 14 / 16 padded with an inset 1 pt #30302E divider; `sub` Inter 13 #87867F; Add / Skip 52 x 44, 6 apart, primary + outline | checked on a scratch fixture with both suggestion kinds: same x, padding and divider as the rows card; Add / Skip at x 241–293 and 299–351, as Yes / No | pass |
| 9 | Source line | Inter 11, 0.2em, capitals, #9C9A92 (the thread's source line); 12 below the last row, or under its own divider after suggestions | "STHYRA DESK · JUST NOW" band 670.0–678.7 at x 39.7, 18.6 above the card's bottom border (16 padding plus the line box under the capitals) | pass |
| 10 | Connect / Not now | the day card's button row: 44 high, radius 8, 8 apart, sharing the row; ivory primary (Connect, opens the sheet) and outline (Not now, a server button through `AppModel.run`) | Connect x 39.0–191.0, Not now x 199.0–351.0, both 617.7–661.7 (44); 16.3 to the card's bottom border | pass |
| 11 | New tokens | none: no new colour, font, size or radius | every style is an existing `ACEType` / `ACEColor` / `ACEMetrics` value; the connect sheet uses the Settings sheet's frame, the thread headline style and `fieldBox()` | pass |
| 12 | Absent card | the design fixture has no `brief.desk` | `brief.png` (design) is unchanged; `DeskTests.testDesignHasNoDeskCard` | pass |

## Voice mode (no design file; T46)

Voice mode has no design file. It was checked against the tokens and against Thread, whose ground, glow, meter and
buttons it reuses, on `VoiceModeTests/testScreenshot` (design fixture, `-ACEVoiceMode fake`, script "Call the bank",
taken mid-utterance while listening) on `ACE-T40` (390 x 844, 3x). Values in points, absolute; colours sampled from
the pixels.

| # | Element | Token (from Thread or the named source) | Measured in the app | Status |
|---|---|---|---|---|
| 1 | Ground and glow | `GlowBackground(glow: .thread)`: #141413 with Thread's warm bottom glow (110% 45% at 50% 108%, .14) | #141413 sampled mid-screen; #271D19 at the bottom centre fading to #1C1816 at the corner, as Thread | pass |
| 2 | Frame | the scaffold's 26 top (from the safe area), 22 sides, 18 bottom; no header or nav (full-screen cover) | state label x 22.3; meter 22.3–367.7; End pill bottom 790.7 (18 above the home-indicator inset) | pass |
| 3 | State label (`voice.state`) | Inter 11, 0.22em, capitals (`ACEType.label`); accent #D97757 while listening, #9C9A92 for Thinking / ACE / Ended | "LISTENING" cap band 75.3–84.0 in #D97757 | pass |
| 4 | Paragraph (`voice.text`) | Newsreader 400, 26, line-height 1.14, ivory (`ACEType.headline`, the thread headline); #B0AEA5 once ended; one paragraph, left-aligned, wraps | "Call the bank" band 374.0–395.0 at x 22.3, ivory | pass |
| 5 | Meter (`voice.meter`) | the composer's 18-bar `LevelMeter`: 14 live bars 2 wide (5 to 28 high, accent, ivory at the loudest), 4-bar fading tail, 30 band | 18 bars spread 22.3–367.7, centred on 445.3; live bars #D97757, tail fading (#4F3227 sampled on the last) | pass |
| 6 | Reply buttons | the thread's own `BlockButtonsView` (44 high, 6 apart, primary ivory / outline, device note under the block), 24 below the meter | the same view, unchanged; `UsedBlocks` shared with Thread | pass (by construction) |
| 7 | End pill (`voice.end`) | clay: accent #D97757 capsule with the mic circle's glow (0 0 22px .45), Inter 14/500 ground-colour ink (`ACEType.buttonPrimary`), 44 high | x 129.0–261.0 (132 wide), y 747.0–790.7; fill #D97757 sampled | pass |
| 8 | Talk (`thread.talk`) | the composer's 40 pt circle size with an 18 pt glyph (stroke 2); 1 pt #73726C ring (the open tick's) and ivory glyph so the accent mic stays first; 12 left of the mic; 44 x 56 tap target | drawn only where voice mode can listen (a phone, or the Debug fake); Thread's layout in the Simulator and on fixtures is unchanged | pass |
| 9 | Tap targets | 44 | End 132 x 44; Talk 44 x 56; the rest of the screen is the `tap` target | pass |
| 10 | VoiceOver | every control says its purpose | Talk "Talk", hint "Opens voice mode"; End "End", hint "Closes voice mode"; the meter "Level"; the state reads its word | pass |
| 11 | New tokens | none: no new colour, font, size or radius | every style is an existing `ACEType` / `ACEColor` / `ACEMetrics` value; the pill's 132 width is the only new number | pass |

## All screens

| # | Check | Result | Status |
|---|---|---|---|
| 1 | 393 wide (iPhone 16, 393 x 852, Dynamic Island) | all four screens drawn, nothing clipped or truncated; rows and buttons keep their sizes | pass |
| 2 | Dynamic Type, Large (default) and Extra Large | screenshots of all four screens are pixel-identical at both sizes: the type is set at the design's fixed sizes, so nothing reflows or breaks | pass (does not scale: accepted below) |
| 3 | VoiceOver: every button says its purpose | server buttons read their label ("Yes", "WhatsApp", "Bank call"); People's send "Open a WhatsApp reminder to Ravi"; ticks "Tick off …" / "Reopen …"; Keep "Keep …"; nav "Brief" / "Today" / "People"; wordmark "ACE", hint "Opens settings"; Thread mic "Speak", send "Send", stop "Stop listening"; Day changed with its hint; the Brief composer now adds the hint "Opens the thread" | fixed (composer hint) |
| 4 | Live path | the four screens against the local server (`scripts/dev.sh`, design seed, `-ACENow 2026-12-07T02:30:00Z`, `-ACENoCalendar`) are pixel-identical to the fixture shots; `LiveLocalTests` asserts the Brief content | pass |

## Accepted differences

1. **The status bar.** The design frame has no status bar; the phone's is 47 pt (iPhone 17e). Everything from the
   header down sits 47 pt lower than in the design file, with the design's spacing kept exactly; the composer and nav
   are anchored to the bottom and match the design to the pixel.
2. **Brief with three rows (known gap 1).** The design shows two rows. The fixture (and the live seed) has three,
   and "Approve the January budget" (204 pt in Manrope 16) wraps beside Yes / No in the 190 pt title column, as
   it would in the browser. With the status bar's 47 pt the rows card ends 16 pt below the composer's top edge at
   rest and the chase row's title sits in the scroll fade until scrolled. Moving the nav to the design's 18 pt bottom
   margin won back 16 pt; fitting the rest would mean shrinking the design's own spacing (greeting 30, summary 12,
   cards 20 / 12) or the type, which the design does not allow. On a 390 x 844 phone it scrolls; the cut sits under
   a 16 pt fade, not a hard edge.
3. **Greeting close to the count (known gap 2).** The design itself draws it that way: the count's 0.86 line box
   lifts the "3" to about 2 pt under the greeting. The app matches it pixel for pixel, so it stays.
4. **Today's progress label (known gap 7).** "1 of 3 done" is server copy (`progress_label`) with no template in the
   state, so the app cannot write the next count without writing copy. The tick flips at once; the label follows one
   round trip later.
5. **Dynamic Type.** The type is set at the design's sizes with the bundled variable fonts and does not scale with
   the system text size. Nothing breaks at the default or one size up (identical screenshots); larger text for
   accessibility needs a design decision (which sizes may grow, how Brief's count and the rows reflow).
6. **Sub-point drift in Thread.** The browser rounds 21 pt line boxes differently from CoreText; after eight messages
   the source line sits 1.7 pt lower than in the design.
7. **Font rasterisation.** Chrome and CoreText space the same Inter / Manrope / Newsreader files a fraction
   differently: long strings differ by up to 1 pt in width ("Tell ACE anything" ends at 205 instead of 206).

## Copy from the app

Strings drawn on screen that the server does not send. They are not in the design files either; the server or the
contract should own them:

- Brief, empty state: "Nothing to decide or chase." (`BriefEmptyRowsView`). The state has no field for it.
- Today, a missing slot: "Empty. Say it in the thread." (`TodayEmptyRowView`).
- Thread, a failed send: "Not sent. Tap to retry." (`UserBubble`).
- Today, pick mode after "Day changed": "Cancel" (`TodayCancelRow`) and each open row's "Keep" (the word is the
  design's Brief button, the pick mode is not drawn in any design file).

Labels taken from the design files themselves ("Your day", "free", "Your three", "Decisions", "To chase",
"Day changed", "Keep one, move the rest", "Owes you", "You owe", "Tell ACE anything", "Listening") and
VoiceOver-only labels and hints are drawn by the app as the design writes them.
