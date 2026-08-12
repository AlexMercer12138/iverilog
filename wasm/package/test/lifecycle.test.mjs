import assert from 'node:assert/strict';
import { setImmediate as waitImmediate } from 'node:timers/promises';
import test from 'node:test';

import { IverilogWasmError, simulate } from '../dist/index.js';

function messagePortCount() {
    return process.getActiveResourcesInfo()
        .filter(resource => resource === 'MessagePort').length;
}

function finiteRequest(label = 'done') {
    return {
        files: [{
            path: 'top.v',
            data: `module top; initial $display("${label}"); endmodule\n`,
        }],
        sources: ['top.v'],
    };
}

function infiniteRequest(overrides = {}) {
    return {
        files: [{
            path: 'infinite.v',
            data: 'module infinite; initial forever #1; endmodule\n',
        }],
        sources: ['infinite.v'],
        top: 'infinite',
        ...overrides,
    };
}

async function assertNoWorkerLeak(baseline) {
    await waitImmediate();
    assert.equal(messagePortCount(), baseline);
}

test('an already-aborted signal starts no worker', async () => {
    const baseline = messagePortCount();
    const controller = new AbortController();
    controller.abort();

    const pending = simulate({ ...finiteRequest(), signal: controller.signal });
    assert.equal(messagePortCount(), baseline);
    await assert.rejects(
        pending,
        error => error?.name === 'AbortError',
    );
    await assertNoWorkerLeak(baseline);
});

test('abort during listener registration cannot be missed', async () => {
    const baseline = messagePortCount();
    const controller = new AbortController();
    const addEventListener = controller.signal.addEventListener.bind(
        controller.signal,
    );
    controller.signal.addEventListener = (...args) => {
        controller.abort();
        return addEventListener(...args);
    };

    await assert.rejects(
        simulate(infiniteRequest({
            signal: controller.signal,
            timeoutMs: 50,
        })),
        error => error?.name === 'AbortError',
    );
    await assertNoWorkerLeak(baseline);
});

test('abort stops an infinite simulation promptly', async () => {
    const baseline = messagePortCount();
    const controller = new AbortController();
    const started = performance.now();
    const pending = simulate(infiniteRequest({ signal: controller.signal }));
    setTimeout(() => controller.abort(), 30);

    await assert.rejects(pending, error => error?.name === 'AbortError');
    assert.ok(performance.now() - started < 1_000);
    await assertNoWorkerLeak(baseline);
});

test('timeout stops an infinite simulation with stable error code', async () => {
    const baseline = messagePortCount();
    const started = performance.now();

    await assert.rejects(
        simulate(infiniteRequest({ timeoutMs: 50 })),
        error => error instanceof IverilogWasmError
            && error.code === 'TIMEOUT'
            && error.message === 'Simulation exceeded 50 ms',
    );
    assert.ok(performance.now() - started < 1_000);
    await assertNoWorkerLeak(baseline);
});

test('four concurrent simulations keep output and artifacts isolated', async () => {
    const baseline = messagePortCount();
    const results = await Promise.all(Array.from({ length: 4 }, (_, index) => {
        const moduleName = `job${index}`;
        return simulate({
            files: [{
                path: `${moduleName}.v`,
                data: [
                    `module ${moduleName};`,
                    '  integer value;',
                    '  initial begin',
                    `    value = ${index};`,
                    '    $dumpfile("dump.vcd");',
                    `    $dumpvars(0, ${moduleName});`,
                    `    #${index + 1} $display("job=${index}");`,
                    '  end',
                    'endmodule',
                    '',
                ].join('\n'),
            }],
            sources: [`${moduleName}.v`],
            top: moduleName,
            artifacts: ['dump.vcd'],
        });
    }));

    for (const [index, result] of results.entries()) {
        assert.equal(result.success, true, result.stderr);
        assert.equal(result.stdout.includes(`job=${index}\n`), true);
        const vcd = new TextDecoder().decode(result.artifacts.get('dump.vcd'));
        assert.match(vcd, new RegExp(`\\$scope module job${index} \\$end`));
        for (let other = 0; other < results.length; other += 1) {
            if (other !== index) assert.doesNotMatch(vcd, new RegExp(`job${other}`));
        }
    }
    await assertNoWorkerLeak(baseline);
});

test('a failed request cannot contaminate the next simulation', async () => {
    const baseline = messagePortCount();
    const failed = await simulate({
        files: [{ path: 'broken.v', data: 'module broken; wire x = ; endmodule\n' }],
        sources: ['broken.v'],
    });
    assert.equal(failed.success, false);

    const succeeded = await simulate(finiteRequest('clean'));
    assert.equal(succeeded.success, true, succeeded.stderr);
    assert.equal(succeeded.stdout, 'clean\n');
    await assertNoWorkerLeak(baseline);
});
