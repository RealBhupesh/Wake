import { defineConfig } from 'vitest/config';

// Rules tests need the Firestore emulator:
//   npx firebase emulators:exec --only firestore --project demo-wakemate "npx vitest run --config vitest.rules.config.ts"
export default defineConfig({
  test: {
    include: ['tests/rules/**/*.test.ts'],
    environment: 'node',
    testTimeout: 30000,
    hookTimeout: 60000,
    fileParallelism: false,
  },
});
