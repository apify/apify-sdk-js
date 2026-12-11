/* eslint-disable import/no-default-export, import/extensions */
import { resolve } from 'node:path';

import { defineConfig } from 'vitest/config';

export default defineConfig({
    resolve: {
        tsconfigPaths: true,
    },
    oxc: {
        target: 'es2022',
        keepNames: true,
    },
    test: {
        globals: true,
        // The e2e tests annotate every Actor run with its link. As GitHub notices those flood the log, and only
        // 10 of them are kept. A failed test still prints its run link with the failure.
        ...(process.env.GITHUB_ACTIONS && {
            reporters: ['default', ['github-actions', { displayAnnotations: false }]],
        }),
        coverage: {
            provider: 'v8',
            reporter: ['text', 'lcov', 'cobertura'],
            exclude: ['**/node_modules/**', '**/dist/**', '**/test/**'],
        },
        clearMocks: true,
        restoreMocks: true,
        alias: [
            {
                find: 'apify',
                replacement: resolve(__dirname, './src'),
            },
        ],
        projects: [
            {
                extends: true,
                test: {
                    name: 'unit',
                    include: ['test/apify/**/*.test.ts'],
                    // Give each test file its own storage dir - parallel workers must not
                    // share (and purge) the same on-disk `./storage`.
                    setupFiles: ['./test/isolateStorageDir.ts'],
                    testTimeout: 60_000,
                    hookTimeout: 60_000,
                },
            },
            {
                extends: true,
                test: {
                    name: 'e2e',
                    include: ['test/e2e/**/*.test.ts'],
                    globalSetup: ['./test/e2e/global-setup.ts'],
                    // Actor builds run in `beforeAll`.
                    hookTimeout: 30 * 60_000,
                },
            },
        ],
    },
});
