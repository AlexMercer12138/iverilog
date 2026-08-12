import { parentPort } from 'node:worker_threads';

import { IverilogWasmError } from './errors.js';
import {
    WORKER_PROTOCOL_VERSION,
    type SerializedError,
    type SerializedResult,
    type WorkerReply,
    type WorkerRequest,
} from './protocol.js';
import { compileRuntime, runRuntime, simulateRuntime } from './runtime.js';
import type { RunResult } from './types.js';

if (parentPort === null) {
    throw new IverilogWasmError(
        'WORKER_START',
        'The worker module must run in a Node worker thread.',
    );
}

function serializeError(error: unknown): SerializedError {
    if (error instanceof Error) {
        return {
            name: error.name,
            message: error.message,
            ...(error.stack === undefined ? {} : { stack: error.stack }),
            ...(error instanceof IverilogWasmError ? { code: error.code } : {}),
        };
    }
    return {
        name: 'Error',
        message: String(error),
    };
}

function serializeResult(result: Awaited<ReturnType<typeof compileRuntime>>
    | RunResult): SerializedResult {
    if ('artifacts' in result) {
        return {
            ...result,
            artifacts: [...result.artifacts],
        };
    }
    return result;
}

function outputTransfers(result: SerializedResult): ArrayBuffer[] {
    const transfers = new Set<ArrayBuffer>();
    if ('program' in result && result.program?.buffer instanceof ArrayBuffer) {
        transfers.add(result.program.buffer);
    }
    if ('artifacts' in result) {
        for (const [, artifact] of result.artifacts) {
            if (artifact.buffer instanceof ArrayBuffer) {
                transfers.add(artifact.buffer);
            }
        }
    }
    return [...transfers];
}

async function handleRequest(request: WorkerRequest): Promise<void> {
    if (request.protocol !== WORKER_PROTOCOL_VERSION) {
        throw new IverilogWasmError(
            'PROTOCOL_MISMATCH',
            `Unsupported worker protocol version: ${String(request.protocol)}.`,
        );
    }

    let result;
    switch (request.action) {
        case 'compile':
            result = await compileRuntime(request.payload as Parameters<
                typeof compileRuntime
            >[0]);
            break;
        case 'run':
            result = await runRuntime(request.payload as Parameters<
                typeof runRuntime
            >[0]);
            break;
        case 'simulate':
            result = await simulateRuntime(request.payload as Parameters<
                typeof simulateRuntime
            >[0]);
            break;
        default:
            throw new IverilogWasmError(
                'PROTOCOL_MISMATCH',
                'Worker received an unknown action.',
            );
    }

    const serialized = serializeResult(result);
    const reply: WorkerReply = {
        protocol: WORKER_PROTOCOL_VERSION,
        id: request.id,
        kind: 'result',
        result: serialized,
    };
    parentPort!.postMessage(reply, outputTransfers(serialized));
}

parentPort.on('message', (value: unknown) => {
    const request = value as WorkerRequest;
    void handleRequest(request).catch(error => {
        const reply: WorkerReply = {
            protocol: WORKER_PROTOCOL_VERSION,
            id: typeof request?.id === 'string' ? request.id : '',
            kind: 'error',
            error: serializeError(error),
        };
        parentPort!.postMessage(reply);
    });
});
