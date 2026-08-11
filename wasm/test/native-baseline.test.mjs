import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import test from 'node:test';

import { captureNativeBaseline } from './native-baseline.mjs';

test('native baseline records compile, run, diagnostics, plusargs and VCD', async () => {
    const baseline = await captureNativeBaseline({ repoRoot: process.cwd() });

    assert.equal(baseline.hello.exitCode, 0);
    assert.match(baseline.hello.stdout, /Hello, WASM/);
    assert.notEqual(baseline.compileError.exitCode, 0);
    assert.match(baseline.compileError.stderr, /compile-error\.v:3:/);
    assert.equal(baseline.multifile.exitCode, 0);
    assert.match(baseline.multifile.stdout, /multifile=a5/);
    assert.match(baseline.runtime.stdout, /seed=42 value=a5/);
    assert.match(baseline.runtime.vcd, /\$enddefinitions \$end/);
});

test('native baseline matches the checked-in gold result', async () => {
    const [actual, expectedJson] = await Promise.all([
        captureNativeBaseline({ repoRoot: process.cwd() }),
        readFile(new URL('./gold/native-baseline.json', import.meta.url), 'utf8'),
    ]);

    assert.deepEqual(actual, JSON.parse(expectedJson));
});
