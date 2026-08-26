import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import test from 'node:test';

import { compile, run, simulate } from '../dist/index.js';

const interleavedSource = await readFile(
    new URL('./fixtures/interleaved-output.v', import.meta.url),
    'utf8',
);

const specifySource = [
    '`timescale 1ns/1ns',
    'module delayed_buffer(input source, output destination);',
    '  buf (destination, source);',
    '  specify',
    '    (source => destination) = 5;',
    '  endspecify',
    'endmodule',
    'module specify_test;',
    '  reg source;',
    '  wire destination;',
    '  delayed_buffer dut(.source(source), .destination(destination));',
    '  initial begin',
    '    source = 0;',
    '    #10 source = 1;',
    '    #1 $display("after_one=%b", destination);',
    '    #5 $display("after_six=%b", destination);',
    '    $finish;',
    '  end',
    'endmodule',
    '',
].join('\n');

function specifyRequest(overrides = {}) {
    return {
        files: [{ path: 'specify.v', data: specifySource }],
        sources: ['specify.v'],
        top: 'specify_test',
        ...overrides,
    };
}

test('simulate supports shared macros, includes, top, and boolean defines', async () => {
    const result = await simulate({
        files: [
            {
                path: 'rtl/macros.sv',
                data: '`define CROSS_FILE_VALUE 8\'hA5\n',
            },
            {
                path: 'include/config.svh',
                data: '`define INCLUDED_LABEL "selected"\n',
            },
            {
                path: 'rtl/dut.sv',
                data: [
                    '`include "config.svh"',
                    'module dut(output logic [7:0] value);',
                    '`ifdef FEATURE_ENABLED',
                    '  assign value = `CROSS_FILE_VALUE;',
                    '`else',
                    '  assign value = 8\'h00;',
                    '`endif',
                    'endmodule',
                    '',
                ].join('\n'),
            },
            {
                path: 'rtl/tb.sv',
                data: [
                    'module selected_top;',
                    '  logic [7:0] value;',
                    '  dut dut_i(.value(value));',
                    '  initial begin',
                    '    #1 $display("%s=%02x", `INCLUDED_LABEL, value);',
                    '    $finish;',
                    '  end',
                    'endmodule',
                    'module unselected_top;',
                    '  initial $display("wrong top");',
                    'endmodule',
                    '',
                ].join('\n'),
            },
        ],
        sources: ['rtl/macros.sv', 'rtl/dut.sv', 'rtl/tb.sv'],
        includeDirs: ['include'],
        defines: { FEATURE_ENABLED: true },
        generation: '2012',
        top: 'selected_top',
        artifacts: ['missing.vcd'],
    });

    assert.equal(result.success, true, JSON.stringify(result));
    assert.equal(result.stage, 'run');
    assert.match(result.stdout, /selected=a5/);
    assert.doesNotMatch(result.stdout, /wrong top/);
    assert.equal(result.artifacts.has('missing.vcd'), false);
});

test('simulate resolves runtime files from a nested virtual directory', async () => {
    const result = await simulate({
        files: [
            {
                path: 'project/rtl/top.v',
                data: [
                    'module top;',
                    '  reg [7:0] memory [0:0];',
                    '  initial begin',
                    '    $readmemh("../vectors/input.hex", memory);',
                    '    if (memory[0] === 8\'h2a) $display("PASS");',
                    '    else $display("FAIL");',
                    '    $finish;',
                    '  end',
                    'endmodule',
                    '',
                ].join('\n'),
            },
            { path: 'project/vectors/input.hex', data: '2a\n' },
        ],
        sources: ['project/rtl/top.v'],
        top: 'top',
        runCwd: 'project/rtl',
    });

    assert.equal(result.success, true, JSON.stringify(result));
    assert.match(result.stdout, /PASS/);
    assert.doesNotMatch(result.stdout, /FAIL/);
});

test('simulate returns ordered combined output through the worker client', async () => {
    const result = await simulate({
        files: [{ path: 'interleaved-output.v', data: interleavedSource }],
        sources: ['interleaved-output.v'],
        top: 'interleaved_output',
    });
    const positions = [
        result.combinedOutput.indexOf('stdout-1'),
        result.combinedOutput.indexOf('stderr-1'),
        result.combinedOutput.indexOf('stdout-2'),
        result.combinedOutput.indexOf('stderr-2'),
    ];

    assert.equal(positions.every(position => position >= 0), true, result.combinedOutput);
    assert.deepEqual([...positions].sort((left, right) => left - right), positions);
});

test('simulate ignores specify path delays by default', async () => {
    const result = await simulate(specifyRequest());

    assert.equal(result.success, true, result.stderr);
    assert.match(result.stdout, /after_one=1\nafter_six=1\n/u);
});

test('compile and simulate enable specify path delays when requested', async () => {
    const compiled = await compile(specifyRequest({ specify: true }));
    assert.equal(compiled.success, true, compiled.stderr);
    assert.ok(compiled.program instanceof Uint8Array);

    const ran = await run({ program: compiled.program });
    assert.equal(ran.success, true, ran.stderr);
    assert.match(ran.stdout, /after_one=0\nafter_six=1\n/u);

    const simulated = await simulate(specifyRequest({ specify: true }));
    assert.equal(simulated.success, true, simulated.stderr);
    assert.match(simulated.stdout, /after_one=0\nafter_six=1\n/u);
});
