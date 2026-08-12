import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { spawn } from 'node:child_process';

const repoRoot = path.resolve(import.meta.dirname, '../..');
const packageRoot = path.join(repoRoot, 'wasm/package');

function run(command, args, cwd, env = process.env) {
    return new Promise((resolve, reject) => {
        const child = spawn(command, args, {
            cwd,
            env,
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

export async function verifyCleanInstall() {
    const root = await mkdtemp(path.join(tmpdir(), 'iverilog-install-'));
    const packed = path.join(root, 'packed');
    const project = path.join(root, 'project');
    try {
        await Promise.all([
            mkdir(packed),
            mkdir(project),
        ]);
        const packOutput = await run('npm', [
            'pack',
            '--json',
            '--pack-destination',
            packed,
        ], packageRoot);
        const [packResult] = JSON.parse(packOutput);
        const tarball = path.resolve(packed, packResult.filename);

        await writeFile(path.join(project, 'package.json'), JSON.stringify({
            private: true,
            type: 'module',
        }));
        await run('npm', [
            'install',
            '--ignore-scripts',
            '--no-audit',
            '--no-fund',
            tarball,
        ], project);

        const script = [
            "import { simulate } from '@veriflow/iverilog-wasm';",
            'const result = await simulate({',
            "  files: [{ path: 'hello.v', data: 'module hello; initial $display(\\\"Hello, WASM\\\"); endmodule\\n' }],",
            "  sources: ['hello.v'],",
            '});',
            "if (!result.success || result.stdout !== 'Hello, WASM\\n') {",
            "  throw new Error(JSON.stringify({ success: result.success, stdout: result.stdout, stderr: result.stderr }));",
            '}',
        ].join('\n');
        const scriptPath = path.join(project, 'verify.mjs');
        await writeFile(scriptPath, script);
        const restrictedPath = path.dirname(process.execPath);
        await run(process.execPath, [scriptPath], project, {
            ...process.env,
            PATH: restrictedPath,
        });

        return JSON.parse(await readFile(path.join(project, 'package.json'), 'utf8'));
    } finally {
        await rm(root, { recursive: true, force: true });
    }
}

if (process.argv[1] && path.resolve(process.argv[1]) === path.resolve(import.meta.filename)) {
    await verifyCleanInstall();
}
