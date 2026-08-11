# Icarus Verilog WebAssembly Package Design

**Date:** 2026-08-11

**Status:** Confirmed

## Objective

Build a reproducible, Node.js-only WebAssembly distribution of Icarus Verilog
from this fork. Publish it as an independent npm package with an asynchronous
JavaScript API. Integrating the package into VeriFlow is a separate project and
is not part of this first implementation.

The first release supports ordinary Verilog and SystemVerilog compilation and
simulation, including the built-in system tasks needed by command-line users.
It does not support external VPI/PLI modules, VHDL, browser execution, or FST
and LXT waveform formats.

## Repository Findings

Native Icarus is not one executable. The `iverilog` driver creates temporary
configuration files and invokes these stages:

1. `ivlpp` preprocesses sources.
2. `ivl` parses and elaborates the design, dynamically loading `tgt-vvp`.
3. `vvp` executes the generated `.vvp` program and dynamically loads built-in
   VPI modules such as `system.vpi`, `v2005_math.vpi`, and `v2009.vpi`.

The process boundaries are implemented in `driver/main.c`. The compiler target
is loaded in `t-dll.cc`, compiler-time VPI declarations are loaded in
`vpi_modules.cc`, and runtime VPI modules are loaded in `vvp/vpi_modules.cc`.
Those process and `dlopen` boundaries cannot be kept unchanged in a compact
WASM package.

An existing third-party browser port demonstrates that three WASM programs and
static linking are viable on a recent Icarus revision. It does not include a
reproducible build or reviewable patches, so it is evidence of feasibility,
not an implementation dependency.

## Chosen Architecture

Ship three Emscripten modules and coordinate them in JavaScript:

```text
Virtual source files
        |
        v
  ivlpp.wasm  --preprocessed Verilog-->  ivl.wasm
                                             |
                                             v
                                       VVP bytecode
                                             |
                                             v
                                         vvp.wasm
                                             |
                                             v
                                 stdout/stderr/artifacts
```

- `ivlpp.wasm` keeps Icarus preprocessing semantics, including a single pass
  over all sources so macros cross file boundaries and `` `line `` directives
  preserve diagnostic locations.
- `ivl.wasm` statically links the `tgt-vvp` target. The Emscripten-only path in
  `t-dll.cc` resolves `target_design` directly; native builds continue using
  `dlopen` and `dlsym`.
- `vvp.wasm` statically links the built-in VPI implementations.
- A small shared built-in registry maps the native module names
  `system.vpi`, `v2005_math.vpi`, and `v2009.vpi` to uniquely named startup
  tables. Compiler and runtime loaders consult this registry only in an
  Emscripten build.

Emscripten runtime dynamic linking was rejected because it adds side-module
loading, symbol retention, and code-size complexity without serving the
confirmed requirement. A monolithic C/C++ API was rejected because it would
require broad cleanup of Icarus global state and exit paths.

## Public API

The package exposes in-memory virtual workspaces instead of exposing
Emscripten's `FS` object:

```typescript
export interface VirtualFile {
    path: string;
    data: string | Uint8Array;
}

export interface CompileRequest {
    files: VirtualFile[];
    sources: string[];
    top?: string;
    generation?: '2005' | '2005-sv' | '2009' | '2012' | '2017' | '2023';
    defines?: Record<string, string | number | boolean>;
    includeDirs?: string[];
    signal?: AbortSignal;
    timeoutMs?: number;
}

export interface RunRequest {
    program: Uint8Array;
    files?: VirtualFile[];
    plusargs?: string[];
    artifacts?: string[];
    signal?: AbortSignal;
    timeoutMs?: number;
}
```

`compile()` returns VVP bytecode, `run()` executes existing bytecode, and
`simulate()` performs both operations in one worker. Results include success,
the failing stage, exit status, stdout, stderr, requested artifacts, and stage
timings. Artifacts are `Map<string, Uint8Array>` values. The caller decides
whether and where to write them to the host filesystem.

Language generation defaults to `2005`, matching the native `iverilog`
driver. Consumers opt into SystemVerilog with `2005-sv`, `2009`, `2012`,
`2017`, or `2023`.

Paths are normalized POSIX paths relative to a virtual `/work` directory.
Absolute paths, parent traversal, NUL bytes, duplicate file paths, sources not
present in `files`, and invalid include or artifact paths are rejected before
starting WASM. This keeps package behavior deterministic and prevents HDL code
from reaching the Node host filesystem.

## Execution And Isolation

Every public operation runs in a dedicated Node `worker_threads` worker. A
worker creates fresh Emscripten module instances, writes request files into
MEMFS, runs the required stages, and transfers results back to the caller.
Workers are never pooled in the first release.

Fresh instances are required because the compiler, preprocessor, VPI modules,
and VVP runtime contain process-lifetime global state. In particular,
`libvvp` explicitly rejects a second simulation in one loaded runtime. Worker
termination gives one cleanup boundary for success, failure, timeout, abort,
and WASM traps. It also prevents synchronous `callMain()` execution from
blocking the package consumer's main event loop.

`AbortSignal` remains on the main thread. The API listens for abort and owns a
timeout timer; either event terminates the worker and rejects with an
`AbortError` or `IverilogWasmError` with code `TIMEOUT`. Concurrent calls use
independent workers and virtual filesystems.

## Failure Semantics

HDL failures are expected results, not JavaScript exceptions:

- preprocessing error: `success: false`, `stage: 'preprocess'`;
- parse, elaboration, or code generation error: `stage: 'compile'`;
- `$fatal`, nonzero `$finish`, or runtime failure: `stage: 'run'`.

Invalid API requests and infrastructure failures reject the Promise. Stable
error codes cover invalid input, worker startup, runtime loading, missing WASM
assets, timeout, protocol mismatch, and an unexpected worker exit. Raw Icarus
stdout and stderr are retained. Diagnostic parsing remains a consumer concern
in the first release.

## Build And Distribution

The build pins `emscripten/emsdk:6.0.6` by tag and digest. A derived tool image
adds pinned Autoconf, Flex, Bison, and gperf packages because the upstream SDK
image does not contain Icarus Verilog's source-generation tools. Native
generator programs use the build compiler inside that container, while target
objects use Emscripten. Autoconf receives an explicit WASM feature switch so
generated Makefiles can create static target/VPI archives and ESM runtime
modules without changing native targets.

The generated runtime uses:

- Node-only environment;
- ES module output and modularized factories;
- no automatic `main()` invocation;
- exported `callMain` and `FS` runtime methods for the private worker adapter;
- memory growth with a documented maximum;
- assertions in debug builds and optimization in release builds.

The npm package contains the JavaScript facade, declarations, worker module,
three generated `.mjs` loaders, three `.wasm` files, README, license, and source
provenance. Generated files are release artifacts, not hand-edited sources.

Icarus is GPL-2.0-or-later. The WASM binaries and package containing them must
use a compatible license, retain notices, identify the exact source commit,
and provide the complete corresponding source and build instructions. License
strategy for distributing this package with the MIT-licensed VeriFlow project
must be decided separately before that integration ships.

## Verification Strategy

Verification has four levels:

1. API unit tests cover validation, transfer-safe result conversion, worker
   lifecycle, timeout, abort, and concurrent calls.
2. WASM integration fixtures cover multi-file preprocessing, includes,
   defines, SystemVerilog, built-in system functions/tasks, plusargs,
   `$readmemh`, compile failures with correct file/line mapping, and VCD output.
3. A curated native/WASM differential suite runs stable cases from
   `ivtest/regress-vvp.list` and `ivtest/regress-sv.list`, normalizing only
   version banners, timing, and deliberately different output paths.
4. A clean npm-tarball test installs the packed artifact into an empty Node 24
   project, runs a simulation, verifies package contents and licensing, and
   records compressed and uncompressed size baselines.

Existing Linux, macOS, and Windows native CI remains required. WASM-specific
conditionals must not alter the behavior or output of a normal native build.

## Explicit Non-Goals

- External `.vpi` or `.vpl` modules and cocotb.
- PLI 1 support.
- VHDL preprocessing and VHDL VPI modules.
- FST, LXT, and LXT2 waveforms.
- Browser or bundler support.
- Direct host filesystem mounts.
- Long-lived worker pools or reusable VVP instances.
- VeriFlow source changes.
