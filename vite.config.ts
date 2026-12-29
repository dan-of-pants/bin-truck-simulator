import { defineConfig, type Plugin } from 'vite';

/**
 * Inlines all compiled CSS and the single IIFE JS bundle directly into one
 * standalone HTML file (`release/bin-truck-simulator-offline.html`) so it can
 * be double-clicked and played completely offline via `file://` in any browser.
 */
function singleFileOfflinePlugin(): Plugin {
  return {
    name: 'single-file-offline',
    apply: 'build',
    enforce: 'post',
    generateBundle(_options, bundle) {
      let jsCode = '';
      let cssCode = '';
      const keysToRemove: string[] = [];

      for (const [fileName, item] of Object.entries(bundle)) {
        if (item.type === 'chunk' && item.isEntry) {
          jsCode = item.code;
          keysToRemove.push(fileName);
        } else if (item.type === 'asset' && fileName.endsWith('.css')) {
          cssCode += typeof item.source === 'string' ? item.source : new TextDecoder().decode(item.source);
          keysToRemove.push(fileName);
        } else if (fileName.endsWith('.html')) {
          keysToRemove.push(fileName);
        }
      }

      for (const key of keysToRemove) {
        delete bundle[key];
      }

      // Safely escape any literal "</script" inside the bundled JS string
      const safeJs = jsCode.replace(/<\/script/gi, '<\\/script');
      const safeCss = cssCode.replace(/<\/style/gi, '<\\/style');

      const html = `<!DOCTYPE html>
<html lang="en">
  <head>
    <meta charset="UTF-8" />
    <meta name="viewport" content="width=device-width, initial-scale=1.0" />
    <title>Bin Truck Simulator — 3D Mischief Edition</title>
    <style>${safeCss}</style>
  </head>
  <body>
    <div id="app"></div>
    <div id="hud-root"></div>
    <script>${safeJs}</script>
  </body>
</html>
`;

      this.emitFile({
        type: 'asset',
        fileName: 'bin-truck-simulator-offline.html',
        source: html,
      });
    },
  };
}

export default defineConfig(({ mode }) => {
  const isOffline = mode === 'offline';

  return {
    // Relative asset paths so GitHub Pages subpath (/repo-name/), itch.io, Netlify, etc. all work seamlessly
    base: './',
    server: {
      port: 5173,
      open: false,
    },
    plugins: isOffline ? [singleFileOfflinePlugin()] : [],
    build: isOffline
      ? {
          outDir: 'release',
          emptyOutDir: true,
          target: 'es2022',
          sourcemap: false,
          cssCodeSplit: false,
          assetsInlineLimit: 100_000_000,
          rollupOptions: {
            output: {
              format: 'iife',
              inlineDynamicImports: true,
              name: 'BinTruckSimulator',
            },
          },
        }
      : {
          outDir: 'dist',
          target: 'es2022',
          sourcemap: true,
        },
  };
});
