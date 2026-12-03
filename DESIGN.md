---
name: Pitwall
description: A single-screen Formula 1 pit-wall workbench.
colors:
  canopy: "#0e110c"
  bar: "#10140e"
  panel: "#1a1f16"
  panel-raised: "#22281c"
  ink: "#f3efe4"
  muted: "#a8b09a"
  line: "#31382b"
  pit-board: "#e2f15a"
  pit-board-ink: "#16180c"
  flag-green: "#3dce6e"
  flag-green-ink: "#06210f"
  flag-yellow: "#f5d90a"
  flag-yellow-ink: "#1a1604"
  flag-red: "#b10f0f"
  chequer: "#f4f1e4"
  plot: "#12160f"
typography:
  display:
    fontFamily: "Barlow Condensed, sans-serif"
    fontSize: "13px"
    fontWeight: 600
    lineHeight: 1
    letterSpacing: "0.04em"
  body:
    fontFamily: "Source Sans 3, sans-serif"
    fontSize: "13px"
    fontWeight: 400
    lineHeight: 1.3
    letterSpacing: "normal"
  data:
    fontFamily: "Source Sans 3, sans-serif"
    fontSize: "12px"
    fontWeight: 400
    lineHeight: 1
    letterSpacing: "normal"
rounded:
  sm: "4px"
  md: "6px"
spacing:
  bar: "46px"
  grid: "6px"
  cell: "8px"
components:
  button-pressed:
    backgroundColor: "{colors.pit-board}"
    textColor: "{colors.pit-board-ink}"
    rounded: "{rounded.sm}"
    padding: "0 7px"
    height: "28px"
  button-quiet:
    backgroundColor: "transparent"
    textColor: "{colors.ink}"
    rounded: "{rounded.sm}"
    padding: "0 7px"
    height: "28px"
  flag-chequered:
    backgroundColor: "{colors.chequer}"
    textColor: "{colors.bar}"
    rounded: "{rounded.sm}"
    padding: "0 7px 0 4px"
    height: "28px"
  panel:
    backgroundColor: "{colors.panel}"
    textColor: "{colors.ink}"
    rounded: "{rounded.md}"
    padding: "0"
---

## Overview

**Creative North Star: "The night pit board."**

Pitwall is the screen an engineer reads under a canopy. The monitors are the light. The ground is asphalt with an olive cast, not a neutral grey. A pit-board yellow rule runs under the command bar, and that same yellow is the only chrome accent: the live selection, the pressed preset, the leader's position.

**Key Characteristics:**

- One viewport. Panels scroll inside themselves.
- Tabular numerals on every time, gap, and temperature.
- Team color is a swatch or a series, never a card border.
- The track status is a flag: a small woven swatch beside high-contrast type.

## Colors

The shell is `canopy`. Panels step up to `panel`, headers to `panel-raised`. Secondary text is `muted`, an olive tint of the ink, so it stays on the same surface.

Flag colors sit only on the status pill, with dark ink on the bright flags and white ink on red. Chequered is a cream chip. The checker pattern is a 18×12 swatch beside the word, never a background under the word.

Team colors come from the timing feed and the constructor map. They paint the driver swatch, the focus bar, the stint highlight, and the telemetry stroke.

## Typography

Barlow Condensed carries the wordmark, panel titles, positions, and the focus number. Source Sans 3 carries the UI and the tables. Data uses `font-variant-numeric: tabular-nums`. There is no monospace costume.

## Layout

Desktop (`1100px` and up) is `100dvh` with `overflow: hidden`. A 46px command bar sits on a 12×12 draggable grid. Presets are Race Wall, Telemetry Focus, and Strategy Desk. Below `1100px` the same panels stack and the page may scroll.

## Elevation & Depth

Depth is a surface step, not a shadow. The panels menu is the one floating layer: `0 10px 24px rgba(0, 0, 0, 0.35)`. Tooltips use the same shadow. Focus is a 1px pit-board outline.

## Shapes

Corners are 4px on controls and 6px on panels. Swatches are 8×14. The status pill is a capsule. The flag pill is a squared chip so the swatch and the word read as one object.

## Components

The command bar holds the mark, season, session, feed pill, flag pill, weather, focus chip, and layout tools. Each panel has a grip, a title, and optional controls. The timing tower, race-control log, and standings are tables. Stints are a shared lap axis. Telemetry is an SVG with axes, gridlines, two strokes, and a hover readout.

## Do's and Don'ts

- Do keep the page from scrolling on a desktop viewport.
- Do put flag words on a solid chip, with the pattern only in the swatch.
- Do scale every stint to the session's lap count.
- Do keep car 1's first telemetry sample at 0 m and 280 km/h.
- Don't put type on chequered stripes.
- Don't draw a driver's stint bar as a percentage of that driver's own laps.
- Don't query ClickHouse from the dashboard.
