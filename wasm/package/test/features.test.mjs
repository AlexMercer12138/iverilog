import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import test from 'node:test';

import { simulate } from '../dist/index.js';

const fixtureRoot = new URL('../../test/fixtures/', import.meta.url);

test('supports plusargs and readmemh with exact display output', async () => {
    const result = await simulate({
        files: [
            {
                path: 'runtime.sv',
                data: [
                    'module runtime;',
                    '  logic [7:0] memory [0:0];',
                    '  integer seed;',
                    '  initial begin',
                    '    if (!$value$plusargs("seed=%d", seed)) seed = -1;',
                    '    $readmemh("vectors.hex", memory);',
                    '    $display("seed=%0d value=%02x", seed, memory[0]);',
                    '  end',
                    'endmodule',
                    '',
                ].join('\n'),
            },
            { path: 'vectors.hex', data: 'a5\n' },
        ],
        sources: ['runtime.sv'],
        generation: '2012',
        plusargs: ['+seed=42'],
    });

    assert.equal(result.success, true, result.stderr);
    assert.equal(result.stdout, 'seed=42 value=a5\n');
});

test('returns VCD artifacts and all stage timings', async () => {
    const [source, vectors] = await Promise.all([
        readFile(new URL('runtime/runtime.sv', fixtureRoot), 'utf8'),
        readFile(new URL('runtime/vectors.hex', fixtureRoot)),
    ]);
    const result = await simulate({
        files: [
            { path: 'runtime/runtime.sv', data: source },
            { path: 'runtime/vectors.hex', data: vectors },
        ],
        sources: ['runtime/runtime.sv'],
        generation: '2012',
        plusargs: ['+seed=42'],
        artifacts: ['dump.vcd'],
    });

    assert.equal(result.success, true, result.stderr);
    assert.match(result.stdout, /seed=42 value=a5\n/);
    assert.match(
        new TextDecoder().decode(result.artifacts.get('dump.vcd')),
        /#10\n/,
    );
    assert.equal(result.timings.preprocess >= 0, true);
    assert.equal(result.timings.compile >= 0, true);
    assert.equal(result.timings.run >= 0, true);
});

test('returns requested artifacts written before a runtime failure', async () => {
    const result = await simulate({
        files: [{
            path: 'fatal.v',
            data: [
                'module fatal;',
                '  initial begin',
                '    $dumpfile("dump.vcd");',
                '    $dumpvars(0, fatal);',
                '    #1 $fatal(1, "intentional failure");',
                '  end',
                'endmodule',
                '',
            ].join('\n'),
        }],
        sources: ['fatal.v'],
        artifacts: ['dump.vcd'],
    });

    assert.equal(result.success, false);
    assert.equal(result.stage, 'run');
    assert.equal(result.exitCode, 1);
    assert.match(
        new TextDecoder().decode(result.artifacts.get('dump.vcd')),
        /#1\n/,
    );
});

test('supports clog2 and SystemVerilog dynamic array methods', async () => {
    const result = await simulate({
        files: [{
            path: 'features.sv',
            data: [
                'module features;',
                '  localparam integer width = $clog2(9);',
                '  int values[];',
                '  initial begin',
                "    values = '{1, 2, 3, 4};",
                '    values.reverse();',
                '    $display("width=%0d first=%0d size=%0d",',
                '             width, values[0], values.size());',
                '  end',
                'endmodule',
                '',
            ].join('\n'),
        }],
        sources: ['features.sv'],
        generation: '2012',
    });

    assert.equal(result.success, true, result.stderr);
    assert.equal(result.stdout, 'width=4 first=4 size=4\n');
});

test('preserves original paths in compile diagnostics', async () => {
    const result = await simulate({
        files: [{
            path: 'src/broken.sv',
            data: 'module broken;\n  logic value = ;\nendmodule\n',
        }],
        sources: ['src/broken.sv'],
        generation: '2012',
    });

    assert.equal(result.success, false);
    assert.equal(result.stage, 'compile');
    assert.match(result.stderr, /src\/broken\.sv:2:/);
    assert.equal(result.timings.preprocess >= 0, true);
    assert.equal(result.timings.compile >= 0, true);
    assert.equal(result.timings.run, undefined);
});
