import tailwindcss from '@tailwindcss/vite';
import react from '@vitejs/plugin-react';
import fs from 'fs';
import {transform as transformCss} from 'lightningcss';
import path from 'path';
import {fileURLToPath} from 'url';
import {defineConfig} from 'vite';

const __dirname = path.dirname(fileURLToPath(import.meta.url));

/**
 * Unwraps `@layer <name> { ... }` blocks in source order and removes bare
 * `@layer a, b, c;` statements so older Chromium/Edge builds (80-98) still
 * apply all styles instead of discarding the entire block.
 */
function unwrapCssLayers(css: string): string {
  // Drop bare @layer order declarations (e.g. `@layer properties, theme;`)
  let input = css.replace(/@layer\s+[^{};]+;/g, '');
  let out = '';
  let i = 0;

  while (i < input.length) {
    const matchIdx = input.indexOf('@layer ', i);
    if (matchIdx === -1) {
      out += input.slice(i);
      break;
    }

    const braceStart = input.indexOf('{', matchIdx);
    const semiIdx = input.indexOf(';', matchIdx);
    if (braceStart === -1 || (semiIdx !== -1 && semiIdx < braceStart)) {
      out += input.slice(i, matchIdx + 7);
      i = matchIdx + 7;
      continue;
    }

    out += input.slice(i, matchIdx);
    let depth = 0;
    let j = braceStart;
    while (j < input.length) {
      const ch = input[j];
      if (ch === '{') depth++;
      else if (ch === '}') {
        depth--;
        if (depth === 0) break;
      }
      j++;
    }
    if (depth !== 0) {
      out += input.slice(matchIdx);
      break;
    }
    out += input.slice(braceStart + 1, j);
    i = j + 1;
  }

  return out;
}

/**
 * Adds solid `vh` declarations directly before `dvh` values so Edge < 108
 * keeps exact viewport sizing even if @supports rules are skipped.
 */
function addDvhFallbacks(css: string): string {
  return css.replace(
    /((?:min-|max-)?(?:height|width)\s*:\s*)(\d+(?:\.\d+)?)dvh(?=\s*[;}])/gi,
    '$1$2vh;$1$2dvh'
  );
}

export default defineConfig(() => {
  return {
    plugins: [
      react(),
      tailwindcss(),
      // Lower Tailwind v4 modern CSS (oklch, oklab, color-mix, @layer, dvh)
      // for older Windows 7 / 8.1 / 10 LTSB systems running Edge 80-110.
      {
        name: 'legacy-edge-css-compat',
        apply: 'build',
        enforce: 'post',
        generateBundle(_options, bundle): void {
          for (const asset of Object.values(bundle)) {
            if (asset.type !== 'asset' || !asset.fileName.endsWith('.css')) {
              continue;
            }
            const rawSource =
              typeof asset.source === 'string'
                ? Buffer.from(asset.source, 'utf8')
                : Buffer.from(asset.source);
            const lowered = transformCss({
              filename: asset.fileName,
              code: rawSource,
              minify: true,
              targets: {
                chrome: 80 << 16,
                edge: 80 << 16,
              },
            });
            const cssWithFallbacks = addDvhFallbacks(
              unwrapCssLayers(Buffer.from(lowered.code).toString('utf8'))
            );
            const finalCss = transformCss({
              filename: asset.fileName,
              code: Buffer.from(cssWithFallbacks, 'utf8'),
              minify: true,
              targets: {
                chrome: 80 << 16,
                edge: 80 << 16,
              },
            });
            asset.source = Buffer.from(finalCss.code).toString('utf8');
          }
        },
      },
      // Copies src/assets into dist/ so root-relative URLs like
      // "/src/assets/images/..." (e.g. generate_image output) still resolve
      // in production builds. Do not remove.
      {
        name: 'copy-unbundled-src-assets',
        apply: 'build',
        closeBundle(error?: Error): void {
          if (error) {
            return;
          }
          const distDir = path.resolve(__dirname, 'dist');
          const srcAssets = path.resolve(__dirname, 'src/assets');
          const distAssets = path.resolve(distDir, 'src/assets');
          if (fs.existsSync(distDir) && fs.existsSync(srcAssets)) {
            fs.cpSync(srcAssets, distAssets, {recursive: true, force: true});
          }
        },
      },
    ],
    build: {
      target: ['es2018', 'chrome80', 'edge80'],
      cssTarget: ['chrome80', 'edge80'],
    },
    resolve: {
      alias: {
        '@': path.resolve(__dirname, '.'),
      },
    },
    server: {
      host: '0.0.0.0',
      port: 3000,
      allowedHosts: true,
      // HMR is disabled in AI Studio via DISABLE_HMR env var.
      // Do not modify—file watching is disabled to prevent flickering during agent edits.
      hmr: process.env.DISABLE_HMR !== 'true',
      // Disable file watching when DISABLE_HMR is true to save CPU during agent edits.
      watch: process.env.DISABLE_HMR === 'true' ? null : {},
    },
  };
});
