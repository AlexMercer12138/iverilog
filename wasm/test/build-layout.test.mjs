import assert from 'node:assert/strict';
import { access, readFile } from 'node:fs/promises';
import test from 'node:test';

test('release build emits the three private ESM runtimes', async () => {
    for (const runtime of ['ivlpp', 'ivl', 'vvp']) {
        await access(`wasm/package/dist/runtime/${runtime}.mjs`);
        await access(`wasm/package/dist/runtime/${runtime}.wasm`);
        const loader = await readFile(
            `wasm/package/dist/runtime/${runtime}.mjs`,
            'utf8',
        );

        assert.match(loader, /export default/);
    }
});
