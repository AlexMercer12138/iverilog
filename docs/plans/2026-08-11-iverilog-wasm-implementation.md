# Icarus Verilog WebAssembly Package Implementation Plan

> **For Claude:** REQUIRED SUB-SKILL: Use superpowers:executing-plans to implement this plan task-by-task.

**Goal:** Build and publish a reproducible Node.js npm package that runs Icarus Verilog compilation and VVP simulation in isolated WebAssembly workers without external executables.

**Architecture:** Build `ivlpp`, `ivl`, and `vvp` as separate modularized Emscripten ES modules. Statically link the VVP compiler target and built-in VPI startup tables, then expose `compile()`, `run()`, and `simulate()` through a TypeScript facade that creates one Node worker per request and exchanges files through MEMFS.

**Tech Stack:** Icarus Verilog Autoconf/Make, Emscripten 6.0.6, C/C++, Node.js 24, TypeScript 5.9, `node:test`, npm workspaces local to `wasm/package`, Docker, GitHub Actions.

---

## Ground Rules

- Work in a dedicated git worktree created with `@superpowers:using-git-worktrees`.
- Use `@superpowers:characterization-testing` before changing a legacy native
  loader and `@superpowers:test-driven-development` for every behavior change.
- Do not add external VPI, VHDL, browser, FST, LXT, or NODEFS support.
- Do not edit generated Emscripten `.mjs` or `.wasm` files.
- Keep every native path as the default. WASM behavior must be selected by the
  configured `ENABLE_WASM` substitution and compiled `__EMSCRIPTEN__` macro.
- Run `@superpowers:verification-before-completion` before each milestone is
  called complete.

### Task 1: Capture Native Behavior And Create The Test Contract

**Files:**

- Create: `wasm/test/fixtures/hello.v`
- Create: `wasm/test/fixtures/compile-error.v`
- Create: `wasm/test/fixtures/multifile/defines.svh`
- Create: `wasm/test/fixtures/multifile/dut.sv`
- Create: `wasm/test/fixtures/multifile/tb.sv`
- Create: `wasm/test/fixtures/runtime/vectors.hex`
- Create: `wasm/test/fixtures/runtime/runtime.sv`
- Create: `wasm/test/native-baseline.mjs`
- Create: `wasm/test/native-baseline.test.mjs`
- Create: `wasm/test/gold/native-baseline.json`

**Step 1: Add a failing baseline test**

Create `wasm/test/native-baseline.test.mjs` that imports a not-yet-created
`captureNativeBaseline` function and asserts this stable contract:

```javascript
import assert from 'node:assert/strict';
import test from 'node:test';
import { captureNativeBaseline } from './native-baseline.mjs';

test('native baseline records compile, run, diagnostics, plusargs and VCD', async () => {
    const baseline = await captureNativeBaseline({ repoRoot: process.cwd() });
    assert.equal(baseline.hello.exitCode, 0);
    assert.match(baseline.hello.stdout, /Hello, WASM/);
    assert.notEqual(baseline.compileError.exitCode, 0);
    assert.match(baseline.compileError.stderr, /compile-error\.v:3:/);
    assert.match(baseline.runtime.stdout, /seed=42 value=a5/);
    assert.match(baseline.runtime.vcd, /\$enddefinitions \$end/);
});
```

The fixtures must exercise `$display`, `$finish`, `$value$plusargs`,
`$readmemh`, `$dumpfile`, `$dumpvars`, cross-file `` `define ``, `` `include ``,
and one SystemVerilog construct.

**Step 2: Run the test and confirm it fails**

Run:

```bash
node --test wasm/test/native-baseline.test.mjs
```

Expected: FAIL with `ERR_MODULE_NOT_FOUND` for `native-baseline.mjs` or with
`captureNativeBaseline is not a function`.

**Step 3: Implement the native baseline runner**

Implement `captureNativeBaseline()` with `node:child_process.spawn`, invoking
the build-tree programs explicitly:

```javascript
const iverilog = path.join(repoRoot, 'driver', 'iverilog');
const vvp = path.join(repoRoot, 'vvp', 'vvp');
```

Run in a directory created by `mkdtemp()`, copy all fixture files, and pass
`-B${repoRoot}/tgt-vvp`, `-BI${repoRoot}`, `-BM${repoRoot}/vpi`, and
`-BP${repoRoot}/ivlpp` to the build-tree driver. The plain `-B` value becomes
the target `basedir`, while the qualified values locate `ivl`, VPI modules,
and `ivlpp`. Always remove the temporary directory in `finally`. Return
normalized strings without replacing file names or line numbers.

**Step 4: Build native Icarus and pass the baseline**

Run:

```bash
autoconf
./configure
make -j"$(nproc)" check
node --test wasm/test/native-baseline.test.mjs
```

Expected: native `make check` passes and the baseline test passes.

**Step 5: Record the baseline and commit**

Write the normalized result to `wasm/test/gold/native-baseline.json`, rerun the
test against the checked-in gold file, then commit:

```bash
git add wasm/test
git commit -m "test: capture native behavior for wasm port"
```

### Task 2: Add A Reproducible Emscripten Build Skeleton

**Files:**

- Modify: `configure.ac:228-242`
- Modify: `Makefile.in:20-150`
- Modify: `ivlpp/Makefile.in:45-100`
- Create: `wasm/Dockerfile`
- Create: `wasm/.dockerignore`
- Create: `wasm/Makefile`
- Create: `wasm/build.sh`
- Create: `wasm/README.md`
- Create: `wasm/test/build-layout.test.mjs`
- Create: `wasm/package/package.json`
- Create: `wasm/package/package-lock.json`
- Create: `wasm/package/tsconfig.json`
- Create: `wasm/package/src/runtime.d.ts`

**Step 1: Write a failing build-layout test**

```javascript
import assert from 'node:assert/strict';
import { access, readFile } from 'node:fs/promises';
import test from 'node:test';

test('release build emits the private ivlpp ESM runtime', async () => {
    await access('wasm/package/dist/runtime/ivlpp.mjs');
    await access('wasm/package/dist/runtime/ivlpp.wasm');
    const loader = await readFile('wasm/package/dist/runtime/ivlpp.mjs', 'utf8');
    assert.match(loader, /export default/);
});
```

**Step 2: Run it and verify the expected failure**

Run:

```bash
node --test wasm/test/build-layout.test.mjs
```

Expected: FAIL with `ENOENT` for `wasm/package/dist/runtime/ivlpp.mjs`.

**Step 3: Add the configure switch**

Add this option near the existing feature options in `configure.ac`:

```m4
AC_ARG_ENABLE([wasm],
    [AS_HELP_STRING([--enable-wasm], [build Node.js WebAssembly artifacts])],
    [enable_wasm=$enableval],
    [enable_wasm=no])
AC_SUBST([ENABLE_WASM], [$enable_wasm])
AS_IF([test "x$enable_wasm" = "xyes"], [
    AC_MSG_NOTICE([Building Node.js WebAssembly artifacts])
])
```

Do not make this option imply `--enable-libvvp` or dynamic VPI support.

**Step 4: Add the pinned build entry point**

`wasm/Makefile` must expose `configure`, `toolchain`, `build`, `build-local`,
`test`, `package`, and `clean`. `toolchain` builds a small derived image that
adds pinned Autoconf, Flex, Bison, and gperf packages to the upstream SDK;
these tools are absent from the official image. `build` is the host Docker
wrapper and `build-local` runs inside that image or an equivalent Emscripten
environment. Pin the base image by tag and digest, while keeping the public
version constant visible:

```make
EMSDK_IMAGE := emscripten/emsdk:6.0.6
EMSDK_DIGEST := sha256:be96eff5810e42c632f3f8b795388a6b596e4fb21ec28b9e1fb1bc49bb3b1eef
ROOT := $(abspath ..)

build: toolchain
	docker run --rm --user "$$(id -u):$$(id -g)" \
	  -e EM_CACHE=/src/build/emscripten-cache \
	  -v "$(ROOT):/src" -w /src iverilog-emsdk:6.0.6 \
	  make -C wasm build-local

build-local:
	bash build.sh release
```

`wasm/build.sh` must use `set -euo pipefail`, reject unknown modes, create an
out-of-tree `build/wasm-$mode` directory, run `autoconf` at the repository root,
then run `emconfigure ../../configure --enable-wasm
--host=wasm32-unknown-emscripten --build="$(sh ../../config.guess)"`. It copies
only declared output files into `wasm/package/dist/runtime`. The task-specific
`EM_CACHE` lives under the mounted build directory, not in the SDK image.

**Step 5: Add package metadata without a public API yet**

Use this initial metadata in `wasm/package/package.json`:

```json
{
  "name": "@veriflow/iverilog-wasm",
  "version": "0.1.0",
  "type": "module",
  "license": "GPL-2.0-or-later",
  "engines": { "node": ">=24.14.1" },
  "files": ["dist", "README.md", "LICENSE"],
  "scripts": {
    "build:ts": "tsc -p tsconfig.json",
    "test": "node --test test/*.test.mjs"
  },
  "devDependencies": {
    "@types/node": "24.10.1",
    "typescript": "5.9.3"
  }
}
```

Keep `publishConfig` out until the npm scope and release ownership are
confirmed. The `@veriflow/iverilog-wasm` name is provisional until the owner
confirms npm scope access immediately before the publish task.

Run `npm install` once to create and commit `package-lock.json` before CI uses
`npm ci`.

**Step 6: Build the first runtime**

Add conditional `wasm-runtime` targets to the root and subdirectory Makefiles.
At this task, the top-level target builds only `ivlpp.mjs/.wasm`. Compiler and
runtime targets are added after their static-link boundaries are implemented.
Use the common release flags:

```make
WASM_RELEASE_FLAGS = -O3 -sENVIRONMENT=node -sMODULARIZE=1 \
  -sEXPORT_ES6=1 -sINVOKE_RUN=0 -sEXIT_RUNTIME=0 \
  -sALLOW_MEMORY_GROWTH=1 -sMAXIMUM_MEMORY=2147483648 \
  -sEXPORTED_RUNTIME_METHODS='["callMain","FS"]'
```

Give each loader a unique export name. Do not use experimental
`-sMODULARIZE=instance`.

**Step 7: Verify the skeleton in the pinned image**

Run:

```bash
make -C wasm build
node --test wasm/test/build-layout.test.mjs
```

Expected: `ivlpp` exists and loads; `ivl` and `vvp` do not exist yet, which is
intentional. Do not add unresolved-symbol suppression.

**Step 8: Commit**

```bash
git add configure.ac Makefile.in wasm ivlpp/Makefile.in
git commit -m "build: add reproducible emscripten skeleton"
```

### Task 3: Statically Link The VVP Compiler Target

**Files:**

- Modify: `tgt-vvp/Makefile.in:34-180`
- Modify: `Makefile.in:110-235`
- Modify: `t-dll.cc:598-678`
- Modify: `wasm/build.sh`
- Modify: `wasm/README.md`
- Create: `wasm/test/compiler-target.test.mjs`
- Create: `wasm/test/helpers/load-runtime.mjs`

**Step 1: Write the failing compiler-target integration test**

The test must instantiate `ivl.mjs`, write a preprocessed source and config to
MEMFS, call `main`, and require a nonempty VVP output:

```javascript
test('ivl wasm invokes the statically linked vvp target', async () => {
    const runtime = await loadRuntime('ivl', capture());
    runtime.FS.writeFile('/work/input.v', 'module top; initial $finish; endmodule\n');
    runtime.FS.writeFile('/work/ivl.conf', compilerConfig({ output: '/work/out.vvp' }));
    const exitCode = callMain(runtime, ['-C/work/ivl.conf', '--', '/work/input.v']);
    assert.equal(exitCode, 0);
    assert.ok(runtime.FS.readFile('/work/out.vvp').byteLength > 32);
});
```

This focused test config contains target, generation, functor, and output
records but no `module:` records; built-in VPI loading is introduced in Task 4.

**Step 2: Run it and verify failure**

Run:

```bash
make -C wasm build
node --test wasm/test/compiler-target.test.mjs
```

Expected: FAIL because `ivl` cannot load `vvp.tgt` or cannot resolve
`target_design`.

**Step 3: Build a static target archive**

In `tgt-vvp/Makefile.in`, add an Emscripten-only
`libtgt-vvp-wasm.a` from the same target objects used by `vvp.tgt`. Use `emar`
and `emranlib` supplied through configured `AR` and `RANLIB`. The static archive
must not contain `libvpi.a` and must export the C symbol `target_design`.

Verify:

```bash
llvm-nm build/wasm-release/tgt-vvp/libtgt-vvp-wasm.a | rg ' target_design$'
```

Expected: exactly one defined `target_design` symbol.

**Step 4: Add the Emscripten direct target path**

In `t-dll.cc`, keep common design-object initialization unchanged and isolate
only symbol resolution and closing:

```cpp
#if defined(__EMSCRIPTEN__)
extern "C" int target_design(ivl_design_t);
#endif

// In dll_target::start_design after reading the DLL flag:
#if defined(__EMSCRIPTEN__)
      if (strcmp(dll_path_, "vvp.tgt") != 0) {
            cerr << "error: WASM build only supports the vvp target." << endl;
            return false;
      }
      target_ = target_design;
#else
      // Existing ivl_dlopen/ivl_dlsym implementation, unchanged.
#endif
```

Guard `ivl_dlclose(dll_)` with the inverse conditional in `end_design()`.
Do not use a dummy `dlopen` implementation.

**Step 5: Link the archive and pass the test**

Add `tgt-vvp/libtgt-vvp-wasm.a` as an explicit prerequisite and link input to
the WASM `ivl` target. Run:

```bash
make -C wasm build
node --test wasm/test/compiler-target.test.mjs
```

Expected: PASS and `/work/out.vvp` begins with a valid `:ivl_version` record.

**Step 6: Prove native behavior remains unchanged**

In a separate native build directory, run:

```bash
make -j"$(nproc)" check
node --test wasm/test/native-baseline.test.mjs
```

Expected: PASS; native `ivl` still opens `tgt-vvp/vvp.tgt` dynamically.

**Step 7: Commit**

```bash
git add Makefile.in t-dll.cc tgt-vvp/Makefile.in wasm/test
git commit -m "feat: statically link vvp target in wasm compiler"
```

### Task 4: Create The Built-In VPI Registry

**Files:**

- Create: `wasm/builtin_vpi.h`
- Create: `wasm/builtin_vpi.cc`
- Create: `wasm/test/builtin-vpi-registry.test.cc`
- Modify: `vpi/Makefile.in:55-180`
- Modify: `vpi_modules.cc:243-284`
- Modify: `vvp/vpi_modules.cc:135-262`

**Step 1: Write a failing native unit test for module-name resolution**

The registry test must compile as a normal host executable with stub startup
tables and prove basename handling without loading a library:

```cpp
assert(ivl_builtin_vpi_routines("system.vpi") == system_vlog_startup_routines);
assert(ivl_builtin_vpi_routines("/tmp/v2005_math.vpi") ==
       v2005_math_vlog_startup_routines);
assert(ivl_builtin_vpi_routines("v2009.vpi") == v2009_vlog_startup_routines);
assert(ivl_builtin_vpi_routines("custom.vpi") == nullptr);
```

**Step 2: Run it and verify failure**

Run:

```bash
c++ -std=c++11 -I. wasm/test/builtin-vpi-registry.test.cc \
  wasm/builtin_vpi.cc -o /tmp/builtin-vpi-registry-test
```

Expected: FAIL because `wasm/builtin_vpi.h` and implementation do not exist.

**Step 3: Implement a data-only registry**

Use this public shape:

```cpp
using ivl_vlog_startup_routine_t = void (*)(void);

extern "C" ivl_vlog_startup_routine_t system_vlog_startup_routines[];
extern "C" ivl_vlog_startup_routine_t v2005_math_vlog_startup_routines[];
extern "C" ivl_vlog_startup_routine_t v2009_vlog_startup_routines[];

ivl_vlog_startup_routine_t*
ivl_builtin_vpi_routines(const char*module_path);
```

The lookup compares only the final POSIX or Windows path component and returns
`nullptr` for every external module. It does not call the routines and does not
depend on compiler or VVP globals.

**Step 4: Build uniquely named startup tables**

In the Emscripten static archive rules, compile the table translation units
with symbol renames:

```make
sys_table_wasm.o: $(srcdir)/sys_table.c
	$(CC) $(CPPFLAGS) $(CFLAGS) \
	  -Dvlog_startup_routines=system_vlog_startup_routines -c $< -o $@

v2005_math_wasm.o: $(srcdir)/v2005_math.c
	$(CC) $(CPPFLAGS) $(CFLAGS) \
	  -Dvlog_startup_routines=v2005_math_vlog_startup_routines -c $< -o $@

v2009_table_wasm.o: $(srcdir)/v2009_table.c
	$(CC) $(CPPFLAGS) $(CFLAGS) \
	  -Dvlog_startup_routines=v2009_vlog_startup_routines -c $< -o $@
```

Create `libbuiltin-vpi-wasm.a` from these tables and the required `system.vpi`,
`v2005_math.vpi`, and `v2009.vpi` implementation objects. Compile without zlib
and bzip2 so the only waveform writer registered by default is VCD. Resolve
the duplicated `sys_priv.o` once in the archive object list.

**Step 5: Use the registry in both loaders**

For `__EMSCRIPTEN__`, `load_vpi_module()` and `vpip_load_module()` must call the
registry and run the returned table. The VVP path must preserve:

```cpp
vpi_mode_flag = VPI_MODE_REGISTER;
for (unsigned idx = 0; routines[idx]; ++idx) routines[idx]();
vpi_mode_flag = VPI_MODE_NONE;
```

Unknown modules must produce a clear unsupported-module diagnostic and a
failure signal. Since `vpip_load_module()` returns `void`, its WASM path must
call `vpip_set_return_value(1)` after reporting an unknown module so `run()`
cannot report success. The native implementations remain byte-for-byte in the
`#else` path.

**Step 6: Pass registry and native tests**

Run:

```bash
c++ -std=c++11 -I. wasm/test/builtin-vpi-registry.test.cc \
  wasm/builtin_vpi.cc -o /tmp/builtin-vpi-registry-test
/tmp/builtin-vpi-registry-test
make -j"$(nproc)" check
```

Expected: all commands pass.

**Step 7: Commit**

```bash
git add wasm/builtin_vpi.* wasm/test/builtin-vpi-registry.test.cc \
  vpi/Makefile.in vpi_modules.cc vvp/vpi_modules.cc
git commit -m "feat: register builtin vpi modules in wasm"
```

### Task 5: Produce And Smoke-Test All Three WASM Runtimes

**Files:**

- Modify: `ivlpp/Makefile.in:45-100`
- Modify: `Makefile.in:210-240`
- Modify: `vvp/Makefile.in:95-230`
- Modify: `wasm/build.sh`
- Modify: `wasm/test/build-layout.test.mjs`
- Create: `wasm/test/runtime-smoke.test.mjs`
- Create: `wasm/test/helpers/emscripten-main.mjs`

**Step 1: Extend the failing smoke test**

First extend `wasm/test/build-layout.test.mjs` to iterate over all three runtime
names and require both the `.mjs` and `.wasm` file for each. Then require a
complete manual pipeline:

```javascript
test('three wasm stages run hello world', async () => {
    const preprocessed = await runIvlpp([{ path: 'hello.v', data: hello }]);
    const program = await runIvl(preprocessed, { generation: '2012' });
    const result = await runVvp(program);
    assert.equal(result.exitCode, 0);
    assert.equal(result.stdout, 'Hello, WASM\n');
    assert.equal(result.stderr, '');
});
```

**Step 2: Verify the current failure**

Run:

```bash
make -C wasm build
node --test wasm/test/runtime-smoke.test.mjs
```

Expected: FAIL at the first incomplete runtime or built-in VPI registration.

**Step 3: Finalize explicit runtime targets**

Each target must use the same common flags and its own export name:

```make
IVLPP_WASM_FLAGS = $(WASM_RELEASE_FLAGS) -sEXPORT_NAME=createIvlpp
IVL_WASM_FLAGS   = $(WASM_RELEASE_FLAGS) -sEXPORT_NAME=createIvl
VVP_WASM_FLAGS   = $(WASM_RELEASE_FLAGS) -sEXPORT_NAME=createVvp
```

Link `ivl` with `libtgt-vvp-wasm.a`, `libbuiltin-vpi-wasm.a`, and
`wasm/builtin_vpi.o`. Link `vvp` with `libbuiltin-vpi-wasm.a` and the same
registry. Link `ivlpp` only with its existing objects. Use `-sASSERTIONS=2 -O0
-gsource-map` in debug mode and the release flags in release mode.

**Step 4: Normalize Emscripten exit behavior in the private test helper**

`callMain()` may return or throw Emscripten's exit-status object. The helper
must convert only objects with a numeric `status` field into an exit code and
rethrow WASM traps and ordinary errors:

```javascript
export function callMain(runtime, args) {
    try {
        return runtime.callMain(args) ?? 0;
    } catch (error) {
        if (Number.isInteger(error?.status)) return error.status;
        throw error;
    }
}
```

**Step 5: Pass all runtime smoke tests**

Run:

```bash
make -C wasm clean build
node --test wasm/test/build-layout.test.mjs wasm/test/compiler-target.test.mjs \
  wasm/test/runtime-smoke.test.mjs
```

Expected: PASS with six runtime assets and no `dlopen`, missing `.vpi`, or
unresolved-symbol warnings.

**Step 6: Commit**

```bash
git add Makefile.in ivlpp/Makefile.in vvp/Makefile.in wasm
git commit -m "build: emit node wasm compiler and runtime modules"
```

### Task 6: Define And Validate The TypeScript API

**Files:**

- Create: `wasm/package/src/types.ts`
- Create: `wasm/package/src/errors.ts`
- Create: `wasm/package/src/validate.ts`
- Create: `wasm/package/src/index.ts`
- Create: `wasm/package/test/validate.test.mjs`
- Modify: `wasm/package/package.json`
- Modify: `wasm/package/tsconfig.json`

**Step 1: Write failing validation tests**

Cover absolute paths, `..`, NUL, backslashes, duplicates, missing sources,
invalid generation, invalid define names, artifact traversal, zero/negative
timeouts, and defensive copying of `Uint8Array` input.

```javascript
test('rejects a source that escapes the virtual workspace', () => {
    assert.throws(() => validateCompileRequest({
        files: [{ path: '../secret.v', data: 'module x; endmodule' }],
        sources: ['../secret.v'],
    }), error => error.code === 'INVALID_INPUT');
});
```

**Step 2: Run tests and verify failure**

Run:

```bash
npm --prefix wasm/package install
npm --prefix wasm/package run build:ts
node --test wasm/package/test/validate.test.mjs
```

Expected: TypeScript build or test fails because the modules do not exist.

**Step 3: Define the public result types**

Use discriminated stages and no parsed diagnostics:

```typescript
export type SimulationStage = 'preprocess' | 'compile' | 'run';

export interface StageResult {
    success: boolean;
    stage: SimulationStage;
    exitCode: number;
    stdout: string;
    stderr: string;
    timings: Partial<Record<SimulationStage, number>>;
}

export interface CompileResult extends StageResult {
    program?: Uint8Array;
}

export interface RunResult extends StageResult {
    artifacts: Map<string, Uint8Array>;
}
```

`simulate()` returns a `RunResult`; on a preprocess or compile failure it has
an empty artifact map and the corresponding stage.

**Step 4: Implement strict request normalization**

Normalize paths with `node:path/posix`. Require the normalized value to equal
the input, reject empty components and reserved internal prefix `.iverilog/`,
and clone all binary inputs. Match native Icarus by defaulting generation to
`2005`; default timeout is `300_000` ms. Permit only Verilog macro identifiers matching
`[A-Za-z_][A-Za-z0-9_$]*`. Require each plusarg to start with `+` and reject
NUL bytes; arbitrary VVP command options are outside the public API.

**Step 5: Export API declarations with deliberately failing implementations**

Export `compile`, `run`, `simulate`, types, `IverilogWasmError`, and stable
error codes. The three functions should throw `NOT_IMPLEMENTED` until Task 7;
validation functions must pass now.

**Step 6: Verify and commit**

Run:

```bash
npm --prefix wasm/package run build:ts
node --test wasm/package/test/validate.test.mjs
```

Expected: PASS.

```bash
git add wasm/package
git commit -m "feat: define iverilog wasm javascript api"
```

### Task 7: Implement The Worker Pipeline

**Files:**

- Create: `wasm/package/src/protocol.ts`
- Create: `wasm/package/src/client.ts`
- Create: `wasm/package/src/worker.ts`
- Create: `wasm/package/src/runtime.ts`
- Modify: `wasm/package/src/index.ts`
- Modify: `wasm/package/package.json`
- Create: `wasm/package/test/compile.test.mjs`
- Create: `wasm/package/test/run.test.mjs`
- Create: `wasm/package/test/simulate.test.mjs`

**Step 1: Write failing public API tests**

Test these exact outcomes:

- `compile()` returns a VVP byte array for `hello.v`;
- a syntax error resolves with `success: false`, `stage: 'compile'`, and the
  original virtual path and line in stderr;
- `run()` accepts VVP bytes and returns `$display` output;
- `simulate()` supports cross-file macros, include directories, `top`, and a
  boolean define;
- requested but absent artifacts are simply absent from the returned map.

**Step 2: Run tests and verify `NOT_IMPLEMENTED`**

Run:

```bash
npm --prefix wasm/package run build:ts
node --test wasm/package/test/compile.test.mjs \
  wasm/package/test/run.test.mjs wasm/package/test/simulate.test.mjs
```

Expected: FAIL with error code `NOT_IMPLEMENTED`.

**Step 3: Define a versioned worker protocol**

Use structured-clone-safe DTOs only:

```typescript
type WorkerRequest = {
    protocol: 1;
    id: string;
    action: 'compile' | 'run' | 'simulate';
    payload: NormalizedCompileRequest | NormalizedRunRequest | NormalizedSimulateRequest;
};

type WorkerReply =
    | { protocol: 1; id: string; kind: 'result'; result: SerializedResult }
    | { protocol: 1; id: string; kind: 'error'; error: SerializedError };
```

Serialize artifact maps as entry arrays and transfer the underlying
`ArrayBuffer` objects. Reject unknown protocol versions on both sides.

**Step 4: Generate Icarus config and preprocessor flags in one place**

`runtime.ts` must generate the virtual files under `/.iverilog/` and include:

```text
basedir:/work
module:system.vpi
module:v2005_math.vpi
module:v2009.vpi
generation:2012
generation:no-specify
out:/.iverilog/program.vvp
iwidth:32
widthcap:65536
functor:cprop
functor:nodangle
flag:DLL=vvp.tgt
```

Include `v2005_math.vpi` and `v2009.vpi` only for the same generations selected
in `driver/main.c`. Generate ivlpp flag records for defines and include
directories; append `root:<top>` when `top` is provided. Do not shell-quote
values because they are file records, not a shell command.

**Step 5: Implement stage execution**

For each stage:

1. instantiate the generated factory with `print` and `printErr` callbacks;
2. create `/work` and `/.iverilog` in MEMFS;
3. write a fresh copy of required files;
4. call `FS.chdir('/work')` so includes, `$readmemh`, and `$dumpfile` resolve
   exactly within the virtual workspace;
5. invoke `callMain()` with an argument array;
6. stop on nonzero exit and return the stage result;
7. read only the internal program or explicitly requested artifacts;
8. let worker termination release the runtime.

Preprocessor output must go to `/.iverilog/preprocessed.v` instead of being
captured from stdout. `simulate()` concatenates stage stdout and stderr in
stage order so compiler warnings are not lost when the run succeeds.

**Step 6: Implement the main-thread client**

Resolve the worker using `new URL('./worker.js', import.meta.url)`. Listen once
for result, error, exit, timeout, and abort; one terminal event must remove all
listeners, clear the timer, and terminate the worker. Treat a zero worker exit
before a reply as `WORKER_EXIT`, not success.

**Step 7: Pass public API and package-boundary tests**

Run:

```bash
make -C wasm build
npm --prefix wasm/package run build:ts
node --test wasm/package/test/*.test.mjs
```

Expected: all validation, compile, run, and simulate tests pass.

**Step 8: Commit**

```bash
git add wasm/package
git commit -m "feat: run iverilog wasm stages in node workers"
```

### Task 8: Add Built-In Runtime Features, Abort, And Concurrency Tests

**Files:**

- Create: `wasm/package/test/features.test.mjs`
- Create: `wasm/package/test/lifecycle.test.mjs`
- Modify: `wasm/package/src/client.ts`
- Modify: `wasm/package/src/runtime.ts`
- Modify: `wasm/package/src/errors.ts`

**Step 1: Write failing feature tests**

Use the Task 1 fixtures and assert:

```javascript
assert.equal(result.stdout, 'seed=42 value=a5\n');
assert.match(new TextDecoder().decode(result.artifacts.get('dump.vcd')), /#10/);
assert.equal(result.timings.preprocess >= 0, true);
assert.equal(result.timings.compile >= 0, true);
assert.equal(result.timings.run >= 0, true);
```

Add SystemVerilog checks for `$clog2`, a dynamic array method from `v2009.vpi`,
and a compile error with its original source path.

**Step 2: Write failing lifecycle tests**

Cover:

- an already-aborted signal starts no worker;
- abort during an infinite simulation rejects with `AbortError` promptly;
- a 50 ms timeout rejects with `IverilogWasmError` code `TIMEOUT`;
- four simultaneous simulations return four independent outputs and VCDs;
- a failed simulation does not affect the next simulation;
- no worker remains referenced after any terminal outcome.

**Step 3: Run and verify failure**

Run:

```bash
node --test wasm/package/test/features.test.mjs \
  wasm/package/test/lifecycle.test.mjs
```

Expected: at least abort/timeout/concurrency assertions fail before lifecycle
cleanup is complete.

**Step 4: Complete lifecycle handling**

Use one idempotent `settle()` closure in `client.ts`. On abort, create a
`DOMException('The operation was aborted', 'AbortError')`. On timeout, create:

```typescript
new IverilogWasmError('TIMEOUT', `Simulation exceeded ${timeoutMs} ms`)
```

Always await or observe `worker.terminate()` so rejected termination promises
cannot become unhandled rejections.

**Step 5: Pass tests under leak detection**

Run:

```bash
node --unhandled-rejections=strict --test wasm/package/test/*.test.mjs
```

Expected: PASS with no post-test asynchronous activity warnings.

**Step 6: Commit**

```bash
git add wasm/package
git commit -m "test: cover wasm simulation features and lifecycle"
```

### Task 9: Add Native/WASM Differential Coverage

**Files:**

- Create: `wasm/test/ivtest-manifest.json`
- Create: `wasm/test/differential.mjs`
- Create: `wasm/test/differential.test.mjs`
- Create: `wasm/test/normalize-output.mjs`

**Step 1: Define the first curated manifest**

Start with stable, non-VPI, non-interactive cases:

```json
[
  { "name": "macro_str_esc", "generation": "2012" },
  { "name": "line_directive", "generation": "2012" },
  { "name": "array_packed_sysfunct", "generation": "2012" },
  { "name": "array_packed_value_list", "generation": "2012" },
  { "name": "struct_packed_value_list", "generation": "2012" },
  { "name": "dumpfile", "generation": "2012" },
  { "name": "clog2", "generation": "2012", "legacyList": "regress-ivl1.list" },
  { "name": "array_string", "generation": "2009", "legacyList": "regress-sv.list" },
  { "name": "always_comb", "generation": "2005-sv", "legacyList": "regress-sv.list" },
  { "name": "sv_macro", "generation": "2009", "legacyList": "regress-sv.list" }
]
```

For JSON-based VVP tests, read `ivtest/vvp_tests/<name>.json` rather than
reimplementing flags. Skip a case with a documented reason if it requires a
feature explicitly outside the design.

**Step 2: Write the failing differential test**

For every case, run the native build and package API from identical virtual
files, then compare compile/run status and normalized stdout/stderr. The first
failure must print the case name and a unified diff.

**Step 3: Restrict normalization**

Allow only:

- CRLF to LF;
- absolute fixture root to `<ROOT>`;
- build commit/version banner to `<VERSION>`;
- elapsed timing lines to `<TIME>`.

Do not remove warnings, line numbers, whitespace within HDL diagnostics, or
unknown output lines.

**Step 4: Run and fix real parity gaps**

Run:

```bash
node --test wasm/test/differential.test.mjs
```

Expected: all ten cases match. A mismatch is fixed in the static registry,
config generation, preprocessing, or runtime code and gets a focused
regression test before the manifest test is updated.

**Step 5: Commit**

```bash
git add wasm/test wasm/package/src
git commit -m "test: compare wasm simulation with native iverilog"
```

### Task 10: Package, License, CI, And Release Verification

**Files:**

- Create: `wasm/package/README.md`
- Create: `wasm/package/LICENSE`
- Create: `wasm/package/SOURCE.md.in`
- Create: `wasm/package/size-baseline.json`
- Create: `wasm/package/test/package.test.mjs`
- Create: `wasm/test/clean-install.mjs`
- Create: `wasm/test/size-budget.mjs`
- Modify: `wasm/package/package.json`
- Modify: `.github/workflows/test.yml:52-95`
- Modify: `.gitignore`
- Modify: `README.md:110-180`

**Step 1: Write failing package-content tests**

Run `npm pack --json` and inspect the returned file list. Assert exactly one
copy of each runtime pair, public JS and declarations, worker JS, README,
LICENSE, and SOURCE metadata. Reject source maps in release mode, native
executables, object files, temporary VVP/VCD files, and absolute build paths.

**Step 2: Add source and license metadata**

`SOURCE.md.in` must include placeholders for:

- repository URL;
- exact `git rev-parse HEAD` used for the build;
- Emscripten image `emscripten/emsdk:6.0.6`;
- `make -C wasm clean build package` command;
- statement that external VPI is unsupported;
- instructions for obtaining the complete corresponding source.

Generate `dist/SOURCE.md` during the release build by replacing the commit
placeholder with the current full commit hash. Package the generated file and
test that it equals the build checkout. This avoids a tracked file whose
content would change its own commit hash. Copy the repository GPL text to
`wasm/package/LICENSE`. Mark the package `GPL-2.0-or-later`. Do not describe the
package as MIT merely because its TypeScript facade is small.

**Step 3: Add a clean-install release test**

`wasm/test/clean-install.mjs` must create a temporary npm project, install the
tarball by absolute path with `npm install --ignore-scripts`, import the public
API, run `hello.v`, verify stdout, and clean up in `finally`.

Run:

```bash
npm --prefix wasm/package pack --json
node wasm/test/clean-install.mjs
```

Expected: PASS without `iverilog`, `vvp`, Docker, or Emscripten on PATH.

**Step 4: Establish a measured size budget**

Record each `.wasm` raw and gzip size in a checked JSON baseline generated by
`wasm/test/size-budget.mjs`. Fail only when an individual artifact or total
gzip size grows by more than 10 percent without an explicit baseline update.
Do not invent a fixed threshold before the first release build is measured.

**Step 5: Add the WASM CI job**

Add a separate Ubuntu job to `.github/workflows/test.yml` using the pinned
Emscripten container and Node 24. Because the job already runs in the SDK
container, its commands use `build-local` and do not invoke Docker:

```bash
make -C wasm clean build-local
npm --prefix wasm/package ci
npm --prefix wasm/package run build:ts
node --unhandled-rejections=strict --test wasm/package/test/*.test.mjs
node --test wasm/test/*.test.mjs
npm --prefix wasm/package pack --json
node wasm/test/clean-install.mjs
```

Build native Icarus in the job before differential tests. Keep the existing
macOS, Linux, and Windows jobs unchanged.

**Step 6: Document supported behavior**

Add a concise WASM section to the root README linking to `wasm/README.md`.
Document Node 24, in-memory files, the three-stage architecture, the API entry
points, supported built-in VPI modules, non-goals, worker-per-call cost, and
GPL distribution obligations.

**Step 7: Run the full verification matrix**

Run:

```bash
make distclean || true
autoconf
./configure
make -j"$(nproc)" check
make -C wasm clean build
npm --prefix wasm/package ci
npm --prefix wasm/package run build:ts
node --unhandled-rejections=strict --test wasm/package/test/*.test.mjs
node --test wasm/test/native-baseline.test.mjs \
  wasm/test/build-layout.test.mjs \
  wasm/test/compiler-target.test.mjs \
  wasm/test/runtime-smoke.test.mjs \
  wasm/test/differential.test.mjs
npm --prefix wasm/package pack --json
node wasm/test/clean-install.mjs
git status --short
```

Expected: every test passes; `git status --short` shows only intentionally
tracked source, documentation, lockfile, and size-baseline changes, with no
generated runtime or temporary files unless the release policy explicitly
tracks them.

**Step 8: Request code review**

Use `@superpowers:requesting-code-review`. The review must focus on native
behavior preservation, static VPI registration completeness, Emscripten exit
handling, worker cleanup races, path validation, package provenance, and GPL
notices.

**Step 9: Commit the release-ready package**

```bash
git add .github/workflows/test.yml .gitignore README.md wasm
git commit -m "feat: package iverilog simulator for node wasm"
```

## Completion Criteria

Implementation is complete only when all of the following are true:

- a clean pinned-container build emits the three runtime pairs;
- the npm tarball runs on a clean Node 24 installation with no native Icarus;
- common Verilog/SystemVerilog, `$display`, plusargs, `$readmemh`, `$clog2`,
  dynamic-array system functions, and VCD output pass;
- invalid HDL resolves as a stage result while infrastructure faults reject;
- abort, timeout, repeated calls, and concurrent calls leave no worker leaks;
- the ten-case native/WASM differential suite passes;
- existing native `make check` and platform CI remain green;
- release contents, source provenance, GPL text, and size baseline are verified;
- external VPI, VHDL, browser, FST/LXT, and host filesystem access remain
  explicitly unsupported.
