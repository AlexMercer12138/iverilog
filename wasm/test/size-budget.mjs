import assert from 'node:assert/strict';
import { gzipSync } from 'node:zlib';
import { readFile } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const modulePath = fileURLToPath(import.meta.url);
const repoRoot = path.resolve(path.dirname(modulePath), '../..');
const packageRoot = path.join(repoRoot, 'wasm/package');
const baselinePath = path.join(packageRoot, 'size-baseline.json');
const runtimeNames = ['ivl', 'ivlpp', 'vvp'];

export async function measureRuntimeSizes() {
    const artifacts = {};
    for (const name of runtimeNames) {
        const data = await readFile(path.join(packageRoot, `dist/runtime/${name}.wasm`));
        artifacts[`${name}.wasm`] = {
            raw: data.byteLength,
            gzip: gzipSync(data, { level: 9 }).byteLength,
        };
    }
    return {
        artifacts,
        totalGzip: Object.values(artifacts).reduce((sum, item) => sum + item.gzip, 0),
    };
}

export async function verifySizeBudget() {
    const baseline = JSON.parse(await readFile(baselinePath, 'utf8'));
    const measured = await measureRuntimeSizes();
    for (const [name, sizes] of Object.entries(measured.artifacts)) {
        assert.ok(
            sizes.raw <= Math.floor(baseline.artifacts[name].raw * 1.1),
            `${name} raw size ${sizes.raw} exceeds the 10% budget`,
        );
        assert.ok(
            sizes.gzip <= Math.floor(baseline.artifacts[name].gzip * 1.1),
            `${name} gzip size ${sizes.gzip} exceeds the 10% budget`,
        );
    }
    assert.ok(
        measured.totalGzip <= Math.floor(baseline.totalGzip * 1.1),
        `total gzip size ${measured.totalGzip} exceeds the 10% budget`,
    );
    return measured;
}

if (process.argv[1] && path.resolve(process.argv[1]) === modulePath) {
    await verifySizeBudget();
}
