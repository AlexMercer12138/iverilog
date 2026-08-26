import assert from 'node:assert/strict';
import test from 'node:test';

import {
    validateCompileRequest,
    validateRunRequest,
    validateSimulateRequest,
} from '../dist/validate.js';

function compileRequest(overrides = {}) {
    return {
        files: [{ path: 'top.v', data: 'module top; endmodule\n' }],
        sources: ['top.v'],
        ...overrides,
    };
}

function assertInvalid(action) {
    assert.throws(action, error => error?.code === 'INVALID_INPUT');
}

test('rejects an absolute virtual file path', () => {
    assertInvalid(() => validateCompileRequest(compileRequest({
        files: [{ path: '/tmp/top.v', data: '' }],
        sources: ['/tmp/top.v'],
    })));
});

test('rejects a source that escapes the virtual workspace', () => {
    assertInvalid(() => validateCompileRequest(compileRequest({
        files: [{ path: '../secret.v', data: 'module x; endmodule' }],
        sources: ['../secret.v'],
    })));
});

test('rejects NUL bytes and backslashes in virtual paths', () => {
    for (const path of ['top\0.v', 'rtl\\top.v']) {
        assertInvalid(() => validateCompileRequest(compileRequest({
            files: [{ path, data: '' }],
            sources: [path],
        })));
    }
});

test('rejects duplicate virtual file and source paths', () => {
    assertInvalid(() => validateCompileRequest(compileRequest({
        files: [
            { path: 'top.v', data: '' },
            { path: 'top.v', data: '' },
        ],
    })));
    assertInvalid(() => validateCompileRequest(compileRequest({
        sources: ['top.v', 'top.v'],
    })));
});

test('rejects virtual files with conflicting file and directory paths', () => {
    for (const files of [
        [
            { path: 'rtl', data: '' },
            { path: 'rtl/top.v', data: 'module top; endmodule\n' },
        ],
        [
            { path: 'rtl/top.v', data: 'module top; endmodule\n' },
            { path: 'rtl', data: '' },
        ],
    ]) {
        assertInvalid(() => validateCompileRequest(compileRequest({
            files,
            sources: ['rtl/top.v'],
        })));
    }
});

test('rejects sources that are absent from files', () => {
    assertInvalid(() => validateCompileRequest(compileRequest({
        sources: ['missing.v'],
    })));
});

test('rejects invalid generation and define names', () => {
    assertInvalid(() => validateCompileRequest(compileRequest({
        generation: 'verilog-latest',
    })));
    assertInvalid(() => validateCompileRequest(compileRequest({
        defines: { 'INVALID-NAME': true },
    })));
});

test('rejects reserved internal paths and non-normalized components', () => {
    for (const path of ['.iverilog/program.vvp', 'rtl//top.v', 'rtl/./top.v']) {
        assertInvalid(() => validateCompileRequest(compileRequest({
            files: [{ path, data: '' }],
            sources: [path],
        })));
    }
});

test('rejects artifact traversal and duplicate artifact paths', () => {
    assertInvalid(() => validateRunRequest({
        program: new Uint8Array([1]),
        artifacts: ['../dump.vcd'],
    }));
    assertInvalid(() => validateRunRequest({
        program: new Uint8Array([1]),
        artifacts: ['dump.vcd', 'dump.vcd'],
    }));
});

test('normalizes default and nested run directories', () => {
    const program = new Uint8Array([1]);
    assert.equal(validateRunRequest({ program }).runCwd, '.');
    assert.equal(validateRunRequest({
        program,
        files: [{ path: 'project/rtl/.keep', data: '' }],
        runCwd: 'project/rtl',
    }).runCwd, 'project/rtl');

    assert.equal(validateSimulateRequest(compileRequest()).runCwd, '.');
    assert.equal(validateSimulateRequest({
        files: [{ path: 'project/rtl/top.v', data: 'module top; endmodule\n' }],
        sources: ['project/rtl/top.v'],
        runCwd: 'project/rtl',
    }).runCwd, 'project/rtl');
});

test('rejects unsafe run directories', () => {
    const invalidPaths = [
        '',
        '/abs',
        '../rtl',
        'project/../rtl',
        'project/./rtl',
        'project//rtl',
        'project/rtl/',
        'project\\rtl',
        'project\0rtl',
        '.iverilog',
        '.iverilog/runtime',
    ];
    for (const runCwd of invalidPaths) {
        assertInvalid(() => validateRunRequest({
            program: new Uint8Array([1]),
            runCwd,
        }));
        assertInvalid(() => validateSimulateRequest(compileRequest({ runCwd })));
    }
});

test('rejects timeouts outside the Node timer range', () => {
    for (const timeoutMs of [
        0,
        -1,
        Number.POSITIVE_INFINITY,
        2_147_483_648,
    ]) {
        assertInvalid(() => validateCompileRequest(compileRequest({ timeoutMs })));
        assertInvalid(() => validateRunRequest({
            program: new Uint8Array([1]),
            timeoutMs,
        }));
    }

    assert.equal(validateCompileRequest(compileRequest({
        timeoutMs: 2_147_483_647,
    })).timeoutMs, 2_147_483_647);
});

test('requires plusargs to start with plus and rejects NUL bytes', () => {
    for (const plusarg of ['seed=42', '+seed=4\0']) {
        assertInvalid(() => validateRunRequest({
            program: new Uint8Array([1]),
            plusargs: [plusarg],
        }));
    }
});

test('normalizes defaults and clones compile request data', () => {
    const bytes = new Uint8Array([1, 2, 3]);
    const normalized = validateCompileRequest({
        files: [{ path: 'top.v', data: bytes }],
        sources: ['top.v'],
    });

    assert.equal(normalized.generation, '2005');
    assert.equal(normalized.specify, false);
    assert.equal(normalized.timeoutMs, 300_000);
    assert.notStrictEqual(normalized.files[0].data, bytes);
    bytes[0] = 9;
    assert.deepEqual([...normalized.files[0].data], [1, 2, 3]);
});

test('normalizes and validates the specify compiler option', () => {
    assert.equal(validateCompileRequest(compileRequest({
        specify: true,
    })).specify, true);
    assert.equal(validateSimulateRequest(compileRequest({
        specify: true,
    })).specify, true);

    for (const specify of [null, 0, 'true', {}]) {
        assertInvalid(() => validateCompileRequest(compileRequest({ specify })));
    }
});

test('clones run programs and accepts valid plusargs and artifacts', () => {
    const program = new Uint8Array([4, 5, 6]);
    const normalized = validateRunRequest({
        program,
        plusargs: ['+seed=42'],
        artifacts: ['dump.vcd'],
    });

    assert.equal(normalized.timeoutMs, 300_000);
    assert.notStrictEqual(normalized.program, program);
    program[0] = 9;
    assert.deepEqual([...normalized.program], [4, 5, 6]);
    assert.deepEqual(normalized.plusargs, ['+seed=42']);
    assert.deepEqual(normalized.artifacts, ['dump.vcd']);
});

test('normalizes simulate compile and run options together', () => {
    const normalized = validateSimulateRequest({
        ...compileRequest(),
        generation: '2012',
        plusargs: ['+seed=42'],
        artifacts: ['dump.vcd'],
    });

    assert.equal(normalized.generation, '2012');
    assert.deepEqual(normalized.plusargs, ['+seed=42']);
    assert.deepEqual(normalized.artifacts, ['dump.vcd']);
});

test('public operations validate requests before starting workers', async () => {
    const api = await import('../dist/index.js');
    const requests = {
        compile: compileRequest({ sources: ['missing.v'] }),
        run: { program: [1] },
        simulate: compileRequest({ generation: 'latest' }),
    };

    for (const operation of ['compile', 'run', 'simulate']) {
        assert.equal(typeof api[operation], 'function');
        await assert.rejects(
            api[operation](requests[operation]),
            error => error?.code === 'INVALID_INPUT',
        );
    }
});
