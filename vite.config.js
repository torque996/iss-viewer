import { defineConfig } from 'vite';
import { viteSingleFile } from 'vite-plugin-singlefile';

// Builds one self-contained index.html (scripts, styles and the ISS model inlined),
// so the viewer still works when downloaded and opened directly in a browser.
export default defineConfig({
  root: 'src',
  build: { outDir: '../dist', emptyOutDir: true, assetsInlineLimit: 100_000_000, chunkSizeWarningLimit: 50_000 },
  plugins: [viteSingleFile()]
});
