# Slicer

Browser-local slicer for single-filament FDM printing. Import a model, pick printer/filament, slice, preview toolpath, export G-code.

![Prepare view](docs/desktop.png)

## Run

Requires Node.js 24+.

```sh
npm ci
npm run dev -- --host 127.0.0.1 --port 5273
```

Open http://127.0.0.1:5273/. Runs fully local (engine, profiles, fonts, CAD kernels served from same origin). No account or upload.

## Use

1. **Pick machine + nozzle.** Check bed/origin/filament diameter in Machine settings.
2. **Pick material + process.** Filament picker respects printer compatibility. Flagged presets: fix the marked field under Advanced or pick another.
3. **Import model(s).** Each file becomes an object. Move/rotate/scale/seat on bed. Dimensions in mm (unitless = mm). Scale supports inches.
4. **Set print settings.** Layer height, walls, infill, support, brim. Advanced exposes full controls; reset icon restores preset value.
5. **Slice plate.** Play/scrub layers, filter line types, color by speed. Inspect warnings, then View/Export G-code.

![Preview view](docs/preview.png)

- Save/reopen project as `.slicer` (plate + meshes + transforms + checked settings; needs matching printer preset; no cached slice).
- Export plate as STL merges transformed parts.
- Unsaved work lives in current tab. Local storage keeps last machine/color and plate/generic setup.

Shortcuts: `Ctrl/⌘+O` import · `Ctrl/⌘+S` save · `Ctrl/⌘+⇧+S` export STL · `Ctrl/⌘+E` export G-code · `Ctrl/⌘+Enter` slice · `Ctrl/⌘+D` duplicate · `Ctrl/⌘+Z/⇧Z` undo/redo · `V/M/R/S` select/move/rotate/scale · `F` fit · `Del` remove · `Space` play/pause · `←/→` or `[/]` layer step · `Home/End` first/last · `?` shortcuts.

## Supported files

| Type | Formats / notes |
| --- | --- |
| CAD | STEP/STP/P21/STPZ/STEPZ, IGES/IGS/IGZ, BREP/BRP (compressed = single document). FCStd (saved ASCII BREP, unambiguous visible solid). 3DM (meshes or render meshes; linked blocks/SubD unsupported). |
| Mesh | STL, OBJ, PLY, OFF, AMF, single-plate 3MF geometry. Flatten modifiers/negative volumes before export. |
| Other | DXF ASCII 3DFACE/polyface POLYLINE/unsubdivided MESH. DAE static meshes (triangulate holed polygons). GLB/self-contained glTF (no external refs/skins/animation). |

Export native CAD (Fusion/SolidWorks/etc.) as STEP or a good mesh. Limits: 100 MiB/file, 32 objects, 2M triangles/plate, 3M preview segments. Conversion/slicing run in cancellable workers.

## Printers & output

- 983 machine/nozzle presets (388 models, 64 vendors), 4,959 printer+process combos. Preset = engine target, not printer certification.
- Generic Marlin/Klipper/RepRapFirmware/Repetier: set bed size, origin, filament diameter, optional prime stroke. Verify start/end G-code against your firmware.
- Single-filament only. Eligible multi-tool presets use automatic tool selection; no manual multi-color/IDEX/resin/printer control.
- Export: raw G-code always; supported single-nozzle Bambu profiles also offer sliced `.gcode.3mf` (G-code + metadata + geometry + thumbnails + checksums).
- Simulation shows model extrusion/travel only (not machine routines) and cannot predict real-world failures. **Always verify machine, bed, nozzle, temps, macros, start/end before printing.**

![Mobile view](docs/mobile.png)

## Build

```sh
npm run build
npm run preview -- --host 127.0.0.1 --port 5283
```

Serve full `dist/` over HTTP (localhost) or HTTPS. Don't open via `file://`. Keep `engine/` worker files and profile bundles un-rewritten; serve `.wasm` as `application/wasm`.

For threaded engine, set COOP/COEP headers (see `public/_headers`, `vercel.json`). Falls back to single-threaded worker when isolation unavailable / on Apple WebKit.

## Verify

```sh
npm run typecheck
npm test
npm run format:check
npm run test:materials   # optional: preset/value checks
npm run test:catalog     # optional: slice sweep (ALL_PROCESSES=1 CHECK_EXTRUSIONS=1 for full)
npm run test:e2e         # requires npx playwright install webkit firefox
```

## Sources

React, TypeScript, Vite, Three.js, WebAssembly. Slicing via [Muon3D Slicer Engine](https://github.com/Muon-3D/muon3d-slicer-engine) (OrcaSlicer-based) in worker. See `vendor/README.md`, `public/engine/SOURCE.md`, `public/engine/LICENSE`, `public/profiles/SOURCE.json`, and in-app notices.
