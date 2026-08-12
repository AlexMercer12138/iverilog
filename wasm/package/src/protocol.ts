import {
    IVERILOG_WASM_ERROR_CODES,
    type IverilogWasmErrorCode,
} from './errors.js';
import type {
    CompileResult,
    NormalizedCompileRequest,
    NormalizedRunRequest,
    NormalizedSimulateRequest,
    RunResult,
} from './types.js';

export const WORKER_PROTOCOL_VERSION = 1 as const;

export type WorkerAction = 'compile' | 'run' | 'simulate';

export interface WorkerRequest {
    protocol: typeof WORKER_PROTOCOL_VERSION;
    id: string;
    action: WorkerAction;
    payload:
        | NormalizedCompileRequest
        | NormalizedRunRequest
        | NormalizedSimulateRequest;
}

export interface SerializedCompileResult extends CompileResult {}

export interface SerializedRunResult extends Omit<RunResult, 'artifacts'> {
    artifacts: Array<[string, Uint8Array]>;
}

export type SerializedResult = SerializedCompileResult | SerializedRunResult;

export interface SerializedError {
    name: string;
    message: string;
    stack?: string;
    code?: IverilogWasmErrorCode;
}

export type WorkerReply =
    | {
        protocol: typeof WORKER_PROTOCOL_VERSION;
        id: string;
        kind: 'result';
        result: SerializedResult;
    }
    | {
        protocol: typeof WORKER_PROTOCOL_VERSION;
        id: string;
        kind: 'error';
        error: SerializedError;
    };

const errorCodeSet = new Set<string>(IVERILOG_WASM_ERROR_CODES);

export function isIverilogErrorCode(
    value: unknown,
): value is IverilogWasmErrorCode {
    return typeof value === 'string' && errorCodeSet.has(value);
}
