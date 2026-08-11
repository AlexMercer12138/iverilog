export interface EmscriptenRuntime {
    callMain(args: string[]): number | void;
    FS: unknown;
}

export interface EmscriptenModuleOptions {
    locateFile?(path: string): string;
    print?(text: string): void;
    printErr?(text: string): void;
}

export type EmscriptenFactory = (
    options?: EmscriptenModuleOptions,
) => Promise<EmscriptenRuntime>;
