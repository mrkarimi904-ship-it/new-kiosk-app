import fs from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const appRoot = path.resolve(__dirname, '..');
const distDir = path.join(appRoot, 'dist');
const kioskDistDir = path.join(appRoot, 'windows', 'kiosk-dist');
const serverBundlePath = path.join(appRoot, 'dist-server', 'server.mjs');

const MIME_MAP = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'application/javascript; charset=utf-8',
  '.mjs': 'application/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.webp': 'image/webp',
  '.ico': 'image/x-icon',
  '.woff2': 'font/woff2',
  '.woff': 'font/woff',
};

if (!fs.existsSync(path.join(distDir, 'index.html'))) {
  throw new Error(`Missing built frontend at ${distDir}`);
}
if (!fs.existsSync(serverBundlePath)) {
  throw new Error(`Missing built server bundle at ${serverBundlePath}`);
}

// 1. Copy clean runtime files into windows/kiosk-dist/ (without dev-only repomix xml)
fs.rmSync(kioskDistDir, { recursive: true, force: true });
fs.mkdirSync(kioskDistDir, { recursive: true });

const embedded = {};

function walk(currentDir, relBase = '') {
  for (const entry of fs.readdirSync(currentDir, { withFileTypes: true })) {
    const relPosix = relBase ? `${relBase}/${entry.name}` : entry.name;
    if (relPosix === 'assets/aistudio' || relPosix.startsWith('assets/aistudio/')) {
      continue;
    }
    const srcPath = path.join(currentDir, entry.name);
    const destPath = path.join(kioskDistDir, ...relPosix.split('/'));
    if (entry.isDirectory()) {
      fs.mkdirSync(destPath, { recursive: true });
      walk(srcPath, relPosix);
    } else if (entry.isFile()) {
      fs.mkdirSync(path.dirname(destPath), { recursive: true });
      fs.copyFileSync(srcPath, destPath);
      if (relPosix === 'index.html' || relPosix.startsWith('assets/')) {
        const ext = path.extname(entry.name).toLowerCase();
        const mime = MIME_MAP[ext] || 'application/octet-stream';
        embedded[`/${relPosix}`] = {
          mime,
          b64: fs.readFileSync(srcPath).toString('base64'),
        };
      }
    }
  }
}

walk(distDir);

// 2. Embed index.html + Vite JS/CSS assets directly into dist-server/server.mjs
// so even if dist/ is stripped by ZIP export, node dist-server/server.mjs serves the full UI.
const bundleCode = fs.readFileSync(serverBundlePath, 'utf-8');
const marker = 'const require = __createRequire(import.meta.url);';
const embedSnippet = `\nglobalThis.__DADBAN_EMBEDDED_DIST = ${JSON.stringify(embedded)};\n`;

let patchedBundle;
const markerIdx = bundleCode.indexOf(marker);
if (markerIdx !== -1) {
  const insertPos = markerIdx + marker.length;
  patchedBundle =
    bundleCode.slice(0, insertPos) + embedSnippet + bundleCode.slice(insertPos);
} else {
  patchedBundle = bundleCode.replace(
    /^(import\s[^\n]*\n)+/m,
    (imports) => `${imports}${embedSnippet}`
  );
}

fs.writeFileSync(serverBundlePath, patchedBundle, 'utf-8');
console.log(
  `Embedded ${Object.keys(embedded).length} frontend assets into dist-server/server.mjs and synced windows/kiosk-dist/`
);
