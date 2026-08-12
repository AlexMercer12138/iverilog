import assert from 'node:assert/strict';
import test from 'node:test';

import { callMain, capture, loadRuntime } from './helpers/load-runtime.mjs';

const hello = 'module top; initial $display("Hello, WASM"); endmodule\n';

function compilerConfig({ generation, output }) {
    return [
        'basedir:/work',
        'module:system.vpi',
        'module:v2005_math.vpi',
        'module:v2009.vpi',
        '-t:dll',
        'flag:DLL=vvp.tgt',
        `generation:${generation}`,
        'generation:no-specify',
        `out:${output}`,
        'iwidth:32',
        'widthcap:65536',
        'functor:cprop',
        'functor:nodangle',
        '',
    ].join('\n');
}

async function runIvlpp(files) {
    const output = capture();
    const runtime = await loadRuntime('ivlpp', output);
    runtime.FS.mkdir('/work');
    for (const file of files) {
        runtime.FS.writeFile(`/work/${file.path}`, file.data);
    }

    const outputPath = '/work/preprocessed.v';
    const exitCode = callMain(runtime, [
        '-o',
        outputPath,
        ...files.map(file => `/work/${file.path}`),
    ]);

    assert.equal(exitCode, 0, output.stderr.join(''));
    return runtime.FS.readFile(outputPath);
}

async function runIvl(preprocessed, { generation }) {
    const output = capture();
    const runtime = await loadRuntime('ivl', output);
    runtime.FS.mkdir('/work');
    runtime.FS.writeFile('/work/input.v', preprocessed);
    runtime.FS.writeFile(
        '/work/ivl.conf',
        compilerConfig({ generation, output: '/work/program.vvp' }),
    );

    const exitCode = callMain(
        runtime,
        ['-C/work/ivl.conf', '--', '/work/input.v'],
    );

    assert.equal(exitCode, 0, output.stderr.join(''));
    return runtime.FS.readFile('/work/program.vvp');
}

async function runVvp(program) {
    const output = capture();
    const runtime = await loadRuntime('vvp', output);
    runtime.FS.mkdir('/work');
    runtime.FS.writeFile('/work/program.vvp', program);

    const exitCode = callMain(runtime, ['/work/program.vvp']);
    return {
        exitCode,
        stdout: output.stdout.join(''),
        stderr: output.stderr.join(''),
    };
}

test('three wasm stages run hello world', async () => {
    const preprocessed = await runIvlpp([{ path: 'hello.v', data: hello }]);
    const program = await runIvl(preprocessed, { generation: '2012' });
    const result = await runVvp(program);

    assert.equal(result.exitCode, 0);
    assert.equal(result.stdout, 'Hello, WASM\n');
    assert.equal(result.stderr, '');
});
