import { fileURLToPath } from 'node:url';

const runtimeRoot = new URL('../../package/dist/runtime/', import.meta.url);

export function capture() {
    const stdout = [];
    const stderr = [];

    return {
        stdout,
        stderr,
        print(text) {
            stdout.push(`${text}\n`);
        },
        printErr(text) {
            stderr.push(`${text}\n`);
        },
    };
}

export async function loadRuntime(name, output = capture()) {
    const loaderUrl = new URL(`${name}.mjs`, runtimeRoot);
    const { default: createRuntime } = await import(loaderUrl);

    return createRuntime({
        locateFile(file) {
            return fileURLToPath(new URL(file, loaderUrl));
        },
        print: output.print,
        printErr: output.printErr,
    });
}

export function callMain(runtime, args) {
    const previousExitCode = process.exitCode;

    try {
        return runtime.callMain(args) ?? 0;
    } catch (error) {
        if (Number.isInteger(error?.status)) return error.status;
        throw error;
    } finally {
        process.exitCode = previousExitCode;
    }
}
