import assert from 'node:assert/strict';
import test from 'node:test';

import { compile } from '../dist/index.js';

test('compile returns a nonempty VVP program', async () => {
    const result = await compile({
        files: [{
            path: 'hello.v',
            data: 'module hello; initial $display("Hello, WASM"); endmodule\n',
        }],
        sources: ['hello.v'],
        top: 'hello',
    });

    assert.equal(result.success, true);
    assert.equal(result.stage, 'compile');
    assert.ok(result.program instanceof Uint8Array);
    assert.ok(result.program.length > 0);
});

test('compile reports syntax errors with the original path and line', async () => {
    const result = await compile({
        files: [{
            path: 'rtl/broken.v',
            data: [
                'module broken;',
                '  wire value;',
                '  assign value = ;',
                'endmodule',
                '',
            ].join('\n'),
        }],
        sources: ['rtl/broken.v'],
    });

    assert.equal(result.success, false);
    assert.equal(result.stage, 'compile');
    assert.equal(result.program, undefined);
    assert.match(result.stderr, /rtl\/broken\.v:3:/);
    assert.equal(result.combinedOutput, result.stderr);
});
