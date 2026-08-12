import path from 'node:path';
import process from 'node:process';
import { fileURLToPath } from 'node:url';
import { gitRevision, verifyCleanRepository } from './verify-package.mjs';

const scriptRoot = path.dirname(fileURLToPath(import.meta.url));
const repoRoot = path.resolve(scriptRoot, '..');
const revisionPattern = /^[0-9a-f]{40}$/;

export async function verifyBuildSource(root = repoRoot, environment = process.env) {
    const attestedRevision = environment.IVL_WASM_SOURCE_VERIFIED || '';
    const buildRevision = environment.IVL_WASM_GIT_COMMIT || '';
    let revision;
    try {
        revision = await gitRevision(root);
    } catch (error) {
        if (!error.message.startsWith('git exited') && error.code !== 'ENOENT') {
            throw error;
        }
        if (!revisionPattern.test(attestedRevision) || buildRevision !== attestedRevision) {
            throw new Error('host source verification does not match build revision');
        }
        return attestedRevision;
    }
    await verifyCleanRepository(root);
    if (buildRevision !== '' && buildRevision !== revision) {
        throw new Error('requested build revision does not match checkout revision');
    }
    return revision;
}

if (process.argv[1] && path.resolve(process.argv[1]) === path.resolve(fileURLToPath(import.meta.url))) {
    try {
        process.stdout.write(`${await verifyBuildSource()}\n`);
    } catch (error) {
        console.error(`error: ${error.message}`);
        process.exitCode = 1;
    }
}
