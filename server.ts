import express from 'express';
import fs from 'fs';
import net from 'net';
import os from 'os';
import path from 'path';
import { fileURLToPath } from 'url';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const PORT = Number(process.env.PORT) || 3000;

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
      res.json({
        ok: upstream.ok,
        status: upstream.status,
        body: body.slice(0, 1000),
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

  const isProd = process.env.NODE_ENV === 'production';
  const distDir = path.resolve(__dirname, 'dist');

  if (!isProd) {
    const { createServer: createViteServer } = await import('vite');
    const vite = await createViteServer({
      server: { middlewareMode: true },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  } else if (fs.existsSync(distDir)) {
    app.use(express.static(distDir));
    app.get('*', (_req, res) => {
      res.sendFile(path.join(distDir, 'index.html'));
    });
  }

  app.listen(PORT, '0.0.0.0', () => {
    console.log(`Dadban Gate Server running on http://0.0.0.0:${PORT}`);
  });
}

createServer().catch((err) => {
  console.error('Failed to start server:', err);
  process.exit(1);
});
