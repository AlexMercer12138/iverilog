export function findForbiddenBuildPath(data, repoRoot) {
    if (data.includes(Buffer.from(repoRoot))) {
        return repoRoot;
    }
    const contents = data.toString('latin1');
    if (contents.includes('file:///src/')
        || /(?:^|[^A-Za-z0-9._~/-])\/src\//.test(contents)) {
        return '/src/';
    }
    return undefined;
}
