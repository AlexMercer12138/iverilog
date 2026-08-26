import { posix as path } from 'node:path';

import { IverilogWasmError } from './errors.js';
import {
    GENERATIONS,
    type CompileRequest,
    type Generation,
    type NormalizedCompileRequest,
    type NormalizedRunRequest,
    type NormalizedSimulateRequest,
    type RunRequest,
    type SimulateRequest,
    type VirtualFile,
} from './types.js';

const DEFAULT_TIMEOUT_MS = 300_000;
const MAX_TIMEOUT_MS = 2_147_483_647;
const DEFINE_NAME = /^[A-Za-z_][A-Za-z0-9_$]*$/;
const generationSet = new Set<string>(GENERATIONS);

function invalid(message: string): never {
    throw new IverilogWasmError('INVALID_INPUT', message);
}

function requireObject(value: unknown, label: string): Record<string, unknown> {
    if (value === null || typeof value !== 'object' || Array.isArray(value)) {
        invalid(`${label} must be an object.`);
    }
    return value as Record<string, unknown>;
}

function normalizePath(value: unknown, label: string): string {
    if (typeof value !== 'string' || value.length === 0) {
        invalid(`${label} must be a non-empty string.`);
    }
    if (value.includes('\0')) invalid(`${label} must not contain NUL bytes.`);
    if (value.includes('\\')) invalid(`${label} must use POSIX separators.`);
    if (path.isAbsolute(value)) invalid(`${label} must be relative.`);

    const components = value.split('/');
    if (components.some(component =>
        component === '' || component === '.' || component === '..')) {
        invalid(`${label} contains an invalid path component.`);
    }
    if (path.normalize(value) !== value) {
        invalid(`${label} must already be normalized.`);
    }
    if (value === '.iverilog' || value.startsWith('.iverilog/')) {
        invalid(`${label} uses the reserved .iverilog path.`);
    }
    return value;
}

function cloneFiles(value: unknown, label: string): VirtualFile[] {
    if (!Array.isArray(value)) invalid(`${label} must be an array.`);

    const paths = new Set<string>();
    return value.map((entry, index) => {
        const file = requireObject(entry, `${label}[${index}]`);
        const filePath = normalizePath(file.path, `${label}[${index}].path`);
        if (paths.has(filePath)) invalid(`Duplicate virtual file: ${filePath}.`);
        for (const existingPath of paths) {
            if (filePath.startsWith(`${existingPath}/`)
                || existingPath.startsWith(`${filePath}/`)) {
                invalid(
                    `Virtual file path conflicts with a directory: ${filePath}.`,
                );
            }
        }
        paths.add(filePath);

        if (typeof file.data === 'string') {
            return { path: filePath, data: file.data };
        }
        if (file.data instanceof Uint8Array) {
            return { path: filePath, data: new Uint8Array(file.data) };
        }
        return invalid(`${label}[${index}].data must be a string or Uint8Array.`);
    });
}

function normalizePathList(
    value: unknown,
    label: string,
    { required = false }: { required?: boolean } = {},
): string[] {
    if (value === undefined && !required) return [];
    if (!Array.isArray(value) || (required && value.length === 0)) {
        invalid(`${label} must be a non-empty array.`);
    }

    const paths = new Set<string>();
    return value.map((entry, index) => {
        const item = normalizePath(entry, `${label}[${index}]`);
        if (paths.has(item)) invalid(`Duplicate ${label} path: ${item}.`);
        paths.add(item);
        return item;
    });
}

function normalizeTimeout(value: unknown): number {
    if (value === undefined) return DEFAULT_TIMEOUT_MS;
    if (!Number.isInteger(value) || (value as number) <= 0
        || (value as number) > MAX_TIMEOUT_MS) {
        invalid(`timeoutMs must be an integer from 1 to ${MAX_TIMEOUT_MS}.`);
    }
    return value as number;
}

function normalizeRunCwd(value: unknown): string {
    if (value === undefined || value === '.') return '.';
    return normalizePath(value, 'runCwd');
}

function normalizeGeneration(value: unknown): Generation {
    if (value === undefined) return '2005';
    if (typeof value !== 'string' || !generationSet.has(value)) {
        invalid('generation is not supported.');
    }
    return value as Generation;
}

function normalizeSpecify(value: unknown): boolean {
    if (value === undefined) return false;
    if (typeof value !== 'boolean') invalid('specify must be a boolean.');
    return value;
}

function normalizeDefines(
    value: unknown,
): Record<string, string | number | boolean> {
    if (value === undefined) return {};
    const input = requireObject(value, 'defines');
    const result: Record<string, string | number | boolean> = {};

    for (const [name, defineValue] of Object.entries(input)) {
        if (!DEFINE_NAME.test(name)) invalid(`Invalid define name: ${name}.`);
        if (typeof defineValue === 'number' && Number.isFinite(defineValue)) {
            result[name] = defineValue;
        } else if (typeof defineValue === 'boolean') {
            result[name] = defineValue;
        } else if (typeof defineValue === 'string'
                   && !/[\0\r\n]/.test(defineValue)) {
            result[name] = defineValue;
        } else {
            invalid(`Invalid value for define ${name}.`);
        }
    }
    return result;
}

function normalizeTop(value: unknown): string | undefined {
    if (value === undefined) return undefined;
    if (typeof value !== 'string' || value.length === 0 || /[\0\r\n]/.test(value)) {
        invalid('top must be a non-empty single-line string.');
    }
    return value;
}

function normalizePlusargs(value: unknown): string[] {
    if (value === undefined) return [];
    if (!Array.isArray(value)) invalid('plusargs must be an array.');
    return value.map((plusarg, index) => {
        if (typeof plusarg !== 'string' || !plusarg.startsWith('+')
            || plusarg.includes('\0')) {
            invalid(`plusargs[${index}] must start with + and contain no NUL.`);
        }
        return plusarg;
    });
}

function validateSignal(value: unknown): void {
    if (value !== undefined && !(value instanceof AbortSignal)) {
        invalid('signal must be an AbortSignal.');
    }
}

export function validateCompileRequest(
    request: CompileRequest,
): NormalizedCompileRequest {
    const input = requireObject(request, 'compile request');
    const files = cloneFiles(input.files, 'files');
    const sources = normalizePathList(input.sources, 'sources', { required: true });
    const filePaths = new Set(files.map(file => file.path));
    for (const source of sources) {
        if (!filePaths.has(source)) invalid(`Source is missing from files: ${source}.`);
    }
    validateSignal(input.signal);

    const top = normalizeTop(input.top);
    return {
        files,
        sources,
        ...(top === undefined ? {} : { top }),
        generation: normalizeGeneration(input.generation),
        specify: normalizeSpecify(input.specify),
        defines: normalizeDefines(input.defines),
        includeDirs: normalizePathList(input.includeDirs, 'includeDirs'),
        timeoutMs: normalizeTimeout(input.timeoutMs),
    };
}

export function validateRunRequest(request: RunRequest): NormalizedRunRequest {
    const input = requireObject(request, 'run request');
    if (!(input.program instanceof Uint8Array)) {
        invalid('program must be a Uint8Array.');
    }
    validateSignal(input.signal);

    return {
        program: new Uint8Array(input.program),
        files: cloneFiles(input.files ?? [], 'files'),
        runCwd: normalizeRunCwd(input.runCwd),
        plusargs: normalizePlusargs(input.plusargs),
        artifacts: normalizePathList(input.artifacts, 'artifacts'),
        timeoutMs: normalizeTimeout(input.timeoutMs),
    };
}

export function validateSimulateRequest(
    request: SimulateRequest,
): NormalizedSimulateRequest {
    const compile = validateCompileRequest(request);
    const input = request as unknown as Record<string, unknown>;
    return {
        ...compile,
        runCwd: normalizeRunCwd(input.runCwd),
        plusargs: normalizePlusargs(input.plusargs),
        artifacts: normalizePathList(input.artifacts, 'artifacts'),
    };
}
