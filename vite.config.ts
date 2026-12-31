import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';
import { viteSingleFile } from 'vite-plugin-singlefile';

export default defineConfig(({ mode }) => {
  const isMcp = mode === 'mcp';

  return {
    base: isMcp ? './' : './',
    plugins: [
      react(),
      ...(isMcp ? [viteSingleFile()] : []),
    ],
    define: {
      'import.meta.env.VITE_TARGET': JSON.stringify(isMcp ? 'mcp' : 'desktop'),
    },
    build: {
      outDir: isMcp ? 'dist/mcp' : 'dist/desktop',
      emptyOutDir: true,
      target: 'es2022',
      cssCodeSplit: !isMcp,
      assetsInlineLimit: isMcp ? 100_000_000 : 4096,
      rollupOptions: {
        input: 'index.html',
        output: isMcp
          ? {
              inlineDynamicImports: true,
            }
          : undefined,
      },
    },
    server: {
      port: 5173,
      strictPort: true,
    },
  };
});
