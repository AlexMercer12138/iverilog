import assert from 'node:assert/strict';
import test from 'node:test';

import { callMain, capture, loadRuntime } from './helpers/load-runtime.mjs';

function compilerConfig({ modules = [], output, target = 'vvp.tgt' }) {
    return [
        'basedir:/work',
        ...modules.map(module => `module:${module}`),
        '-t:dll',
        `flag:DLL=${target}`,
        'generation:2012',
        'generation:no-specify',
        `out:${output}`,
        'iwidth:32',
        'widthcap:65536',
        'functor:cprop',
        'functor:nodangle',
        '',
    ].join('\n');
}

test('ivl wasm invokes the statically linked vvp target', async () => {
    const output = capture();
    const runtime = await loadRuntime('ivl', output);
    runtime.FS.mkdir('/work');
    runtime.FS.writeFile(
        '/work/input.v',
        'module top; initial $finish; endmodule\n',
    );
    runtime.FS.writeFile(
        '/work/ivl.conf',
        compilerConfig({ output: '/work/out.vvp' }),
    );

    const exitCode = callMain(
        runtime,
        ['-C/work/ivl.conf', '--', '/work/input.v'],
    );

    assert.equal(exitCode, 0, output.stderr.join(''));
    const program = runtime.FS.readFile('/work/out.vvp');
    assert.ok(program.byteLength > 32);
    assert.match(
        new TextDecoder().decode(program),
        /^#![^\n]*\n:ivl_version "[^"]+"(?: "[^"]+")?;\n/,
    );
});

test('ivl wasm rejects an unsupported target module', async () => {
    const output = capture();
    const runtime = await loadRuntime('ivl', output);
    runtime.FS.mkdir('/work');
    runtime.FS.writeFile(
        '/work/input.v',
        'module top; endmodule\n',
    );
    runtime.FS.writeFile(
        '/work/ivl.conf',
        compilerConfig({
            output: '/work/out.vvp',
            target: 'custom.tgt',
        }),
    );

    const exitCode = callMain(
        runtime,
        ['-C/work/ivl.conf', '--', '/work/input.v'],
    );

    assert.notEqual(exitCode, 0);
    assert.match(
        output.stderr.join(''),
        /WASM build only supports the vvp target/,
    );
});

test('ivl wasm loads built-in vpi startup tables', async () => {
    const output = capture();
    const runtime = await loadRuntime('ivl', output);
    runtime.FS.mkdir('/work');
    runtime.FS.writeFile(
        '/work/input.v',
        [
            'module top;',
            '  localparam integer width = $clog2(9);',
            '  initial $display("width=%0d", width);',
            'endmodule',
            '',
        ].join('\n'),
    );
    runtime.FS.writeFile(
        '/work/ivl.conf',
        compilerConfig({
            modules: ['system.vpi', 'v2005_math.vpi'],
            output: '/work/out.vvp',
        }),
    );

    const exitCode = callMain(
        runtime,
        ['-C/work/ivl.conf', '--', '/work/input.v'],
    );

    assert.equal(exitCode, 0, output.stderr.join(''));
    assert.equal(output.stderr.join(''), '');
    assert.ok(runtime.FS.readFile('/work/out.vvp').byteLength > 32);
});
