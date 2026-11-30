---
name: Advisly — The Merchant's Ledger
description: A red bookcloth ledger whose ruled pages carry the books for India's investment advisers.
colors:
  cloth: "oklch(0.43 0.155 29)"
  cloth-deep: "oklch(0.33 0.12 28)"
  thread: "oklch(0.82 0.12 82)"
  page: "oklch(0.92 0.075 92)"
  page-shade: "oklch(0.86 0.1 86)"
  rule-red: "oklch(0.54 0.19 27)"
  ink: "oklch(0.22 0.02 45)"
  ink-soft: "oklch(0.4 0.035 50)"
  indigo: "oklch(0.4 0.14 272)"
typography:
  display-xl:
    fontFamily: "Rozha One, serif"
    fontSize: "280px"
    fontWeight: 400
    lineHeight: 0.86
    letterSpacing: "-0.02em"
  display-l:
    fontFamily: "Rozha One, serif"
    fontSize: "168px"
    fontWeight: 400
    lineHeight: 0.9
    letterSpacing: "-0.015em"
  display-m:
    fontFamily: "Rozha One, serif"
    fontSize: "104px"
    fontWeight: 400
    lineHeight: 0.95
    letterSpacing: "-0.01em"
  headline:
    fontFamily: "Rozha One, serif"
    fontSize: "72px"
    fontWeight: 400
    lineHeight: 1
  title:
    fontFamily: "Mukta, sans-serif"
    fontSize: "40px"
    fontWeight: 800
    lineHeight: 1.1
  body:
    fontFamily: "Mukta, sans-serif"
    fontSize: "32px"
    fontWeight: 400
    lineHeight: 1.35
  figure:
    fontFamily: "Mukta, sans-serif"
    fontSize: "40px"
    fontWeight: 600
    lineHeight: 1
    fontFeature: "\"tnum\" 1, \"lnum\" 1"
  label:
    fontFamily: "Mukta, sans-serif"
    fontSize: "22px"
    fontWeight: 600
    lineHeight: 1
    letterSpacing: "0.14em"
  hand:
    fontFamily: "Kalam, cursive"
    fontSize: "40px"
    fontWeight: 400
    lineHeight: 1.15
rounded:
  none: "0px"
  plate: "6px"
spacing:
  unit: "6px"
  rule: "54px"
  sm: "18px"
  md: "36px"
  lg: "72px"
  xl: "108px"
components:
  ledger-page:
    backgroundColor: "{colors.page}"
    textColor: "{colors.ink}"
    rounded: "{rounded.none}"
    padding: "72px 96px"
  label-plate:
    backgroundColor: "{colors.page}"
    textColor: "{colors.ink}"
    rounded: "{rounded.plate}"
    padding: "36px 72px"
  stamp:
    textColor: "{colors.indigo}"
    typography: "{typography.label}"
    rounded: "{rounded.none}"
    padding: "12px 18px"
  seal-line:
    textColor: "{colors.ink-soft}"
    typography: "{typography.label}"
---

# Design System: The Merchant's Ledger

## Overview

Advisly's world is the bahi-khata: the red bookcloth ledger that Indian traders open at the start of every financial year and keep by hand, in ruled columns, in black, red and indigo ink. The product's moat is a tamper-evident record of every regulated decision, so its brand is a ledger: every surface is a page, every figure is an entry, and every page is sealed to the one before it.

The system is committed, not decorative. Bookcloth owns covers and the moments that matter most (the cover, the ask, the close). Ruled turmeric paper owns everything else. Ink colours carry meaning and never decorate. Nothing is tilted: entries sit square on the rule, the way a careful clerk writes.

**Not this:** fintech dark mode with a neon accent; cream paper with an italic serif; a festival poster. No religious marks, deities or auspicious symbols from real bahi-khatas appear anywhere.

## Colors

Strategy: **Committed.** Bookcloth red and ruled paper each own whole regions; the inks are the only accents, and each has one job.

- **Cloth** `oklch(0.43 0.155 29)` and **Cloth deep** `oklch(0.33 0.12 28)`: the binding. Full-bleed on cover, ask and close; the frame around every page.
- **Thread** `oklch(0.82 0.12 82)`: saffron binding thread. Stitching, and the only text colour on cloth besides the label plate's ink.
- **Page** `oklch(0.92 0.075 92)` and **Page shade** `oklch(0.86 0.1 86)`: turmeric-tinted ledger paper and its shaded ruling bands.
- **Rule red** `oklch(0.54 0.19 27)`: column rules, double totals, and losses. Never used for emphasis that isn't a rule or a loss.
- **Ink** `oklch(0.22 0.02 45)`: every figure and heading on paper.
- **Ink soft** `oklch(0.4 0.035 50)`: secondary text on paper (tinted brown, never grey).
- **Indigo** `oklch(0.4 0.14 272)`: the adviser's hand. Annotations, circled entries, stamps.

The ink key is declared on the page and holds everywhere: red is a rule or a loss, black is a figure, indigo is a human note.

## Typography

- **Display: Rozha One** (Indian Type Foundry). A heavy, high-contrast face with a Devanagari-trained hand, used for every headline and every figure that should stop the reader. One weight; scale does the work.
- **Text: Mukta** (Ek Type) at 400, 600 and 800. Column heads, entries, body and labels. Figures use tabular, lining numerals so columns align.
- **Hand: Kalam** (Indian Type Foundry). Indigo annotations in the margin, never more than one line per note.

On the 1920 × 1080 slide canvas: display 280 / 168 / 104, headline 72, title 40, body 32, figure 40, label 22, hand 40 (px). Body never drops below 28px on the canvas (about 14pt on a projected slide). Display tracking floor is −0.02em.

## Layout

- **Canvas:** a fixed 1920 × 1080 stage, scaled uniformly to the viewport and letterboxed in cloth deep.
- **Binding frame:** every slide sits in the same book. Page slides keep a 40px cloth margin and a 112px stitched spine on the left; cloth slides are the binding itself.
- **Ruling:** a 54px rule pitch is the baseline grid. Text and figures sit on rules.
- **Ledger columns:** Date 220px, Particulars (flexible), Amount 440px, separated by double red rules. Slides that need other structures (splits, bento accounts, charts, a cross-ruled matrix) still draw their divisions as rules.
- **Spacing:** 6px unit; 18 / 36 / 72 / 108 steps. More space above a heading than below it.
- **Words:** 45 at most per slide; one oversized figure or line per slide carries the hierarchy.

## Elevation & Depth

Flat paper on cloth. A page lifts off the binding with one soft shadow: offset downward, wide blur, a near-neutral dark (`oklch(0.13 0.015 30 / .55)`), never a red-tinted glow. Nothing else casts a shadow. Depth inside a page comes from ink weight and the shaded ruling band, never from cards.

The book is physical in motion too. A page turn rotates the current leaf around the spine (perspective 5600px, 1150ms, `cubic-bezier(.45,.05,.22,1)`), with no skew; lighting darkens the lifting leaf, the plain ruled reverse shows past halfway, and the leaf casts a shrinking shadow across the page beneath. Page-edge stacks beside the sheet grow on the left and shrink on the right as the book advances. Reduced motion swaps all of it for a 320ms crossfade.

## Shapes

Square-cornered pages and rules. The label plate on the cover is the one rounded object (6px). Stamps are square double-bordered boxes. Hand-drawn indigo circles and underlines are SVG strokes with slightly uneven pressure. Nothing is rotated.

## Components

- **Ledger page:** paper, 54px ruling, red margin rules, page number and seal line in the footer.
- **Ledger row:** Particulars on the left, figure right-aligned in the Amount column, a single rule under each entry and a double red rule under a total.
- **Seal line:** `Sealed p.04 · 9c1f…a07e ← 4b7d…12e0`. A real SHA-256 of the page's content chained to the previous page's seal, computed live.
- **Label plate:** paper plate set into the cloth cover, carrying the name and khata number.
- **Stamp:** square, double-bordered, indigo, uppercase label type. Marks an entry as live, verified or sealed.
- **Leader annotation:** a thin indigo line from a figure to a Kalam note in the margin.
- **Spine bookmark:** a saffron ribbon down the spine whose position shows progress through the book.
- **Bar chart:** bars are drawn as ruled ink, vertical hatching inside a black outline, figures set above in Rozha One. The winning bar is emphasised by a heavier outline, never by red.
- **Ink key in practice:** wins, totals and the ask are always ink black; red appears only on rules, operators and losses (for example −₹45,767, −33%).

## Do's and Don'ts

- **Do** put every number in a column, on a rule, with its unit.
- **Do** keep ink colours to their jobs: red for rules and losses, black for figures, indigo for the human hand.
- **Do** seal every page to the previous one.
- **Don't** rotate stamps, plates or boxes. Everything sits square.
- **Don't** use bullet lists, icon-card rows, gradients, glow, or glass.
- **Don't** use religious marks, deities, swastikas or auspicious inscriptions from traditional ledgers.
- **Don't** put an eyebrow label above a headline; the headline stands alone.
