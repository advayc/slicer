# Runtime and asset provenance

The build consumes local copies so a fresh installation needs no GitHub downloads. These are the inputs for [scripts/prepare.mjs](../scripts/prepare.mjs). Generated browser assets are ignored by Git and recreated during installation, development and production builds.

## Engine and profiles

The upstream delivery is [Muon3D Slicer Engine v0.6.0-m1.9](https://github.com/Muon-3D/muon3d-slicer-engine/releases/tag/v0.6.0-m1.9). [SHA256SUMS](SHA256SUMS) lists the original release archive digests. [SOURCE.md](../public/engine/SOURCE.md) links the exact engine, OrcaSlicer and third-party source bundles and covers their build process. The worker and printer profiles use [AGPL-3.0-only](../public/engine/LICENSE). See the [notice](../public/engine/NOTICE) and [component acknowledgments](../public/engine/THIRD-PARTY-NOTICES.md).

| Input | Contents and treatment |
| --- | --- |
| `muon3d-slicer-engine-0.6.0-m1.9.tgz` | The original manifest, worker host and chunks, notices and the single-thread and multi-thread loaders are in `public/engine/`. The matching `engine-st.wasm.gz` and `engine-mt.wasm.gz` are verbatim release files. Preparation decompresses them and verifies the runtime against the manifest. The experimental 64-bit variant is omitted. |
| `muon3d-slicer-engine-protocol-2.4.0.tgz` | The original Apache-2.0 protocol package, installed as a pinned file dependency. |
| `muon3d-slicer-profiles-0.6.0-m1.9.tgz` | The original `all.119a65440af9d507.json.gz` and [SOURCE.json](../public/profiles/SOURCE.json). The original `index.8c8f7bc7bd07d65a.json` is named `public/profiles/index.json`. |
| `printers.zip` | All 384 printer cover images in the profile package's `profiles/assets/` folder, repacked without image edits. Each WebP filename is the SHA-256 digest of its bytes. Preparation checks the names and restores them to `public/printers/`. The original model-to-image mapping is in the profile index. |
| `compatibility.json.gz` | Generated from the engine's compatibility queries against the original profiles. Preparation combines each vendor's settings with this data for on-demand loading. The original bundle paths identify these derived files. Upstream vendor bundle digests refer to the original files only. |

To regenerate the compatibility table for this release, install dependencies, unpack the profile archive and run the following from the project root. The verification checks the process and filament lists of all 1,042 upstream machine presets against the release goldens before writing. The application applies its own compatibility filters when it opens the catalog.

```sh
node scripts/compatibility.mjs /path/to/muon3d-slicer-profiles-0.6.0-m1.9/goldens.json.gz
npm run prepare
npm run test:catalog
```

## CAD libraries and interface

- [occt-import-js](https://github.com/kovacsv/occt-import-js/tree/c2148e54b456b571238d35cac037d304053d64b2) loads [Open CASCADE](https://github.com/Open-Cascade-SAS/OCCT/tree/d2abb6d844231cb8f29be6894440874a4700e4a5). The library license and exception appear in `OCCT-LICENSE` and `OCCT_LGPL_EXCEPTION.txt`.
- [rhino3dm](https://github.com/mcneel/rhino3dm/tree/9a290d0247544936565618451dd822ccde14be64), [openNURBS](https://github.com/mcneel/opennurbs/tree/3f83e25d9f65bae2bf2a476ad73d7161796f2e6c) and [Draco](https://github.com/google/draco/tree/9036ecd96bfe9746046117607bc17366894ec8e1) supply the Rhino reader. Their license files are saved beside this document.
- [scripts/notices.mjs](../scripts/notices.mjs) builds `public/THIRD-PARTY-NOTICES.txt` from installed dependencies and the additional license files here, including the saxes, Inter and Lucide notices.
- The plate, icon artwork specific to Strata, filament spool and example geometry are drawn in the application. Sliced package thumbnails are rendered locally from the job. The printer covers above are the only shipped raster artwork.

