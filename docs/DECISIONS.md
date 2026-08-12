# Project Decision Log

> This file preserves architectural decisions and rationale for AI coding
> assistants. Read it before changing the affected build paths.

---

## 2026-08-12: Pass source revision across the Docker boundary

**Context:** A Docker build mounted an isolated Git worktree at `/src`, but the
worktree's `.git` file referred to the main repository at an absolute host
path. The WebAssembly runtimes linked successfully, then source metadata
generation failed because that Git directory did not exist in the container.

**Decision:** The host `make -C wasm build` wrapper resolves `HEAD` and passes
the immutable 40-character revision as `IVL_WASM_GIT_COMMIT`, together with a
matching source-verification attestation. Before configure or compilation,
complete checkouts must have a clean worktree. The container accepts the host
attestation only when its worktree Git indirection cannot be resolved; direct
`build-local` calls in complete checkouts, including CI, verify locally.

**Why not:**

- Mount the main repository Git directory: this couples the build to host
  worktree internals and exposes more host state than the compiler needs.
- Omit the revision from worktree builds: the npm package must identify the
  exact corresponding source commit.

**Affects:** `wasm/Makefile`, `wasm/verify-source.mjs`, `wasm/generate-source.sh`,
`wasm/test/source-metadata.test.mjs`

**Tags:** #lesson-learned #tooling #infrastructure

---

## 2026-08-12: Validate release provenance without regenerating it

**Context:** Regenerating `dist/SOURCE.md` from the current checkout during
packaging could label an older WebAssembly build with a newer Git revision.

**Decision:** The WebAssembly build generates source metadata and embeds the
same 40-character revision in all three WebAssembly binaries. Packaging is
read-only with respect to provenance: it requires all six runtime files, then
checks that `dist/SOURCE.md`, every `.wasm`, and the checkout identify the
same revision. The production package and publish entry points also reject
tracked or untracked worktree changes, and ignore Git repository-redirection
environment variables when resolving the checkout.

**Why not:**

- Regenerate metadata during packaging: metadata could diverge from an
  existing binary after changing commits without rebuilding.
- Track generated metadata: its commit hash would make the file
  self-referential and would still not prove which binary it accompanies.

**Affects:** `wasm/build.sh`, `wasm/Makefile`, `wasm/verify-package.mjs`,
`wasm/package/test/package.test.mjs`

**Tags:** #release #provenance #reproducibility

---
