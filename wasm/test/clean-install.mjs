import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const modulePath = fileURLToPath(import.meta.url);
const repoRoot = path.resolve(path.dirname(modulePath), '../..');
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

function runNpm(args, cwd) {
    const environment = { ...process.env };
    delete environment.npm_config_allow_scripts;
    delete environment.NPM_CONFIG_ALLOW_SCRIPTS;
    if (process.env.npm_node_execpath && process.env.npm_execpath) {
        return run(
            process.env.npm_node_execpath,
            [process.env.npm_execpath, ...args],
            cwd,
            environment,
        );
    }
    return run('npm', args, cwd, environment);
}

export async function verifyCleanInstall(inputTarball) {
    const root = await mkdtemp(path.join(tmpdir(), 'iverilog-install-'));
    const packed = path.join(root, 'packed');
    const project = path.join(root, 'project');
    try {
        await Promise.all([
            mkdir(packed),
            mkdir(project),
        ]);
        let tarball;
        if (inputTarball === undefined) {
            const packOutput = await runNpm([
                'pack',
                '--json',
                '--pack-destination',
                packed,
            ], packageRoot);
            const [packResult] = JSON.parse(packOutput);
            tarball = path.resolve(packed, packResult.filename);
        } else {
            tarball = path.resolve(inputTarball);
        }

        await writeFile(path.join(project, 'package.json'), JSON.stringify({
            private: true,
            type: 'module',
        }));
        await runNpm([
            'install',
            '--ignore-scripts',
            '--no-audit',
            '--no-fund',
            tarball,
        ], project);

        const script = [
            "import assert from 'node:assert/strict';",
            "import { setImmediate as waitImmediate } from 'node:timers/promises';",
            "import { simulate } from '@veriflow/iverilog-wasm';",
            'function messagePortCount() {',
            '  return process.getActiveResourcesInfo()',
            "    .filter(resource => resource === 'MessagePort').length;",
            '}',
            'async function assertNoWorkerLeak(baseline) {',
            '  await waitImmediate();',
            '  assert.equal(messagePortCount(), baseline);',
            '}',
            'const baseline = messagePortCount();',
            'const result = await simulate({',
            '  files: [{',
            "    path: 'smoke.v',",
            '    data: [',
            "      'module smoke;',",
            "      '  reg clock;',",
            "      '  initial clock = 0;',",
            "      '  always #1 clock = ~clock;',",
            "      '  initial begin',",
            "      '    $dumpfile(\\\"smoke.vcd\\\");',",
            "      '    $dumpvars(0, smoke);',",
            "      '    #4 $display(\\\"PASS\\\");',",
            "      '    $finish;',",
            "      '  end',",
            "      'endmodule',",
            "      '',",
            "    ].join('\\n'),",
            '  }],',
            "  sources: ['smoke.v'],",
            "  top: 'smoke',",
            "  generation: '2005',",
            "  artifacts: ['smoke.vcd'],",
            '});',
            'assert.equal(result.success, true, JSON.stringify(result));',
            "assert.match(result.stdout, /(^|\\n)PASS\\n/);",
            "const vcd = result.artifacts.get('smoke.vcd');",
            "assert.ok(vcd !== undefined && vcd.byteLength > 0, 'smoke.vcd is empty');",
            'await assertNoWorkerLeak(baseline);',
            'const controller = new AbortController();',
            'const pending = simulate({',
            '  files: [{',
            "    path: 'infinite.v',",
            "    data: 'module infinite; reg clock; initial clock = 0; always #1 clock = ~clock; endmodule\\n',",
            '  }],',
            "  sources: ['infinite.v'],",
            "  top: 'infinite',",
            "  generation: '2005',",
            '  signal: controller.signal,',
            '});',
            'setTimeout(() => controller.abort(), 100);',
            "await assert.rejects(pending, error => error?.name === 'AbortError');",
            'await assertNoWorkerLeak(baseline);',
        ].join('\n');
        const scriptPath = path.join(project, 'verify.mjs');
        await writeFile(scriptPath, script);
        const restrictedPath = path.dirname(process.execPath);
        await run(process.execPath, [scriptPath], project, {
            ...process.env,
            PATH: restrictedPath,
        });

        return JSON.parse(await readFile(path.join(
            project,
            'node_modules/@veriflow/iverilog-wasm/package.json',
        ), 'utf8'));
    } finally {
        await rm(root, { recursive: true, force: true });
    }
}

if (process.argv[1] && path.resolve(process.argv[1]) === modulePath) {
    const metadata = await verifyCleanInstall(process.argv[2]);
    process.stdout.write(`PASS ${metadata.name}@${metadata.version} on ${process.version}\n`);
}
