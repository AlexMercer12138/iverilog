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
