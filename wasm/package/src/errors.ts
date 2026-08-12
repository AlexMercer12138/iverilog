export const IVERILOG_WASM_ERROR_CODES = [
    'INVALID_INPUT',
    'NOT_IMPLEMENTED',
    'WORKER_START',
    'RUNTIME_LOAD',
    'WASM_ASSET_MISSING',
    'TIMEOUT',
    'PROTOCOL_MISMATCH',
    'WORKER_EXIT',
] as const;

export type IverilogWasmErrorCode =
    typeof IVERILOG_WASM_ERROR_CODES[number];

export class IverilogWasmError extends Error {
    readonly code: IverilogWasmErrorCode;

    constructor(
        code: IverilogWasmErrorCode,
        message: string,
        options?: ErrorOptions,
    ) {
        super(message, options);
        this.name = 'IverilogWasmError';
        this.code = code;
    }
}
