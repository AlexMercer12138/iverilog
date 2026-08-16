import assert from 'node:assert/strict';
import { mkdtemp, mkdir, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { spawn } from 'node:child_process';
import test from 'node:test';
import { fileURLToPath } from 'node:url';

const repoRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');

function runGenerator(environment) {
    return new Promise((resolve, reject) => {
        const child = spawn('bash', ['wasm/generate-source.sh'], {
            cwd: repoRoot,
            env: environment,
            stdio: ['ignore', 'pipe', 'pipe'],
        });
        let stderr = '';
        child.stderr.setEncoding('utf8');
        child.stderr.on('data', chunk => { stderr += chunk; });
        child.once('error', reject);
        child.once('close', exitCode => {
            if (exitCode !== 0) {
                reject(new Error(`source generator exited ${exitCode}:\n${stderr}`));
                return;
            }
            resolve();
        });
    });
}

function runVerifier(packageRoot, environment = process.env) {
    const verifierUrl = new URL('../verify-package.mjs', import.meta.url).href;
    const source = `
        import { verifyPackage } from ${JSON.stringify(verifierUrl)};
        try {
            await verifyPackage(process.argv[1]);
        } catch (error) {
            console.error(\`error: \${error.message}\`);
            process.exitCode = 1;
        }
    `;
    return new Promise((resolve, reject) => {
        const child = spawn('node', ['--input-type=module', '--eval', source, packageRoot], {
            cwd: repoRoot,
            env: environment,
            stdio: ['ignore', 'pipe', 'pipe'],
        });
        let stderr = '';
        child.stderr.setEncoding('utf8');
        child.stderr.on('data', chunk => { stderr += chunk; });
        child.once('error', reject);
        child.once('close', exitCode => resolve({ exitCode, stderr }));
    });
}

function currentRevision() {
    return new Promise((resolve, reject) => {
        const child = spawn('git', ['rev-parse', 'HEAD'], {
            cwd: repoRoot,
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
                reject(new Error(`git rev-parse exited ${exitCode}:\n${stderr}`));
                return;
            }
            resolve(stdout.trim());
        });
    });
}

function run(command, args, cwd, environment = process.env) {
    return new Promise((resolve, reject) => {
        const child = spawn(command, args, {
            cwd,
            env: environment,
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
            resolve(stdout.trim());
        });
    });
}

test('source metadata accepts a host-provided revision without Git metadata', async () => {
    const directory = await mkdtemp(path.join(tmpdir(), 'iverilog-source-'));
    const output = path.join(directory, 'SOURCE.md');
    const versionHeader = path.join(directory, 'version_tag.h');
    const revision = '0123456789abcdef0123456789abcdef01234567';
    try {
        await runGenerator({
            ...process.env,
            GIT_DIR: path.join(directory, 'missing-git-directory'),
            IVL_WASM_GIT_COMMIT: revision,
            IVL_WASM_SOURCE_OUTPUT: output,
            IVL_WASM_VERSION_OUTPUT: versionHeader,
        });
        assert.match(await readFile(output, 'utf8'), new RegExp(revision));
        assert.equal(
            await readFile(versionHeader, 'utf8'),
            `#define VERSION_TAG "${revision}"\n`,
        );
    } finally {
        await rm(directory, { recursive: true, force: true });
    }
});

test('package verification rejects source metadata from another revision', async () => {
    const packageRoot = await mkdtemp(path.join(tmpdir(), 'iverilog-package-'));
    const runtimeRoot = path.join(packageRoot, 'dist/runtime');
    const revision = await currentRevision();
    const otherRevision = '89abcdef0123456789abcdef0123456789abcdef';
    try {
        await mkdir(runtimeRoot, { recursive: true });
        for (const name of ['ivl', 'ivlpp', 'vvp']) {
            await writeFile(path.join(runtimeRoot, `${name}.mjs`), 'export default {}\n');
            await writeFile(
                path.join(runtimeRoot, `${name}.wasm`),
                Buffer.from(`wasm ${revision}`),
            );
        }
        const sourcePath = path.join(packageRoot, 'dist/SOURCE.md');
        await writeFile(sourcePath, `- Git revision: \`${revision}\`\n`);
        assert.deepEqual(await runVerifier(packageRoot, {
            ...process.env,
            GIT_DIR: path.join(packageRoot, 'redirected-git-directory'),
            GIT_WORK_TREE: packageRoot,
        }), { exitCode: 0, stderr: '' });

        await writeFile(sourcePath, `- Git revision: \`${otherRevision}\`\n`);
        const mismatch = await runVerifier(packageRoot);
        assert.notEqual(mismatch.exitCode, 0);
        assert.match(mismatch.stderr, /SOURCE\.md revision does not match build revision/);

        await writeFile(sourcePath, `- Git revision: \`${revision}\`\n`);
        await writeFile(path.join(runtimeRoot, 'ivl.wasm'), Buffer.from(`wasm ${otherRevision}`));
        const runtimeMismatch = await runVerifier(packageRoot);
        assert.notEqual(runtimeMismatch.exitCode, 0);
        assert.match(runtimeMismatch.stderr, /ivl\.wasm revision does not match build revision/);
    } finally {
        await rm(packageRoot, { recursive: true, force: true });
    }
});

test('package verification cannot override the checkout revision', async () => {
    const packageRoot = await mkdtemp(path.join(tmpdir(), 'iverilog-package-'));
    const runtimeRoot = path.join(packageRoot, 'dist/runtime');
    const otherRevision = '89abcdef0123456789abcdef0123456789abcdef';
    try {
        await mkdir(runtimeRoot, { recursive: true });
        for (const name of ['ivl', 'ivlpp', 'vvp']) {
            await writeFile(path.join(runtimeRoot, `${name}.mjs`), 'export default {}\n');
            await writeFile(
                path.join(runtimeRoot, `${name}.wasm`),
                Buffer.from(`wasm ${otherRevision}`),
            );
        }
        await writeFile(
            path.join(packageRoot, 'dist/SOURCE.md'),
            `- Git revision: \`${otherRevision}\`\n`,
        );
        const result = await runVerifier(packageRoot, {
            ...process.env,
            IVL_WASM_GIT_COMMIT: otherRevision,
        });
        assert.notEqual(result.exitCode, 0);
        assert.match(result.stderr, /SOURCE\.md revision does not match build revision/);
    } finally {
        await rm(packageRoot, { recursive: true, force: true });
    }
});

test('package verification rejects mixed runtime revisions', async () => {
    const packageRoot = await mkdtemp(path.join(tmpdir(), 'iverilog-package-'));
    const runtimeRoot = path.join(packageRoot, 'dist/runtime');
    const revision = await currentRevision();
    const otherRevision = '89abcdef0123456789abcdef0123456789abcdef';
    try {
        await mkdir(runtimeRoot, { recursive: true });
        for (const name of ['ivl', 'ivlpp', 'vvp']) {
            await writeFile(path.join(runtimeRoot, `${name}.mjs`), 'export default {}\n');
            await writeFile(path.join(runtimeRoot, `${name}.wasm`), Buffer.from(`wasm ${revision}`));
        }
        await writeFile(
            path.join(packageRoot, 'dist/SOURCE.md'),
            `- Git revision: \`${revision}\`\n`,
        );

        for (const name of ['ivlpp', 'vvp']) {
            const wasmPath = path.join(runtimeRoot, `${name}.wasm`);
            await writeFile(wasmPath, Buffer.from(`wasm ${otherRevision}`));
            const mismatch = await runVerifier(packageRoot);
            assert.notEqual(mismatch.exitCode, 0);
            assert.match(
                mismatch.stderr,
                new RegExp(`${name}\\.wasm revision does not match build revision`),
            );
            await writeFile(wasmPath, Buffer.from(`wasm ${revision}`));
        }
    } finally {
        await rm(packageRoot, { recursive: true, force: true });
    }
});

test('package verification cannot redirect the release directory', async () => {
    const verifierUrl = new URL('../verify-package.mjs', import.meta.url).href;
    const source = `
        import { verifyPackage } from ${JSON.stringify(verifierUrl)};
        try {
            await verifyPackage();
        } catch (error) {
            console.error(\`error: \${error.message}\`);
            process.exitCode = 1;
        }
    `;
    const result = await new Promise((resolve, reject) => {
        const child = spawn('node', ['--input-type=module', '--eval', source], {
            cwd: repoRoot,
            env: {
                ...process.env,
                IVL_WASM_PACKAGE_ROOT: path.join(tmpdir(), 'unverified-package'),
            },
            stdio: ['ignore', 'pipe', 'pipe'],
        });
        let stderr = '';
        child.stderr.setEncoding('utf8');
        child.stderr.on('data', chunk => { stderr += chunk; });
        child.once('error', reject);
        child.once('close', exitCode => resolve({ exitCode, stderr }));
    });
    assert.deepEqual(result, { exitCode: 0, stderr: '' });
});

test('release verification rejects tracked and untracked repository changes', async () => {
    const repository = await mkdtemp(path.join(tmpdir(), 'iverilog-release-repo-'));
    try {
        await run('git', ['init', '--quiet'], repository);
        await run('git', ['config', 'user.name', 'Release Test'], repository);
        await run('git', ['config', 'user.email', 'release-test@example.invalid'], repository);
        const tracked = path.join(repository, 'tracked.txt');
        await writeFile(tracked, 'committed\n');
        await run('git', ['add', 'tracked.txt'], repository);
        await run('git', ['commit', '--quiet', '-m', 'fixture'], repository);

        const { verifyCleanRepository } = await import('../verify-package.mjs');
        await assert.doesNotReject(verifyCleanRepository(repository));

        await writeFile(tracked, 'modified\n');
        await assert.rejects(verifyCleanRepository(repository), /repository is not clean/);

        await writeFile(tracked, 'committed\n');
        await writeFile(path.join(repository, 'untracked.txt'), 'untracked\n');
        await assert.rejects(verifyCleanRepository(repository), /repository is not clean/);
    } finally {
        await rm(repository, { recursive: true, force: true });
    }
});

test('build verifies source state before configuring', async () => {
    const [buildScript, makefile] = await Promise.all([
        readFile(path.join(repoRoot, 'wasm/build.sh'), 'utf8'),
        readFile(path.join(repoRoot, 'wasm/Makefile'), 'utf8'),
    ]);
    const verification = buildScript.indexOf('verify-source.mjs');
    assert.notEqual(verification, -1);
    assert.ok(verification < buildScript.indexOf('autoconf --force'));
    assert.match(makefile, /IVL_WASM_SOURCE_VERIFIED/);
});

test('build attestation cannot bypass a dirty accessible checkout', async () => {
    const repository = await mkdtemp(path.join(tmpdir(), 'iverilog-build-repo-'));
    try {
        await run('git', ['init', '--quiet'], repository);
        await run('git', ['config', 'user.name', 'Build Test'], repository);
        await run('git', ['config', 'user.email', 'build-test@example.invalid'], repository);
        const tracked = path.join(repository, 'tracked.txt');
        await writeFile(tracked, 'committed\n');
        await run('git', ['add', 'tracked.txt'], repository);
        await run('git', ['commit', '--quiet', '-m', 'fixture'], repository);
        const revision = await run('git', ['rev-parse', 'HEAD'], repository);
        await writeFile(tracked, 'modified\n');

        const { verifyBuildSource } = await import('../verify-source.mjs');
        await assert.rejects(
            verifyBuildSource(repository, {
                IVL_WASM_GIT_COMMIT: revision,
                IVL_WASM_SOURCE_VERIFIED: revision,
            }),
            /repository is not clean/,
        );
        await assert.doesNotReject(
            verifyBuildSource(path.join(repository, 'missing-checkout'), {
                IVL_WASM_GIT_COMMIT: revision,
                IVL_WASM_SOURCE_VERIFIED: revision,
            }),
        );
    } finally {
        await rm(repository, { recursive: true, force: true });
    }
});

test('build attestation cannot bypass a checkout with an unreadable index', async () => {
    const repository = await mkdtemp(path.join(tmpdir(), 'iverilog-build-repo-'));
    try {
        await run('git', ['init', '--quiet'], repository);
        await run('git', ['config', 'user.name', 'Build Test'], repository);
        await run('git', ['config', 'user.email', 'build-test@example.invalid'], repository);
        await writeFile(path.join(repository, 'tracked.txt'), 'committed\n');
        await run('git', ['add', 'tracked.txt'], repository);
        await run('git', ['commit', '--quiet', '-m', 'fixture'], repository);
        const revision = await run('git', ['rev-parse', 'HEAD'], repository);
        await writeFile(path.join(repository, '.git/index'), 'invalid index\n');

        const { verifyBuildSource } = await import('../verify-source.mjs');
        await assert.rejects(
            verifyBuildSource(repository, {
                IVL_WASM_GIT_COMMIT: revision,
                IVL_WASM_SOURCE_VERIFIED: revision,
            }),
            /git exited/,
        );
    } finally {
        await rm(repository, { recursive: true, force: true });
    }
});
