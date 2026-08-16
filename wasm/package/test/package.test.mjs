import assert from 'node:assert/strict';
import { mkdir, mkdtemp, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { spawn } from 'node:child_process';
import test from 'node:test';
import { fileURLToPath } from 'node:url';
import { findForbiddenBuildPath } from './package-inspection.mjs';

const packageRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const repoRoot = path.resolve(packageRoot, '../..');

const expectedFiles = [
    'LICENSE',
    'README.md',
    'dist/SOURCE.md',
    'dist/client.d.ts',
    'dist/client.js',
    'dist/errors.d.ts',
    'dist/errors.js',
    'dist/index.d.ts',
    'dist/index.js',
    'dist/protocol.d.ts',
    'dist/protocol.js',
    'dist/runtime.d.ts',
    'dist/runtime.js',
    'dist/runtime/ivl.mjs',
    'dist/runtime/ivl.wasm',
    'dist/runtime/ivlpp.mjs',
    'dist/runtime/ivlpp.wasm',
    'dist/runtime/vvp.mjs',
    'dist/runtime/vvp.wasm',
    'dist/types.d.ts',
    'dist/types.js',
    'dist/validate.d.ts',
    'dist/validate.js',
    'dist/worker.d.ts',
    'dist/worker.js',
    'package.json',
];

function run(command, args, cwd) {
    return new Promise((resolve, reject) => {
        const child = spawn(command, args, {
            cwd,
            stdio: ['ignore', 'pipe', 'pipe'],
        });
        let stdout = '';
        let stderr = '';
        child.stdout.setEncoding('utf8');
        child.stderr.setEncoding('utf8');
        child.stdout.on('data', chunk => { stdout += chunk; });
        child.stderr.on('data', chunk => { stderr += chunk; });
        child.once('error', reject);
        child.once('close', exitCode => {
            if (exitCode !== 0) {
                reject(new Error(`${command} exited ${exitCode}:\n${stderr}`));
                return;
            }
            resolve(stdout);
        });
    });
}

test('absolute build path detection covers text and file URI boundaries', () => {
    const cases = [
        [`{"root":"prefix ${repoRoot}/build"}`, repoRoot],
        ['file:///src/project/input.v', '/src/'],
        ['generated from /src/project/input.v', '/src/'],
        ['`/src/project/input.v`', '/src/'],
        ['[/src/project/input.v]', '/src/'],
        ['{/src/project/input.v}', '/src/'],
        [',/src/project/input.v', '/src/'],
        ['>/src/project/input.v', '/src/'],
    ];
    for (const [contents, expected] of cases) {
        assert.equal(findForbiddenBuildPath(Buffer.from(contents), repoRoot), expected);
    }
    assert.equal(
        findForbiddenBuildPath(
            Buffer.from('/emsdk/emscripten/system/lib/libcxxabi/src/private_typeinfo.cpp'),
            repoRoot,
        ),
        undefined,
    );
});

test('npm publish lifecycle validates provenance without breaking repacks', async () => {
    const metadata = JSON.parse(await readFile(path.join(packageRoot, 'package.json'), 'utf8'));
    assert.equal(metadata.scripts.prepublishOnly, 'node ../verify-package.mjs');
    assert.equal(metadata.scripts.prepack, undefined);
});

test('package supports the extension host Node.js baseline', async () => {
    const metadata = JSON.parse(await readFile(path.join(packageRoot, 'package.json'), 'utf8'));
    assert.equal(metadata.engines.node, '>=18.15.0');
});

test('package uses the immutable extension-host release version', async () => {
    const metadata = JSON.parse(await readFile(path.join(packageRoot, 'package.json'), 'utf8'));
    assert.equal(metadata.version, '0.1.1');
});

test('npm tarball contains only the declared release files', async () => {
    const destination = await mkdtemp(path.join(tmpdir(), 'iverilog-pack-'));
    try {
        const output = await run('npm', [
            'pack',
            '--json',
            '--pack-destination',
            destination,
        ], packageRoot);
        const [packed] = JSON.parse(output);
        assert.deepEqual(
            packed.files.map(file => file.path).sort(),
            expectedFiles,
        );
        const extractionRoot = path.join(destination, 'unpacked');
        await mkdir(extractionRoot);
        await run('tar', [
            '-xzf',
            path.join(destination, packed.filename),
            '-C',
            extractionRoot,
        ], destination);
        for (const file of packed.files) {
            const data = await readFile(path.join(extractionRoot, 'package', file.path));
            const buildRoot = findForbiddenBuildPath(data, repoRoot);
            assert.equal(
                buildRoot,
                undefined,
                `${file.path} contains absolute build path ${buildRoot}`,
            );
        }
        const [source, revision] = await Promise.all([
            readFile(path.join(extractionRoot, 'package/dist/SOURCE.md'), 'utf8'),
            run('git', ['rev-parse', 'HEAD'], repoRoot).then(value => value.trim()),
        ]);
        assert.match(source, new RegExp(revision));
        for (const name of ['ivl', 'ivlpp', 'vvp']) {
            const wasm = await readFile(
                path.join(extractionRoot, `package/dist/runtime/${name}.wasm`),
            );
            assert.ok(
                wasm.includes(Buffer.from(revision)),
                `${name}.wasm does not contain the packaged source revision`,
            );
        }
    } finally {
        await rm(destination, { recursive: true, force: true });
    }
});

test('release metadata identifies the source and exact build revision', async () => {
    const [source, expectedLicense, packagedLicense, revision] = await Promise.all([
        readFile(path.join(packageRoot, 'dist/SOURCE.md'), 'utf8'),
        readFile(path.join(repoRoot, 'COPYING'), 'utf8'),
        readFile(path.join(packageRoot, 'LICENSE'), 'utf8'),
        run('git', ['rev-parse', 'HEAD'], repoRoot).then(value => value.trim()),
    ]);

    assert.equal(packagedLicense, expectedLicense);
    assert.match(source, /https:\/\/github\.com\/AlexMercer12138\/iverilog/);
    assert.match(source, new RegExp(revision));
    assert.match(source, /emscripten\/emsdk:6\.0\.6/);
    assert.match(source, /git clone https:\/\/github\.com\/AlexMercer12138\/iverilog/);
    assert.match(source, new RegExp(`git checkout --detach ${revision}`));
    assert.match(source, /make -C wasm clean build package/);
    assert.match(source, /external VPI is not supported/i);
    assert.doesNotMatch(source, /@[A-Z_]+@/);
    assert.doesNotMatch(source, new RegExp(repoRoot.replaceAll('\\', '\\\\')));
});
