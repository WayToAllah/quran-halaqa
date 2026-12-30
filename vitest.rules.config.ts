import { defineConfig } from 'vitest/config';

// Deliberately separate from vite.config.ts's test block: the domain suite
// (`npm test`) is pure logic, runs in ~1.5s, no network needed. This one
// needs a live Firestore Emulator on localhost:8080 — see package.json's
// `test:rules` script, which starts the emulator via `firebase
// emulators:exec` before running this config.
export default defineConfig({
  test: {
    environment: 'node',
    include: ['firestore.rules.test.ts', 'firestore.concurrency.test.ts'],
    // The two suites share one local project and clear it between cases.
    fileParallelism: false,
    // A cold emulator can need more than 10s to compile the rules.
    hookTimeout: 30000,
    testTimeout: 20000,
  },
});
