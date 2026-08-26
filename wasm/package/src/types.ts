export const GENERATIONS = [
    '2005',
    '2005-sv',
    '2009',
    '2012',
    '2017',
    '2023',
] as const;

export type Generation = typeof GENERATIONS[number];

export interface VirtualFile {
    path: string;
    data: string | Uint8Array;
}

export interface CompileRequest {
    files: VirtualFile[];
    sources: string[];
    top?: string;
    generation?: Generation;
    specify?: boolean;
    defines?: Record<string, string | number | boolean>;
    includeDirs?: string[];
    signal?: AbortSignal;
    timeoutMs?: number;
}

export interface RunRequest {
    program: Uint8Array;
    files?: VirtualFile[];
    runCwd?: string;
    plusargs?: string[];
    artifacts?: string[];
    signal?: AbortSignal;
    timeoutMs?: number;
}

export interface SimulateRequest extends CompileRequest {
    runCwd?: string;
    plusargs?: string[];
    artifacts?: string[];
}

export type SimulationStage = 'preprocess' | 'compile' | 'run';

export interface StageResult {
    success: boolean;
    stage: SimulationStage;
    exitCode: number;
    stdout: string;
    stderr: string;
    combinedOutput: string;
    timings: Partial<Record<SimulationStage, number>>;
}

export interface CompileResult extends StageResult {
    program?: Uint8Array;
}

export interface RunResult extends StageResult {
    artifacts: Map<string, Uint8Array>;
}

export interface NormalizedCompileRequest {
    files: VirtualFile[];
    sources: string[];
    top?: string;
    generation: Generation;
    specify: boolean;
    defines: Record<string, string | number | boolean>;
    includeDirs: string[];
    timeoutMs: number;
}

export interface NormalizedRunRequest {
    program: Uint8Array;
    files: VirtualFile[];
    runCwd: string;
    plusargs: string[];
    artifacts: string[];
    timeoutMs: number;
}

export interface NormalizedSimulateRequest extends NormalizedCompileRequest {
    runCwd: string;
    plusargs: string[];
    artifacts: string[];
}
