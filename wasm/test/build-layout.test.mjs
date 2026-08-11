import assert from 'node:assert/strict';
import { access, readFile } from 'node:fs/promises';
import test from 'node:test';

test('release build emits the private ivlpp ESM runtime', async () => {
    await access('wasm/package/dist/runtime/ivlpp.mjs');
    await access('wasm/package/dist/runtime/ivlpp.wasm');
    const loader = await readFile('wasm/package/dist/runtime/ivlpp.mjs', 'utf8');

    assert.match(loader, /export default/);
});
