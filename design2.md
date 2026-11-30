---
name: Advisly — The Merchant's Ledger (product UI)
description: The adviser and client app kept as a ledger, with a red cloth binding, ruled paper sheets and status entered as stamps.
colors:
  page: "#f6e4ac"
  sheet: "#fefaee"
  sheet-shade: "#f4ebd1"
  sheet-deep: "#eaddbd"
  ruling-line: "#e2d3b3"
  ruling-line-strong: "#c5ad86"
  ink: "#231813"
  ink-soft: "#4a392f"
  ink-faint: "#6b5648"
  indigo: "#3644a0"
  indigo-strong: "#242e82"
  indigo-wash: "#e2e6ff"
  indigo-line: "#b0bbeb"
  saffron: "#b7760f"
  saffron-wash: "#f7e6c3"
  cloth: "#921b14"
  cloth-deep: "#650f0c"
  cloth-ink: "#fbeee0"
  thread: "#ebbc63"
  rule-red: "#c52c2a"
  rule-red-soft: "#e5b8a9"
  mark: "#4a392f"
  good: "#195c2e"
  good-wash: "#d4f1d8"
  warning: "#7b5117"
  warning-wash: "#fceabe"
  serious: "#97400d"
  serious-wash: "#ffe1cc"
  critical: "#a51f1e"
  critical-wash: "#ffdedb"
  band: "#e0cfac"
  series-equity: "#3c4ba2"
  series-debt: "#b77610"
  series-alternatives: "#177c52"
  series-cash: "#815849"
  leather: "#160d09"
  leather-sheet: "#201511"
  leather-ink: "#f2e7ce"
  leather-indigo: "#a0adeb"
  leather-rule: "#d95448"
  leather-cloth: "#72130d"
typography:
  display:
    fontFamily: "Rozha One, Georgia, serif"
    fontSize: "38px"
    fontWeight: 400
    lineHeight: 1.1
    letterSpacing: "-0.005em"
  figure:
    fontFamily: "Rozha One, Georgia, serif"
    fontSize: "34px"
    fontWeight: 400
    lineHeight: 1
    letterSpacing: "-0.01em"
    fontFeature: "lnum"
  title:
    fontFamily: "Mukta, system-ui, -apple-system, Segoe UI, sans-serif"
    fontSize: "16px"
    fontWeight: 700
    lineHeight: 1.375
  body:
    fontFamily: "Mukta, system-ui, -apple-system, Segoe UI, sans-serif"
    fontSize: "15px"
    fontWeight: 400
    lineHeight: 1.5
  label:
    fontFamily: "Mukta, system-ui, -apple-system, Segoe UI, sans-serif"
    fontSize: "13px"
    fontWeight: 600
    lineHeight: 1.375
  column-head:
    fontFamily: "Mukta, system-ui, -apple-system, Segoe UI, sans-serif"
    fontSize: "11px"
    fontWeight: 700
    letterSpacing: "0.09em"
  stamp:
    fontFamily: "Mukta, system-ui, -apple-system, Segoe UI, sans-serif"
    fontSize: "11px"
    fontWeight: 700
    lineHeight: "16px"
    letterSpacing: "0.02em"
rounded:
  stamp: "2px"
  md: "4px"
  xl: "5px"
  sheet: "6px"
spacing:
  page-phone: "16px"
  page-tablet: "24px"
  page-desktop: "48px"
  sheet-pad: "20px"
  mobile-sheet-pad: "16px"
  rule-pitch: "32px"
components:
  button-primary:
    backgroundColor: "{colors.ink}"
    textColor: "{colors.sheet}"
    rounded: "{rounded.md}"
    padding: "6px 16px"
    height: "40px"
  button-secondary:
    backgroundColor: "{colors.sheet}"
    textColor: "{colors.ink}"
    rounded: "{rounded.md}"
    padding: "6px 16px"
    height: "40px"
  button-ghost:
    textColor: "{colors.ink-soft}"
    rounded: "{rounded.md}"
    padding: "6px 16px"
    height: "40px"
  button-danger:
    backgroundColor: "{colors.rule-red}"
    textColor: "{colors.sheet}"
    rounded: "{rounded.md}"
    padding: "6px 16px"
    height: "40px"
  sheet:
    backgroundColor: "{colors.sheet}"
    rounded: "{rounded.xl}"
    padding: "{spacing.sheet-pad}"
  input:
    backgroundColor: "{colors.sheet}"
    textColor: "{colors.ink}"
    rounded: "{rounded.md}"
    padding: "8px 12px"
    height: "40px"
  stamp-good:
    backgroundColor: "{colors.good-wash}"
    textColor: "{colors.good}"
    typography: "{typography.stamp}"
    rounded: "{rounded.stamp}"
    padding: "1px 6px"
  stamp-critical:
    backgroundColor: "{colors.critical-wash}"
    textColor: "{colors.critical}"
    typography: "{typography.stamp}"
    rounded: "{rounded.stamp}"
    padding: "1px 6px"
  binding:
    backgroundColor: "{colors.cloth}"
    textColor: "{colors.cloth-ink}"
    width: "256px"
  page-tab:
    backgroundColor: "{colors.page}"
    textColor: "{colors.ink}"
    rounded: "{rounded.md}"
    height: "40px"
---

# Design System: Advisly — The Merchant's Ledger (product UI)

This file records the shipped product UI (web/ and mobile/). The pitch deck's system lives in DESIGN.md and is not changed by this file. Values here are read from web/app/globals.css, web/components/*, mobile/src/theme.tsx, mobile/src/ui.tsx, mobile/src/motion.tsx and mobile/App.tsx.

## Overview

**Creative North Star: "The Merchant's Ledger"**

Advisly keeps the books for advisers, so every screen is a page in a bound ledger. A red cloth binding holds the navigation, the work sits on paper sheets laid over a turmeric page ruled every 32px, and status is entered as a square, double-ruled rubber stamp. The world is the same one the pitch deck established, carried into an operating tool: denser, quieter, and built for daily use by SEBI-registered advisers and by clients approving advice on a phone.

Ink has jobs. Ink-black is for figures and the one primary action; indigo is the human hand (links, focus, info notes, the mobile tab bar); red is reserved for rules, losses and anything critical. Figures and page titles are set in Rozha One, the working text in Mukta on web and the platform face on mobile. At night the same book is read on dark leather with paper-coloured ink and saffron-thread marks. The system refuses the glow-and-glass teal SaaS dashboard and the generic white admin template: no glass, no glow, no tilt, no decorative gradients.

**Key Characteristics:**
- Ruled turmeric page, plain paper sheets, red cloth binding with dashed saffron stitching.
- Nearly square corners (2-6px); pills only for avatars and dots.
- Every page title is Rozha One over a full-width double red rule.
- Headline figures share one ruled ledger sheet instead of floating as separate cards.
- Status is a square stamp ruled twice in its own ink.
- Motion is ink and settling: titles ink in, rules draw from the left, sheets settle upward. Nothing fades in, nothing counts up.

## Colors

A warm paper-and-ink palette with one cloth red, one indigo hand and a strict status set; every text pair is checked to WCAG AA in both themes.

### Primary
- **Ledger Ink** (#231813): body text, figures, and the primary button ground (the `press` token). In dark mode the press inverts to paper (#f2e7ce) with leather text.
- **Bookcloth Red** (#921b14): the binding sidebar, the sign-in cover, the mobile logo plate and the loading ledger. Deep cloth (#650f0c) is the cover spine. Text on cloth is cloth-ink (#fbeee0), muted at 82%.

### Secondary
- **Indigo Hand** (#3644a0): links, focus outline, input focus border and caret, text selection, info notes and stamps, the active mobile tab, pull-to-refresh tint, chart series one. Strong indigo (#242e82) for pressed or emphasised links; indigo wash (#e2e6ff) and indigo line (#b0bbeb) for info notes and table row hover.

### Tertiary
- **Rule Red** (#c52c2a): the double rule under titles, the danger button, critical fills, the label-plate border on the cover. Soft rule red (#e5b8a9) draws the double margin rule down the page and the double-ruled table header underline.
- **Saffron Thread** (#ebbc63): binding stitching, nav group labels, inactive nav icons, focus outline on cloth, and (in dark mode) every icon mark. Saffron (#b7760f) with its wash (#f7e6c3) colours avatar discs.

### Neutral
- **Turmeric Page** (#f6e4ac): the ground behind everything, ruled with rgb(197 173 134 / 0.28) lines every 32px. Also the colour of the active page tab, so the tab reads as part of the page.
- **Paper Sheet** (#fefaee): cards, stat sheets, inputs, secondary buttons, mobile tab bar and navigation card.
- **Sheet Shade / Deep** (#f4ebd1, #eaddbd): table header row, segmented control track, skeleton shimmer, checkbox rows.
- **Ruling Line / Strong** (#e2d3b3, #c5ad86): sheet borders and dividers; input and secondary-button borders, scrollbar thumb.
- **Ink Soft / Faint** (#4a392f, #6b5648): secondary text and labels; hints, placeholders, table column heads.
- **Mark** (#4a392f): card and stat icons in ink-brown by day; saffron thread (#ebbc63) by night.
- **Status set**: good (#195c2e on #d4f1d8), warning (#7b5117 on #fceabe), serious (#97400d on #ffe1cc), critical (#a51f1e on #ffdedb). Fill-weight variants for charts and meters: good #298646, warning #e6ac3d, serious #dc7b40, critical #c52c2a. Band (#e0cfac) shades a permitted drift range.
- **Asset-class series**: equity #3c4ba2, debt #b77610, alternatives #177c52, cash #815849 (dark: #869ae3, #dda552, #59b387, #bf9380). Identical on web and mobile.
- **Leather (dark theme)**: ground #160d09, sheet #201511 / #2a1d18 / #392a23, line #3b2c26 / #5b493f, ink #f2e7ce / #cec2af / #ab9c8b, indigo #a0adeb, rule #d95448, cloth #72130d, status inks lightened (good #83d494, warning #f2c86c, serious #f7a97c, critical #fb9890) on dark washes.

### Named Rules
**The Three Inks Rule.** Black ink acts, indigo ink is the human hand, red ink is a rule, a loss or a warning of harm. Red never decorates and never marks a link.

**The Class Keeps Its Colour Rule.** An asset class always wears its own series colour on every chart, bar and legend, on both platforms; colour follows the class, never its rank. Series and status colours change only together, because they are validated as a set.

**The Cloth-Text Rule.** Text on cloth is cloth-ink (#fbeee0) or its 82% muted form, and focus on cloth turns from indigo to thread.

## Typography

**Display Font:** Rozha One (with Georgia, serif), self-hosted woff2 on web, bundled TTF on mobile.
**Body Font:** Mukta 400 / 600 / 800 on web (with system-ui, -apple-system, Segoe UI); the platform system face on mobile.
**Label/Mono Font:** ui-monospace, Cascadia Code, Consolas for identifiers only.

**Character:** A high-contrast Devanagari-rooted display serif for the ledger's headings and sums, against a plain, sturdy sans that does the clerical work.

### Hierarchy
- **Display** (Rozha One 400, 30px phone / 38px from 640px, line-height 1.1, -0.005em, balanced wrap): page titles only, always above the double rule. Mobile H1 is 30px/36px; mobile stack headers 20px.
- **Figure** (Rozha One 400, 34px web / 30px mobile, line-height 1, lining numerals): the one number in a stat entry, and avatar initials.
- **Title** (Mukta 700, 16px): sheet (card) headings; mobile 16px bold.
- **Body** (Mukta 400, 15px, line-height 1.5): base text; subtitles 15px relaxed, capped at max-w-3xl. Mobile body 15px/21px, small 13px/18px.
- **Label** (Mukta 600, 13px): stat labels, field labels (14px semibold), back links, button text (13-15px semibold, 0.01em; mobile 16px 600).
- **Column head** (Mukta 700, 11px, 0.09em, uppercase): table headers only. Nav group labels use the same form at 0.14em in thread.
- **Stamp** (Mukta 700, 11px, line 16px, 0.02em): status stamps and nav counts; mobile 12px.

### Named Rules
**The Display-Is-For-Titles-And-Sums Rule.** Rozha One sets page titles, headline figures, the wordmark and initials. Everything a person reads or edits is in the UI face.

**The Tabular Figures Rule.** Right-aligned table cells, key-value values and legend percentages use tabular lining numerals.

## Layout

Web signed-in pages are a two-column grid from 1024px: a 256px sticky full-height binding on the left, and the ruled page to its right with content in a centred column capped at 72rem (max-w-6xl). Page padding steps 16px / 24px / 48px horizontally and 28px / 40px vertically. A double margin rule in soft red runs down the page at 278px from the left (4px on phones). Below 1024px the binding collapses to a sticky cloth header bar, and the menu slides in as a 288px (max 85vw) cloth drawer over a 45% black scrim.

Page headers sit 32px above content: title and actions on one baseline-aligned row that wraps, the double rule 16px below, then the subtitle. Sheets have 20px padding with a header separated by a ruling line. Tables bleed to the sheet's edge, scroll horizontally with fold shadows, and on phones keep the first column sticky. Every grid child may shrink to the page so nothing pushes the viewport sideways at 360px.

The sign-in cover splits the screen from 1024px: cloth cover with a stitched spine and a paper label plate on the left, a form sheet (max 28rem) on the right.

Mobile screens are a scroll view with 16px padding and 48px bottom space on the same ruled ground (32px rule pitch, double soft-red margin rule at the left edge), inside native stack headers on the page colour with no shadow, and a paper tab bar with an indigo active tint.

## Elevation & Depth

Depth is paper on paper: a sheet sits on the page with a hairline cloth-tinted lip and a faint short shadow, and raises only when it is a link being hovered or a form sheet on the cover. Overlays (the mobile drawer) take the long shadow. The binding casts an inset shadow onto its own inner edge, as if the page curves into the spine. Dark mode replaces tinted shadows with plain black at higher strength.

### Shadow Vocabulary
- **Card** (`0 1px 0 rgb(101 15 12 / 0.06), 0 1px 3px rgb(35 24 19 / 0.06)`): every sheet and stat sheet at rest.
- **Raised** (`0 1px 0 rgb(101 15 12 / 0.06), 0 10px 24px -10px rgb(35 24 19 / 0.22)`): hovered linked stats, the sign-in form sheet.
- **Overlay** (`0 22px 48px -12px rgb(35 24 19 / 0.38)`): the slide-in navigation drawer.
- **Binding gutter** (`inset -8px 0 14px -8px rgb(0 0 0 / 0.35)`): the desktop binding's inner edge.
- **Ink lip** (`0 1px 0 rgb(0 0 0 / 0.25)`): under the primary button and the page tab.

### Named Rules
**The Paper-Not-Glass Rule.** Surfaces are opaque paper or cloth. No blur, no translucency over content, no glow.

## Shapes

Ledger corners are nearly square: 4px for buttons, inputs, notes and page tabs; 5px for web sheets and stat sheets; 6px for the web sign-in sheet and every mobile sheet, button, input and segmented control; 2px for stamps. Round forms are reserved for avatars, status dots and the dashed empty-state ring. Borders are 1px ruling lines; the page tab is rounded on its left only so it joins the page on its right. Recurring geometry is ruled: the 6px double rule (2px over 1px), the 3px double table-head underline, the dashed 2px stitch, the 1.5px stamp border with a 1px outline 1.5px outside it.

## Components

### Buttons
Ink stamps: flat, square-cornered, decisive.
- **Shape:** gently squared (4px web, 6px mobile).
- **Primary:** ink ground (#231813) with sheet text, inset 1px ink edge and a 1px ink lip. Sizes 32 / 40 / 48px tall with 12 / 16 / 20px padding; mobile 48px tall, 16px padding, 16px semibold.
- **Hover / Focus / Active:** hover mixes 14% indigo into the ink; focus is a 2px indigo outline offset 2px; active presses down 1px (web) or springs to 0.96 scale (mobile). Disabled at 50% (web) or 55% (mobile).
- **Secondary:** paper with a strong ruling border and card shadow; hover darkens the border to faint ink and the fill to sheet shade.
- **Ghost:** no fill, soft ink text, sheet-shade hover.
- **Danger:** critical fill (#c52c2a by day, #e86156 by night) with paper or leather text.

### Status Stamps
- **Style:** square (2px) stamp, 1.5px border in the tone's own ink plus a 55% outline 1.5px outside it, on a 70% wash of the tone; bold 11px text with a 12px icon for good (check), warning (clock), serious (triangle) and critical (shield).
- **State:** neutral stamps have no wash; info stamps are indigo. Nav counts are bare stamps in thread, or critical ink on the active paper tab. Mobile draws the same double ruling as two nested bordered views.

### Cards / Containers (Sheets)
- **Corner Style:** 5px web, 6px mobile.
- **Background:** paper sheet (#fefaee); leather sheet (#201511) at night.
- **Shadow Strategy:** Card at rest; linked sheets gain a strong border on hover.
- **Border:** 1px ruling line; mobile sheets may take an indigo, critical or good border as a tone.
- **Internal Padding:** 20px web (header 16px top, 12px bottom, ruled underneath), 16px mobile. A heading may carry an 18px ink-brown mark icon.

### Inputs / Fields
- **Style:** paper ground, 1px strong ruling border, 4px (web) or 6px (mobile) corners, 40px / 48px tall, 15px / 16px text, faint-ink placeholder, indigo caret. Labels sit above in 14px semibold soft ink; hints below in 12-13px faint ink.
- **Focus:** border turns indigo with a 3px indigo ring at 28% (no outline).
- **Error / Disabled:** mobile fields turn the border critical and print the message below in critical ink as an alert; web errors use the error note (critical wash, 35% critical border, alert icon). Mobile checkboxes are 22px, 3px corners, filled ink when checked.

### Navigation
- **Web:** the cloth binding. Wordmark plate at top (paper label plate with the cloth initial when inverted), grouped links with 11px uppercase thread group labels, 15px links 40px tall with 16px icons in thread; hover darkens the cloth by 15% black. The active page is one paper tab, page-coloured and rounded on its left, that slides between links (0.28s, cubic-bezier(0.16, 1, 0.3, 1)); on it the text is ink and the icon is mark. Account, AI status dot and theme switch sit at the foot under a dark hairline.
- **Mobile:** native stack headers on the page colour with Rozha One 20px titles and no shadow; a paper bottom tab bar with indigo active and faint-ink inactive icons (Ionicons).

### Headline Figure Sheet (signature)
A row of stats is one ledger sheet, not separate cards: the container shows its ruling colour through 1px gaps so the entries read as ruled columns and rows, with a 1px border, 5px (web) or 6px (mobile) corners and the card shadow; each entry drops its own frame. Each entry has a 13px label and optional mark icon over a hairline, then the figure in Rozha One. An entry needing attention turns its figure and icon serious. Web applies this automatically to any div whose children are stats; mobile wraps them in StatSheet.

### Page Title and Double Rule (signature)
Every page and the sign-in sheet open with a Rozha One title followed by a full-width double red rule (2px over 1px, 6px tall). The title inks in from 60% revealed to full over 0.5s (cubic-bezier(0.16, 1, 0.3, 1)); the rule draws from the left over 0.9s after 0.15s (mobile 0.8s after 0.12s).

### Motion
- Sheets settle on page open: web moves them up 12px over 700ms outExpo, staggered by position (max 360ms delay), only within 4s of navigation; the page column rises 6px over 0.35s. Mobile springs sheets up 24px, staggered 65ms (max 520ms).
- Entrances move and never fade, so content is visible if an animation never runs. Reduced motion removes every animation and transition.
- Loading: skeleton blocks shimmer between sheet shades on web; mobile shows the small ledger mark whose rules re-ink in a loop.

## Do's and Don'ts

### Do:
- **Do** put every page title in Rozha One over the full-width double red rule (2px over 1px).
- **Do** use the ink button (#231813, inverted to #f2e7ce at night) for the one primary action in a header or sheet.
- **Do** keep indigo (#3644a0) for links, focus, info and the active mobile tab.
- **Do** set a row of headline figures as one ruled sheet showing the line colour through 1px gaps.
- **Do** mark status with the square, double-ruled stamp in the tone's own ink on its wash.
- **Do** keep corners between 2px and 6px; round only avatars and dots.
- **Do** colour icons with mark (ink-brown by day, thread by night), and asset classes with their fixed series colour.
- **Do** animate by movement (translateY, scaleX for rules, clip for titles) and honour reduced motion.

### Don't:
- **Don't** use red for links, decoration or emphasis; it is for rules, losses and critical states.
- **Don't** fade content in, tilt sheets, or count figures up.
- **Don't** add glass, blur, glow, or decorative gradients; surfaces are opaque paper and cloth.
- **Don't** give stats separate floating cards when they sit in a row.
- **Don't** use pill-shaped badges for status.
- **Don't** change a series or status colour alone; they are validated as a set.
