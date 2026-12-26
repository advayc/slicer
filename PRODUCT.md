# Product

<!-- impeccable:product-schema 1 -->

## Platform

web

## Stack

React, TypeScript and Vite power the workspace. WebGL renders the plate and WebAssembly handles slicing in the browser. Keep the static app portable and allow users to cancel long operations.

## Users

People bringing an exported 3D part from CAD to a desktop FDM printer. The first release assumes a single filament per job. The priority is broad CAD and printer compatibility.

## Product Purpose

Open a model, choose a machine and material, adjust print settings, slice the plate, inspect the actual print sequence and download the complete result. Start inside the tool on an empty plate with optional examples. A marketing site is deferred.

## Capabilities and Constraints

Support common neutral CAD and mesh exports. Explain which proprietary formats need conversion, which printer packages are available and what still needs to be checked on the hardware. The current workflow ends with a download. Users transfer the file to their printer separately.

## Product Principles

1. Keep the first slice simple and let experienced users tune the process.
2. Model and preview must describe the same plate. Changing the plate invalidates old output.
3. Make dimensions, units, printer assumptions and output limitations easy to inspect.
4. Provide a real example that can be sliced and exported without an upload.
