import { defineConfig } from 'vitest/config';
import react from '@vitejs/plugin-react';
export default defineConfig({ base: './', plugins: [react()], build: { outDir: 'dist', emptyOutDir: true }, test: { testTimeout: 60000 } }); // lining up scans takes seconds, and longer on GitHub's machines
