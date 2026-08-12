import { spawn } from 'node:child_process';
import { constants } from 'node:fs';
import {
    access,
    mkdir,
    mkdtemp,
    readFile,
    rm,
    writeFile,
} from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { isDeepStrictEqual } from 'node:util';

import { compile, run } from '../package/dist/index.js';
import { normalizeOutput } from './normalize-output.mjs';

const repoRoot = fileURLToPath(new URL('../../', import.meta.url));
const ivtestRoot = path.join(repoRoot, 'ivtest');
const nativeIverilog = path.join(repoRoot, 'driver', 'iverilog');
const nativeVvp = path.join(repoRoot, 'vvp', 'vvp');
const supportedGenerations = new Set([
    '2005',
    '2005-sv',
    '2009',
    '2012',
    '2017',
    '2023',
]);

function normalizeVirtualPath(value) {
    return value.replace(/^\.\//, '').split(path.sep).join('/');
}

function parseDefine(record) {
    const separator = record.indexOf('=');
    if (separator === -1) return [record, true];
    return [record.slice(0, separator), record.slice(separator + 1)];
}

function parseIverilogArgs(args, generation) {
    const result = {
        generation,
        includeDirs: [],
        defines: {},
    };

    for (let index = 0; index < args.length; index += 1) {
        const argument = args[index];
        if (/^-g.+/.test(argument)) {
            const metadataGeneration = argument.slice(2);
            if (!supportedGenerations.has(metadataGeneration)) {
                throw new Error(`Unsupported ivtest generation flag: ${argument}`);
            }
            // The curated manifest deliberately controls the differential mode.
            continue;
        }
        if (argument === '-I') {
            index += 1;
            if (index >= args.length) throw new Error('Missing value after -I.');
            result.includeDirs.push(normalizeVirtualPath(args[index]));
            continue;
        }
        if (argument.startsWith('-I')) {
            result.includeDirs.push(normalizeVirtualPath(argument.slice(2)));
            continue;
        }
        if (argument === '-D') {
            index += 1;
            if (index >= args.length) throw new Error('Missing value after -D.');
            const [name, value] = parseDefine(args[index]);
            result.defines[name] = value;
            continue;
        }
        if (argument.startsWith('-D')) {
            const [name, value] = parseDefine(argument.slice(2));
            result.defines[name] = value;
            continue;
        }
        throw new Error(`Unsupported ivtest compiler option: ${argument}`);
    }
    return result;
}

async function loadJsonMetadata(entry) {
    const metadataPath = path.join(
        ivtestRoot,
        'vvp_tests',
        `${entry.name}.json`,
    );
    const metadata = JSON.parse(await readFile(metadataPath, 'utf8'));
    if (!['normal', 'NI'].includes(metadata.type)) {
        throw new Error(`${entry.name} has unsupported type ${metadata.type}.`);
    }

    const compiler = parseIverilogArgs(
        metadata['iverilog-args'] ?? [],
        entry.generation,
    );
    const vvpArgs = [
        ...(metadata['vvp-args'] ?? []),
        ...(metadata['vvp-args-extended'] ?? []),
    ];
    const unsupportedVvpArgs = vvpArgs.filter(argument => !argument.startsWith('+'));
    return {
        source: normalizeVirtualPath(path.join('ivltests', metadata.source)),
        ...compiler,
        plusargs: vvpArgs.filter(argument => argument.startsWith('+')),
        ...(unsupportedVvpArgs.length === 0 ? {} : {
            skipReason: `public API does not expose VVP options: ${unsupportedVvpArgs.join(' ')}`,
        }),
    };
}

async function loadLegacyMetadata(entry) {
    const listText = await readFile(
        path.join(ivtestRoot, entry.legacyList),
        'utf8',
    );
    const line = listText.split(/\r?\n/).find(candidate => {
        const body = candidate.replace(/#.*$/, '').trim();
        return body.split(/\s+/)[0] === entry.name;
    });
    if (line === undefined) {
        throw new Error(`${entry.name} is absent from ${entry.legacyList}.`);
    }

    const [, mode = ''] = line.replace(/#.*$/, '').trim().split(/\s+/);
    const [type, ...flags] = mode.split(',');
    if (type !== 'normal') {
        throw new Error(`${entry.name} has unsupported legacy type ${type}.`);
    }
    return {
        source: `ivltests/${entry.name}.v`,
        ...parseIverilogArgs(flags.filter(Boolean), entry.generation),
        plusargs: [],
    };
}

async function findInclude(includeName, source, includeDirs) {
    const candidates = [
        path.posix.join(path.posix.dirname(source), includeName),
        ...includeDirs.map(directory => path.posix.join(directory, includeName)),
    ];
    for (const candidate of candidates) {
        const hostPath = path.join(ivtestRoot, candidate);
        try {
            await access(hostPath, constants.R_OK);
            return candidate;
        } catch {
            // Try the next include search directory.
        }
    }
    throw new Error(`Cannot resolve include ${includeName} from ${source}.`);
}

async function loadFiles(source, includeDirs) {
    const files = new Map();
    const pending = [source];
    while (pending.length > 0) {
        const virtualPath = pending.pop();
        if (files.has(virtualPath)) continue;
        const data = await readFile(path.join(ivtestRoot, virtualPath));
        files.set(virtualPath, data);

        const text = new TextDecoder().decode(data);
        for (const match of text.matchAll(/^\s*`include\s+"([^"]+)"/gm)) {
            pending.push(await findInclude(match[1], virtualPath, includeDirs));
        }
    }
    return [...files].map(([filePath, data]) => ({ path: filePath, data }));
}

export async function loadDifferentialCase(entry) {
    if (!supportedGenerations.has(entry.generation)) {
        throw new Error(`${entry.name} requests unsupported generation ${entry.generation}.`);
    }
    const metadata = entry.legacyList
        ? await loadLegacyMetadata(entry)
        : await loadJsonMetadata(entry);
    return {
        name: entry.name,
        files: await loadFiles(metadata.source, metadata.includeDirs),
        sources: [metadata.source],
        generation: metadata.generation,
        includeDirs: metadata.includeDirs,
        defines: metadata.defines,
        plusargs: metadata.plusargs,
        skipReason: metadata.skipReason,
    };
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
            if (signal !== null || exitCode === null) {
                reject(new Error(`${command} terminated by ${signal ?? 'unknown signal'}.`));
                return;
            }
            resolve({ exitCode, stdout, stderr });
        });
    });
}

async function writeWorkspace(root, files) {
    for (const file of files) {
        const destination = path.join(root, file.path);
        await mkdir(path.dirname(destination), { recursive: true });
        await writeFile(destination, file.data);
    }
}

function stageSnapshot(result, fixtureRoot) {
    return {
        success: result.exitCode === 0,
        exitCode: result.exitCode,
        stdout: normalizeOutput(result.stdout, { fixtureRoot }),
        stderr: normalizeOutput(result.stderr, { fixtureRoot }),
    };
}

async function runNative(fixture) {
    const workDir = await mkdtemp(path.join(tmpdir(), `iverilog-diff-${fixture.name}-`));
    try {
        await writeWorkspace(workDir, fixture.files);
        const program = 'program.vvp';
        const compilerArgs = [
            `-B${path.join(repoRoot, 'tgt-vvp')}`,
            `-BI${repoRoot}`,
            `-BM${path.join(repoRoot, 'vpi')}`,
            `-BP${path.join(repoRoot, 'ivlpp')}`,
            `-g${fixture.generation}`,
            ...fixture.includeDirs.map(directory => `-I${directory}`),
            ...Object.entries(fixture.defines).map(([name, value]) => (
                value === true ? `-D${name}` : `-D${name}=${value}`
            )),
            '-o',
            program,
            ...fixture.sources,
        ];
        const compileResult = await runProcess(nativeIverilog, compilerArgs, workDir);
        const compileSnapshot = stageSnapshot(compileResult, workDir);
        if (!compileSnapshot.success) {
            return { compile: compileSnapshot, run: null };
        }

        const runResult = await runProcess(nativeVvp, [
            '-M-',
            `-M${path.join(repoRoot, 'vpi')}`,
            program,
            ...fixture.plusargs,
        ], workDir);
        return {
            compile: compileSnapshot,
            run: stageSnapshot(runResult, workDir),
        };
    } finally {
        await rm(workDir, { recursive: true, force: true });
    }
}

async function runWasm(fixture) {
    const compiled = await compile({
        files: fixture.files,
        sources: fixture.sources,
        generation: fixture.generation,
        includeDirs: fixture.includeDirs,
        defines: fixture.defines,
    });
    const compileSnapshot = stageSnapshot(compiled);
    if (!compiled.success || compiled.program === undefined) {
        return { compile: compileSnapshot, run: null };
    }

    const ran = await run({
        program: compiled.program,
        files: fixture.files,
        plusargs: fixture.plusargs,
    });
    return {
        compile: compileSnapshot,
        run: stageSnapshot(ran),
    };
}

export async function runDifferentialCase(fixture) {
    const [native, wasm] = await Promise.all([
        runNative(fixture),
        runWasm(fixture),
    ]);
    return {
        equal: isDeepStrictEqual(native, wasm),
        native,
        wasm,
    };
}

function diffOperations(left, right) {
    const rows = left.split('\n');
    const columns = right.split('\n');
    const lengths = Array.from(
        { length: rows.length + 1 },
        () => new Uint32Array(columns.length + 1),
    );
    for (let row = rows.length - 1; row >= 0; row -= 1) {
        for (let column = columns.length - 1; column >= 0; column -= 1) {
            lengths[row][column] = rows[row] === columns[column]
                ? lengths[row + 1][column + 1] + 1
                : Math.max(lengths[row + 1][column], lengths[row][column + 1]);
        }
    }

    const operations = [];
    let row = 0;
    let column = 0;
    while (row < rows.length && column < columns.length) {
        if (rows[row] === columns[column]) {
            operations.push(` ${rows[row]}`);
            row += 1;
            column += 1;
        } else if (lengths[row + 1][column] >= lengths[row][column + 1]) {
            operations.push(`-${rows[row]}`);
            row += 1;
        } else {
            operations.push(`+${columns[column]}`);
            column += 1;
        }
    }
    while (row < rows.length) operations.push(`-${rows[row++]}`);
    while (column < columns.length) operations.push(`+${columns[column++]}`);
    return operations;
}

function unifiedDiff(native, wasm) {
    const left = `${JSON.stringify(native, null, 2)}\n`;
    const right = `${JSON.stringify(wasm, null, 2)}\n`;
    return [
        '--- native',
        '+++ wasm',
        `@@ -1,${left.split('\n').length - 1} +1,${right.split('\n').length - 1} @@`,
        ...diffOperations(left, right),
    ].join('\n');
}

export function formatDifferentialFailure(name, comparison) {
    return `Differential case ${name} mismatched:\n${unifiedDiff(
        comparison.native,
        comparison.wasm,
    )}`;
}
