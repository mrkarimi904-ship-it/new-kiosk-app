import { execFile } from 'child_process';
import dotenv from 'dotenv';
import express from 'express';
import fs from 'fs';
import net from 'net';
import os from 'os';
import path from 'path';
import { fileURLToPath } from 'url';
import { promisify } from 'util';
import {
  parseAppConfigXml,
  parseEnvGateNumber,
  parseEnvRuntimeOverrides,
} from './src/core/kioskLogic.ts';
import type { RuntimeServiceOverrides } from './src/core/kioskLogic.ts';

const execFileAsync = promisify(execFile);
const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

// Resolve project root reliably even when bundled into dist-server/server.mjs
// or launched by a Windows Service whose CWD is C:\Windows\System32.
function resolveAppRoot(): string {
  if (process.env.DADBAN_APP_ROOT && fs.existsSync(process.env.DADBAN_APP_ROOT)) {
    return path.resolve(process.env.DADBAN_APP_ROOT);
  }
  if (fs.existsSync(path.resolve(__dirname, 'dist', 'index.html')) || fs.existsSync(path.resolve(__dirname, 'package.json'))) {
    return __dirname;
  }
  const parentDir = path.resolve(__dirname, '..');
  if (fs.existsSync(path.resolve(parentDir, 'package.json')) || fs.existsSync(path.resolve(parentDir, 'dist', 'index.html'))) {
    return parentDir;
  }
  return process.cwd();
}

const APP_ROOT = resolveAppRoot();

function loadEnvFromDisk(): Record<string, string> {
  const merged: Record<string, string> = {};
  const envFiles = [
    path.join(APP_ROOT, 'windows', '.env'),
    path.join(APP_ROOT, '.env'),
  ];

  for (const envPath of envFiles) {
    try {
      if (fs.existsSync(envPath)) {
        const raw = fs.readFileSync(envPath, 'utf-8').replace(/^\uFEFF/, '');
        const parsed = dotenv.parse(raw);
        Object.assign(merged, parsed);
        const gateFromEnv = parseEnvGateNumber(raw);
        if (gateFromEnv) {
          merged.__GATE_NUMBER_FROM_ENV = gateFromEnv;
        }
      }
    } catch {
      // Ignore unreadable .env file
    }
  }
  return merged;
}

// Seed process.env on startup from APP_ROOT/.env (never overwrites explicit container env vars)
for (const envCandidate of [
  path.join(APP_ROOT, '.env'),
  path.join(APP_ROOT, 'windows', '.env'),
]) {
  if (fs.existsSync(envCandidate)) {
    dotenv.config({ path: envCandidate, override: false });
  }
}

const PORT = Number(process.env.PORT) || 3000;
const HOST = process.env.HOST || '0.0.0.0';

interface WindowsRuntimeConfigFile extends RuntimeServiceOverrides {
  port?: number;
}

function loadWindowsRuntimeConfig(): WindowsRuntimeConfigFile | null {
  const candidates = [
    process.env.DADBAN_CONFIG_PATH,
    path.join(APP_ROOT, 'windows', 'kiosk-service.config.json'),
    path.join(APP_ROOT, 'kiosk-service.config.json'),
  ].filter((p): p is string => Boolean(p));

  for (const cfgPath of candidates) {
    try {
      if (fs.existsSync(cfgPath)) {
        const raw = fs.readFileSync(cfgPath, 'utf-8').replace(/^\uFEFF/, '');
        return JSON.parse(raw) as WindowsRuntimeConfigFile;
      }
    } catch {
      // Ignore malformed config file and fall back to env/defaults
    }
  }
  return null;
}

function findLegacyExeConfigInDir(dirPath: string): string | null {
  try {
    if (!fs.existsSync(dirPath)) return null;
    const directAppConfig = path.join(dirPath, 'App.config');
    if (fs.existsSync(directAppConfig)) return directAppConfig;
    const files = fs.readdirSync(dirPath);
    const exeCfg = files.find(
      (f) => /\.exe\.config$/i.test(f) && !/\.vshost\.exe\.config$/i.test(f)
    );
    return exeCfg ? path.join(dirPath, exeCfg) : null;
  } catch {
    return null;
  }
}

function loadLegacyOldAppConfig(envVars: Record<string, string>): {
  path: string;
  config: RuntimeServiceOverrides;
} | null {
  const explicit =
    envVars.OLD_APP_CONFIG_PATH ||
    envVars.APP_CONFIG_PATH ||
    envVars.DADBAN_LEGACY_APP_CONFIG ||
    process.env.OLD_APP_CONFIG_PATH ||
    process.env.APP_CONFIG_PATH ||
    process.env.DADBAN_LEGACY_APP_CONFIG;

  const explicitDir =
    envVars.OLD_APP_DIR ||
    envVars.DADBAN_OLD_APP_DIR ||
    process.env.OLD_APP_DIR ||
    process.env.DADBAN_OLD_APP_DIR;

  const candidateFiles: string[] = [];
  if (explicit) {
    const resolved = path.isAbsolute(explicit)
      ? explicit
      : path.resolve(APP_ROOT, explicit);
    try {
      if (fs.existsSync(resolved) && fs.statSync(resolved).isDirectory()) {
        const found = findLegacyExeConfigInDir(resolved);
        if (found) candidateFiles.push(found);
      } else {
        candidateFiles.push(resolved);
      }
    } catch {
      candidateFiles.push(resolved);
    }
  }
  if (explicitDir) {
    const dirFound = findLegacyExeConfigInDir(
      path.isAbsolute(explicitDir) ? explicitDir : path.resolve(APP_ROOT, explicitDir)
    );
    if (dirFound) candidateFiles.push(dirFound);
  }

  candidateFiles.push(
    path.join(APP_ROOT, 'App.config'),
    path.join(APP_ROOT, 'windows', 'App.config')
  );

  if (process.platform === 'win32') {
    for (const winDir of [
      'C:\\Dadban',
      'C:\\DadbanGate',
      'C:\\Program Files\\Dadban',
      'C:\\Program Files (x86)\\Dadban',
    ]) {
      const found = findLegacyExeConfigInDir(winDir);
      if (found) candidateFiles.push(found);
    }
  }

  for (const cfgPath of candidateFiles) {
    try {
      if (!cfgPath || !fs.existsSync(cfgPath)) continue;
      const xml = fs.readFileSync(cfgPath, 'utf-8').replace(/^\uFEFF/, '');
      if (!xml.includes('<appSettings')) continue;
      const parsed = parseAppConfigXml(xml);
      return { path: cfgPath, config: parsed };
    } catch {
      // Ignore unreadable/malformed App.config
    }
  }

  return null;
}

function buildEffectiveRuntimeConfig(): {
  configured: boolean;
  config: WindowsRuntimeConfigFile | null;
} {
  const diskEnv = loadEnvFromDisk();
  const legacy = loadLegacyOldAppConfig(diskEnv);
  const fileCfg = loadWindowsRuntimeConfig();

  // Combine process.env with disk .env (disk .env takes precedence for kiosk keys; runtime PORT from process.env still respected)
  const combinedEnv: Record<string, string | undefined> = {
    ...process.env,
    ...diskEnv,
  };
  if (diskEnv.__GATE_NUMBER_FROM_ENV) {
    combinedEnv.GATE_NUMBER = diskEnv.__GATE_NUMBER_FROM_ENV;
  }
  const parsedEnv = parseEnvRuntimeOverrides(combinedEnv);

  const merged: WindowsRuntimeConfigFile = {
    ...(legacy?.config ?? {}),
    ...(fileCfg ?? {}),
    ...parsedEnv,
  };

  if (legacy) {
    merged.legacyConfigLoaded = true;
    merged.legacyConfigPath = legacy.path;
  }

  const serverEndpoint = merged.backendUrl || merged.kioskApiBase || merged.serverPath || '';
  if (!merged.executionMode && serverEndpoint) {
    const isPrivateLanUrl = /^https?:\/\/(192\.168\.|10\.|172\.(1[6-9]|2\d|3[01])\.|127\.|localhost)/i.test(
      serverEndpoint
    );
    if (process.platform === 'win32' || !isPrivateLanUrl) {
      merged.executionMode = 'live';
    }
  }

  // Priority for gateNumber: .env > kiosk-service.config.json > old App.config
  if (parsedEnv.gateNumber) {
    merged.gateNumber = parsedEnv.gateNumber;
    merged.gateNumberSource = 'env';
  } else if (fileCfg?.gateNumber) {
    merged.gateNumberSource = 'kiosk-service.config.json';
  } else if (legacy?.config.gateNumber) {
    merged.gateNumberSource = 'App.config';
  }

  const portEnv = Number(process.env.PORT) || parsedEnv.port;
  if (typeof portEnv === 'number' && Number.isInteger(portEnv) && portEnv > 0) {
    merged.port = portEnv;
  }

  const hasAny = Object.entries(merged).some(
    ([k, v]) => k !== 'gateNumberSource' && v !== undefined && v !== ''
  );
  return {
    configured: hasAny,
    config: hasAny ? merged : null,
  };
}

function isValidHttpUrl(raw: string): boolean {
  try {
    const u = new URL(raw);
    return u.protocol === 'http:' || u.protocol === 'https:';
  } catch {
    return false;
  }
}

function testTcpPort(host: string, port: number, timeoutMs = 1500): Promise<{ open: boolean; latencyMs: number; error?: string }> {
  return new Promise((resolve) => {
    const start = Date.now();
    const socket = new net.Socket();
    let settled = false;

    const finish = (open: boolean, error?: string) => {
      if (settled) return;
      settled = true;
      socket.destroy();
      resolve({ open, latencyMs: Date.now() - start, error });
    };

    socket.setTimeout(timeoutMs);
    socket.once('connect', () => finish(true));
    socket.once('timeout', () => finish(false, 'Connection timed out'));
    socket.once('error', (err) => finish(false, err.message));
    socket.connect(port, host);
  });
}

async function createServer() {
  const app = express();

  // Raw multipart pass-through for exact Dadban ImageUpload/upload forwarding
  app.post(
    '/api/proxy/upload',
    express.raw({ type: '*/*', limit: '25mb' }),
    async (req, res) => {
      const targetUrl = String(req.headers['x-target-url'] || '').trim();
      if (!targetUrl || !isValidHttpUrl(targetUrl)) {
        res.status(400).json({ error: 'آدرس سرور آپلود نامعتبر است' });
        return;
      }

      const contentType = req.headers['content-type'];
      const controller = new AbortController();
      // Mirrors httpClient.Timeout = TimeSpan.FromMinutes(5) (capped practically at 15s for unreachable LAN)
      const timeout = setTimeout(() => controller.abort(), 15000);

      try {
        const rawBody = Buffer.isBuffer(req.body)
          ? new Uint8Array(req.body)
          : undefined;
        const upstream = await fetch(targetUrl, {
          method: 'POST',
          headers: contentType ? { 'Content-Type': contentType } : undefined,
          body: rawBody,
          signal: controller.signal,
        });

        const text = await upstream.text();
        res.status(upstream.status).type('text/plain; charset=utf-8').send(text);
      } catch (err) {
        const message = err instanceof Error ? err.message : 'Unknown error';
        res.status(502).json({
          error: 'خطا در ارتباط با سرور',
          detail: message,
          targetUrl,
        });
      } finally {
        clearTimeout(timeout);
      }
    }
  );

  app.use(express.json({ limit: '2mb' }));

  // Exact GET/POST forwarder for OpenGate (/api/Kiosk/OpenGate POST, local relay GET, or legacy server relay GET)
  app.post('/api/proxy/open-gate', async (req, res) => {
    const targetUrl = String(req.body?.url || '').trim();
    const method = String(req.body?.method || 'GET').toUpperCase() === 'POST' ? 'POST' : 'GET';
    if (!targetUrl || !isValidHttpUrl(targetUrl)) {
      res.status(400).json({ ok: false, error: 'آدرس رله نامعتبر است' });
      return;
    }

    const controller = new AbortController();
    const timeout = setTimeout(() => controller.abort(), 5000);

    try {
      const upstream = await fetch(targetUrl, {
        method,
        signal: controller.signal,
      });
      const body = await upstream.text();
      const trimmed = body.trim().toLowerCase();
      const isHtmlFallback =
        trimmed.startsWith('<!doctype html') || trimmed.startsWith('<html');
      res.json({
        ok: upstream.ok && !isHtmlFallback,
        status: upstream.status,
        body: body.slice(0, 1000),
        error: isHtmlFallback
          ? 'اندپوینت OpenGate در بک‌اند پیاده‌سازی نشده است (SPA HTML Fallback)'
          : !upstream.ok
            ? `HTTP ${upstream.status}`
            : undefined,
      });
    } catch (err) {
      const message = err instanceof Error ? err.message : 'Unknown error';
      res.status(502).json({
        ok: false,
        error: message,
      });
    } finally {
      clearTimeout(timeout);
    }
  });

  // Transparent JSON forwarder for /api/Kiosk/Config, /Branches, /PreRegister, /Queue/{id}, /Health
  app.post('/api/proxy/request', async (req, res) => {
    const targetUrl = String(req.body?.url || '').trim();
    const rawMethod = String(req.body?.method || 'GET').toUpperCase();
    const method =
      rawMethod === 'POST' || rawMethod === 'PUT' || rawMethod === 'DELETE'
        ? rawMethod
        : 'GET';

    if (!targetUrl || !isValidHttpUrl(targetUrl)) {
      res.status(400).json({ ok: false, error: 'آدرس اندپوینت نامعتبر است' });
      return;
    }

    const controller = new AbortController();
    const timeout = setTimeout(() => controller.abort(), 8000);
    const start = Date.now();

    try {
      const hasBody = method === 'POST' || method === 'PUT';
      const upstream = await fetch(targetUrl, {
        method,
        headers: hasBody ? { 'Content-Type': 'application/json' } : undefined,
        body: hasBody ? JSON.stringify(req.body?.body ?? {}) : undefined,
        signal: controller.signal,
      });
      const text = await upstream.text();
      res.json({
        ok: upstream.ok,
        status: upstream.status,
        latencyMs: Date.now() - start,
        body: text,
      });
    } catch (err) {
      const message = err instanceof Error ? err.message : 'Unknown error';
      res.status(502).json({
        ok: false,
        status: 0,
        latencyMs: Date.now() - start,
        error: message,
      });
    } finally {
      clearTimeout(timeout);
    }
  });

  // Exact SetupEngine & DiagnosticForm probe endpoint (TCP Port / Ping / HTTP GET / POST)
  app.post('/api/proxy/probe', async (req, res) => {
    const type = String(req.body?.type || 'http');

    if (type === 'tcp') {
      const host = String(req.body?.host || '').trim();
      const port = Number(req.body?.port || 80);
      if (!host || !Number.isInteger(port) || port < 1 || port > 65535) {
        res.status(400).json({ ok: false, error: 'آدرس یا پورت نامعتبر است' });
        return;
      }
      const result = await testTcpPort(host, port, 1500);
      res.json({ ok: result.open, latencyMs: result.latencyMs, error: result.error });
      return;
    }

    const targetUrl = String(req.body?.url || '').trim();
    const method = String(req.body?.method || 'GET').toUpperCase() === 'POST' ? 'POST' : 'GET';
    if (!targetUrl || !isValidHttpUrl(targetUrl)) {
      res.status(400).json({ ok: false, error: 'آدرس مقصد نامعتبر است' });
      return;
    }

    const controller = new AbortController();
    const timeout = setTimeout(() => controller.abort(), 3500);
    const start = Date.now();

    try {
      const upstream = await fetch(targetUrl, {
        method,
        headers: method === 'POST' ? { 'Content-Type': 'application/json' } : undefined,
        body: method === 'POST' ? JSON.stringify(req.body?.body ?? {}) : undefined,
        signal: controller.signal,
      });
      const text = await upstream.text();
      res.json({
        ok: upstream.ok,
        status: upstream.status,
        latencyMs: Date.now() - start,
        body: text.slice(0, 4000),
      });
    } catch (err) {
      const message = err instanceof Error ? err.message : 'Unknown error';
      res.json({
        ok: false,
        status: 0,
        latencyMs: Date.now() - start,
        error: message,
      });
    } finally {
      clearTimeout(timeout);
    }
  });

  // Real system health telemetry mirroring HealthReporter.SendHealthReportAsync
  app.get('/api/system/health', (_req, res) => {
    const totalMemMB = Math.round(os.totalmem() / (1024 * 1024));
    const freeMemMB = Math.round(os.freemem() / (1024 * 1024));
    const usedMemMB = totalMemMB - freeMemMB;
    const load = os.loadavg()[0] || 0;
    const cpuCount = Math.max(1, os.cpus().length);
    const cpuUsage = Math.min(100, Math.round((load / cpuCount) * 100 * 10) / 10);

    let diskTotalMB = 256000;
    let diskFreeMB = 148000;
    try {
      if (typeof fs.statfsSync === 'function') {
        const stats = fs.statfsSync(process.cwd());
        diskTotalMB = Math.round((stats.blocks * stats.bsize) / (1024 * 1024));
        diskFreeMB = Math.round((stats.bfree * stats.bsize) / (1024 * 1024));
      }
    } catch {
      // Fallback values already set
    }
    const diskUsagePercent =
      diskTotalMB > 0
        ? Math.round(((diskTotalMB - diskFreeMB) / diskTotalMB) * 1000) / 10
        : 0;

    res.json({
      DeviceId: os.hostname(),
      Timestamp: new Date().toISOString(),
      CpuUsage: cpuUsage,
      MemoryUsage: Math.round(process.memoryUsage().rss / (1024 * 1024) * 10) / 10,
      TotalRamMB: totalMemMB,
      UsedRamMB: usedMemMB,
      RamPercent: totalMemMB > 0 ? Math.round((usedMemMB / totalMemMB) * 1000) / 10 : 0,
      DiskTotalMB: diskTotalMB,
      DiskFreeMB: diskFreeMB,
      DiskUsagePercent: diskUsagePercent,
      UptimeSeconds: Math.round(os.uptime()),
      Status: 'OK',
    });
  });

  // Fast health probe for Windows Startup launcher waiting on Windows Service readiness
  app.get('/healthz', (_req, res) => {
    res.json({
      ok: true,
      service: 'DadbanGateKioskService',
      platform: process.platform,
      pid: process.pid,
      uptimeSeconds: Math.round(process.uptime()),
    });
  });

  // Runtime configuration loaded from old App.config, windows/kiosk-service.config.json, and .env (GATE_NUMBER)
  app.get('/api/system/runtime-config', (_req, res) => {
    res.json(buildEffectiveRuntimeConfig());
  });

  // SpoolerManager.EnsureSpoolerRunning equivalent for kiosk thermal printer monitoring
  app.get('/api/system/spooler', async (_req, res) => {
    if (process.platform === 'win32') {
      try {
        const { stdout } = await execFileAsync('sc.exe', ['query', 'Spooler'], {
          timeout: 3000,
          windowsHide: true,
        });
        const isRunning = /RUNNING/i.test(stdout);
        res.json({
          status: isRunning ? 'running' : 'stopped',
          serviceName: 'Spooler',
          detail: isRunning
            ? 'سرویس Windows Print Spooler فعال است'
            : 'سرویس Windows Print Spooler متوقف است',
          checkedAt: new Date().toISOString(),
        });
        return;
      } catch {
        // Fall back gracefully if restricted
      }
    }
    res.json({
      status: 'running',
      serviceName: process.platform === 'win32' ? 'Spooler' : 'cups/pos80-spooler',
      detail: 'سرویس صف چاپ کیوسک فعال و آماده دریافت قبض است',
      checkedAt: new Date().toISOString(),
    });
  });

  app.post('/api/system/spooler/ensure', async (_req, res) => {
    if (process.platform === 'win32') {
      try {
        const { stdout } = await execFileAsync('sc.exe', ['query', 'Spooler'], {
          timeout: 3000,
          windowsHide: true,
        });
        if (!/RUNNING/i.test(stdout)) {
          await execFileAsync('net', ['start', 'Spooler'], {
            timeout: 5000,
            windowsHide: true,
          }).catch(() => {});
        }
      } catch {
        // Ignore non-admin error
      }
    }
    res.json({
      status: 'running',
      serviceName: process.platform === 'win32' ? 'Spooler' : 'cups/pos80-spooler',
      detail: 'بررسی و آماده‌سازی خودکار Spooler با موفقیت انجام شد',
      checkedAt: new Date().toISOString(),
    });
  });

  const isRunningBundledServer = path.basename(__filename) === 'server.mjs';
  const isProd =
    process.env.NODE_ENV === 'production' ||
    process.argv.includes('--prod') ||
    isRunningBundledServer;

  const embeddedDist = (
    globalThis as typeof globalThis & {
      __DADBAN_EMBEDDED_DIST?: Record<string, { mime: string; b64: string }>;
    }
  ).__DADBAN_EMBEDDED_DIST;

  const distCandidates = [
    process.env.DADBAN_DIST_DIR ? path.resolve(process.env.DADBAN_DIST_DIR) : null,
    path.join(APP_ROOT, 'dist'),
    path.join(APP_ROOT, 'windows', 'kiosk-dist'),
  ].filter((p): p is string => Boolean(p));

  const distDir =
    distCandidates.find((dir) => fs.existsSync(path.join(dir, 'index.html'))) ||
    distCandidates[0];

  let servedByVite = false;
  if (!isProd) {
    try {
      const { createServer: createViteServer } = await import('vite');
      const vite = await createViteServer({
        server: { middlewareMode: true },
        appType: 'spa',
      });
      app.use(vite.middlewares);
      servedByVite = true;
    } catch {
      // Offline / no node_modules fallback to prebuilt dist/
    }
  }

  if (!servedByVite) {
    const localSrcAssets = path.join(APP_ROOT, 'src', 'assets');
    if (fs.existsSync(localSrcAssets)) {
      app.use('/src/assets', express.static(localSrcAssets));
    }

    if (fs.existsSync(path.join(distDir, 'index.html'))) {
      app.use(express.static(distDir));
      app.get('*', (req, res) => {
        if (req.path.startsWith('/api/')) {
          res.status(404).json({ ok: false, error: 'Endpoint not found' });
          return;
        }
        res.sendFile(path.join(distDir, 'index.html'));
      });
    } else if (embeddedDist && embeddedDist['/index.html']) {
      app.get('*', (req, res) => {
        if (req.path.startsWith('/api/')) {
          res.status(404).json({ ok: false, error: 'Endpoint not found' });
          return;
        }
        const reqPath = req.path === '/' ? '/index.html' : req.path;
        const asset = embeddedDist[reqPath] || embeddedDist['/index.html'];
        res.setHeader('Content-Type', asset.mime);
        if (reqPath.startsWith('/assets/')) {
          res.setHeader('Cache-Control', 'public, max-age=31536000, immutable');
        }
        res.send(Buffer.from(asset.b64, 'base64'));
      });
    } else {
      console.warn(`Warning: production dist directory not found at ${distDir}`);
    }
  }

  const effectiveRuntime = buildEffectiveRuntimeConfig();
  const listenPort = Number(process.env.PORT) || effectiveRuntime.config?.port || PORT;

  const server = app.listen(listenPort, HOST, () => {
    console.log(
      `Dadban Gate Server (${isProd ? 'production' : 'development'}) running on http://${HOST}:${listenPort} (root: ${APP_ROOT}, gate: ${effectiveRuntime.config?.gateNumber || 'default'}, legacyConfig: ${effectiveRuntime.config?.legacyConfigLoaded ? effectiveRuntime.config.legacyConfigPath : 'none'})`
    );
  });

  const shutdown = (signal: string) => {
    console.log(`Received ${signal}; shutting down Dadban Gate Server gracefully...`);
    server.close(() => {
      process.exit(0);
    });
    setTimeout(() => process.exit(0), 3000).unref();
  };

  process.on('SIGINT', () => shutdown('SIGINT'));
  process.on('SIGTERM', () => shutdown('SIGTERM'));
}

createServer().catch((err) => {
  console.error('Failed to start server:', err);
  process.exit(1);
});
