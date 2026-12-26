---
name: Strata
description: A browser-local FDM slicer with a measured build plate and a compact print inspector.
colors:
  blue: "#2864e8"
  blue-hover: "#1d56d8"
  blue-pressed: "#154ac9"
  tint: "#eaf1ff"
  filament: "#FF753F"
  travel: "#76a0d4"
  walls: "#f27639"
  infill: "#6283ed"
  solid-layers: "#e5aa36"
  supports: "#27b791"
  adhesion: "#ae79dc"
  other: "#9ba1ad"
  warning: "#fff3df"
  outside: "#e44352"
  viewer: "#f2f5f9"
  surface: "#fff"
  ink: "#192436"
  muted: "#627087"
  line: "#e1e6ee"
  field: "#d7dee8"
  hover: "#f2f5fa"
  disabled: "#cad5e6"
  disabled-ink: "#56677f"
  button-ink: "#29374d"
  track: "#e3e9f1"
typography:
  headline:
    fontFamily: "'Inter Variable', Inter, -apple-system, BlinkMacSystemFont, 'Segoe UI', sans-serif"
    fontSize: "25px"
    fontWeight: 680
    lineHeight: 1.25
    letterSpacing: "-0.037em"
  dialog-title:
    fontFamily: "'Inter Variable', Inter, -apple-system, BlinkMacSystemFont, 'Segoe UI', sans-serif"
    fontSize: "18px"
    fontWeight: 640
    letterSpacing: "-0.03em"
  title:
    fontFamily: "'Inter Variable', Inter, -apple-system, BlinkMacSystemFont, 'Segoe UI', sans-serif"
    fontSize: "15px"
    fontWeight: 640
    lineHeight: 1.4
    letterSpacing: "-0.023em"
  body:
    fontFamily: "'Inter Variable', Inter, -apple-system, BlinkMacSystemFont, 'Segoe UI', sans-serif"
    fontSize: "14px"
    fontWeight: 450
    letterSpacing: "-0.012em"
  label:
    fontFamily: "'Inter Variable', Inter, -apple-system, BlinkMacSystemFont, 'Segoe UI', sans-serif"
    fontSize: "13px"
    fontWeight: 450
    lineHeight: 1.35
  button:
    fontFamily: "'Inter Variable', Inter, -apple-system, BlinkMacSystemFont, 'Segoe UI', sans-serif"
    fontSize: "13px"
    fontWeight: 580
  sample:
    fontFamily: "'Inter Variable', Inter, -apple-system, BlinkMacSystemFont, 'Segoe UI', sans-serif"
    fontSize: "13.5px"
    fontWeight: 600
    lineHeight: 1.3
  code:
    fontFamily: "ui-monospace, 'SFMono-Regular', Consolas, monospace"
    fontSize: "12px"
    lineHeight: "22px"
    letterSpacing: "0"
rounded:
  chip: "6px"
  field: "7px"
  button: "8px"
  sample: "9px"
  popover: "11px"
  dialog: "16px"
  circle: "50%"
spacing:
  tight: "4px"
  icon: "8px"
  field: "10px"
  sample: "12px"
  row: "15px"
  inspector: "22px"
  header: "24px"
components:
  button-primary:
    backgroundColor: "{colors.blue}"
    textColor: "{colors.surface}"
    typography: "{typography.button}"
    rounded: "{rounded.button}"
    padding: "0 15px"
  button-primary-hover:
    backgroundColor: "{colors.blue-hover}"
  button-primary-active:
    backgroundColor: "{colors.blue-pressed}"
  button-primary-disabled:
    backgroundColor: "{colors.disabled}"
    textColor: "{colors.disabled-ink}"
  button-secondary:
    backgroundColor: "{colors.surface}"
    textColor: "{colors.button-ink}"
    typography: "{typography.button}"
    rounded: "{rounded.button}"
    padding: "0 15px"
  button-text:
    textColor: "{colors.blue}"
  button-icon:
    rounded: "{rounded.field}"
    size: "34px"
  button-icon-selected:
    textColor: "{colors.blue}"
    backgroundColor: "{colors.tint}"
  mode-nav:
    backgroundColor: "{colors.surface}"
  mode-nav-selected:
    textColor: "{colors.blue}"
  number-field:
    backgroundColor: "{colors.surface}"
    textColor: "{colors.ink}"
    rounded: "{rounded.field}"
    padding: "0 10px"
    width: "126px"
    height: "34px"
  nozzle-chip:
    backgroundColor: "{colors.surface}"
    textColor: "{colors.ink}"
    rounded: "{rounded.chip}"
    padding: "6px 9px"
  nozzle-chip-selected:
    backgroundColor: "{colors.blue}"
    textColor: "{colors.surface}"
  sample-row:
    textColor: "{colors.ink}"
    rounded: "{rounded.sample}"
    padding: "11px 12px"
    width: "100%"
  play-button:
    backgroundColor: "{colors.blue}"
    textColor: "{colors.surface}"
    rounded: "{rounded.circle}"
    size: "34px"
  layer-scrubber:
    backgroundColor: "{colors.surface}"
    rounded: "{rounded.popover}"
    padding: "{spacing.tight}"
---

# Design System: Strata

## Overview

**Creative North Star: "The Matte Sample Board"**

Strata puts the part on a softly lit, measured surface. The grid shows scale, a shadow shows where the part meets the bed, and the color of the spool carries through to the model. White controls around the plate give the eye a steady reference as the camera moves.

The inspector pairs small pictures with useful measurements. A printer comes with its nozzle and build volume. A spool comes with both temperatures. Short labels and aligned numerals make it easy to compare settings without losing sight of the geometry.

**Key Characteristics:**

- A cool porcelain background and a graphite type palette.
- Blue controls around a model whose color belongs to the selected material.
- Compact two-line selectors with recognizable printer and spool images.
- A persistent action bar and a separate scrolling inspector.

## Colors

The interface uses cool neutrals and one strong blue. The print itself carries a wider range of colors.

### Primary

- **Selection blue** marks the main action, active tab, checked switch and filled portion of a slider. Darken it on hover and again on press.
- **Pale blue** groups the chosen printer or tool. A solid blue nozzle button identifies the exact preset within that group.

### Secondary

- **Filament orange** is the starting material color. The swatch, spool and in-bounds model change together.
- **Toolpath colors** distinguish travel, walls, infill, solid layers, supports, adhesion and other moves. Match each legend swatch to its path. In speed mode, show a blue-to-orange scale with its numerical endpoints.

### Tertiary

- **Pale amber** sits behind print issues and slicer warnings. Warm diagonal lines mark excluded bed regions. **Coral red** identifies a part outside the printable area.

### Neutral

- **Porcelain** surrounds the bed. A subtle radial change in brightness separates the center of the viewport from its edges.
- **White** frames the header, inspector, dialogs and floating controls. **Graphite** carries names and values. **Slate** carries units, dimensions and help.
- **Divider gray** separates sections. Use the slightly deeper **field gray** for interactive boundaries. Disabled primary actions have a blue-gray fill and darker text.

**The Material Color Rule.** Changing the filament changes the spool and model together. Keep the control palette independent of that choice.

## Typography

Use the bundled Inter Variable face for the interface. The compact scale relies on weight and spacing to separate levels. Tabular figures stabilize dimensions, temperatures and elapsed time.

- **Import heading** (25px, 680) identifies the empty plate action. It fits on a single line at typical desktop widths and drops to 22px on phones.
- **Dialog and section titles** (18px and 15px, 640) sit directly above their controls.
- **Interface text** (14px, 450) sets the baseline. Setting labels (13px) sit beside slightly heavier editable numbers (520). Selectors give the name (13.5px, 600) more prominence than the supporting measurements (11.5–12px).
- **G-code** uses a monospace face (12px on 22px lines). Keep the line numbers aligned in a sticky gutter and highlight the current move across both columns.

**The Measurement Rule.** Keep the unit next to its value, outside the editable digits. Use tabular figures in the inspector and timeline.

## Layout

The workspace fills the dynamic viewport. At full size a white header (68px) spans the plate and inspector. Center the two modes in the window. Keep the project name on the left and history, help and import on the right.

The inspector starts at 354px wide. Its sections use generous side insets (22px), an even gap between basic settings (15px) and smaller gaps within a control (4–12px). The controls scroll independently above the action bar. The canvas takes the remaining width.

- At widths of 1280px, 1140px and 900px the desktop inspector narrows to 332px, 316px and 300px respectively. Shorter windows also reduce the header and row spacing.
- At 780px or narrower, or up to 1024px wide and 540px high, the inspector opens as a bottom sheet. Keep Settings or Details beside the main action. The sheet scrolls above the bar, with a height cap of 70dvh and room for the header.
- Tall portrait screens place the import mark on the plate and the actions below it. After import, the editing tools form a horizontal row. Short landscape screens consolidate the header into one row.
- At 510px or narrower, the printer filter fields stack and nozzle options wrap below their printer. Keep the printer name readable across lines in the picker.

## Elevation & Depth

The plate has a layered edge and a soft shadow that follows its actual outline. Its orthographic camera preserves scale across the grid. A view change eases to the selected orientation over 290ms. Reduced motion makes that change immediate and turns off CSS transitions and animations.

**The Floating Tools Rule.** Separate fixed panels with fine lines. Use a shallow shadow for controls over the plate, a deeper shadow for menus and transform editors, and a dimmed backdrop for dialogs.

## Shapes

Compact corners distinguish nozzle choices (6px), fields and icon buttons (7px), actions (8px) and printer or material selectors (9px). Popovers use an 11px radius. Dialogs use 16px and the sheet rounds only its top corners (18px). Circles identify play, slider handles, switch thumbs and color swatches.

Use outlined SVG icons with rounded joins. The stacked blue mark, import cube and view cube repeat the geometry of the plate. The spool uses shaded rims and winding lines to show its material color.

## Components

### Actions and navigation

Use the blue button for the next action. On an empty plate, pair Choose file with the quieter Try example button. The standard button has a minimum height of 38px. The desktop import pair grows to 41px and the full-size inspector action to 45px. Keep the export menu attached to the right edge of Export G-code.

Prepare and Preview use an icon, label and blue underline on the active mode (3px on desktop, 2px on mobile). A selected editing tool gets blue ink on a pale blue square. Keep a visible keyboard outline (3px, offset 2px) on buttons. Color and border changes take 150ms, shortening to 50ms on press.

### Printer and filament selectors

Set a compact image (44px) beside a name and a second line of specifications. Put the chevron at the far end. The picker keeps search and filters above a scrolling list. Highlight the chosen row and mark the selected nozzle or filament within it.

### Settings

Align labels left and controls right. Number fields and selects share a 34px desktop height. A blue border and soft ring show focus. An invalid edit shows the allowed range beside a warm border. Expose a reset action beside an overridden setting. Pair the infill percentage with a full-width slider.

### Plate and playback

Draw the grid from bed dimensions and strengthen every fifth line. Rectangular beds carry coordinate marks along the front and left edges. Soften the center of an empty plate behind the import prompt. Keep the scene visible beneath tools and progress feedback.

In Preview, place the vertical layer control on the right and the horizontal timeline along the bottom. Show layer count, Z height and elapsed time above playback controls. A white thumb with a blue rim marks position on each track. Label visibility controls with a swatch, line type and eye icon.

## Do's and Don'ts

### Do

- **Do** pair the selected machine and material with their current specifications.
- **Do** keep the main action visible while settings or print details scroll.
- **Do** show the layer number and its Z position in millimeters during playback.

### Don't

- **Don't** recolor controls to match the selected filament.
- **Don't** use a fixed decorative grid in place of the machine's bed geometry.
- **Don't** rely on a color swatch alone to identify a toolpath or its visibility.
