import { IverilogWasmError } from './errors.js';
import type {
    CompileRequest,
    CompileResult,
    RunRequest,
    RunResult,
    SimulateRequest,
} from './types.js';

export {
    IVERILOG_WASM_ERROR_CODES,
    IverilogWasmError,
    type IverilogWasmErrorCode,
} from './errors.js';
export type {
    CompileRequest,
    CompileResult,
    Generation,
    RunRequest,
    RunResult,
    SimulateRequest,
    SimulationStage,
    StageResult,
    VirtualFile,
} from './types.js';

function notImplemented(operation: string): never {
    throw new IverilogWasmError(
        'NOT_IMPLEMENTED',
        `${operation} is not implemented yet.`,
    );
}

export async function compile(_request: CompileRequest): Promise<CompileResult> {
    return notImplemented('compile');
}

export async function run(_request: RunRequest): Promise<RunResult> {
    return notImplemented('run');
}

export async function simulate(_request: SimulateRequest): Promise<RunResult> {
    return notImplemented('simulate');
}
