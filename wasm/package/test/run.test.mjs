import assert from 'node:assert/strict';
import test from 'node:test';

import { compile, run } from '../dist/index.js';

test('run executes compiled VVP and returns display output', async () => {
    const compiled = await compile({
        files: [{
            path: 'hello.v',
            data: [
                'module hello;',
                '  initial begin',
                '    $display("Hello from VVP");',
                '    $finish;',
                '  end',
                'endmodule',
                '',
            ].join('\n'),
        }],
        sources: ['hello.v'],
        top: 'hello',
    });

    assert.equal(compiled.success, true);
    assert.ok(compiled.program);

    const result = await run({ program: compiled.program });

    assert.equal(result.success, true);
    assert.equal(result.stage, 'run');
    assert.match(result.stdout, /Hello from VVP/);
    assert.deepEqual(result.artifacts, new Map());
});

test('run uses a nested virtual directory and collects artifacts from /work', async () => {
    const compiled = await compile({
        files: [{
            path: 'project/rtl/top.v',
            data: [
                'module top;',
                '  reg [7:0] memory [0:0];',
                '  initial begin',
                '    $dumpfile("/work/root.vcd");',
                '    $dumpvars(0, top);',
                '    $readmemh("../vectors/input.hex", memory);',
                '    #1;',
                '    if (memory[0] === 8\'h2a) $display("PASS");',
                '    else $display("FAIL");',
                '    $finish;',
                '  end',
                'endmodule',
                '',
            ].join('\n'),
        }],
        sources: ['project/rtl/top.v'],
        top: 'top',
    });
    assert.equal(compiled.success, true);
    assert.ok(compiled.program);

    const result = await run({
        program: compiled.program,
        files: [
            { path: 'project/rtl/.keep', data: '' },
            { path: 'project/vectors/input.hex', data: '2a\n' },
        ],
        runCwd: 'project/rtl',
        artifacts: ['root.vcd'],
    });

    assert.equal(result.success, true, JSON.stringify(result));
    assert.match(result.stdout, /PASS/);
    assert.doesNotMatch(result.stdout, /FAIL/);
    assert.match(
        new TextDecoder().decode(result.artifacts.get('root.vcd')),
        /\$enddefinitions \$end/,
    );
});

test('run rejects a virtual directory that was not staged', async () => {
    const compiled = await compile({
        files: [{ path: 'top.v', data: 'module top; endmodule\n' }],
        sources: ['top.v'],
    });
    assert.ok(compiled.program);

    await assert.rejects(
        run({
            program: compiled.program,
            files: [{ path: 'project/rtl/.keep', data: '' }],
            runCwd: 'project/missing',
        }),
        error => error?.code === 'INVALID_INPUT'
            && /runCwd/.test(error.message),
    );
});
