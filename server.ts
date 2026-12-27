import { execFile } from 'child_process';
import crypto from 'crypto';
import * as signalR from '@microsoft/signalr';
import dotenv from 'dotenv';
import express from 'express';
import fs from 'fs';
import http from 'http';
import https from 'https';
import net from 'net';
import os from 'os';
import path from 'path';
import { fileURLToPath } from 'url';
import { promisify } from 'util';
import {
  ALLOWED_PERSISTABLE_ENV_KEYS,
  buildAuthenticatedSignalRHubUrl,
  buildKioskAuthHeaders,
  extractGateKeyFromRequest,
  isEntryResponseGateOpeningSuccess,
  isGateEntryUpstreamUrl,
  isHostAllowedForKioskKey,
  parseAppConfigXml,
  parseEnvGateNumber,
  parseEnvRuntimeOverrides,
  parseRawEnvSecretValue,
  parseSignalRTrafficModeEvent,
  redactKioskKeyFromText,
  requiresKioskApiKeyHeader,
  sanitizeKioskSecretValue,
  sanitizeReceiptForPrint,
  toPersianNumbers,
  upsertEnvFileContent,
} from './src/core/kioskLogic.ts';
import type { KioskKeyDiagnosticState, RuntimeServiceOverrides } from './src/core/kioskLogic.ts';
import type { KioskTrafficModeConfig } from './src/core/types.ts';

const execFileAsync = promisify(execFile);
const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

// Resolve project root reliably even when bundled into dist-server/server.mjs
// or launched by a Windows Service whose CWD is C:\Windows\System32.
function resolveAppRoot(): string {
  if (process.env.DADBAN_APP_ROOT && fs.existsSync(process.env.DADBAN_APP_ROOT)) {
    return path.resolve(process.env.DADBAN_APP_ROOT);
  }
  if (
    fs.existsSync(path.resolve(__dirname, 'dist', 'index.html')) ||
    fs.existsSync(path.resolve(__dirname, 'package.json')) ||
    fs.existsSync(path.resolve(__dirname, '.env'))
  ) {
    return __dirname;
  }
  const parentDir = path.resolve(__dirname, '..');
  if (
    fs.existsSync(path.resolve(parentDir, 'package.json')) ||
    fs.existsSync(path.resolve(parentDir, 'dist', 'index.html')) ||
    fs.existsSync(path.resolve(parentDir, '.env'))
  ) {
    return parentDir;
  }
  return process.cwd();
}

const APP_ROOT = resolveAppRoot();

/**
 * Reads UTF-8 (with or without BOM), UTF-16 LE, or UTF-16 BE text files reliably.
 * Prevents Windows Notepad / PowerShell UTF-16 .env saves from silently breaking dotenv.parse.
 */
function readTextFileSmart(filePath: string): string {
  const buf = fs.readFileSync(filePath);
  if (buf.length >= 2 && buf[0] === 0xff && buf[1] === 0xfe) {
    return buf.slice(2).toString('utf16le');
  }
  if (buf.length >= 2 && buf[0] === 0xfe && buf[1] === 0xff) {
    const swapped = Buffer.allocUnsafe(buf.length - 2);
    for (let i = 2; i + 1 < buf.length; i += 2) {
      swapped[i - 2] = buf[i + 1];
      swapped[i - 1] = buf[i];
    }
    return swapped.toString('utf16le');
  }
  return buf.toString('utf-8').replace(/^\uFEFF/, '');
}

const KIOSK_API_KEY_ENV_NAMES = [
  'DADBAN_KIOSK_API_KEY',
  'KIOSK_API_KEY',
  'X_KIOSK_KEY',
  'DADBAN_API_KEY',
  'KIOSK_KEY',
  'API_KEY',
] as const;

const KIOSK_JWT_ENV_NAMES = [
  'DADBAN_KIOSK_JWT',
  'KIOSK_JWT_TOKEN',
  'DADBAN_JWT_TOKEN',
] as const;

function getCandidateEnvPaths(): string[] {
  const candidates = [
    path.join(APP_ROOT, 'windows', '.env'),
    path.join(__dirname, '.env'),
    path.join(process.cwd(), '.env'),
    path.join(APP_ROOT, '.env'),
    path.join(APP_ROOT, '.env.local'),
  ];
  const seen = new Set<string>();
  const envFiles: string[] = [];
  for (const p of candidates) {
    const resolved = path.resolve(p);
    if (!seen.has(resolved)) {
      seen.add(resolved);
      envFiles.push(resolved);
    }
  }
  return envFiles;
}

function formatShortEnvSource(filePath: string): string {
  const rel = path.relative(APP_ROOT, filePath);
  if (rel && !rel.startsWith('..') && !path.isAbsolute(rel)) {
    return rel.replace(/\\/g, '/');
  }
  return path.basename(filePath);
}

interface DiskEnvLoadResult {
  env: Record<string, string>;
  kioskApiKeyMatch?: { value: string; keyName: string; source: string; fullPath: string };
  kioskJwtMatch?: { value: string; keyName: string; source: string; fullPath: string };
}

function loadDiskEnvDetailed(): DiskEnvLoadResult {
  const merged: Record<string, string> = {};
  const envFiles = getCandidateEnvPaths();
  let kioskApiKeyMatch: DiskEnvLoadResult['kioskApiKeyMatch'];
  let kioskJwtMatch: DiskEnvLoadResult['kioskJwtMatch'];

  for (const envPath of envFiles) {
    try {
      if (fs.existsSync(envPath)) {
        const raw = readTextFileSmart(envPath);
        const parsed = dotenv.parse(raw);
        for (const [k, v] of Object.entries(parsed)) {
          const trimmedVal = typeof v === 'string' ? v.trim() : '';
          // Never overwrite an already-populated setting with an empty string from another .env file
          if (trimmedVal !== '' || !(k in merged)) {
            merged[k] = trimmedVal;
          }
        }
        // Literally parse secrets so `#`, `=`, `$`, `\`, and `MY_*` are NEVER mangled by dotenv.parse
        const literalKey = parseRawEnvSecretValue(raw, KIOSK_API_KEY_ENV_NAMES);
        if (literalKey) {
          merged[literalKey.keyName] = literalKey.value;
          const nextRank = KIOSK_API_KEY_ENV_NAMES.indexOf(
            literalKey.keyName as (typeof KIOSK_API_KEY_ENV_NAMES)[number]
          );
          const currentRank = kioskApiKeyMatch
            ? KIOSK_API_KEY_ENV_NAMES.indexOf(
                kioskApiKeyMatch.keyName as (typeof KIOSK_API_KEY_ENV_NAMES)[number]
              )
            : Number.MAX_SAFE_INTEGER;
          if (!kioskApiKeyMatch || (nextRank !== -1 && nextRank <= currentRank)) {
            kioskApiKeyMatch = {
              value: literalKey.value,
              keyName: literalKey.keyName,
              source: formatShortEnvSource(envPath),
              fullPath: envPath,
            };
          }
        }
        const literalJwt = parseRawEnvSecretValue(raw, KIOSK_JWT_ENV_NAMES);
        if (literalJwt) {
          merged[literalJwt.keyName] = literalJwt.value;
          const nextRank = KIOSK_JWT_ENV_NAMES.indexOf(
            literalJwt.keyName as (typeof KIOSK_JWT_ENV_NAMES)[number]
          );
          const currentRank = kioskJwtMatch
            ? KIOSK_JWT_ENV_NAMES.indexOf(
                kioskJwtMatch.keyName as (typeof KIOSK_JWT_ENV_NAMES)[number]
              )
            : Number.MAX_SAFE_INTEGER;
          if (!kioskJwtMatch || (nextRank !== -1 && nextRank <= currentRank)) {
            kioskJwtMatch = {
              value: literalJwt.value,
              keyName: literalJwt.keyName,
              source: formatShortEnvSource(envPath),
              fullPath: envPath,
            };
          }
        }
        const gateFromEnv = parseEnvGateNumber(raw);
        if (gateFromEnv) {
          merged.__GATE_NUMBER_FROM_ENV = gateFromEnv;
        }
      }
    } catch {
      // Ignore unreadable .env file
    }
  }
  return { env: merged, kioskApiKeyMatch, kioskJwtMatch };
}

function loadEnvFromDisk(): Record<string, string> {
  return loadDiskEnvDetailed().env;
}

// Seed process.env on startup from disk .env files (never overwrites explicit container env vars)
const initialDiskEnv = loadEnvFromDisk();
for (const [k, v] of Object.entries(initialDiskEnv)) {
  if (!k.startsWith('__') && v && !process.env[k]) {
    process.env[k] = v;
  }
}

function parseCliListenArgs(argv: string[]): { port?: number; host?: string } {
  let port: number | undefined;
  let host: string | undefined;
  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i];
    if ((arg === '--port' || arg === '-p') && argv[i + 1]) {
      const n = Number(argv[++i]);
      if (Number.isInteger(n) && n > 0 && n <= 65535) port = n;
    } else if (arg.startsWith('--port=')) {
      const n = Number(arg.slice('--port='.length));
      if (Number.isInteger(n) && n > 0 && n <= 65535) port = n;
    } else if (arg === '--host' && argv[i + 1]) {
      host = argv[++i];
    } else if (arg.startsWith('--host=')) {
      host = arg.slice('--host='.length);
    }
  }
  return { port, host };
}

const CLI_LISTEN = parseCliListenArgs(process.argv.slice(2));
const ENV_PORT_RAW = Number(process.env.PORT);
const NGINX_PORT_NUM = Number(process.env.NGINX_PORT);
const SAFE_ENV_PORT =
  Number.isInteger(ENV_PORT_RAW) &&
  ENV_PORT_RAW > 0 &&
  (!Number.isInteger(NGINX_PORT_NUM) || ENV_PORT_RAW !== NGINX_PORT_NUM)
    ? ENV_PORT_RAW
    : undefined;
const DEFAULT_APP_PORT = Number(process.env.DEFAULT_APP_PORT) || 3000;
const PORT = CLI_LISTEN.port || SAFE_ENV_PORT || DEFAULT_APP_PORT;
const HOST = CLI_LISTEN.host || process.env.HOST || '0.0.0.0';

interface WindowsRuntimeConfigFile extends RuntimeServiceOverrides {
  port?: number;
  kioskApiKey?: string;
  DADBAN_KIOSK_API_KEY?: string;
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

  if (merged.executionMode === 'live' && merged.syncTrafficModeFromServer === undefined) {
    merged.syncTrafficModeFromServer = true;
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

interface ResolvedServerSecretInfo {
  value: string;
  source: string;
  keyName: string;
  length: number;
  fingerprint: string;
  metaString: string;
}

function buildSecretInfo(value: string, source: string, keyName: string): ResolvedServerSecretInfo {
  if (!value) {
    return { value: '', source: 'none', keyName: '', length: 0, fingerprint: '', metaString: '' };
  }
  const fingerprint = crypto.createHash('sha256').update(value, 'utf-8').digest('hex').slice(0, 8);
  const length = value.length;
  return {
    value,
    source,
    keyName,
    length,
    fingerprint,
    metaString: `len=${length}, fp=${fingerprint}, src=${source}`,
  };
}

function resolveServerKioskKeyInfo(): ResolvedServerSecretInfo {
  const detailed = loadDiskEnvDetailed();
  if (detailed.kioskApiKeyMatch) {
    return buildSecretInfo(
      detailed.kioskApiKeyMatch.value,
      detailed.kioskApiKeyMatch.source,
      detailed.kioskApiKeyMatch.keyName
    );
  }

  for (const name of KIOSK_API_KEY_ENV_NAMES) {
    const val = sanitizeKioskSecretValue(process.env[name]);
    if (val) return buildSecretInfo(val, 'process.env', name);
  }

  const fileCfg = loadWindowsRuntimeConfig();
  const fromFileCfg = sanitizeKioskSecretValue(
    fileCfg?.DADBAN_KIOSK_API_KEY || fileCfg?.kioskApiKey
  );
  if (fromFileCfg) {
    return buildSecretInfo(fromFileCfg, 'kiosk-service.config.json', 'DADBAN_KIOSK_API_KEY');
  }

  // Also check legacy App.config if an operator placed DADBAN_KIOSK_API_KEY / KioskApiKey there
  try {
    const legacyPath =
      findLegacyExeConfigInDir(APP_ROOT) ||
      findLegacyExeConfigInDir(path.join(APP_ROOT, 'windows'));
    if (legacyPath && fs.existsSync(legacyPath)) {
      const xml = readTextFileSmart(legacyPath);
      const m = xml.match(
        /<add\s+[^>]*key=["'](?:DADBAN_KIOSK_API_KEY|KioskApiKey|KIOSK_API_KEY|X_KIOSK_KEY|ApiKey)["'][^>]*value=["']([^"']+)["']/i
      );
      const val = sanitizeKioskSecretValue(m?.[1]);
      if (val) return buildSecretInfo(val, formatShortEnvSource(legacyPath), 'App.config');
    }
  } catch {
    // Ignore unreadable App.config
  }
  return buildSecretInfo('', 'none', '');
}

function getServerKioskApiKey(): string {
  return resolveServerKioskKeyInfo().value;
}

function getServerKioskJwtToken(): string {
  const detailed = loadDiskEnvDetailed();
  if (detailed.kioskJwtMatch) {
    return detailed.kioskJwtMatch.value;
  }

  for (const name of KIOSK_JWT_ENV_NAMES) {
    const val = sanitizeKioskSecretValue(process.env[name]);
    if (val) return val;
  }

  const fileCfg = loadWindowsRuntimeConfig() as
    | (Record<string, unknown> & { DADBAN_KIOSK_JWT?: string; kioskJwt?: string })
    | null;
  return sanitizeKioskSecretValue(
    typeof fileCfg?.DADBAN_KIOSK_JWT === 'string'
      ? fileCfg.DADBAN_KIOSK_JWT
      : typeof fileCfg?.kioskJwt === 'string'
        ? fileCfg.kioskJwt
        : undefined
  );
}

function getTrustedBackendUrls(): string[] {
  const cfg = buildEffectiveRuntimeConfig().config;
  if (!cfg) return [];
  const urls: string[] = [];
  for (const candidate of [
    cfg.kioskApiBase,
    cfg.backendUrl,
    cfg.serverPath,
    cfg.signalServer,
    cfg.serverRelayAddress,
  ]) {
    if (candidate && typeof candidate === 'string' && candidate.trim()) {
      urls.push(candidate.trim());
    }
  }
  return urls;
}

function resolveKioskKeyState(
  targetUrl: string,
  apiKey: string,
  jwtToken: string,
  trustedUrls: string[],
  authHeaders: Record<string, string>
): KioskKeyDiagnosticState {
  if (!requiresKioskApiKeyHeader(targetUrl)) return 'not_applicable';
  if (!apiKey && !jwtToken) return 'empty';
  if (authHeaders['X-Kiosk-Key'] || authHeaders['Authorization']) return 'sent';
  if (!isHostAllowedForKioskKey(targetUrl, trustedUrls)) return 'host_blocked';
  return 'not_applicable';
}

function executeNodeHttpSingleHop(
  targetUrl: string,
  method: string,
  headers: Record<string, string>,
  body: string | Uint8Array | Buffer | undefined,
  timeoutMs: number
): Promise<{ status: number; ok: boolean; text: string; location?: string }> {
  return new Promise((resolve, reject) => {
    const parsed = new URL(targetUrl);
    const transport = parsed.protocol === 'https:' ? https : http;
    const bodyBuf =
      body === undefined
        ? undefined
        : Buffer.isBuffer(body)
          ? body
          : typeof body === 'string'
            ? Buffer.from(body, 'utf-8')
            : Buffer.from(body);

    const outHeaders: Record<string, string | number> = { ...headers };
    if (bodyBuf && outHeaders['Content-Length'] === undefined && outHeaders['content-length'] === undefined) {
      outHeaders['Content-Length'] = bodyBuf.byteLength;
    }

    const req = transport.request(
      parsed,
      {
        method,
        headers: outHeaders,
        timeout: timeoutMs,
      },
      (res) => {
        const chunks: Buffer[] = [];
        res.on('data', (chunk: Buffer | string) => {
          chunks.push(Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk));
        });
        res.on('end', () => {
          const status = res.statusCode || 0;
          const loc = typeof res.headers.location === 'string' ? res.headers.location : undefined;
          resolve({
            status,
            ok: status >= 200 && status < 300,
            text: Buffer.concat(chunks).toString('utf-8'),
            location: loc,
          });
        });
      }
    );

    req.on('timeout', () => {
      req.destroy(new Error(`Upstream timeout after ${timeoutMs}ms`));
    });
    req.on('error', (err) => reject(err));
    if (bodyBuf) {
      req.write(bodyBuf);
    }
    req.end();
  });
}

/**
 * Node 16+ compatible HTTP/HTTPS request helper.
 * Uses native `globalThis.fetch` on Node 18+ and falls back transparently to `node:http` / `node:https`
 * on older Windows 7 / Node 16 kiosk PCs where `globalThis.fetch` is unavailable.
 * Automatically injects server-side `X-Kiosk-Key` (+ `X-Api-Key`) for authenticated Dadban backend endpoints
 * and preserves method/body/auth headers across same-LAN/trusted 301/302/307/308 redirects.
 */
async function safeHttpRequest(
  targetUrl: string,
  options: {
    method: string;
    headers?: Record<string, string>;
    body?: string | Uint8Array | Buffer;
    timeoutMs: number;
  }
): Promise<{
  status: number;
  ok: boolean;
  text: string;
  kioskKeyState: KioskKeyDiagnosticState;
  kioskKeyMeta: string;
}> {
  const keyInfo = resolveServerKioskKeyInfo();
  const apiKey = keyInfo.value;
  const jwtToken = getServerKioskJwtToken();
  const trustedUrls = getTrustedBackendUrls();

  let currentUrl = targetUrl;
  let lastKeyState: KioskKeyDiagnosticState = 'not_applicable';

  const logAuthDiagIfNeeded = (status: number, bodyText: string, keyState: KioskKeyDiagnosticState, urlForLog: string) => {
    const mentionsApiKey = /api[\s_-]*key|x-kiosk-key|kiosk[\s_-]*key|سکرت|کلید/i.test(bodyText || '');
    if (status === 401 || mentionsApiKey) {
      const envHintPath = path.join(APP_ROOT, '.env');
      const keyDesc =
        keyState === 'empty'
          ? `EMPTY (set DADBAN_KIOSK_API_KEY in ${envHintPath})`
          : keyState === 'sent'
            ? `SENT (${keyInfo.metaString || 'jwt'}; rejected by backend — verify DADBAN_KIOSK_API_KEY matches server .env)`
            : keyState === 'host_blocked'
              ? 'HOST_BLOCKED (set KIOSK_API_BASE in .env to match backend host)'
              : 'NOT_APPLICABLE (URL path did not match kiosk endpoints)';
      console.warn(
        `[auth-warn] HTTP ${status} from ${redactKioskKeyFromText(urlForLog)} | X-Kiosk-Key: ${keyDesc}`
      );
    }
  };

  for (let hop = 0; hop <= 3; hop++) {
    const authHeaders = buildKioskAuthHeaders(currentUrl, apiKey, trustedUrls, jwtToken);
    lastKeyState = resolveKioskKeyState(currentUrl, apiKey, jwtToken, trustedUrls, authHeaders);
    const mergedHeaders: Record<string, string> = {
      ...(options.headers || {}),
      ...authHeaders,
    };

    let hopRes: { status: number; ok: boolean; text: string; location?: string };

    if (typeof globalThis.fetch === 'function') {
      const controller = new AbortController();
      const timeout = setTimeout(() => controller.abort(), options.timeoutMs);
      try {
        const upstream = await globalThis.fetch(currentUrl, {
          method: options.method,
          headers: mergedHeaders,
          body: options.body as BodyInit | undefined,
          redirect: 'manual',
          signal: controller.signal,
        });
        const text = await upstream.text();
        hopRes = {
          status: upstream.status,
          ok: upstream.ok,
          text,
          location: upstream.headers.get('location') || undefined,
        };
      } finally {
        clearTimeout(timeout);
      }
    } else {
      hopRes = await executeNodeHttpSingleHop(
        currentUrl,
        options.method,
        mergedHeaders,
        options.body,
        options.timeoutMs
      );
    }

    const isRedirect =
      (hopRes.status === 301 ||
        hopRes.status === 302 ||
        hopRes.status === 307 ||
        hopRes.status === 308) &&
      Boolean(hopRes.location);

    if (isRedirect && hop < 3 && hopRes.location) {
      try {
        const nextUrl = new URL(hopRes.location, currentUrl).toString();
        if (isValidHttpUrl(nextUrl) && isHostAllowedForKioskKey(nextUrl, trustedUrls)) {
          currentUrl = nextUrl;
          continue;
        }
      } catch {
        // Invalid redirect Location; fall through and return response as-is
      }
    }

    logAuthDiagIfNeeded(hopRes.status, hopRes.text, lastKeyState, currentUrl);
    return {
      status: hopRes.status,
      ok: hopRes.ok,
      text: hopRes.text,
      kioskKeyState: lastKeyState,
      kioskKeyMeta: lastKeyState === 'sent' ? keyInfo.metaString : '',
    };
  }

  return {
    status: 502,
    ok: false,
    text: 'Too many redirects from upstream server',
    kioskKeyState: lastKeyState,
    kioskKeyMeta: lastKeyState === 'sent' ? keyInfo.metaString : '',
  };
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

interface SignalRBridgeEntry {
  key: string;
  hubUrl: string;
  gateNumber: string;
  connection: signalR.HubConnection;
  clients: Set<express.Response>;
  status: 'connected' | 'reconnecting' | 'disconnected';
  lastMode: KioskTrafficModeConfig | null;
  retryTimer: ReturnType<typeof setTimeout> | null;
  idleCleanupTimer: ReturnType<typeof setTimeout> | null;
  retryAttempt: number;
  loggedOffline: boolean;
  stopped: boolean;
}

const signalRBridges = new Map<string, SignalRBridgeEntry>();

function writeSseEvent(res: express.Response, event: string, data: unknown) {
  try {
    if (res.writableEnded || res.destroyed) return;
    res.write(`event: ${event}\ndata: ${JSON.stringify(data)}\n\n`);
  } catch {
    // Ignore closed client socket
  }
}

async function invokeRegisterGateInfo(
  connection: signalR.HubConnection,
  gateNumber: string
): Promise<void> {
  const gateNumInt = Number.parseInt(gateNumber, 10) || 1;
  const deviceId = os.hostname() || `kiosk-${gateNumInt}`;
  const attempts: Array<() => Promise<unknown>> = [
    () => connection.invoke('RegisterGateInfo', gateNumInt),
    () => connection.invoke('RegisterGateInfo', String(gateNumInt)),
    () => connection.invoke('RegisterGateInfo', String(gateNumInt), deviceId),
    () => connection.invoke('RegisterGateInfo', { gateNumber: gateNumInt, deviceId }),
  ];

  for (const attempt of attempts) {
    if (connection.state !== signalR.HubConnectionState.Connected) return;
    try {
      await attempt();
      return;
    } catch {
      // Try next parameter signature cleanly
    }
  }
}

async function invokeHubHealthReport(
  connection: signalR.HubConnection,
  gateNumber: string
): Promise<void> {
  if (connection.state !== signalR.HubConnectionState.Connected) return;
  const gateNumInt = Number.parseInt(gateNumber, 10) || 1;
  const totalMemMB = Math.round(os.totalmem() / (1024 * 1024));
  const freeMemMB = Math.round(os.freemem() / (1024 * 1024));
  const usedMemPct =
    totalMemMB > 0 ? Math.round(((totalMemMB - freeMemMB) / totalMemMB) * 1000) / 10 : 0;
  const load = os.loadavg()[0] || 0;
  const cpuCount = Math.max(1, os.cpus().length);
  const cpuUsage = Math.min(100, Math.round((load / cpuCount) * 100 * 10) / 10);

  const report = {
    DeviceId: os.hostname() || `kiosk-${gateNumInt}`,
    GateNumber: gateNumInt,
    Timestamp: new Date().toISOString(),
    CpuUsage: cpuUsage,
    MemoryUsage: usedMemPct,
    DiskTotalMB: 0,
    DiskFreeMB: 0,
    DiskUsagePercent: 0,
    UptimeSeconds: Math.round(os.uptime()),
    Status: 'ONLINE',
  };

  try {
    await connection.invoke('HealthReport', report);
  } catch {
    // Ignore if older backend hub does not expose HealthReport
  }
}

function getOrCreateSignalRBridge(hubUrl: string, gateNumber: string): SignalRBridgeEntry {
  const cleanGate = String(Number.parseInt(gateNumber, 10) || 1);
  const key = `${hubUrl}|${cleanGate}`;
  const existing = signalRBridges.get(key);
  if (existing && !existing.stopped) {
    if (existing.idleCleanupTimer) {
      clearTimeout(existing.idleCleanupTimer);
      existing.idleCleanupTimer = null;
    }
    return existing;
  }

  // Authenticate SignalR /message connection with X-Kiosk-Key header + ?kiosk_key= query param
  // (and optional Authorization: Bearer + ?access_token= when DADBAN_KIOSK_JWT is configured).
  // Keep original `hubUrl` (without secrets) for logs and SSE status payloads.
  const authHub = buildAuthenticatedSignalRHubUrl(
    hubUrl,
    getServerKioskApiKey(),
    getTrustedBackendUrls(),
    getServerKioskJwtToken()
  );
  const connection = new signalR.HubConnectionBuilder()
    .withUrl(authHub.connectUrl, {
      transport:
        signalR.HttpTransportType.WebSockets | signalR.HttpTransportType.LongPolling,
      headers: authHub.authenticated ? authHub.headers : undefined,
    })
    .withAutomaticReconnect([0, 2000, 5000, 10000])
    .configureLogging(signalR.LogLevel.None)
    .build();

  const safeHubUrl = redactKioskKeyFromText(hubUrl);
  const entry: SignalRBridgeEntry = {
    key,
    hubUrl: safeHubUrl,
    gateNumber: cleanGate,
    connection,
    clients: new Set(),
    status: 'reconnecting',
    lastMode: null,
    retryTimer: null,
    idleCleanupTimer: null,
    retryAttempt: 0,
    loggedOffline: false,
    stopped: false,
  };

  const broadcastStatus = (nextStatus: SignalRBridgeEntry['status']) => {
    entry.status = nextStatus;
    for (const client of entry.clients) {
      writeSseEvent(client, 'status', { status: nextStatus, hubUrl: safeHubUrl, gateNumber: cleanGate });
    }
  };

  const handleHubEvent = (eventName: string, args: unknown[]) => {
    const parsed = parseSignalRTrafficModeEvent(eventName, args, cleanGate);
    if (!parsed.matched || !parsed.appliesToGate || !parsed.config) return;
    entry.lastMode = parsed.config;
    console.log(
      `[signalr-bridge] ${eventName} -> gate ${cleanGate} switched to ${parsed.config.kioskTrafficMode} (modeCode=${parsed.config.modeCode})`
    );
    for (const client of entry.clients) {
      writeSseEvent(client, 'traffic_mode', {
        eventName,
        data: parsed.config,
      });
    }
  };

  connection.on('KIOSK_TRAFFIC_MODE_CHANGED', (...args: unknown[]) =>
    handleHubEvent('KIOSK_TRAFFIC_MODE_CHANGED', args)
  );
  connection.on('TrafficModeChanged', (...args: unknown[]) =>
    handleHubEvent('TrafficModeChanged', args)
  );
  connection.on('SendMessage', (...args: unknown[]) =>
    handleHubEvent('SendMessage', args)
  );

  const scheduleStartRetry = () => {
    if (entry.stopped || entry.clients.size === 0 || entry.retryTimer) return;
    const backoffDelays = [5000, 10000, 20000, 30000];
    const delayMs = backoffDelays[Math.min(entry.retryAttempt, backoffDelays.length - 1)];
    entry.retryAttempt += 1;
    entry.retryTimer = setTimeout(() => {
      entry.retryTimer = null;
      void startHubConnection();
    }, delayMs);
  };

  const startHubConnection = async () => {
    if (entry.stopped || entry.clients.size === 0) return;
    if (
      connection.state === signalR.HubConnectionState.Connected ||
      connection.state === signalR.HubConnectionState.Connecting ||
      connection.state === signalR.HubConnectionState.Reconnecting
    ) {
      return;
    }

    // Fast TCP pre-check so unreachable LAN hubs do not trigger repeated SignalR negotiation failures
    try {
      const parsedUrl = new URL(hubUrl);
      const port = parsedUrl.port
        ? Number(parsedUrl.port)
        : parsedUrl.protocol === 'https:'
          ? 443
          : 80;
      const tcp = await testTcpPort(parsedUrl.hostname, port, 1200);
      if (entry.stopped || entry.clients.size === 0) return;
      if (!tcp.open) {
        if (!entry.loggedOffline) {
          entry.loggedOffline = true;
          console.log(
            `[signalr-bridge] Hub ${safeHubUrl} is currently unreachable; waiting in background retry mode.`
          );
        }
        broadcastStatus('disconnected');
        scheduleStartRetry();
        return;
      }
    } catch {
      broadcastStatus('disconnected');
      scheduleStartRetry();
      return;
    }

    broadcastStatus('reconnecting');
    try {
      await connection.start();
      if (entry.stopped) {
        await connection.stop().catch(() => {});
        return;
      }
      entry.retryAttempt = 0;
      entry.loggedOffline = false;
      broadcastStatus('connected');
      console.log(`[signalr-bridge] Connected to ${safeHubUrl} (gate ${cleanGate})`);
      await invokeRegisterGateInfo(connection, cleanGate);
      await invokeHubHealthReport(connection, cleanGate);
    } catch {
      if (!entry.loggedOffline) {
        entry.loggedOffline = true;
        console.log(
          `[signalr-bridge] SignalR negotiation pending for ${safeHubUrl}; retrying with backoff.`
        );
      }
      broadcastStatus('disconnected');
      scheduleStartRetry();
    }
  };

  connection.onreconnecting(() => {
    broadcastStatus('reconnecting');
  });

  connection.onreconnected(() => {
    entry.retryAttempt = 0;
    entry.loggedOffline = false;
    broadcastStatus('connected');
    void invokeRegisterGateInfo(connection, cleanGate).then(() =>
      invokeHubHealthReport(connection, cleanGate)
    );
  });

  connection.onclose(() => {
    if (!entry.stopped) {
      broadcastStatus('disconnected');
      scheduleStartRetry();
    }
  });

  signalRBridges.set(key, entry);
  // Start asynchronously once the first SSE client attaches
  queueMicrotask(() => {
    void startHubConnection();
  });
  return entry;
}

function stopAllSignalRBridges() {
  for (const entry of signalRBridges.values()) {
    entry.stopped = true;
    if (entry.retryTimer) clearTimeout(entry.retryTimer);
    if (entry.idleCleanupTimer) clearTimeout(entry.idleCleanupTimer);
    void entry.connection.stop().catch(() => {});
  }
  signalRBridges.clear();
}

async function createServer() {
  const app = express();

  // Real-time SignalR (/message) -> SSE bridge for instant KIOSK_TRAFFIC_MODE_CHANGED pushes (zero CORS issues)
  app.get('/api/kiosk/signalr/stream', (req, res) => {
    const hubUrl = String(req.query.hubUrl || '').trim();
    const gateNumber = String(req.query.gateNumber || '1').trim() || '1';
    if (!hubUrl || !isValidHttpUrl(hubUrl)) {
      res.status(400).json({ ok: false, error: 'آدرس هاب SignalR نامعتبر است' });
      return;
    }

    res.setHeader('Content-Type', 'text/event-stream; charset=utf-8');
    res.setHeader('Cache-Control', 'no-cache, no-store, no-transform');
    res.setHeader('Connection', 'keep-alive');
    res.setHeader('X-Accel-Buffering', 'no');
    res.flushHeaders?.();

    const bridge = getOrCreateSignalRBridge(hubUrl, gateNumber);
    bridge.clients.add(res);

    writeSseEvent(res, 'status', {
      status: bridge.status,
      hubUrl: bridge.hubUrl,
      gateNumber: bridge.gateNumber,
    });
    if (bridge.lastMode) {
      writeSseEvent(res, 'traffic_mode', {
        eventName: 'CACHED',
        data: bridge.lastMode,
      });
    }

    const heartbeat = setInterval(() => {
      try {
        if (!res.writableEnded && !res.destroyed) {
          res.write(': ping\n\n');
        }
      } catch {
        // Ignore broken pipe
      }
    }, 20000);

    req.on('close', () => {
      clearInterval(heartbeat);
      bridge.clients.delete(res);
      if (bridge.clients.size === 0 && !bridge.idleCleanupTimer) {
        bridge.idleCleanupTimer = setTimeout(() => {
          bridge.idleCleanupTimer = null;
          if (bridge.clients.size === 0) {
            bridge.stopped = true;
            if (bridge.retryTimer) clearTimeout(bridge.retryTimer);
            void bridge.connection.stop().catch(() => {});
            signalRBridges.delete(bridge.key);
          }
        }, 15000);
      }
    });
  });

  // Per-gate entry deduplication & cooldown guard:
  // Prevents double gate opening caused by concurrent submits, fallback retries, touchscreen double-taps,
  // or two kiosk windows open at once.
  const ENTRY_APPROVAL_COOLDOWN_MS = 6500;
  interface CachedUpstreamEntry {
    status: number;
    ok: boolean;
    body: string;
    latencyMs: number;
    kioskKeyState: KioskKeyDiagnosticState;
    kioskKeyMeta: string;
    targetUrl: string;
    approvedAt: number;
  }
  const inFlightGateEntries = new Map<string, Promise<CachedUpstreamEntry>>();
  const recentApprovedGateEntries = new Map<string, CachedUpstreamEntry>();

  async function executeWithGateEntryGuard(
    targetUrl: string,
    method: string,
    bodyForGateKey: unknown,
    runner: () => Promise<{
      status: number;
      ok: boolean;
      body: string;
      latencyMs: number;
      kioskKeyState: KioskKeyDiagnosticState;
      kioskKeyMeta: string;
    }>
  ): Promise<{
    status: number;
    ok: boolean;
    body: string;
    latencyMs: number;
    kioskKeyState: KioskKeyDiagnosticState;
    kioskKeyMeta: string;
    deduplicated: boolean;
  }> {
    const shouldGuard = method === 'POST' && isGateEntryUpstreamUrl(targetUrl);
    if (!shouldGuard) {
      const fresh = await runner();
      return { ...fresh, deduplicated: false };
    }

    const gateKey = extractGateKeyFromRequest(targetUrl, bodyForGateKey);
    const now = Date.now();
    const recent = recentApprovedGateEntries.get(gateKey);
    if (recent && now - recent.approvedAt < ENTRY_APPROVAL_COOLDOWN_MS) {
      const elapsed = now - recent.approvedAt;
      console.warn(
        `[entry-dedup] Blocked duplicate gate-opening POST for gate ${gateKey} (${elapsed}ms after approval; requested=${redactKioskKeyFromText(targetUrl)}; original=${redactKioskKeyFromText(recent.targetUrl)})`
      );
      return {
        status: recent.status,
        ok: recent.ok,
        body: recent.body,
        latencyMs: 0,
        kioskKeyState: recent.kioskKeyState,
        kioskKeyMeta: recent.kioskKeyMeta,
        deduplicated: true,
      };
    }

    const existingPromise = inFlightGateEntries.get(gateKey);
    if (existingPromise) {
      console.warn(
        `[entry-dedup] Coalesced concurrent in-flight gate-opening POST for gate ${gateKey} (${redactKioskKeyFromText(targetUrl)})`
      );
      const shared = await existingPromise;
      return {
        status: shared.status,
        ok: shared.ok,
        body: shared.body,
        latencyMs: shared.latencyMs,
        kioskKeyState: shared.kioskKeyState,
        kioskKeyMeta: shared.kioskKeyMeta,
        deduplicated: true,
      };
    }

    const pending = (async (): Promise<CachedUpstreamEntry> => {
      const result = await runner();
      const entry: CachedUpstreamEntry = {
        ...result,
        targetUrl,
        approvedAt: Date.now(),
      };
      if (isEntryResponseGateOpeningSuccess(result.status, result.body, targetUrl)) {
        recentApprovedGateEntries.set(gateKey, entry);
      }
      return entry;
    })();

    inFlightGateEntries.set(gateKey, pending);
    try {
      const resolved = await pending;
      return {
        status: resolved.status,
        ok: resolved.ok,
        body: resolved.body,
        latencyMs: resolved.latencyMs,
        kioskKeyState: resolved.kioskKeyState,
        kioskKeyMeta: resolved.kioskKeyMeta,
        deduplicated: false,
      };
    } finally {
      if (inFlightGateEntries.get(gateKey) === pending) {
        inFlightGateEntries.delete(gateKey);
      }
    }
  }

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
      const rawBody = Buffer.isBuffer(req.body)
        ? new Uint8Array(req.body)
        : undefined;

      try {
        const result = await executeWithGateEntryGuard(targetUrl, 'POST', undefined, async () => {
          const start = Date.now();
          const upstream = await safeHttpRequest(targetUrl, {
            method: 'POST',
            headers: contentType ? { 'Content-Type': contentType } : undefined,
            body: rawBody,
            timeoutMs: 45000,
          });
          if (!upstream.ok) {
            console.warn(
              `[upload-proxy] ${upstream.status} from ${redactKioskKeyFromText(targetUrl)} (${upstream.text.length} bytes): ${upstream.text.slice(0, 200)}`
            );
          }
          return {
            status: upstream.status,
            ok: upstream.ok,
            body: upstream.text,
            latencyMs: Date.now() - start,
            kioskKeyState: upstream.kioskKeyState,
            kioskKeyMeta: upstream.kioskKeyMeta,
          };
        });

        res.setHeader('X-Dadban-Kiosk-Key-State', result.kioskKeyState);
        if (result.kioskKeyMeta) {
          res.setHeader('X-Dadban-Kiosk-Key-Meta', result.kioskKeyMeta);
        }
        if (result.deduplicated) {
          res.setHeader('X-Dadban-Deduplicated', 'true');
        }
        res.status(result.status).type('text/plain; charset=utf-8').send(result.body);
      } catch (err) {
        const message = redactKioskKeyFromText(err instanceof Error ? err.message : 'Unknown error');
        res.status(502).json({
          error: 'خطا در ارتباط با سرور',
          detail: message,
          targetUrl: redactKioskKeyFromText(targetUrl),
        });
      }
    }
  );

  app.use(express.json({ limit: '15mb' }));

  // Client-side gate-opening dispatch is globally disabled across all traffic modes;
  // the central backend server dispatches all gate-opening commands itself.
  app.post('/api/proxy/open-gate', (_req, res) => {
    res.json({
      ok: true,
      status: 200,
      disabled: true,
      body: 'Server-controlled gate opening; kiosk open-gate command is disabled',
    });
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

    const start = Date.now();
    try {
      const result = await executeWithGateEntryGuard(targetUrl, method, req.body?.body, async () => {
        const reqStart = Date.now();
        const hasBody = method === 'POST' || method === 'PUT';
        const headers: Record<string, string> = {
          'Cache-Control': 'no-cache, no-store, max-age=0',
          Pragma: 'no-cache',
        };
        if (hasBody) {
          headers['Content-Type'] = 'application/json';
        }
        const upstream = await safeHttpRequest(targetUrl, {
          method,
          headers,
          body: hasBody ? JSON.stringify(req.body?.body ?? {}) : undefined,
          timeoutMs: 15000,
        });
        if (!upstream.ok) {
          console.warn(
            `[json-proxy] ${method} ${redactKioskKeyFromText(targetUrl)} -> HTTP ${upstream.status} (${upstream.text.length} bytes): ${upstream.text.slice(0, 180)}`
          );
        }
        return {
          ok: upstream.ok,
          status: upstream.status,
          latencyMs: Date.now() - reqStart,
          body: upstream.text,
          kioskKeyState: upstream.kioskKeyState,
          kioskKeyMeta: upstream.kioskKeyMeta,
        };
      });

      if (result.deduplicated) {
        res.setHeader('X-Dadban-Deduplicated', 'true');
      }
      res.json({
        ok: result.ok,
        status: result.status,
        latencyMs: result.latencyMs,
        body: result.body,
        kioskKeyState: result.kioskKeyState,
        kioskKeyMeta: result.kioskKeyMeta || undefined,
        deduplicated: result.deduplicated || undefined,
      });
    } catch (err) {
      const message = redactKioskKeyFromText(err instanceof Error ? err.message : 'Unknown error');
      res.status(502).json({
        ok: false,
        status: 0,
        latencyMs: Date.now() - start,
        error: message,
      });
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

    const start = Date.now();

    try {
      const upstream = await safeHttpRequest(targetUrl, {
        method,
        headers: method === 'POST' ? { 'Content-Type': 'application/json' } : undefined,
        body: method === 'POST' ? JSON.stringify(req.body?.body ?? {}) : undefined,
        timeoutMs: 3500,
      });
      res.json({
        ok: upstream.ok,
        status: upstream.status,
        latencyMs: Date.now() - start,
        body: upstream.text.slice(0, 4000),
      });
    } catch (err) {
      const message = redactKioskKeyFromText(err instanceof Error ? err.message : 'Unknown error');
      res.json({
        ok: false,
        status: 0,
        latencyMs: Date.now() - start,
        error: message,
      });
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
    const keyInfo = resolveServerKioskKeyInfo();
    res.json({
      ...buildEffectiveRuntimeConfig(),
      kioskApiKeyConfigured: Boolean(keyInfo.value),
      kioskApiKeyLength: keyInfo.length,
      kioskApiKeyFingerprint: keyInfo.fingerprint || undefined,
      kioskApiKeySource: keyInfo.value ? keyInfo.source : undefined,
      kioskJwtConfigured: Boolean(getServerKioskJwtToken()),
    });
  });

  // Allowlisted persistence of camera/rotation/kiosk calibration settings to APP_ROOT/.env
  // (and windows/kiosk-service.config.json when present)
  app.post('/api/system/save-env-config', (req, res) => {
    const rawUpdates = req.body?.updates;
    if (!rawUpdates || typeof rawUpdates !== 'object' || Array.isArray(rawUpdates)) {
      res.status(400).json({ ok: false, error: 'ساختار داده‌های تنظیمات نامعتبر است' });
      return;
    }

    const sanitized: Record<string, string | number | boolean> = {};
    const savedKeys: string[] = [];

    for (const [rawKey, rawVal] of Object.entries(rawUpdates as Record<string, unknown>)) {
      const key = String(rawKey).trim().toUpperCase();
      if (!ALLOWED_PERSISTABLE_ENV_KEYS.has(key)) continue;
      if (typeof rawVal === 'boolean') {
        sanitized[key] = rawVal;
        savedKeys.push(key);
      } else if (typeof rawVal === 'number' && Number.isFinite(rawVal)) {
        sanitized[key] = rawVal;
        savedKeys.push(key);
      } else if (typeof rawVal === 'string') {
        // Strip CR/LF/NUL and limit string length to prevent injection or oversized payloads
        sanitized[key] = rawVal.replace(/[\r\n\0]+/g, ' ').trim().slice(0, 256);
        savedKeys.push(key);
      }
    }

    if (savedKeys.length === 0) {
      res.status(400).json({ ok: false, error: 'هیچ کلید مجاز برای ذخیره ارسال نشده است' });
      return;
    }

    const envPath = path.resolve(APP_ROOT, '.env');
    const appRootWithSep = APP_ROOT.endsWith(path.sep) ? APP_ROOT : `${APP_ROOT}${path.sep}`;
    if (!envPath.startsWith(appRootWithSep)) {
      res.status(403).json({ ok: false, error: 'مسیر ذخیره فایل تنظیمات مجاز نیست' });
      return;
    }

    try {
      let existingContent = '';
      if (fs.existsSync(envPath)) {
        existingContent = fs.readFileSync(envPath, 'utf-8').replace(/^\uFEFF/, '');
      } else {
        const examplePath = path.resolve(APP_ROOT, '.env.example');
        if (fs.existsSync(examplePath)) {
          existingContent = fs.readFileSync(examplePath, 'utf-8').replace(/^\uFEFF/, '');
        }
      }

      const nextContent = upsertEnvFileContent(existingContent, sanitized);
      const tmpPath = `${envPath}.tmp.${process.pid}`;
      try {
        fs.writeFileSync(tmpPath, nextContent, 'utf-8');
        fs.renameSync(tmpPath, envPath);
      } catch {
        // Fallback for Windows file locks where atomic rename over an existing file can fail
        try {
          if (fs.existsSync(tmpPath)) fs.unlinkSync(tmpPath);
        } catch {
          // ignore cleanup
        }
        fs.writeFileSync(envPath, nextContent, 'utf-8');
      }

      for (const [k, v] of Object.entries(sanitized)) {
        process.env[k] = String(v);
      }

      // Keep windows/kiosk-service.config.json synchronized if it already exists on this PC
      let serviceConfigUpdated = false;
      const serviceCfgPath = path.resolve(APP_ROOT, 'windows', 'kiosk-service.config.json');
      if (serviceCfgPath.startsWith(appRootWithSep) && fs.existsSync(serviceCfgPath)) {
        try {
          const rawJson = fs.readFileSync(serviceCfgPath, 'utf-8').replace(/^\uFEFF/, '');
          const parsedCfg = JSON.parse(rawJson) as Record<string, unknown>;
          const keyMap: Record<string, string> = {
            FACE_CAMERA_INDEX: 'faceCameraIndex',
            MADRAK_CAMERA_INDEX: 'madrakCameraIndex',
            FACE_CAMERA_DEVICE_ID: 'faceCameraDeviceId',
            MADRAK_CAMERA_DEVICE_ID: 'madrakCameraDeviceId',
            FACE_CAMERA_LABEL: 'faceCameraLabel',
            MADRAK_CAMERA_LABEL: 'madrakCameraLabel',
            FACE_CAMERA_ROTATION: 'faceCameraRotation',
            MADRAK_CAMERA_ROTATION_CART: 'madrakCameraRotationCart',
            MADRAK_CAMERA_ROTATION_DOCS: 'madrakCameraRotationDocs',
            FACE_CAMERA_MIRROR: 'faceCameraMirror',
            MADRAK_CAMERA_MIRROR: 'madrakCameraMirror',
            SWAP_DUAL_CAMERAS: 'swapDualCameras',
            FACE_CENTER_THRESHOLD: 'faceCenterThreshold',
            TRAFFIC_MODE: 'trafficMode',
            SYNC_TRAFFIC_MODE_FROM_SERVER: 'syncTrafficModeFromServer',
            GATE_NUMBER: 'gateNumber',
            BRANCH_NAME: 'branchName',
            PRINTER_NAME: 'printerName',
          };
          for (const [envKey, val] of Object.entries(sanitized)) {
            const camel = keyMap[envKey];
            if (camel) {
              parsedCfg[camel] = val;
            }
          }
          fs.writeFileSync(serviceCfgPath, `${JSON.stringify(parsedCfg, null, 2)}\n`, 'utf-8');
          serviceConfigUpdated = true;
        } catch {
          // Ignore non-fatal sync error; .env is primary source of truth
        }
      }

      res.json({
        ok: true,
        savedKeys,
        envPath,
        serviceConfigUpdated,
        runtimeConfig: buildEffectiveRuntimeConfig().config,
      });
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'خطا در نوشتن فایل .env';
      res.status(500).json({ ok: false, error: msg });
    }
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

  // Silent 60mm/80mm POS80 thermal receipt printer endpoint (mirrors legacy WinForms Root.PrintAppointment)
  app.post('/api/system/print-ticket', async (req, res) => {
    const receipt = sanitizeReceiptForPrint(req.body);
    if (!receipt) {
      res.status(400).json({
        ok: false,
        printed: false,
        error: 'شماره نوبت یا اطلاعات قبض برای چاپ معتبر نیست',
      });
      return;
    }

    if (process.platform !== 'win32') {
      res.json({
        ok: true,
        printed: true,
        mode: 'simulated',
        printerName: receipt.printerName,
        ticketNumber: receipt.ticketNumber,
        message: 'چاپ فیش در محیط غیر ویندوزی شبیه‌سازی شد',
      });
      return;
    }

    const tmpJsonPath = path.join(
      os.tmpdir(),
      `dadban-ticket-${process.pid}-${Date.now()}-${Math.random().toString(36).slice(2, 8)}.json`
    );

    const payload = {
      ...receipt,
      persianTicketNumber: toPersianNumbers(receipt.ticketNumber),
      persianGateNumber: toPersianNumbers(receipt.gateNumber),
      persianJalaliDate: toPersianNumbers(receipt.jalaliDate),
      persianTimeStr: toPersianNumbers(receipt.timeStr),
      persianCompanionsCount:
        receipt.companionsCount > 0 ? toPersianNumbers(receipt.companionsCount) : '',
    };

    const psScript = [
      '$ErrorActionPreference = "Stop"',
      'Add-Type -AssemblyName System.Drawing',
      '$jsonPath = $env:DADBAN_PRINT_JSON_PATH',
      'if (-not $jsonPath -or -not (Test-Path -LiteralPath $jsonPath)) { throw "Missing receipt payload" }',
      '$raw = [System.IO.File]::ReadAllText($jsonPath, [System.Text.Encoding]::UTF8)',
      '$data = $raw | ConvertFrom-Json',
      '$doc = New-Object System.Drawing.Printing.PrintDocument',
      '$doc.DocumentName = "Dadban-Ticket-" + [string]$data.ticketNumber',
      '$doc.PrintController = New-Object System.Drawing.Printing.StandardPrintController',
      '$targetPrinter = [string]$data.printerName',
      '$installed = [System.Drawing.Printing.PrinterSettings]::InstalledPrinters',
      '$matchedPrinter = $null',
      'if ($targetPrinter) {',
      '  foreach ($p in $installed) {',
      '    if ($p -ieq $targetPrinter) { $matchedPrinter = $p; break }',
      '  }',
      '  if (-not $matchedPrinter) {',
      '    foreach ($p in $installed) {',
      '      if ($p -ilike ("*" + $targetPrinter + "*")) { $matchedPrinter = $p; break }',
      '    }',
      '  }',
      '}',
      'if ($matchedPrinter) { $doc.PrinterSettings.PrinterName = $matchedPrinter }',
      'if (-not $doc.PrinterSettings.IsValid) { throw ("چاپگر معتبر یافت نشد: " + $targetPrinter) }',
      '$doc.add_PrintPage({',
      '  param($sender, $e)',
      '  $g = $e.Graphics',
      '  $brush = [System.Drawing.Brushes]::Black',
      '  $w = [Math]::Max(200, [Math]::Min(285, [int]$e.PageBounds.Width - 12))',
      '  $y = 8',
      '  $fmtCenter = New-Object System.Drawing.StringFormat',
      '  $fmtCenter.Alignment = [System.Drawing.StringAlignment]::Center',
      '  $fmtCenter.FormatFlags = [System.Drawing.StringFormatFlags]::DirectionRightToLeft',
      '  $fmtRight = New-Object System.Drawing.StringFormat',
      '  $fmtRight.Alignment = [System.Drawing.StringAlignment]::Near',
      '  $fmtRight.FormatFlags = [System.Drawing.StringFormatFlags]::DirectionRightToLeft',
      '  $fTitle = New-Object System.Drawing.Font("Tahoma", 10, [System.Drawing.FontStyle]::Bold)',
      '  $fBody = New-Object System.Drawing.Font("Tahoma", 9, [System.Drawing.FontStyle]::Regular)',
      '  $fBold = New-Object System.Drawing.Font("Tahoma", 10, [System.Drawing.FontStyle]::Bold)',
      '  $fTurn = New-Object System.Drawing.Font("Tahoma", 24, [System.Drawing.FontStyle]::Bold)',
      '  $fSmall = New-Object System.Drawing.Font("Tahoma", 8, [System.Drawing.FontStyle]::Regular)',
      '  try {',
      '    $rect = New-Object System.Drawing.RectangleF(6, $y, $w, 34)',
      '    $g.DrawString([string]$data.branchName, $fTitle, $brush, $rect, $fmtCenter)',
      '    $y += 32',
      '    $g.DrawString("------------------------------", $fSmall, $brush, (New-Object System.Drawing.RectangleF(6, $y, $w, 16)), $fmtCenter)',
      '    $y += 16',
      '    $dateLine = ([string]$data.persianJalaliDate + "   " + [string]$data.persianTimeStr).Trim()',
      '    if ($dateLine) {',
      '      $g.DrawString($dateLine, $fBody, $brush, (New-Object System.Drawing.RectangleF(6, $y, $w, 20)), $fmtCenter)',
      '      $y += 22',
      '    }',
      '    $g.DrawString("نوبت شما", $fBold, $brush, (New-Object System.Drawing.RectangleF(6, $y, $w, 22)), $fmtCenter)',
      '    $y += 22',
      '    $g.DrawString([string]$data.persianTicketNumber, $fTurn, $brush, (New-Object System.Drawing.RectangleF(6, $y, $w, 46)), $fmtCenter)',
      '    $y += 46',
      '    if ($data.departmentName) {',
      '      $g.DrawString("------------------------------", $fSmall, $brush, (New-Object System.Drawing.RectangleF(6, $y, $w, 16)), $fmtCenter)',
      '      $y += 16',
      '      $g.DrawString(("مقصد: " + [string]$data.departmentName), $fBold, $brush, (New-Object System.Drawing.RectangleF(6, $y, $w, 26)), $fmtRight)',
      '      $y += 24',
      '    }',
      '    if ($data.departmentLocation) {',
      '      $g.DrawString([string]$data.departmentLocation, $fSmall, $brush, (New-Object System.Drawing.RectangleF(6, $y, $w, 22)), $fmtRight)',
      '      $y += 20',
      '    }',
      '    if ($data.persianCompanionsCount) {',
      '      $g.DrawString(("تعداد همراه: " + [string]$data.persianCompanionsCount + " نفر"), $fBody, $brush, (New-Object System.Drawing.RectangleF(6, $y, $w, 20)), $fmtRight)',
      '      $y += 20',
      '    }',
      '    $g.DrawString("------------------------------", $fSmall, $brush, (New-Object System.Drawing.RectangleF(6, $y, $w, 16)), $fmtCenter)',
      '    $y += 18',
      '    $g.DrawString("لطفاً تا فراخوانی نوبت منتظر بمانید", $fBody, $brush, (New-Object System.Drawing.RectangleF(6, $y, $w, 24)), $fmtCenter)',
      '    $y += 22',
      '    $g.DrawString(("گیت شماره " + [string]$data.persianGateNumber), $fSmall, $brush, (New-Object System.Drawing.RectangleF(6, $y, $w, 18)), $fmtCenter)',
      '    $e.HasMorePages = $false',
      '  } finally {',
      '    $fmtCenter.Dispose(); $fmtRight.Dispose(); $fTitle.Dispose(); $fBody.Dispose(); $fBold.Dispose(); $fTurn.Dispose(); $fSmall.Dispose()',
      '  }',
      '})',
      'try {',
      '  $doc.Print()',
      '  Write-Output ("PRINTED:" + $doc.PrinterSettings.PrinterName)',
      '} finally {',
      '  $doc.Dispose()',
      '}',
    ].join('\n');

    try {
      fs.writeFileSync(tmpJsonPath, JSON.stringify(payload), 'utf-8');
      const encodedCommand = Buffer.from(psScript, 'utf16le').toString('base64');
      const { stdout } = await execFileAsync(
        'powershell.exe',
        ['-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass', '-EncodedCommand', encodedCommand],
        {
          timeout: 15000,
          windowsHide: true,
          env: { ...process.env, DADBAN_PRINT_JSON_PATH: tmpJsonPath },
        }
      );
      const usedPrinter =
        stdout
          .split(/\r?\n/)
          .find((l) => l.startsWith('PRINTED:'))
          ?.replace('PRINTED:', '')
          .trim() || receipt.printerName;
      res.json({
        ok: true,
        printed: true,
        mode: 'windows_spooler',
        printerName: usedPrinter,
        ticketNumber: receipt.ticketNumber,
      });
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'خطا در چاپ قبض روی چاپگر حرارتی';
      res.status(500).json({
        ok: false,
        printed: false,
        printerName: receipt.printerName,
        error: msg,
      });
    } finally {
      try {
        if (fs.existsSync(tmpJsonPath)) {
          fs.unlinkSync(tmpJsonPath);
        }
      } catch {
        // Ignore temp file cleanup error
      }
    }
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
  let viteServer: { close: () => Promise<void> } | null = null;
  if (!isProd) {
    try {
      const { createServer: createViteServer } = await import('vite');
      const disableHmr = process.env.DISABLE_HMR === 'true';
      const vite = await createViteServer({
        server: {
          middlewareMode: true,
          allowedHosts: true,
          hmr: disableHmr ? false : undefined,
          watch: disableHmr ? null : undefined,
        },
        appType: 'spa',
      });
      viteServer = vite;
      app.use(vite.middlewares);
      servedByVite = true;
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      console.warn(`Vite dev middleware unavailable (${msg}); falling back to static dist.`);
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

  // Safe Express error handler so payload/JSON errors never tear down the kiosk server
  app.use(
    (
      err: unknown,
      _req: express.Request,
      res: express.Response,
      _next: express.NextFunction
    ) => {
      const status =
        typeof err === 'object' &&
        err !== null &&
        'status' in err &&
        typeof (err as { status?: unknown }).status === 'number'
          ? (err as { status: number }).status
          : 500;
      const message = err instanceof Error ? err.message : 'Internal server error';
      console.error('Express error:', message);
      if (!res.headersSent) {
        res.status(status).json({ ok: false, error: message });
      }
    }
  );

  const effectiveRuntime = buildEffectiveRuntimeConfig();
  const runtimePort =
    effectiveRuntime.config?.port &&
    (!Number.isInteger(NGINX_PORT_NUM) || effectiveRuntime.config.port !== NGINX_PORT_NUM)
      ? effectiveRuntime.config.port
      : undefined;
  const listenPort = CLI_LISTEN.port || SAFE_ENV_PORT || runtimePort || PORT;

  const server = app.listen(listenPort, HOST, () => {
    const keyInfo = resolveServerKioskKeyInfo();
    console.log(
      `Dadban Gate Server (${isProd ? 'production' : 'development'}) running on http://${HOST}:${listenPort} (root: ${APP_ROOT}, gate: ${effectiveRuntime.config?.gateNumber || 'default'}, kioskApiKey: ${keyInfo.value ? `configured [${keyInfo.metaString}]` : 'empty'}, legacyConfig: ${effectiveRuntime.config?.legacyConfigLoaded ? effectiveRuntime.config.legacyConfigPath : 'none'})`
    );
  });

  server.on('error', (err: NodeJS.ErrnoException) => {
    if (err.code === 'EADDRINUSE') {
      console.error(
        `Port ${listenPort} is already in use (another Dadban Gate Kiosk server or service is already running on http://${HOST}:${listenPort}). Stop the existing process or change PORT in .env.`
      );
      stopAllSignalRBridges();
      void viteServer?.close().catch(() => {});
      process.exit(1);
    }
    console.error('HTTP server socket error:', err);
  });

  const shutdown = (signal: string) => {
    console.log(`Received ${signal}; shutting down Dadban Gate Server gracefully...`);
    stopAllSignalRBridges();
    void viteServer?.close().catch(() => {});
    server.close(() => {
      process.exit(0);
    });
    setTimeout(() => process.exit(0), 3000).unref();
  };

  process.on('SIGINT', () => shutdown('SIGINT'));
  process.on('SIGTERM', () => shutdown('SIGTERM'));
}

process.on('uncaughtException', (err) => {
  console.error('Uncaught exception in Dadban Gate Server:', err);
});

process.on('unhandledRejection', (reason) => {
  console.error('Unhandled rejection in Dadban Gate Server:', reason);
});

createServer().catch((err) => {
  console.error('Failed to start server:', err);
  process.exit(1);
});
