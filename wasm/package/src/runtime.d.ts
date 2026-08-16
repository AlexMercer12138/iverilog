declare module '*.mjs' {
    interface EmscriptenFileSystem {
        analyzePath(path: string): {
            exists: boolean;
            object: { mode: number } | null;
        };
        chdir(path: string): void;
        isDir(mode: number): boolean;
        mkdir(path: string): unknown;
        mkdirTree(path: string): void;
        readFile(path: string): Uint8Array;
        stat(path: string): unknown;
        writeFile(path: string, data: string | Uint8Array): void;
    }

    interface EmscriptenRuntime {
        callMain(args: string[]): number | void;
        FS: EmscriptenFileSystem;
    }

    interface EmscriptenModuleOptions {
        locateFile?(path: string): string;
        print?(text: string): void;
        printErr?(text: string): void;
    }

    const createRuntime: (
        options?: EmscriptenModuleOptions,
    ) => Promise<EmscriptenRuntime>;
    export default createRuntime;
}
