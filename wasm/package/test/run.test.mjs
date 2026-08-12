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
