import { defineConfig } from 'vitest/config'

// Whole-match simulations run at 1 kHz; deterministic but slow on a cold start.
export default defineConfig({ test: { include: ['tests/**/*.test.ts'], testTimeout: 30_000 } })
