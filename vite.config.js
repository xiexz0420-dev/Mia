import { defineConfig } from 'vite';

export default defineConfig({
  base: './',
  build: { sourcemap: true, target: 'es2020', rollupOptions: { output: { manualChunks: { 'feishu-sdk': ['@lark-base-open/js-sdk'] } } } },
});
