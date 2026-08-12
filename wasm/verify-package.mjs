import { readFile } from 'node:fs/promises';
import path from 'node:path';
import process from 'node:process';
import { fileURLToPath } from 'node:url';
import { spawn } from 'node:child_process';

const scriptRoot = path.dirname(fileURLToPath(import.meta.url));
const repoRoot = path.resolve(scriptRoot, '..');
const packageRoot = path.join(scriptRoot, 'package');
const revisionPattern = /^[0-9a-f]{40}$/;

const gitEnvironment = Object.fromEntries(
    Object.entries(process.env).filter(([name]) => !name.startsWith('GIT_')),
);

function run(command, args, cwd, environment = process.env) {
    return new Promise((resolve, reject) => {
        const child = spawn(command, args, {
            cwd,
            env: environment,
            stdio: ['ignore', 'pipe', 'inherit'],
        });
        let stdout = '';
        child.stdout.setEncoding('utf8');
        child.stdout.on('data', chunk => { stdout += chunk; });
        child.once('error', reject);
        child.once('close', exitCode => {
            if (exitCode !== 0) {
                reject(new Error(`${command} exited ${exitCode}`));
                return;
            }
            resolve(stdout.trim());
        });
    });
}

export async function gitRevision(root = repoRoot) {
    const revision = await run('git', ['rev-parse', 'HEAD'], root, gitEnvironment);
    if (!revisionPattern.test(revision)) {
        throw new Error('build revision must be a 40-character lowercase hexadecimal hash');
    }
    return revision;
}

export async function verifyCleanRepository(root = repoRoot) {
    const changes = await run(
        'git',
        ['status', '--porcelain=v1', '--untracked-files=all'],
        root,
        gitEnvironment,
    );
    if (changes !== '') {
        throw new Error(`repository is not clean:\n${changes}`);
    }
}

export async function verifyPackage(root = packageRoot) {
    const revision = await gitRevision();
    const runtimeRoot = path.join(root, 'dist/runtime');
    const runtimeNames = ['ivl', 'ivlpp', 'vvp'];
    const runtimeFiles = runtimeNames.flatMap(name => [`${name}.mjs`, `${name}.wasm`]);
    const [source, ...runtimeData] = await Promise.all([
        readFile(path.join(root, 'dist/SOURCE.md'), 'utf8'),
        ...runtimeFiles.map(file => readFile(path.join(runtimeRoot, file))),
    ]);
    const sourceRevision = source.match(/^- Git revision: `([0-9a-f]{40})`$/m)?.[1];
    if (sourceRevision !== revision) {
        throw new Error('SOURCE.md revision does not match build revision');
    }
    const revisionBytes = Buffer.from(revision);
    for (const [index, name] of runtimeNames.entries()) {
        const wasm = runtimeData[index * 2 + 1];
        if (!wasm.includes(revisionBytes)) {
            throw new Error(`${name}.wasm revision does not match build revision`);
        }
    }
}

if (process.argv[1] && path.resolve(process.argv[1]) === path.resolve(fileURLToPath(import.meta.url))) {
    try {
        await verifyCleanRepository();
        await verifyPackage();
    } catch (error) {
        console.error(`error: ${error.message}`);
        process.exitCode = 1;
    }
}
