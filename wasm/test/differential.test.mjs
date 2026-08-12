import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import test from 'node:test';

import {
    formatDifferentialFailure,
    loadDifferentialCase,
    runDifferentialCase,
} from './differential.mjs';
import { normalizeOutput } from './normalize-output.mjs';

const manifest = JSON.parse(await readFile(
    new URL('./ivtest-manifest.json', import.meta.url),
    'utf8',
));

test('normalization changes only approved unstable output', () => {
    const input = [
        '/tmp/ivtest-root/source.v:3: warning: keep this',
        'Icarus Verilog version 14.0 (devel) (abc123)',
        ' ... 1E-06 seconds, 10.0/5.0/2.0 KBytes size/rss/shared',
        'meaningful  spacing',
        '',
    ].join('\r\n');

    assert.equal(normalizeOutput(input, {
        fixtureRoot: '/tmp/ivtest-root',
    }), [
        '<ROOT>/source.v:3: warning: keep this',
        '<VERSION>',
        '<TIME>',
        'meaningful  spacing',
        '',
    ].join('\n'));
});

test('normalization preserves unknown timing-like HDL output', () => {
    const output = ' ... 1 seconds, user generated message\n';
    assert.equal(normalizeOutput(output), output);
});

test('normalization recognizes exact Icarus version banners only', () => {
    const banners = [
        'Icarus Verilog version 14.0 (devel) ()',
        'Icarus Verilog Preprocessor version 14.0 (devel) (abc123)',
        'Icarus Verilog runtime version 14.0 (devel) (abc123)',
    ];
    assert.equal(normalizeOutput(`${banners.join('\n')}\n`), [
        '<VERSION>',
        '<VERSION>',
        '<VERSION>',
        '',
    ].join('\n'));

    const unknown = 'Icarus Verilog version is printed by HDL\n';
    assert.equal(normalizeOutput(unknown), unknown);
});

for (const entry of manifest) {
    const fixture = await loadDifferentialCase(entry);
    test(`native/WASM parity: ${entry.name}`, {
        skip: fixture.skipReason,
    }, async () => {
        const comparison = await runDifferentialCase(fixture);
        assert.equal(
            comparison.equal,
            true,
            formatDifferentialFailure(entry.name, comparison),
        );
    });
}
