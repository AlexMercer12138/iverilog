# Icarus Verilog Node.js WebAssembly Build

This directory builds the `@veriflow/iverilog-wasm` Node.js package. It embeds
three private ESM runtimes: the `ivlpp` preprocessor, the `ivl` compiler with
its VVP target linked statically, and the `vvp` simulator with its built-in
VPI startup tables linked statically.

## Requirements

- Docker with access to Docker Hub
- Node.js 18.15.0 or newer

## Commands

```sh
make -C wasm build
node --unhandled-rejections=strict --test wasm/package/test/*.test.mjs
node --unhandled-rejections=strict --test wasm/test/*.test.mjs
make -C wasm package
make -C wasm clean
```

The host build creates a small tool image on top of the pinned
`emscripten/emsdk:6.0.6` image. Outputs are copied to
`wasm/package/dist/runtime`; build intermediates remain under `build/`.
The build records one Git revision in `dist/SOURCE.md` and all three
WebAssembly binaries. The package command validates those revisions and all
six runtime files before creating a tarball; it does not relabel existing
build outputs. Building, packaging, and publishing require a clean Git
worktree so the declared commit contains the exact source and build inputs
used for release.

Run `make -C wasm build-local` only inside the tool image or an equivalent
Emscripten 6.0.6 environment containing Autoconf, Flex, Bison, and gperf.

## Runtime Model

The public `compile()`, `run()`, and `simulate()` functions create one Node.js
worker per request. Source files, include files, `$readmemh` inputs, generated
VVP code, and requested artifacts are exchanged through an in-memory
filesystem. Workers support cancellation and timeouts and are terminated on
every terminal outcome.

The package is ESM-only and does not provide a CommonJS entry point.

The build includes `system.vpi`, `v2005_math.vpi`, and `v2009.vpi`. External
VPI modules, VHDL, browser or bundler environments, FST/LXT waveforms, direct
host filesystem access, and reusable worker pools are not supported.

## Distribution

The package is GPL-2.0-or-later because it distributes Icarus Verilog
WebAssembly binaries. The tarball contains the GPL text and `dist/SOURCE.md`,
which records the exact Git revision, source repository, pinned Emscripten
image, and reproduction command. Anyone distributing the package must satisfy
the applicable GPL requirements for complete corresponding source.
