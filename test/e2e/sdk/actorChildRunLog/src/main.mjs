import { setTimeout } from 'node:timers/promises';

import { Actor, Log, Logger, LogLevel } from 'apify';

const PHASE_LINES = [
    'Logged in the first parent process',
    'Logged between the parent processes',
    'Logged in the second parent process',
];

const waitForValue = async (getValue) => {
    while ((await getValue()) == null) await setTimeout(500);
};

await Actor.init();

const { isChild } = (await Actor.getInput()) ?? {};

if (isChild) {
    // The child logs one line in each phase, and waits for a record in its default key-value store before the next one.
    console.log(PHASE_LINES[0]);
    await waitForValue(() => Actor.getValue('PARENT_STOPPED'));
    console.log(PHASE_LINES[1]);
    await Actor.setValue('LOGGED_BETWEEN_PARENT_PROCESSES', true);
    await waitForValue(() => Actor.getValue('PARENT_REATTACHED'));
    console.log(PHASE_LINES[2]);
    // The log stream of the parent gets the last line before the run finishes.
    await setTimeout(5_000);
} else {
    const redirected = [];
    class CollectingLogger extends Logger {
        _log(_level, message) {
            redirected.push(message);
            console.log(`child -> ${message}`);
            return message;
        }
    }
    const toLog = new Log({ level: LogLevel.DEBUG, logger: new CollectingLogger({}) });

    const redirectedPhaseLines = () =>
        redirected.flatMap((message) => PHASE_LINES.filter((line) => message.includes(line)));
    const waitForRedirectedLine = async (line) => {
        while (!redirectedPhaseLines().includes(line)) await setTimeout(200);
    };
    const callChild = async () =>
        Actor.call(Actor.configuration.actorId, { isChild: true }, { runName: 'child', log: toLog });

    if (!(await Actor.getValue('FIRST_PROCESS_LINES'))) {
        callChild().catch(() => {});
        await waitForRedirectedLine(PHASE_LINES[0]);
        await Actor.setValue('FIRST_PROCESS_LINES', redirectedPhaseLines());

        // The container gets killed while this waits, the run continues from the top.
        await Actor.reboot();
    } else {
        const [childRun] = await Actor.childRuns();
        const childStore = childRun.keyValueStore();

        // No process of the parent redirects the log while the child logs its second line.
        await childStore.setRecord({ key: 'PARENT_STOPPED', value: true });
        await waitForValue(() => childStore.getRecord('LOGGED_BETWEEN_PARENT_PROCESSES'));

        const call = callChild();
        // The reattached parent gets the line it missed before the child logs the last one.
        await waitForRedirectedLine(PHASE_LINES[1]);
        await childStore.setRecord({ key: 'PARENT_REATTACHED', value: true });
        const run = await call;

        await Actor.setValue('SECOND_PROCESS_LINES', redirectedPhaseLines());
        await Actor.setValue('CHILD_RUN_STATUS', run.status);
    }
}

await Actor.exit();
