import { randomUUID } from 'node:crypto';
import { Worker } from 'node:worker_threads';

import { IverilogWasmError } from './errors.js';
import {
    WORKER_PROTOCOL_VERSION,
    isIverilogErrorCode,
    type SerializedResult,
    type WorkerAction,
    type WorkerReply,
    type WorkerRequest,
} from './protocol.js';
import type {
    CompileResult,
    NormalizedCompileRequest,
    NormalizedRunRequest,
    NormalizedSimulateRequest,
    RunResult,
} from './types.js';

type NormalizedRequest =
    | NormalizedCompileRequest
    | NormalizedRunRequest
    | NormalizedSimulateRequest;

function inputTransfers(request: NormalizedRequest): ArrayBuffer[] {
    const transfers = new Set<ArrayBuffer>();
    if ('files' in request) {
        for (const file of request.files) {
            if (file.data instanceof Uint8Array
                && file.data.buffer instanceof ArrayBuffer) {
                transfers.add(file.data.buffer);
            }
        }
    }
    if ('program' in request && request.program.buffer instanceof ArrayBuffer) {
        transfers.add(request.program.buffer);
    }
    return [...transfers];
}

function deserializeResult(
    action: WorkerAction,
    result: SerializedResult,
): CompileResult | RunResult {
    if (action === 'compile') return result as CompileResult;
    if (!('artifacts' in result) || !Array.isArray(result.artifacts)) {
        throw new IverilogWasmError(
            'PROTOCOL_MISMATCH',
            'Worker result is missing serialized artifacts.',
        );
    }
    return {
        ...result,
        artifacts: new Map(result.artifacts),
    };
}

function deserializeError(reply: Extract<WorkerReply, { kind: 'error' }>): Error {
    const serialized = reply.error;
    const error = isIverilogErrorCode(serialized.code)
        ? new IverilogWasmError(serialized.code, serialized.message)
        : new Error(serialized.message);
    error.name = serialized.name;
    if (serialized.stack !== undefined) error.stack = serialized.stack;
    return error;
}

export function requestWorker(
    action: 'compile',
    payload: NormalizedCompileRequest,
    signal?: AbortSignal,
): Promise<CompileResult>;
export function requestWorker(
    action: 'run',
    payload: NormalizedRunRequest,
    signal?: AbortSignal,
): Promise<RunResult>;
export function requestWorker(
    action: 'simulate',
    payload: NormalizedSimulateRequest,
    signal?: AbortSignal,
): Promise<RunResult>;
export function requestWorker(
    action: WorkerAction,
    payload: NormalizedRequest,
    signal?: AbortSignal,
): Promise<CompileResult | RunResult> {
    if (signal?.aborted) {
        return Promise.reject(
            new DOMException('The operation was aborted', 'AbortError'),
        );
    }

    const id = randomUUID();
    let worker: Worker;
    try {
        worker = new Worker(new URL('./worker.js', import.meta.url));
    } catch (cause) {
        return Promise.reject(new IverilogWasmError(
            'WORKER_START',
            'Failed to start the Icarus Verilog worker.',
            { cause },
        ));
    }

    return new Promise((resolve, reject) => {
        let settled = false;
        let timer: NodeJS.Timeout | undefined;

        const cleanup = (): void => {
            if (timer !== undefined) clearTimeout(timer);
            worker.off('message', onMessage);
            worker.off('error', onError);
            worker.off('exit', onExit);
            signal?.removeEventListener('abort', onAbort);
        };

        const settle = (
            outcome: { result: CompileResult | RunResult } | { error: Error },
        ): void => {
            if (settled) return;
            settled = true;
            cleanup();
            void worker.terminate().then(
                () => {
                    if ('error' in outcome) reject(outcome.error);
                    else resolve(outcome.result);
                },
                () => {
                    if ('error' in outcome) reject(outcome.error);
                    else resolve(outcome.result);
                },
            );
        };

        const protocolError = (message: string): void => settle({
            error: new IverilogWasmError('PROTOCOL_MISMATCH', message),
        });

        const onMessage = (value: unknown): void => {
            if (value === null || typeof value !== 'object') {
                protocolError('Worker returned a malformed reply.');
                return;
            }
            const reply = value as Partial<WorkerReply>;
            if (reply.protocol !== WORKER_PROTOCOL_VERSION || reply.id !== id) {
                protocolError('Worker protocol version or request id mismatched.');
                return;
            }
            if (reply.kind === 'error' && 'error' in reply) {
                settle({ error: deserializeError(reply as Extract<WorkerReply, {
                    kind: 'error';
                }>) });
                return;
            }
            if (reply.kind === 'result' && 'result' in reply) {
                try {
                    const result = reply.result;
                    if (result === undefined) {
                        protocolError('Worker result payload is missing.');
                        return;
                    }
                    settle({
                        result: deserializeResult(action, result),
                    });
                } catch (error) {
                    settle({ error: error as Error });
                }
                return;
            }
            protocolError('Worker returned an unknown reply kind.');
        };

        const onError = (cause: Error): void => settle({
            error: new IverilogWasmError(
                'WORKER_EXIT',
                'Icarus Verilog worker failed before returning a result.',
                { cause },
            ),
        });
        const onExit = (exitCode: number): void => settle({
            error: new IverilogWasmError(
                'WORKER_EXIT',
                `Icarus Verilog worker exited with code ${exitCode} before replying.`,
            ),
        });
        const onAbort = (): void => settle({
            error: new DOMException('The operation was aborted', 'AbortError'),
        });

        worker.on('message', onMessage);
        worker.on('error', onError);
        worker.on('exit', onExit);
        signal?.addEventListener('abort', onAbort, { once: true });
        if (signal?.aborted) {
            onAbort();
            return;
        }
        timer = setTimeout(() => settle({
            error: new IverilogWasmError(
                'TIMEOUT',
                `Simulation exceeded ${payload.timeoutMs} ms`,
            ),
        }), payload.timeoutMs);

        const request: WorkerRequest = {
            protocol: WORKER_PROTOCOL_VERSION,
            id,
            action,
            payload,
        };
        try {
            worker.postMessage(request, inputTransfers(payload));
        } catch (cause) {
            settle({
                error: new IverilogWasmError(
                    'WORKER_START',
                    'Failed to send the request to the Icarus Verilog worker.',
                    { cause },
                ),
            });
        }
    });
}
