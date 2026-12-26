# Strata

Strata is a browser-local slicer for single-filament FDM printing. The app opens on an empty build plate. Drop in a model or choose **Try example** to start with a calibration cube, a gear or a fluted vase.

## Run locally

Use Node.js 24 or newer and npm. From the repository root, run the following commands.

```sh
npm ci
npm run dev -- --host 127.0.0.1 --port 5273
```

Open [the local workspace](http://127.0.0.1:5273/). The first install needs access to npm or a populated package cache. The slicer, profiles, printer artwork, fonts and CAD kernels are served from the same origin as the application. No cloud account, API key, upload service or desktop slicer is required.

## From a file to a print

1. Select the exact printer and nozzle. In **Machine settings**, check the build plate, origin, dimensions and filament diameter. The initial Bambu Lab A1 setup is an example choice.
2. Choose a material and process. The filament picker follows the catalog’s printer and process compatibility rules. A few vendor presets contain inconsistent nozzle or fan values. Strata flags these before slicing. Check the spool specifications and correct the indicated field under **Advanced**, or select another material. Switching profiles can reset overrides. Use Undo to restore them.
3. Import one or more files. Each becomes a separate object. Select an object to move, rotate, scale or seat a face on the bed. Arrange the plate and verify dimensions in millimeters. Unitless meshes assume millimeters. **Scale** has an inches conversion.
4. Set layer height, wall count, infill, support and brim. **Advanced** adds searchable controls for line widths, surface finish, acceleration, speeds, bridging, cooling, temperatures, material flow, adhesion and more. The small reset icon beside an edited field restores its preset value.
5. Select **Slice plate**. Preview starts at the completed print. Use Play, the time bar or the vertical layer slider to review deposition and travel. Filter line types, isolate one layer, change playback speed or color by speed. The time estimate for the full job may include machine routines absent from the playback clock.
6. Check any warnings, then inspect **View G-code**. **Current move** jumps to the line behind the playhead. **Export G-code** downloads the same complete output used for playback. Editing geometry, material or print settings invalidates the previous slice.

The project menu also saves a `.strata` file with the plate, mesh data, transformations and checked settings. Reopening it requires the corresponding printer preset. A project does not carry executable printer scripts or a cached slice. **Export plate as STL** writes a single binary mesh with the transformed parts. Unsaved plates live in the current tab. Local storage remembers the last machine and color, build plate choices and generic printer setup.

On phones, use **Settings** and **Details** in the bottom bar. In the full 3D view, drag empty space to orbit, right-drag to pan, or pinch/scroll to zoom. The view cube changes orientation. The top-down canvas fallback keeps import, numeric transforms, slicing and playback available without WebGL. Selecting a face to lay flat requires the 3D view.

| Shortcut | Action |
| --- | --- |
| Ctrl or ⌘ + O / S | Import a model / save a project |
| Ctrl or ⌘ + Enter | Slice or show preview |
| Ctrl or ⌘ + D | Duplicate the selected object |
| Ctrl or ⌘ + Z / Shift + Z | Undo / redo |
| V / M / R / S | Select / move / rotate / scale |
| F / Delete | Fit view / remove selection |
| Space / Left / Right | Play or pause / previous layer / next layer |
| Escape | Dismiss a menu, cancel an operation or leave preview |

## Supported files

| Family | What to import |
| --- | --- |
| Neutral CAD | STEP, STP, P21, STPZ, STEPZ, IGES, IGS, IGZ, BREP and BRP. Compressed variants must contain a single CAD document. |
| FreeCAD | FCStd with an unambiguous visible solid and a saved ASCII BREP shape. The reader uses the saved result. It cannot recompute features, solve expressions or resolve assemblies and links. |
| Rhino | 3DM with mesh objects or saved render meshes for all visible Brep faces and extrusions. Embedded block instances are transformed. Linked blocks and unsupported geometry such as SubD need re-export. |
| Print meshes | STL, OBJ, PLY, OFF, AMF and single-plate 3MF geometry. Reapply slicer settings in Strata. Flatten modifiers and negative volumes before export. |
| DXF | ASCII 3DFACE, polyface POLYLINE and unsubdivided MESH. Extrude 2D drawings into a solid first. Export ACIS objects as STEP. |
| COLLADA | DAE static mesh scenes including local component instances. Triangulate polygons with holes before export. |
| glTF | Static, uncompressed GLB or self-contained glTF with embedded buffers. No external resource downloads, skins or animated deformation. |

For native Fusion, SolidWorks, Inventor, Onshape, CATIA or other designs, export a printable solid as STEP or a well-tessellated mesh. Each file imports as one printable object. Multiple bodies inside one file retain their relative arrangement. The editor works on the resulting geometry. CAD feature history stays in the source document. Check for open surfaces and flipped faces in the original design.

An individual input is limited to 100 MiB. The plate supports up to 32 objects and 2 million triangles. Preview supports up to 3 million motion segments. Device memory can impose a lower limit. Large assemblies benefit from a coarser mesh, fewer parts or a larger layer height. File conversion and slicing run in disposable workers and can be cancelled.

## Printers and output

The included catalog offers **983 machine/nozzle presets across 388 model names and 64 vendor groups**. It contains 4,959 printer and process combinations. Some hardware and process variants share a model name. A preset means the engine can target that configuration. It is not a certification for any physical printer.

- The generic Marlin, Klipper, RepRapFirmware and Repetier presets allow rectangular bed dimensions, front-left or centered coordinates, filament diameter and an optional priming stroke. The stroke reserves a 4 mm strip. Verify the startup and shutdown sequences against your own firmware and homing setup.
- Some specialty materials use higher temperatures than the ordinary editor limits. For those controls the installed preset sets the upper bound. Check that your exact hardware can support it. When the preset lacks density, Strata displays filament length alone and omits the package weight fields until you enter the density for your spool. The original G-code may list zero or omit the weight.
- One material is used across the plate. Eligible multi-tool presets use the slicer's automatic tool selection. Some machine scripts can heat a second tool. There is no manual tool assignment, multi-color painting, IDEX copy/mirror mode, resin workflow or printer control.
- The shipped engine and single-filament workflow cannot validate 59 of the upstream machine entries. The picker excludes them. The reasons and specific adaptations are in [compat.ts](src/slicer/compat.ts) and [tooling.ts](src/slicer/tooling.ts).
- Raw G-code is available for each completed slice. Forty supported single-nozzle Bambu profiles also offer a sliced `.gcode.3mf` package containing the same G-code, project metadata, geometry, thumbnails and checksums. A vendor may require its own packaging or transfer software.
- Simulation reads the generated extrusion and travel commands. It omits startup, shutdown, calibration and conditional machine routines. It cannot model physical collisions, adhesion, heat, warping or firmware-specific macro behavior. Always verify the machine, build area, nozzle, temperatures, macros and start/end commands before running output. No hardware is contacted by this app.

## Production build

```sh
npm run build
npm run preview -- --host 127.0.0.1 --port 5283
```

Serve the complete `dist/` directory over HTTP on localhost or HTTPS elsewhere. Opening `index.html` via `file://` will not load workers. Serve WebAssembly as `application/wasm` and JS/MJS modules as JavaScript. Preserve the relative asset paths, including the unbundled `engine/` worker files and compressed profile bundles. Do not rewrite asset requests to the HTML entry point.

The included [static host headers](public/_headers) enable shared memory on hosts that support this syntax. The [Vercel configuration](vercel.json) applies the same headers there. On other hosts, configure `Cross-Origin-Opener-Policy: same-origin` and `Cross-Origin-Embedder-Policy: require-corp` on the document and workers, including revalidation responses. Strata uses the single-threaded worker when cross-origin isolation is unavailable and on Apple WebKit, where the threaded engine crashed a browser process during testing.

The production bundle carries the playback worker so that finishing a long slice and downloading the raw G-code require no further JavaScript requests. Hosts using a Content Security Policy must allow same-origin and blob workers and WebAssembly compilation. Keep static assets available for new imports, printer changes, slices and package exports. Deploy the complete build together and retain previous hashed assets while older tabs are in use.

## Verification

```sh
npm run typecheck
npm test
npm run format:check
npm audit
npm run test:materials
npm run test:catalog
ALL_PROCESSES=1 CHECK_EXTRUSIONS=1 SLICER_REPORT=report.json npm run test:catalog
```

The optional material check resolves every offered printer and material pair using one compatible process. It checks values against the editor controls and reports presets that need corrections or lack density. This is a settings check. It does not generate G-code.

The optional catalog sweep slices a 12 × 12 × 1.6 mm test part, checks engine bounds and verifies emitted motion and layers. Its default run covers each printer with its default process. The extended run also covers every listed process with its recommended filament. Use a regular expression such as `npm run test:catalog -- 'Prusa MK4S'` to select a subset. A passing test can still have slicer warnings.

`CHECK_EXTRUSIONS=1` also compares both endpoints of each deposited segment, in order, against the engine's internal preview. It allows 0.0002 mm for floating-point rounding. The model preview applies the physical nozzle offset from the emitted filament map before testing bed boundaries. The actual G-code retains its original command coordinates. Startup and calibration moves tagged as custom, travel paths and timing are outside this coordinate comparison.

On the M3D Enabler D8500, the stock startup probes the bed at a nominal Z of 0.25 mm and resets the origin with `G92 Z-0.25`. The reference renderer retains the pre-probe coordinate frame after the first vertex. The comparison reports these jobs separately under `probeReferences` and converts the reference Z back to the commanded frame. The app uses the layer commands as written. It cannot know the physical probe result.

The browser suite uses local Chrome plus Playwright WebKit and Firefox. It builds the production bundle, starts a loopback preview and inspects actual file downloads. With Chrome installed, run the following commands.

```sh
npx playwright install webkit firefox
npm run test:e2e
```

To use Playwright Chromium, run `npx playwright install chromium` and set `CHROME_CHANNEL=chromium` when running the tests. Set `STRATA_TEST_ORIGIN` to run the suite against an existing local preview.

To independently check the Bambu packages using a locally installed Bambu Studio CLI, run `npm run test:studio -- /Applications/BambuStudio.app/Contents/MacOS/BambuStudio`. This uses the CLI's file info mode on temporary fixtures. No print is submitted.

## Sources

The application uses React, TypeScript, Vite, Three.js and WebAssembly. The separate slicer worker runs the [Muon3D Slicer Engine 0.6.0-m1.9](https://github.com/Muon-3D/muon3d-slicer-engine/releases/tag/v0.6.0-m1.9), based on OrcaSlicer. See [the vendored asset notes](vendor/README.md), [engine source guide](public/engine/SOURCE.md), [engine license](public/engine/LICENSE), [printer profile provenance](public/profiles/SOURCE.json) and the in-app help for component notices and source downloads. Keep those materials available when distributing the build.
