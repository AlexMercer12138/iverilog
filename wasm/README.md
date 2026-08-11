# Icarus Verilog Node.js WebAssembly Build

This directory builds private Node.js ESM runtimes used by the
`@veriflow/iverilog-wasm` package. The build currently emits the `ivlpp`
preprocessor and the `ivl` compiler with its statically linked VVP target. The
`vvp` simulator runtime is introduced after its built-in VPI modules are
registered statically.

## Requirements

- Docker with access to Docker Hub
- Node.js 24.14.1 or newer

## Commands

```sh
make -C wasm build
make -C wasm test
make -C wasm clean
```

The host build creates a small tool image on top of the pinned
`emscripten/emsdk:6.0.6` image. Outputs are copied to
`wasm/package/dist/runtime`; build intermediates remain under `build/`.

Run `make -C wasm build-local` only inside the tool image or an equivalent
Emscripten 6.0.6 environment containing Autoconf, Flex, Bison, and gperf.
