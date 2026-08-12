import { requestWorker } from './client.js';
import type {
    CompileRequest,
    CompileResult,
    RunRequest,
    RunResult,
    SimulateRequest,
} from './types.js';
import {
    validateCompileRequest,
    validateRunRequest,
    validateSimulateRequest,
} from './validate.js';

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

export async function compile(request: CompileRequest): Promise<CompileResult> {
    return requestWorker(
        'compile',
        validateCompileRequest(request),
        request.signal,
    );
}

export async function run(request: RunRequest): Promise<RunResult> {
    return requestWorker('run', validateRunRequest(request), request.signal);
}

export async function simulate(request: SimulateRequest): Promise<RunResult> {
    return requestWorker(
        'simulate',
        validateSimulateRequest(request),
        request.signal,
    );
}
