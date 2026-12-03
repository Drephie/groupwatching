---
name: groupwatching
description: Watch together from different homes; bowling night, everyone a lit row on the score monitor.
colors:
  lane-navy: "#0b1222"
  monitor-panel: "#111a2e"
  monitor-panel-raised: "#152039"
  header-band: "#0e1628"
  window-head: "#131d33"
  input-well: "#17223b"
  rule-line: "#1f2c48"
  rule-line-strong: "#2c3d61"
  tonal-button: "#1a2540"
  tonal-button-hover: "#233154"
  chalk-text: "#eef2fb"
  muted-slate: "#95a2c0"
  amber-led: "#ffc23d"
  amber-led-soft: "#ffd36b"
  on-amber: "#2a1a00"
  stage-black: "#000000"
  plate-ink: "#14101c"
  pin-ink: "#16121f"
  pin-paper: "#f7f3ea"
  signal-red: "#e5484d"
  ball-red: "#ff4d5e"
  ball-orange: "#ff8a2b"
  ball-yellow: "#ffc53d"
  ball-lime: "#9be35a"
  ball-mint: "#3fe0b0"
  ball-sky: "#35c8ff"
  ball-blue: "#4f7bff"
  ball-violet: "#a07bff"
  ball-pink: "#ff5cc8"
  ball-coral: "#ff8f7a"
typography:
  display:
    fontFamily: "Bowlby One, -apple-system, BlinkMacSystemFont, system-ui, Segoe UI, Roboto, Helvetica Neue, sans-serif"
    fontSize: "44px"
    fontWeight: 400
    lineHeight: 1.02
    letterSpacing: "-0.01em"
  headline:
    fontFamily: "Bowlby One, -apple-system, BlinkMacSystemFont, system-ui, sans-serif"
    fontSize: "30px"
    fontWeight: 400
    lineHeight: 1
  title:
    fontFamily: "-apple-system, BlinkMacSystemFont, system-ui, Segoe UI, Roboto, Helvetica Neue, sans-serif"
    fontSize: "22px"
    fontWeight: 700
    lineHeight: 1.1
    letterSpacing: "-0.02em"
  title-sm:
    fontFamily: "-apple-system, BlinkMacSystemFont, system-ui, Segoe UI, Roboto, Helvetica Neue, sans-serif"
    fontSize: "17px"
    fontWeight: 700
    lineHeight: 1.3
  body:
    fontFamily: "-apple-system, BlinkMacSystemFont, system-ui, Segoe UI, Roboto, Helvetica Neue, sans-serif"
    fontSize: "14px"
    fontWeight: 400
    lineHeight: 1.4
  body-chat:
    fontFamily: "-apple-system, BlinkMacSystemFont, system-ui, Segoe UI, Roboto, Helvetica Neue, sans-serif"
    fontSize: "13.5px"
    fontWeight: 400
    lineHeight: 1.45
  label:
    fontFamily: "-apple-system, BlinkMacSystemFont, system-ui, Segoe UI, Roboto, Helvetica Neue, sans-serif"
    fontSize: "12.5px"
    fontWeight: 600
    lineHeight: 1.3
  label-button:
    fontFamily: "-apple-system, BlinkMacSystemFont, system-ui, Segoe UI, Roboto, Helvetica Neue, sans-serif"
    fontSize: "13px"
    fontWeight: 500
    lineHeight: 1
  plate:
    fontFamily: "-apple-system, BlinkMacSystemFont, system-ui, Segoe UI, Roboto, Helvetica Neue, sans-serif"
    fontSize: "11px"
    fontWeight: 700
    lineHeight: 1
    letterSpacing: "0.06em"
  numeric:
    fontFamily: "-apple-system, BlinkMacSystemFont, system-ui, Segoe UI, Roboto, Helvetica Neue, sans-serif"
    fontSize: "12px"
    fontWeight: 400
    fontFeature: "tnum"
  mono:
    fontFamily: "ui-monospace, SF Mono, Menlo, Consolas, monospace"
    fontSize: "12.5px"
    fontWeight: 400
rounded:
  sm: "6px"
  inner: "7px"
  md: "8px"
  well: "10px"
  lg: "12px"
  xl: "16px"
  pill: "999px"
  ball: "50%"
spacing:
  hair: "2px"
  xs: "4px"
  sm: "6px"
  md: "8px"
  lg: "12px"
  xl: "16px"
  2xl: "24px"
  3xl: "32px"
components:
  button-tonal:
    backgroundColor: "{colors.tonal-button}"
    textColor: "{colors.chalk-text}"
    typography: "{typography.label-button}"
    rounded: "{rounded.md}"
    padding: "0 12px"
    height: "32px"
  button-tonal-hover:
    backgroundColor: "{colors.tonal-button-hover}"
  button-primary:
    backgroundColor: "{colors.amber-led}"
    textColor: "{colors.on-amber}"
    typography: "{typography.label-button}"
    rounded: "{rounded.md}"
    padding: "0 12px"
    height: "32px"
  button-icon:
    backgroundColor: "transparent"
    textColor: "{colors.muted-slate}"
    rounded: "{rounded.md}"
    size: "32px"
  button-icon-hover:
    backgroundColor: "{colors.tonal-button}"
    textColor: "{colors.chalk-text}"
  button-play:
    backgroundColor: "{colors.amber-led}"
    textColor: "{colors.on-amber}"
    rounded: "{rounded.ball}"
    size: "36px"
  input:
    backgroundColor: "{colors.input-well}"
    textColor: "{colors.chalk-text}"
    typography: "{typography.body}"
    rounded: "{rounded.md}"
    padding: "0 10px"
    height: "34px"
  input-well:
    backgroundColor: "{colors.input-well}"
    rounded: "{rounded.well}"
    padding: "3px"
  window-head:
    backgroundColor: "{colors.window-head}"
    textColor: "{colors.muted-slate}"
    typography: "{typography.label}"
    height: "36px"
    padding: "0 4px 0 12px"
  top-bar:
    backgroundColor: "{colors.header-band}"
    height: "56px"
    padding: "0 12px 0 16px"
  name-plate:
    textColor: "{colors.plate-ink}"
    typography: "{typography.plate}"
    height: "22px"
    padding: "0 8px"
  dialog:
    backgroundColor: "{colors.monitor-panel}"
    textColor: "{colors.chalk-text}"
    rounded: "{rounded.xl}"
    padding: "24px"
---

# Design System: groupwatching

## Overview

**Creative North Star: "The Lane-Night Score Monitor"**

The room is the overhead monitor at a bowling alley on a Friday night, and your friends are the bowlers on it. Each person owns one saturated bowling-ball colour, and that colour carries them everywhere: their name in chat, the outline of their call tile, the full-width name plate along the bottom of the tile, and the body of their lil guy, a bowling-pin character with pin stripes. When someone talks, their plate lights up and shows level bars, the way a lane's row lights on the score screen when it is their frame. The grey call app with one accent colour is the thing this refuses.

Everything you operate stays plain. The interface is the device's own system font, ordinary tonal buttons and quiet icon buttons on a dark, tinted lane-night ground. The world enters only through four channels: the room theme palette, Bowlby One on a handful of big signage titles, the person colours, and the plates. The video stage is always true black and nothing decorative sits on or around it while it plays.

Density is that of a working tool: 32px controls, 36px window heads, a 56px top bar, a 4px-based rhythm. Personality is earned by the people in the room, not by ornament around the controls.

**Key Characteristics:**
- Five per-room themes (Strike default, Cosmic, Arcade, Diner, Maple) swapped by one `data-theme` attribute; every surface reads CSS variables.
- Ten bowling-ball person colours, one per person, unique in the room; one colour, four places.
- Bowlby One for signage only; system UI for everything interactive; tabular figures for time and percentages.
- Score-monitor name plates: solid person colour, dark ink, uppercase tracked caps, lit with level bars while talking.
- A true-black video stage that ignores the theme.

## Colors

A dark, tinted lane-night ground per theme with one LED accent and a cooler or softer second accent, against which ten loud ball colours mark the people.

The frontmatter records Strike, the default theme. Each theme defines the same 15 roles (`--bg`, `--panel`, `--panel2`, `--head`, `--head2`, `--input`, `--border`, `--border2`, `--btn`, `--btn-hover`, `--text`, `--muted`, `--accent`, `--accent2`, `--on-accent`) in `public/style.css`; new UI must use the roles, never a theme's literal hex.

### Primary
- **Amber LED** (Strike `--accent`): the score-monitor light. Primary buttons, the play button, focus rings, the selected theme or swatch outline, the active settings tab underline, input focus borders.
- **Soft Amber** (Strike `--accent2`): the "lit" read of the accent. Text and icons on tinted toggles, slider fills, gutter hover lines, the fallback name colour.

### Secondary: the person colours
- **Ball Red, Ball Orange, Ball Yellow, Ball Lime, Ball Mint, Ball Sky, Ball Blue, Ball Violet, Ball Pink, Ball Coral** (frontmatter `ball-*`, the `AV.body` array in `public/app.js`): one per person, exposed to CSS as `--uc`. Used for the chat name, the tile outline, the name plate fill, the lil guy's body, the presence dot in the user list and `/makeitrain` text. Never used for controls.

### Neutral
- **Lane Navy** (`--bg`): page ground, gutters, the outer ring of the focus ring.
- **Monitor Panel / Raised** (`--panel`, `--panel2`): chat window, dialogs, popovers / the call strip.
- **Header Band / Window Head** (`--head`, `--head2`): the top bar and player controls / the head row of each window.
- **Input Well** (`--input`): text fields, the link loader and chat form wells.
- **Rule Line / Strong** (`--border`, `--border2`): 1px dividers / field and dialog edges.
- **Tonal Button / Hover** (`--btn`, `--btn-hover`): the default button and its hover.
- **Chalk Text / Muted Slate** (`--text`, `--muted`): primary copy / labels, window titles, hints.
- **Stage Black** (#000): the video stage and tile backing in every theme.
- **Plate Ink**: text on every name plate, any person colour.
- **Pin Ink / Pin Paper**: features, hats and pin stripes inside the lil guy SVG.
- **Signal Red**: muted-mic badge and camera-off button on tiles.

### The other four themes

| Theme | Ground (`--bg`) | Panel | Text | Muted | Accent | Accent 2 | On accent |
|---|---|---|---|---|---|---|---|
| Cosmic (blacklight) | #0e0a1c | #160f2c | #f2edff | #a79bd0 | #ff4fb0 | #5ef0ff | #2b0019 |
| Arcade (teal carpet) | #06201f | #0a2a29 | #e8fbf7 | #8cbcb4 | #ff8a3d | #ffb36b | #2b1000 |
| Diner (cherry booth) | #1a0a0e | #241015 | #fdeef0 | #c99ca5 | #ff4d6d | #7cf5cf | #2b0008 |
| Maple (lane wood, light) | #ecd6ae | #f7ead0 | #2a1a0c | #5e4329 | #c8102e | #a50d26 | #ffffff |

### Named Rules
**The One Colour, Four Places Rule.** A person's ball colour is their name in chat, their tile outline, their plate and their lil guy's body. Never introduce a fifth meaning for it, and never give a person a second colour.

**The People Are Loud, Controls Are Not Rule.** Ball colours belong to people only. Controls use the theme's tonal roles and the single accent.

**The Maple Exception Rule.** Maple is the one light theme. Anything that puts accent or person colour as text on a light ground darkens it there: tinted toggles use #7a0a1c, chat names mix the person colour 50% toward black.

## Typography

**Display Font:** Bowlby One (self-hosted woff2, `font-display: swap`, falls back to the system UI stack)
**Body Font:** system UI (SF Pro on Apple, Segoe UI, Roboto)
**Mono Font:** ui-monospace (SF Mono, Menlo, Consolas)

**Character:** A fat, friendly alley-signage face used sparingly for the few things you read from across the room, paired with the operating system's own face for everything you click, so the tool feels native and the signage feels like a place.

### Hierarchy
- **Display** (Bowlby One 400, 44px, 1.02; 40px under 760px): the join card title only.
- **Headline** (Bowlby One 400, 28-36px, 1): the empty-stage message, the drop-subtitles target, the unsupported-device page, and `/makeitrain` drops (20-56px, randomised).
- **Title** (system 700, 22px, 1.1, -0.02em): the room name in the top bar. **Title small** (system 700, 17px): small dialog headings.
- **Body** (system 400, 14px, 1.4): the default. Chat runs at 13.5px / 1.45; notes and dialog copy at 12.5-13.5px / 1.5 in muted.
- **Label** (system 600, 12.5px, muted): window titles, settings part headings, form labels. Buttons are system 500, 13px (12px inside window heads).
- **Plate** (system 700, 11px, 0.06em tracking, uppercase): name plates on tiles (12px on the settings preview card). The only uppercase text in the interface besides emoji category labels.
- **Numeric** (system 12px, tabular figures): the time label, subtitle offset, mic volume percentage.

### Named Rules
**The Signage Only Rule.** Bowlby One appears only on big, read-once titles (join, empty stage, drop target, unsupported page, rain). Never on buttons, labels, inputs, chat or the top bar room name.

**The Tabular Clock Rule.** Any number that changes while you watch (time, offsets, percentages) uses tabular figures so it does not jitter.

## Layout

A fixed app shell, not a page. The top bar (56px) holds the title, a centred link-loader well (max 760px) and the right-hand group (Invite, Chat and Call toggles, Settings). Below it, `#main` is laid out absolutely by `app.js`: the video stage with its 52px control bar, the call strip docked under it, chat docked on the right. Gutters between them are wide hit areas with a 1px line that turns accent-soft and 2px on hover or drag. Chat and tiles can float; floating things get radius, a strong border and a drop shadow.

Spacing sits on a 4px grid with 6px as the common gap between related controls (buttons, swatches, theme picks), 8px between groups, 12-16px for panel padding, 24-32px for dialog and join card padding.

Responsive: under 1000px the top bar drops button labels to icons and hides the brand line; under 760px the bar wraps with the loader on its own row and time and volume leave the controls; under 640px the settings grid stacks. Touch pointers get 16px inputs. Phones and tablets get a "not supported yet" page instead of the app.

## Elevation & Depth

Docked surfaces are flat and separated by tone and 1px rules: ground, panel, raised panel and head bands step in lightness within the theme hue. Shadows appear only when something leaves the dock or sits above the room: floating chat and tiles, popovers, dialogs, the join card. Shadows are long, soft and negative-spread, always near-black.

### Shadow Vocabulary
- **Dialog** (`box-shadow: 0 30px 80px -20px #000c`): settings, agreement and report dialogs. Backdrop `#0009` with a 3px blur.
- **Floating** (`box-shadow: 0 20px 50px -10px #000c`): floating chat, the subtitles popover.
- **Popover / floating tile** (`box-shadow: 0 16px 40px -8px #000b` / `#000d`): emoji picker, floating call tiles.
- **Join card** (`box-shadow: 0 24px 60px -20px #0008`): over a faint accent glow at the top of the ground.
- **Focus ring** (`box-shadow: 0 0 0 2px var(--bg), 0 0 0 4px var(--accent)`): every focusable button, select and checkbox.
- **Ball shading** (`box-shadow: inset -3px -3px 0 #0002`): bowling-ball swatches only, to read as a sphere.

### Named Rules
**The Flat Until Floated Rule.** A docked surface has no shadow. It gets one when it floats or overlays.

**The Ball Shading Rule.** The hard inset corner shade belongs to bowling-ball swatches (and the ball in theme previews). It is a depiction of a ball, not a general depth device; no other component uses a hard offset shadow.

## Shapes

Gently rounded, never pill-shaped controls. Radius scale 6 / 8 / 12 / 16 (sm, md, lg, xl): 8px buttons and fields, 12px floating windows and popovers, 16px dialogs and the join card, 6px small chips and emoji cells. Wells nest concentrically: a 10px well with 3px padding holds 7px inner buttons and fields (the link loader, the chat form), and call tiles share the 10px well radius. Circles are reserved for the play button, mic and camera badges, slider thumbs and bowling-ball swatches. Pills (999px) are only for transient overlays on the video (status, per-person volume).

Tile outlines carry state in their stroke: 2px solid person colour in the call, 3px while talking, 2px dashed and 55% opacity when not in the call.

## Components

### Buttons
Three styles, one motion: everything steps up 1px on hover (fine pointers only) and sinks 1px with a 0.985 scale on press.
- **Shape:** gently rounded (8px), 32px tall, 12px side padding, 6px icon gap; 28px inside window heads.
- **Tonal (default):** tonal button fill, 1px rule-line border, chalk text.
- **Primary:** amber LED fill, no border, on-accent text; hover mixes 14% of the text colour in. Disabled primary falls back to tonal with muted text, full opacity.
- **Icon:** 32px square, transparent, muted; hover fills tonal and brightens to text.
- **Toggle (Chat / Call / Mic / Camera):** off is transparent with a rule border and muted text; on is a 16% accent tint, 40% accent border, accent-soft text.
- **Play:** 36px circle, primary colours, filled glyph.
- **Leave call:** tonal at rest; on hover turns red with white text.

### Inputs / Fields
- **Style:** input-well fill, 1px strong rule border, 8px radius, 34px tall (40px on the join card and room settings).
- **Focus:** border turns accent; no glow. Wells (link loader, chat form) take the accent border via focus-within and their inner field stays borderless.
- **Select:** same field with a custom chevron.
- **Sliders:** 4px track at 18% text, filled with accent-soft to the value; 12px white thumb that grows 1.25x on hover and takes the focus ring.

### Windows (chat, call strip)
- **Head:** 36px window-head band, 12.5px semibold muted title, 1px rule beneath, controls right-aligned, close (minus) last.
- **Body:** panel (chat) or raised panel (call strip). Chat lists newest at the bottom near the input; system lines are centred, 12px, muted.

### Call tile and name plate (signature)
The score-monitor row. A black tile (10px radius) with a camera feed or, when the camera is off, the person's lil guy standing on the bottom edge over their chosen background. The person colour draws a 2px outline and fills a full-width 22px plate along the bottom: 11px bold uppercase tracked name in plate ink. While talking the plate brightens (`brightness(1.12) saturate(1.15)`), three 3px level bars animate at the right end (0.7s alternate, frozen under reduced motion) and the outline thickens to 3px. Not in the call: dashed outline, 55% opacity, plate becomes translucent black with white text. Hover reveals glassy round controls (own tile) or a pill volume slider (others).

### Lil guy (signature)
A bowling pin in the person colour with two pin-paper stripes across the neck and a soft white highlight on the head; features and hats drawn in pin ink and pin paper. Built from integers only (body, background, hat, eyes, mouth indexes). Full view stands on the bottom edge for tiles and the preview card; head view crops the face for option thumbnails. Must read at about 120px.

### Settings dialog
16px-radius dialog, two tabs (Your lil guy / Room) with a 2px accent underline on the selected tab, footer with a muted note and Cancel / Save. The lil guy tab shows a sticky preview card (person-colour outline and plate) beside the part pickers: ball swatches (28px circles with three finger holes and ball shading), square background swatches, and an 8-column grid of option thumbnails. Selection is a 2px accent outline offset from the item.

### Theme picker
Five equal buttons, each with a miniature drawn from its own theme's variables: ground, a header band strip, a person plate bar in accent-soft and an accent ball. Selected gets a 2px accent ring.

### /makeitrain
A chat message beginning `/makeitrain` drops its text (max 40 characters, max 3 concurrent) across every screen in Bowlby One in the sender's person colour, with a dark 1.5px stroke and soft shadow, falling and turning over 2.4-4.2s. Reduced motion replaces the fall with a still fade in place.

## Do's and Don'ts

### Do:
- **Do** read every colour from the theme roles (`var(--accent)`, `var(--panel)`...) so all five themes work; check new UI in Maple, the one light theme.
- **Do** give anything that represents a person their `--uc` colour, and nothing else.
- **Do** put name plates in plate ink on the solid person colour, 11px bold uppercase with 0.06em tracking.
- **Do** keep the video stage and tile backing true black in every theme.
- **Do** use the shared button motion (1px up on hover, 1px down and 0.985 on press, 150ms `cubic-bezier(.2,.8,.2,1)`), and gate hover effects behind `(hover: hover) and (pointer: fine)`.
- **Do** honour `prefers-reduced-motion` for anything that loops or travels (level bars, rain).

### Don't:
- **Don't** use Bowlby One on controls, labels, chat or anything you operate.
- **Don't** use ball colours for buttons, links or status; they are people.
- **Don't** costume the controls: no bowling icons, lane stripes or pin shapes outside the lil guy and ball swatches. The world gets palette, signage type, density and the plates.
- **Don't** put shadows on docked surfaces, or hard offset shadows anywhere except ball swatches.
- **Don't** place decoration on or around the playing video.
- **Don't** hard-code a theme hex in a component; add or reuse a role.
