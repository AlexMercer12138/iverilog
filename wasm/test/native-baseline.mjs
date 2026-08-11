import { spawn } from 'node:child_process';
import { cp, mkdtemp, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const fixtureRoot = fileURLToPath(new URL('./fixtures/', import.meta.url));

function normalizeText(text) {
    return text.replaceAll('\r\n', '\n');
}

function normalizeVcd(text) {
    return normalizeText(text)
        .replace(/\$date\n[\s\S]*?\n\$end/g, '$date\n\t<DATE>\n$end')
        .replace(/\$version\n[\s\S]*?\n\$end/g, '$version\n\t<VERSION>\n$end');
}

function runProcess(command, args, cwd) {
    return new Promise((resolve, reject) => {
        const child = spawn(command, args, {
            cwd,
            stdio: ['ignore', 'pipe', 'pipe'],
        });
        let stdout = '';
        let stderr = '';

        child.stdout.setEncoding('utf8');
        child.stderr.setEncoding('utf8');
        child.stdout.on('data', chunk => {
            stdout += chunk;
        });
        child.stderr.on('data', chunk => {
            stderr += chunk;
        });
        child.once('error', reject);
        child.once('close', (exitCode, signal) => {
            if (signal !== null) {
                reject(new Error(`${command} terminated by ${signal}`));
                return;
            }
            resolve({
                exitCode,
                stdout: normalizeText(stdout),
                stderr: normalizeText(stderr),
            });
        });
    });
}

export async function captureNativeBaseline({ repoRoot }) {
    const root = path.resolve(repoRoot);
    const iverilog = path.join(root, 'driver', 'iverilog');
    const vvp = path.join(root, 'vvp', 'vvp');
    const workDir = await mkdtemp(path.join(tmpdir(), 'iverilog-native-baseline-'));

    const compile = args => runProcess(iverilog, [
        `-B${path.join(root, 'tgt-vvp')}`,
        `-BI${root}`,
        `-BM${path.join(root, 'vpi')}`,
        `-BP${path.join(root, 'ivlpp')}`,
        ...args,
    ], workDir);
    const run = (program, args = []) => runProcess(
        vvp,
        ['-M-', `-M${path.join(root, 'vpi')}`, program, ...args],
        workDir,
    );
    const compileAndRun = async (compileArgs, program, runArgs = []) => {
        const compileResult = await compile([...compileArgs, '-o', program]);
        if (compileResult.exitCode !== 0) return compileResult;

        const runResult = await run(program, runArgs);
        return {
            exitCode: runResult.exitCode,
            stdout: compileResult.stdout + runResult.stdout,
            stderr: compileResult.stderr + runResult.stderr,
        };
    };

    try {
        await cp(fixtureRoot, workDir, { recursive: true });

        const hello = await compileAndRun(['hello.v'], 'hello.vvp');
        const compileError = await compile(['compile-error.v', '-o', 'compile-error.vvp']);
        const multifile = await compileAndRun([
            '-g2012',
            '-Imultifile',
            '-s',
            'tb',
            'multifile/defines.svh',
            'multifile/dut.sv',
            'multifile/tb.sv',
        ], 'multifile.vvp');
        const runtime = await compileAndRun(
            ['-g2012', 'runtime/runtime.sv'],
            'runtime.vvp',
            ['+seed=42'],
        );
        const vcd = await readFile(path.join(workDir, 'dump.vcd'), 'utf8');

        return {
            hello,
            compileError,
            multifile,
            runtime: {
                ...runtime,
                vcd: normalizeVcd(vcd),
            },
        };
    } finally {
        await rm(workDir, { recursive: true, force: true });
    }
}
