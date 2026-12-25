import express from 'express';
import http from 'http';
import cors from 'cors';
import fs from 'fs';
import os from 'os';
import path from 'path';
import net from 'net';
import dns from 'dns';
import { execFile, execFileSync, spawn } from 'child_process';
import { createRequire } from 'module';
import { fileURLToPath } from 'url';
import { Server, type Socket } from 'socket.io';
import QRCode from 'qrcode';
import { createServer as createViteServer } from 'vite';
import { cleanAndFormatNumber } from './src/data/phoneData';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const requireFromHere = createRequire(import.meta.url);

const STANDALONE_DIR = path.resolve(__dirname, 'fixed-standalone');
const SESSION_DIR = path.resolve(__dirname, '.wwebjs_auth');
const CACHE_DIR = path.resolve(__dirname, '.wwebjs_cache');
const SESSIONS_META_FILE = path.resolve(__dirname, '.wwebjs_sessions.json');
const MAX_SESSIONS = 6;
const SESSION_IDS = ['session-1', 'session-2', 'session-3', 'session-4', 'session-5', 'session-6'] as const;
type SessionId = (typeof SESSION_IDS)[number];
type SessionStatus = 'idle' | 'initializing' | 'qr' | 'ready' | 'disconnected' | 'auth_failure';

type ProxyProtocol = 'direct' | 'http' | 'https' | 'socks4' | 'socks5';

interface SessionProxyConfig {
  protocol: ProxyProtocol;
  host: string;
  port: number | null;
  username?: string;
  password?: string;
}

interface SessionGeoInfo {
  publicIp: string | null;
  countryCode: string | null;
  countryName: string | null;
  city: string | null;
  region: string | null;
  isp: string | null;
  checkedAt: number | null;
  viaProxy: boolean;
  proxyProtocol: ProxyProtocol;
  error: string | null;
}

interface SessionBandwidthSnapshot {
  rxBytes: number;
  txBytes: number;
  rxBps: number;
  txBps: number;
}

interface SessionMeta {
  id: SessionId;
  slot: number;
  label: string;
  phoneDigits: string | null;
  pushname: string | null;
  everConnected: boolean;
  lastConnectedAt: number | null;
  lastDisconnectedAt: number | null;
  lastDisconnectReason: string | null;
  proxyConfig?: SessionProxyConfig;
}

type SessionAuthStage =
  | 'idle'
  | 'starting'
  | 'loading_wa'
  | 'qr_ready'
  | 'pairing_requesting'
  | 'pairing_code_ready'
  | 'authenticated'
  | 'syncing'
  | 'reconnecting'
  | 'ready'
  | 'error';

interface SessionSnapshot extends Omit<SessionMeta, 'proxyConfig'> {
  status: SessionStatus;
  isReady: boolean;
  isInitializing: boolean;
  isActive: boolean;
  hasSavedAuth: boolean;
  hasAuthenticated: boolean;
  authStage: SessionAuthStage;
  authMessage: string | null;
  authProgress: number | null;
  qrCodeUrl: string | null;
  pairingCode: string | null;
  pairingPhone: string | null;
  pairingRequestedAt?: number | null;
  pairingLoading?: boolean;
  latencyMs: number | null;
  pingCheckedAt: number | null;
  proxyConfig: {
    protocol: ProxyProtocol;
    host: string;
    port: number | null;
    username: string;
    hasPassword: boolean;
    enabled: boolean;
  };
  ipInfo: SessionGeoInfo | null;
  bandwidth: SessionBandwidthSnapshot;
}

function isValidSessionId(val: unknown): val is SessionId {
  return typeof val === 'string' && (SESSION_IDS as readonly string[]).includes(val);
}

const ALLOWED_FILES: Record<string, { filename: string; contentType: string }> = {
  'server.js': { filename: 'server.js', contentType: 'application/javascript; charset=utf-8' },
  'index.html': { filename: 'index.html', contentType: 'text/html; charset=utf-8' },
  'package.json': { filename: 'package.json', contentType: 'application/json; charset=utf-8' },
};

const ENGINE_UNAVAILABLE_MSG =
  'Paket whatsapp-web.js belum terpasang di server ini. Jalankan `npm run setup && npm start` di komputer Anda (Windows / Linux / macOS) untuk pemasangan & deteksi browser otomatis, ATAU jalankan `cd fixed-standalone && npm install && npm start` lalu buka http://localhost:3000.';

interface WhatsAppContact {
  id?: { _serialized?: string; user?: string };
  name?: string;
  pushname?: string;
  shortName?: string;
  verifiedName?: string;
  verifiedLevel?: number;
  number?: string;
  isMyContact?: boolean;
  isWAContact?: boolean;
  isGroup?: boolean;
  isUser?: boolean;
  isBusiness?: boolean;
  isEnterprise?: boolean;
  isBlocked?: boolean;
  getProfilePicUrl?: () => Promise<string | undefined>;
  getAbout?: () => Promise<string | null | undefined>;
  getCommonGroups?: () => Promise<unknown[]>;
  getBusinessProfile?: () => Promise<Record<string, unknown> | null | undefined>;
}

interface WhatsAppNumberId {
  _serialized?: string;
}

interface WhatsAppMessageData {
  filename?: string;
  caption?: string;
  subtype?: string;
  duration?: number;
  waveform?: unknown;
  isVideo?: boolean;
  body?: string;
  participants?: string[];
  matchedText?: string;
  canonicalUrl?: string;
  title?: string;
  description?: string;
  thumbnail?: string;
  jpegThumbnail?: string;
  hqThumbnail?: string;
}

interface BusinessHourSlot {
  open: string;
  close: string;
}

interface BusinessDaySchedule {
  day: 'mon' | 'tue' | 'wed' | 'thu' | 'fri' | 'sat' | 'sun';
  mode: 'open_24h' | 'specific_hours' | 'appointment_only' | 'closed';
  slots: BusinessHourSlot[];
}

interface ParsedBusinessHours {
  timezone: string | null;
  days: BusinessDaySchedule[];
}

function formatMinuteOfDay(val: unknown): string | null {
  if (typeof val === 'string') {
    const trimmed = val.trim();
    if (/^\d{1,2}:\d{2}$/.test(trimmed)) {
      const [h, m] = trimmed.split(':').map(Number);
      if (h >= 0 && h <= 24 && m >= 0 && m < 60) {
        return `${String(h).padStart(2, '0')}:${String(m).padStart(2, '0')}`;
      }
    }
    const asNum = Number(trimmed);
    if (!Number.isFinite(asNum)) return null;
    val = asNum;
  }
  const num = Number(val);
  if (!Number.isFinite(num) || num < 0 || num > 1440) return null;
  const mins = Math.round(num);
  const hh = Math.floor(mins / 60);
  const mm = mins % 60;
  return `${String(hh).padStart(2, '0')}:${String(mm).padStart(2, '0')}`;
}

function parseBusinessHoursObject(raw: unknown): ParsedBusinessHours | null {
  if (!raw || typeof raw !== 'object') return null;
  const obj = raw as Record<string, unknown>;
  const config =
    obj.config && typeof obj.config === 'object'
      ? (obj.config as Record<string, unknown>)
      : obj.hours_config && typeof obj.hours_config === 'object'
        ? (obj.hours_config as Record<string, unknown>)
        : obj;
  const timezone =
    typeof obj.timezone === 'string' && obj.timezone.trim()
      ? obj.timezone.trim()
      : typeof obj.time_zone === 'string' && obj.time_zone.trim()
        ? obj.time_zone.trim()
        : null;

  const dayOrder: Array<'mon' | 'tue' | 'wed' | 'thu' | 'fri' | 'sat' | 'sun'> = [
    'mon', 'tue', 'wed', 'thu', 'fri', 'sat', 'sun',
  ];
  const dayAliases: Record<string, string[]> = {
    mon: ['mon', 'monday', '1'],
    tue: ['tue', 'tuesday', '2'],
    wed: ['wed', 'wednesday', '3'],
    thu: ['thu', 'thursday', '4'],
    fri: ['fri', 'friday', '5'],
    sat: ['sat', 'saturday', '6'],
    sun: ['sun', 'sunday', '0', '7'],
  };

  const days: BusinessDaySchedule[] = [];
  let hasAnySchedule = false;

  for (const dayKey of dayOrder) {
    let entry: unknown = undefined;
    for (const alias of dayAliases[dayKey]) {
      if (config[alias] !== undefined) {
        entry = config[alias];
        break;
      }
      const upper = alias.toUpperCase();
      if (config[upper] !== undefined) {
        entry = config[upper];
        break;
      }
    }
    if (!entry || typeof entry !== 'object') {
      days.push({ day: dayKey, mode: 'closed', slots: [] });
      continue;
    }
    const eObj = entry as Record<string, unknown>;
    const rawMode = String(eObj.mode || '').toLowerCase();
    const rawHours = Array.isArray(eObj.hours)
      ? eObj.hours
      : Array.isArray(eObj.intervals)
        ? eObj.intervals
        : [];
    const slots: BusinessHourSlot[] = [];
    for (const slot of rawHours) {
      if (Array.isArray(slot) && slot.length >= 2) {
        const open = formatMinuteOfDay(slot[0]);
        const close = formatMinuteOfDay(slot[1]);
        if (open && close) slots.push({ open, close });
      } else if (slot && typeof slot === 'object') {
        const sObj = slot as Record<string, unknown>;
        const open = formatMinuteOfDay(sObj.open ?? sObj.openTime ?? sObj.open_time ?? sObj.start);
        const close = formatMinuteOfDay(sObj.close ?? sObj.closeTime ?? sObj.close_time ?? sObj.end);
        if (open && close) slots.push({ open, close });
      }
    }
    if (rawMode.includes('24')) {
      hasAnySchedule = true;
      days.push({ day: dayKey, mode: 'open_24h', slots: [] });
    } else if (rawMode.includes('appoint')) {
      hasAnySchedule = true;
      days.push({ day: dayKey, mode: 'appointment_only', slots });
    } else if (slots.length > 0 || rawMode.includes('specific')) {
      if (slots.length > 0) hasAnySchedule = true;
      days.push({ day: dayKey, mode: slots.length > 0 ? 'specific_hours' : 'closed', slots });
    } else {
      days.push({ day: dayKey, mode: 'closed', slots: [] });
    }
  }

  return hasAnySchedule ? { timezone, days } : null;
}

function extractWaveformSamples(raw: unknown): number[] | null {
  try {
    if (!raw) return null;
    let bytes: number[] = [];
    if (typeof raw === 'string' && raw.trim().length > 4) {
      const buf = Buffer.from(raw.trim(), 'base64');
      bytes = Array.from(buf).map((v) => Math.max(0, Math.min(100, Math.round(v))));
    } else if (Array.isArray(raw)) {
      bytes = raw
        .map((v) => Number(v))
        .filter((v) => Number.isFinite(v) && v >= 0)
        .map((v) => Math.max(0, Math.min(100, Math.round(v))));
    } else if (raw instanceof Uint8Array || ArrayBuffer.isView(raw)) {
      const view = new Uint8Array(raw.buffer, raw.byteOffset, raw.byteLength);
      bytes = Array.from(view).map((v) => Math.max(0, Math.min(100, Math.round(v))));
    } else if (typeof raw === 'object') {
      const vals = Object.values(raw as Record<string, unknown>)
        .map((v) => Number(v))
        .filter((v) => Number.isFinite(v) && v >= 0);
      if (vals.length >= 4) bytes = vals.map((v) => Math.max(0, Math.min(100, Math.round(v))));
    }
    if (bytes.length < 4) return null;
    const maxSample = Math.max(...bytes, 1);
    const outCount = Math.min(48, bytes.length);
    const normalized: number[] = [];
    for (let i = 0; i < outCount; i += 1) {
      const idx = Math.min(bytes.length - 1, Math.floor((i * bytes.length) / outCount));
      normalized.push(Math.max(12, Math.min(100, Math.round((bytes[idx] / maxSample) * 100))));
    }
    return normalized;
  } catch {
    return null;
  }
}

interface CallLogInfo {
  isVideo: boolean;
  isMissed: boolean;
  isOutgoing: boolean;
  durationSec: number;
  subtype: string;
}

interface InboxCallLogEntry {
  id: string;
  chatId: string;
  name: string;
  phoneDigits: string;
  profilePicUrl: string | null;
  timestamp: number;
  isVideo: boolean;
  isMissed: boolean;
  isOutgoing: boolean;
  durationSec: number;
}

interface MessageAckMeta {
  ack: number;
  sentAt: number | null;
  deliveredAt: number | null;
  readAt: number | null;
}

interface PresenceInfo {
  isOnline: boolean;
  state: 'available' | 'composing' | 'recording' | 'unavailable';
  lastSeen: number | null;
}

interface WhatsAppMessageReceipt {
  id?: { _serialized?: string; user?: string } | string;
  t?: number;
}

interface WhatsAppMessageInfo {
  delivery?: WhatsAppMessageReceipt[];
  deliveryRemaining?: number;
  read?: WhatsAppMessageReceipt[];
  readRemaining?: number;
  played?: WhatsAppMessageReceipt[];
  playedRemaining?: number;
}

interface WhatsAppMedia {
  mimetype?: string;
  data?: string;
  filename?: string;
}

interface WhatsAppMessage {
  id?: { _serialized?: string; remote?: string };
  from?: string;
  to?: string;
  author?: string;
  body?: string;
  fromMe?: boolean;
  timestamp?: number;
  type?: string;
  ack?: number;
  duration?: number;
  hasMedia?: boolean;
  hasQuotedMsg?: boolean;
  _data?: WhatsAppMessageData;
  downloadMedia?: () => Promise<WhatsAppMedia | undefined>;
  getContact?: () => Promise<WhatsAppContact | null>;
  getChat?: () => Promise<WhatsAppChat | null>;
  getQuotedMessage?: () => Promise<WhatsAppMessage | null>;
  getInfo?: () => Promise<WhatsAppMessageInfo | null>;
}

interface WhatsAppChat {
  id?: { _serialized?: string; user?: string };
  name?: string;
  isGroup?: boolean;
  unreadCount?: number;
  timestamp?: number;
  participants?: Array<unknown>;
  lastMessage?: WhatsAppMessage | null;
  fetchMessages?: (options?: { limit?: number }) => Promise<WhatsAppMessage[]>;
  sendMessage?: (content: unknown, options?: Record<string, unknown>) => Promise<WhatsAppMessage | unknown>;
  sendSeen?: () => Promise<unknown>;
  getContact?: () => Promise<WhatsAppContact | null>;
}

interface WhatsAppNumberId {
  _serialized?: string;
  user?: string;
  server?: string;
  wid?: { _serialized?: string };
  lid?: { _serialized?: string };
}

interface WhatsAppPupPage {
  evaluate: {
    <T>(fn: () => T | Promise<T>): Promise<T>;
    <T, A>(fn: (arg: A) => T | Promise<T>, arg: A): Promise<T>;
  };
  authenticate?: (credentials: { username: string; password: string } | null) => Promise<void>;
  isClosed?: () => boolean;
  mainFrame?: () => { isDetached?: () => boolean } | null;
  on?: (event: string, listener: (...args: unknown[]) => void) => void;
  target?: () => {
    createCDPSession?: () => Promise<{
      send?: (method: string, params?: Record<string, unknown>) => Promise<unknown>;
      on?: (event: string, listener: (params: Record<string, unknown>) => void) => void;
      removeAllListeners?: (event?: string) => void;
    }>;
  } | null;
  keyboard?: {
    type?: (text: string, opts?: { delay?: number }) => Promise<void>;
    press?: (key: string) => Promise<void>;
  };
}

interface WhatsAppClientInstance {
  info?: {
    wid?: { _serialized?: string; user?: string };
    pushname?: string;
    platform?: string;
  };
  on: (event: string, listener: (...args: unknown[]) => void) => void;
  once?: (event: string, listener: (...args: unknown[]) => void) => void;
  initialize: () => Promise<void>;
  destroy: () => Promise<void>;
  logout: () => Promise<void>;
  pupPage?: WhatsAppPupPage;
  pupBrowser?: { isConnected?: () => boolean } | null;
  getNumberId?: (number: string) => Promise<WhatsAppNumberId | null>;
  isRegisteredUser: (jid: string) => Promise<boolean>;
  getContactById: (jid: string) => Promise<WhatsAppContact | null>;
  getProfilePicUrl?: (jid: string) => Promise<string | undefined>;
  getChats?: () => Promise<WhatsAppChat[]>;
  getContacts?: () => Promise<WhatsAppContact[]>;
  getChatById?: (chatId: string) => Promise<WhatsAppChat | null>;
  getMessageById?: (messageId: string) => Promise<WhatsAppMessage | null>;
  createGroup?: (title: string, participants: string[] | string, options?: Record<string, unknown>) => Promise<unknown>;
  saveOrEditAddressbookContact?: (phoneNumber: string, firstName: string, lastName?: string, syncToAddressbook?: boolean) => Promise<boolean>;
  requestPairingCode?: (phoneNumber: string, showNotification?: boolean, intervalMs?: number) => Promise<string>;
  sendMessage: (jid: string, content: unknown, options?: Record<string, unknown>) => Promise<WhatsAppMessage | unknown>;
}

interface WhatsAppEngineModules {
  Client: new (options: Record<string, unknown>) => WhatsAppClientInstance;
  LocalAuth: new (options: Record<string, unknown>) => unknown;
  MessageMedia: (new (mimetype: string, data: string, filename?: string | null, filesize?: number | null) => unknown) | null;
  qrcodeTerminal: { generate: (text: string, opts?: { small?: boolean }) => void } | null;
}

function tryLoadWhatsAppEngine(): WhatsAppEngineModules | null {
  const candidateRequireRoots = Array.from(
    new Set([
      path.join(__dirname, 'package.json'),
      path.join(process.cwd(), 'package.json'),
      path.join(STANDALONE_DIR, 'package.json'),
    ]),
  );

  const tryFromLoader = (
    label: string,
    loader: NodeRequire,
  ): WhatsAppEngineModules | null => {
    try {
      const wweb = loader('whatsapp-web.js') as {
        Client?: WhatsAppEngineModules['Client'];
        LocalAuth?: WhatsAppEngineModules['LocalAuth'];
        MessageMedia?: WhatsAppEngineModules['MessageMedia'];
      };
      if (wweb?.Client && wweb?.LocalAuth) {
        let qrcodeTerminal: WhatsAppEngineModules['qrcodeTerminal'] = null;
        try {
          qrcodeTerminal = loader('qrcode-terminal') as WhatsAppEngineModules['qrcodeTerminal'];
        } catch {
          qrcodeTerminal = null;
        }
        console.log(`[OK] whatsapp-web.js berhasil dimuat dari: ${label}`);
        return {
          Client: wweb.Client,
          LocalAuth: wweb.LocalAuth,
          MessageMedia: wweb.MessageMedia || null,
          qrcodeTerminal,
        };
      }
      console.warn(`[WARN] Modul whatsapp-web.js di ${label} tidak mengekspor Client/LocalAuth.`);
    } catch (err: unknown) {
      const code =
        err && typeof err === 'object' && 'code' in err
          ? String((err as { code?: unknown }).code ?? '')
          : '';
      if (code !== 'MODULE_NOT_FOUND') {
        const msg = err instanceof Error ? err.message : String(err);
        console.error(`[ERROR] Gagal memuat whatsapp-web.js dari ${label}: ${msg}`);
      }
    }
    return null;
  };

  for (const pkgPath of candidateRequireRoots) {
    if (!fs.existsSync(pkgPath)) continue;
    const loaded = tryFromLoader(path.dirname(pkgPath), createRequire(pkgPath));
    if (loaded) return loaded;
  }

  return tryFromLoader('module resolution default', requireFromHere);
}

function findPidsListeningOnPort(port: number): number[] {
  if (!Number.isInteger(port) || port <= 0 || port > 65535) return [];
  const pids = new Set<number>();
  const addPid = (raw: string | number | null | undefined) => {
    const str = String(raw ?? '').trim();
    if (!/^\d+$/.test(str)) return;
    const pid = Number(str);
    if (Number.isInteger(pid) && pid > 0 && pid !== process.pid) {
      pids.add(pid);
    }
  };

  if (process.platform === 'win32') {
    try {
      const out = execFileSync('netstat', ['-ano', '-p', 'TCP'], {
        encoding: 'utf8',
        timeout: 8000,
        windowsHide: true,
      });
      const portToken = `:${port}`;
      for (const line of out.split(/\r?\n/)) {
        const trimmed = line.trim();
        if (!trimmed) continue;
        const parts = trimmed.split(/\s+/);
        if (parts.length < 5) continue;
        if (parts[0].toUpperCase() !== 'TCP') continue;
        if (parts[3].toUpperCase() !== 'LISTENING') continue;
        if (parts[1].endsWith(portToken)) {
          addPid(parts[parts.length - 1]);
        }
      }
    } catch {
      // Fallback ke PowerShell di bawah
    }
    if (pids.size === 0) {
      try {
        const psCmd = `Get-NetTCPConnection -LocalPort ${port} -State Listen -ErrorAction SilentlyContinue | Select-Object -ExpandProperty OwningProcess`;
        const out = execFileSync('powershell', ['-NoProfile', '-NonInteractive', '-Command', psCmd], {
          encoding: 'utf8',
          timeout: 8000,
          windowsHide: true,
        });
        for (const line of out.split(/\r?\n/)) {
          addPid(line);
        }
      } catch {
        // ignore
      }
    }
  } else {
    try {
      const out = execFileSync('lsof', ['-ti', `tcp:${port}`, '-sTCP:LISTEN'], {
        encoding: 'utf8',
        timeout: 5000,
      });
      for (const line of out.split(/\r?\n/)) {
        addPid(line);
      }
    } catch {
      // Fallback ke ss pada Linux
    }
    if (pids.size === 0 && process.platform === 'linux') {
      try {
        const out = execFileSync('ss', ['-lptnH', `sport = :${port}`], {
          encoding: 'utf8',
          timeout: 5000,
        });
        const matches = out.matchAll(/pid=(\d+)/g);
        for (const m of matches) {
          addPid(m[1]);
        }
      } catch {
        // ignore
      }
    }
  }

  return Array.from(pids);
}

function killPidsOnPort(port: number): number[] {
  const pids = findPidsListeningOnPort(port);
  const killed: number[] = [];
  for (const pid of pids) {
    try {
      if (process.platform === 'win32') {
        execFileSync('taskkill', ['/F', '/T', '/PID', String(pid)], {
          stdio: 'ignore',
          timeout: 8000,
          windowsHide: true,
        });
      } else {
        process.kill(pid, 'SIGKILL');
      }
      killed.push(pid);
    } catch {
      // Coba abaikan jika proses sudah keluar atau butuh hak akses lebih
    }
  }
  if (killed.length === 0 && process.platform === 'linux') {
    try {
      execFileSync('fuser', ['-k', `${port}/tcp`], {
        stdio: 'ignore',
        timeout: 5000,
      });
    } catch {
      // ignore
    }
  }
  return killed;
}

async function waitForPortAvailable(port: number, timeoutMs = 5000): Promise<boolean> {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    const isFree = await new Promise<boolean>((resolve) => {
      const probe = net.createServer();
      probe.once('error', () => {
        try {
          probe.close();
        } catch {
          // ignore
        }
        resolve(false);
      });
      probe.once('listening', () => {
        probe.close(() => resolve(true));
      });
      probe.listen(port, '0.0.0.0');
    });
    if (isFree) return true;
    await new Promise((r) => setTimeout(r, 250));
  }
  return false;
}

function readInstalledPackageVersion(baseDir: string, pkgName: string): string | null {
  try {
    const pkgJsonPath = path.join(baseDir, 'node_modules', pkgName, 'package.json');
    if (!fs.existsSync(pkgJsonPath)) return null;
    const raw = JSON.parse(fs.readFileSync(pkgJsonPath, 'utf8')) as { version?: unknown };
    const ver = typeof raw.version === 'string' ? raw.version.trim() : '';
    return /^[0-9]+\.[0-9]+\.[0-9]+/.test(ver) ? ver : null;
  } catch {
    return null;
  }
}

function isPackageHealthyOnDisk(baseDir: string, pkgName: string): boolean {
  try {
    const pkgDir = path.join(baseDir, 'node_modules', pkgName);
    const pkgJsonPath = path.join(pkgDir, 'package.json');
    if (!fs.existsSync(pkgJsonPath)) return false;
    const raw = JSON.parse(fs.readFileSync(pkgJsonPath, 'utf8')) as { main?: unknown; exports?: unknown };
    if (typeof raw.main === 'string' && raw.main.trim()) {
      const mainPath = path.resolve(pkgDir, raw.main.trim());
      if (!fs.existsSync(mainPath) && !fs.existsSync(`${mainPath}.js`) && !fs.existsSync(path.join(mainPath, 'index.js'))) {
        return false;
      }
    }
    return true;
  } catch {
    return false;
  }
}

function syncEnginePackagesIntoOptionalDeps(
  baseDir: string,
  pkgVersions: Record<string, string>,
): string[] {
  const pkgJsonPath = path.join(baseDir, 'package.json');
  const added: string[] = [];
  if (!fs.existsSync(pkgJsonPath)) return added;
  const entries = Object.entries(pkgVersions).filter(([name, ver]) => name && ver);
  if (entries.length === 0) return added;
  try {
    const raw = JSON.parse(fs.readFileSync(pkgJsonPath, 'utf8')) as Record<string, unknown>;
    const deps = (raw.dependencies && typeof raw.dependencies === 'object' ? raw.dependencies : {}) as Record<string, string>;
    const devDeps = (raw.devDependencies && typeof raw.devDependencies === 'object' ? raw.devDependencies : {}) as Record<string, string>;
    const optDeps = (raw.optionalDependencies && typeof raw.optionalDependencies === 'object'
      ? { ...(raw.optionalDependencies as Record<string, string>) }
      : {}) as Record<string, string>;
    let changed = false;
    for (const [name, version] of entries) {
      if (deps[name] || devDeps[name] || optDeps[name]) continue;
      optDeps[name] = `^${version}`;
      added.push(`${name}@^${version}`);
      changed = true;
    }
    if (!changed) return added;
    raw.optionalDependencies = optDeps;
    const tmpPath = `${pkgJsonPath}.wantap.tmp`;
    fs.writeFileSync(tmpPath, `${JSON.stringify(raw, null, 2)}\n`, 'utf8');
    fs.renameSync(tmpPath, pkgJsonPath);
  } catch (err) {
    console.warn('[WARN] Gagal menyimpan optionalDependencies ke package.json:', err instanceof Error ? err.message : err);
  }
  return added;
}

async function startServer() {
  const app = express();
  const server = http.createServer(app);

  const allowedOrigins = process.env.ALLOWED_ORIGINS
    ? process.env.ALLOWED_ORIGINS.split(',').map((o) => o.trim()).filter(Boolean)
    : true;

  app.use(
    cors({
      origin: allowedOrigins,
      methods: ['GET', 'POST'],
    }),
  );
  app.use(express.json({ limit: '50mb' }));
  app.use(express.urlencoded({ limit: '50mb', extended: true }));

  const io = new Server(server, {
    maxHttpBufferSize: 64 * 1024 * 1024,
    cors: {
      origin: allowedOrigins,
      methods: ['GET', 'POST'],
    },
  });

  const onlineClients = new Set<string>();
  const waEngine = tryLoadWhatsAppEngine();
  const engineAvailable = waEngine !== null;

  interface SessionRuntime {
    id: SessionId;
    instance: WhatsAppClientInstance | null;
    status: SessionStatus;
    isReady: boolean;
    isInitializing: boolean;
    qrCodeUrl: string | null;
    pairingCode: string | null;
    pairingPhone: string | null;
    pairingRequestedAt: number;
    pairingPending: boolean;
    pairingWatchdogRepairing: boolean;
    consecutiveInitFailures: number;
    intentionalLogout: boolean;
    lastFailedAt: number;
    initStartedAt: number;
    hasAuthenticated: boolean;
    authStage: SessionAuthStage;
    authMessage: string | null;
    authProgress: number | null;
    lastAuthBroadcastAt: number;
    latencyMs: number | null;
    pingCheckedAt: number | null;
    readyAt: number;
    consecutiveWatchdogMisses: number;
    lastInjectionCrashAt: number;
    reconnectTimer: ReturnType<typeof setTimeout> | null;
    profilePicCache: Map<string, { url: string | null; expiresAt: number }>;
    lidPhoneCache: Map<string, { digits: string; expiresAt: number }>;
    messageAckMetaMap: Map<string, MessageAckMeta>;
    recentCallLogs: InboxCallLogEntry[];
    ipInfo: SessionGeoInfo | null;
    ipLookupPending: boolean;
    rxBytes: number;
    txBytes: number;
    rxBps: number;
    txBps: number;
    lastBwRxBytes: number;
    lastBwTxBytes: number;
    lastBwSampleAt: number;
  }

  function sanitizeProxyConfig(raw: unknown): SessionProxyConfig {
    if (!raw || typeof raw !== 'object') {
      return { protocol: 'direct', host: '', port: null, username: '', password: '' };
    }
    const obj = raw as Record<string, unknown>;
    const rawProto = typeof obj.protocol === 'string' ? obj.protocol.trim().toLowerCase() : 'direct';
    const protocol: ProxyProtocol =
      rawProto === 'socks5' || rawProto === 'socks4' || rawProto === 'http' || rawProto === 'https'
        ? rawProto
        : 'direct';
    const host =
      typeof obj.host === 'string'
        ? obj.host
            .trim()
            .replace(/^(https?|socks4a?|socks5h?):\/\//i, '')
            .replace(/\/.*$/, '')
            .replace(/[^a-zA-Z0-9._:[\]-]/g, '')
            .slice(0, 180)
        : '';
    const parsedPort = Number(obj.port);
    const port =
      Number.isInteger(parsedPort) && parsedPort >= 1 && parsedPort <= 65535 ? parsedPort : null;
    const username = typeof obj.username === 'string' ? obj.username.trim().slice(0, 128) : '';
    const password = typeof obj.password === 'string' ? obj.password.slice(0, 128) : '';
    if (protocol === 'direct' || !host || !port) {
      return {
        protocol: protocol === 'direct' ? 'direct' : protocol,
        host,
        port,
        username,
        password,
      };
    }
    return { protocol, host, port, username, password };
  }

  function createDefaultSessionMeta(id: SessionId, slot: number): SessionMeta {
    return {
      id,
      slot,
      label: `Sesi ${slot}`,
      phoneDigits: null,
      pushname: null,
      everConnected: false,
      lastConnectedAt: null,
      lastDisconnectedAt: null,
      lastDisconnectReason: null,
      proxyConfig: { protocol: 'direct', host: '', port: null, username: '', password: '' },
    };
  }

  function getSessionAuthClientId(sessionId: SessionId): string {
    if (sessionId === 'session-1') {
      const legacyDir = path.join(SESSION_DIR, 'session-whatsapp-checker');
      const newDir = path.join(SESSION_DIR, 'session-wantap-session-1');
      if (fs.existsSync(legacyDir) && !fs.existsSync(newDir)) {
        return 'whatsapp-checker';
      }
    }
    return `wantap-${sessionId}`;
  }

  function getSessionProfileDir(sessionId: SessionId): string {
    return path.join(SESSION_DIR, `session-${getSessionAuthClientId(sessionId)}`);
  }

  function hasSavedAuthDir(sessionId: SessionId): boolean {
    try {
      const dir = getSessionProfileDir(sessionId);
      return fs.existsSync(dir) && fs.readdirSync(dir).length > 0;
    } catch {
      return false;
    }
  }

  const sessionMetaMap = new Map<SessionId, SessionMeta>();
  const sessionRuntimes = new Map<SessionId, SessionRuntime>();
  let activeSessionId: SessionId = 'session-1';

  function loadSessionsMetadata() {
    for (let i = 0; i < SESSION_IDS.length; i += 1) {
      const id = SESSION_IDS[i];
      sessionMetaMap.set(id, createDefaultSessionMeta(id, i + 1));
      sessionRuntimes.set(id, {
        id,
        instance: null,
        status: engineAvailable ? 'idle' : 'disconnected',
        isReady: false,
        isInitializing: false,
        qrCodeUrl: null,
        pairingCode: null,
        pairingPhone: null,
        pairingRequestedAt: 0,
        pairingPending: false,
        pairingWatchdogRepairing: false,
        consecutiveInitFailures: 0,
        intentionalLogout: false,
        lastFailedAt: 0,
        initStartedAt: 0,
        hasAuthenticated: false,
        authStage: engineAvailable ? 'idle' : 'error',
        authMessage: engineAvailable ? null : 'Engine WhatsApp belum terpasang.',
        authProgress: null,
        lastAuthBroadcastAt: 0,
        latencyMs: null,
        pingCheckedAt: null,
        readyAt: 0,
        consecutiveWatchdogMisses: 0,
        lastInjectionCrashAt: 0,
        reconnectTimer: null,
        profilePicCache: new Map(),
        lidPhoneCache: new Map(),
        messageAckMetaMap: new Map(),
        recentCallLogs: [],
        ipInfo: null,
        ipLookupPending: false,
        rxBytes: 0,
        txBytes: 0,
        rxBps: 0,
        txBps: 0,
        lastBwRxBytes: 0,
        lastBwTxBytes: 0,
        lastBwSampleAt: Date.now(),
      });
    }
    try {
      if (fs.existsSync(SESSIONS_META_FILE)) {
        const parsed = JSON.parse(fs.readFileSync(SESSIONS_META_FILE, 'utf8')) as {
          activeSessionId?: unknown;
          sessions?: Partial<SessionMeta>[];
        };
        if (Array.isArray(parsed.sessions)) {
          for (const raw of parsed.sessions) {
            if (!isValidSessionId(raw?.id)) continue;
            const prev = sessionMetaMap.get(raw.id)!;
            const safeLabel =
              typeof raw.label === 'string' && raw.label.trim()
                ? raw.label.trim().slice(0, 32)
                : prev.label;
            sessionMetaMap.set(raw.id, {
              ...prev,
              label: safeLabel,
              phoneDigits:
                typeof raw.phoneDigits === 'string' && /^[0-9]{5,18}$/.test(raw.phoneDigits)
                  ? raw.phoneDigits
                  : null,
              pushname: typeof raw.pushname === 'string' ? raw.pushname.slice(0, 64) : null,
              everConnected: Boolean(raw.everConnected),
              lastConnectedAt:
                typeof raw.lastConnectedAt === 'number' && Number.isFinite(raw.lastConnectedAt)
                  ? raw.lastConnectedAt
                  : null,
              lastDisconnectedAt:
                typeof raw.lastDisconnectedAt === 'number' && Number.isFinite(raw.lastDisconnectedAt)
                  ? raw.lastDisconnectedAt
                  : null,
              lastDisconnectReason:
                typeof raw.lastDisconnectReason === 'string'
                  ? raw.lastDisconnectReason.slice(0, 180)
                  : null,
              proxyConfig: sanitizeProxyConfig(raw.proxyConfig),
            });
          }
        }
        if (isValidSessionId(parsed.activeSessionId)) {
          activeSessionId = parsed.activeSessionId;
        }
      }
    } catch (err: unknown) {
      const msg = err instanceof Error ? err.message : String(err);
      console.warn('[WARN] Gagal memuat metadata multi-sesi:', msg);
    }
  }

  function saveSessionsMetadata() {
    try {
      const data = {
        activeSessionId,
        sessions: SESSION_IDS.map((id) => sessionMetaMap.get(id)!),
      };
      fs.writeFileSync(SESSIONS_META_FILE, JSON.stringify(data, null, 2), 'utf8');
    } catch (err: unknown) {
      const msg = err instanceof Error ? err.message : String(err);
      console.warn('[WARN] Gagal menyimpan metadata multi-sesi:', msg);
    }
  }

  loadSessionsMetadata();

  function getSessionSnapshot(sessionId: SessionId): SessionSnapshot {
    const meta = sessionMetaMap.get(sessionId)!;
    const rt = sessionRuntimes.get(sessionId)!;
    const healthyReady = Boolean(engineAvailable && rt.isReady && rt.instance !== null);
    const pCfg = sanitizeProxyConfig(meta.proxyConfig);
    const proxyEnabled = Boolean(pCfg.protocol !== 'direct' && pCfg.host && pCfg.port);
    return {
      id: meta.id,
      slot: meta.slot,
      label: meta.label,
      phoneDigits: meta.phoneDigits,
      pushname: meta.pushname,
      everConnected: meta.everConnected,
      lastConnectedAt: meta.lastConnectedAt,
      lastDisconnectedAt: meta.lastDisconnectedAt,
      lastDisconnectReason: meta.lastDisconnectReason,
      status: engineAvailable ? (healthyReady ? 'ready' : rt.status === 'ready' ? 'disconnected' : rt.status) : 'disconnected',
      isReady: healthyReady,
      isInitializing: healthyReady ? false : rt.isInitializing,
      isActive: sessionId === activeSessionId,
      hasSavedAuth: hasSavedAuthDir(sessionId),
      hasAuthenticated: healthyReady ? false : rt.hasAuthenticated,
      authStage: engineAvailable ? (healthyReady ? 'ready' : rt.authStage) : 'error',
      authMessage: engineAvailable ? rt.authMessage : 'Engine WhatsApp belum terpasang.',
      authProgress: healthyReady ? 100 : rt.authProgress,
      qrCodeUrl: healthyReady ? null : rt.qrCodeUrl,
      pairingCode: healthyReady ? null : rt.pairingCode,
      pairingPhone: healthyReady ? null : rt.pairingPhone,
      pairingRequestedAt: healthyReady ? null : rt.pairingRequestedAt || null,
      pairingLoading: healthyReady ? false : rt.pairingPending,
      latencyMs: healthyReady ? rt.latencyMs : null,
      pingCheckedAt: rt.pingCheckedAt,
      proxyConfig: {
        protocol: pCfg.protocol,
        host: pCfg.host,
        port: pCfg.port,
        username: pCfg.username || '',
        hasPassword: Boolean(pCfg.password),
        enabled: proxyEnabled,
      },
      ipInfo: rt.ipInfo,
      bandwidth: {
        rxBytes: rt.rxBytes,
        txBytes: rt.txBytes,
        rxBps: rt.rxBps,
        txBps: rt.txBps,
      },
    };
  }

  function getSessionsPayload() {
    return {
      activeSessionId,
      maxSessions: MAX_SESSIONS,
      engineAvailable,
      sessions: SESSION_IDS.map((id) => getSessionSnapshot(id)),
    };
  }

  function broadcastSessionsUpdate() {
    io.emit('sessions_update', getSessionsPayload());
  }

  function setSessionAuthProgress(
    sessionId: SessionId,
    stage: SessionAuthStage,
    message: string | null,
    progress: number | null = null,
    { broadcast = true, throttleMs = 0 }: { broadcast?: boolean; throttleMs?: number } = {},
  ) {
    const rt = sessionRuntimes.get(sessionId);
    if (!rt) return;
    const prevStage = rt.authStage;
    const prevProgress = rt.authProgress;
    rt.authStage = stage;
    rt.authMessage = message;
    rt.authProgress =
      typeof progress === 'number' && Number.isFinite(progress)
        ? Math.min(100, Math.max(0, Math.round(progress)))
        : null;
    if (!broadcast) return;
    const now = Date.now();
    if (
      throttleMs > 0 &&
      prevStage === stage &&
      now - rt.lastAuthBroadcastAt < throttleMs &&
      (rt.authProgress === null || rt.authProgress < 100) &&
      (prevProgress === null || rt.authProgress === null || Math.abs(rt.authProgress - prevProgress) < 5)
    ) {
      return;
    }
    rt.lastAuthBroadcastAt = now;
    broadcastSessionsUpdate();
  }

  function measureTcpPing(host: string, port: number, timeoutMs = 2500): Promise<number | null> {
    return new Promise((resolve) => {
      const started = Date.now();
      let settled = false;
      const socket = net.createConnection({ host, port });
      const finish = (ms: number | null) => {
        if (settled) return;
        settled = true;
        try {
          socket.destroy();
        } catch {
          // ignore
        }
        resolve(ms);
      };
      socket.setTimeout(timeoutMs);
      socket.once('connect', () => finish(Math.max(1, Date.now() - started)));
      socket.once('timeout', () => finish(null));
      socket.once('error', () => finish(null));
    });
  }

  function measureIcmpPing(host = '8.8.8.8', timeoutMs = 3000): Promise<number | null> {
    return new Promise((resolve) => {
      const args = process.platform === 'win32' ? ['-n', '1', '-w', '2000', host] : ['-c', '1', '-W', '2', host];
      const started = Date.now();
      execFile('ping', args, { timeout: timeoutMs }, (err, stdout) => {
        if (err && !stdout) {
          resolve(null);
          return;
        }
        const text = String(stdout || '');
        const match = text.match(/(?:time|waktu)\s*[=<]\s*(\d+(?:[.,]\d+)?)\s*ms/i);
        if (match) {
          const parsed = Number.parseFloat(match[1].replace(',', '.'));
          if (Number.isFinite(parsed)) {
            resolve(Math.max(1, Math.round(parsed)));
            return;
          }
        }
        if (!err) {
          resolve(Math.max(1, Date.now() - started));
          return;
        }
        resolve(null);
      });
    });
  }

  async function measurePingTo8888(): Promise<number | null> {
    const icmpMs = await measureIcmpPing('8.8.8.8', 3000);
    if (icmpMs !== null) return icmpMs;
    const tcp443 = await measureTcpPing('8.8.8.8', 443, 2500);
    if (tcp443 !== null) return tcp443;
    return measureTcpPing('8.8.8.8', 53, 2500);
  }

  async function measureSessionLatency(sessionId: SessionId): Promise<number | null> {
    const rt = sessionRuntimes.get(sessionId);
    if (!rt) return null;
    if (!engineAvailable || !rt.isReady || !rt.instance) {
      rt.latencyMs = null;
      return null;
    }
    const page = rt.instance.pupPage;
    if (!page || isPupPageDetached(rt.instance)) {
      rt.latencyMs = null;
      return null;
    }
    try {
      const pageOnline = await Promise.race([
        page.evaluate(() => (typeof navigator !== 'undefined' ? navigator.onLine !== false : true)),
        new Promise<never>((_, reject) => setTimeout(() => reject(new Error('ping timeout')), 3000)),
      ]);
      if (!pageOnline) {
        rt.latencyMs = null;
        rt.pingCheckedAt = Date.now();
        return null;
      }
      const pingMs = await measurePingTo8888();
      rt.latencyMs = pingMs;
      rt.pingCheckedAt = Date.now();
      return pingMs;
    } catch {
      rt.latencyMs = null;
      rt.pingCheckedAt = Date.now();
      return null;
    }
  }

  let pingCheckRunning = false;
  const lastSignalOnlineMap = new Map<SessionId, boolean>();
  async function measureAllSessionsLatency(forceBroadcast = false) {
    if (pingCheckRunning) return;
    pingCheckRunning = true;
    try {
      let changed = false;
      for (const sid of SESSION_IDS) {
        const rt = sessionRuntimes.get(sid);
        if (!rt) continue;
        const prev = rt.latencyMs;
        if (!rt.isReady || !rt.instance) {
          if (prev !== null) {
            rt.latencyMs = null;
            changed = true;
          }
          lastSignalOnlineMap.delete(sid);
          continue;
        }
        const next = await measureSessionLatency(sid);
        const nowOnline = next !== null;
        const prevOnline = lastSignalOnlineMap.get(sid);
        if (prevOnline === undefined || prevOnline !== nowOnline) {
          lastSignalOnlineMap.set(sid, nowOnline);
          console.log(
            nowOnline
              ? `[SIGNAL][${sid}] Terhubung (${next} ms)`
              : `[SIGNAL][${sid}] Ping tidak merespons`,
          );
        }
        if (prev === null || next === null || Math.abs(next - prev) >= 3) {
          changed = true;
        }
      }
      if (changed || forceBroadcast) {
        broadcastSessionsUpdate();
      }
    } finally {
      pingCheckRunning = false;
    }
  }

  function mapGeoPayload(
    data: Record<string, unknown>,
    viaProxy: boolean,
    proxyProtocol: ProxyProtocol,
  ): SessionGeoInfo | null {
    const ip = String(data.ip || data.query || '').trim();
    if (!ip || net.isIP(ip) === 0) return null;
    const ccRaw = String(data.country_code || data.countryCode || '').trim().toUpperCase();
    const connObj =
      data.connection && typeof data.connection === 'object'
        ? (data.connection as Record<string, unknown>)
        : null;
    const isp = String(connObj?.isp || connObj?.org || data.org || data.isp || '').trim() || null;
    return {
      publicIp: ip,
      countryCode: /^[A-Z]{2}$/.test(ccRaw) ? ccRaw : null,
      countryName: String(data.country || data.country_name || data.countryName || '').trim() || null,
      city: String(data.city || '').trim() || null,
      region: String(data.region || data.regionName || '').trim() || null,
      isp,
      checkedAt: Date.now(),
      viaProxy,
      proxyProtocol,
      error: null,
    };
  }

  async function fetchGeoViaBrowserPage(
    browserObj: unknown,
    pCfg: SessionProxyConfig,
    viaProxy: boolean,
  ): Promise<SessionGeoInfo | null> {
    const b = browserObj as {
      newPage?: () => Promise<WhatsAppPupPage & {
        goto?: (url: string, opts?: Record<string, unknown>) => Promise<unknown>;
        close?: () => Promise<void>;
        evaluate?: <T>(fn: () => T) => Promise<T>;
      }>;
    } | null;
    if (!b || typeof b.newPage !== 'function') return null;

    let tempPage: (WhatsAppPupPage & {
      goto?: (url: string, opts?: Record<string, unknown>) => Promise<unknown>;
      close?: () => Promise<void>;
      evaluate?: <T>(fn: () => T) => Promise<T>;
    }) | null = null;
    try {
      tempPage = await withTimeout(b.newPage(), 5000, 'newPageIp');
      if (
        viaProxy &&
        (pCfg.protocol === 'http' || pCfg.protocol === 'https') &&
        pCfg.username &&
        typeof tempPage.authenticate === 'function'
      ) {
        await tempPage
          .authenticate({
            username: pCfg.username,
            password: pCfg.password || '',
          })
          .catch(() => {});
      }

      const endpoints = [
        'https://ipwho.is/?fields=success,ip,country_code,country,city,region,connection',
        'https://ipapi.co/json/',
        'https://api.ipify.org?format=json',
      ];
      for (const endpoint of endpoints) {
        try {
          if (typeof tempPage.goto !== 'function' || typeof tempPage.evaluate !== 'function') break;
          await withTimeout(
            tempPage.goto(endpoint, { waitUntil: 'domcontentloaded', timeout: 7500 }),
            8000,
            'geoGoto',
          );
          const rawText = await withTimeout(
            tempPage.evaluate(() => (document.body ? document.body.innerText || document.body.textContent || '' : '')),
            2000,
            'geoBody',
          );
          const parsed = JSON.parse(String(rawText || '').trim()) as Record<string, unknown>;
          if (parsed && parsed.success !== false) {
            const mapped = mapGeoPayload(parsed, viaProxy, pCfg.protocol);
            if (mapped) return mapped;
          }
        } catch {
          // try next endpoint
        }
      }
      return null;
    } finally {
      if (tempPage && typeof tempPage.close === 'function') {
        await tempPage.close().catch(() => {});
      }
    }
  }

  async function fetchDirectGeoFromNode(): Promise<SessionGeoInfo | null> {
    const endpoints = [
      'https://ipwho.is/?fields=success,ip,country_code,country,city,region,connection',
      'https://ipapi.co/json/',
      'https://api.ipify.org?format=json',
    ];
    for (const endpoint of endpoints) {
      try {
        const resp = await fetch(endpoint, {
          headers: { Accept: 'application/json', 'User-Agent': 'Mozilla/5.0' },
          signal: AbortSignal.timeout(5500),
        });
        if (!resp.ok) continue;
        const parsed = (await resp.json()) as Record<string, unknown>;
        if (parsed && parsed.success !== false) {
          const mapped = mapGeoPayload(parsed, false, 'direct');
          if (mapped) return mapped;
        }
      } catch {
        // try next endpoint
      }
    }
    return null;
  }

  async function checkSessionPublicIp(
    sessionId: SessionId,
    { broadcast = true }: { broadcast?: boolean } = {},
  ): Promise<SessionGeoInfo | null> {
    const rt = sessionRuntimes.get(sessionId);
    const meta = sessionMetaMap.get(sessionId);
    if (!rt || !meta) return null;
    if (rt.ipLookupPending) return rt.ipInfo;

    const pCfg = sanitizeProxyConfig(meta.proxyConfig);
    const viaProxy = Boolean(pCfg.protocol !== 'direct' && pCfg.host && pCfg.port);
    rt.ipLookupPending = true;
    try {
      let result: SessionGeoInfo | null = null;
      const inst = rt.instance as (WhatsAppClientInstance & {
        pupBrowser?: unknown;
        pupPage?: WhatsAppPupPage & { browser?: () => unknown };
      }) | null;

      if (inst && !isPupPageDetached(inst)) {
        const browserObj =
          inst.pupBrowser ||
          (typeof inst.pupPage?.browser === 'function' ? inst.pupPage.browser() : null);
        if (browserObj) {
          result = await fetchGeoViaBrowserPage(browserObj, pCfg, viaProxy).catch(() => null);
        }
      }

      if (!result && !viaProxy) {
        result = await fetchDirectGeoFromNode().catch(() => null);
      }

      if (!result) {
        rt.ipInfo = {
          publicIp: rt.ipInfo?.viaProxy === viaProxy ? rt.ipInfo.publicIp : null,
          countryCode: rt.ipInfo?.viaProxy === viaProxy ? rt.ipInfo.countryCode : null,
          countryName: rt.ipInfo?.viaProxy === viaProxy ? rt.ipInfo.countryName : null,
          city: rt.ipInfo?.viaProxy === viaProxy ? rt.ipInfo.city : null,
          region: rt.ipInfo?.viaProxy === viaProxy ? rt.ipInfo.region : null,
          isp: rt.ipInfo?.viaProxy === viaProxy ? rt.ipInfo.isp : null,
          checkedAt: Date.now(),
          viaProxy,
          proxyProtocol: pCfg.protocol,
          error: viaProxy
            ? inst
              ? 'Proxy tidak merespons atau gagal terhubung ke layanan cek IP.'
              : 'Hubungkan sesi terlebih dahulu untuk memeriksa IP keluar proxy.'
            : 'Gagal memeriksa lokasi IP publik saat ini.',
        };
      } else {
        rt.ipInfo = result;
      }

      if (broadcast) {
        broadcastSessionsUpdate();
      }
      return rt.ipInfo;
    } finally {
      rt.ipLookupPending = false;
    }
  }

  async function fetchSavedPhoneContacts(targetSessionId: SessionId): Promise<{
    ok: boolean;
    sessionId: SessionId;
    label: string;
    total: number;
    contacts: Array<{ number: string; name: string }>;
    txtContent: string;
    error?: string;
  }> {
    const rt = sessionRuntimes.get(targetSessionId);
    const meta = sessionMetaMap.get(targetSessionId);
    const label = meta?.label || targetSessionId;
    if (!engineAvailable) {
      return {
        ok: false,
        sessionId: targetSessionId,
        label,
        total: 0,
        contacts: [],
        txtContent: '',
        error: ENGINE_UNAVAILABLE_MSG,
      };
    }
    if (!rt || !rt.isReady || !rt.instance) {
      return {
        ok: false,
        sessionId: targetSessionId,
        label,
        total: 0,
        contacts: [],
        txtContent: '',
        error: `${label} belum terhubung. Hubungkan sesi WhatsApp terlebih dahulu untuk mengambil kontak.`,
      };
    }

    const inst = rt.instance;
    const rawList: Array<{
      jid: string;
      number: string;
      name: string;
      isMyContact: boolean;
      isWAContact: boolean;
      isGroup: boolean;
    }> = [];

    // 1. Metode resmi whatsapp-web.js getContacts()
    if (typeof inst.getContacts === 'function') {
      try {
        const contacts = await withTimeout(inst.getContacts(), 15000, 'getContacts');
        if (Array.isArray(contacts)) {
          const extractStrJid = (val: unknown): string => {
            if (!val) return '';
            if (typeof val === 'string') return val.trim();
            if (typeof val === 'object') {
              const o = val as { _serialized?: string; user?: string; server?: string };
              if (typeof o._serialized === 'string' && o._serialized) return o._serialized.trim();
              if (typeof o.user === 'string' && typeof o.server === 'string') return `${o.user}@${o.server}`;
            }
            return '';
          };
          for (const c of contacts) {
            const cRec = c as unknown as Record<string, unknown>;
            const idObj = (c?.id || {}) as { _serialized?: string; user?: string; server?: string };
            const rawJid = String(idObj._serialized || '');
            const isGroup = Boolean(c?.isGroup) || idObj.server === 'g.us' || rawJid.endsWith('@g.us');
            const isLid =
              rawJid.endsWith('@lid') ||
              idObj.server === 'lid' ||
              Boolean(cRec?.isLID);
            const pnJid =
              extractStrJid(cRec?.phoneNumber) ||
              extractStrJid(cRec?.pn) ||
              extractStrJid(cRec?.__x_phoneNumber);
            const pnDigits =
              pnJid && !pnJid.endsWith('@lid') ? pnJid.split('@')[0].replace(/[^0-9]/g, '') : '';
            const lidCacheDigits =
              !pnDigits && isLid && rawJid ? rt.lidPhoneCache.get(rawJid)?.digits || '' : '';
            const rawIdUser = String(idObj.user || rawJid.split('@')[0] || '').replace(/[^0-9]/g, '');
            const candidateNum = String(c?.number || '').replace(/[^0-9]/g, '');
            let rawNum = pnDigits || lidCacheDigits;
            if (!rawNum && !isLid) {
              rawNum = candidateNum || rawIdUser;
            } else if (!rawNum && isLid && candidateNum && candidateNum !== rawIdUser) {
              rawNum = candidateNum;
            }
            const effectiveJid =
              pnJid && !pnJid.endsWith('@lid')
                ? pnJid
                : rawNum && isLid && rawNum !== rawIdUser
                  ? `${rawNum}@c.us`
                  : rawJid;
            const name = String(c?.name || c?.shortName || c?.pushname || '').trim();
            rawList.push({
              jid: effectiveJid,
              number: rawNum,
              name,
              isMyContact: Boolean(c?.isMyContact),
              isWAContact: Boolean(c?.isWAContact),
              isGroup,
            });
          }
        }
      } catch (err: unknown) {
        const msg = err instanceof Error ? err.message : String(err);
        console.warn(`[CONTACTS][${targetSessionId}] getContacts gagal (${msg}), mencoba fallback Store...`);
      }
    }

    // 2. Fallback langsung melalui Store.Contact / Webpack di halaman WhatsApp Web bila getContacts kosong/error
    if (rawList.length === 0 && inst.pupPage && !isPupPageDetached(inst)) {
      try {
        const pageContacts = await withTimeout(
          inst.pupPage.evaluate(async () => {
            type StoreContactShape = {
              getModelsArray?: () => Array<Record<string, unknown>>;
              models?: Array<Record<string, unknown>>;
            };
            const w = globalThis as unknown as {
              require?: (name: string) => Record<string, unknown> | undefined;
              webpackChunkwhatsapp_web_client?: unknown[];
              Store?: {
                Contact?: StoreContactShape;
              };
            };
            let storeContact: StoreContactShape | undefined = w.Store?.Contact;
            if (!storeContact && typeof w.require === 'function') {
              try {
                const mod = w.require('WAWebContactCollection');
                if (mod?.ContactCollection) {
                  storeContact = mod.ContactCollection as StoreContactShape;
                }
              } catch {
                // ignore
              }
            }
            if (!storeContact && Array.isArray(w.webpackChunkwhatsapp_web_client)) {
              try {
                let wpReq: { c?: Record<string, { exports?: unknown }> } | null = null;
                w.webpackChunkwhatsapp_web_client.push([
                  [`__wantap_contacts_${Date.now()}`],
                  {},
                  (r: unknown) => { wpReq = r as { c?: Record<string, { exports?: unknown }> }; },
                ]);
                const resolvedReq = wpReq as { c?: Record<string, { exports?: unknown }> } | null;
                const mods = resolvedReq?.c ? (Object.values(resolvedReq.c) as Array<{ exports?: unknown } | null>) : [];
                for (let i = 0; i < mods.length; i += 1) {
                  const expObj = mods[i]?.exports as Record<string, unknown> | undefined;
                  const cc = (expObj?.ContactCollection || expObj) as { getModelsArray?: unknown; models?: unknown; ContactCollection?: unknown } | undefined;
                  if (cc && typeof cc.getModelsArray === 'function' && Array.isArray((cc as { models?: unknown }).models)) {
                    storeContact = cc as StoreContactShape;
                    break;
                  }
                }
              } catch {
                // ignore
              }
            }
            const arr =
              typeof storeContact?.getModelsArray === 'function'
                ? storeContact.getModelsArray()
                : Array.isArray(storeContact?.models)
                  ? storeContact.models
                  : [];
            const extractStrJid = (val: unknown): string => {
              if (!val) return '';
              if (typeof val === 'string') return val;
              if (typeof val === 'object') {
                const o = val as { _serialized?: string; user?: string; server?: string };
                if (typeof o._serialized === 'string') return o._serialized;
                if (typeof o.user === 'string' && typeof o.server === 'string') return `${o.user}@${o.server}`;
                if (typeof o.user === 'string') return o.user;
              }
              return '';
            };
            const lidUtils = (w as unknown as { Store?: { LidUtils?: { getPhoneNumber?: (wid: unknown) => Promise<unknown> | unknown } } }).Store?.LidUtils;
            const results: Array<{
              jid: string;
              number: string;
              name: string;
              isMyContact: boolean;
              isWAContact: boolean;
              isGroup: boolean;
            }> = [];
            for (const c of arr) {
              const idObj = (c?.id || {}) as { _serialized?: string; user?: string; server?: string };
              const jid = String(idObj._serialized || '');
              const isGroup = Boolean(c?.isGroup) || idObj.server === 'g.us' || jid.endsWith('@g.us');
              const pnRaw = extractStrJid((c as { phoneNumber?: unknown; pn?: unknown })?.phoneNumber || (c as { pn?: unknown })?.pn);
              let resolvedNum = '';
              if (pnRaw.endsWith('@c.us') || pnRaw.endsWith('@s.whatsapp.net')) {
                resolvedNum = pnRaw.split('@')[0] || '';
              } else if (jid.endsWith('@c.us') || jid.endsWith('@s.whatsapp.net')) {
                resolvedNum = String(c?.number || idObj.user || jid.split('@')[0] || '');
              } else if (jid.endsWith('@lid')) {
                if (lidUtils && typeof lidUtils.getPhoneNumber === 'function' && c?.id) {
                  try {
                    const pnWid = await lidUtils.getPhoneNumber(c.id);
                    const pnStr = extractStrJid(pnWid);
                    if (pnStr.endsWith('@c.us') || pnStr.endsWith('@s.whatsapp.net')) {
                      resolvedNum = pnStr.split('@')[0] || '';
                    }
                  } catch {
                    // ignore
                  }
                }
                if (!resolvedNum && typeof c?.number === 'string' && c.number.replace(/[^0-9]/g, '') !== String(idObj.user || '').replace(/[^0-9]/g, '')) {
                  resolvedNum = c.number;
                }
              } else {
                resolvedNum = String(c?.number || idObj.user || '');
              }
              const nm = String(c?.name || c?.shortName || c?.pushname || c?.verifiedName || '').trim();
              results.push({
                jid,
                number: resolvedNum,
                name: nm,
                isMyContact: Boolean(c?.isMyContact || c?.isAddressBookContact),
                isWAContact: Boolean(c?.isWAContact),
                isGroup,
              });
            }
            return results;
          }),
          12000,
          'storeContacts',
        );
        if (Array.isArray(pageContacts)) {
          rawList.push(...pageContacts);
        }
      } catch (err: unknown) {
        const msg = err instanceof Error ? err.message : String(err);
        console.warn(`[CONTACTS][${targetSessionId}] Store fallback gagal: ${msg}`);
      }
    }

    const filterValid = (onlySaved: boolean) => {
      const seen = new Map<string, { name: string; isFromCus: boolean }>();
      for (const item of rawList) {
        if (item.isGroup) continue;
        if (
          item.jid.endsWith('@g.us') ||
          item.jid.endsWith('@broadcast') ||
          item.jid.endsWith('@newsletter') ||
          item.jid === 'status@broadcast'
        ) {
          continue;
        }
        const itemNumDigits = String(item.number || '').replace(/[^0-9]/g, '');
        const itemJidUser = String(item.jid.split('@')[0] || '').replace(/[^0-9]/g, '');
        if (item.jid.endsWith('@lid')) {
          // Hanya izinkan kontak @lid jika sudah berhasil di-resolve ke nomor telepon asli yang berbeda dari ID LID
          if (!itemNumDigits || itemNumDigits === itemJidUser || !/^[0-9]{7,15}$/.test(itemNumDigits)) {
            continue;
          }
        }
        if (onlySaved && !item.isMyContact && !item.name) continue;
        const cleaned = cleanAndFormatNumber(item.number);
        if (!cleaned || cleaned.length < 7 || cleaned.length > 15 || !/^[0-9]+$/.test(cleaned)) continue;
        const isFromCus = item.jid.endsWith('@c.us') || item.jid.endsWith('@s.whatsapp.net');
        const prev = seen.get(cleaned);
        if (!prev) {
          seen.set(cleaned, { name: item.name || '', isFromCus });
        } else if ((!prev.name && item.name) || (isFromCus && !prev.isFromCus)) {
          seen.set(cleaned, { name: prev.name || item.name || '', isFromCus: prev.isFromCus || isFromCus });
        }
      }

      // Buang duplikat bayangan LID (mis. nama sama persis: 1 nomor asli <=13 digit & 1 ID LID 14-15 digit)
      const byName = new Map<string, Array<{ number: string; name: string }>>();
      for (const [number, meta] of seen.entries()) {
        const normName = (meta.name || '').trim().toLowerCase();
        if (!normName || /^[+0-9\s\-()]+$/.test(normName)) continue;
        const arr = byName.get(normName) || [];
        arr.push({ number, name: meta.name });
        byName.set(normName, arr);
      }
      for (const group of byName.values()) {
        if (group.length < 2) continue;
        const hasStandardPhone = group.some((x) => x.number.length >= 8 && x.number.length <= 13);
        if (!hasStandardPhone) continue;
        for (const x of group) {
          if (x.number.length >= 14) {
            seen.delete(x.number);
          }
        }
      }

      const result = Array.from(seen.entries())
        .map(([number, meta]) => ({ number, name: meta.name }))
        .sort((a, b) => (a.name || a.number).localeCompare(b.name || b.number));
      return result;
    };

    let contacts = filterValid(true);
    if (contacts.length === 0) {
      contacts = filterValid(false);
    }

    const txtContent = contacts.map((c) => c.number).join('\n');
    return {
      ok: true,
      sessionId: targetSessionId,
      label,
      total: contacts.length,
      contacts,
      txtContent,
    };
  }

  let client: WhatsAppClientInstance | null = null;
  let connectionState: 'initializing' | 'qr' | 'ready' | 'disconnected' | 'engine_unavailable' =
    engineAvailable ? 'initializing' : 'engine_unavailable';
  let isClientReady = false;
  let isInitializingClient = false;
  let latestQrDataUrl: string | null = null;
  let latestPairingCode: string | null = null;
  let latestPairingPhone: string | null = null;
  let reconnectTimer: ReturnType<typeof setTimeout> | null = null;

  function syncActiveSessionPointers() {
    const rt = sessionRuntimes.get(activeSessionId)!;
    client = rt.instance;
    isClientReady = rt.isReady;
    isInitializingClient = rt.isInitializing;
    latestQrDataUrl = rt.qrCodeUrl;
    latestPairingCode = rt.pairingCode;
    latestPairingPhone = rt.pairingPhone;
    profilePicCache = rt.profilePicCache;
    lidPhoneCache = rt.lidPhoneCache;
    messageAckMetaMap = rt.messageAckMetaMap;
    recentCallLogs = rt.recentCallLogs;
    if (!engineAvailable) {
      connectionState = 'engine_unavailable';
    } else if (rt.isReady) {
      connectionState = 'ready';
    } else if (rt.status === 'qr') {
      connectionState = 'qr';
    } else if (rt.status === 'initializing' || rt.isInitializing) {
      connectionState = 'initializing';
    } else {
      connectionState = 'disconnected';
    }
  }

  const serverStats = {
    startedAt: Date.now(),
    recoveredErrors: 0,
    autoReconnects: 0,
    watchdogRepairs: 0,
    lastRecoveryAt: 0,
    lastRecoveryMessage: '',
  };

  const currentScan: {
    isActive: boolean;
    type: 'mass' | 'instant' | null;
    numbers: string[];
    index: number;
    ownerSocketId: string | null;
    isPaused: boolean;
    resumePromiseResolve: (() => void) | null;
    cancelRequested: boolean;
    nextTimer: ReturnType<typeof setTimeout> | null;
    waitingForFailover: boolean;
    failoverSince: number;
    failoverTimer: ReturnType<typeof setTimeout> | null;
    retryCount: number;
  } = {
    isActive: false,
    type: null,
    numbers: [],
    index: 0,
    ownerSocketId: null,
    isPaused: false,
    resumePromiseResolve: null,
    cancelRequested: false,
    nextTimer: null,
    waitingForFailover: false,
    failoverSince: 0,
    failoverTimer: null,
    retryCount: 0,
  };

  const currentSend: {
    isActive: boolean;
    ownerSocketId: string | null;
    cancelRequested: boolean;
  } = {
    isActive: false,
    ownerSocketId: null,
    cancelRequested: false,
  };

  let consecutiveInitFailures = 0;

  const attachedPupPages = new WeakSet<object>();

  function isTransientPuppeteerError(err: unknown): boolean {
    const msg = err instanceof Error ? err.message : String(err ?? '');
    return /detached\s*frame|frame.*detached|Attempted to use detached|Execution context was destroyed|Target closed|Session closed|Protocol error|browser has disconnected|page has been closed|Page crashed|Most likely the page has been closed|Evaluation failed|Runtime\.callFunctionOn|Cannot read properties of undefined \(reading 'evaluate'\)|WebSocket is not open|ERR_NETWORK|ERR_INTERNET_DISCONNECTED|ERR_CONNECTION_RESET|ERR_CONNECTION_CLOSED/i.test(
      msg,
    );
  }

  function isPupPageDetached(inst: WhatsAppClientInstance | null | undefined): boolean {
    if (!inst) return false;
    try {
      const browser = inst.pupBrowser;
      if (browser && typeof browser.isConnected === 'function' && !browser.isConnected()) {
        return true;
      }
      const page = inst.pupPage;
      if (!page) return false;
      if (typeof page.isClosed === 'function' && page.isClosed()) {
        return true;
      }
      if (typeof page.mainFrame === 'function') {
        const mainFrame = page.mainFrame();
        if (!mainFrame) return true;
        if (typeof mainFrame.isDetached === 'function' && mainFrame.isDetached()) {
          return true;
        }
      }
    } catch {
      return true;
    }
    return false;
  }

  function attachPupPageHealthListeners(sessionId: SessionId, inst: WhatsAppClientInstance) {
    const page = inst.pupPage;
    if (!page || typeof page.on !== 'function' || attachedPupPages.has(page)) return;
    attachedPupPages.add(page);

    const onDeadPage = (reason: string) => {
      const rt = sessionRuntimes.get(sessionId);
      if (!rt || rt.instance !== inst || rt.intentionalLogout || !rt.isReady) return;
      if (sessionId === activeSessionId && !isRecoveringFromCrash) {
        console.warn(`[${sessionId}] Halaman Chromium (${reason}) saat sesi terhubung. Memulai pemulihan otomatis...`);
        handleTransientPuppeteerCrash(`pupPage.${reason}`, new Error(`Attempted to use detached Frame (${reason})`));
      }
    };

    try {
      page.on('close', () => onDeadPage('close'));
      page.on('crash', () => onDeadPage('crash'));
    } catch {
      // Abaikan jika event listener gagal dipasang
    }
  }

  function isWhatsAppInjectionError(err: unknown): boolean {
    const msg = err instanceof Error ? err.message : String(err ?? '');
    return /window\.require is not a function|reading 'createWid'|WidFactory|WAWebQueryExistsJob:missing|WWebJS is not defined|Store is not defined|reading 'getNumberId'|reading 'isRegisteredUser'|reading 'getChats'|reading 'getChat'|reading 'getChatModel'|reading 'getMessageModel'|reading 'getMessages'|reading 'serializeChat'|Cannot read properties of (?:null|undefined) \(reading '(createWid|getChats|getChat|WidFactory)'\)/i.test(
      msg,
    );
  }

  async function inspectAndRepairPage(
    targetInstance: WhatsAppClientInstance | null,
    timeoutMs = 4500,
  ): Promise<{
    pageAlive: boolean;
    hasAppShell: boolean;
    hasBridge: boolean;
    hasWidFactory: boolean;
    repairedNow: boolean;
  }> {
    if (!targetInstance || !targetInstance.pupPage || isPupPageDetached(targetInstance)) {
      return { pageAlive: false, hasAppShell: false, hasBridge: false, hasWidFactory: false, repairedNow: false };
    }
    try {
      return await withTimeout(
        targetInstance.pupPage.evaluate(() => {
          const w = globalThis as unknown as {
            require?: (name: string) => Record<string, unknown> | undefined;
            webpackChunkwhatsapp_web_client?: unknown[];
            mR?: { findModule?: (query: unknown) => Array<Record<string, unknown>> };
            WWebJS?: { getChats?: unknown; getNumberId?: unknown };
            Store?: Record<string, unknown> & { WidFactory?: { createWid?: unknown }; Chat?: unknown };
          };
          const safeReq = (name: string): Record<string, unknown> | null => {
            try {
              if (typeof w.require === 'function') {
                const mod = w.require(name);
                if (mod && (typeof mod === 'object' || typeof mod === 'function')) return mod;
              }
            } catch {
              return null;
            }
            return null;
          };
          let cachedMods: Array<{ exports?: unknown } | null> | null = null;
          const getWebpackModules = (): Array<{ exports?: unknown } | null> => {
            if (cachedMods) return cachedMods;
            try {
              const chunks = w.webpackChunkwhatsapp_web_client;
              if (!Array.isArray(chunks)) return [];
              let wpReq: { c?: Record<string, { exports?: unknown }> } | null = null;
              const probeId = `__wantap_probe_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`;
              chunks.push([[probeId], {}, (r: unknown) => { wpReq = r as { c?: Record<string, { exports?: unknown }> }; }]);
              const resolvedReq = wpReq as { c?: Record<string, { exports?: unknown }> } | null;
              const cache = resolvedReq?.c;
              cachedMods = cache && typeof cache === 'object'
                ? (Object.values(cache) as Array<{ exports?: unknown } | null>)
                : [];
              return cachedMods;
            } catch {
              cachedMods = [];
              return cachedMods;
            }
          };
          const findWebpackExport = (
            predicate: (exp: Record<string, unknown>) => boolean,
          ): Record<string, unknown> | null => {
            const mods = getWebpackModules();
            for (let i = 0; i < mods.length; i += 1) {
              const rawExp = mods[i]?.exports;
              if (!rawExp || (typeof rawExp !== 'object' && typeof rawExp !== 'function')) continue;
              const expObj = rawExp as Record<string, unknown>;
              try {
                if (predicate(expObj)) return expObj;
                if (expObj.default && (typeof expObj.default === 'object' || typeof expObj.default === 'function')) {
                  const defObj = expObj.default as Record<string, unknown>;
                  if (predicate(defObj)) return defObj;
                }
              } catch {
                // ignore
              }
            }
            return null;
          };
          const findMrModule = (propName: string): Record<string, unknown> | null => {
            try {
              if (w.mR && typeof w.mR.findModule === 'function') {
                const res = w.mR.findModule((m: Record<string, unknown>) => m && typeof m[propName] === 'function');
                if (Array.isArray(res) && res[0]) return res[0];
              }
            } catch {
              return null;
            }
            return null;
          };

          let repairedNow = false;
          const currentWidFactory = w.Store?.WidFactory;
          if (!currentWidFactory || typeof currentWidFactory.createWid !== 'function') {
            const wfMod = safeReq('WAWebWidFactory');
            const widMod = safeReq('WAWebWid');
            const wfDirect =
              (wfMod && typeof wfMod.createWid === 'function' ? wfMod : null) ||
              (wfMod?.default && typeof (wfMod.default as Record<string, unknown>).createWid === 'function'
                ? (wfMod.default as Record<string, unknown>)
                : null) ||
              (widMod && typeof widMod.createWid === 'function' ? widMod : null) ||
              findMrModule('createWid') ||
              findWebpackExport((exp) => typeof exp.createWid === 'function' && typeof exp.isWidlike === 'function') ||
              findWebpackExport((exp) => typeof exp.createWid === 'function');

            let repaired: Record<string, unknown> | null = wfDirect;
            if (!repaired) {
              // Cari kelas native Wid (new Wid(str)) di modul WA Web bila createWid tidak diekspos langsung
              const widCtorMod =
                (widMod && typeof (widMod as unknown as { prototype?: { isUser?: unknown } }).prototype?.isUser === 'function'
                  ? widMod
                  : null) ||
                (widMod?.Wid && typeof (widMod.Wid as { prototype?: { isUser?: unknown } }).prototype?.isUser === 'function'
                  ? (widMod.Wid as Record<string, unknown>)
                  : null) ||
                findWebpackExport((exp) => {
                  const p = (exp as { prototype?: Record<string, unknown> }).prototype;
                  return Boolean(p && typeof p.isUser === 'function' && typeof p.isGroup === 'function' && typeof p.toJid === 'function');
                });
              if (typeof widCtorMod === 'function') {
                const WidCtor = widCtorMod as unknown as new (id: string) => unknown;
                repaired = {
                  createWid: (idStr: string) => new WidCtor(String(idStr)),
                  createWidFromWidLike: (idLike: unknown) => {
                    const s =
                      typeof idLike === 'string'
                        ? idLike
                        : String((idLike as { _serialized?: string })?._serialized || idLike || '');
                    return new WidCtor(s);
                  },
                };
              }
            }

            if (repaired) {
              if (!w.Store || typeof w.Store !== 'object') {
                w.Store = {} as NonNullable<typeof w.Store>;
              }
              w.Store.WidFactory = repaired as { createWid?: unknown };
              repairedNow = true;
            }
          }

          const hasAppShell = Boolean(
            document.querySelector(
              '#pane-side, [data-testid="chat-list"], #app .two, [data-testid="conversation-panel-wrapper"]',
            ),
          );
          const hasWidFactory = Boolean(
            w.Store && w.Store.WidFactory && typeof w.Store.WidFactory.createWid === 'function',
          );
          const hasBridge = Boolean(
            w.Store ||
              typeof w.require === 'function' ||
              (w.WWebJS && (typeof w.WWebJS.getNumberId === 'function' || typeof w.WWebJS.getChats === 'function')),
          );
          return { pageAlive: true, hasAppShell, hasBridge, hasWidFactory, repairedNow };
        }),
        timeoutMs,
        'inspectAndRepairPage',
      );
    } catch {
      return { pageAlive: false, hasAppShell: false, hasBridge: false, hasWidFactory: false, repairedNow: false };
    }
  }

  async function waitForPageInjection(maxWaitMs = 6000): Promise<boolean> {
    const activeClient = client;
    if (!activeClient || !activeClient.pupPage) return false;
    const deadline = Date.now() + maxWaitMs;
    while (Date.now() < deadline) {
      const state = await inspectAndRepairPage(activeClient, 3500);
      if (!state.pageAlive) return false;
      if (state.hasWidFactory && state.hasBridge) return true;
      await new Promise((r) => setTimeout(r, 500));
    }
    return false;
  }

  function isRecoverableRuntimeError(err: unknown): boolean {
    const msg = err instanceof Error ? err.message : String(err ?? '');
    const code = (err as { code?: string } | null)?.code || '';
    if (/^(ECONNRESET|EPIPE|EBUSY|ENOENT|EPERM|ETIMEDOUT|ENOTFOUND|EAI_AGAIN|ECONNREFUSED|ERR_HTTP_HEADERS_SENT|ERR_STREAM_DESTROYED|ENOTEMPTY)$/.test(code)) {
      return true;
    }
    return /ECONNRESET|EPIPE|EBUSY|ETIMEDOUT|ENOTFOUND|EAI_AGAIN|socket hang up|write after end|ERR_HTTP_HEADERS_SENT/i.test(msg);
  }

  function isWaitingTimeoutError(err: unknown): boolean {
    const msg = err instanceof Error ? err.message : String(err ?? '');
    return /Waiting failed|timeout.*exceeded|Navigation timeout|auth timeout|ERR_TIMED_OUT/i.test(msg);
  }

  function getReconnectDelayMs(consecutiveFailures: number, baseMs = 4000): number {
    const exp = Math.min(Math.max(0, consecutiveFailures), 5);
    return Math.min(30000, Math.round(baseMs * Math.pow(1.45, exp)));
  }

  async function removeDirSafely(targetDir: string, retries = 4) {
    for (let attempt = 1; attempt <= retries; attempt++) {
      try {
        if (fs.existsSync(targetDir)) {
          fs.rmSync(targetDir, { recursive: true, force: true });
        }
        return true;
      } catch (err: unknown) {
        const msg = err instanceof Error ? err.message : String(err);
        if (attempt < retries) {
          await new Promise((r) => setTimeout(r, 800));
        } else {
          console.warn(`[WARN] Gagal menghapus folder ${path.basename(targetDir)}: ${msg}`);
        }
      }
    }
    return false;
  }

  function isBrowserAlreadyRunningError(err: unknown): boolean {
    const msg = err instanceof Error ? err.message : String(err ?? '');
    return /already running for|use a different .?userDataDir|stop the running browser|user data directory is already in use|processsingleton|singletonlock|failed to launch.*singleton|lockfile/i.test(
      msg,
    );
  }

  function cleanStaleBrowserLocks(sessionId: SessionId = activeSessionId) {
    const profileDir = getSessionProfileDir(sessionId);
    const lockCandidates = [
      path.join(profileDir, 'SingletonLock'),
      path.join(profileDir, 'SingletonSocket'),
      path.join(profileDir, 'SingletonCookie'),
      path.join(profileDir, 'lockfile'),
      path.join(profileDir, 'DevToolsActivePort'),
      path.join(profileDir, 'Default', 'LOCK'),
      path.join(profileDir, 'Default', 'SingletonLock'),
      path.join(profileDir, 'Default', 'SingletonSocket'),
      path.join(profileDir, 'Default', 'SingletonCookie'),
    ];
    for (const lockPath of lockCandidates) {
      try {
        // Jangan pakai fs.existsSync karena SingletonLock Chrome adalah broken symlink pada Linux/macOS
        fs.rmSync(lockPath, { force: true });
      } catch {
        // Biarkan jika masih dipakai proses OS aktif
      }
    }
  }

  function killOrphanedBrowsersForProfile(profileDir: string): number {
    let killedCount = 0;
    try {
      const resolvedRoot = path.resolve(SESSION_DIR);
      const resolvedProfile = path.resolve(profileDir);
      if (
        !resolvedProfile ||
        resolvedProfile === resolvedRoot ||
        !resolvedProfile.startsWith(resolvedRoot + path.sep)
      ) {
        return 0;
      }
      const rawBase = path.basename(resolvedProfile);
      const safeProfileBase = /^session-wantap-session-[a-z0-9_-]+$/i.test(rawBase) ? rawBase.toLowerCase() : '';

      if (process.platform === 'win32') {
        const psScript = [
          '$target = $env:WANTAP_PROFILE_DIR',
          '$base = $env:WANTAP_PROFILE_BASE',
          '$selfPid = [int]$env:WANTAP_SELF_PID',
          'if (-not $target) { exit 0 }',
          '$targetNorm = $target.ToLowerInvariant().Replace("/", "\\")',
          '$baseToken = if ($base) { $base.ToLowerInvariant() } else { "" }',
          'Get-CimInstance Win32_Process | Where-Object {',
          '  $_.ProcessId -ne $selfPid -and $_.Name -match "^(chrome|chromium|msedge|chrome-headless-shell)(\\.exe)?$" -and $_.CommandLine -and (',
          '    $_.CommandLine.ToLowerInvariant().Replace("/", "\\").Contains($targetNorm) -or',
          '    ($baseToken -and $_.CommandLine.ToLowerInvariant().Contains($baseToken))',
          '  )',
          '} | ForEach-Object {',
          '  $procId = [int]$_.ProcessId',
          '  try { & taskkill /PID $procId /T /F *> $null } catch {}',
          '  try { Stop-Process -Id $procId -Force -ErrorAction SilentlyContinue } catch {}',
          '  Write-Output $procId',
          '}',
        ].join('\n');
        const out = execFileSync('powershell', ['-NoProfile', '-NonInteractive', '-Command', psScript], {
          encoding: 'utf8',
          timeout: 12000,
          stdio: ['ignore', 'pipe', 'ignore'],
          env: {
            ...process.env,
            WANTAP_PROFILE_DIR: resolvedProfile,
            WANTAP_PROFILE_BASE: safeProfileBase,
            WANTAP_SELF_PID: String(process.pid),
          },
        }).trim();
        if (out) {
          killedCount = out.split(/\r?\n/).filter((l) => /^\d+$/.test(l.trim())).length;
        }
      } else {
        const out = execFileSync('ps', ['-eo', 'pid=,args='], {
          encoding: 'utf8',
          timeout: 5000,
          stdio: ['ignore', 'pipe', 'ignore'],
        });
        const targetLower = resolvedProfile.toLowerCase();
        for (const rawLine of out.split('\n')) {
          const line = rawLine.trim();
          const match = /^(\d+)\s+(.*)$/.exec(line);
          if (!match) continue;
          const pid = Number(match[1]);
          const args = match[2];
          if (!Number.isFinite(pid) || pid <= 1 || pid === process.pid) continue;
          const argsLower = args.toLowerCase();
          const isBrowser =
            argsLower.includes('chrome') ||
            argsLower.includes('chromium') ||
            argsLower.includes('msedge') ||
            argsLower.includes('chrome-headless-shell');
          const matchesProfile =
            argsLower.includes(targetLower) || (safeProfileBase.length > 0 && argsLower.includes(safeProfileBase));
          if (!isBrowser || !matchesProfile) continue;
          try {
            process.kill(pid, 'SIGKILL');
            killedCount += 1;
          } catch {
            // Proses sudah keluar
          }
        }
      }
      if (killedCount > 0) {
        console.warn(`[LOCK-REPAIR] Menghentikan ${killedCount} proses browser sisa yang mengunci ${path.basename(resolvedProfile)}.`);
      }
    } catch (err: unknown) {
      const msg = err instanceof Error ? err.message : String(err);
      console.warn('[LOCK-REPAIR] Pemeriksaan proses browser sisa gagal:', msg);
    }
    return killedCount;
  }

  async function releaseBrowserProfileLock(sessionId: SessionId = activeSessionId, forceKillOrphans = true): Promise<number> {
    const profileDir = getSessionProfileDir(sessionId);
    let killed = 0;
    if (forceKillOrphans) {
      killed = killOrphanedBrowsersForProfile(profileDir);
      if (killed > 0) {
        await new Promise<void>((resolve) => setTimeout(resolve, 1100));
      }
    }
    cleanStaleBrowserLocks(sessionId);
    if (killed > 0) {
      await new Promise<void>((resolve) => setTimeout(resolve, 350));
      cleanStaleBrowserLocks(sessionId);
    }
    return killed;
  }

  interface CachedInboxContact {
    id: string;
    jid: string;
    name: string;
    phoneDigits: string;
    profilePicUrl: string | null;
    isCustom?: boolean;
    isMyContact?: boolean;
    pushname?: string;
  }
  interface CachedInboxStoryItem {
    id: string;
    type: string;
    body: string;
    caption: string;
    backgroundColor: string;
    timestamp: number;
    isFromMe: boolean;
    hasMedia: boolean;
    viewed: boolean;
    mimetype: string;
    thumbnail?: string | null;
  }
  interface CachedInboxStoryGroup {
    authorId: string;
    name: string;
    phoneDigits: string;
    profilePicUrl: string | null;
    hasUnviewed: boolean;
    latestTimestamp: number;
    items: CachedInboxStoryItem[];
  }
  interface CachedWizardGroup {
    id: string;
    name: string;
    participantCount: number;
  }
  interface LiveStoryEntry {
    authorId: string;
    name: string;
    phoneDigits: string;
    item: CachedInboxStoryItem;
  }
  const sessionContactsCache = new Map<SessionId, { list: CachedInboxContact[]; expiresAt: number }>();
  const sessionGroupsCache = new Map<SessionId, { list: CachedWizardGroup[]; expiresAt: number }>();
  const sessionStoriesCache = new Map<SessionId, { list: CachedInboxStoryGroup[]; expiresAt: number }>();
  const sessionLiveStoriesMap = new Map<SessionId, Map<string, LiveStoryEntry>>();
  const storiesFetchInFlight = new Map<SessionId, Promise<{ stories: CachedInboxStoryGroup[]; stale?: boolean; error?: string }>>();
  const storyMediaInFlight = new Map<string, Promise<{ storyId: string; mimetype?: string; dataUrl?: string; error?: string }>>();
  const storyMediaMemoryCache = new Map<string, { dataUrl: string; mimetype: string; expiresAt: number }>();
  const GROUPS_CACHE_TTL_MS = 60 * 1000;
  const LIVE_STORY_TTL_MS = 36 * 60 * 60 * 1000;
  const LIVE_STORY_MAX_PER_SESSION = 200;
  const STORY_LIST_CACHE_TTL_MS = 90 * 1000;
  const STORY_EMPTY_CACHE_TTL_MS = 5 * 1000;
  const recordLiveStory = (sid: SessionId, entry: LiveStoryEntry) => {
    if (!sid || !entry.authorId || !entry.item?.id) return;
    let map = sessionLiveStoriesMap.get(sid);
    if (!map) {
      map = new Map<string, LiveStoryEntry>();
      sessionLiveStoriesMap.set(sid, map);
    }
    map.set(entry.item.id, entry);
    const cutoffSec = Math.floor((Date.now() - LIVE_STORY_TTL_MS) / 1000);
    for (const [k, v] of map.entries()) {
      if (v.item.timestamp > 0 && v.item.timestamp < cutoffSec) map.delete(k);
    }
    while (map.size > LIVE_STORY_MAX_PER_SESSION) {
      const oldestKey = map.keys().next().value;
      if (!oldestKey) break;
      map.delete(oldestKey);
    }
    sessionStoriesCache.delete(sid);
  };
  const STORY_MEDIA_CACHE_MAX = 45;
  const setStoryMediaCacheEntry = (key: string, dataUrl: string, mimetype: string) => {
    if (storyMediaMemoryCache.has(key)) storyMediaMemoryCache.delete(key);
    storyMediaMemoryCache.set(key, { dataUrl, mimetype, expiresAt: Date.now() + 10 * 60 * 1000 });
    while (storyMediaMemoryCache.size > STORY_MEDIA_CACHE_MAX) {
      const oldestKey = storyMediaMemoryCache.keys().next().value;
      if (!oldestKey) break;
      storyMediaMemoryCache.delete(oldestKey);
    }
  };
  const chatMediaInFlight = new Map<string, Promise<{ chatId: string; messageId: string; sessionId: SessionId; mimetype?: string; dataUrl?: string; filename?: string | null; cached?: boolean; error?: string }>>();
  const chatMediaMemoryCache = new Map<string, { dataUrl: string; mimetype: string; filename: string | null; expiresAt: number }>();
  const CHAT_MEDIA_CACHE_MAX = 24;
  const CHAT_MEDIA_CACHE_TTL_MS = 15 * 60 * 1000;
  const CHAT_MEDIA_CACHE_MAX_CHARS = 12_000_000;
  const setChatMediaCacheEntry = (key: string, dataUrl: string, mimetype: string, filename: string | null) => {
    if (dataUrl.length > CHAT_MEDIA_CACHE_MAX_CHARS) return;
    if (chatMediaMemoryCache.has(key)) chatMediaMemoryCache.delete(key);
    chatMediaMemoryCache.set(key, { dataUrl, mimetype, filename, expiresAt: Date.now() + CHAT_MEDIA_CACHE_TTL_MS });
    while (chatMediaMemoryCache.size > CHAT_MEDIA_CACHE_MAX) {
      const oldestKey = chatMediaMemoryCache.keys().next().value;
      if (!oldestKey) break;
      chatMediaMemoryCache.delete(oldestKey);
    }
  };

  let isRecoveringFromCrash = false;
  const recoveringSessions = new Map<SessionId, number>();
  const RECOVER_LOCK_TTL_MS = 18000;
  function refreshRecoveringFlag() {
    const now = Date.now();
    for (const [sid, ts] of recoveringSessions.entries()) {
      if (now - ts > RECOVER_LOCK_TTL_MS) recoveringSessions.delete(sid);
    }
    isRecoveringFromCrash = recoveringSessions.size > 0;
  }
  function handleTransientPuppeteerCrash(source: string, err: unknown, targetSessionId?: SessionId) {
    const msg = err instanceof Error ? err.message : String(err ?? '');
    serverStats.recoveredErrors += 1;
    serverStats.lastRecoveryAt = Date.now();
    serverStats.lastRecoveryMessage = `[${source}] ${msg.slice(0, 120)}`;
    console.warn(`[WARN] Gangguan browser/Puppeteer (${source}) ditangani otomatis: ${msg}`);
    if (!engineAvailable) return;
    const crashedId: SessionId = targetSessionId && sessionRuntimes.has(targetSessionId) ? targetSessionId : activeSessionId;
    refreshRecoveringFlag();
    if (recoveringSessions.has(crashedId)) return;
    recoveringSessions.set(crashedId, Date.now());
    refreshRecoveringFlag();
    const rt = sessionRuntimes.get(crashedId)!;
    const meta = sessionMetaMap.get(crashedId)!;
    const wasActive = crashedId === activeSessionId;
    const crashedBeforeReady = !rt.isReady;
    if (wasActive && currentScan.isActive && !currentScan.cancelRequested) {
      pauseScanForFailover(`Koneksi ${meta.label} terputus sementara — memulihkan & melanjutkan pemindaian...`);
    }
    if (wasActive) {
      cancelActiveSend('Koneksi browser WhatsApp terputus sementara.');
    }
    rt.profilePicCache.clear();
    rt.isReady = false;
    rt.isInitializing = false;
    rt.hasAuthenticated = false;
    rt.initStartedAt = 0;
    rt.qrCodeUrl = null;
    rt.pairingCode = null;
    rt.pairingPhone = null;
    rt.status = 'disconnected';
    rt.lastFailedAt = Date.now();
    meta.lastDisconnectedAt = Date.now();
    meta.lastDisconnectReason = msg.slice(0, 140);
    if (crashedBeforeReady) {
      rt.consecutiveInitFailures += 1;
    }
    if (wasActive) syncActiveSessionPointers();
    saveSessionsMetadata();
    broadcastSessionsUpdate();
    io.emit('self_heal_notice', {
      type: 'warning',
      title: 'Auto-Heal Aktif',
      message: `Koneksi ${meta.label} mengalami gangguan frame browser. Sistem sedang memperbaiki & menyambungkan ulang otomatis tanpa menghapus sesi.`,
    });
    if (wasActive) {
      io.emit('whatsapp_disconnected', {
        sessionId: crashedId,
        reason: `Sesi ${meta.label} terputus sementara. Memulihkan otomatis (Auto-Heal)...`,
      });
    }
    const inst = rt.instance;
    rt.instance = null;
    safeDestroyInstance(inst)
      .then(async () => {
        await withTimeout(releaseBrowserProfileLock(crashedId, true), 6000, 'releaseLock').catch(() => {});
        cleanStaleBrowserLocks(crashedId);
      })
      .catch(() => {})
      .finally(async () => {
        try {
          if (wasActive) {
            const failedOver = await withTimeout(
              attemptAutoFailover(crashedId, msg.slice(0, 120)),
              12000,
              'autoFailover',
            ).catch(() => false);
            if (!failedOver) {
              const delayMs = getReconnectDelayMs(Math.min(rt.consecutiveInitFailures, 3), 2500);
              scheduleSessionReconnect(crashedId, delayMs);
            }
          } else {
            const delayMs = getReconnectDelayMs(Math.min(rt.consecutiveInitFailures, 3), 3500);
            scheduleSessionReconnect(crashedId, delayMs);
          }
        } finally {
          recoveringSessions.delete(crashedId);
          refreshRecoveringFlag();
        }
      });
  }

  process.on('unhandledRejection', (reason: unknown) => {
    serverStats.recoveredErrors += 1;
    serverStats.lastRecoveryAt = Date.now();
    const msg = reason instanceof Error ? reason.message : String(reason);
    serverStats.lastRecoveryMessage = `[unhandledRejection] ${msg.slice(0, 120)}`;
    if (isTransientPuppeteerError(reason) || isWaitingTimeoutError(reason)) {
      handleTransientPuppeteerCrash('unhandledRejection', reason);
      return;
    }
    if (isRecoverableRuntimeError(reason)) {
      console.warn('[WARN] Recoverable unhandledRejection ditangani tanpa crash:', msg);
      return;
    }
    console.error('[ERROR] Unhandled promise rejection (server tetap berjalan):', msg);
  });

  process.on('uncaughtException', (err: Error) => {
    serverStats.recoveredErrors += 1;
    serverStats.lastRecoveryAt = Date.now();
    const msg = err instanceof Error ? err.message : String(err);
    serverStats.lastRecoveryMessage = `[uncaughtException] ${msg.slice(0, 120)}`;
    const code = (err as { code?: string } | null)?.code;
    if (code === 'EADDRINUSE') {
      if (typeof handlePortInUseAndRestart === 'function') {
        handlePortInUseAndRestart(PORT);
        return;
      }
      console.error('[FATAL] Port sudah dipakai proses lain (EADDRINUSE):', msg);
      process.exit(1);
    }
    if (isTransientPuppeteerError(err) || isWaitingTimeoutError(err)) {
      handleTransientPuppeteerCrash('uncaughtException', err);
      return;
    }
    if (isRecoverableRuntimeError(err)) {
      console.warn('[WARN] Recoverable uncaughtException ditangani tanpa crash:', msg);
      return;
    }
    console.error('[ERROR] Uncaught exception ditangani (server dijaga tetap online):', msg);
    if (engineAvailable && !isRecoveringFromCrash) {
      const rt = sessionRuntimes.get(activeSessionId);
      if (rt && !rt.isReady && !rt.isInitializing && !rt.reconnectTimer) {
        scheduleSessionReconnect(activeSessionId, 4000);
      }
    }
  });

  function clearSessionReconnectTimer(sessionId: SessionId) {
    const rt = sessionRuntimes.get(sessionId);
    if (rt?.reconnectTimer) {
      clearTimeout(rt.reconnectTimer);
      rt.reconnectTimer = null;
    }
  }

  function clearReconnectTimer() {
    clearSessionReconnectTimer(activeSessionId);
    if (reconnectTimer) {
      clearTimeout(reconnectTimer);
      reconnectTimer = null;
    }
  }

  function scheduleSessionReconnect(sessionId: SessionId, delayMs = 5000) {
    if (!engineAvailable) return;
    const rt = sessionRuntimes.get(sessionId);
    if (!rt || rt.intentionalLogout) return;
    clearSessionReconnectTimer(sessionId);
    const safeDelay = Math.max(1000, Math.min(30000, Math.round(delayMs)));
    if (!rt.isReady && !rt.isInitializing && rt.status !== 'qr') {
      setSessionAuthProgress(
        sessionId,
        'reconnecting',
        `Menyambungkan ulang otomatis dalam ${Math.max(1, Math.round(safeDelay / 1000))} detik...`,
        null,
      );
    }
    rt.reconnectTimer = setTimeout(() => {
      rt.reconnectTimer = null;
      serverStats.autoReconnects += 1;
      initializeSessionClient(sessionId).catch((err: unknown) => {
        const msg = err instanceof Error ? err.message : String(err);
        console.error(`Gagal melakukan inisialisasi ulang ${sessionId}:`, msg);
        const nextDelay = getReconnectDelayMs(rt.consecutiveInitFailures + 1, 4000);
        scheduleSessionReconnect(sessionId, nextDelay);
      });
    }, safeDelay);
  }

  function scheduleReconnect(delayMs = 5000) {
    scheduleSessionReconnect(activeSessionId, delayMs);
  }

  function findHealthyReadyBackupSession(excludeId?: SessionId): SessionId | null {
    const now = Date.now();
    const candidates = SESSION_IDS.filter((id) => {
      if (excludeId && id === excludeId) return false;
      const rt = sessionRuntimes.get(id)!;
      if (!rt.isReady || rt.instance === null) return false;
      if (isPupPageDetached(rt.instance)) {
        rt.isReady = false;
        rt.qrCodeUrl = null;
        rt.status = 'disconnected';
        rt.lastFailedAt = now;
        setSessionAuthProgress(
          id,
          'reconnecting',
          'Frame browser terputus di latar belakang — menjadwalkan pemulihan otomatis...',
          null,
          { broadcast: false },
        );
        scheduleSessionReconnect(id, 2500);
        return false;
      }
      return true;
    }).sort((a, b) => {
      return SESSION_IDS.indexOf(a) - SESSION_IDS.indexOf(b);
    });
    return candidates[0] ?? null;
  }

  async function attemptAutoFailover(disconnectedId: SessionId, reason: string, options?: { force?: boolean }): Promise<boolean> {
    if (!engineAvailable) return false;
    if (!options?.force && disconnectedId !== activeSessionId) return false;
    const now = Date.now();
    const fromMeta = sessionMetaMap.get(disconnectedId)!;

    // Prioritas 1: sesi lain yang saat ini sudah aktif, siap, & frame browser-nya sehat (bukan detached frame)
    const targetReadyId = findHealthyReadyBackupSession(disconnectedId);
    if (targetReadyId) {
      const targetId = targetReadyId;
      const toMeta = sessionMetaMap.get(targetId)!;
      activeSessionId = targetId;
      saveSessionsMetadata();
      syncActiveSessionPointers();
      broadcastSessionsUpdate();
      const failoverMsg = `Sesi ${fromMeta.label} terputus (${reason}). Beralih otomatis ke ${toMeta.label}${toMeta.phoneDigits ? ` (+${toMeta.phoneDigits})` : ''}.`;
      console.log(`[FAILOVER] ${failoverMsg}`);
      io.emit('session_failover', {
        fromSessionId: disconnectedId,
        fromLabel: fromMeta.label,
        toSessionId: targetId,
        toLabel: toMeta.label,
        toPhone: toMeta.phoneDigits,
        reason,
        mode: 'instant_ready',
        message: failoverMsg,
      });
      io.emit('whatsapp_ready', {
        message: failoverMsg,
        sessionId: targetId,
        label: toMeta.label,
        phoneDigits: toMeta.phoneDigits,
      });
      if (currentScan.isActive && currentScan.waitingForFailover && !currentScan.cancelRequested) {
        resumeScanAfterFailover(1200, `Beralih ke ${toMeta.label}. Melanjutkan pemindaian...`);
      }
      return true;
    }

    // Prioritas 2: sesi lain yang pernah terhubung & memiliki data autentikasi tersimpan di disk
    const savedCandidates = SESSION_IDS.filter((id) => {
      if (id === disconnectedId) return false;
      const meta = sessionMetaMap.get(id)!;
      const rt = sessionRuntimes.get(id)!;
      const recentlyFailed = rt.lastFailedAt > 0 && now - rt.lastFailedAt < 15000;
      return (meta.everConnected || hasSavedAuthDir(id)) && hasSavedAuthDir(id) && !recentlyFailed;
    }).sort((a, b) => {
      return (sessionMetaMap.get(b)!.lastConnectedAt || 0) - (sessionMetaMap.get(a)!.lastConnectedAt || 0);
    });

    if (savedCandidates.length > 0) {
      const targetId = savedCandidates[0];
      const toMeta = sessionMetaMap.get(targetId)!;
      activeSessionId = targetId;
      saveSessionsMetadata();
      syncActiveSessionPointers();
      broadcastSessionsUpdate();
      const failoverMsg = `Sesi ${fromMeta.label} terputus (${reason}). Beralih otomatis & menyambungkan kembali ke ${toMeta.label}${toMeta.phoneDigits ? ` (+${toMeta.phoneDigits})` : ''}...`;
      console.log(`[FAILOVER] ${failoverMsg}`);
      io.emit('session_failover', {
        fromSessionId: disconnectedId,
        fromLabel: fromMeta.label,
        toSessionId: targetId,
        toLabel: toMeta.label,
        toPhone: toMeta.phoneDigits,
        reason,
        mode: 'reconnecting_saved',
        message: failoverMsg,
      });
      initializeSessionClient(targetId).catch((err: unknown) => {
        console.warn(`[FAILOVER] Gagal menyambungkan ${targetId}:`, err);
      });
      return true;
    }

    return false;
  }

  function getScanOwnerSocket(): Socket | null {
    if (!currentScan.ownerSocketId) return null;
    const sock = io.sockets.sockets.get(currentScan.ownerSocketId);
    return sock && sock.connected ? sock : null;
  }

  function getSendOwnerSocket(): Socket | null {
    if (!currentSend.ownerSocketId) return null;
    const sock = io.sockets.sockets.get(currentSend.ownerSocketId);
    return sock && sock.connected ? sock : null;
  }

  function resetScanState() {
    if (currentScan.nextTimer) {
      clearTimeout(currentScan.nextTimer);
      currentScan.nextTimer = null;
    }
    if (currentScan.failoverTimer) {
      clearTimeout(currentScan.failoverTimer);
      currentScan.failoverTimer = null;
    }
    if (currentScan.resumePromiseResolve) {
      const resolve = currentScan.resumePromiseResolve;
      currentScan.resumePromiseResolve = null;
      resolve();
    }
    currentScan.isActive = false;
    currentScan.type = null;
    currentScan.numbers = [];
    currentScan.index = 0;
    currentScan.ownerSocketId = null;
    currentScan.isPaused = false;
    currentScan.cancelRequested = false;
    currentScan.waitingForFailover = false;
    currentScan.failoverSince = 0;
    currentScan.retryCount = 0;
  }

  function pauseScanForFailover(reasonMessage: string) {
    if (!currentScan.isActive || currentScan.cancelRequested) return;
    if (currentScan.nextTimer) {
      clearTimeout(currentScan.nextTimer);
      currentScan.nextTimer = null;
    }
    if (!currentScan.waitingForFailover) {
      currentScan.waitingForFailover = true;
      currentScan.failoverSince = Date.now();
    }
    io.emit('scan_status', {
      status: 'failover_waiting',
      message: reasonMessage,
      type: currentScan.type,
    });
  }

  function resumeScanAfterFailover(delayMs = 1600, reasonMessage?: string) {
    if (!currentScan.isActive || !currentScan.waitingForFailover || currentScan.cancelRequested) return;
    if (currentScan.failoverTimer) {
      clearTimeout(currentScan.failoverTimer);
      currentScan.failoverTimer = null;
    }
    currentScan.failoverTimer = setTimeout(() => {
      currentScan.failoverTimer = null;
      if (!currentScan.isActive || currentScan.cancelRequested) return;
      if (!client || !isClientReady) {
        // Sesi baru belum sepenuhnya siap — tetap tunggu sampai event 'ready'
        return;
      }
      currentScan.waitingForFailover = false;
      currentScan.failoverSince = 0;
      const owner = getScanOwnerSocket();
      if (owner) {
        owner.emit('scan_status', {
          status: 'resumed',
          message:
            reasonMessage ||
            `Koneksi pulih! Melanjutkan pemeriksaan dari nomor ${currentScan.numbers[currentScan.index] || '-'} (${currentScan.index + 1}/${currentScan.numbers.length}).`,
          type: currentScan.type,
        });
      }
      runScanStep().catch((err: unknown) => {
        const msg = err instanceof Error ? err.message : String(err);
        if (isTransientPuppeteerError(err)) {
          pauseScanForFailover(`Gangguan sementara saat melanjutkan (${msg.slice(0, 80)}). Mencoba ulang otomatis...`);
          handleTransientPuppeteerCrash('resumeScanAfterFailover', err);
          return;
        }
        console.error('Gagal melanjutkan pemindaian pasca-failover:', msg);
        const errOwner = getScanOwnerSocket();
        if (errOwner) {
          errOwner.emit('scan_error', {
            message: `Gagal melanjutkan pemindaian: ${msg}`,
            type: currentScan.type,
          });
        }
        resetScanState();
      });
    }, Math.max(400, delayMs));
  }

  function resetSendState() {
    currentSend.isActive = false;
    currentSend.ownerSocketId = null;
    currentSend.cancelRequested = false;
  }

  function cancelActiveScan(reasonMessage = 'Pemindaian dibatalkan.') {
    if (!currentScan.isActive) return;
    currentScan.cancelRequested = true;
    const scanType = currentScan.type;
    if (currentScan.nextTimer) {
      clearTimeout(currentScan.nextTimer);
      currentScan.nextTimer = null;
    }
    if (currentScan.failoverTimer) {
      clearTimeout(currentScan.failoverTimer);
      currentScan.failoverTimer = null;
    }
    if (currentScan.waitingForFailover || currentScan.isPaused) {
      const owner = getScanOwnerSocket();
      if (owner) {
        owner.emit('scan_status', {
          status: 'cancelled',
          message: reasonMessage,
          type: scanType,
        });
      }
      resetScanState();
      return;
    }
    if (currentScan.resumePromiseResolve) {
      currentScan.resumePromiseResolve();
    }
    const owner = getScanOwnerSocket();
    if (owner) {
      owner.emit('scan_status', {
        status: 'cancelled',
        message: reasonMessage,
        type: scanType,
      });
    }
    resetScanState();
  }

  // Cache foto profil sementara untuk daftar chat & pesan masuk (pointer disinkronkan ke sesi aktif)
  let profilePicCache: Map<string, { url: string | null; expiresAt: number }> =
    sessionRuntimes.get(activeSessionId)!.profilePicCache;
  let lidPhoneCache: Map<string, { digits: string; expiresAt: number }> =
    sessionRuntimes.get(activeSessionId)!.lidPhoneCache;
  const PROFILE_PIC_TTL_MS = 10 * 60 * 1000;
  const PROFILE_PIC_MISS_TTL_MS = 30 * 1000;
  const LID_PHONE_TTL_MS = 30 * 60 * 1000;
  const LID_PHONE_MISS_TTL_MS = 2 * 60 * 1000;
  const MAX_CACHE_ENTRIES = 300;
  let messageAckMetaMap: Map<string, MessageAckMeta> =
    sessionRuntimes.get(activeSessionId)!.messageAckMetaMap;
  const MAX_ACK_META_ENTRIES = 5000;
  let recentCallLogs: InboxCallLogEntry[] = sessionRuntimes.get(activeSessionId)!.recentCallLogs;
  const MAX_CALL_LOG_ENTRIES = 150;
  const IGNORED_INBOX_MSG_TYPES = new Set([
    'e2e_notification',
    'notification_template',
    'protocol',
    'gp2',
    'broadcast_notification',
  ]);

  function normalizeUnixSec(raw: unknown): number | null {
    const n = Number(raw);
    if (!Number.isFinite(n) || n <= 0) return null;
    return n > 1e12 ? Math.floor(n / 1000) : Math.floor(n);
  }

  function recordMessageAckMeta(
    messageId: string,
    ack: number,
    eventTimestamp?: number | null,
    msgSentTimestamp?: number | null,
  ): MessageAckMeta {
    const existing = messageAckMetaMap.get(messageId) || {
      ack: 0,
      sentAt: null,
      deliveredAt: null,
      readAt: null,
    };
    const evTs = normalizeUnixSec(eventTimestamp);
    const msgTs = normalizeUnixSec(msgSentTimestamp);
    const next: MessageAckMeta = {
      ack: Math.max(existing.ack, ack),
      sentAt: existing.sentAt ?? (ack >= 1 ? msgTs ?? evTs : null),
      deliveredAt: existing.deliveredAt ?? (ack >= 2 ? evTs : null),
      readAt: existing.readAt ?? (ack >= 3 ? evTs : null),
    };
    if (ack >= 3 && !next.readAt && evTs) next.readAt = evTs;
    if (ack >= 2 && !next.deliveredAt && evTs) next.deliveredAt = evTs;
    if (ack >= 1 && !next.sentAt && (msgTs || evTs)) next.sentAt = msgTs ?? evTs;

    if (!messageAckMetaMap.has(messageId) && messageAckMetaMap.size >= MAX_ACK_META_ENTRIES) {
      const oldestKey = messageAckMetaMap.keys().next().value;
      if (oldestKey) messageAckMetaMap.delete(oldestKey);
    }
    messageAckMetaMap.set(messageId, next);
    return next;
  }

  function mapReceiptList(rawList?: WhatsAppMessageReceipt[]): Array<{ id: string; t: number }> {
    if (!Array.isArray(rawList)) return [];
    return rawList
      .map((item) => {
        const rawId =
          typeof item?.id === 'string'
            ? item.id
            : item?.id && typeof item.id._serialized === 'string'
              ? item.id._serialized
              : item?.id && typeof item.id.user === 'string'
                ? `${item.id.user}@c.us`
                : '';
        const t = normalizeUnixSec(item?.t) || 0;
        return { id: rawId, t };
      })
      .filter((r) => Boolean(r.id) || r.t > 0)
      .sort((a, b) => a.t - b.t);
  }

  async function extractMetaFromMsgInfo(msg: WhatsAppMessage): Promise<{
    ackMeta: MessageAckMeta;
    delivery: Array<{ id: string; t: number }>;
    read: Array<{ id: string; t: number }>;
    played: Array<{ id: string; t: number }>;
    deliveryRemaining: number;
    readRemaining: number;
  } | null> {
    const id = String(msg.id?._serialized || '');
    if (!id || !msg.fromMe || typeof msg.getInfo !== 'function') return null;
    try {
      const info = await withTimeout(msg.getInfo(), 1800, 'msg.getInfo');
      if (!info) return null;
      const delivery = mapReceiptList(info.delivery);
      const read = mapReceiptList(info.read);
      const played = mapReceiptList(info.played);
      const earliestDelivery = delivery.find((r) => r.t > 0)?.t ?? null;
      const earliestRead =
        read.find((r) => r.t > 0)?.t ?? played.find((r) => r.t > 0)?.t ?? null;
      const ack = typeof msg.ack === 'number' ? msg.ack : 1;
      const base = recordMessageAckMeta(id, ack, null, msg.timestamp ?? null);
      const merged: MessageAckMeta = {
        ack: Math.max(base.ack, earliestRead ? 3 : earliestDelivery ? 2 : ack),
        sentAt: base.sentAt ?? normalizeUnixSec(msg.timestamp),
        deliveredAt: earliestDelivery ?? base.deliveredAt ?? earliestRead,
        readAt: earliestRead ?? base.readAt,
      };
      messageAckMetaMap.set(id, merged);
      return {
        ackMeta: merged,
        delivery,
        read,
        played,
        deliveryRemaining: Number(info.deliveryRemaining || 0),
        readRemaining: Number(info.readRemaining || 0),
      };
    } catch {
      return null;
    }
  }

  function upsertRecentCallLog(entry: InboxCallLogEntry) {
    if (!entry.chatId) return;
    const idx = recentCallLogs.findIndex(
      (c) =>
        c.id === entry.id ||
        (c.chatId === entry.chatId &&
          Math.abs(c.timestamp - entry.timestamp) <= 4 &&
          c.isVideo === entry.isVideo),
    );
    if (idx >= 0) {
      const prev = recentCallLogs[idx];
      recentCallLogs[idx] = {
        ...prev,
        ...entry,
        name: entry.name && !entry.name.startsWith('+') ? entry.name : prev.name || entry.name,
        profilePicUrl: entry.profilePicUrl || prev.profilePicUrl,
        durationSec: Math.max(prev.durationSec || 0, entry.durationSec || 0),
      };
    } else {
      recentCallLogs.unshift(entry);
    }
    recentCallLogs.sort((a, b) => b.timestamp - a.timestamp);
    if (recentCallLogs.length > MAX_CALL_LOG_ENTRIES) {
      recentCallLogs.length = MAX_CALL_LOG_ENTRIES;
    }
  }

  function isValidChatId(chatId: unknown): chatId is string {
    return (
      typeof chatId === 'string' &&
      chatId.length >= 6 &&
      chatId.length <= 128 &&
      /^[0-9a-zA-Z._-]+@(c\.us|g\.us|lid|s\.whatsapp\.net|newsletter)$/.test(chatId)
    );
  }

  function isInboxChatId(chatId: unknown): chatId is string {
    if (!isValidChatId(chatId)) return false;
    return chatId !== 'status@broadcast' && !chatId.endsWith('@broadcast') && !chatId.endsWith('@newsletter');
  }

  function hasRealChatActivity(chat: WhatsAppChat): boolean {
    const cid = String(chat.id?._serialized || '');
    if (!isInboxChatId(cid)) return false;
    if (Number(chat.unreadCount || 0) > 0) return true;
    const lastMsg = chat.lastMessage;
    if (!lastMsg) return false;
    const lastTs = Number(lastMsg.timestamp || 0);
    if (lastTs <= 0) return false;
    const lastType = String(lastMsg.type || '');
    if (IGNORED_INBOX_MSG_TYPES.has(lastType)) return false;
    return true;
  }

  function extractPhoneDigitsFromChatId(chatId: string, isGroup: boolean): string {
    if (isGroup) return '';
    if (chatId.endsWith('@c.us') || chatId.endsWith('@s.whatsapp.net')) {
      const userPart = chatId.split('@')[0] || '';
      const digits = userPart.replace(/[^0-9]/g, '');
      return digits.length >= 5 ? digits : '';
    }
    return '';
  }

  function isRealPhoneDigitsForJid(jid: string, candidateDigits: string): boolean {
    const clean = candidateDigits.replace(/[^0-9]/g, '');
    if (clean.length < 6 || clean.length > 15) return false;
    if (jid.endsWith('@lid')) {
      const lidUser = (jid.split('@')[0] || '').replace(/[^0-9]/g, '');
      if (clean === lidUser) return false;
    }
    return true;
  }

  function formatFallbackChatTitle(jid: string, phoneDigits: string): string {
    if (phoneDigits) return `+${phoneDigits}`;
    if (jid.endsWith('@lid')) return 'Kontak WhatsApp';
    return jid.split('@')[0] || 'Kontak WhatsApp';
  }

  function extractPhoneDigitsFromPnSerialized(pnStr: unknown, lidJid: string): string {
    if (typeof pnStr !== 'string') return '';
    const trimmed = pnStr.trim();
    if (!trimmed) return '';
    if (trimmed.endsWith('@lid')) return '';
    if (trimmed.endsWith('@c.us') || trimmed.endsWith('@s.whatsapp.net')) {
      const digits = (trimmed.split('@')[0] || '').replace(/[^0-9]/g, '');
      return isRealPhoneDigitsForJid(lidJid, digits) ? digits : '';
    }
    if (/^[+0-9\s()-]{6,22}$/.test(trimmed)) {
      const digits = trimmed.replace(/[^0-9]/g, '');
      return isRealPhoneDigitsForJid(lidJid, digits) ? digits : '';
    }
    return '';
  }

  async function resolveLidPhonesBatch(jids: string[]): Promise<Map<string, string>> {
    const out = new Map<string, string>();
    const now = Date.now();
    const pending: string[] = [];

    for (const raw of jids) {
      const jid = typeof raw === 'string' ? raw.trim() : '';
      if (!jid || !jid.endsWith('@lid')) continue;
      const cached = lidPhoneCache.get(jid);
      if (cached && cached.expiresAt > now) {
        if (cached.digits) out.set(jid, cached.digits);
        continue;
      }
      if (!pending.includes(jid)) pending.push(jid);
    }

    if (pending.length === 0 || !client || !isClientReady) {
      return out;
    }

    const setLidEntry = (lidJid: string, digits: string) => {
      if (lidPhoneCache.size >= MAX_CACHE_ENTRIES * 2) {
        const firstKey = lidPhoneCache.keys().next().value;
        if (firstKey) lidPhoneCache.delete(firstKey);
      }
      lidPhoneCache.set(lidJid, {
        digits,
        expiresAt: now + (digits ? LID_PHONE_TTL_MS : LID_PHONE_MISS_TTL_MS),
      });
      if (digits) out.set(lidJid, digits);
    };

    const unresolved: string[] = [];
    const clientAny = client as unknown as {
      getContactLidAndPhone?: (ids: string[]) => Promise<Array<{ lid?: string; pn?: string }>>;
    };

    if (typeof clientAny.getContactLidAndPhone === 'function') {
      for (let i = 0; i < pending.length; i += 40) {
        const chunk = pending.slice(i, i + 40);
        try {
          const pairs = await withTimeout(clientAny.getContactLidAndPhone(chunk), 5000, 'getContactLidAndPhone');
          const matchedInChunk = new Set<string>();
          if (Array.isArray(pairs)) {
            for (const pair of pairs) {
              const lidId = typeof pair?.lid === 'string' ? pair.lid.trim() : '';
              const digits = extractPhoneDigitsFromPnSerialized(pair?.pn, lidId);
              if (lidId && digits) {
                setLidEntry(lidId, digits);
                matchedInChunk.add(lidId);
              }
            }
          }
          for (const jid of chunk) {
            if (!matchedInChunk.has(jid)) unresolved.push(jid);
          }
        } catch {
          unresolved.push(...chunk);
        }
      }
    } else {
      unresolved.push(...pending);
    }

    if (unresolved.length > 0 && client.pupPage) {
      try {
        const resolvedMap = await withTimeout(
          client.pupPage.evaluate(async (lidList: string[]) => {
            const win = window as unknown as {
              Store?: Record<string, Record<string, unknown> | undefined>;
              require?: (name: string) => Record<string, unknown> | undefined;
            };
            const safeReq = (m: string) => {
              try {
                return typeof win.require === 'function' ? win.require(m) : null;
              } catch {
                return null;
              }
            };
            const widFactory = safeReq('WAWebWidFactory') || win.Store?.WidFactory || null;
            const lidUtils = (win.Store?.LidUtils as Record<string, unknown> | undefined) || safeReq('WAWebLidUtils') || null;
            const apiContact = safeReq('WAWebApiContact') || null;
            const contactStore =
              (win.Store?.Contact as Record<string, unknown> | undefined) ||
              (safeReq('WAWebContactCollection')?.ContactCollection as Record<string, unknown> | undefined) ||
              null;
            const chatStore =
              (win.Store?.Chat as Record<string, unknown> | undefined) ||
              (safeReq('WAWebChatCollection')?.ChatCollection as Record<string, unknown> | undefined) ||
              null;

            const makeWid = (s: string): unknown => {
              if (widFactory && typeof widFactory.createWid === 'function') {
                try {
                  return (widFactory.createWid as (id: string) => unknown)(s);
                } catch {
                  return s;
                }
              }
              return s;
            };
            const pickSerialized = (v: unknown): string => {
              if (!v) return '';
              if (typeof v === 'string') return v;
              if (typeof v === 'object') {
                const o = v as { _serialized?: string; user?: string; server?: string };
                if (typeof o._serialized === 'string') return o._serialized;
                if (typeof o.user === 'string' && typeof o.server === 'string') return `${o.user}@${o.server}`;
              }
              return '';
            };

            const res: Record<string, string> = {};
            for (const lidJid of lidList) {
              const wid = makeWid(lidJid);
              let pnSerialized = '';

              if (lidUtils && typeof lidUtils.getPhoneNumber === 'function') {
                try {
                  const pn = await (lidUtils.getPhoneNumber as (w: unknown) => Promise<unknown>)(wid);
                  pnSerialized = pickSerialized(pn);
                } catch {
                  // ignore
                }
              }
              if (!pnSerialized && apiContact && typeof apiContact.getPhoneNumber === 'function') {
                try {
                  const pn = await (apiContact.getPhoneNumber as (w: unknown) => Promise<unknown>)(wid);
                  pnSerialized = pickSerialized(pn);
                } catch {
                  // ignore
                }
              }
              if (!pnSerialized && contactStore && typeof contactStore.get === 'function') {
                try {
                  const c = (contactStore.get as (k: unknown) => Record<string, unknown> | null)(wid) ||
                    (contactStore.get as (k: unknown) => Record<string, unknown> | null)(lidJid);
                  if (c) {
                    pnSerialized =
                      pickSerialized(c.phoneNumber) ||
                      pickSerialized(c.__x_phoneNumber) ||
                      pickSerialized(c.pn) ||
                      (typeof c.userid === 'string' && /^[0-9]{6,15}$/.test(c.userid) ? `${c.userid}@c.us` : '');
                  }
                } catch {
                  // ignore
                }
              }
              if (!pnSerialized && chatStore && typeof chatStore.get === 'function') {
                try {
                  const ch = (chatStore.get as (k: unknown) => Record<string, unknown> | null)(wid) ||
                    (chatStore.get as (k: unknown) => Record<string, unknown> | null)(lidJid);
                  const chContact = ch?.contact as Record<string, unknown> | undefined;
                  if (chContact) {
                    pnSerialized =
                      pickSerialized(chContact.phoneNumber) ||
                      pickSerialized(chContact.__x_phoneNumber) ||
                      pickSerialized(chContact.pn);
                  }
                } catch {
                  // ignore
                }
              }
              if (pnSerialized) {
                res[lidJid] = pnSerialized;
              }
            }
            return res;
          }, unresolved),
          6000,
          'resolveLidPhonesBatch',
        );

        for (const lidJid of unresolved) {
          const digits = extractPhoneDigitsFromPnSerialized(resolvedMap?.[lidJid], lidJid);
          setLidEntry(lidJid, digits);
        }
      } catch {
        for (const lidJid of unresolved) {
          setLidEntry(lidJid, '');
        }
      }
    } else {
      for (const lidJid of unresolved) {
        setLidEntry(lidJid, '');
      }
    }

    return out;
  }

  async function resolveLidPhoneDigits(jid: string): Promise<string> {
    if (!jid || !jid.endsWith('@lid')) return '';
    const map = await resolveLidPhonesBatch([jid]);
    return map.get(jid) || '';
  }

  function withTimeout<T>(promise: Promise<T>, ms: number, label = 'operasi'): Promise<T> {
    let timer: ReturnType<typeof setTimeout> | null = null;
    const timeoutPromise = new Promise<never>((_, reject) => {
      timer = setTimeout(() => {
        reject(new Error(`Timeout setelah ${Math.round(ms / 1000)}d saat ${label}`));
      }, ms);
    });
    return Promise.race([promise, timeoutPromise]).finally(() => {
      if (timer) clearTimeout(timer);
    });
  }

  function extractJidFromResult(raw: unknown): string | null {
    if (!raw) return null;
    if (typeof raw === 'string' && raw.includes('@')) return raw;
    if (typeof raw !== 'object') return null;
    const obj = raw as Record<string, unknown>;
    if (typeof obj._serialized === 'string' && obj._serialized.includes('@')) return obj._serialized;
    const wid = obj.wid as Record<string, unknown> | undefined;
    if (wid && typeof wid._serialized === 'string' && wid._serialized.includes('@')) return wid._serialized;
    const jid = obj.jid as Record<string, unknown> | undefined;
    if (jid && typeof jid._serialized === 'string' && jid._serialized.includes('@')) return jid._serialized;
    const lid = obj.lid as Record<string, unknown> | undefined;
    if (lid && typeof lid._serialized === 'string' && lid._serialized.includes('@')) return lid._serialized;
    if (typeof obj.user === 'string' && typeof obj.server === 'string' && obj.user && obj.server) {
      return `${obj.user}@${obj.server}`;
    }
    return null;
  }

  async function probeWhatsAppRegistrationViaPage(digits: string): Promise<{
    found: boolean;
    jid: string | null;
    method: string;
    diag: string;
    error: string | null;
  }> {
    if (!client?.pupPage || !/^[0-9]{5,18}$/.test(digits)) {
      return { found: false, jid: null, method: 'none', diag: 'pupPage:unavailable', error: null };
    }
    try {
      const result = await withTimeout(
        client.pupPage.evaluate(async (cleanDigits: string) => {
          const w = window as unknown as Record<string, unknown>;
          const notes: string[] = [];
          const pickJid = (val: unknown): string | null => {
            if (!val) return null;
            if (typeof val === 'string' && val.includes('@')) return val;
            if (typeof val !== 'object') return null;
            const o = val as Record<string, unknown>;
            if (typeof o._serialized === 'string' && o._serialized.includes('@')) return o._serialized;
            if (o.wid && typeof o.wid === 'object') {
              const ws = (o.wid as Record<string, unknown>)._serialized;
              if (typeof ws === 'string' && ws.includes('@')) return ws;
            }
            if (o.jid && typeof o.jid === 'object') {
              const js = (o.jid as Record<string, unknown>)._serialized;
              if (typeof js === 'string' && js.includes('@')) return js;
            }
            if (o.lid && typeof o.lid === 'object') {
              const ls = (o.lid as Record<string, unknown>)._serialized;
              if (typeof ls === 'string' && ls.includes('@')) return ls;
            }
            if (typeof o.user === 'string' && typeof o.server === 'string' && o.user && o.server) {
              return `${o.user}@${o.server}`;
            }
            return null;
          };
          const safeRequire = (modName: string): Record<string, unknown> | null => {
            try {
              const reqFn = w.require as ((name: string) => Record<string, unknown>) | undefined;
              if (typeof reqFn === 'function') return reqFn(modName) || null;
            } catch {
              return null;
            }
            return null;
          };
          let cachedWebpackModules: unknown[] | null = null;
          const findWebpackExport = (
            predicate: (exp: Record<string, unknown>) => boolean,
          ): Record<string, unknown> | null => {
            try {
              if (!cachedWebpackModules) {
                const chunks = w.webpackChunkwhatsapp_web_client;
                if (!Array.isArray(chunks)) return null;
                let wpReq: { c?: Record<string, { exports?: unknown }> } | null = null;
                const probeId = `__wantap_wp_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`;
                chunks.push([[probeId], {}, (r: unknown) => { wpReq = r as { c?: Record<string, { exports?: unknown }> }; }]);
                const resolvedReq = wpReq as { c?: Record<string, { exports?: unknown }> } | null;
                cachedWebpackModules = resolvedReq?.c && typeof resolvedReq.c === 'object' ? Object.values(resolvedReq.c) : [];
              }
              for (let i = 0; i < cachedWebpackModules.length; i += 1) {
                const mod = cachedWebpackModules[i] as { exports?: unknown } | null;
                const rawExp = mod?.exports;
                if (!rawExp || (typeof rawExp !== 'object' && typeof rawExp !== 'function')) continue;
                const expObj = rawExp as Record<string, unknown>;
                if (predicate(expObj)) return expObj;
                if (expObj.default && typeof expObj.default === 'object') {
                  const defObj = expObj.default as Record<string, unknown>;
                  if (predicate(defObj)) return defObj;
                }
              }
            } catch {
              return null;
            }
            return null;
          };
          const jidStr = `${cleanDigits}@c.us`;
          const store = (w.Store || null) as Record<string, unknown> | null;
          let wid: unknown = null;
          const storeWf = store?.WidFactory as Record<string, unknown> | undefined;
          const reqWf = safeRequire('WAWebWidFactory');
          const reqWid = safeRequire('WAWebWid');
          const widFactory =
            (storeWf && typeof storeWf.createWid === 'function' ? storeWf : null) ||
            (reqWf && typeof reqWf.createWid === 'function' ? reqWf : null) ||
            (reqWf?.default && typeof (reqWf.default as Record<string, unknown>).createWid === 'function'
              ? (reqWf.default as Record<string, unknown>)
              : null) ||
            (reqWid && typeof reqWid.createWid === 'function' ? reqWid : null) ||
            findWebpackExport((exp) => typeof exp.createWid === 'function' && typeof exp.isWidlike === 'function') ||
            findWebpackExport((exp) => typeof exp.createWid === 'function');
          if (widFactory && typeof widFactory.createWid === 'function') {
            if (store && (!storeWf || typeof storeWf.createWid !== 'function')) {
              store.WidFactory = widFactory;
            }
            try {
              wid = (widFactory.createWid as (s: string) => unknown)(jidStr);
            } catch {
              notes.push('wid:err');
            }
          } else {
            notes.push('WidFactory:missing');
          }

          const parseExistsResult = (raw: unknown): string | null => {
            if (raw === true) return jidStr;
            if (!raw) return null;
            const res = Array.isArray(raw) ? raw[0] : raw;
            if (res === true) return jidStr;
            if (typeof res === 'string' && res.includes('@')) return res;
            if (typeof res === 'object' && res !== null) {
              const r = res as Record<string, unknown>;
              if (r.status === 404 || r.exists === false || r.isRegistered === false) return null;
              const jid = pickJid(r) || pickJid(r.wid) || pickJid(r.jid) || pickJid(r.lid);
              if (jid) return jid;
              if (
                r.status === 200 ||
                r.exists === true ||
                r.isRegistered === true ||
                r.biz === true ||
                r.isBusiness === true
              ) {
                return jidStr;
              }
            }
            return null;
          };

          // 1) WAWebQueryExistsJob (queryWidExists / queryExist / queryPhoneExists)
          const existsJob =
            safeRequire('WAWebQueryExistsJob') ||
            findWebpackExport(
              (exp) =>
                typeof exp.queryWidExists === 'function' ||
                typeof exp.queryPhoneExists === 'function' ||
                typeof exp.queryExist === 'function',
            );
          if (existsJob) {
            for (const fnName of ['queryWidExists', 'queryExist', 'queryPhoneExists'] as const) {
              const fn = existsJob[fnName];
              if (typeof fn !== 'function') continue;
              const candidates: unknown[] =
                fnName === 'queryPhoneExists'
                  ? [`+${cleanDigits}`, cleanDigits, { phone: `+${cleanDigits}` }]
                  : [wid || jidStr, jidStr];
              for (const arg of candidates) {
                try {
                  const res = await (fn as (a: unknown) => Promise<unknown>)(arg);
                  const foundJid = parseExistsResult(res);
                  if (foundJid) {
                    return { found: true, jid: foundJid, method: `WAWebQueryExistsJob.${fnName}`, diag: 'ok' };
                  }
                  notes.push(`${fnName}:null`);
                } catch {
                  notes.push(`${fnName}:err`);
                }
              }
            }
          } else {
            notes.push('WAWebQueryExistsJob:missing');
          }

          // 2) USyncQuery protocol (protokol resmi WA Web modern untuk cek nomor telepon)
          try {
            const usyncMod = safeRequire('WAWebUSync');
            const usyncQMod = safeRequire('WAWebUSyncQuery');
            const usyncUMod = safeRequire('WAWebUSyncUser');
            const wpUSyncQMod = !usyncMod && !usyncQMod ? findWebpackExport((exp) => typeof exp.USyncQuery === 'function') : null;
            const wpUSyncUMod = !usyncMod && !usyncUMod ? findWebpackExport((exp) => typeof exp.USyncUser === 'function') : null;
            const USyncQuery = (store?.USyncQuery || usyncMod?.USyncQuery || usyncQMod?.USyncQuery || usyncQMod?.default || wpUSyncQMod?.USyncQuery) as
              | (new () => Record<string, unknown>)
              | undefined;
            const USyncUser = (store?.USyncUser || usyncMod?.USyncUser || usyncUMod?.USyncUser || usyncUMod?.default || wpUSyncUMod?.USyncUser) as
              | (new () => Record<string, unknown>)
              | undefined;
            if (typeof USyncQuery === 'function' && typeof USyncUser === 'function') {
              const user = new USyncUser();
              if (typeof user.withPhone === 'function') (user.withPhone as (p: string) => unknown)(`+${cleanDigits}`);
              if (wid && typeof user.withId === 'function') (user.withId as (wObj: unknown) => unknown)(wid);
              const q = new USyncQuery();
              if (typeof q.withContactProtocol === 'function') (q.withContactProtocol as () => unknown)();
              if (typeof q.withLidProtocol === 'function') (q.withLidProtocol as () => unknown)();
              if (typeof q.withUser === 'function') (q.withUser as (u: unknown) => unknown)(user);
              if (typeof q.execute === 'function') {
                const uRes = (await (q.execute as () => Promise<Record<string, unknown> | null>)()) || null;
                const list = Array.isArray(uRes?.list) ? (uRes?.list as Array<Record<string, unknown>>) : [];
                const item = list[0];
                if (item) {
                  const contact = (item.contact || null) as Record<string, unknown> | null;
                  const cType = String(contact?.type || '').toLowerCase();
                  const hasLid = Boolean(pickJid(item.lid));
                  if (cType === 'in' || item.exists === true || (hasLid && cType !== 'out')) {
                    const foundJid = pickJid(item.id) || pickJid(item.lid) || jidStr;
                    return { found: true, jid: foundJid, method: 'USyncQuery', diag: cType || 'lid' };
                  }
                  notes.push(`USync:${cType || 'empty'}`);
                } else {
                  notes.push('USync:empty');
                }
              }
            }
          } catch {
            notes.push('USync:err');
          }

          // 3) window.Store.QueryExist / WapQuery.queryExist
          if (store && typeof store.QueryExist === 'function') {
            for (const arg of [wid || jidStr, { type: 'phone', phone: `+${cleanDigits}` }]) {
              try {
                const res = await (store.QueryExist as (a: unknown) => Promise<unknown>)(arg);
                const foundJid = parseExistsResult(res);
                if (foundJid) {
                  return { found: true, jid: foundJid, method: 'Store.QueryExist', diag: 'ok' };
                }
                notes.push('Store.QueryExist:null');
              } catch {
                notes.push('Store.QueryExist:err');
              }
            }
          }
          const wapQuery = store?.WapQuery as Record<string, unknown> | undefined;
          if (wapQuery && typeof wapQuery.queryExist === 'function') {
            for (const arg of [jidStr, `+${cleanDigits}`]) {
              try {
                const res = await (wapQuery.queryExist as (a: unknown) => Promise<unknown>)(arg);
                const foundJid = parseExistsResult(res);
                if (foundJid) {
                  return { found: true, jid: foundJid, method: 'Store.WapQuery.queryExist', diag: 'ok' };
                }
                notes.push('WapQuery:null');
              } catch {
                notes.push('WapQuery:err');
              }
            }
          }

          // 4) WAWebApiContact / LidUtils (LID lookup)
          const apiContact = safeRequire('WAWebApiContact');
          if (apiContact && wid && typeof apiContact.getCurrentLid === 'function') {
            try {
              const lid = await (apiContact.getCurrentLid as (a: unknown) => Promise<unknown>)(wid);
              if (pickJid(lid)) {
                return { found: true, jid: jidStr, method: 'WAWebApiContact.getCurrentLid', diag: 'lid' };
              }
              notes.push('ApiContact:null');
            } catch {
              notes.push('ApiContact:err');
            }
          }
          const lidUtils = (store?.LidUtils as Record<string, unknown> | undefined) || safeRequire('WAWebLidUtils');
          if (lidUtils && wid && typeof lidUtils.getCurrentLid === 'function') {
            try {
              const lid = await (lidUtils.getCurrentLid as (a: unknown) => Promise<unknown>)(wid);
              if (pickJid(lid)) {
                return { found: true, jid: jidStr, method: 'LidUtils.getCurrentLid', diag: 'lid' };
              }
            } catch {
              notes.push('LidUtils:err');
            }
          }

          // 5) Chat & Contact Collection local cache (termasuk kontak yang tersimpan dengan @lid)
          const chatStore =
            (store?.Chat as Record<string, unknown> | undefined) ||
            (safeRequire('WAWebChatCollection')?.ChatCollection as Record<string, unknown> | undefined);
          if (chatStore && typeof chatStore.get === 'function') {
            try {
              const existingChat =
                (chatStore.get as (id: unknown) => unknown)(wid || jidStr) ||
                (chatStore.get as (id: unknown) => unknown)(jidStr);
              if (existingChat) {
                return { found: true, jid: jidStr, method: 'ChatCache', diag: 'chat' };
              }
            } catch {
              // Abaikan
            }
          }

          const contactStore =
            (store?.Contact as Record<string, unknown> | undefined) ||
            (safeRequire('WAWebContactCollection')?.ContactCollection as Record<string, unknown> | undefined);
          if (contactStore && typeof contactStore.get === 'function') {
            try {
              const contact = (contactStore.get as (id: string) => Record<string, unknown> | null)(jidStr);
              if (contact && contact.isWAContact === true) {
                return { found: true, jid: jidStr, method: 'ContactCache', diag: 'cached' };
              }
            } catch {
              // Abaikan
            }
          }

          // 6) Request Profile Pic dari server (jika CDN mengembalikan eurl HTTPS valid, akun pasti aktif di WA)
          try {
            const thumbBridge = safeRequire('WAWebContactProfilePicThumbBridge');
            if (thumbBridge && typeof thumbBridge.requestProfilePicFromServer === 'function') {
              const res = (await (
                thumbBridge.requestProfilePicFromServer as (wObj: unknown) => Promise<Record<string, unknown> | null>
              )(wid || jidStr)) as Record<string, unknown> | null;
              const u = res && (res.eurl || res.imgFull || res.img);
              if (typeof u === 'string' && /^https?:\/\//i.test(u)) {
                return { found: true, jid: jidStr, method: 'ProfilePicServer', diag: 'pic' };
              }
            }
          } catch {
            notes.push('PicServer:err');
          }

          return { found: false, jid: null, method: 'pageProbe', diag: notes.join(',') || 'none' };
        }, digits),
        14000,
        'pageProbe',
      );
      return { ...result, error: null };
    } catch (err: unknown) {
      const msg = err instanceof Error ? err.message : String(err);
      return { found: false, jid: null, method: 'pageProbe', diag: 'page:err', error: msg };
    }
  }

  async function resolveWhatsAppJid(formattedNumber: string): Promise<{
    isRegistered: boolean;
    resolvedJid: string;
    errorMessage: string | null;
    method: string;
    diag: string;
  }> {
    const fallbackJid = `${formattedNumber}@c.us`;
    if (!client || !isClientReady) {
      return {
        isRegistered: false,
        resolvedJid: fallbackJid,
        errorMessage: 'Klien WhatsApp belum siap.',
        method: 'none',
        diag: 'client-not-ready',
      };
    }

    if (isPupPageDetached(client)) {
      return {
        isRegistered: false,
        resolvedJid: fallbackJid,
        errorMessage: 'Attempted to use detached Frame (browser page closed or detached)',
        method: 'failed',
        diag: 'page:detached',
      };
    }

    const diagParts: string[] = [];
    let firstError: string | null = null;

    // Layer 1: client.getNumberId (coba format digit dan format @c.us)
    if (typeof client.getNumberId === 'function') {
      for (const candidate of [formattedNumber, fallbackJid]) {
        try {
          const numberId = await withTimeout(client.getNumberId(candidate), 10000, 'getNumberId');
          const extracted = extractJidFromResult(numberId);
          if (extracted) {
            return {
              isRegistered: true,
              resolvedJid: extracted,
              errorMessage: null,
              method: 'getNumberId',
              diag: 'ok',
            };
          }
          diagParts.push('getNumberId:null');
        } catch (err: unknown) {
          firstError = err instanceof Error ? err.message : String(err);
          diagParts.push(`getNumberId:err(${firstError.slice(0, 40)})`);
          if (isTransientPuppeteerError(firstError)) {
            return {
              isRegistered: false,
              resolvedJid: fallbackJid,
              errorMessage: firstError,
              method: 'failed',
              diag: diagParts.join(' | '),
            };
          }
          break;
        }
      }
    } else {
      diagParts.push('getNumberId:missing');
    }

    // Layer 2: client.isRegisteredUser (dengan cek re-hidrasi bila error evaluasi/injeksi sementara)
    const isTransient = Boolean(
      firstError && /evaluation failed|timeout|protocol error|execution context|no lid|window\.require|createWid|WidFactory/i.test(firstError),
    );
    if (isTransient) {
      await waitForPageInjection(2500);
    }

    let isRegError: string | null = null;
    try {
      const registered = await withTimeout(
        client.isRegisteredUser(fallbackJid),
        10000,
        'isRegisteredUser',
      );
      if (registered) {
        return {
          isRegistered: true,
          resolvedJid: fallbackJid,
          errorMessage: null,
          method: 'isRegisteredUser',
          diag: 'ok',
        };
      }
      diagParts.push('isReg:false');
    } catch (fallbackErr: unknown) {
      isRegError = fallbackErr instanceof Error ? fallbackErr.message : String(fallbackErr);
      diagParts.push(`isReg:err(${isRegError.slice(0, 40)})`);
    }

    // Layer 3: Direct WhatsApp Web Store / USync / WAWebQueryExistsJob probe
    const probe = await probeWhatsAppRegistrationViaPage(formattedNumber);
    if (probe.found && probe.jid) {
      return {
        isRegistered: true,
        resolvedJid: probe.jid,
        errorMessage: null,
        method: probe.method,
        diag: probe.diag,
      };
    }
    diagParts.push(`page:${probe.diag}`);

    // Layer 4: Jika getProfilePicUrl resmi mengembalikan foto HTTPS valid, nomor pasti terdaftar
    if (typeof client.getProfilePicUrl === 'function') {
      try {
        const pic = await withTimeout(client.getProfilePicUrl(fallbackJid), 5000, 'verifyPicUrl');
        if (typeof pic === 'string' && /^https?:\/\//i.test(pic)) {
          return {
            isRegistered: true,
            resolvedJid: fallbackJid,
            errorMessage: null,
            method: 'getProfilePicUrl',
            diag: 'pic-verified',
          };
        }
      } catch {
        // Lanjut sebagai tidak ditemukan jika semua metode gagal
      }
    }

    const fatalErr = probe.error || isRegError || firstError;
    const hadAnyError = Boolean(firstError || isRegError || probe.error);
    const hadCleanNotFound =
      !firstError && !isRegError && !probe.error && probe.diag === 'not_found';
    const bothApiInjectionBroken = Boolean(
      firstError &&
        isRegError &&
        isWhatsAppInjectionError(firstError) &&
        isWhatsAppInjectionError(isRegError),
    );
    // Jangan pernah anggap nomor "Tidak Ada" bila salah satu layer mengalami error/timeout/injeksi hilang
    if (
      fatalErr &&
      (!hadCleanNotFound && hadAnyError ||
        diagParts.every((p) => p.includes(':err') || p.includes(':missing')) ||
        bothApiInjectionBroken)
    ) {
      return {
        isRegistered: false,
        resolvedJid: fallbackJid,
        errorMessage: fatalErr,
        method: 'failed',
        diag: diagParts.join(' | '),
      };
    }

    return {
      isRegistered: false,
      resolvedJid: fallbackJid,
      errorMessage: null,
      method: 'not_found',
      diag: diagParts.join(' | '),
    };
  }

  async function getCachedProfilePicUrl(targetJid: string, fallbackDigits?: string): Promise<string | null> {
    if (!client || !isClientReady || !targetJid) return null;
    const now = Date.now();
    const cached = profilePicCache.get(targetJid);
    if (cached && cached.expiresAt > now) {
      return cached.url;
    }

    const cleanFallback = fallbackDigits ? fallbackDigits.replace(/[^0-9]/g, '') : '';
    const candidateJids = Array.from(
      new Set([
        targetJid,
        ...(cleanFallback.length >= 5 ? [`${cleanFallback}@c.us`] : []),
      ].filter(Boolean)),
    );

    const setCacheEntry = (key: string, url: string | null) => {
      if (profilePicCache.size >= MAX_CACHE_ENTRIES) {
        const firstKey = profilePicCache.keys().next().value;
        if (firstKey) profilePicCache.delete(firstKey);
      }
      profilePicCache.set(key, {
        url,
        expiresAt: now + (url ? PROFILE_PIC_TTL_MS : PROFILE_PIC_MISS_TTL_MS),
      });
    };

    let resolvedUrl: string | null = null;

    // 1. Coba client.getProfilePicUrl untuk semua kandidat JID (termasuk @c.us jika LID gagal)
    if (typeof client.getProfilePicUrl === 'function') {
      for (const jid of candidateJids) {
        try {
          const pic = await withTimeout(client.getProfilePicUrl(jid), 5000, 'getProfilePicUrl');
          if (typeof pic === 'string' && /^https?:\/\//i.test(pic)) {
            resolvedUrl = pic;
            break;
          }
        } catch {
          // lanjut kandidat berikutnya
        }
      }
    }

    // 2. Fallback via getContactById(jid).getProfilePicUrl()
    if (!resolvedUrl && typeof client.getContactById === 'function') {
      for (const jid of candidateJids) {
        try {
          const contact = await withTimeout(client.getContactById(jid), 5000, 'getContactById');
          if (contact && typeof contact.getProfilePicUrl === 'function') {
            const pic = await withTimeout(contact.getProfilePicUrl(), 5000, 'contact.getProfilePicUrl');
            if (typeof pic === 'string' && /^https?:\/\//i.test(pic)) {
              resolvedUrl = pic;
              break;
            }
          }
        } catch {
          // lanjut kandidat berikutnya
        }
      }
    }

    // 3. Fallback langsung ke internal WhatsApp Web (ProfilePicThumb / Bridge)
    if (!resolvedUrl && client.pupPage) {
      try {
        const thumbUrl = await withTimeout(
          client.pupPage.evaluate(async (jids: string[]) => {
            const win = window as unknown as {
              require?: (name: string) => Record<string, unknown> | undefined;
              Store?: Record<string, Record<string, unknown> | undefined>;
            };
            const safeReq = (mod: string): Record<string, unknown> | null => {
              try {
                if (typeof win.require === 'function') {
                  return (win.require(mod) as Record<string, unknown>) || null;
                }
              } catch {
                return null;
              }
              return null;
            };
            const widFactory = safeReq('WAWebWidFactory') || win.Store?.WidFactory || null;
            const thumbBridge = safeReq('WAWebContactProfilePicThumbBridge') || null;
            const thumbStore =
              win.Store?.ProfilePicThumb ||
              safeReq('WAWebProfilePicThumbCollection')?.ProfilePicThumbCollection ||
              null;

            for (const jid of jids) {
              try {
                let wid: unknown = jid;
                if (widFactory && typeof widFactory.createWid === 'function') {
                  wid = (widFactory.createWid as (id: string) => unknown)(jid);
                }
                if (thumbBridge && typeof thumbBridge.requestProfilePicFromServer === 'function') {
                  const res = (await (
                    thumbBridge.requestProfilePicFromServer as (w: unknown) => Promise<Record<string, unknown> | null>
                  )(wid)) as Record<string, unknown> | null;
                  const u = res && (res.eurl || res.imgFull || res.img);
                  if (typeof u === 'string' && /^https?:\/\//i.test(u)) return u;
                }
                const storeObj = thumbStore as Record<string, unknown> | null;
                if (storeObj) {
                  let entry: Record<string, unknown> | null = null;
                  if (typeof storeObj.find === 'function') {
                    entry = (await (storeObj.find as (w: unknown) => Promise<Record<string, unknown> | null>)(wid)) || null;
                  } else if (typeof storeObj.get === 'function') {
                    entry = ((storeObj.get as (w: unknown) => Record<string, unknown> | null)(wid)) || null;
                  }
                  if (entry) {
                    const u = entry.eurl || entry.imgFull || entry.img;
                    if (typeof u === 'string' && /^https?:\/\//i.test(u)) return u;
                  }
                }
              } catch {
                // lanjut kandidat JID berikutnya
              }
            }
            return null;
          }, candidateJids),
          5000,
          'pupPage.profilePicThumb',
        );
        if (typeof thumbUrl === 'string' && /^https?:\/\//i.test(thumbUrl)) {
          resolvedUrl = thumbUrl;
        }
      } catch {
        // abaikan jika modul internal berbeda versi
      }
    }

    setCacheEntry(targetJid, resolvedUrl);
    if (resolvedUrl && cleanFallback.length >= 5) {
      setCacheEntry(`${cleanFallback}@c.us`, resolvedUrl);
    }
    return resolvedUrl;
  }

  async function fetchContactPresence(targetJid: string): Promise<PresenceInfo | null> {
    if (!client || !isClientReady || !client.pupPage || !targetJid || targetJid.endsWith('@g.us')) {
      return null;
    }
    try {
      const presence = await withTimeout(
        client.pupPage.evaluate(async (jid: string) => {
          const win = window as unknown as {
            require?: (name: string) => Record<string, unknown> | undefined;
            Store?: Record<string, Record<string, unknown> | undefined>;
          };
          const safeReq = (mod: string): Record<string, unknown> | null => {
            try {
              if (typeof win.require === 'function') {
                return (win.require(mod) as Record<string, unknown>) || null;
              }
            } catch {
              return null;
            }
            return null;
          };

          const widFactory = safeReq('WAWebWidFactory') || win.Store?.WidFactory || null;
          const presenceStore =
            (win.Store?.Presence as Record<string, unknown> | undefined) ||
            (safeReq('WAWebPresenceCollection')?.PresenceCollection as Record<string, unknown> | undefined) ||
            null;
          const chatStore =
            (win.Store?.Chat as Record<string, unknown> | undefined) ||
            (safeReq('WAWebChatCollection')?.ChatCollection as Record<string, unknown> | undefined) ||
            null;
          const presenceBridge = safeReq('WAWebPresenceBridge') || null;
          const chatPresenceBridge = safeReq('WAWebChatPresenceBridge') || null;
          const apiContact = safeReq('WAWebApiContact') || null;
          const lidUtils = (win.Store?.LidUtils as Record<string, unknown> | undefined) || safeReq('WAWebLidUtils') || null;

          if (!presenceStore && !chatStore) return null;

          const makeWid = (id: string): unknown => {
            if (widFactory && typeof widFactory.createWid === 'function') {
              try {
                return (widFactory.createWid as (s: string) => unknown)(id);
              } catch {
                return id;
              }
            }
            return id;
          };

          const candidateStrs: string[] = [jid];
          const primaryWid = makeWid(jid);

          // Coba resolve alternate @lid / @c.us untuk chat agar subscription presence akurat
          try {
            if (jid.endsWith('@lid') && lidUtils && typeof lidUtils.getPhoneNumber === 'function') {
              const pn = await (lidUtils.getPhoneNumber as (w: unknown) => Promise<{ _serialized?: string } | null>)(primaryWid);
              if (pn && typeof pn._serialized === 'string') candidateStrs.push(pn._serialized);
            } else if (!jid.endsWith('@lid') && apiContact && typeof apiContact.getCurrentLid === 'function') {
              const lid = await (apiContact.getCurrentLid as (w: unknown) => Promise<{ _serialized?: string } | null>)(primaryWid);
              if (lid && typeof lid._serialized === 'string') candidateStrs.push(lid._serialized);
            }
          } catch {
            // Opsional
          }

          const uniqueStrs = Array.from(new Set(candidateStrs));
          const candidateWids = uniqueStrs.map((s) => makeWid(s));

          const readEntry = (): Record<string, unknown> | null => {
            for (let i = 0; i < uniqueStrs.length; i += 1) {
              const s = uniqueStrs[i];
              const wObj = candidateWids[i];
              if (presenceStore && typeof presenceStore.get === 'function') {
                try {
                  const byWid = (presenceStore.get as (k: unknown) => Record<string, unknown> | null)(wObj);
                  if (byWid) return byWid;
                  const byStr = (presenceStore.get as (k: unknown) => Record<string, unknown> | null)(s);
                  if (byStr) return byStr;
                } catch {
                  // Abaikan
                }
              }
              if (chatStore && typeof chatStore.get === 'function') {
                try {
                  const ch =
                    (chatStore.get as (k: unknown) => Record<string, unknown> | null)(wObj) ||
                    (chatStore.get as (k: unknown) => Record<string, unknown> | null)(s);
                  if (ch && ch.presence && typeof ch.presence === 'object') {
                    return ch.presence as Record<string, unknown>;
                  }
                } catch {
                  // Abaikan
                }
              }
            }
            return null;
          };

          let entry = readEntry();

          if (!entry || !entry.hasData) {
            for (const wObj of candidateWids) {
              try {
                if (presenceBridge && typeof presenceBridge.subscribePresence === 'function') {
                  await Promise.race([
                    (presenceBridge.subscribePresence as (w: unknown) => Promise<unknown>)(wObj),
                    new Promise((r) => setTimeout(r, 700)),
                  ]);
                } else if (chatPresenceBridge && typeof chatPresenceBridge.subscribePresence === 'function') {
                  await Promise.race([
                    (chatPresenceBridge.subscribePresence as (w: unknown) => Promise<unknown>)(wObj),
                    new Promise((r) => setTimeout(r, 700)),
                  ]);
                } else if (presenceStore && typeof presenceStore.find === 'function') {
                  entry =
                    (await Promise.race([
                      (presenceStore.find as (w: unknown) => Promise<Record<string, unknown> | null>)(wObj),
                      new Promise<null>((r) => setTimeout(() => r(null), 700)),
                    ])) || entry;
                }
              } catch {
                // Subscribe opsional
              }
            }
            // Polling singkat menunggu stanza presence tiba dari server WhatsApp
            for (let retry = 0; retry < 3; retry += 1) {
              entry = readEntry() || entry;
              if (entry && (entry.hasData || entry.isOnline || entry.chatstate)) break;
              await new Promise((r) => setTimeout(r, 260));
            }
            entry = readEntry() || entry;
          }

          if (!entry) {
            return { isOnline: false, state: 'unavailable' as const, lastSeen: null };
          }

          const chatstate = (entry.chatstate as Record<string, unknown> | undefined) || null;
          const rawType = String(
            chatstate?.type || entry.type || (entry.isOnline ? 'available' : 'unavailable'),
          ).toLowerCase();
          const rawLastSeen = Number(
            chatstate?.t ?? chatstate?.lastSeen ?? entry.t ?? entry.lastSeen ?? 0,
          );
          const isOnline = Boolean(
            entry.isOnline ||
              rawType === 'available' ||
              rawType === 'composing' ||
              rawType === 'recording',
          );
          const state: 'available' | 'composing' | 'recording' | 'unavailable' =
            rawType === 'composing'
              ? 'composing'
              : rawType === 'recording'
                ? 'recording'
                : isOnline
                  ? 'available'
                  : 'unavailable';
          const lastSeen =
            Number.isFinite(rawLastSeen) && rawLastSeen > 0
              ? rawLastSeen > 1e12
                ? Math.floor(rawLastSeen / 1000)
                : Math.floor(rawLastSeen)
              : null;
          return {
            isOnline,
            state,
            lastSeen,
          };
        }, targetJid),
        3500,
        'pupPage.presence',
      );
      return presence;
    } catch {
      return null;
    }
  }

  function extractCallInfo(msg?: WhatsAppMessage | null): CallLogInfo | null {
    if (!msg || String(msg.type || '') !== 'call_log') return null;
    const subtype = String(msg._data?.subtype || '').toLowerCase();
    const isVideo = Boolean(msg._data?.isVideo || subtype.includes('video'));
    const isMissed = Boolean(
      subtype.includes('miss') ||
        subtype.includes('declined') ||
        subtype.includes('reject') ||
        subtype.includes('silence') ||
        subtype.includes('no_answer'),
    );
    const isOutgoing = Boolean(msg.fromMe || subtype.includes('outgoing'));
    const durationSec = Number(msg._data?.duration ?? msg.duration ?? 0) || 0;
    return {
      isVideo,
      isMissed,
      isOutgoing,
      durationSec,
      subtype,
    };
  }

  interface MessageLinkPreview {
    url: string;
    domain: string;
    title: string | null;
    description: string | null;
    thumbnailUrl: string | null;
  }

  function extractFirstHttpUrl(rawText: string): string | null {
    if (!rawText) return null;
    const match = /https?:\/\/[^\s<>"'`]+/i.exec(rawText);
    if (!match) return null;
    let url = match[0].replace(/[),.;!?]+$/, '');
    try {
      const parsed = new URL(url);
      if (parsed.protocol === 'http:' || parsed.protocol === 'https:') {
        return parsed.toString();
      }
    } catch {
      return null;
    }
    return null;
  }

  function extractMessageLinkPreview(msg?: WhatsAppMessage | null): MessageLinkPreview | null {
    if (!msg) return null;
    const data = msg._data;
    const rawMatched = typeof data?.matchedText === 'string' ? data.matchedText.trim() : '';
    const rawCanonical = typeof data?.canonicalUrl === 'string' ? data.canonicalUrl.trim() : '';
    const rawBody = typeof msg.body === 'string' ? msg.body.trim() : '';
    const rawCaption = typeof data?.caption === 'string' ? data.caption.trim() : '';

    const candidateUrl =
      extractFirstHttpUrl(rawCanonical) ||
      extractFirstHttpUrl(rawMatched) ||
      extractFirstHttpUrl(rawBody) ||
      extractFirstHttpUrl(rawCaption);
    if (!candidateUrl) return null;

    let domain = '';
    try {
      domain = new URL(candidateUrl).hostname.replace(/^www\./i, '');
    } catch {
      domain = '';
    }

    const title =
      typeof data?.title === 'string' && data.title.trim() ? data.title.trim().slice(0, 220) : null;
    const description =
      typeof data?.description === 'string' && data.description.trim()
        ? data.description.trim().slice(0, 420)
        : null;

    let thumbnailUrl: string | null = null;
    const rawThumbCandidate =
      (typeof data?.hqThumbnail === 'string' && data.hqThumbnail) ||
      (typeof data?.thumbnail === 'string' && data.thumbnail) ||
      (typeof data?.jpegThumbnail === 'string' && data.jpegThumbnail) ||
      (rawMatched && typeof data?.body === 'string' ? data.body : '');
    if (rawThumbCandidate) {
      const cleaned = rawThumbCandidate.replace(/^data:image\/[a-zA-Z0-9.+-]+;base64,/i, '').replace(/\s+/g, '');
      if (cleaned.length > 48 && /^[A-Za-z0-9+/=]+$/.test(cleaned)) {
        thumbnailUrl = `data:image/jpeg;base64,${cleaned}`;
      }
    }

    return {
      url: candidateUrl,
      domain,
      title,
      description,
      thumbnailUrl,
    };
  }

  function getMessagePreviewText(msg?: WhatsAppMessage | null): string {
    if (!msg) return '';
    const data = msg._data;
    const rawBodyRaw = typeof msg.body === 'string' ? msg.body.trim() : '';
    const looksLikeBase64Blob =
      rawBodyRaw.length > 120 && !/\s/.test(rawBodyRaw) && /^[A-Za-z0-9+/=]+$/.test(rawBodyRaw);
    const rawBody = looksLikeBase64Blob ? '' : rawBodyRaw;
    const caption = typeof data?.caption === 'string' ? data.caption.trim() : '';
    const matchedUrl = typeof data?.matchedText === 'string' ? data.matchedText.trim() : '';
    const canonicalUrl = typeof data?.canonicalUrl === 'string' ? data.canonicalUrl.trim() : '';
    const linkTitle = typeof data?.title === 'string' ? data.title.trim() : '';
    const textCandidate = rawBody || caption || matchedUrl || canonicalUrl || linkTitle;
    const type = String(msg.type || 'chat');
    if (type === 'call_log') {
      const info = extractCallInfo(msg);
      if (info) {
        if (info.isMissed) {
          return info.isVideo ? '[Panggilan video tak terjawab]' : '[Panggilan suara tak terjawab]';
        }
        if (info.isOutgoing) {
          return info.isVideo ? '[Panggilan video keluar]' : '[Panggilan suara keluar]';
        }
        return info.isVideo ? '[Panggilan video masuk]' : '[Panggilan suara masuk]';
      }
      return '[Log Panggilan]';
    }
    if (type === 'image') return textCandidate ? `[Foto] ${textCandidate}` : '[Foto]';
    if (type === 'video') return textCandidate ? `[Video] ${textCandidate}` : '[Video]';
    if (type === 'audio' || type === 'ptt') return '[Pesan Suara]';
    if (type === 'sticker') return '[Stiker]';
    if (type === 'document') {
      const fname = data?.filename || textCandidate;
      return fname ? `[Dokumen] ${fname}` : '[Dokumen]';
    }
    if (type === 'location') return '[Lokasi]';
    if (type === 'vcard' || type === 'multi_vcard') return '[Kontak]';
    if (type === 'revoked') return 'Pesan telah dihapus';
    if (textCandidate) return textCandidate;
    if (msg.hasMedia) return '[Media]';
    return '';
  }

  async function serializeChat(chat: WhatsAppChat, fetchAvatar = true) {
    const id = String(chat.id?._serialized || '');
    const isGroup = Boolean(chat.isGroup || id.endsWith('@g.us'));
    const isLid = !isGroup && id.endsWith('@lid');
    const lidUserDigits = isLid ? (id.split('@')[0] || '').replace(/[^0-9]/g, '') : '';
    let phoneDigits = extractPhoneDigitsFromChatId(id, isGroup);

    if (isLid && !phoneDigits) {
      phoneDigits = await resolveLidPhoneDigits(id);
    }

    let displayName = typeof chat.name === 'string' ? chat.name.trim() : '';
    if (isLid && lidUserDigits) {
      const nameDigitsOnly = displayName.replace(/[^0-9]/g, '');
      if (nameDigitsOnly === lidUserDigits) {
        displayName = '';
      }
    }

    if (!isGroup && (!phoneDigits || !displayName)) {
      try {
        if (typeof chat.getContact === 'function') {
          const contact = await chat.getContact();
          if (contact) {
            const cObj = contact as unknown as {
              id?: { _serialized?: string; server?: string; user?: string };
              phoneNumber?: { _serialized?: string } | string;
              pn?: { _serialized?: string } | string;
              verifiedName?: string;
            };
            const contactIdStr = String(cObj.id?._serialized || '');
            const contactIsLid = contactIdStr.endsWith('@lid') || cObj.id?.server === 'lid';
            if (!phoneDigits) {
              const pnDirect =
                extractPhoneDigitsFromPnSerialized(
                  typeof cObj.phoneNumber === 'string' ? cObj.phoneNumber : cObj.phoneNumber?._serialized,
                  id,
                ) ||
                extractPhoneDigitsFromPnSerialized(
                  typeof cObj.pn === 'string' ? cObj.pn : cObj.pn?._serialized,
                  id,
                );
              if (pnDirect) {
                phoneDigits = pnDirect;
              } else if (!isLid && !contactIsLid && typeof contact.number === 'string') {
                const numDigits = contact.number.replace(/[^0-9]/g, '');
                if (isRealPhoneDigitsForJid(id, numDigits)) phoneDigits = numDigits;
              }
            }
            if (!displayName) {
              const candName = (contact.name || contact.pushname || cObj.verifiedName || '').trim();
              const candDigits = candName.replace(/[^0-9]/g, '');
              if (candName && (!isLid || !lidUserDigits || candDigits !== lidUserDigits)) {
                displayName = candName;
              }
            }
          }
        }
      } catch {
        // Gunakan fallback nama/ID
      }
    }
    if (!displayName) {
      displayName = formatFallbackChatTitle(id, phoneDigits);
    }

    const profilePicUrl = fetchAvatar && id ? await getCachedProfilePicUrl(id, phoneDigits) : null;
    const lastMsg = chat.lastMessage || null;
    const timestamp = Number(lastMsg?.timestamp || chat.timestamp || 0);
    const lastMessageId = lastMsg?.id?._serialized ? String(lastMsg.id._serialized) : null;
    const lastMessageAck =
      lastMsg && lastMsg.fromMe
        ? typeof lastMsg.ack === 'number'
          ? lastMsg.ack
          : 1
        : null;
    const participantCount =
      isGroup && Array.isArray(chat.participants) ? chat.participants.length : null;

    return {
      id,
      name: displayName,
      phoneDigits,
      isGroup,
      participantCount,
      profilePicUrl,
      unreadCount: Number(chat.unreadCount || 0),
      timestamp,
      lastMessageId,
      lastMessagePreview: getMessagePreviewText(lastMsg),
      lastMessageFromMe: Boolean(lastMsg?.fromMe),
      lastMessageAck,
    };
  }

  async function serializeMessage(msg: WhatsAppMessage, chatId: string) {
    const id = String(msg.id?._serialized || `${msg.timestamp || Date.now()}-${Math.random().toString(36).slice(2, 8)}`);
    const type = String(msg.type || 'chat');
    const fromMe = Boolean(msg.fromMe);
    let senderName = '';
    let senderPhone = '';

    if (!fromMe) {
      const authorJid = String(msg.author || msg.from || '');
      if (authorJid.endsWith('@c.us') || authorJid.endsWith('@s.whatsapp.net')) {
        senderPhone = (authorJid.split('@')[0] || '').replace(/[^0-9]/g, '');
      } else if (authorJid.endsWith('@lid')) {
        senderPhone = await resolveLidPhoneDigits(authorJid);
      }
      if (chatId.endsWith('@g.us') && typeof msg.getContact === 'function') {
        try {
          const contact = await msg.getContact();
          if (contact) {
            senderName = (contact.name || contact.pushname || '').trim();
            const cObj = contact as unknown as {
              id?: { _serialized?: string; server?: string };
              phoneNumber?: { _serialized?: string } | string;
            };
            const contactIsLid = String(cObj.id?._serialized || '').endsWith('@lid') || cObj.id?.server === 'lid';
            if (!senderPhone) {
              const pnDirect = extractPhoneDigitsFromPnSerialized(
                typeof cObj.phoneNumber === 'string' ? cObj.phoneNumber : cObj.phoneNumber?._serialized,
                authorJid,
              );
              if (pnDirect) {
                senderPhone = pnDirect;
              } else if (!contactIsLid && typeof contact.number === 'string') {
                const digits = contact.number.replace(/[^0-9]/g, '');
                if (isRealPhoneDigitsForJid(authorJid, digits)) senderPhone = digits;
              }
            }
          }
        } catch {
          // Lewati error kontak
        }
      }
    }

    let quotedBody: string | null = null;
    let quotedId: string | null = null;
    if (msg.hasQuotedMsg && typeof msg.getQuotedMessage === 'function') {
      try {
        const quoted = await msg.getQuotedMessage();
        if (quoted) {
          quotedId = quoted.id?._serialized || null;
          quotedBody = getMessagePreviewText(quoted) || null;
        }
      } catch {
        quotedBody = null;
      }
    }

    const callInfo = extractCallInfo(msg);
    const ack = typeof msg.ack === 'number' ? msg.ack : fromMe ? 1 : 0;
    const msgTs = Number(msg.timestamp || Math.floor(Date.now() / 1000));
    const ackMeta = fromMe ? recordMessageAckMeta(id, ack, null, msgTs) : null;

    let thumbnailUrl: string | null = null;
    if (type === 'video' || type === 'image') {
      const rawThumb = typeof msg._data?.body === 'string' ? msg._data.body.replace(/\s+/g, '') : '';
      if (rawThumb.length > 64 && /^[A-Za-z0-9+/=]+$/.test(rawThumb)) {
        thumbnailUrl = `data:image/jpeg;base64,${rawThumb}`;
      }
    }

    const durationSec =
      type === 'audio' || type === 'ptt' || type === 'video'
        ? (() => {
            const d = Number(
              (msg as unknown as { duration?: unknown }).duration ?? msg._data?.duration ?? 0,
            );
            return Number.isFinite(d) && d > 0 ? Math.round(d) : null;
          })()
        : null;
    const waveform =
      type === 'audio' || type === 'ptt' ? extractWaveformSamples(msg._data?.waveform) : null;

    const linkPreview = extractMessageLinkPreview(msg);
    const resolvedBody =
      typeof msg.body === 'string' && msg.body.trim()
        ? msg.body
        : typeof msg._data?.caption === 'string' && msg._data.caption.trim()
          ? msg._data.caption
          : linkPreview?.url || '';

    return {
      id,
      chatId,
      body: resolvedBody,
      fromMe,
      timestamp: msgTs,
      type,
      ack,
      ackMeta,
      hasMedia: Boolean(msg.hasMedia || ['image', 'video', 'audio', 'ptt', 'sticker', 'document'].includes(type)),
      senderName,
      senderPhone,
      quotedBody,
      quotedId,
      filename: typeof msg._data?.filename === 'string' ? msg._data.filename : null,
      thumbnailUrl,
      durationSec,
      waveform,
      callInfo,
      linkPreview,
    };
  }

  async function enrichVideoThumbnails(
    serializedList: Array<{ id: string; type: string; thumbnailUrl?: string | null }>,
  ): Promise<void> {
    if (!client?.pupPage) return;
    const missingIds = serializedList
      .filter((m) => m.type === 'video' && !m.thumbnailUrl && m.id)
      .slice(-20)
      .map((m) => m.id);
    if (missingIds.length === 0) return;

    try {
      const thumbMap = await withTimeout(
        client.pupPage.evaluate((ids: string[]) => {
          const w = window as unknown as {
            Store?: Record<string, Record<string, unknown> | undefined>;
            require?: (name: string) => Record<string, unknown> | undefined;
          };
          const safeReq = (mod: string): Record<string, unknown> | null => {
            try {
              return typeof w.require === 'function' ? (w.require(mod) as Record<string, unknown>) || null : null;
            } catch {
              return null;
            }
          };
          const msgStore =
            (w.Store?.Msg as Record<string, unknown> | undefined) ||
            (safeReq('WAWebMsgCollection')?.MsgCollection as Record<string, unknown> | undefined) ||
            null;
          const out: Record<string, string> = {};
          if (!msgStore || typeof msgStore.get !== 'function') return out;
          for (const id of ids) {
            try {
              const m = (msgStore.get as (k: string) => Record<string, unknown> | null)(id);
              if (!m) continue;
              const rawBody = typeof m.body === 'string' ? m.body.replace(/\s+/g, '') : '';
              if (rawBody.length > 64 && /^[A-Za-z0-9+/=]+$/.test(rawBody)) {
                out[id] = `data:image/jpeg;base64,${rawBody}`;
              }
            } catch {
              // Abaikan
            }
          }
          return out;
        }, missingIds),
        3000,
        'pupPage.videoThumbs',
      );
      if (thumbMap && typeof thumbMap === 'object') {
        for (const item of serializedList) {
          if (!item.thumbnailUrl && typeof thumbMap[item.id] === 'string') {
            item.thumbnailUrl = thumbMap[item.id];
          }
        }
      }
    } catch {
      // Abaikan jika gagal mengambil thumbnail tambahan
    }
  }

  function isSafeMediaMime(mime: string): boolean {
    const clean = mime.split(';')[0].trim().toLowerCase();
    if (!/^[a-z0-9.+-]+\/[a-z0-9.+-]+$/.test(clean)) return false;
    if (clean === 'image/svg+xml' || clean === 'text/html') return false;
    return (
      clean.startsWith('image/') ||
      clean.startsWith('video/') ||
      clean.startsWith('audio/') ||
      clean.startsWith('application/') ||
      clean.startsWith('text/')
    );
  }

  function cancelActiveSend(reasonMessage = 'Pengiriman pesan dibatalkan.') {
    if (!currentSend.isActive) return;
    currentSend.cancelRequested = true;
    const owner = getSendOwnerSocket();
    if (owner) {
      owner.emit('bulk_send_cancelled', { message: reasonMessage });
    }
  }

  async function safeDestroyInstance(instance: WhatsAppClientInstance | null) {
    if (!instance) return;
    const browser = (instance as unknown as {
      pupBrowser?: {
        close?: () => Promise<void>;
        process?: () => { killed?: boolean; kill?: (sig?: string) => boolean } | null;
      };
    }).pupBrowser;

    const destroyTask = Promise.resolve()
      .then(() => instance.destroy())
      .catch((err: unknown) => {
        const msg = err instanceof Error ? err.message : String(err);
        if (!isTransientPuppeteerError(err)) {
          console.warn('Peringatan saat menghancurkan klien WhatsApp:', msg);
        }
      });
    await Promise.race([destroyTask, new Promise<void>((resolve) => setTimeout(resolve, 3500))]);

    try {
      if (browser && typeof browser.close === 'function') {
        await Promise.race([
          browser.close().catch(() => {}),
          new Promise<void>((resolve) => setTimeout(resolve, 1500)),
        ]);
      }
    } catch {
      // Browser sudah tertutup
    }

    // Pastikan proses Chromium milik sesi ini benar-benar berhenti agar file lock Windows dilepas
    try {
      const proc = browser && typeof browser.process === 'function' ? browser.process() : null;
      if (proc && !proc.killed && typeof proc.kill === 'function') {
        proc.kill('SIGKILL');
      }
    } catch {
      // Abaikan jika proses sudah keluar
    }
  }

  let cachedLocalBrowserExecutable: string | null | undefined = undefined;
  function findLocalBrowserExecutable(): string | undefined {
    if (cachedLocalBrowserExecutable !== undefined) {
      return cachedLocalBrowserExecutable || undefined;
    }
    const envCandidates = [
      process.env.PUPPETEER_EXECUTABLE_PATH,
      process.env.CHROME_PATH,
      process.env.BROWSER_PATH,
    ];
    for (const candidate of envCandidates) {
      if (candidate && fs.existsSync(candidate)) {
        cachedLocalBrowserExecutable = candidate;
        return candidate;
      }
    }

    const home = os.homedir();
    const localAppData = process.env.LOCALAPPDATA || '';
    const programFiles = process.env.PROGRAMFILES || 'C:\\Program Files';
    const programFilesX86 = process.env['PROGRAMFILES(X86)'] || 'C:\\Program Files (x86)';

    const candidates =
      process.platform === 'win32'
        ? [
            path.join(programFiles, 'Google', 'Chrome', 'Application', 'chrome.exe'),
            path.join(programFilesX86, 'Google', 'Chrome', 'Application', 'chrome.exe'),
            localAppData ? path.join(localAppData, 'Google', 'Chrome', 'Application', 'chrome.exe') : '',
            path.join(programFiles, 'Microsoft', 'Edge', 'Application', 'msedge.exe'),
            path.join(programFilesX86, 'Microsoft', 'Edge', 'Application', 'msedge.exe'),
            localAppData ? path.join(localAppData, 'Microsoft', 'Edge', 'Application', 'msedge.exe') : '',
            path.join(programFiles, 'BraveSoftware', 'Brave-Browser', 'Application', 'brave.exe'),
            path.join(programFilesX86, 'BraveSoftware', 'Brave-Browser', 'Application', 'brave.exe'),
            localAppData ? path.join(localAppData, 'BraveSoftware', 'Brave-Browser', 'Application', 'brave.exe') : '',
            localAppData ? path.join(localAppData, 'Chromium', 'Application', 'chrome.exe') : '',
          ]
        : process.platform === 'darwin'
          ? [
              '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',
              path.join(home, 'Applications', 'Google Chrome.app', 'Contents', 'MacOS', 'Google Chrome'),
              '/Applications/Microsoft Edge.app/Contents/MacOS/Microsoft Edge',
              path.join(home, 'Applications', 'Microsoft Edge.app', 'Contents', 'MacOS', 'Microsoft Edge'),
              '/Applications/Brave Browser.app/Contents/MacOS/Brave Browser',
              path.join(home, 'Applications', 'Brave Browser.app', 'Contents', 'MacOS', 'Brave Browser'),
              '/Applications/Chromium.app/Contents/MacOS/Chromium',
              path.join(home, 'Applications', 'Chromium.app', 'Contents', 'MacOS', 'Chromium'),
              '/Applications/Arc.app/Contents/MacOS/Arc',
              '/Applications/Vivaldi.app/Contents/MacOS/Vivaldi',
            ]
          : [
              '/usr/bin/google-chrome',
              '/usr/bin/google-chrome-stable',
              '/usr/bin/chromium',
              '/usr/bin/chromium-browser',
              '/usr/lib/chromium/chromium',
              '/usr/lib/chromium-browser/chromium-browser',
              '/snap/bin/chromium',
              '/usr/bin/microsoft-edge',
              '/usr/bin/microsoft-edge-stable',
              '/usr/bin/brave-browser',
              '/usr/bin/brave-browser-stable',
              '/var/lib/flatpak/exports/bin/com.google.Chrome',
              '/var/lib/flatpak/exports/bin/org.chromium.Chromium',
              path.join(home, '.local/share/flatpak/exports/bin/com.google.Chrome'),
              path.join(home, '.local/share/flatpak/exports/bin/org.chromium.Chromium'),
            ];

    const foundPath = candidates.find((p) => Boolean(p) && fs.existsSync(p));
    if (foundPath) {
      cachedLocalBrowserExecutable = foundPath;
      return foundPath;
    }

    const lookupCmd = process.platform === 'win32' ? 'where' : 'which';
    const binaries =
      process.platform === 'win32'
        ? ['chrome.exe', 'msedge.exe', 'brave.exe']
        : [
            'google-chrome',
            'google-chrome-stable',
            'chromium',
            'chromium-browser',
            'microsoft-edge',
            'brave-browser',
          ];

    for (const bin of binaries) {
      try {
        const out = execFileSync(lookupCmd, [bin], {
          encoding: 'utf8',
          stdio: ['ignore', 'pipe', 'ignore'],
          timeout: 3000,
        }).trim();
        const firstLine = out.split(/\r?\n/).map((l) => l.trim()).find(Boolean);
        if (firstLine && fs.existsSync(firstLine)) {
          cachedLocalBrowserExecutable = firstLine;
          return firstLine;
        }
      } catch {
        // Binary tidak ada di PATH
      }
    }

    cachedLocalBrowserExecutable = null;
    return undefined;
  }

  // Izinkan seluruh 6 sesi melakukan inisialisasi langsung tanpa antre lama agar QR tampil secepat mungkin
  const MAX_CONCURRENT_QR_INITS = MAX_SESSIONS;
  const activeInitSet = new Set<SessionId>();
  const initSlotTimers = new Map<SessionId, ReturnType<typeof setTimeout>>();
  const pendingInitQueue: Array<{
    sessionId: SessionId;
    forceRestart: boolean;
    priority: boolean;
    resolvers: Array<() => void>;
  }> = [];
  let lastInitLaunchAt = 0;

  function isQueuedForInit(sessionId: SessionId): boolean {
    return pendingInitQueue.some((item) => item.sessionId === sessionId);
  }

  function releaseInitSlot(sessionId: SessionId) {
    const t = initSlotTimers.get(sessionId);
    if (t) {
      clearTimeout(t);
      initSlotTimers.delete(sessionId);
    }
    if (activeInitSet.delete(sessionId)) {
      pumpInitQueue();
    }
  }

  function pumpInitQueue() {
    while (activeInitSet.size < MAX_CONCURRENT_QR_INITS && pendingInitQueue.length > 0) {
      const next = pendingInitQueue.shift()!;
      const rt = sessionRuntimes.get(next.sessionId);
      if (!rt || rt.intentionalLogout || (rt.isReady && !next.forceRestart)) {
        next.resolvers.forEach((r) => r());
        continue;
      }
      const waitMs = Math.max(0, 80 - (Date.now() - lastInitLaunchAt));
      lastInitLaunchAt = Date.now() + waitMs;
      activeInitSet.add(next.sessionId);
      const holdTimer = setTimeout(() => {
        initSlotTimers.delete(next.sessionId);
        if (activeInitSet.delete(next.sessionId)) {
          pumpInitQueue();
        }
      }, 10000);
      if (typeof holdTimer.unref === 'function') holdTimer.unref();
      initSlotTimers.set(next.sessionId, holdTimer);
      Promise.resolve()
        .then(() => (waitMs > 0 ? new Promise<void>((r) => setTimeout(r, waitMs)) : undefined))
        .then(() => runInitializeSessionClient(next.sessionId, { forceRestart: next.forceRestart }))
        .catch(() => {})
        .finally(() => {
          releaseInitSlot(next.sessionId);
          next.resolvers.forEach((r) => r());
        });
    }
  }

  async function initializeSessionClient(
    sessionId: SessionId,
    { forceRestart = false, priority = false } = {},
  ): Promise<void> {
    if (!waEngine) return;
    const rt = sessionRuntimes.get(sessionId);
    const meta = sessionMetaMap.get(sessionId);
    if (!rt || !meta) return;

    clearSessionReconnectTimer(sessionId);
    rt.intentionalLogout = false;

    if (rt.isReady && !forceRestart) {
      return;
    }

    // Jika sudah ada di antrean tunggu, cukup perbarui prioritas/forceRestart
    const existingIdx = pendingInitQueue.findIndex((item) => item.sessionId === sessionId);
    if (existingIdx >= 0) {
      const existing = pendingInitQueue[existingIdx];
      if (forceRestart) existing.forceRestart = true;
      if (priority && !existing.priority) {
        existing.priority = true;
        pendingInitQueue.splice(existingIdx, 1);
        pendingInitQueue.unshift(existing);
      }
      return new Promise<void>((resolve) => {
        existing.resolvers.push(resolve);
      });
    }

    if (rt.isInitializing && !forceRestart) {
      const elapsed = rt.initStartedAt > 0 ? Date.now() - rt.initStartedAt : 0;
      const maxInitWaitMs = rt.hasAuthenticated || hasSavedAuthDir(sessionId) ? 95000 : 120000;
      if (elapsed < maxInitWaitMs) {
        console.log(`[${sessionId}] Inisialisasi sudah berjalan (${Math.round(elapsed / 1000)}d), mengabaikan permintaan duplikat.`);
        return;
      }
      console.warn(`[AUTO-HEAL][${sessionId}] Inisialisasi melewati ${Math.round(maxInitWaitMs / 1000)}d — memulai ulang otomatis...`);
      forceRestart = true;
    }

    // Segera tandai status initializing di UI agar responsif saat antre maupun langsung jalan
    rt.isInitializing = true;
    rt.initStartedAt = Date.now();
    rt.hasAuthenticated = false;
    rt.isReady = false;
    rt.readyAt = 0;
    rt.consecutiveWatchdogMisses = 0;
    rt.qrCodeUrl = null;
    rt.pairingCode = null;
    rt.pairingPhone = null;
    rt.status = 'initializing';
    if (sessionId === activeSessionId) {
      syncActiveSessionPointers();
      io.emit('engine_status', {
        engineAvailable: true,
        status: 'initializing',
        message: `Menyiapkan koneksi ${meta.label} dan menunggu QR Code...`,
      });
    }
    broadcastSessionsUpdate();

    return new Promise<void>((resolve) => {
      const entry = {
        sessionId,
        forceRestart,
        priority,
        resolvers: [resolve],
      };
      if (priority) {
        const firstNonPriorityIdx = pendingInitQueue.findIndex((item) => !item.priority);
        if (firstNonPriorityIdx >= 0) pendingInitQueue.splice(firstNonPriorityIdx, 0, entry);
        else pendingInitQueue.push(entry);
      } else {
        pendingInitQueue.push(entry);
      }
      pumpInitQueue();
    });
  }

  async function runInitializeSessionClient(sessionId: SessionId, { forceRestart = false } = {}) {
    if (!waEngine) return;
    const rt = sessionRuntimes.get(sessionId);
    const meta = sessionMetaMap.get(sessionId);
    if (!rt || !meta) return;

    clearSessionReconnectTimer(sessionId);
    rt.intentionalLogout = false;

    if (rt.isReady && !forceRestart) {
      return;
    }

    rt.isInitializing = true;
    rt.initStartedAt = Date.now();
    rt.hasAuthenticated = false;
    rt.isReady = false;
    rt.readyAt = 0;
    rt.consecutiveWatchdogMisses = 0;
    rt.qrCodeUrl = null;
    rt.pairingCode = null;
    rt.pairingPhone = null;
    rt.status = 'initializing';
    setSessionAuthProgress(
      sessionId,
      'starting',
      `Menyiapkan browser Chromium untuk ${meta.label}...`,
      null,
      { broadcast: false },
    );
    if (sessionId === activeSessionId) {
      syncActiveSessionPointers();
      io.emit('engine_status', {
        engineAvailable: true,
        status: 'initializing',
        message: `Sedang menyiapkan koneksi ${meta.label} dan menunggu QR Code...`,
      });
    }
    broadcastSessionsUpdate();
    console.log(`[${sessionId}] Menginisialisasi klien WhatsApp (${meta.label})...`);

    if (rt.instance) {
      const oldInst = rt.instance;
      rt.instance = null;
      if (sessionId === activeSessionId) syncActiveSessionPointers();
      await safeDestroyInstance(oldInst);
    }

    // Bersihkan file lock & proses browser sisa crash/sleep yang mengunci profile sesi ini
    await releaseBrowserProfileLock(sessionId, true);

    // Flag Chromium minimal yang hemat bandwidth & stabil di jaringan lambat maupun cepat
    const launchArgs = [
      '--no-sandbox',
      '--disable-setuid-sandbox',
      '--disable-dev-shm-usage',
      '--disable-accelerated-2d-canvas',
      '--no-first-run',
      ...(process.platform !== 'win32' ? ['--no-zygote'] : []),
      '--disable-gpu',
      '--disable-extensions',
      '--disable-default-apps',
      '--disable-sync',
      '--mute-audio',
      '--no-default-browser-check',
      '--no-pings',
      '--disable-breakpad',
      '--disable-crash-reporter',
      '--disable-component-update',
      '--disable-domain-reliability',
      '--disable-client-side-phishing-detection',
      '--disable-hang-monitor',
      '--metrics-recording-only',
      '--disable-background-timer-throttling',
      '--disable-backgrounding-occluded-windows',
      '--disable-renderer-backgrounding',
    ];

    const proxyCfg = sanitizeProxyConfig(meta.proxyConfig);
    const proxyEnabled = Boolean(proxyCfg.protocol !== 'direct' && proxyCfg.host && proxyCfg.port);
    if (proxyEnabled) {
      launchArgs.push(`--proxy-server=${proxyCfg.protocol}://${proxyCfg.host}:${proxyCfg.port}`);
      console.log(`[PROXY][${sessionId}] Memasang proxy: ${proxyCfg.protocol}://${proxyCfg.host}:${proxyCfg.port}`);
    } else {
      console.log(`[PROXY][${sessionId}] Koneksi langsung (Direct / Tanpa Proxy)`);
    }

    const executablePath = findLocalBrowserExecutable();
    const puppeteerOptions: Record<string, unknown> = {
      headless: true,
      timeout: 300000,
      protocolTimeout: 300000,
      defaultViewport: null,
      args: launchArgs,
    };
    if (executablePath) {
      puppeteerOptions.executablePath = executablePath;
      console.log(`[BOOT][${sessionId}] Browser: ${executablePath}`);
    } else {
      console.log(`[BOOT][${sessionId}] Browser: bawaan Puppeteer`);
    }

    const instance = new waEngine.Client({
      authStrategy: new waEngine.LocalAuth({
        clientId: getSessionAuthClientId(sessionId),
        dataPath: SESSION_DIR,
      }),
      authTimeoutMs: 300000,
      webVersionCache: {
        type: 'none',
      },
      puppeteer: puppeteerOptions,
    });

    rt.instance = instance;
    if (sessionId === activeSessionId) {
      syncActiveSessionPointers();
    }

    let lastEmittedQrRaw = '';
    const emitQrString = async (rawQr: string, sourceTag: string) => {
      if (rt.instance !== instance || rt.isReady || rt.hasAuthenticated) return;
      if (
        sourceTag === 'fast-dom' &&
        hasSavedAuthDir(sessionId) &&
        Date.now() - (rt.initStartedAt || 0) < 35000
      ) {
        return;
      }
      const qr = rawQr.trim();
      if (!qr || qr === lastEmittedQrRaw) return;
      lastEmittedQrRaw = qr;
      releaseInitSlot(sessionId);
      rt.consecutiveInitFailures = 0;
      rt.isInitializing = false;
      rt.hasAuthenticated = false;
      rt.isReady = false;
      rt.status = 'qr';
      try {
        const dataUrl = await QRCode.toDataURL(qr, {
          width: 280,
          margin: 2,
          errorCorrectionLevel: 'L',
        });
        // Pastikan status sesi belum berubah menjadi ready/terautentikasi saat QR dibuat
        if (rt.instance !== instance || rt.isReady || rt.hasAuthenticated) return;
        rt.qrCodeUrl = dataUrl;
        rt.status = 'qr';
        setSessionAuthProgress(
          sessionId,
          'qr_ready',
          'Kode QR siap dipindai di WhatsApp HP (Perangkat Tertaut).',
          null,
          { broadcast: false },
        );
        if (sessionId === activeSessionId) {
          syncActiveSessionPointers();
          io.emit('qr_code', { qrCodeUrl: rt.qrCodeUrl, sessionId });
        }
        io.emit('session_qr', { sessionId, qrCodeUrl: rt.qrCodeUrl });
        broadcastSessionsUpdate();
        console.log(`[QR][${sessionId}] Kode QR success — sudah tampil di frontend.`);
      } catch (qrErr: unknown) {
        const msg = qrErr instanceof Error ? qrErr.message : String(qrErr);
        console.error(`[QR][${sessionId}] Gagal membuat gambar QR lokal:`, msg);
        if (sessionId === activeSessionId && waEngine.qrcodeTerminal) {
          waEngine.qrcodeTerminal.generate(qr, { small: true });
        }
      }
    };

    // Pantau progress browser, blokir telemetry/font via CDP (zero hang, aman jaringan lelet), & ekstrak QR secepat mungkin
    let bootBrowserAttached = false;
    let bootPageAttached = false;
    let cdpBootApplied = false;
    let cdpSessionRef: {
      send?: (method: string, params?: Record<string, unknown>) => Promise<unknown>;
      on?: (event: string, listener: (params: Record<string, unknown>) => void) => void;
    } | null = null;
    let inFlightEarlyQrPoll = false;
    const bootMonitorTimer = setInterval(() => {
      if (rt.instance !== instance || rt.isReady || rt.hasAuthenticated) {
        clearInterval(bootMonitorTimer);
        return;
      }
      const pupBrowser = instance.pupBrowser as unknown as {
        isConnected?: () => boolean;
        once?: (ev: string, cb: (...args: unknown[]) => void) => void;
      } | undefined;
      if (pupBrowser && !bootBrowserAttached) {
        bootBrowserAttached = true;
        console.log(`[BOOT][${sessionId}] Browser Chromium terbuka, memuat WhatsApp Web...`);
        setSessionAuthProgress(
          sessionId,
          'loading_wa',
          `Browser Chromium terbuka — memuat WhatsApp Web...`,
          null,
        );
        if (sessionId === activeSessionId && !rt.qrCodeUrl) {
          io.emit('engine_status', {
            engineAvailable: true,
            status: 'initializing',
            sessionId,
            message: `Browser terbuka untuk ${meta.label} — memuat WhatsApp Web...`,
          });
        }
        pupBrowser.once?.('disconnected', () => {
          if (rt.instance !== instance || rt.isReady || rt.intentionalLogout) return;
          clearInterval(bootMonitorTimer);
          releaseInitSlot(sessionId);
          console.warn(`[BOOT][${sessionId}] Browser tertutup sebelum siap. Membersihkan lock & memulai ulang cepat...`);
          rt.isInitializing = false;
          rt.initStartedAt = 0;
          rt.status = 'disconnected';
          rt.instance = null;
          setSessionAuthProgress(
            sessionId,
            'reconnecting',
            'Browser tertutup sebelum siap — membersihkan lock & memulai ulang...',
            null,
            { broadcast: false },
          );
          if (sessionId === activeSessionId) syncActiveSessionPointers();
          broadcastSessionsUpdate();
          cleanStaleBrowserLocks(sessionId);
          scheduleSessionReconnect(sessionId, 1200);
        });
      }
      const pupPage = instance.pupPage;
      if (pupPage && !bootPageAttached) {
        bootPageAttached = true;
        releaseInitSlot(sessionId);
        console.log(`[BOOT][${sessionId}] Halaman WhatsApp Web aktif, mempercepat pemuatan QR...`);
        if (
          proxyEnabled &&
          (proxyCfg.protocol === 'http' || proxyCfg.protocol === 'https') &&
          (proxyCfg.username || proxyCfg.password) &&
          typeof pupPage.authenticate === 'function'
        ) {
          pupPage
            .authenticate({
              username: proxyCfg.username || '',
              password: proxyCfg.password || '',
            })
            .catch(() => {});
        }
        if (!rt.qrCodeUrl && !rt.hasAuthenticated) {
          setSessionAuthProgress(
            sessionId,
            'loading_wa',
            'Halaman WhatsApp Web aktif — menyiapkan QR Code / tautan perangkat...',
            null,
          );
        }
        if (!cdpBootApplied && typeof pupPage.target === 'function') {
          cdpBootApplied = true;
          Promise.resolve()
            .then(async () => {
              const tgt = pupPage.target?.();
              if (!tgt || typeof tgt.createCDPSession !== 'function') return;
              const cdp = await tgt.createCDPSession();
              cdpSessionRef = cdp;
              await cdp.send?.('Network.enable');
              cdp.on?.('Network.loadingFinished', (params: Record<string, unknown>) => {
                if (rt.instance !== instance) return;
                const len = Number(params?.encodedDataLength || 0);
                if (Number.isFinite(len) && len > 0) rt.rxBytes += len;
              });
              cdp.on?.('Network.webSocketFrameReceived', (params: Record<string, unknown>) => {
                if (rt.instance !== instance) return;
                const resp = params?.response as Record<string, unknown> | undefined;
                const payload = typeof resp?.payloadData === 'string' ? resp.payloadData : '';
                if (payload) rt.rxBytes += rt.isReady ? Buffer.byteLength(payload, 'utf8') : payload.length;
              });
              cdp.on?.('Network.webSocketFrameSent', (params: Record<string, unknown>) => {
                if (rt.instance !== instance) return;
                const resp = params?.response as Record<string, unknown> | undefined;
                const payload = typeof resp?.payloadData === 'string' ? resp.payloadData : '';
                if (payload) rt.txBytes += rt.isReady ? Buffer.byteLength(payload, 'utf8') : payload.length;
              });
              cdp.on?.('Network.requestWillBeSent', (params: Record<string, unknown>) => {
                if (rt.instance !== instance) return;
                const req = params?.request as Record<string, unknown> | undefined;
                if (!req) return;
                const urlLen = typeof req.url === 'string' ? req.url.length : 0;
                const postLen = typeof req.postData === 'string' ? Buffer.byteLength(req.postData, 'utf8') : 0;
                rt.txBytes += urlLen + postLen + 240;
              });
              await cdp.send?.('Network.setBlockedURLs', {
                urls: [
                  '*crashlogs.whatsapp.net*',
                  '*dit.whatsapp.net*',
                  '*connect.facebook.net*',
                  '*www.facebook.com/tr*',
                  '*graph.facebook.com*',
                  '*.woff2',
                  '*.woff',
                  '*.ttf',
                  '*.mp4',
                  '*.webm',
                ],
              });
              setTimeout(() => {
                if (rt.instance === instance) {
                  void checkSessionPublicIp(sessionId, { broadcast: true });
                }
              }, 2200);
            })
            .catch(() => {});
        }
      }

      // Ekstrak [data-ref] langsung dari DOM sebelum waitUntil:'load' selesai agar QR tampil cepat di jaringan lelet
      // Untuk sesi yang sudah pernah tertaut (saved auth), beri waktu 35 detik agar sesi lama tidak tertimpa QR prematur.
      const allowFastDomQr =
        !hasSavedAuthDir(sessionId) || Date.now() - (rt.initStartedAt || 0) >= 35000;
      if (
        allowFastDomQr &&
        pupPage &&
        !rt.qrCodeUrl &&
        !rt.hasAuthenticated &&
        !inFlightEarlyQrPoll &&
        typeof pupPage.evaluate === 'function' &&
        !isPupPageDetached(instance)
      ) {
        inFlightEarlyQrPoll = true;
        withTimeout(
          pupPage.evaluate(() => {
            try {
              const el = document.querySelector('[data-ref]');
              return el ? String(el.getAttribute('data-ref') || '') : '';
            } catch {
              return '';
            }
          }),
          900,
          'earlyQrPoll',
        )
          .then((refVal) => {
            if (typeof refVal === 'string' && refVal.length > 20) {
              return emitQrString(refVal, 'fast-dom');
            }
            return undefined;
          })
          .catch(() => {})
          .finally(() => {
            inFlightEarlyQrPoll = false;
          });
      }
    }, 350);
    if (typeof bootMonitorTimer.unref === 'function') bootMonitorTimer.unref();

    let lastWaStateLogged = '';
    instance.on('change_state', (rawState: unknown) => {
      if (rt.instance !== instance) return;
      const nextState = String(rawState || '').trim();
      if (!nextState || nextState === lastWaStateLogged) return;
      lastWaStateLogged = nextState;
      console.log(`[SIGNAL][${sessionId}] Status WhatsApp: ${nextState}`);
    });

    instance.on('qr', async (rawQr: unknown) => {
      if (rt.instance !== instance) return;
      const qr = typeof rawQr === 'string' ? rawQr : String(rawQr ?? '');
      await emitQrString(qr, 'wwebjs');
    });

    instance.on('code', (rawCode: unknown) => {
      if (rt.instance !== instance) return;
      const code = String(rawCode || '').trim();
      if (!code) return;
      rt.pairingCode = code;
      rt.pairingPending = false;
      rt.pairingWatchdogRepairing = false;
      if (!rt.pairingRequestedAt) rt.pairingRequestedAt = Date.now();
      setSessionAuthProgress(
        sessionId,
        'pairing_code_ready',
        'Kode tautan 8 karakter siap — masukkan di WhatsApp HP Anda.',
        null,
        { broadcast: false },
      );
      if (sessionId === activeSessionId) {
        syncActiveSessionPointers();
        io.emit('pairing_code', {
          code,
          phoneNumber: rt.pairingPhone,
          pairingRequestedAt: rt.pairingRequestedAt,
          sessionId,
        });
      }
      io.emit('session_pairing_code', {
        sessionId,
        code,
        phoneNumber: rt.pairingPhone,
        pairingRequestedAt: rt.pairingRequestedAt,
      });
      broadcastSessionsUpdate();
    });

    instance.on('loading_screen', (rawPercent: unknown, rawMsg: unknown) => {
      if (rt.instance !== instance) return;
      const pct = Math.min(100, Math.max(0, Number(rawPercent || 0)));
      const labelMsg = String(rawMsg || 'Menyinkronkan WhatsApp Web...');
      rt.initStartedAt = Date.now();
      rt.hasAuthenticated = true;
      rt.status = 'initializing';
      rt.isInitializing = true;
      setSessionAuthProgress(
        sessionId,
        'syncing',
        `Menyinkronkan WhatsApp Web (${pct}%): ${labelMsg}`,
        pct,
        { broadcast: true, throttleMs: 800 },
      );
      if (sessionId === activeSessionId) {
        syncActiveSessionPointers();
        io.emit('engine_status', {
          engineAvailable: true,
          status: 'initializing',
          sessionId,
          message: `Terautentikasi di HP — menyinkronkan WhatsApp Web (${pct}%): ${labelMsg}`,
        });
      }
    });

    instance.on('authenticated', () => {
      if (rt.instance !== instance) return;
      releaseInitSlot(sessionId);
      console.log(`[${sessionId}] Sesi WhatsApp berhasil diautentikasi di HP. Menyinkronkan klien...`);
      rt.qrCodeUrl = null;
      rt.pairingCode = null;
      rt.pairingPhone = null;
      rt.pairingRequestedAt = 0;
      rt.pairingPending = false;
      rt.pairingWatchdogRepairing = false;
      rt.isInitializing = true;
      rt.hasAuthenticated = true;
      rt.initStartedAt = Date.now();
      rt.status = 'initializing';
      setSessionAuthProgress(
        sessionId,
        'authenticated',
        'Terautentikasi di HP! Menyiapkan sesi & menyinkronkan daftar chat...',
        10,
        { broadcast: false },
      );
      if (sessionId === activeSessionId) {
        syncActiveSessionPointers();
        io.emit('engine_status', {
          engineAvailable: true,
          status: 'initializing',
          sessionId,
          message: `${meta.label} terautentikasi di HP! Menyinkronkan pesan & daftar chat...`,
        });
      }
      broadcastSessionsUpdate();
    });

    let finalizedReady = false;
    let postAuthProbeInFlight = false;
    let postAuthProbeHits = 0;
    const postAuthProbeStartedAt = Date.now();
    const finalizeSessionReady = (source: string) => {
      if (finalizedReady || rt.instance !== instance || rt.intentionalLogout) return;
      finalizedReady = true;
      clearInterval(bootMonitorTimer);
      clearInterval(postAuthReadyProbe);
      releaseInitSlot(sessionId);
      if (cdpSessionRef && typeof cdpSessionRef.send === 'function') {
        cdpSessionRef.send('Network.setBlockedURLs', { urls: [] }).catch(() => {});
      }
      const phoneRaw = String(instance.info?.wid?.user || '').replace(/[^0-9]/g, '');
      const pushnameRaw = typeof instance.info?.pushname === 'string' ? instance.info.pushname.trim().slice(0, 64) : '';
      rt.consecutiveInitFailures = 0;
      rt.isReady = true;
      rt.isInitializing = false;
      rt.hasAuthenticated = false;
      rt.initStartedAt = 0;
      rt.readyAt = Date.now();
      rt.consecutiveWatchdogMisses = 0;
      rt.qrCodeUrl = null;
      rt.pairingCode = null;
      rt.pairingPhone = null;
      rt.pairingRequestedAt = 0;
      rt.pairingPending = false;
      rt.pairingWatchdogRepairing = false;
      rt.status = 'ready';
      rt.lastFailedAt = 0;
      setSessionAuthProgress(sessionId, 'ready', 'Terhubung dan siap digunakan.', 100, { broadcast: false });
      meta.everConnected = true;
      meta.lastConnectedAt = Date.now();
      meta.lastDisconnectReason = null;
      if (phoneRaw.length >= 5) meta.phoneDigits = phoneRaw;
      if (pushnameRaw) meta.pushname = pushnameRaw;
      saveSessionsMetadata();
      attachPupPageHealthListeners(sessionId, instance);
      void measureSessionLatency(sessionId).then(() => broadcastSessionsUpdate());
      void checkSessionPublicIp(sessionId, { broadcast: true });
      setTimeout(() => {
        if (rt.instance === instance && rt.isReady) {
          void inspectAndRepairPage(instance, 4000).then((r) => {
            if (r.repairedNow) {
              console.log(`[SELF-HEAL][${sessionId}] Modul Store.WidFactory dipulihkan otomatis setelah terhubung.`);
            }
          });
        }
      }, 1500);
      console.log(`[${sessionId}] ${meta.label} siap digunakan${meta.phoneDigits ? ` (+${meta.phoneDigits})` : ''} [${source}].`);
      if (sessionId === activeSessionId) {
        syncActiveSessionPointers();
        io.emit('whatsapp_ready', {
          message: `${meta.label}${meta.phoneDigits ? ` (+${meta.phoneDigits})` : ''} terhubung dan siap!`,
          sessionId,
          label: meta.label,
          phoneDigits: meta.phoneDigits,
        });
        if (currentScan.isActive && currentScan.waitingForFailover && !currentScan.cancelRequested) {
          resumeScanAfterFailover(1800, `${meta.label} siap! Melanjutkan pemeriksaan nomor...`);
        }
      }
      broadcastSessionsUpdate();
    };

    const postAuthReadyProbe = setInterval(() => {
      if (finalizedReady || rt.instance !== instance || rt.isReady || rt.intentionalLogout) {
        clearInterval(postAuthReadyProbe);
        return;
      }
      const elapsedMs = Date.now() - postAuthProbeStartedAt;
      if (elapsedMs > 95000) {
        clearInterval(postAuthReadyProbe);
        return;
      }
      if (!rt.hasAuthenticated && (!hasSavedAuthDir(sessionId) || elapsedMs < 6000)) return;
      if (postAuthProbeInFlight || !instance.pupPage || isPupPageDetached(instance) || typeof instance.pupPage.evaluate !== 'function') return;
      postAuthProbeInFlight = true;
      withTimeout(
        instance.pupPage.evaluate(() => {
          try {
            const hasQr = Boolean(document.querySelector('[data-ref], canvas[aria-label*="QR" i], canvas[aria-label*="Scan" i]'));
            if (hasQr) return { ready: false, chats: 0, hasQr: true };
            const pane = Boolean(document.querySelector('#pane-side, [data-testid="chat-list"], div[aria-label][role="grid"]'));
            const w = window as unknown as {
              Store?: Record<string, Record<string, unknown> | undefined>;
              require?: (name: string) => Record<string, unknown> | undefined;
            };
            let chatCount = 0;
            try {
              const waChatMod = typeof w.require === 'function' ? w.require('WAWebChatCollection') : null;
              const waCols = typeof w.require === 'function' ? w.require('WAWebCollections') : null;
              const chatCol = (waChatMod?.ChatCollection || waCols?.Chat || w.Store?.Chat) as Record<string, unknown> | undefined;
              if (chatCol && typeof chatCol.getModelsArray === 'function') {
                const arr = (chatCol.getModelsArray as () => unknown[])();
                chatCount = Array.isArray(arr) ? arr.length : 0;
              }
            } catch {
              // ignore
            }
            return { ready: pane || chatCount > 0, chats: chatCount, hasQr: false };
          } catch {
            return { ready: false, chats: 0, hasQr: false };
          }
        }),
        2000,
        'postAuthReadyProbe',
      )
        .then(async (res) => {
          if (finalizedReady || rt.instance !== instance || rt.isReady || rt.intentionalLogout) return;
          if (!res || res.hasQr) {
            postAuthProbeHits = 0;
            return;
          }
          if (res.ready) {
            postAuthProbeHits += 1;
            const fastPromote = res.chats > 0 && rt.hasAuthenticated && elapsedMs >= 8000;
            if (postAuthProbeHits >= 2 || fastPromote) {
              console.log(`[BOOT][${sessionId}] UI WhatsApp Web sudah aktif (${res.chats} chat). Mempromosikan sesi ke ready...`);
              await inspectAndRepairPage(instance, 3500).catch(() => {});
              finalizeSessionReady('fast-probe');
            }
          } else {
            postAuthProbeHits = 0;
          }
        })
        .catch(() => {})
        .finally(() => {
          postAuthProbeInFlight = false;
        });
    }, 2500);
    if (typeof postAuthReadyProbe.unref === 'function') postAuthReadyProbe.unref();

    instance.on('ready', () => {
      finalizeSessionReady('event');
    });

    instance.on('auth_failure', async (rawMsg: unknown) => {
      if (rt.instance !== instance) return;
      clearInterval(bootMonitorTimer);
      clearInterval(postAuthReadyProbe);
      releaseInitSlot(sessionId);
      const msg = String(rawMsg || 'Autentikasi gagal');
      console.error(`[${sessionId}] Autentikasi WhatsApp gagal:`, msg);
      const wasActive = sessionId === activeSessionId;
      if (wasActive) {
        if (!rt.intentionalLogout && currentScan.isActive && !currentScan.cancelRequested) {
          pauseScanForFailover(`Autentikasi ${meta.label} gagal — beralih ke sesi cadangan...`);
        } else {
          cancelActiveScan('Autentikasi WhatsApp gagal.');
        }
        cancelActiveSend('Autentikasi WhatsApp gagal.');
      }
      rt.isReady = false;
      rt.isInitializing = false;
      rt.hasAuthenticated = false;
      rt.initStartedAt = 0;
      rt.qrCodeUrl = null;
      rt.pairingCode = null;
      rt.pairingPhone = null;
      rt.pairingRequestedAt = 0;
      rt.pairingPending = false;
      rt.pairingWatchdogRepairing = false;
      rt.status = 'auth_failure';
      rt.lastFailedAt = Date.now();
      rt.ipInfo = null;
      setSessionAuthProgress(sessionId, 'error', `Autentikasi gagal: ${msg.slice(0, 120)}`, null, { broadcast: false });
      meta.lastDisconnectedAt = Date.now();
      meta.lastDisconnectReason = msg.slice(0, 140);
      saveSessionsMetadata();

      rt.instance = null;
      if (wasActive) {
        syncActiveSessionPointers();
        io.emit('auth_failure', { message: `[${meta.label}] ${msg}`, sessionId });
      }
      broadcastSessionsUpdate();
      await safeDestroyInstance(instance);

      if (wasActive && !rt.intentionalLogout) {
        const failedOver = await attemptAutoFailover(sessionId, 'Autentikasi gagal');
        if (!failedOver) {
          scheduleSessionReconnect(sessionId, 5000);
        }
      }
    });

    instance.on('disconnected', async (rawReason: unknown) => {
      if (rt.instance !== instance) return;
      clearInterval(bootMonitorTimer);
      clearInterval(postAuthReadyProbe);
      const reason = String(rawReason || 'Terputus');
      const isLogout = /LOGOUT/i.test(reason);
      const wasActive = sessionId === activeSessionId;
      const isIntentional = rt.intentionalLogout;
      console.log(`[${sessionId}] Klien WhatsApp terputus: ${reason} (intentional=${isIntentional})`);
      if (wasActive) {
        if (!isIntentional && currentScan.isActive && !currentScan.cancelRequested) {
          pauseScanForFailover(`${meta.label} terputus (${reason}). Mencari sesi cadangan untuk melanjutkan pemeriksaan...`);
        } else {
          cancelActiveScan('Koneksi WhatsApp terputus.');
        }
        cancelActiveSend('Koneksi WhatsApp terputus.');
      }
      rt.profilePicCache.clear();
      rt.lidPhoneCache.clear();
      if (isLogout || isIntentional) {
        rt.messageAckMetaMap.clear();
        rt.recentCallLogs.length = 0;
      }
      rt.isReady = false;
      rt.isInitializing = false;
      rt.hasAuthenticated = false;
      rt.initStartedAt = 0;
      rt.qrCodeUrl = null;
      rt.pairingCode = null;
      rt.pairingPhone = null;
      rt.pairingRequestedAt = 0;
      rt.pairingPending = false;
      rt.pairingWatchdogRepairing = false;
      rt.status = 'disconnected';
      rt.lastFailedAt = Date.now();
      rt.ipInfo = null;
      setSessionAuthProgress(
        sessionId,
        isLogout || isIntentional ? 'idle' : 'reconnecting',
        isLogout
          ? 'Sesi logout — siap ditautkan ulang.'
          : isIntentional
            ? null
            : `Terputus (${reason.slice(0, 80)}) — menyiapkan pemulihan otomatis...`,
        null,
        { broadcast: false },
      );
      meta.lastDisconnectedAt = Date.now();
      meta.lastDisconnectReason = reason.slice(0, 140);
      if (isLogout) {
        meta.everConnected = false;
        meta.phoneDigits = null;
        meta.pushname = null;
      }
      saveSessionsMetadata();

      rt.instance = null;
      if (wasActive) {
        syncActiveSessionPointers();
        io.emit('whatsapp_disconnected', {
          sessionId,
          reason: isLogout
            ? `${meta.label}: LOGOUT — Sesi berakhir.`
            : `${meta.label}: ${reason}`,
        });
      }
      broadcastSessionsUpdate();
      await safeDestroyInstance(instance);
      if (isLogout) {
        await new Promise((r) => setTimeout(r, 900));
        await removeDirSafely(getSessionProfileDir(sessionId));
      }

      if (wasActive && !isIntentional) {
        const failedOver = await attemptAutoFailover(sessionId, reason);
        if (!failedOver) {
          scheduleSessionReconnect(sessionId, isLogout ? 2000 : 5000);
        }
      } else if (!wasActive && !isIntentional && !isLogout && meta.everConnected && hasSavedAuthDir(sessionId)) {
        scheduleSessionReconnect(sessionId, 8000);
      }
    });

    instance.on('message_create', async (rawMsg: unknown) => {
      if (rt.instance !== instance) return;
      const msg = rawMsg as WhatsAppMessage;
      try {
        const msgObj = msg as unknown as {
          isStatus?: boolean;
          author?: string;
          caption?: string;
          backgroundColor?: string | number;
          viewed?: boolean;
          _data?: { isStatus?: boolean; isStatusV3?: boolean; caption?: string; backgroundColor?: string | number; mimetype?: string };
        };
        const rawFrom = String(msg.from || '');
        const rawTo = String(msg.to || '');
        const rawRemote = String(msg.id?.remote || '');
        const msgType = String(msg.type || 'chat');
        const isStatusEvent = Boolean(
          msgObj.isStatus ||
            msgObj._data?.isStatus ||
            msgObj._data?.isStatusV3 ||
            rawFrom === 'status@broadcast' ||
            rawTo === 'status@broadcast' ||
            rawRemote === 'status@broadcast',
        );
        if (isStatusEvent && msgType !== 'revoked' && msgType !== 'protocol' && msgType !== 'e2e_notification') {
          const authorRaw = String(msgObj.author || (rawFrom !== 'status@broadcast' ? rawFrom : '') || '').trim();
          const idRaw = String(msg.id?._serialized || '');
          if (authorRaw && authorRaw !== 'status@broadcast' && idRaw) {
            const rawTs = Number(msg.timestamp || Math.floor(Date.now() / 1000));
            const ts = rawTs > 1e12 ? Math.floor(rawTs / 1000) : rawTs;
            const phoneDigits = authorRaw.endsWith('@c.us') ? authorRaw.split('@')[0].replace(/[^0-9]/g, '') : '';
            const hasMedia = Boolean(msg.hasMedia || msgType === 'image' || msgType === 'video');
            const rawBg = msgObj.backgroundColor ?? msgObj._data?.backgroundColor;
            const bgHex =
              typeof rawBg === 'number'
                ? `#${(rawBg & 0xffffff).toString(16).padStart(6, '0')}`
                : typeof rawBg === 'string' && /^#[0-9a-fA-F]{6}$/.test(rawBg)
                  ? rawBg
                  : '#075e54';
            recordLiveStory(sessionId, {
              authorId: authorRaw,
              name: phoneDigits ? `+${phoneDigits}` : 'Kontak',
              phoneDigits,
              item: {
                id: idRaw,
                type: msgType,
                body: hasMedia ? '' : (typeof msg.body === 'string' ? msg.body.slice(0, 600) : ''),
                caption: typeof (msgObj.caption || msgObj._data?.caption) === 'string' ? String(msgObj.caption || msgObj._data?.caption).slice(0, 400) : '',
                backgroundColor: bgHex,
                timestamp: ts,
                isFromMe: Boolean(msg.fromMe),
                hasMedia,
                viewed: Boolean(msgObj.viewed),
                mimetype: typeof msgObj._data?.mimetype === 'string' ? msgObj._data.mimetype : '',
                thumbnail: null,
              },
            });
          }
          return;
        }
        if (!rt.isReady || sessionId !== activeSessionId) return;
        const chatId = msg.fromMe ? String(msg.to || msg.id?.remote || '') : String(msg.from || msg.id?.remote || '');
        if (!chatId || !isInboxChatId(chatId) || IGNORED_INBOX_MSG_TYPES.has(msgType)) return;

        // Hindari membanjiri thread Puppeteer saat pemindaian nomor atau kirim massal aktif
        if (currentScan.isActive || currentSend.isActive) {
          const isGroup = chatId.endsWith('@g.us');
          const phoneDigits = extractPhoneDigitsFromChatId(chatId, isGroup) || (chatId.endsWith('@lid') ? lidPhoneCache.get(chatId)?.digits || '' : '');
          const timestamp = Number(msg.timestamp || Math.floor(Date.now() / 1000));
          const type = String(msg.type || 'chat');
          const preview = getMessagePreviewText(msg);
          const linkPreview = extractMessageLinkPreview(msg);
          const callInfo = extractCallInfo(msg);
          const ack = typeof msg.ack === 'number' ? msg.ack : msg.fromMe ? 1 : 0;
          const msgId = String(msg.id?._serialized || `${timestamp}-${Math.random().toString(36).slice(2, 8)}`);
          const ackMeta = msg.fromMe ? recordMessageAckMeta(msgId, ack, null, timestamp) : null;
          io.emit('inbox_incoming_message', {
            chat: {
              id: chatId,
              name: formatFallbackChatTitle(chatId, phoneDigits),
              phoneDigits,
              isGroup,
              participantCount: null,
              profilePicUrl: profilePicCache.get(chatId)?.url || null,
              unreadCount: msg.fromMe ? 0 : 1,
              timestamp,
              lastMessageId: msgId,
              lastMessagePreview: preview,
              lastMessageFromMe: Boolean(msg.fromMe),
              lastMessageAck: msg.fromMe ? ack : null,
            },
            message: {
              id: msgId,
              chatId,
              body:
                typeof msg.body === 'string' && msg.body.trim()
                  ? msg.body
                  : linkPreview?.url || '',
              fromMe: Boolean(msg.fromMe),
              timestamp,
              type,
              ack,
              ackMeta,
              hasMedia: Boolean(msg.hasMedia || ['image', 'video', 'audio', 'ptt', 'sticker', 'document'].includes(type)),
              senderName: '',
              senderPhone: phoneDigits,
              quotedBody: null,
              quotedId: null,
              filename: typeof msg._data?.filename === 'string' ? msg._data.filename : null,
              durationSec:
                type === 'audio' || type === 'ptt' || type === 'video'
                  ? (() => {
                      const d = Number(
                        (msg as unknown as { duration?: unknown }).duration ?? msg._data?.duration ?? 0,
                      );
                      return Number.isFinite(d) && d > 0 ? Math.round(d) : null;
                    })()
                  : null,
              waveform:
                type === 'audio' || type === 'ptt' ? extractWaveformSamples(msg._data?.waveform) : null,
              callInfo,
              linkPreview,
            },
          });
          return;
        }

        let chatObj: WhatsAppChat | null = null;
        if (typeof msg.getChat === 'function') {
          try {
            chatObj = await withTimeout(msg.getChat(), 5000, 'msg.getChat');
          } catch {
            chatObj = null;
          }
        }
        const resolvedChatId = chatObj?.id?._serialized || chatId;
        if (!isInboxChatId(resolvedChatId)) return;

        const serializedMsg = await serializeMessage(msg, resolvedChatId);
        const resolvedFallbackPhone =
          extractPhoneDigitsFromChatId(resolvedChatId, resolvedChatId.endsWith('@g.us')) ||
          (resolvedChatId.endsWith('@lid') ? await resolveLidPhoneDigits(resolvedChatId) : '');
        const serializedChat = chatObj
          ? await serializeChat(chatObj, true)
          : {
              id: resolvedChatId,
              name: formatFallbackChatTitle(resolvedChatId, resolvedFallbackPhone),
              phoneDigits: resolvedFallbackPhone,
              isGroup: resolvedChatId.endsWith('@g.us'),
              participantCount: null,
              profilePicUrl: await getCachedProfilePicUrl(resolvedChatId, resolvedFallbackPhone),
              unreadCount: msg.fromMe ? 0 : 1,
              timestamp: serializedMsg.timestamp,
              lastMessageId: serializedMsg.id,
              lastMessagePreview: getMessagePreviewText(msg),
              lastMessageFromMe: Boolean(msg.fromMe),
              lastMessageAck: msg.fromMe ? serializedMsg.ack : null,
            };

        if (!serializedChat.lastMessagePreview) {
          serializedChat.lastMessageId = serializedMsg.id;
          serializedChat.lastMessagePreview = getMessagePreviewText(msg);
          serializedChat.lastMessageFromMe = Boolean(msg.fromMe);
          serializedChat.lastMessageAck = msg.fromMe ? serializedMsg.ack : null;
        }
        if (serializedMsg.timestamp >= serializedChat.timestamp) {
          serializedChat.timestamp = serializedMsg.timestamp;
          serializedChat.lastMessageId = serializedMsg.id;
          serializedChat.lastMessagePreview = getMessagePreviewText(msg);
          serializedChat.lastMessageFromMe = Boolean(msg.fromMe);
          serializedChat.lastMessageAck = msg.fromMe ? serializedMsg.ack : null;
        }

        if (serializedMsg.callInfo) {
          const callEntry: InboxCallLogEntry = {
            id: serializedMsg.id,
            chatId: resolvedChatId,
            name: serializedChat.name,
            phoneDigits: serializedChat.phoneDigits,
            profilePicUrl: serializedChat.profilePicUrl,
            timestamp: serializedMsg.timestamp,
            isVideo: serializedMsg.callInfo.isVideo,
            isMissed: serializedMsg.callInfo.isMissed,
            isOutgoing: serializedMsg.callInfo.isOutgoing,
            durationSec: serializedMsg.callInfo.durationSec,
          };
          upsertRecentCallLog(callEntry);
          io.emit('inbox_call_log', { call: callEntry });
        }

        io.emit('inbox_incoming_message', {
          chat: serializedChat,
          message: serializedMsg,
        });
      } catch (err: unknown) {
        const errMsg = err instanceof Error ? err.message : String(err);
        console.warn('Peringatan saat memproses pesan masuk:', errMsg);
      }
    });

    instance.on('message_ack', (rawMsg: unknown, rawAck: unknown) => {
      if (rt.instance !== instance || !rt.isReady || sessionId !== activeSessionId) return;
      const msg = rawMsg as WhatsAppMessage;
      const chatId = msg.fromMe
        ? String(msg.to || msg.id?.remote || '')
        : String(msg.from || msg.id?.remote || '');
      const messageId = String(msg.id?._serialized || '');
      const ack = typeof rawAck === 'number' ? rawAck : Number(rawAck ?? msg.ack ?? 0);
      if (!chatId || !messageId || !Number.isFinite(ack)) return;
      const ackMeta = recordMessageAckMeta(
        messageId,
        ack,
        Math.floor(Date.now() / 1000),
        msg.timestamp ?? null,
      );
      io.emit('inbox_message_ack', {
        chatId,
        messageId,
        ack,
        sentAt: ackMeta.sentAt,
        deliveredAt: ackMeta.deliveredAt,
        readAt: ackMeta.readAt,
      });
    });

    instance.on('call', async (rawCall: unknown) => {
      if (rt.instance !== instance || !rt.isReady || sessionId !== activeSessionId || !rawCall || typeof rawCall !== 'object') return;
      try {
        const c = rawCall as Record<string, unknown>;
        const rawFrom = String(c.from || '');
        if (!isInboxChatId(rawFrom)) return;
        const isGroup = Boolean(c.isGroup || rawFrom.endsWith('@g.us'));
        const phoneDigits = extractPhoneDigitsFromChatId(rawFrom, isGroup) ||
          (!isGroup && rawFrom.endsWith('@lid') && !currentScan.isActive && !currentSend.isActive
            ? await resolveLidPhoneDigits(rawFrom)
            : (rawFrom.endsWith('@lid') ? lidPhoneCache.get(rawFrom)?.digits || '' : ''));
        const timestamp = Number(c.timestamp || Math.floor(Date.now() / 1000));
        const isVideo = Boolean(c.isVideo);
        const isOutgoing = Boolean(c.fromMe);
        const callId = String(c.id || `call-${rawFrom}-${timestamp}`);

        let displayName = formatFallbackChatTitle(rawFrom, phoneDigits);
        let profilePicUrl: string | null = profilePicCache.get(rawFrom)?.url || null;
        if (!currentScan.isActive && !currentSend.isActive) {
          try {
            if (typeof instance.getContactById === 'function') {
              const contact = await withTimeout(instance.getContactById(rawFrom), 4000, 'call.contact');
              if (contact) {
                const candidate = (contact.name || contact.pushname || '').trim();
                if (candidate) displayName = candidate;
              }
            }
            if (!profilePicUrl) {
              profilePicUrl = await getCachedProfilePicUrl(rawFrom, phoneDigits);
            }
          } catch {
            // Gunakan nama fallback
          }
        }

        const entry: InboxCallLogEntry = {
          id: callId,
          chatId: rawFrom,
          name: displayName,
          phoneDigits,
          profilePicUrl,
          timestamp,
          isVideo,
          isMissed: false,
          isOutgoing,
          durationSec: 0,
        };
        upsertRecentCallLog(entry);
        io.emit('inbox_call_log', { call: entry });
      } catch (callErr: unknown) {
        const msg = callErr instanceof Error ? callErr.message : String(callErr);
        console.warn('Peringatan saat memproses event call:', msg);
      }
    });

    try {
      await instance.initialize();
    } catch (initError: unknown) {
      releaseInitSlot(sessionId);
      if (rt.instance !== instance) return;
      const msg = initError instanceof Error ? initError.message : String(initError);
      rt.consecutiveInitFailures += 1;
      rt.lastFailedAt = Date.now();
      console.error(`[${sessionId}] Gagal menginisialisasi (percobaan #${rt.consecutiveInitFailures}):`, msg);
      rt.isReady = false;
      rt.isInitializing = false;
      rt.hasAuthenticated = false;
      rt.qrCodeUrl = null;
      rt.status = 'disconnected';
      rt.instance = null;
      setSessionAuthProgress(
        sessionId,
        'reconnecting',
        `Inisialisasi terganggu (${msg.slice(0, 80)}) — memperbaiki otomatis...`,
        null,
        { broadcast: false },
      );
      const wasActive = sessionId === activeSessionId;
      if (wasActive) syncActiveSessionPointers();
      broadcastSessionsUpdate();
      await safeDestroyInstance(instance);
      const isProfileLockedErr = isBrowserAlreadyRunningError(initError);
      await releaseBrowserProfileLock(sessionId, isProfileLockedErr || isTransientPuppeteerError(initError));

      if (isProfileLockedErr) {
        serverStats.recoveredErrors += 1;
        serverStats.lastRecoveryAt = Date.now();
        serverStats.lastRecoveryMessage = `[${sessionId}] Browser lock dibersihkan otomatis`;
        console.warn(
          `[LOCK-REPAIR][${sessionId}] Error userDataDir terkunci terdeteksi. Proses sisa dihentikan & lock dibersihkan tanpa menghapus sesi login!`,
        );
        if (wasActive) {
          io.emit('self_heal_notice', {
            type: 'warning',
            title: 'Memperbaiki Kunci Browser',
            message: `${meta.label}: Browser sisa pasca-sleep/crash terdeteksi mengunci sesi. Menghentikan proses lama & menyambung ulang tanpa logout...`,
          });
          io.emit('whatsapp_disconnected', {
            sessionId,
            reason: `${meta.label}: Membersihkan proses browser sisa & menyambung ulang otomatis...`,
          });
        }
        // Jangan hapus folder sesi karena hanya terkunci oleh proses Chrome lama
        if (rt.consecutiveInitFailures <= 8 && !rt.intentionalLogout) {
          scheduleSessionReconnect(sessionId, 2400);
        }
        return;
      }

      const shouldAutoClean = isWaitingTimeoutError(initError) || isTransientPuppeteerError(initError);
      const shouldAutoResetSession = shouldAutoClean && !isProfileLockedErr && rt.consecutiveInitFailures >= 2;

      if (shouldAutoResetSession) {
        await new Promise((r) => setTimeout(r, 600));
        await removeDirSafely(getSessionProfileDir(sessionId));
        rt.consecutiveInitFailures = 0;
        if (wasActive) {
          io.emit('whatsapp_disconnected', {
            sessionId,
            reason: `${meta.label} tidak merespons. Sesi lama dibersihkan — menyiapkan QR Code baru...`,
          });
          const failedOver = await attemptAutoFailover(sessionId, 'Sesi tidak merespons');
          if (!failedOver) scheduleSessionReconnect(sessionId, 1400);
        } else if (!rt.intentionalLogout) {
          scheduleSessionReconnect(sessionId, 1600);
        }
        return;
      }

      if (wasActive) {
        io.emit('whatsapp_disconnected', {
          sessionId,
          reason: shouldAutoClean
            ? `${meta.label}: Inisialisasi terganggu (${msg}). Memperbaiki otomatis...`
            : `${meta.label}: Inisialisasi gagal (${msg}). Mencoba ulang otomatis...`,
        });
        const failedOver = await attemptAutoFailover(sessionId, 'Gagal inisialisasi');
        if (!failedOver) scheduleSessionReconnect(sessionId, getReconnectDelayMs(rt.consecutiveInitFailures, 1800));
      } else if (!rt.intentionalLogout && rt.consecutiveInitFailures <= 3) {
        console.log(`[AUTO-REPAIR][${sessionId}] Menjadwalkan perbaikan ulang inisialisasi otomatis...`);
        scheduleSessionReconnect(sessionId, getReconnectDelayMs(rt.consecutiveInitFailures, 1800));
      }
    } finally {
      releaseInitSlot(sessionId);
    }
  }

  async function initializeWhatsAppClient({ forceRestart = false } = {}) {
    await initializeSessionClient(activeSessionId, { forceRestart });
  }

  async function lookupWhatsAppNumber(rawNumber: string) {
    const formattedNumber = cleanAndFormatNumber(rawNumber);
    if (!formattedNumber || formattedNumber.length < 5 || !/^[0-9]+$/.test(formattedNumber)) {
      return {
        formattedNumber,
        waLinkNumber: '',
        isRegistered: false,
        profilePicUrl: null as string | null,
        debugInfo: `Nomor '${rawNumber}' tidak valid setelah diformat ('${formattedNumber}').`,
        isError: true,
      };
    }

    if (!client || !isClientReady) {
      return {
        formattedNumber,
        waLinkNumber: formattedNumber,
        isRegistered: false,
        profilePicUrl: null as string | null,
        debugInfo: 'Klien WhatsApp belum siap.',
        isError: true,
      };
    }

    let isRegistered = false;
    let resolvedJid = `${formattedNumber}@c.us`;
    let profilePicUrl: string | null = null;
    let debugInfo = 'OK';
    let isError = false;
    let rawError: string | null = null;

    const resolved = await resolveWhatsAppJid(formattedNumber);
    if (resolved.errorMessage) {
      isRegistered = false;
      isError = true;
      rawError = resolved.errorMessage;
      debugInfo = resolved.errorMessage.includes('Invalid number format')
        ? 'Error: Format nomor tidak valid untuk WhatsApp.'
        : `Error API: ${resolved.errorMessage.slice(0, 100)}`;
      console.warn(`[SCAN] ${formattedNumber} ERROR (${resolved.diag}): ${resolved.errorMessage}`);
    } else {
      isRegistered = resolved.isRegistered;
      resolvedJid = resolved.resolvedJid;
      if (isRegistered) {
        debugInfo = `Terdaftar (via ${resolved.method})`;
        try {
          profilePicUrl = await getCachedProfilePicUrl(resolvedJid, formattedNumber);
          if (!profilePicUrl) {
            debugInfo = `Terdaftar via ${resolved.method} (foto profil disembunyikan/kosong)`;
          }
        } catch {
          debugInfo = `Terdaftar via ${resolved.method} (foto profil gagal dimuat)`;
        }
      } else {
        debugInfo = 'Nomor Tidak ada, keterangan : nomor tidak ditemukan, foto profil tidak ada.';
        console.log(`[SCAN] ${formattedNumber} -> Nomor Tidak ada, keterangan : nomor tidak ditemukan, foto profil tidak ada.`);
      }
    }

    return {
      formattedNumber,
      waLinkNumber: formattedNumber,
      isRegistered,
      resolvedJid,
      profilePicUrl,
      debugInfo,
      isError,
      rawError,
    };
  }

  async function lookupWhatsAppProfileDetail(rawNumber: string) {
    const base = await lookupWhatsAppNumber(rawNumber);
    const activeClient = client;
    if (base.isError || !base.isRegistered || !activeClient || !isClientReady) {
      return {
        ...base,
        jid: base.resolvedJid || null,
        displayName: null as string | null,
        pushname: null as string | null,
        savedName: null as string | null,
        shortName: null as string | null,
        verifiedName: null as string | null,
        verifiedLevel: null as number | null,
        about: null as string | null,
        aboutUpdatedAt: null as number | null,
        isBusiness: false,
        isEnterprise: false,
        isMyContact: false,
        isBlocked: false,
        commonGroupsCount: null as number | null,
        businessProfile: null as {
          description: string | null;
          category: string | null;
          labels: string[];
          businessHours: ParsedBusinessHours | null;
          email: string | null;
          websites: string[];
          address: string | null;
        } | null,
      };
    }

    const targetJid = base.resolvedJid || `${base.waLinkNumber}@c.us`;
    let savedName: string | null = null;
    let pushname: string | null = null;
    let shortName: string | null = null;
    let verifiedName: string | null = null;
    let verifiedLevel: number | null = null;
    let about: string | null = null;
    let aboutUpdatedAt: number | null = null;
    let isBusiness = false;
    let isEnterprise = false;
    let isMyContact = false;
    let isBlocked = false;
    let commonGroupsCount: number | null = null;
    let bizDescription: string | null = null;
    let bizCategory: string | null = null;
    let bizLabels: string[] = [];
    let bizHours: ParsedBusinessHours | null = null;
    let bizEmail: string | null = null;
    let bizWebsites: string[] = [];
    let bizAddress: string | null = null;

    const addUniqueLabels = (items: string[]) => {
      for (const item of items) {
        const clean = item.trim();
        if (clean && !bizLabels.some((x) => x.toLowerCase() === clean.toLowerCase())) {
          bizLabels.push(clean);
        }
      }
    };

    const extractWebsites = (raw: unknown): string[] => {
      if (!Array.isArray(raw)) return [];
      const out: string[] = [];
      for (const u of raw) {
        if (typeof u === 'string' && u.trim()) out.push(u.trim());
        else if (u && typeof u === 'object') {
          const urlStr = (u as { url?: unknown; value?: unknown }).url ?? (u as { value?: unknown }).value;
          if (typeof urlStr === 'string' && urlStr.trim()) out.push(urlStr.trim());
        }
      }
      return out;
    };

    // 1. Ambil metadata dasar via whatsapp-web.js getContactById
    try {
      if (typeof activeClient.getContactById === 'function') {
        const contact = await withTimeout(activeClient.getContactById(targetJid), 5500, 'profile.getContactById');
        if (contact) {
          if (typeof contact.name === 'string' && contact.name.trim()) savedName = contact.name.trim();
          if (typeof contact.pushname === 'string' && contact.pushname.trim()) pushname = contact.pushname.trim();
          if (typeof contact.shortName === 'string' && contact.shortName.trim()) shortName = contact.shortName.trim();
          if (typeof contact.verifiedName === 'string' && contact.verifiedName.trim()) verifiedName = contact.verifiedName.trim();
          if (typeof contact.verifiedLevel === 'number') verifiedLevel = contact.verifiedLevel;
          isBusiness = Boolean(contact.isBusiness);
          isEnterprise = Boolean(contact.isEnterprise);
          isMyContact = Boolean(contact.isMyContact);
          isBlocked = Boolean(contact.isBlocked);

          if (typeof contact.getAbout === 'function') {
            try {
              const aboutRes = await withTimeout(contact.getAbout(), 4000, 'profile.getAbout');
              if (typeof aboutRes === 'string' && aboutRes.trim()) {
                about = aboutRes.trim();
              }
            } catch {
              // fallback di bawah
            }
          }
          if (typeof contact.getCommonGroups === 'function') {
            try {
              const groups = await withTimeout(contact.getCommonGroups(), 3000, 'profile.getCommonGroups');
              if (Array.isArray(groups)) commonGroupsCount = groups.length;
            } catch {
              // opsional
            }
          }
          // Selalu coba getBusinessProfile() walau isBusiness awalnya false (WA sering terlambat menandai flag bisnis)
          if (typeof contact.getBusinessProfile === 'function') {
            try {
              const bp = await withTimeout(contact.getBusinessProfile(), 4000, 'profile.getBusinessProfile');
              if (bp && typeof bp === 'object') {
                const bpRec = bp as Record<string, unknown>;
                if (typeof bpRec.description === 'string' && bpRec.description.trim()) {
                  bizDescription = bpRec.description.trim();
                  isBusiness = true;
                }
                if (typeof bpRec.email === 'string' && bpRec.email.trim()) {
                  bizEmail = bpRec.email.trim();
                  isBusiness = true;
                }
                if (typeof bpRec.address === 'string' && bpRec.address.trim()) {
                  bizAddress = bpRec.address.trim();
                  isBusiness = true;
                }
                const sites = extractWebsites(bpRec.website ?? bpRec.websites);
                if (sites.length > 0) {
                  bizWebsites = sites;
                  isBusiness = true;
                }
                const bpName =
                  (typeof bpRec.verifiedName === 'string' && bpRec.verifiedName.trim()) ||
                  (typeof bpRec.name === 'string' && bpRec.name.trim()) ||
                  (typeof bpRec.business_name === 'string' && bpRec.business_name.trim()) ||
                  '';
                if (bpName && !verifiedName) verifiedName = bpName;

                const cats = Array.isArray(bpRec.categories) ? bpRec.categories : null;
                if (cats && cats.length > 0) {
                  const names = cats
                    .map((c) => {
                      if (typeof c === 'string') return c.trim();
                      if (c && typeof c === 'object') {
                        const co = c as Record<string, unknown>;
                        return String(co.localized_display_name || co.localizedDisplayName || co.name || '').trim();
                      }
                      return '';
                    })
                    .filter(Boolean);
                  if (names.length > 0) {
                    bizCategory = names.join(', ');
                    addUniqueLabels(names);
                    isBusiness = true;
                  }
                }
                if (typeof bpRec.category === 'string' && bpRec.category.trim()) {
                  if (!bizCategory) bizCategory = bpRec.category.trim();
                  addUniqueLabels([bpRec.category.trim()]);
                  isBusiness = true;
                }
                const parsedHours = parseBusinessHoursObject(
                  bpRec.businessHours ?? bpRec.business_hours ?? bpRec.hours,
                );
                if (parsedHours) {
                  bizHours = parsedHours;
                  isBusiness = true;
                }
              }
            } catch {
              // opsional
            }
          }
        }
      }
    } catch {
      // Lanjut ke fallback in-page
    }

    // 2. Fallback & pengayaan sedetail mungkin lewat WhatsApp Web Store / Webpack in-page
    if (activeClient.pupPage && !isPupPageDetached(activeClient)) {
      try {
        const extra = await withTimeout(
          activeClient.pupPage.evaluate(async (jid: string) => {
            const w = window as unknown as {
              require?: (name: string) => Record<string, unknown> | undefined;
              webpackChunkwhatsapp_web_client?: unknown[];
              WWebJS?: Record<string, unknown>;
              Store?: Record<string, Record<string, unknown> | undefined>;
            };
            const safeReq = (name: string): Record<string, unknown> | null => {
              try {
                if (typeof w.require === 'function') return w.require(name) || null;
              } catch {
                return null;
              }
              return null;
            };
            let wpMods: Array<{ exports?: unknown } | null> | null = null;
            const findWp = (pred: (exp: Record<string, unknown>) => boolean): Record<string, unknown> | null => {
              try {
                if (!wpMods) {
                  if (!Array.isArray(w.webpackChunkwhatsapp_web_client)) return null;
                  let wpReq: { c?: Record<string, { exports?: unknown }> } | null = null;
                  w.webpackChunkwhatsapp_web_client.push([
                    [`__wantap_prof_${Date.now()}`],
                    {},
                    (r: unknown) => { wpReq = r as { c?: Record<string, { exports?: unknown }> }; },
                  ]);
                  const resolved = wpReq as { c?: Record<string, { exports?: unknown }> } | null;
                  wpMods = resolved?.c ? (Object.values(resolved.c) as Array<{ exports?: unknown } | null>) : [];
                }
                for (let i = 0; i < wpMods.length; i += 1) {
                  const rawExp = wpMods[i]?.exports;
                  if (!rawExp || (typeof rawExp !== 'object' && typeof rawExp !== 'function')) continue;
                  const expObj = rawExp as Record<string, unknown>;
                  if (pred(expObj)) return expObj;
                  if (expObj.default && typeof expObj.default === 'object') {
                    const defObj = expObj.default as Record<string, unknown>;
                    if (pred(defObj)) return defObj;
                  }
                }
              } catch {
                return null;
              }
              return null;
            };

            const widFactory =
              w.Store?.WidFactory ||
              safeReq('WAWebWidFactory') ||
              safeReq('WAWebWid') ||
              findWp((e) => typeof e.createWid === 'function');
            let wid: unknown = jid;
            if (widFactory && typeof widFactory.createWid === 'function') {
              try {
                wid = (widFactory.createWid as (s: string) => unknown)(jid);
              } catch {
                wid = jid;
              }
            }

            const contactStore =
              w.Store?.Contact ||
              (safeReq('WAWebContactCollection')?.ContactCollection as Record<string, unknown> | undefined) ||
              null;
            let cObj: Record<string, unknown> | null = null;
            if (contactStore && typeof contactStore.get === 'function') {
              cObj =
                (contactStore.get as (k: unknown) => Record<string, unknown> | null)(wid) ||
                (contactStore.get as (k: unknown) => Record<string, unknown> | null)(jid) ||
                null;
            }
            if (!cObj && contactStore && typeof contactStore.find === 'function') {
              try {
                cObj = await Promise.race([
                  (contactStore.find as (k: unknown) => Promise<Record<string, unknown> | null>)(wid),
                  new Promise<null>((r) => setTimeout(() => r(null), 2000)),
                ]);
              } catch {
                cObj = null;
              }
            }

            // Status / About WhatsApp
            let statusText: string | null = null;
            let statusTs: number | null = null;
            try {
              const statusStore =
                w.Store?.Status ||
                (safeReq('WAWebStatusCollection')?.StatusCollection as Record<string, unknown> | undefined) ||
                null;
              const statusJob =
                safeReq('WAWebGetStatusJob') ||
                findWp((e) => typeof e.getStatus === 'function');
              let stEntry: Record<string, unknown> | null = null;
              if (statusStore && typeof statusStore.get === 'function') {
                stEntry =
                  (statusStore.get as (k: unknown) => Record<string, unknown> | null)(wid) ||
                  (statusStore.get as (k: unknown) => Record<string, unknown> | null)(jid) ||
                  null;
              }
              if ((!stEntry || !stEntry.status) && statusJob && typeof statusJob.getStatus === 'function') {
                try {
                  const fetched = await Promise.race([
                    (statusJob.getStatus as (k: unknown) => Promise<Record<string, unknown> | null>)(wid),
                    new Promise<null>((r) => setTimeout(() => r(null), 2500)),
                  ]);
                  if (fetched && typeof fetched === 'object') stEntry = fetched;
                } catch {
                  // ignore
                }
              }
              if ((!stEntry || !stEntry.status) && statusStore && typeof statusStore.find === 'function') {
                try {
                  const foundSt = await Promise.race([
                    (statusStore.find as (k: unknown) => Promise<Record<string, unknown> | null>)(wid),
                    new Promise<null>((r) => setTimeout(() => r(null), 2500)),
                  ]);
                  if (foundSt && typeof foundSt === 'object') stEntry = foundSt;
                } catch {
                  // ignore
                }
              }
              if (stEntry && typeof stEntry.status === 'string' && stEntry.status.trim()) {
                statusText = stEntry.status.trim();
              } else if (typeof w.WWebJS?.getContactStatus === 'function') {
                const wSt = await Promise.race([
                  (w.WWebJS.getContactStatus as (k: unknown) => Promise<{ status?: string } | null>)(jid),
                  new Promise<null>((r) => setTimeout(() => r(null), 2000)),
                ]);
                if (wSt && typeof wSt.status === 'string' && wSt.status.trim()) {
                  statusText = wSt.status.trim();
                }
              }
              const rawT = Number(stEntry?.t || stEntry?.timestamp || 0);
              if (Number.isFinite(rawT) && rawT > 0) {
                statusTs = rawT > 1e12 ? Math.floor(rawT / 1000) : Math.floor(rawT);
              }
            } catch {
              // ignore
            }

            // Gali nama juga dari ChatCollection, MsgCollection (notifyName pesan terbaru), & QueryExistsJob
            let chatObj: Record<string, unknown> | null = null;
            try {
              const chatStore =
                w.Store?.Chat ||
                (safeReq('WAWebChatCollection')?.ChatCollection as Record<string, unknown> | undefined) ||
                null;
              if (chatStore && typeof chatStore.get === 'function') {
                chatObj =
                  (chatStore.get as (k: unknown) => Record<string, unknown> | null)(wid) ||
                  (chatStore.get as (k: unknown) => Record<string, unknown> | null)(jid) ||
                  null;
              }
            } catch {
              chatObj = null;
            }

            let msgNotifyName: string | null = null;
            try {
              const targetDigits = jid.split('@')[0];
              const msgStore =
                w.Store?.Msg ||
                (safeReq('WAWebMsgCollection')?.MsgCollection as Record<string, unknown> | undefined) ||
                null;
              const models = msgStore && Array.isArray(msgStore.getModelsArray ? (msgStore.getModelsArray as () => unknown[])() : msgStore.models)
                ? ((msgStore.getModelsArray ? (msgStore.getModelsArray as () => unknown[])() : msgStore.models) as Array<Record<string, unknown>>)
                : [];
              for (let i = models.length - 1; i >= Math.max(0, models.length - 600); i -= 1) {
                const m = models[i];
                if (!m) continue;
                const mId = (m.id as Record<string, unknown> | undefined) || {};
                if (mId.fromMe) continue;
                const fromStr = String((m.from as { _serialized?: string } | undefined)?._serialized || m.from || '');
                const authorStr = String((m.author as { _serialized?: string } | undefined)?._serialized || m.author || '');
                if (fromStr === jid || authorStr === jid || (targetDigits && (fromStr.startsWith(`${targetDigits}@`) || authorStr.startsWith(`${targetDigits}@`)))) {
                  const candidate =
                    (typeof m.notifyName === 'string' && m.notifyName.trim()) ||
                    (typeof (m.senderObj as Record<string, unknown> | undefined)?.pushname === 'string' && String((m.senderObj as Record<string, unknown>).pushname).trim()) ||
                    (typeof (m.senderObj as Record<string, unknown> | undefined)?.verifiedName === 'string' && String((m.senderObj as Record<string, unknown>).verifiedName).trim()) ||
                    '';
                  if (candidate) {
                    msgNotifyName = candidate;
                    break;
                  }
                }
              }
            } catch {
              msgNotifyName = null;
            }

            let qeVerifiedName: string | null = null;
            let qeIsBiz = false;
            let qeStatusText: string | null = null;
            try {
              const qeMod =
                safeReq('WAWebQueryExistsJob') ||
                safeReq('WAWebQueryExists') ||
                findWp((e) => typeof e.queryWidExists === 'function' || typeof e.queryExist === 'function');
              const qFn =
                qeMod &&
                (typeof qeMod.queryWidExists === 'function'
                  ? (qeMod.queryWidExists as (k: unknown) => Promise<Record<string, unknown> | null>)
                  : typeof qeMod.queryExist === 'function'
                    ? (qeMod.queryExist as (k: unknown) => Promise<Record<string, unknown> | null>)
                    : null);
              if (qFn) {
                const qRes = await Promise.race([
                  qFn(wid),
                  new Promise<null>((r) => setTimeout(() => r(null), 2500)),
                ]);
                if (qRes && typeof qRes === 'object') {
                  if (qRes.biz) qeIsBiz = true;
                  const bInfo = qRes.bizInfo as Record<string, unknown> | undefined;
                  const vObj = bInfo?.verifiedName as Record<string, unknown> | undefined;
                  if (typeof vObj?.name === 'string' && vObj.name.trim()) qeVerifiedName = vObj.name.trim();
                  if (typeof bInfo?.verifiedName === 'string' && (bInfo.verifiedName as string).trim()) {
                    qeVerifiedName = (bInfo.verifiedName as string).trim();
                  }
                  if (typeof qRes.status === 'string' && qRes.status.trim()) {
                    qeStatusText = qRes.status.trim();
                  }
                }
              }
            } catch {
              // ignore
            }

            // Business profile fallback (lebih agresif untuk bisnis & jam buka kantor)
            let bpObj: Record<string, unknown> | null = null;
            try {
              const bpStore =
                w.Store?.BusinessProfile ||
                (safeReq('WAWebBusinessProfileCollection')?.BusinessProfileCollection as Record<string, unknown> | undefined) ||
                null;
              if (bpStore && typeof bpStore.get === 'function') {
                bpObj =
                  (bpStore.get as (k: unknown) => Record<string, unknown> | null)(wid) ||
                  (bpStore.get as (k: unknown) => Record<string, unknown> | null)(jid) ||
                  null;
              }
              if ((!bpObj || (!bpObj.description && !bpObj.businessHours)) && bpStore && typeof bpStore.fetchBizProfile === 'function') {
                const fetched = await Promise.race([
                  (bpStore.fetchBizProfile as (k: unknown) => Promise<Record<string, unknown> | null>)(wid),
                  new Promise<null>((r) => setTimeout(() => r(null), 3500)),
                ]);
                if (fetched && typeof fetched === 'object') bpObj = fetched;
              }
              if ((!bpObj || (!bpObj.description && !bpObj.businessHours)) && typeof bpStore?.find === 'function') {
                const foundBp = await Promise.race([
                  (bpStore.find as (k: unknown) => Promise<Record<string, unknown> | null>)(wid),
                  new Promise<null>((r) => setTimeout(() => r(null), 3000)),
                ]);
                if (foundBp && typeof foundBp === 'object') bpObj = foundBp;
              }
              if (!bpObj) {
                const bpJob =
                  safeReq('WAWebGetBusinessProfileJob') ||
                  findWp((e) => typeof e.queryBusinessProfile === 'function');
                if (bpJob && typeof bpJob.queryBusinessProfile === 'function') {
                  const resBp = await Promise.race([
                    (bpJob.queryBusinessProfile as (k: unknown) => Promise<Record<string, unknown> | null>)(wid),
                    new Promise<null>((r) => setTimeout(() => r(null), 3000)),
                  ]);
                  if (resBp && typeof resBp === 'object') bpObj = resBp;
                }
              }
            } catch {
              bpObj = bpObj || null;
            }

            // Label WA Business (jika tersimpan di Contact/Chat/LabelCollection)
            const resolvedLabels: string[] = [];
            try {
              const labelStore =
                w.Store?.Label ||
                (safeReq('WAWebLabelCollection')?.LabelCollection as Record<string, unknown> | undefined) ||
                null;
              const pushLabelVal = (lv: unknown) => {
                if (typeof lv === 'string' && lv.trim()) {
                  if (labelStore && typeof labelStore.get === 'function') {
                    const foundLbl = (labelStore.get as (k: string) => Record<string, unknown> | null)(lv.trim());
                    if (foundLbl && typeof foundLbl.name === 'string' && foundLbl.name.trim()) {
                      resolvedLabels.push(foundLbl.name.trim());
                      return;
                    }
                  }
                  if (!/^\d+$/.test(lv.trim())) resolvedLabels.push(lv.trim());
                } else if (lv && typeof lv === 'object') {
                  const lo = lv as Record<string, unknown>;
                  const nm =
                    (typeof lo.name === 'string' && lo.name.trim()) ||
                    (typeof lo.localized_display_name === 'string' && lo.localized_display_name.trim()) ||
                    '';
                  if (nm) resolvedLabels.push(nm);
                }
              };
              const rawLblSources = [cObj?.labels, chatObj?.labels, bpObj?.labels];
              for (const src of rawLblSources) {
                if (Array.isArray(src)) src.forEach(pushLabelVal);
              }
            } catch {
              // ignore
            }

            const strOrNull = (v: unknown): string | null =>
              typeof v === 'string' && v.trim() ? v.trim() : null;
            const bpCats = Array.isArray(bpObj?.categories)
              ? (bpObj!.categories as Array<Record<string, unknown> | string>)
                  .map((c) => {
                    if (typeof c === 'string') return strOrNull(c);
                    return strOrNull(c?.localized_display_name) || strOrNull(c?.localizedDisplayName) || strOrNull(c?.name);
                  })
                  .filter((x): x is string => Boolean(x))
              : [];
            if (bpCats.length > 0) bpCats.forEach((c) => resolvedLabels.push(c));
            const singleCat = strOrNull(bpObj?.category);
            if (singleCat) resolvedLabels.push(singleCat);

            const chatContact = chatObj?.contact as Record<string, unknown> | undefined;
            const rawBizHours = bpObj?.businessHours ?? bpObj?.business_hours ?? bpObj?.hours ?? null;
            let serializableHours: unknown = null;
            try {
              if (rawBizHours && typeof rawBizHours === 'object') {
                serializableHours = JSON.parse(JSON.stringify(rawBizHours));
              }
            } catch {
              serializableHours = null;
            }

            const rawSites = bpObj?.website ?? bpObj?.websites;
            const bizSites = Array.isArray(rawSites)
              ? rawSites
                  .map((u) => {
                    if (typeof u === 'string' && u.trim()) return u.trim();
                    if (u && typeof u === 'object') {
                      const uo = u as Record<string, unknown>;
                      return strOrNull(uo.url) || strOrNull(uo.value);
                    }
                    return null;
                  })
                  .filter((x): x is string => Boolean(x))
              : [];

            return {
              name: strOrNull(cObj?.name) || strOrNull(chatObj?.name),
              pushname:
                strOrNull(cObj?.pushname) ||
                strOrNull(cObj?.notifyName) ||
                strOrNull(chatContact?.pushname) ||
                strOrNull(chatContact?.notifyName) ||
                msgNotifyName ||
                strOrNull(cObj?.displayName),
              shortName: strOrNull(cObj?.shortName),
              verifiedName:
                strOrNull(cObj?.verifiedName) ||
                strOrNull(cObj?.bizName) ||
                qeVerifiedName ||
                strOrNull(bpObj?.verifiedName) ||
                strOrNull(bpObj?.name) ||
                strOrNull(bpObj?.business_name) ||
                strOrNull(chatContact?.verifiedName) ||
                (chatObj && typeof chatObj.formattedTitle === 'string' && !/^[+\d\s-]+$/.test(chatObj.formattedTitle.trim())
                  ? chatObj.formattedTitle.trim()
                  : null) ||
                (cObj && typeof cObj.formattedName === 'string' && !/^[+\d\s-]+$/.test(cObj.formattedName.trim())
                  ? cObj.formattedName.trim()
                  : null),
              verifiedLevel: typeof cObj?.verifiedLevel === 'number' ? cObj.verifiedLevel : null,
              isBusiness: Boolean(cObj?.isBusiness || cObj?.isSmb || qeIsBiz || bpObj),
              isEnterprise: Boolean(cObj?.isEnterprise),
              isMyContact: Boolean(cObj?.isMyContact || cObj?.isAddressBookContact),
              isBlocked: Boolean(cObj?.isContactBlocked),
              about: statusText || qeStatusText,
              aboutUpdatedAt: statusTs,
              bizDescription: strOrNull(bpObj?.description),
              bizCategory: bpCats.length > 0 ? bpCats.join(', ') : singleCat,
              bizLabels: resolvedLabels,
              bizHoursRaw: serializableHours,
              bizEmail: strOrNull(bpObj?.email),
              bizWebsites: bizSites,
              bizAddress: strOrNull(bpObj?.address),
            };
          }, targetJid),
          9000,
          'pupPage.profileDetail',
        );

        if (extra) {
          savedName = savedName || extra.name;
          pushname = pushname || extra.pushname;
          shortName = shortName || extra.shortName;
          verifiedName = verifiedName || extra.verifiedName;
          if (verifiedLevel === null && extra.verifiedLevel !== null) verifiedLevel = extra.verifiedLevel;
          isBusiness = isBusiness || extra.isBusiness;
          isEnterprise = isEnterprise || extra.isEnterprise;
          isMyContact = isMyContact || extra.isMyContact;
          isBlocked = isBlocked || extra.isBlocked;
          about = about || extra.about;
          if (aboutUpdatedAt === null && extra.aboutUpdatedAt !== null) aboutUpdatedAt = extra.aboutUpdatedAt;
          bizDescription = bizDescription || extra.bizDescription;
          bizCategory = bizCategory || extra.bizCategory;
          if (Array.isArray(extra.bizLabels) && extra.bizLabels.length > 0) addUniqueLabels(extra.bizLabels);
          if (!bizHours && extra.bizHoursRaw) bizHours = parseBusinessHoursObject(extra.bizHoursRaw);
          bizEmail = bizEmail || extra.bizEmail;
          if (bizWebsites.length === 0 && extra.bizWebsites.length > 0) bizWebsites = extra.bizWebsites;
          bizAddress = bizAddress || extra.bizAddress;
        }
      } catch {
        // Gunakan hasil yang sudah berhasil diambil
      }
    }

    const cleanDisplayCandidate = (v: string | null): string | null => {
      if (!v) return null;
      const trimmed = v.trim();
      if (!trimmed) return null;
      if (/^[+\d\s\-()]+$/.test(trimmed)) return null;
      return trimmed;
    };
    const displayName =
      cleanDisplayCandidate(verifiedName) ||
      cleanDisplayCandidate(pushname) ||
      cleanDisplayCandidate(savedName) ||
      cleanDisplayCandidate(shortName) ||
      null;
    const hasBusinessDetail = Boolean(
      isBusiness ||
        isEnterprise ||
        bizDescription ||
        bizCategory ||
        bizLabels.length > 0 ||
        bizHours ||
        bizEmail ||
        bizWebsites.length > 0 ||
        bizAddress,
    );

    return {
      ...base,
      jid: targetJid,
      displayName,
      pushname,
      savedName,
      shortName,
      verifiedName,
      verifiedLevel,
      about,
      aboutUpdatedAt,
      isBusiness,
      isEnterprise,
      isMyContact,
      isBlocked,
      commonGroupsCount,
      businessProfile: hasBusinessDetail
        ? {
            description: bizDescription,
            category: bizCategory,
            labels: bizLabels,
            businessHours: bizHours,
            email: bizEmail,
            websites: bizWebsites,
            address: bizAddress,
          }
        : null,
    };
  }

  async function runScanStep() {
    if (!currentScan.isActive) return;
    if (currentScan.waitingForFailover) return;
    const owner = getScanOwnerSocket();

    if (currentScan.cancelRequested) {
      if (owner) {
        owner.emit('scan_status', {
          status: 'cancelled',
          message: 'Pemindaian dibatalkan oleh pengguna.',
          type: currentScan.type,
        });
      }
      resetScanState();
      return;
    }

    if (!client || !isClientReady) {
      pauseScanForFailover('Koneksi WhatsApp sedang dipulihkan/dialihkan. Pemindaian akan berlanjut otomatis...');
      if (!isRecoveringFromCrash) {
        const failedOver = await attemptAutoFailover(activeSessionId, 'Koneksi tidak siap saat pemindaian');
        if (!failedOver) {
          const rt = sessionRuntimes.get(activeSessionId);
          if (rt && !rt.isInitializing && !rt.reconnectTimer) {
            scheduleSessionReconnect(activeSessionId, getReconnectDelayMs(rt.consecutiveInitFailures, 2500));
          }
        }
      }
      return;
    }

    if (currentScan.isPaused) {
      if (owner) {
        owner.emit('scan_status', {
          status: 'paused',
          message: `Dijeda di nomor ${currentScan.numbers[currentScan.index] || '-'}.`,
          type: currentScan.type,
        });
      }
      await new Promise<void>((resolve) => {
        currentScan.resumePromiseResolve = resolve;
      });
      currentScan.resumePromiseResolve = null;

      if (currentScan.cancelRequested) {
        const currentOwner = getScanOwnerSocket();
        if (currentOwner) {
          currentOwner.emit('scan_status', {
            status: 'cancelled',
            message: 'Pemindaian dibatalkan oleh pengguna.',
            type: currentScan.type,
          });
        }
        resetScanState();
        return;
      }

      if (!currentScan.isActive || currentScan.waitingForFailover) return;

      const currentOwner = getScanOwnerSocket();
      if (currentOwner) {
        currentOwner.emit('scan_status', {
          status: 'resumed',
          message: `Dilanjutkan dari nomor ${currentScan.numbers[currentScan.index] || '-'}.`,
          type: currentScan.type,
        });
      }
    }

    if (currentScan.index >= currentScan.numbers.length) {
      const doneOwner = getScanOwnerSocket();
      if (doneOwner) {
        doneOwner.emit('scan_complete', {
          message: 'Semua nomor telah selesai diperiksa.',
          results: 'done',
          type: currentScan.type,
        });
      }
      resetScanState();
      return;
    }

    const originalNumber = String(currentScan.numbers[currentScan.index] ?? '').trim();
    if (client && isClientReady && isPupPageDetached(client)) {
      if (currentScan.retryCount < 3 && !currentScan.cancelRequested) {
        currentScan.retryCount += 1;
        pauseScanForFailover(
          `Tab browser WhatsApp terputus (detached frame) sebelum memeriksa ${originalNumber}. Memulihkan sesi & melanjutkan otomatis (${currentScan.retryCount}/3)...`,
        );
        handleTransientPuppeteerCrash('runScanStep.precheckDetached', new Error('Attempted to use detached Frame (pre-check)'));
        return;
      }
    }

    const stepStartedAt = Date.now();
    let lookup: Awaited<ReturnType<typeof lookupWhatsAppNumber>>;
    try {
      lookup = await lookupWhatsAppNumber(originalNumber);
    } catch (lookupErr) {
      const errMsg = lookupErr instanceof Error ? lookupErr.message : String(lookupErr);
      if (
        isTransientPuppeteerError(lookupErr) ||
        isWhatsAppInjectionError(lookupErr) ||
        /belum siap|not ready|disconnected|terputus/i.test(errMsg)
      ) {
        if (currentScan.retryCount < 3) {
          currentScan.retryCount += 1;
          if (isWhatsAppInjectionError(lookupErr)) {
            pauseScanForFailover(`Modul WhatsApp Web belum siap/hilang saat memeriksa ${originalNumber}. Memulihkan & mengulang (${currentScan.retryCount}/3)...`);
            if (currentScan.retryCount <= 1) {
              const hydrated = await waitForPageInjection(5000);
              if (hydrated) {
                resumeScanAfterFailover(800, `Modul WhatsApp Web pulih! Mengulang nomor ${originalNumber}...`);
                return;
              }
            }
          } else {
            pauseScanForFailover(`Koneksi/frame browser terganggu pada ${originalNumber}. Memulihkan sesi & mencoba ulang (${currentScan.retryCount}/3)...`);
          }
          handleTransientPuppeteerCrash('runScanStep.lookup', lookupErr);
          return;
        }
      }
      lookup = {
        formattedNumber: cleanAndFormatNumber(originalNumber),
        waLinkNumber: cleanAndFormatNumber(originalNumber),
        isRegistered: false,
        resolvedJid: '',
        profilePicUrl: null,
        debugInfo: `Error pemeriksaan: ${errMsg}`,
        isError: true,
        rawError: errMsg,
      };
    }

    const emitSelfHealNotice = (
      type: 'warning' | 'success' | 'error' | 'info',
      title: string,
      message: string,
      extra: Record<string, unknown> = {},
    ) => {
      const target = getScanOwnerSocket();
      const payload = {
        type,
        title,
        message,
        scanType: currentScan.type,
        timestamp: Date.now(),
        ...extra,
      };
      if (target) target.emit('self_heal_notice', payload);
      else io.emit('self_heal_notice', payload);
    };

    const effectiveErrorText = lookup.rawError || lookup.debugInfo;
    const isInvalidFormatErr =
      lookup.isError && /tidak valid setelah diformat|invalid number format/i.test(effectiveErrorText);
    // Self-healing untuk SEMUA error pemeriksaan nomor (kecuali format nomor benar-benar tidak valid)
    const isDetachedOrTransient = lookup.isError && isTransientPuppeteerError(effectiveErrorText);
    const isInjectionBroken = lookup.isError && isWhatsAppInjectionError(effectiveErrorText);
    const isRecoverableLookupError = lookup.isError && !isInvalidFormatErr;

    if (isRecoverableLookupError && currentScan.retryCount < 3 && !currentScan.cancelRequested) {
      currentScan.retryCount += 1;
      const attempt = currentScan.retryCount;
      if (isDetachedOrTransient) {
        emitSelfHealNotice(
          'warning',
          'Perbaikan Otomatis',
          `Frame browser terputus saat memeriksa ${originalNumber}. Memulihkan & mengulang (${attempt}/3)...`,
          { number: originalNumber, attempt },
        );
        pauseScanForFailover(
          `Frame browser WhatsApp terputus saat memeriksa ${originalNumber}. Memulihkan sesi & mengulang otomatis (${attempt}/3)...`,
        );
        handleTransientPuppeteerCrash('runScanStep.detachedFrame', new Error(effectiveErrorText));
        return;
      }

      emitSelfHealNotice(
        'warning',
        'Perbaikan Otomatis',
        `Error saat memeriksa ${originalNumber}. Menjalankan self-healing & mengulang (${attempt}/3)...`,
        { number: originalNumber, attempt },
      );
      pauseScanForFailover(
        isInjectionBroken
          ? `Modul WhatsApp Web bermasalah saat memeriksa ${originalNumber}. Memperbaiki otomatis & mengulang (${attempt}/3)...`
          : `Error pemeriksaan pada ${originalNumber} (${effectiveErrorText.slice(0, 60)}). Memperbaiki otomatis & mengulang (${attempt}/3)...`,
      );

      if (client && isClientReady && !isPupPageDetached(client)) {
        try {
          const repair = await inspectAndRepairPage(client, 4000);
          if (repair.repairedNow || (repair.pageAlive && repair.hasBridge && repair.hasWidFactory)) {
            await waitForPageInjection(2500);
            resumeScanAfterFailover(attempt === 1 ? 900 : 1500, `Perbaikan otomatis selesai! Mengulang nomor ${originalNumber} (${attempt}/3)...`);
            return;
          }
        } catch {
          // Lanjut ke recovery bawah
        }
      }

      if (isInjectionBroken) {
        if (attempt <= 1) {
          const hydrated = await waitForPageInjection(5000);
          if (hydrated) {
            resumeScanAfterFailover(800, `Modul WhatsApp Web pulih! Mengulang nomor ${originalNumber}...`);
            return;
          }
        }
        const activeRt = sessionRuntimes.get(activeSessionId);
        const hasStandbyReady = SESSION_IDS.some(
          (sid) => sid !== activeSessionId && Boolean(sessionRuntimes.get(sid)?.isReady),
        );
        const canCrashRecover =
          hasStandbyReady ||
          !activeRt ||
          Date.now() - activeRt.lastInjectionCrashAt > 90000;
        if (canCrashRecover) {
          if (activeRt) activeRt.lastInjectionCrashAt = Date.now();
          handleTransientPuppeteerCrash('runScanStep.injectionBroken', new Error(effectiveErrorText));
          return;
        }
        resumeScanAfterFailover(1000, `Melanjutkan percobaan ulang ${originalNumber} (${attempt}/3)...`);
        return;
      }

      if (!client || !isClientReady) {
        if (!isRecoveringFromCrash) {
          const failedOver = await attemptAutoFailover(activeSessionId, 'Terputus saat lookup nomor');
          if (!failedOver) {
            const rt = sessionRuntimes.get(activeSessionId);
            if (rt && !rt.isInitializing && !rt.reconnectTimer) {
              scheduleSessionReconnect(activeSessionId, 2500);
            }
          }
        }
      } else {
        resumeScanAfterFailover(attempt === 1 ? 1000 : 1800, `Mencoba ulang nomor ${originalNumber} (${attempt}/3)...`);
      }
      return;
    }

    if (currentScan.retryCount > 0 && !lookup.isError) {
      emitSelfHealNotice(
        'success',
        'Pulih Otomatis',
        `Nomor ${originalNumber} berhasil diperiksa ulang setelah perbaikan otomatis.`,
        { number: originalNumber },
      );
    } else if (lookup.isError && !isInvalidFormatErr && currentScan.retryCount >= 3) {
      emitSelfHealNotice(
        'error',
        'Gagal Memeriksa Nomor',
        `Nomor ${originalNumber} gagal diperiksa setelah 3x perbaikan otomatis — tidak dimasukkan ke daftar Tidak Ditemukan.`,
        { number: originalNumber },
      );
    }

    currentScan.retryCount = 0;
    const activeOwner = getScanOwnerSocket();
    const processed = currentScan.index + 1;
    const total = currentScan.numbers.length;
    const percentage = total > 0 ? (processed / total) * 100 : 0;

    if (!activeOwner) {
      resetScanState();
      return;
    }

    if (currentScan.cancelRequested) {
      activeOwner.emit('scan_status', {
        status: 'cancelled',
        message: 'Pemindaian dibatalkan oleh pengguna.',
        type: currentScan.type,
      });
      resetScanState();
      return;
    }

    if (currentScan.type === 'mass') {
      activeOwner.emit('scan_progress', {
        currentNumber: originalNumber,
        formattedNumber: lookup.waLinkNumber,
        isRegistered: lookup.isRegistered,
        isError: Boolean(lookup.isError),
        error: lookup.isError ? lookup.debugInfo : null,
        profilePicUrl: lookup.profilePicUrl,
        processed,
        total,
        percentage,
        statusText: lookup.isError
          ? `Gagal memeriksa ${processed}/${total}: ${originalNumber}`
          : `Memeriksa ${processed}/${total}: ${originalNumber}`,
        debug_info: lookup.debugInfo,
      });
    } else if (currentScan.type === 'instant') {
      activeOwner.emit('single_whatsapp_number_result', {
        originalNumber,
        isRegistered: lookup.isRegistered,
        isError: Boolean(lookup.isError),
        profilePicUrl: lookup.profilePicUrl,
        formattedNumberForLink: lookup.waLinkNumber,
        processed,
        total,
        percentage,
        debug_info: lookup.debugInfo,
        error: lookup.isError ? lookup.debugInfo : null,
      });
    }

    currentScan.index += 1;
    const targetStepMs = 1000 + Math.floor(Math.random() * 1001); // 1 - 2 detik per nomor
    const elapsedStepMs = Date.now() - stepStartedAt;
    const nextDelayMs = Math.max(200, targetStepMs - elapsedStepMs);
    currentScan.nextTimer = setTimeout(() => {
      currentScan.nextTimer = null;
      runScanStep().catch((err: unknown) => {
        const msg = err instanceof Error ? err.message : String(err);
        if (isTransientPuppeteerError(err)) {
          pauseScanForFailover(`Gangguan browser saat memindai (${msg.slice(0, 80)}). Memulihkan otomatis...`);
          handleTransientPuppeteerCrash('runScanStep.loop', err);
          return;
        }
        console.error('Kesalahan tak terduga pada loop pemindaian:', msg);
        const errOwner = getScanOwnerSocket();
        if (errOwner) {
          errOwner.emit('scan_error', {
            message: `Kesalahan internal pemindaian: ${msg}`,
            type: currentScan.type,
          });
        }
        resetScanState();
      });
    }, nextDelayMs);
  }

  function emitCurrentStateToSocket(targetSocket: Socket) {
    targetSocket.emit('sessions_update', getSessionsPayload());
    if (!engineAvailable) {
      targetSocket.emit('engine_status', {
        engineAvailable: false,
        status: 'engine_unavailable',
        message: ENGINE_UNAVAILABLE_MSG,
      });
      return;
    }
    const meta = sessionMetaMap.get(activeSessionId)!;
    if (isClientReady) {
      targetSocket.emit('whatsapp_ready', {
        message: `${meta.label}${meta.phoneDigits ? ` (+${meta.phoneDigits})` : ''} terhubung dan siap!`,
        sessionId: activeSessionId,
        label: meta.label,
        phoneDigits: meta.phoneDigits,
      });
    } else if (connectionState === 'qr' && latestQrDataUrl) {
      targetSocket.emit('qr_code', {
        qrCodeUrl: latestQrDataUrl,
        sessionId: activeSessionId,
      });
      if (latestPairingCode) {
        const activeRt = sessionRuntimes.get(activeSessionId);
        targetSocket.emit('pairing_code', {
          code: latestPairingCode,
          phoneNumber: latestPairingPhone,
          pairingRequestedAt: activeRt?.pairingRequestedAt || null,
          sessionId: activeSessionId,
        });
      }
    } else {
      targetSocket.emit('engine_status', {
        engineAvailable: true,
        status: connectionState,
        sessionId: activeSessionId,
        message:
          connectionState === 'initializing'
            ? `Sedang menyiapkan koneksi ${meta.label} dan menunggu QR Code...`
            : `${meta.label} terputus. Menunggu inisialisasi ulang...`,
      });
    }
  }

  app.get('/api/sessions', (_req, res) => {
    res.json(getSessionsPayload());
  });

  app.get('/api/sessions/ping', async (_req, res) => {
    await measureAllSessionsLatency(true);
    res.json(getSessionsPayload());
  });

  // ===========================================================================
  // SSRF-Safe Link Preview Endpoint (/api/link-preview)
  // ===========================================================================
  interface CachedLinkPreview {
    ok: boolean;
    url: string;
    domain: string;
    title: string | null;
    description: string | null;
    imageUrl: string | null;
    siteName: string | null;
    fetchedAt: number;
  }
  const linkPreviewCache = new Map<string, CachedLinkPreview>();

  function isPrivateOrReservedIpv4(ip: string): boolean {
    const parts = ip.split('.').map((n) => Number.parseInt(n, 10));
    if (parts.length !== 4 || parts.some((n) => !Number.isFinite(n) || n < 0 || n > 255)) return true;
    const [a, b] = parts;
    if (a === 0 || a === 10 || a === 127) return true;
    if (a === 169 && b === 254) return true; // link-local / cloud metadata
    if (a === 172 && b >= 16 && b <= 31) return true;
    if (a === 192 && b === 168) return true;
    if (a === 100 && b >= 64 && b <= 127) return true; // CGNAT
    if (a >= 224) return true; // multicast / reserved
    return false;
  }

  function isPrivateOrReservedIp(rawIp: string): boolean {
    const ip = rawIp.trim().toLowerCase();
    if (!ip) return true;
    if (net.isIPv4(ip)) return isPrivateOrReservedIpv4(ip);
    if (net.isIPv6(ip)) {
      if (ip === '::' || ip === '::1') return true;
      if (ip.startsWith('fe80:') || ip.startsWith('fc') || ip.startsWith('fd')) return true;
      if (ip.startsWith('::ffff:')) {
        const mappedV4 = ip.slice('::ffff:'.length);
        if (net.isIPv4(mappedV4)) return isPrivateOrReservedIpv4(mappedV4);
        const hexParts = mappedV4.split(':');
        if (hexParts.length === 2) {
          const hi = Number.parseInt(hexParts[0], 16);
          const lo = Number.parseInt(hexParts[1], 16);
          if (Number.isFinite(hi) && Number.isFinite(lo)) {
            const v4 = `${(hi >> 8) & 255}.${hi & 255}.${(lo >> 8) & 255}.${lo & 255}`;
            return isPrivateOrReservedIpv4(v4);
          }
        }
        return true;
      }
      return false;
    }
    return true;
  }

  async function validateSafeExternalUrl(rawUrl: string): Promise<URL> {
    if (!rawUrl || rawUrl.length > 1500) {
      throw new Error('URL tidak valid.');
    }
    const parsed = new URL(rawUrl);
    if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
      throw new Error('Hanya protokol HTTP/HTTPS yang didukung.');
    }
    if (parsed.username || parsed.password) {
      throw new Error('URL dengan kredensial tidak diizinkan.');
    }
    const host = parsed.hostname.trim().toLowerCase();
    if (
      !host ||
      host === 'localhost' ||
      host.endsWith('.localhost') ||
      host.endsWith('.local') ||
      host.endsWith('.internal')
    ) {
      throw new Error('Host lokal atau internal tidak diizinkan.');
    }
    if (net.isIP(host) !== 0) {
      if (isPrivateOrReservedIp(host)) {
        throw new Error('Alamat IP lokal atau privat tidak diizinkan.');
      }
      return parsed;
    }
    const resolved = await dns.promises.lookup(host, { all: true });
    if (!Array.isArray(resolved) || resolved.length === 0) {
      throw new Error('Domain tidak ditemukan.');
    }
    for (const addr of resolved) {
      if (isPrivateOrReservedIp(addr.address)) {
        throw new Error('Domain mengarah ke alamat IP internal yang tidak diizinkan.');
      }
    }
    return parsed;
  }

  function decodeHtmlEntities(input: string): string {
    return input
      .replace(/&amp;/gi, '&')
      .replace(/&lt;/gi, '<')
      .replace(/&gt;/gi, '>')
      .replace(/&quot;/gi, '"')
      .replace(/&#39;|&apos;/gi, "'")
      .replace(/&#(\d+);/g, (_m, code) => {
        const n = Number.parseInt(code, 10);
        return Number.isFinite(n) && n > 0 && n < 0x10ffff ? String.fromCodePoint(n) : '';
      })
      .replace(/\s+/g, ' ')
      .trim();
  }

  function extractHtmlMetaContent(html: string, keys: string[]): string | null {
    const metaTags = html.match(/<meta\b[^>]*>/gi) || [];
    for (const key of keys) {
      const target = key.toLowerCase();
      for (const tag of metaTags) {
        const attrMatch = tag.match(/\b(?:property|name)\s*=\s*["']([^"']+)["']/i);
        if (!attrMatch || attrMatch[1].trim().toLowerCase() !== target) continue;
        const contentMatch = tag.match(/\bcontent\s*=\s*(?:"([^"]*)"|'([^']*)')/i);
        const val = contentMatch ? (contentMatch[1] ?? contentMatch[2] ?? '') : '';
        if (val.trim()) {
          return decodeHtmlEntities(val).slice(0, 320);
        }
      }
    }
    return null;
  }

  app.get('/api/link-preview', async (req, res) => {
    const rawUrl = typeof req.query.url === 'string' ? req.query.url.trim() : '';
    let validatedUrl: URL;
    try {
      validatedUrl = await validateSafeExternalUrl(rawUrl);
    } catch (err: unknown) {
      const msg = err instanceof Error ? err.message : 'URL tidak valid.';
      res.status(400).json({ ok: false, error: msg });
      return;
    }

    const cacheKey = validatedUrl.href;
    const cached = linkPreviewCache.get(cacheKey);
    if (cached && Date.now() - cached.fetchedAt < 15 * 60 * 1000) {
      res.json(cached);
      return;
    }

    try {
      let currentUrl = validatedUrl;
      let finalResponse: Response | null = null;
      for (let hop = 0; hop <= 3; hop += 1) {
        const resp = await fetch(currentUrl.href, {
          method: 'GET',
          redirect: 'manual',
          signal: AbortSignal.timeout(4500),
          headers: {
            'User-Agent': 'WhatsApp/2.2412.54 N',
            Accept: 'text/html,application/xhtml+xml;q=0.9,*/*;q=0.5',
            'Accept-Language': 'id-ID,id;q=0.9,en-US;q=0.8,en;q=0.7',
          },
        });
        if (resp.status >= 300 && resp.status < 400) {
          const location = resp.headers.get('location');
          if (!location || hop === 3) {
            throw new Error('Terlalu banyak pengalihan URL.');
          }
          const nextHref = new URL(location, currentUrl).href;
          currentUrl = await validateSafeExternalUrl(nextHref);
          continue;
        }
        finalResponse = resp;
        break;
      }

      if (!finalResponse || !finalResponse.ok) {
        throw new Error(`HTTP ${finalResponse?.status || 502}`);
      }

      const contentType = String(finalResponse.headers.get('content-type') || '').toLowerCase();
      let title: string | null = null;
      let description: string | null = null;
      let imageUrl: string | null = null;
      let siteName: string | null = null;

      if (contentType.includes('text/html') || contentType.includes('application/xhtml+xml')) {
        const reader = finalResponse.body?.getReader();
        let rawHtml = '';
        if (reader) {
          const decoder = new TextDecoder('utf-8', { fatal: false });
          let totalBytes = 0;
          const MAX_BYTES = 300 * 1024;
          while (totalBytes < MAX_BYTES) {
            const { done, value } = await reader.read();
            if (done || !value) break;
            totalBytes += value.byteLength;
            rawHtml += decoder.decode(value, { stream: true });
            if (rawHtml.includes('</head>')) break;
          }
          rawHtml += decoder.decode();
          await reader.cancel().catch(() => {});
        } else {
          rawHtml = (await finalResponse.text()).slice(0, 300 * 1024);
        }

        title =
          extractHtmlMetaContent(rawHtml, ['og:title', 'twitter:title']) ||
          (() => {
            const m = rawHtml.match(/<title[^>]*>([\s\S]*?)<\/title>/i);
            return m?.[1] ? decodeHtmlEntities(m[1]).slice(0, 200) : null;
          })();
        description = extractHtmlMetaContent(rawHtml, [
          'og:description',
          'twitter:description',
          'description',
        ]);
        siteName = extractHtmlMetaContent(rawHtml, ['og:site_name', 'application-name']);
        const rawImage = extractHtmlMetaContent(rawHtml, ['og:image', 'og:image:url', 'twitter:image']);
        if (rawImage) {
          try {
            const resolvedImg = new URL(rawImage, currentUrl);
            if (resolvedImg.protocol === 'http:' || resolvedImg.protocol === 'https:') {
              imageUrl = resolvedImg.href;
            }
          } catch {
            imageUrl = null;
          }
        }
      }

      const payload: CachedLinkPreview = {
        ok: true,
        url: currentUrl.href,
        domain: currentUrl.hostname.replace(/^www\./i, ''),
        title: title || currentUrl.hostname.replace(/^www\./i, ''),
        description,
        imageUrl,
        siteName,
        fetchedAt: Date.now(),
      };
      if (linkPreviewCache.size >= 200) {
        const oldestKey = linkPreviewCache.keys().next().value;
        if (oldestKey) linkPreviewCache.delete(oldestKey);
      }
      linkPreviewCache.set(cacheKey, payload);
      res.json(payload);
    } catch (err: unknown) {
      const msg = err instanceof Error ? err.message : 'Gagal mengambil pratinjau tautan.';
      res.json({
        ok: false,
        url: validatedUrl.href,
        domain: validatedUrl.hostname.replace(/^www\./i, ''),
        title: validatedUrl.hostname.replace(/^www\./i, ''),
        description: null,
        imageUrl: null,
        siteName: null,
        error: msg,
      });
    }
  });

  // ===========================================================================
  // Real OS Hardware (CPU, RAM, VGA/GPU, Local Network) & Multi-Session Bandwidth Monitor
  // ===========================================================================
  interface CpuSnapshotTick {
    idle: number;
    total: number;
  }
  interface GpuStaticAndLiveInfo {
    name: string;
    utilizationPct: number | null;
    vramUsedMb: number | null;
    vramTotalMb: number | null;
    supportedLiveUsage: boolean;
  }
  interface NetCounterSample {
    rxBytes: number;
    txBytes: number;
    ts: number;
  }
  interface SystemMetricHistoryPoint {
    ts: number;
    cpuPct: number;
    ramPct: number;
    gpuPct: number | null;
    localRxBps: number;
    localTxBps: number;
    waRxBps: number;
    waTxBps: number;
  }

  function readCpuTotals(): CpuSnapshotTick {
    const cpus = os.cpus();
    let idle = 0;
    let total = 0;
    for (const cpu of cpus) {
      const t = cpu.times;
      idle += t.idle;
      total += t.user + t.nice + t.sys + t.idle + t.irq;
    }
    return { idle, total };
  }

  let prevCpuTick: CpuSnapshotTick = readCpuTotals();
  let lastCpuUsagePct = 0;
  let prevLocalNetSample: NetCounterSample | null = null;
  let cachedGpuAdapterName: string | null = null;
  let cachedGpuAdapterVramMb: number | null = null;
  let gpuStaticCheckedAt = 0;
  const systemMetricsHistory: SystemMetricHistoryPoint[] = [];

  function execCommandText(cmd: string, args: string[], timeoutMs = 2000): Promise<string | null> {
    return new Promise((resolve) => {
      execFile(cmd, args, { timeout: timeoutMs }, (err, stdout) => {
        if (err && !stdout) {
          resolve(null);
          return;
        }
        const txt = String(stdout || '').trim();
        resolve(txt || null);
      });
    });
  }

  async function readGpuInfo(): Promise<GpuStaticAndLiveInfo> {
    // 1. Live NVIDIA GPU telemetry via nvidia-smi (cross-platform)
    const nvOut = await execCommandText('nvidia-smi', [
      '--query-gpu=name,utilization.gpu,memory.used,memory.total',
      '--format=csv,noheader,nounits',
    ]);
    if (nvOut) {
      const firstLine = nvOut.split(/\r?\n/)[0] || '';
      const cols = firstLine.split(',').map((s) => s.trim());
      if (cols.length >= 4) {
        const util = Number.parseFloat(cols[1]);
        const memUsed = Number.parseFloat(cols[2]);
        const memTotal = Number.parseFloat(cols[3]);
        cachedGpuAdapterName = cols[0] || cachedGpuAdapterName;
        if (Number.isFinite(memTotal)) cachedGpuAdapterVramMb = Math.round(memTotal);
        return {
          name: cols[0] || 'NVIDIA GPU',
          utilizationPct: Number.isFinite(util) ? Math.min(100, Math.max(0, Math.round(util))) : null,
          vramUsedMb: Number.isFinite(memUsed) ? Math.round(memUsed) : null,
          vramTotalMb: Number.isFinite(memTotal) ? Math.round(memTotal) : null,
          supportedLiveUsage: Number.isFinite(util),
        };
      }
    }

    // 2. Linux sysfs DRM GPU telemetry + lspci adapter name
    if (process.platform === 'linux') {
      try {
        const drmCards = fs.existsSync('/sys/class/drm')
          ? fs.readdirSync('/sys/class/drm').filter((d) => /^card\d+$/.test(d))
          : [];
        for (const card of drmCards) {
          const busyPath = `/sys/class/drm/${card}/device/gpu_busy_percent`;
          if (fs.existsSync(busyPath)) {
            const rawBusy = fs.readFileSync(busyPath, 'utf8').trim();
            const pct = Number.parseFloat(rawBusy);
            let vramUsedMb: number | null = null;
            let vramTotalMb: number | null = null;
            const vUsedPath = `/sys/class/drm/${card}/device/mem_info_vram_used`;
            const vTotPath = `/sys/class/drm/${card}/device/mem_info_vram_total`;
            if (fs.existsSync(vUsedPath)) {
              const b = Number.parseInt(fs.readFileSync(vUsedPath, 'utf8').trim(), 10);
              if (Number.isFinite(b)) vramUsedMb = Math.round(b / (1024 * 1024));
            }
            if (fs.existsSync(vTotPath)) {
              const b = Number.parseInt(fs.readFileSync(vTotPath, 'utf8').trim(), 10);
              if (Number.isFinite(b)) vramTotalMb = Math.round(b / (1024 * 1024));
            }
            if (!cachedGpuAdapterName || Date.now() - gpuStaticCheckedAt > 300000) {
              gpuStaticCheckedAt = Date.now();
              const lspci = await execCommandText('sh', ['-c', 'lspci | grep -iE "vga|3d|display" | head -n 1']);
              if (lspci) {
                cachedGpuAdapterName = lspci.replace(/^[^:]+:\s*(?:VGA compatible controller|3D controller|Display controller):\s*/i, '').trim();
              }
            }
            return {
              name: cachedGpuAdapterName || `Linux DRM (${card})`,
              utilizationPct: Number.isFinite(pct) ? Math.min(100, Math.max(0, Math.round(pct))) : null,
              vramUsedMb,
              vramTotalMb,
              supportedLiveUsage: Number.isFinite(pct),
            };
          }
        }
      } catch {
        // ignore sysfs read errors
      }
    }

    // 3. Static GPU adapter identification cached every 5 minutes
    if (!cachedGpuAdapterName || Date.now() - gpuStaticCheckedAt > 300000) {
      gpuStaticCheckedAt = Date.now();
      if (process.platform === 'win32') {
        const wmic = await execCommandText('wmic', ['path', 'win32_VideoController', 'get', 'Name,AdapterRAM', '/format:csv']);
        if (wmic) {
          const lines = wmic.split(/\r?\n/).map((l) => l.trim()).filter((l) => l && !l.startsWith('Node,'));
          for (const line of lines) {
            const parts = line.split(',');
            if (parts.length >= 3 && parts[2]) {
              const ramBytes = Number.parseInt(parts[1], 10);
              cachedGpuAdapterName = parts[2].trim();
              cachedGpuAdapterVramMb = Number.isFinite(ramBytes) && ramBytes > 0 ? Math.round(ramBytes / (1024 * 1024)) : null;
              break;
            }
          }
        }
      } else if (process.platform === 'darwin') {
        const sp = await execCommandText('system_profiler', ['SPDisplaysDataType'], 3000);
        if (sp) {
          const m = sp.match(/Chipset Model:\s*(.+)/i);
          if (m?.[1]) cachedGpuAdapterName = m[1].trim();
          const vm = sp.match(/VRAM(?:\s*\([^)]+\))?:\s*(\d+)\s*(MB|GB)/i);
          if (vm) {
            const val = Number.parseInt(vm[1], 10);
            cachedGpuAdapterVramMb = vm[2].toUpperCase() === 'GB' ? val * 1024 : val;
          }
        }
      } else {
        const lspci = await execCommandText('sh', ['-c', 'lspci | grep -iE "vga|3d|display" | head -n 1']);
        if (lspci) {
          cachedGpuAdapterName = lspci.replace(/^[^:]+:\s*(?:VGA compatible controller|3D controller|Display controller):\s*/i, '').trim();
        }
      }
      if (!cachedGpuAdapterName) {
        cachedGpuAdapterName = 'Virtual / Headless Display Adapter';
      }
    }

    return {
      name: cachedGpuAdapterName,
      utilizationPct: null,
      vramUsedMb: null,
      vramTotalMb: cachedGpuAdapterVramMb,
      supportedLiveUsage: false,
    };
  }

  async function readLocalNetworkBytes(): Promise<{ rxBytes: number; txBytes: number }> {
    if (process.platform === 'linux') {
      try {
        const raw = fs.readFileSync('/proc/net/dev', 'utf8');
        let rxBytes = 0;
        let txBytes = 0;
        for (const line of raw.split(/\r?\n/)) {
          const colonIdx = line.indexOf(':');
          if (colonIdx === -1) continue;
          const iface = line.slice(0, colonIdx).trim();
          if (!iface || iface === 'lo') continue;
          const nums = line.slice(colonIdx + 1).trim().split(/\s+/);
          if (nums.length >= 9) {
            const r = Number.parseInt(nums[0], 10);
            const t = Number.parseInt(nums[8], 10);
            if (Number.isFinite(r)) rxBytes += r;
            if (Number.isFinite(t)) txBytes += t;
          }
        }
        return { rxBytes, txBytes };
      } catch {
        return { rxBytes: 0, txBytes: 0 };
      }
    }
    if (process.platform === 'win32') {
      const out = await execCommandText('netstat', ['-e']);
      if (out) {
        const line = out.split(/\r?\n/).find((l) => /^\s*Bytes/i.test(l));
        if (line) {
          const nums = line.trim().split(/\s+/);
          const r = Number.parseInt(nums[1] || '0', 10);
          const t = Number.parseInt(nums[2] || '0', 10);
          return {
            rxBytes: Number.isFinite(r) ? r : 0,
            txBytes: Number.isFinite(t) ? t : 0,
          };
        }
      }
      return { rxBytes: 0, txBytes: 0 };
    }
    if (process.platform === 'darwin') {
      const out = await execCommandText('netstat', ['-ib']);
      if (out) {
        let rxBytes = 0;
        let txBytes = 0;
        const seen = new Set<string>();
        for (const line of out.split(/\r?\n/)) {
          if (!line.includes('<Link#')) continue;
          const cols = line.trim().split(/\s+/);
          const iface = cols[0];
          if (!iface || iface === 'lo0' || seen.has(iface)) continue;
          seen.add(iface);
          const r = Number.parseInt(cols[6] || '0', 10);
          const t = Number.parseInt(cols[9] || '0', 10);
          if (Number.isFinite(r)) rxBytes += r;
          if (Number.isFinite(t)) txBytes += t;
        }
        return { rxBytes, txBytes };
      }
    }
    return { rxBytes: 0, txBytes: 0 };
  }

  function getActiveLocalInterfaces(): Array<{ name: string; address: string }> {
    const ifaces = os.networkInterfaces();
    const list: Array<{ name: string; address: string }> = [];
    for (const [name, entries] of Object.entries(ifaces)) {
      if (!entries) continue;
      for (const e of entries) {
        if (e.family === 'IPv4' && !e.internal) {
          list.push({ name, address: e.address });
        }
      }
    }
    return list;
  }

  let latestSystemMetricsPayload: Record<string, unknown> | null = null;
  let metricsCollectPending = false;

  async function collectSystemMetricsSnapshot() {
    if (metricsCollectPending) return latestSystemMetricsPayload;
    metricsCollectPending = true;
    try {
      const now = Date.now();
      const curCpu = readCpuTotals();
      const totalDiff = curCpu.total - prevCpuTick.total;
      const idleDiff = curCpu.idle - prevCpuTick.idle;
      if (totalDiff > 0) {
        lastCpuUsagePct = Math.min(100, Math.max(0, Math.round(((totalDiff - idleDiff) / totalDiff) * 1000) / 10));
      }
      prevCpuTick = curCpu;

      const cpus = os.cpus();
      const totalMem = os.totalmem();
      const freeMem = os.freemem();
      const usedMem = Math.max(0, totalMem - freeMem);
      const ramPct = totalMem > 0 ? Math.min(100, Math.max(0, Math.round((usedMem / totalMem) * 1000) / 10)) : 0;

      const [gpuInfo, localBytes] = await Promise.all([readGpuInfo(), readLocalNetworkBytes()]);

      let localRxBps = 0;
      let localTxBps = 0;
      if (prevLocalNetSample && now > prevLocalNetSample.ts) {
        const dtSec = (now - prevLocalNetSample.ts) / 1000;
        if (dtSec > 0.1) {
          localRxBps = Math.max(0, Math.round((localBytes.rxBytes - prevLocalNetSample.rxBytes) / dtSec));
          localTxBps = Math.max(0, Math.round((localBytes.txBytes - prevLocalNetSample.txBytes) / dtSec));
        }
      }
      prevLocalNetSample = { rxBytes: localBytes.rxBytes, txBytes: localBytes.txBytes, ts: now };

      let totalWaRxBytes = 0;
      let totalWaTxBytes = 0;
      let totalWaRxBps = 0;
      let totalWaTxBps = 0;
      const perSessionBandwidth = SESSION_IDS.map((sid) => {
        const rt = sessionRuntimes.get(sid)!;
        const meta = sessionMetaMap.get(sid)!;
        const pCfg = sanitizeProxyConfig(meta.proxyConfig);
        if (rt.lastBwSampleAt > 0 && now > rt.lastBwSampleAt) {
          const dtSec = (now - rt.lastBwSampleAt) / 1000;
          if (dtSec > 0.1) {
            rt.rxBps = Math.max(0, Math.round((rt.rxBytes - rt.lastBwRxBytes) / dtSec));
            rt.txBps = Math.max(0, Math.round((rt.txBytes - rt.lastBwTxBytes) / dtSec));
          }
        }
        rt.lastBwRxBytes = rt.rxBytes;
        rt.lastBwTxBytes = rt.txBytes;
        rt.lastBwSampleAt = now;
        totalWaRxBytes += rt.rxBytes;
        totalWaTxBytes += rt.txBytes;
        totalWaRxBps += rt.rxBps;
        totalWaTxBps += rt.txBps;
        return {
          sessionId: sid,
          label: meta.label,
          status: rt.isReady ? 'ready' : rt.status,
          viaProxy: Boolean(pCfg.protocol !== 'direct' && pCfg.host && pCfg.port),
          proxyProtocol: pCfg.protocol,
          publicIp: rt.ipInfo?.publicIp || null,
          countryCode: rt.ipInfo?.countryCode || null,
          rxBytes: rt.rxBytes,
          txBytes: rt.txBytes,
          rxBps: rt.rxBps,
          txBps: rt.txBps,
        };
      });

      const point: SystemMetricHistoryPoint = {
        ts: now,
        cpuPct: lastCpuUsagePct,
        ramPct,
        gpuPct: gpuInfo.utilizationPct,
        localRxBps,
        localTxBps,
        waRxBps: totalWaRxBps,
        waTxBps: totalWaTxBps,
      };
      systemMetricsHistory.push(point);
      if (systemMetricsHistory.length > 60) {
        systemMetricsHistory.shift();
      }

      latestSystemMetricsPayload = {
        ts: now,
        platform: process.platform,
        cpu: {
          usagePct: lastCpuUsagePct,
          cores: cpus.length,
          model: cpus[0]?.model || 'CPU',
          loadAvg1m: Math.round((os.loadavg()[0] || 0) * 100) / 100,
        },
        memory: {
          usedBytes: usedMem,
          totalBytes: totalMem,
          usagePct: ramPct,
          processRssBytes: process.memoryUsage().rss,
        },
        gpu: gpuInfo,
        localNetwork: {
          rxBps: localRxBps,
          txBps: localTxBps,
          totalRxBytes: localBytes.rxBytes,
          totalTxBytes: localBytes.txBytes,
          interfaces: getActiveLocalInterfaces(),
        },
        bandwidth: {
          totalRxBytes: totalWaRxBytes,
          totalTxBytes: totalWaTxBytes,
          totalRxBps: totalWaRxBps,
          totalTxBps: totalWaTxBps,
          sessions: perSessionBandwidth,
        },
        history: systemMetricsHistory.slice(),
      };
      return latestSystemMetricsPayload;
    } finally {
      metricsCollectPending = false;
    }
  }

  app.get('/api/system/metrics', async (_req, res) => {
    const payload = await collectSystemMetricsSnapshot();
    res.json(payload);
  });

  app.get('/api/contacts', async (req, res) => {
    const rawSession = typeof req.query.session === 'string' ? req.query.session : activeSessionId;
    const targetSessionId: SessionId = isValidSessionId(rawSession) ? rawSession : activeSessionId;
    const result = await fetchSavedPhoneContacts(targetSessionId);
    if (!result.ok) {
      res.status(400).json(result);
      return;
    }
    if (req.query.format === 'txt') {
      res.setHeader('Content-Type', 'text/plain; charset=utf-8');
      res.setHeader(
        'Content-Disposition',
        `attachment; filename="kontak-whatsapp-${targetSessionId}.txt"`,
      );
      res.send(result.txtContent);
      return;
    }
    res.json(result);
  });

  app.get('/external-auth', (_req, res) => {
    res.sendFile(path.resolve(__dirname, 'external-auth.html'));
  });

  app.get('/api/health', (_req, res) => {
    res.json({
      ok: true,
      engineAvailable,
      whatsappReady: isClientReady,
      connectionState,
      activeSessionId,
      maxSessions: MAX_SESSIONS,
      onlineClients: onlineClients.size,
      uptimeSec: Math.round((Date.now() - serverStats.startedAt) / 1000),
      recoveredErrors: serverStats.recoveredErrors,
      autoReconnects: serverStats.autoReconnects,
      watchdogRepairs: serverStats.watchdogRepairs,
      scanWaitingFailover: currentScan.waitingForFailover,
      message: engineAvailable ? 'Engine WhatsApp siap dijalankan.' : ENGINE_UNAVAILABLE_MSG,
    });
  });

  type NpmUpdateStatus = 'idle' | 'running' | 'done' | 'error';
  type ServerMaintenanceTask = 'update' | 'setup' | 'install_legacy' | 'build' | 'git_update' | null;
  interface NpmUpdateState {
    running: boolean;
    task: ServerMaintenanceTask;
    status: NpmUpdateStatus;
    message: string;
    output: string;
    startedAt: number | null;
    finishedAt: number | null;
    exitCode: number | null;
  }

  const npmUpdateState: NpmUpdateState = {
    running: false,
    task: null,
    status: 'idle',
    message: '',
    output: '',
    startedAt: null,
    finishedAt: null,
    exitCode: null,
  };

  const MAX_NPM_OUTPUT_CHARS = 6000;
  const NPM_UPDATE_TIMEOUT_MS = 300_000;
  const SETUP_TASK_TIMEOUT_MS = 300_000;

  const isPkgResolvableGlobally = (pkgName: string): boolean => {
    const roots = Array.from(
      new Set([__dirname, process.cwd(), STANDALONE_DIR]),
    );
    for (const rootDir of roots) {
      if (isPackageHealthyOnDisk(rootDir, pkgName)) return true;
      const pkgPath = path.join(rootDir, 'package.json');
      if (!fs.existsSync(pkgPath)) continue;
      try {
        createRequire(pkgPath).resolve(pkgName);
        return true;
      } catch {
        // continue checking other roots
      }
    }
    return false;
  };

  const getMissingEnginePackages = (): Array<'whatsapp-web.js' | 'qrcode-terminal'> => {
    const missing: Array<'whatsapp-web.js' | 'qrcode-terminal'> = [];
    if (!isPkgResolvableGlobally('whatsapp-web.js')) missing.push('whatsapp-web.js');
    if (!isPkgResolvableGlobally('qrcode-terminal')) missing.push('qrcode-terminal');
    return missing;
  };

  const getMaintenanceSnapshot = () => ({
    ...npmUpdateState,
    engineAvailable,
    missingPackages: getMissingEnginePackages(),
  });

  const emitNpmUpdateStatus = () => {
    io.emit('npm_update_status', getMaintenanceSnapshot());
  };

  const appendNpmOutput = (chunk: Buffer | string) => {
    const text = String(chunk || '');
    if (!text) return;
    npmUpdateState.output = (npmUpdateState.output + text).slice(-MAX_NPM_OUTPUT_CHARS);
  };

  const scheduleSelfRestart = (reasonLabel: string) => {
    const restartMsg = `\n[RESTART] ${reasonLabel} — memulai ulang server (node server.js)...\n`;
    appendNpmOutput(restartMsg);
    console.log(`[SERVER] ${reasonLabel} — memulai ulang server...`);
    emitNpmUpdateStatus();
    const restartDelay = setTimeout(() => {
      try {
        server.close(() => {
          // Port dilepas sebelum proses baru dijalankan
        });
      } catch {
        // ignore close error
      }
      setTimeout(() => {
        try {
          const entryJs = path.join(__dirname, 'server.js');
          const restartCmd = fs.existsSync(entryJs)
            ? ['server.js']
            : ['--import', 'tsx', path.join(__dirname, 'server.ts')];
          const child = spawn(process.execPath, restartCmd, {
            cwd: __dirname,
            detached: true,
            stdio: 'inherit',
          });
          child.unref();
        } catch (err) {
          console.error('[SERVER] Gagal memulai ulang otomatis:', err instanceof Error ? err.message : err);
        } finally {
          process.exit(0);
        }
      }, 650);
    }, 900);
    if (typeof restartDelay.unref === 'function') restartDelay.unref();
  };

  const isSameOriginRequest = (req: express.Request): boolean => {
    const origin = req.headers.origin;
    if (!origin || typeof origin !== 'string') return true;
    const hostHeader = String(req.headers['x-forwarded-host'] || req.headers.host || '').split(',')[0].trim();
    if (!hostHeader) return true;
    try {
      const originHost = new URL(origin).host;
      return originHost === hostHeader;
    } catch {
      return false;
    }
  };

  app.get('/api/system/npm-update/status', (_req, res) => {
    res.json({ ok: true, ...getMaintenanceSnapshot() });
  });

  app.post('/api/system/setup-and-start', (req, res) => {
    if (!isSameOriginRequest(req)) {
      res.status(403).json({
        ok: false,
        status: 'error',
        message: 'Permintaan lintas domain tidak diizinkan.',
      });
      return;
    }
    if (npmUpdateState.running) {
      res.status(409).json({
        ok: false,
        ...getMaintenanceSnapshot(),
        message: 'Proses maintenance server sedang berjalan...',
      });
      return;
    }

    npmUpdateState.running = true;
    npmUpdateState.task = 'setup';
    npmUpdateState.status = 'running';
    npmUpdateState.message = 'Menjalankan npm run setup && npm start...';
    npmUpdateState.output = '$ npm run setup && npm start\n';
    npmUpdateState.startedAt = Date.now();
    npmUpdateState.finishedAt = null;
    npmUpdateState.exitCode = null;
    emitNpmUpdateStatus();
    console.log('\n[SETUP] Menjalankan: npm run setup (dilanjutkan restart npm start otomatis)');

    let settled = false;
    let timeoutHandle: ReturnType<typeof setTimeout> | null = null;
    let activeChild: ReturnType<typeof spawn> | null = null;

    const finalize = (status: 'done' | 'error', exitCode: number | null, message: string, shouldRestart = false) => {
      if (settled) return;
      settled = true;
      if (timeoutHandle) {
        clearTimeout(timeoutHandle);
        timeoutHandle = null;
      }
      npmUpdateState.running = false;
      npmUpdateState.status = status;
      npmUpdateState.exitCode = exitCode;
      npmUpdateState.finishedAt = Date.now();
      npmUpdateState.message = message;
      console.log(`[SETUP] ${message}`);
      emitNpmUpdateStatus();
      res.json({
        ok: status === 'done',
        restarting: shouldRestart,
        ...getMaintenanceSnapshot(),
      });
      if (shouldRestart) {
        scheduleSelfRestart('Setup selesai');
      }
    };

    try {
      const child =
        process.platform === 'win32'
          ? spawn('npm run setup', [], {
              cwd: __dirname,
              shell: true,
              stdio: ['ignore', 'pipe', 'pipe'],
            })
          : spawn('npm', ['run', 'setup'], {
              cwd: __dirname,
              shell: false,
              stdio: ['ignore', 'pipe', 'pipe'],
            });
      activeChild = child;

      child.stdout?.on('data', (chunk) => {
        const text = String(chunk || '');
        process.stdout.write(text);
        appendNpmOutput(text);
        emitNpmUpdateStatus();
      });
      child.stderr?.on('data', (chunk) => {
        const text = String(chunk || '');
        process.stderr.write(text);
        appendNpmOutput(text);
        emitNpmUpdateStatus();
      });
      child.on('error', (err) => {
        const errMsg = err instanceof Error ? err.message : String(err);
        appendNpmOutput(`\n[ERROR] ${errMsg}\n`);
        finalize('error', null, `Gagal menjalankan npm run setup: ${errMsg}`);
      });
      child.on('close', (code) => {
        if (settled) return;
        if (code === 0) {
          appendNpmOutput('\n[SELESAI] Setup berhasil. Server akan restart otomatis menjalankan npm start...\n');
          finalize(
            'done',
            0,
            'Setup berhasil! Server sedang memulai ulang otomatis (npm start)...',
            true,
          );
          return;
        }
        appendNpmOutput(`\n[GAGAL] npm run setup keluar dengan kode ${code}.\n`);
        finalize('error', code, `npm run setup gagal (kode ${code ?? 'unknown'}).`);
      });
    } catch (err) {
      const errMsg = err instanceof Error ? err.message : String(err);
      appendNpmOutput(`\n[ERROR] ${errMsg}\n`);
      finalize('error', null, `Gagal menjalankan npm run setup: ${errMsg}`);
    }

    timeoutHandle = setTimeout(() => {
      try {
        activeChild?.kill('SIGTERM');
      } catch {
        // ignore
      }
      appendNpmOutput('\n[TIMEOUT] npm run setup melebihi batas waktu 5 menit.\n');
      finalize('error', null, 'Proses npm run setup melebihi batas waktu (5 menit).');
    }, SETUP_TASK_TIMEOUT_MS);
  });

  app.post('/api/system/install-legacy', (req, res) => {
    if (!isSameOriginRequest(req)) {
      res.status(403).json({
        ok: false,
        status: 'error',
        message: 'Permintaan lintas domain tidak diizinkan.',
      });
      return;
    }
    if (npmUpdateState.running) {
      res.status(409).json({
        ok: false,
        ...getMaintenanceSnapshot(),
        message: 'Proses maintenance server sedang berjalan...',
      });
      return;
    }

    const args = ['install', '--no-save', '--legacy-peer-deps', 'whatsapp-web.js', 'qrcode-terminal'];
    const cmdLabel = `npm ${args.join(' ')}`;

    npmUpdateState.running = true;
    npmUpdateState.task = 'install_legacy';
    npmUpdateState.status = 'running';
    npmUpdateState.message = 'Menjalankan npm install --no-save --legacy-peer-deps...';
    npmUpdateState.output = `$ ${cmdLabel}\n`;
    npmUpdateState.startedAt = Date.now();
    npmUpdateState.finishedAt = null;
    npmUpdateState.exitCode = null;
    emitNpmUpdateStatus();
    console.log(`\n[INSTALL] Menjalankan: ${cmdLabel}`);

    const env = { ...process.env };
    if (findLocalBrowserExecutable()) {
      env.PUPPETEER_SKIP_DOWNLOAD = 'true';
    }

    let settled = false;
    let timeoutHandle: ReturnType<typeof setTimeout> | null = null;
    let activeChild: ReturnType<typeof spawn> | null = null;

    const finalize = (status: 'done' | 'error', exitCode: number | null, message: string, shouldRestart = false) => {
      if (settled) return;
      settled = true;
      if (timeoutHandle) {
        clearTimeout(timeoutHandle);
        timeoutHandle = null;
      }
      npmUpdateState.running = false;
      npmUpdateState.status = status;
      npmUpdateState.exitCode = exitCode;
      npmUpdateState.finishedAt = Date.now();
      npmUpdateState.message = message;
      console.log(`[INSTALL] ${message}`);
      emitNpmUpdateStatus();
      res.json({
        ok: status === 'done',
        restarting: shouldRestart,
        ...getMaintenanceSnapshot(),
      });
      if (shouldRestart) {
        scheduleSelfRestart('Modul WhatsApp berhasil dipasang');
      }
    };

    try {
      const child =
        process.platform === 'win32'
          ? spawn(cmdLabel, [], {
              cwd: __dirname,
              shell: true,
              env,
              stdio: ['ignore', 'pipe', 'pipe'],
            })
          : spawn('npm', args, {
              cwd: __dirname,
              shell: false,
              env,
              stdio: ['ignore', 'pipe', 'pipe'],
            });
      activeChild = child;

      child.stdout?.on('data', (chunk) => {
        const text = String(chunk || '');
        process.stdout.write(text);
        appendNpmOutput(text);
        emitNpmUpdateStatus();
      });
      child.stderr?.on('data', (chunk) => {
        const text = String(chunk || '');
        process.stderr.write(text);
        appendNpmOutput(text);
        emitNpmUpdateStatus();
      });
      child.on('error', (err) => {
        const errMsg = err instanceof Error ? err.message : String(err);
        appendNpmOutput(`\n[ERROR] ${errMsg}\n`);
        finalize('error', null, `Gagal menjalankan ${cmdLabel}: ${errMsg}`);
      });
      child.on('close', (code) => {
        if (settled) return;
        if (code === 0) {
          const versionsToSave: Record<string, string> = {};
          const waVer = readInstalledPackageVersion(__dirname, 'whatsapp-web.js');
          const qrVer = readInstalledPackageVersion(__dirname, 'qrcode-terminal');
          if (waVer) versionsToSave['whatsapp-web.js'] = waVer;
          if (qrVer) versionsToSave['qrcode-terminal'] = qrVer;
          const protectedList = syncEnginePackagesIntoOptionalDeps(__dirname, versionsToSave);
          if (protectedList.length > 0) {
            appendNpmOutput(`\n[PROTEKSI] Disimpan ke optionalDependencies agar tidak terhapus saat npm update: ${protectedList.join(', ')}\n`);
          }
          const needRestart = !engineAvailable;
          appendNpmOutput(
            needRestart
              ? '\n[SELESAI] Modul terpasang. Server restart otomatis untuk mengaktifkan WhatsApp...\n'
              : '\n[SELESAI] Modul whatsapp-web.js & qrcode-terminal sudah terpasang.\n',
          );
          finalize(
            'done',
            0,
            needRestart
              ? 'Modul WhatsApp berhasil dipasang! Server sedang restart otomatis...'
              : 'Modul whatsapp-web.js & qrcode-terminal sudah terpasang & terlindungi dari penghapusan.',
            needRestart,
          );
          return;
        }
        appendNpmOutput(`\n[GAGAL] ${cmdLabel} keluar dengan kode ${code}.\n`);
        finalize('error', code, `${cmdLabel} gagal (kode ${code ?? 'unknown'}).`);
      });
    } catch (err) {
      const errMsg = err instanceof Error ? err.message : String(err);
      appendNpmOutput(`\n[ERROR] ${errMsg}\n`);
      finalize('error', null, `Gagal menjalankan ${cmdLabel}: ${errMsg}`);
    }

    timeoutHandle = setTimeout(() => {
      try {
        activeChild?.kill('SIGTERM');
      } catch {
        // ignore
      }
      appendNpmOutput('\n[TIMEOUT] Pemasangan modul melebihi batas waktu 5 menit.\n');
      finalize('error', null, 'Proses pemasangan modul melebihi batas waktu (5 menit).');
    }, SETUP_TASK_TIMEOUT_MS);
  });

  app.post('/api/system/npm-update', (req, res) => {
    if (!isSameOriginRequest(req)) {
      res.status(403).json({
        ok: false,
        status: 'error',
        message: 'Permintaan lintas domain tidak diizinkan.',
      });
      return;
    }
    if (npmUpdateState.running) {
      res.status(409).json({
        ok: false,
        ...getMaintenanceSnapshot(),
        message: 'Proses maintenance server sedang berjalan...',
      });
      return;
    }

    npmUpdateState.running = true;
    npmUpdateState.task = 'update';
    npmUpdateState.status = 'running';
    npmUpdateState.message = 'Sedang mengupdate packet...';
    npmUpdateState.output = '$ npm update\n';
    npmUpdateState.startedAt = Date.now();
    npmUpdateState.finishedAt = null;
    npmUpdateState.exitCode = null;
    emitNpmUpdateStatus();
    console.log('\n[NPM UPDATE] Menjalankan: npm update');

    let settled = false;
    let timeoutHandle: ReturnType<typeof setTimeout> | null = null;
    let activeChild: ReturnType<typeof spawn> | null = null;

    const finalize = (status: 'done' | 'error', exitCode: number | null, message: string) => {
      if (settled) return;
      settled = true;
      if (timeoutHandle) {
        clearTimeout(timeoutHandle);
        timeoutHandle = null;
      }
      npmUpdateState.running = false;
      npmUpdateState.status = status;
      npmUpdateState.exitCode = exitCode;
      npmUpdateState.finishedAt = Date.now();
      npmUpdateState.message = message;
      console.log(`[NPM UPDATE] ${message}`);
      emitNpmUpdateStatus();
      res.json({
        ok: status === 'done',
        ...getMaintenanceSnapshot(),
      });
    };

    const prevRootVersions: Record<string, string> = {};
    const prevWaRoot = readInstalledPackageVersion(__dirname, 'whatsapp-web.js');
    const prevQrRoot = readInstalledPackageVersion(__dirname, 'qrcode-terminal');
    if (prevWaRoot) prevRootVersions['whatsapp-web.js'] = prevWaRoot;
    if (prevQrRoot) prevRootVersions['qrcode-terminal'] = prevQrRoot;

    const hadWaBefore = isPkgResolvableGlobally('whatsapp-web.js');
    const hadQrTermBefore = isPkgResolvableGlobally('qrcode-terminal');
    const waInStandaloneOnly =
      !prevWaRoot && isPackageHealthyOnDisk(STANDALONE_DIR, 'whatsapp-web.js');

    // Daftarkan modul lokal yang sudah terpasang ke optionalDependencies SEBELUM npm update
    // agar npm tidak menghapus (prune) whatsapp-web.js & qrcode-terminal dari node_modules!
    if (Object.keys(prevRootVersions).length > 0) {
      const protectedEntries = syncEnginePackagesIntoOptionalDeps(__dirname, prevRootVersions);
      if (protectedEntries.length > 0) {
        appendNpmOutput(
          `[PROTEKSI] Mendaftarkan paket engine ke optionalDependencies agar tidak terhapus saat npm update: ${protectedEntries.join(', ')}\n`,
        );
        emitNpmUpdateStatus();
      }
    }

    const baseNpmEnv = () => {
      const env = { ...process.env };
      if (findLocalBrowserExecutable()) {
        env.PUPPETEER_SKIP_DOWNLOAD = 'true';
      }
      return env;
    };

    const spawnNpm = (cwd: string, args: string[]) => {
      const cmdLabel = `npm ${args.join(' ')}`;
      return process.platform === 'win32'
        ? spawn(cmdLabel, [], {
            cwd,
            shell: true,
            env: baseNpmEnv(),
            stdio: ['ignore', 'pipe', 'pipe'],
          })
        : spawn('npm', args, {
            cwd,
            shell: false,
            env: baseNpmEnv(),
            stdio: ['ignore', 'pipe', 'pipe'],
          });
    };

    const runStandaloneUpdateIfInstalled = (
      usedLegacy: boolean,
      needsRestart: boolean,
    ) => {
      if (settled) return;
      const standaloneNodeModules = path.join(STANDALONE_DIR, 'node_modules');
      if (!fs.existsSync(path.join(STANDALONE_DIR, 'package.json')) || !fs.existsSync(standaloneNodeModules)) {
        const waNowOk = isPkgResolvableGlobally('whatsapp-web.js');
        if (!waNowOk && hadWaBefore) {
          finalize(
            'error',
            1,
            'Peringatan: whatsapp-web.js hilang setelah update dan gagal dipulihkan. Klik "npm install --no-save --legacy-peer-deps" untuk memulihkan.',
          );
          return;
        }
        appendNpmOutput('\n[SELESAI] Seluruh paket proyek & modul WhatsApp berhasil diperbarui tanpa ada yang dihapus.\n');
        finalize(
          'done',
          0,
          needsRestart
            ? 'Semua paket diperbarui & modul WhatsApp siap! Server sedang restart otomatis...'
            : usedLegacy
              ? 'Semua paket berhasil diperbarui (legacy peer deps) & modul WhatsApp tetap utuh.'
              : 'Semua paket berhasil diperbarui & modul WhatsApp tetap utuh.',
        );
        if (needsRestart) scheduleSelfRestart('Update paket selesai');
        return;
      }

      const args = ['update', '--legacy-peer-deps'];
      const cmdLabel = `npm ${args.join(' ')} (fixed-standalone)`;
      appendNpmOutput(`\n[UPDATE STANDALONE] Memperbarui paket folder fixed-standalone:\n$ cd fixed-standalone && npm update --legacy-peer-deps\n`);
      console.log(`[NPM UPDATE] Memperbarui paket fixed-standalone...`);
      npmUpdateState.message = 'Memperbarui paket fixed-standalone...';
      emitNpmUpdateStatus();

      try {
        const child = spawnNpm(STANDALONE_DIR, args);
        activeChild = child;

        child.stdout?.on('data', (chunk) => {
          const text = String(chunk || '');
          process.stdout.write(text);
          appendNpmOutput(text);
          emitNpmUpdateStatus();
        });
        child.stderr?.on('data', (chunk) => {
          const text = String(chunk || '');
          process.stderr.write(text);
          appendNpmOutput(text);
          emitNpmUpdateStatus();
        });
        child.on('error', (err) => {
          const errMsg = err instanceof Error ? err.message : String(err);
          appendNpmOutput(`\n[WARN] Standalone update error: ${errMsg}\n`);
          finalize('done', 0, 'Paket utama & whatsapp-web.js berhasil diperbarui.');
          if (needsRestart) scheduleSelfRestart('Update paket selesai');
        });
        child.on('close', (code) => {
          if (settled) return;
          if (code === 0) {
            appendNpmOutput('\n[SELESAI] Seluruh paket proyek, modul WhatsApp, dan standalone berhasil diperbarui.\n');
          } else {
            appendNpmOutput(`\n[INFO] ${cmdLabel} keluar dengan kode ${code}.\n`);
          }
          // Verifikasi akhir apakah whatsapp-web.js masih utuh (root maupun fixed-standalone)
          if (!isPackageHealthyOnDisk(STANDALONE_DIR, 'whatsapp-web.js') && waInStandaloneOnly) {
            appendNpmOutput('\n[AUTO-FIX] Memulihkan whatsapp-web.js di folder fixed-standalone...\n');
            const fixChild = spawnNpm(STANDALONE_DIR, ['install', '--legacy-peer-deps', 'whatsapp-web.js', 'qrcode-terminal']);
            activeChild = fixChild;
            fixChild.stdout?.on('data', (c) => { process.stdout.write(String(c)); appendNpmOutput(c); emitNpmUpdateStatus(); });
            fixChild.stderr?.on('data', (c) => { process.stderr.write(String(c)); appendNpmOutput(c); emitNpmUpdateStatus(); });
            fixChild.on('close', () => {
              if (settled) return;
              const okNow = isPkgResolvableGlobally('whatsapp-web.js');
              if (!okNow) {
                finalize('error', 1, 'Gagal menjaga whatsapp-web.js setelah update. Jalankan npm run setup.');
                return;
              }
              finalize(
                'done',
                0,
                needsRestart
                  ? 'Semua paket diperbarui & modul WhatsApp dipulihkan! Server sedang restart otomatis...'
                  : 'Semua paket proyek & whatsapp-web.js tetap utuh setelah update.',
              );
              if (needsRestart) scheduleSelfRestart('Update paket selesai');
            });
            return;
          }
          finalize(
            'done',
            0,
            needsRestart
              ? 'Semua paket diperbarui & modul WhatsApp aktif! Server sedang restart otomatis...'
              : 'Semua paket proyek & whatsapp-web.js berhasil diperbarui tanpa ada yang dihapus.',
          );
          if (needsRestart) scheduleSelfRestart('Update paket selesai');
        });
      } catch (err) {
        const errMsg = err instanceof Error ? err.message : String(err);
        appendNpmOutput(`\n[WARN] ${errMsg}\n`);
        finalize('done', 0, 'Paket utama & whatsapp-web.js berhasil diperbarui.');
        if (needsRestart) scheduleSelfRestart('Update paket selesai');
      }
    };

    const runEnsureAndUpdateEnginePackages = (
      usedLegacyForUpdate: boolean,
      attemptFallbackVersion = false,
    ) => {
      if (settled) return;
      const missingNow: string[] = [];
      if (!isPkgResolvableGlobally('whatsapp-web.js')) {
        const spec = attemptFallbackVersion && prevWaRoot ? `whatsapp-web.js@^${prevWaRoot}` : 'whatsapp-web.js';
        missingNow.push(spec);
      }
      if (!isPkgResolvableGlobally('qrcode-terminal')) {
        const spec = attemptFallbackVersion && prevQrRoot ? `qrcode-terminal@^${prevQrRoot}` : 'qrcode-terminal';
        missingNow.push(spec);
      }

      // Bila keduanya masih utuh dan sehat di disk, tidak perlu reinstall --force yang berisiko merusak!
      if (missingNow.length === 0) {
        const latestVerMap: Record<string, string> = {};
        const curWa = readInstalledPackageVersion(__dirname, 'whatsapp-web.js');
        const curQr = readInstalledPackageVersion(__dirname, 'qrcode-terminal');
        if (curWa) latestVerMap['whatsapp-web.js'] = curWa;
        if (curQr) latestVerMap['qrcode-terminal'] = curQr;
        if (Object.keys(latestVerMap).length > 0) {
          syncEnginePackagesIntoOptionalDeps(__dirname, latestVerMap);
        }
        appendNpmOutput('\n[OK] Modul whatsapp-web.js & qrcode-terminal tetap utuh dan tidak terhapus.\n');
        emitNpmUpdateStatus();
        const needRestart = !engineAvailable && isPkgResolvableGlobally('whatsapp-web.js');
        runStandaloneUpdateIfInstalled(usedLegacyForUpdate, needRestart);
        return;
      }

      // Hanya pasang yang benar-benar belum ada / hilang menggunakan --save-optional (TANPA --force!)
      // sehingga disimpan permanen di package.json dan tidak pernah terhapus lagi saat npm update.
      const args = ['install', '--save-optional', '--legacy-peer-deps', ...missingNow];
      const cmdLabel = `npm ${args.join(' ')}`;
      const notice = `\n[PROTEKSI ENGINE] Memulihkan & mengunci modul WhatsApp agar tidak hilang lagi:\n$ ${cmdLabel}\n`;
      appendNpmOutput(notice);
      console.log(`[NPM UPDATE] ${notice.trim()}`);
      npmUpdateState.message = 'Memulihkan & mengunci modul whatsapp-web.js...';
      emitNpmUpdateStatus();

      try {
        const child = spawnNpm(__dirname, args);
        activeChild = child;

        child.stdout?.on('data', (chunk) => {
          const text = String(chunk || '');
          process.stdout.write(text);
          appendNpmOutput(text);
          emitNpmUpdateStatus();
        });

        child.stderr?.on('data', (chunk) => {
          const text = String(chunk || '');
          process.stderr.write(text);
          appendNpmOutput(text);
          emitNpmUpdateStatus();
        });

        child.on('error', (err) => {
          const errMsg = err instanceof Error ? err.message : String(err);
          appendNpmOutput(`\n[ERROR] Gagal memulihkan modul WhatsApp: ${errMsg}\n`);
          finalize('error', null, `Paket utama terupdate, tetapi gagal memulihkan whatsapp-web.js: ${errMsg}`);
        });

        child.on('close', (code) => {
          if (settled) return;
          const waHealthyNow = isPkgResolvableGlobally('whatsapp-web.js');
          if (code === 0 && waHealthyNow) {
            const needRestart = !engineAvailable;
            runStandaloneUpdateIfInstalled(usedLegacyForUpdate, needRestart);
            return;
          }
          if (!attemptFallbackVersion && (prevWaRoot || prevQrRoot)) {
            appendNpmOutput('\n[AUTO-FIX] Mencoba memulihkan versi sebelumnya yang sebelumnya berjalan stabil...\n');
            runEnsureAndUpdateEnginePackages(usedLegacyForUpdate, true);
            return;
          }
          if (waHealthyNow && !hadQrTermBefore) {
            runStandaloneUpdateIfInstalled(usedLegacyForUpdate, !engineAvailable);
            return;
          }
          appendNpmOutput(`\n[GAGAL] Pemulihan modul WhatsApp keluar dengan kode ${code}.\n`);
          finalize(
            'error',
            code,
            `Paket terupdate, tetapi gagal memulihkan whatsapp-web.js (kode ${code ?? 'unknown'}). Jalankan: npm run setup`,
          );
        });
      } catch (err) {
        const errMsg = err instanceof Error ? err.message : String(err);
        appendNpmOutput(`\n[ERROR] ${errMsg}\n`);
        finalize('error', null, `Gagal memulihkan whatsapp-web.js: ${errMsg}`);
      }
    };

    const runNpmAttempt = (legacyPeerDeps: boolean) => {
      if (settled) return;
      const args = legacyPeerDeps ? ['update', '--legacy-peer-deps'] : ['update'];
      const cmdLabel = `npm ${args.join(' ')}`;
      let attemptOutput = '';
      if (legacyPeerDeps) {
        const notice = '\n[AUTO-FIX] Konflik peer dependency (ERESOLVE) terdeteksi. Menjalankan ulang otomatis:\n$ npm update --legacy-peer-deps\n';
        appendNpmOutput(notice);
        console.log('[NPM UPDATE] Konflik ERESOLVE terdeteksi. Menjalankan ulang: npm update --legacy-peer-deps');
        npmUpdateState.message = 'Mengatasi konflik dependensi... Sedang mengupdate semua paket...';
        emitNpmUpdateStatus();
      }

      try {
        const child = spawnNpm(__dirname, args);
        activeChild = child;

        child.stdout?.on('data', (chunk) => {
          const text = String(chunk || '');
          attemptOutput += text;
          process.stdout.write(text);
          appendNpmOutput(text);
          emitNpmUpdateStatus();
        });

        child.stderr?.on('data', (chunk) => {
          const text = String(chunk || '');
          attemptOutput += text;
          process.stderr.write(text);
          appendNpmOutput(text);
          emitNpmUpdateStatus();
        });

        child.on('error', (err) => {
          const errMsg = err instanceof Error ? err.message : String(err);
          appendNpmOutput(`\n[ERROR] ${errMsg}\n`);
          finalize('error', null, `Gagal menjalankan npm update: ${errMsg}`);
        });

        child.on('close', (code) => {
          if (settled) return;
          if (code === 0) {
            runEnsureAndUpdateEnginePackages(legacyPeerDeps, false);
            return;
          }

          const hasEresolve =
            !legacyPeerDeps &&
            /ERESOLVE|unable to resolve dependency tree|conflicting peer dependency/i.test(
              attemptOutput,
            );
          if (hasEresolve) {
            runNpmAttempt(true);
            return;
          }

          appendNpmOutput(`\n[GAGAL] ${cmdLabel} selesai dengan kode keluar ${code}.\n`);
          finalize('error', code, `${cmdLabel} gagal (kode ${code ?? 'unknown'}).`);
        });
      } catch (err) {
        const errMsg = err instanceof Error ? err.message : String(err);
        appendNpmOutput(`\n[ERROR] ${errMsg}\n`);
        finalize('error', null, `Gagal menjalankan npm update: ${errMsg}`);
      }
    };

    timeoutHandle = setTimeout(() => {
      try {
        activeChild?.kill('SIGTERM');
      } catch {
        // ignore
      }
      appendNpmOutput('\n[TIMEOUT] npm update melebihi batas waktu 5 menit.\n');
      finalize('error', null, 'Proses npm update melebihi batas waktu (5 menit).');
    }, NPM_UPDATE_TIMEOUT_MS);

    runNpmAttempt(false);
  });

  app.post('/api/system/npm-build', (req, res) => {
    if (!isSameOriginRequest(req)) {
      res.status(403).json({
        ok: false,
        status: 'error',
        message: 'Permintaan lintas domain tidak diizinkan.',
      });
      return;
    }
    if (npmUpdateState.running) {
      res.status(409).json({
        ok: false,
        ...getMaintenanceSnapshot(),
        message: 'Proses maintenance server sedang berjalan...',
      });
      return;
    }

    const pkgPath = path.join(__dirname, 'package.json');
    let hasBuildScript = false;
    try {
      const pkg = JSON.parse(fs.readFileSync(pkgPath, 'utf-8')) as { scripts?: Record<string, string> };
      hasBuildScript = Boolean(pkg?.scripts?.build);
    } catch {
      hasBuildScript = false;
    }
    if (!hasBuildScript) {
      res.status(400).json({
        ok: false,
        ...getMaintenanceSnapshot(),
        task: 'build',
        status: 'error',
        message: 'Script "build" tidak ditemukan di package.json proyek.',
      });
      return;
    }

    npmUpdateState.running = true;
    npmUpdateState.task = 'build';
    npmUpdateState.status = 'running';
    npmUpdateState.message = 'Menjalankan npm run build...';
    npmUpdateState.output = '$ npm run build\n';
    npmUpdateState.startedAt = Date.now();
    npmUpdateState.finishedAt = null;
    npmUpdateState.exitCode = null;
    emitNpmUpdateStatus();
    console.log('\n[NPM BUILD] Menjalankan: npm run build');

    let settled = false;
    let timeoutHandle: ReturnType<typeof setTimeout> | null = null;
    let activeChild: ReturnType<typeof spawn> | null = null;

    const finalize = (status: 'done' | 'error', exitCode: number | null, message: string) => {
      if (settled) return;
      settled = true;
      if (timeoutHandle) {
        clearTimeout(timeoutHandle);
        timeoutHandle = null;
      }
      npmUpdateState.running = false;
      npmUpdateState.task = 'build';
      npmUpdateState.status = status;
      npmUpdateState.exitCode = exitCode;
      npmUpdateState.finishedAt = Date.now();
      npmUpdateState.message = message;
      console.log(`[NPM BUILD] ${message}`);
      emitNpmUpdateStatus();
      res.json({
        ok: status === 'done',
        ...getMaintenanceSnapshot(),
      });
    };

    try {
      const isWin = process.platform === 'win32';
      const child = isWin
        ? spawn('npm run build', [], {
            cwd: __dirname,
            shell: true,
            env: { ...process.env, NPM_CONFIG_YES: 'true' },
            stdio: ['ignore', 'pipe', 'pipe'],
          })
        : spawn('npm', ['run', 'build'], {
            cwd: __dirname,
            shell: false,
            env: { ...process.env, NPM_CONFIG_YES: 'true' },
            stdio: ['ignore', 'pipe', 'pipe'],
          });
      activeChild = child;

      child.stdout?.on('data', (chunk: Buffer | string) => {
        const text = String(chunk || '');
        process.stdout.write(text);
        appendNpmOutput(text);
        emitNpmUpdateStatus();
      });

      child.stderr?.on('data', (chunk: Buffer | string) => {
        const text = String(chunk || '');
        process.stderr.write(text);
        appendNpmOutput(text);
        emitNpmUpdateStatus();
      });

      child.on('error', (err: Error) => {
        const errMsg = err instanceof Error ? err.message : String(err);
        appendNpmOutput(`\n[ERROR] ${errMsg}\n`);
        finalize('error', null, `Gagal menjalankan npm run build: ${errMsg}`);
      });

      child.on('close', (code: number | null) => {
        if (settled) return;
        if (code === 0) {
          appendNpmOutput('\n[SELESAI] npm run build berhasil diselesaikan.\n');
          finalize('done', 0, 'npm run build berhasil diselesaikan.');
        } else {
          appendNpmOutput(`\n[GAGAL] npm run build selesai dengan kode keluar ${code}.\n`);
          finalize('error', code, `npm run build gagal (kode ${code ?? 'unknown'}).`);
        }
      });
    } catch (err) {
      const errMsg = err instanceof Error ? err.message : String(err);
      appendNpmOutput(`\n[ERROR] ${errMsg}\n`);
      finalize('error', null, `Gagal menjalankan npm run build: ${errMsg}`);
    }

    timeoutHandle = setTimeout(() => {
      try {
        activeChild?.kill('SIGTERM');
      } catch {
        // ignore
      }
      appendNpmOutput('\n[TIMEOUT] npm run build melebihi batas waktu 5 menit.\n');
      finalize('error', null, 'Proses npm run build melebihi batas waktu (5 menit).');
    }, NPM_UPDATE_TIMEOUT_MS);
  });

  const GITHUB_REPO_URL = 'https://github.com/donny2806/Whatsapp-tool.git';
  const GITHUB_ALLOWED_ARCHIVE_HOSTS = new Set(['github.com', 'codeload.github.com']);
  const GITHUB_ARCHIVE_MAX_BYTES = 100 * 1024 * 1024;
  const GIT_UPDATE_PROTECTED_NAMES = new Set([
    '.git',
    '.env',
    '.env.local',
    '.env.production',
    'node_modules',
    '.wwebjs_auth',
    '.wwebjs_cache',
    'sessions',
    'data',
    'dist',
  ]);

  function canRunBinary(bin: string, args: string[] = ['--version']): boolean {
    try {
      execFileSync(bin, args, { stdio: 'ignore', timeout: 5000 });
      return true;
    } catch {
      return false;
    }
  }

  function resolveGitBinary(): string | null {
    if (canRunBinary('git', ['--version'])) return 'git';
    const candidates: string[] =
      process.platform === 'win32'
        ? [
            'C:\\Program Files\\Git\\cmd\\git.exe',
            'C:\\Program Files\\Git\\bin\\git.exe',
            'C:\\Program Files (x86)\\Git\\cmd\\git.exe',
            process.env.LOCALAPPDATA ? path.join(process.env.LOCALAPPDATA, 'Programs', 'Git', 'cmd', 'git.exe') : '',
            process.env.USERPROFILE ? path.join(process.env.USERPROFILE, 'scoop', 'apps', 'git', 'current', 'cmd', 'git.exe') : '',
          ]
        : ['/opt/homebrew/bin/git', '/usr/local/bin/git', '/usr/bin/git'];
    for (const candidate of candidates) {
      if (candidate && fs.existsSync(candidate) && canRunBinary(candidate, ['--version'])) {
        return candidate;
      }
    }
    return null;
  }

  function copyUpdatedRepoFiles(srcDir: string, destDir: string, relBase = ''): number {
    let copied = 0;
    const resolvedDestRoot = path.resolve(destDir);
    const entries = fs.readdirSync(srcDir, { withFileTypes: true });
    for (const entry of entries) {
      const name = entry.name;
      if (!relBase && (GIT_UPDATE_PROTECTED_NAMES.has(name) || name.startsWith('.env'))) continue;
      if (name === '.git' || name === 'node_modules' || name === '.wwebjs_auth' || name === '.wwebjs_cache') continue;
      const srcPath = path.join(srcDir, name);
      const destPath = path.resolve(destDir, name);
      const rel = relBase ? `${relBase}/${name}` : name;
      if (!destPath.startsWith(resolvedDestRoot + path.sep)) continue;
      if (entry.isDirectory()) {
        fs.mkdirSync(destPath, { recursive: true });
        copied += copyUpdatedRepoFiles(srcPath, destPath, rel);
      } else if (entry.isFile()) {
        fs.copyFileSync(srcPath, destPath);
        if (name.endsWith('.sh') || name.endsWith('.command')) {
          try {
            fs.chmodSync(destPath, 0o755);
          } catch {
            // ignore chmod errors on Windows
          }
        }
        copied += 1;
      }
    }
    return copied;
  }

  async function downloadGithubArchiveFile(initialUrl: string, destFile: string): Promise<void> {
    let currentUrl = initialUrl;
    for (let redirects = 0; redirects < 6; redirects += 1) {
      const parsed = new URL(currentUrl);
      if (parsed.protocol !== 'https:' || !GITHUB_ALLOWED_ARCHIVE_HOSTS.has(parsed.hostname.toLowerCase())) {
        throw new Error(`URL unduhan tidak diizinkan: ${parsed.origin}`);
      }
      const controller = new AbortController();
      const timer = setTimeout(() => controller.abort(), 90000);
      let resp: Response;
      try {
        resp = await fetch(currentUrl, {
          redirect: 'manual',
          signal: controller.signal,
          headers: { 'User-Agent': 'WANTAP-Updater/1.0' },
        });
      } finally {
        clearTimeout(timer);
      }
      if (resp.status >= 300 && resp.status < 400) {
        const location = resp.headers.get('location');
        if (!location) throw new Error(`Redirect tanpa lokasi dari ${parsed.hostname}`);
        currentUrl = new URL(location, currentUrl).toString();
        continue;
      }
      if (!resp.ok) {
        throw new Error(`HTTP ${resp.status} saat mengunduh arsip dari GitHub.`);
      }
      const contentLen = Number(resp.headers.get('content-length') || 0);
      if (contentLen > GITHUB_ARCHIVE_MAX_BYTES) {
        throw new Error('Ukuran arsip GitHub melebihi batas aman (100 MB).');
      }
      const buf = Buffer.from(await resp.arrayBuffer());
      if (buf.length > GITHUB_ARCHIVE_MAX_BYTES) {
        throw new Error('Ukuran arsip GitHub melebihi batas aman (100 MB).');
      }
      fs.writeFileSync(destFile, buf);
      return;
    }
    throw new Error('Terlalu banyak redirect saat mengunduh arsip GitHub.');
  }

  function findExtractedRepoRoot(extractDir: string): string {
    const resolvedExtract = path.resolve(extractDir);
    if (fs.existsSync(path.join(resolvedExtract, 'package.json'))) return resolvedExtract;
    const entries = fs.readdirSync(resolvedExtract, { withFileTypes: true });
    for (const entry of entries) {
      if (!entry.isDirectory()) continue;
      const candidate = path.resolve(resolvedExtract, entry.name);
      if (!candidate.startsWith(resolvedExtract + path.sep)) continue;
      if (fs.existsSync(path.join(candidate, 'package.json'))) return candidate;
    }
    throw new Error('Isi arsip GitHub tidak valid (package.json tidak ditemukan).');
  }

  app.post('/api/system/git-update', (req, res) => {
    if (!isSameOriginRequest(req)) {
      res.status(403).json({
        ok: false,
        status: 'error',
        message: 'Permintaan lintas domain tidak diizinkan.',
      });
      return;
    }
    if (npmUpdateState.running) {
      res.status(409).json({
        ok: false,
        ...getMaintenanceSnapshot(),
        message: 'Proses maintenance server sedang berjalan...',
      });
      return;
    }

    npmUpdateState.running = true;
    npmUpdateState.task = 'git_update';
    npmUpdateState.status = 'running';
    npmUpdateState.message = 'Memeriksa Git & mengunduh pembaruan terbaru dari GitHub...';
    npmUpdateState.output = `$ git update -> ${GITHUB_REPO_URL}\n`;
    npmUpdateState.startedAt = Date.now();
    npmUpdateState.finishedAt = null;
    npmUpdateState.exitCode = null;
    emitNpmUpdateStatus();
    console.log(`\n[GIT UPDATE] Memperbarui dari ${GITHUB_REPO_URL}`);

    let settled = false;
    let activeChild: ReturnType<typeof spawn> | null = null;
    const timeoutHandle = setTimeout(() => {
      try {
        activeChild?.kill('SIGTERM');
      } catch {
        // ignore
      }
      appendNpmOutput('\n[TIMEOUT] Update versi dari GitHub melebihi batas waktu 5 menit.\n');
      finalize('error', null, 'Update versi dari GitHub melebihi batas waktu (5 menit).');
    }, NPM_UPDATE_TIMEOUT_MS);

    const finalize = (status: 'done' | 'error', exitCode: number | null, message: string) => {
      if (settled) return;
      settled = true;
      clearTimeout(timeoutHandle);
      npmUpdateState.running = false;
      npmUpdateState.task = 'git_update';
      npmUpdateState.status = status;
      npmUpdateState.exitCode = exitCode;
      npmUpdateState.finishedAt = Date.now();
      npmUpdateState.message = message;
      console.log(`[GIT UPDATE] ${message}`);
      emitNpmUpdateStatus();
      res.json({
        ok: status === 'done',
        ...getMaintenanceSnapshot(),
      });
    };

    const runToolCmd = (
      bin: string,
      cwd: string,
      args: string[],
      extraEnv: Record<string, string> = {},
    ): Promise<{ code: number; stdout: string; stderr: string }> =>
      new Promise((resolve, reject) => {
        try {
          const child = spawn(bin, args, {
            cwd,
            shell: false,
            env: { ...process.env, GIT_TERMINAL_PROMPT: '0', ...extraEnv },
            stdio: ['ignore', 'pipe', 'pipe'],
          });
          activeChild = child;
          let stdout = '';
          let stderr = '';
          child.stdout?.on('data', (chunk: Buffer | string) => {
            const text = String(chunk || '');
            stdout += text;
            appendNpmOutput(text);
            emitNpmUpdateStatus();
          });
          child.stderr?.on('data', (chunk: Buffer | string) => {
            const text = String(chunk || '');
            stderr += text;
            appendNpmOutput(text);
            emitNpmUpdateStatus();
          });
          child.on('error', (err: Error) => {
            activeChild = null;
            reject(err);
          });
          child.on('close', (code: number | null) => {
            activeChild = null;
            resolve({ code: code ?? 1, stdout, stderr });
          });
        } catch (err) {
          reject(err);
        }
      });

    const installGitForCurrentOs = async (): Promise<string | null> => {
      const platform = process.platform;
      appendNpmOutput(`[INFO] Git belum terdeteksi di sistem (${platform}). Mencoba memasang Git otomatis...\n`);
      emitNpmUpdateStatus();

      try {
        if (platform === 'win32') {
          if (canRunBinary('winget', ['--version'])) {
            appendNpmOutput('[INFO] Menjalankan instalasi Git via winget...\n');
            await runToolCmd('winget', __dirname, [
              'install',
              '--id',
              'Git.Git',
              '-e',
              '--source',
              'winget',
              '--accept-package-agreements',
              '--accept-source-agreements',
              '--silent',
            ]).catch(() => ({ code: 1, stdout: '', stderr: '' }));
            const found = resolveGitBinary();
            if (found) return found;
          }
          if (canRunBinary('choco', ['--version'])) {
            appendNpmOutput('[INFO] Menjalankan instalasi Git via Chocolatey...\n');
            await runToolCmd('choco', __dirname, ['install', 'git', '-y']).catch(() => ({ code: 1, stdout: '', stderr: '' }));
            const found = resolveGitBinary();
            if (found) return found;
          }
          if (canRunBinary('scoop', ['--version'])) {
            appendNpmOutput('[INFO] Menjalankan instalasi Git via Scoop...\n');
            await runToolCmd('scoop', __dirname, ['install', 'git']).catch(() => ({ code: 1, stdout: '', stderr: '' }));
            const found = resolveGitBinary();
            if (found) return found;
          }
          return null;
        }

        if (platform === 'darwin') {
          const brewCandidates = ['/opt/homebrew/bin/brew', '/usr/local/bin/brew', 'brew'];
          const brewBin = brewCandidates.find((b) => (b.startsWith('/') ? fs.existsSync(b) && canRunBinary(b) : canRunBinary(b)));
          if (brewBin) {
            appendNpmOutput('[INFO] Menjalankan instalasi Git via Homebrew...\n');
            await runToolCmd(brewBin, __dirname, ['install', 'git'], { HOMEBREW_NO_AUTO_UPDATE: '1' }).catch(() => ({
              code: 1,
              stdout: '',
              stderr: '',
            }));
            return resolveGitBinary();
          }
          return null;
        }

        if (platform === 'linux') {
          const isRoot = typeof process.getuid === 'function' && process.getuid() === 0;
          const canSudo = !isRoot && canRunBinary('sudo', ['-n', 'true']);
          if (!isRoot && !canSudo) {
            appendNpmOutput('[INFO] Hak akses root/sudo tanpa password tidak tersedia untuk memasang Git.\n');
            return null;
          }
          const runPkg = (cmd: string, args: string[], env: Record<string, string> = {}) =>
            isRoot ? runToolCmd(cmd, __dirname, args, env) : runToolCmd('sudo', __dirname, ['-n', cmd, ...args], env);

          if (canRunBinary('apt-get', ['--version'])) {
            appendNpmOutput('[INFO] Menjalankan instalasi Git via apt-get...\n');
            await runPkg('apt-get', ['update'], { DEBIAN_FRONTEND: 'noninteractive' }).catch(() => ({ code: 1, stdout: '', stderr: '' }));
            await runPkg('apt-get', ['install', '-y', 'git'], { DEBIAN_FRONTEND: 'noninteractive' }).catch(() => ({
              code: 1,
              stdout: '',
              stderr: '',
            }));
          } else if (canRunBinary('dnf', ['--version'])) {
            appendNpmOutput('[INFO] Menjalankan instalasi Git via dnf...\n');
            await runPkg('dnf', ['install', '-y', 'git']).catch(() => ({ code: 1, stdout: '', stderr: '' }));
          } else if (canRunBinary('yum', ['--version'])) {
            appendNpmOutput('[INFO] Menjalankan instalasi Git via yum...\n');
            await runPkg('yum', ['install', '-y', 'git']).catch(() => ({ code: 1, stdout: '', stderr: '' }));
          } else if (canRunBinary('apk', ['--version'])) {
            appendNpmOutput('[INFO] Menjalankan instalasi Git via apk...\n');
            await runPkg('apk', ['add', '--no-cache', 'git']).catch(() => ({ code: 1, stdout: '', stderr: '' }));
          } else if (canRunBinary('pacman', ['--version'])) {
            appendNpmOutput('[INFO] Menjalankan instalasi Git via pacman...\n');
            await runPkg('pacman', ['-Sy', '--noconfirm', 'git']).catch(() => ({ code: 1, stdout: '', stderr: '' }));
          } else if (canRunBinary('zypper', ['--version'])) {
            appendNpmOutput('[INFO] Menjalankan instalasi Git via zypper...\n');
            await runPkg('zypper', ['--non-interactive', 'install', 'git']).catch(() => ({ code: 1, stdout: '', stderr: '' }));
          }
          return resolveGitBinary();
        }
      } catch (err) {
        const msg = err instanceof Error ? err.message : String(err);
        appendNpmOutput(`[INFO] Instalasi Git otomatis belum berhasil: ${msg}\n`);
      }
      return null;
    };

    const downloadAndApplyGithubArchive = async (tempDir: string): Promise<{ copied: number; branch: string }> => {
      const extractDir = path.join(tempDir, 'extracted');
      fs.mkdirSync(extractDir, { recursive: true });
      const branches = ['main', 'master'];
      let lastErr: Error | null = null;

      for (const branch of branches) {
        const zipUrl = `https://codeload.github.com/donny2806/Whatsapp-tool/zip/refs/heads/${branch}`;
        const zipFile = path.join(tempDir, `update-${branch}.zip`);
        try {
          appendNpmOutput(`[INFO] Mengunduh arsip HTTPS GitHub (branch: ${branch})...\n`);
          emitNpmUpdateStatus();
          await downloadGithubArchiveFile(zipUrl, zipFile);

          let extracted = false;
          if (process.platform === 'win32') {
            const psExtract = await runToolCmd(
              'powershell',
              tempDir,
              [
                '-NoProfile',
                '-NonInteractive',
                '-Command',
                'Expand-Archive -LiteralPath $env:WANTAP_ZIP -DestinationPath $env:WANTAP_DEST -Force',
              ],
              { WANTAP_ZIP: zipFile, WANTAP_DEST: extractDir },
            ).catch(() => ({ code: 1, stdout: '', stderr: '' }));
            extracted = psExtract.code === 0;
          } else {
            if (canRunBinary('python3', ['--version'])) {
              const pyScript = [
                'import os, sys, zipfile',
                'zp, dest = sys.argv[1], os.path.realpath(sys.argv[2])',
                'with zipfile.ZipFile(zp, "r") as z:',
                '  for m in z.infolist():',
                '    target = os.path.realpath(os.path.join(dest, m.filename))',
                '    if not (target == dest or target.startswith(dest + os.sep)):',
                '      raise RuntimeError("Zip path escape blocked: " + m.filename)',
                '    if m.is_dir():',
                '      os.makedirs(target, exist_ok=True)',
                '    elif (m.external_attr >> 28) != 0xA:',
                '      os.makedirs(os.path.dirname(target), exist_ok=True)',
                '      with z.open(m) as src, open(target, "wb") as out:',
                '        out.write(src.read())',
              ].join('\n');
              const pyRes = await runToolCmd('python3', tempDir, ['-c', pyScript, zipFile, extractDir]).catch(() => ({
                code: 1,
                stdout: '',
                stderr: '',
              }));
              extracted = pyRes.code === 0;
            }
            if (!extracted && canRunBinary('unzip', ['-v'])) {
              const unzipRes = await runToolCmd('unzip', tempDir, ['-oq', zipFile, '-d', extractDir]).catch(() => ({
                code: 1,
                stdout: '',
                stderr: '',
              }));
              extracted = unzipRes.code === 0;
            }
            if (!extracted) {
              const tarUrl = `https://codeload.github.com/donny2806/Whatsapp-tool/tar.gz/refs/heads/${branch}`;
              const tarFile = path.join(tempDir, `update-${branch}.tar.gz`);
              await downloadGithubArchiveFile(tarUrl, tarFile);
              const tarRes = await runToolCmd('tar', tempDir, ['-xzf', tarFile, '-C', extractDir]).catch(() => ({
                code: 1,
                stdout: '',
                stderr: '',
              }));
              extracted = tarRes.code === 0;
            }
          }

          if (!extracted) {
            throw new Error('Tidak ada utilitas ekstraksi arsip (Expand-Archive/python3/unzip/tar) yang berhasil.');
          }
          const repoRoot = findExtractedRepoRoot(extractDir);
          const copied = copyUpdatedRepoFiles(repoRoot, __dirname);
          return { copied, branch };
        } catch (err) {
          lastErr = err instanceof Error ? err : new Error(String(err));
          appendNpmOutput(`[INFO] Percobaan branch "${branch}" belum berhasil: ${lastErr.message}\n`);
        }
      }
      throw lastErr || new Error('Gagal mengunduh arsip dari GitHub.');
    };

    (async () => {
      const hasGitDir = fs.existsSync(path.join(__dirname, '.git'));
      const tempDir = fs.mkdtempSync(path.join(os.tmpdir(), 'wantap-git-'));
      try {
        let gitBin = resolveGitBinary();
        if (!gitBin) {
          gitBin = await installGitForCurrentOs();
          if (gitBin) {
            appendNpmOutput(`[OK] Git berhasil terpasang otomatis (${gitBin}).\n`);
            emitNpmUpdateStatus();
          } else {
            appendNpmOutput('[INFO] Git tidak dapat dipasang otomatis. Beralih ke unduhan arsip HTTPS langsung dari GitHub...\n');
            emitNpmUpdateStatus();
            const { copied, branch } = await downloadAndApplyGithubArchive(tempDir);
            appendNpmOutput(`\n[OK] ${copied} file proyek berhasil diperbarui dari arsip GitHub (${branch}). Data sesi & .env tetap aman.\n`);
            finalize('done', 0, `Berhasil memperbarui ${copied} file dari GitHub (${branch}) tanpa perlu Git.`);
            return;
          }
        }

        const runGitCmd = (cwd: string, args: string[]) => runToolCmd(gitBin!, cwd, args);

        if (hasGitDir) {
          appendNpmOutput('[INFO] Repositori Git terdeteksi. Memeriksa pembaruan terbaru...\n');
          emitNpmUpdateStatus();
          const remoteCheck = await runGitCmd(__dirname, ['remote', 'get-url', 'origin']).catch(() => ({ code: 1, stdout: '', stderr: '' }));
          if (remoteCheck.code !== 0) {
            await runGitCmd(__dirname, ['remote', 'add', 'origin', GITHUB_REPO_URL]);
          } else if (!remoteCheck.stdout.trim().includes('donny2806/Whatsapp-tool')) {
            await runGitCmd(__dirname, ['remote', 'set-url', 'origin', GITHUB_REPO_URL]);
          }

          const fetchRes = await runGitCmd(__dirname, ['fetch', 'origin', '--prune']).catch((err: unknown) => {
            const msg = err instanceof Error ? err.message : String(err);
            return { code: 1, stdout: '', stderr: msg };
          });
          if (fetchRes.code !== 0) {
            appendNpmOutput('\n[INFO] git fetch gagal. Mencoba fallback arsip HTTPS GitHub...\n');
            const { copied, branch } = await downloadAndApplyGithubArchive(tempDir);
            appendNpmOutput(`\n[OK] ${copied} file proyek berhasil diperbarui dari arsip GitHub (${branch}).\n`);
            finalize('done', 0, `Berhasil memperbarui ${copied} file dari GitHub (${branch}).`);
            return;
          }

          let targetBranch = 'main';
          const mainCheck = await runGitCmd(__dirname, ['rev-parse', '--verify', 'origin/main']);
          if (mainCheck.code !== 0) {
            const masterCheck = await runGitCmd(__dirname, ['rev-parse', '--verify', 'origin/master']);
            if (masterCheck.code === 0) targetBranch = 'master';
          }

          const pullRes = await runGitCmd(__dirname, ['pull', '--ff-only', 'origin', targetBranch]);
          if (pullRes.code !== 0) {
            appendNpmOutput('\n[INFO] Ada perubahan lokal. Mencoba unduh bersih tanpa menyentuh file sesi/.env...\n');
            const cloneRes = await runGitCmd(tempDir, ['clone', '--depth', '1', GITHUB_REPO_URL, 'repo']);
            if (cloneRes.code !== 0) {
              const { copied, branch } = await downloadAndApplyGithubArchive(tempDir);
              appendNpmOutput(`\n[OK] ${copied} file terbaru berhasil disalin dari arsip GitHub (${branch}).\n`);
              finalize('done', 0, `Berhasil memperbarui ${copied} file dari GitHub (${branch}).`);
              return;
            }
            const copied = copyUpdatedRepoFiles(path.join(tempDir, 'repo'), __dirname);
            appendNpmOutput(`\n[OK] ${copied} file terbaru berhasil disalin (file sesi & .env tetap aman).\n`);
          }
          const logRes = await runGitCmd(__dirname, ['log', '-1', '--oneline']).catch(() => ({ code: 1, stdout: '', stderr: '' }));
          const latestCommit = logRes.stdout.trim();
          finalize(
            'done',
            0,
            latestCommit
              ? `Versi terbaru berhasil diperbarui (${latestCommit}). Jalankan npm run build / restart bila perlu.`
              : 'Versi terbaru dari GitHub berhasil diperbarui.',
          );
          return;
        }

        appendNpmOutput('[INFO] Folder bukan repositori .git. Mengunduh versi terbaru dari GitHub ke folder sementara...\n');
        emitNpmUpdateStatus();
        const cloneRes = await runGitCmd(tempDir, ['clone', '--depth', '1', GITHUB_REPO_URL, 'repo']).catch((err: unknown) => {
          const msg = err instanceof Error ? err.message : String(err);
          return { code: 1, stdout: '', stderr: msg };
        });
        if (cloneRes.code !== 0) {
          appendNpmOutput('\n[INFO] git clone gagal. Mencoba fallback arsip HTTPS GitHub...\n');
          const { copied, branch } = await downloadAndApplyGithubArchive(tempDir);
          appendNpmOutput(`\n[OK] ${copied} file proyek berhasil diperbarui dari arsip GitHub (${branch}).\n`);
          finalize('done', 0, `Berhasil memperbarui ${copied} file dari GitHub (${branch}).`);
          return;
        }
        const repoDir = path.join(tempDir, 'repo');
        const copied = copyUpdatedRepoFiles(repoDir, __dirname);
        const logRes = await runGitCmd(repoDir, ['log', '-1', '--oneline']).catch(() => ({ code: 1, stdout: '', stderr: '' }));
        const latestCommit = logRes.stdout.trim();
        appendNpmOutput(`\n[OK] ${copied} file proyek berhasil diperbarui (data sesi, .env, & node_modules tetap aman).\n`);
        finalize(
          'done',
          0,
          latestCommit
            ? `Berhasil memperbarui ${copied} file ke versi terbaru (${latestCommit}).`
            : `Berhasil memperbarui ${copied} file dari GitHub.`,
        );
      } catch (err) {
        const msg = err instanceof Error ? err.message : String(err);
        appendNpmOutput(`\n[ERROR] ${msg}\n`);
        finalize('error', null, `Gagal memperbarui dari GitHub: ${msg}`);
      } finally {
        try {
          fs.rmSync(tempDir, { recursive: true, force: true });
        } catch {
          // ignore cleanup error
        }
      }
    })();
  });

  app.get('/get-qr', (_req, res) => {
    if (!engineAvailable) {
      res.json({
        status: 'engine_unavailable',
        engineAvailable: false,
        qrCodeUrl: null,
        message: ENGINE_UNAVAILABLE_MSG,
      });
      return;
    }
    if (isClientReady) {
      res.json({
        status: 'ready',
        engineAvailable: true,
        qrCodeUrl: null,
        message: 'WhatsApp client terhubung dan siap.',
      });
      return;
    }
    if (connectionState === 'qr' && latestQrDataUrl) {
      res.json({
        status: 'qr',
        engineAvailable: true,
        qrCodeUrl: latestQrDataUrl,
        message: 'Silakan pindai QR Code menggunakan aplikasi WhatsApp.',
      });
      return;
    }
    res.json({
      status: connectionState,
      engineAvailable: true,
      qrCodeUrl: null,
      message:
        connectionState === 'initializing'
          ? 'Sedang menyiapkan klien WhatsApp...'
          : 'Koneksi terputus, menunggu inisialisasi ulang.',
    });
  });

  app.post('/api/format-numbers', (req, res) => {
    const rawNumbers = req.body?.numbers;
    if (!Array.isArray(rawNumbers)) {
      res.status(400).json({ error: 'Daftar nomor harus berupa array.' });
      return;
    }
    const items = rawNumbers.slice(0, 50000).map((raw) => {
      const original = typeof raw === 'string' ? raw.trim() : String(raw ?? '').trim();
      const formatted = cleanAndFormatNumber(original);
      const valid = /^[0-9]{5,18}$/.test(formatted);
      return {
        original,
        formatted,
        waLink: valid ? `https://wa.me/${formatted}` : null,
        valid,
      };
    });
    res.json({
      total: items.length,
      validCount: items.filter((item) => item.valid).length,
      invalidCount: items.filter((item) => !item.valid).length,
      items,
    });
  });

  app.post('/check-whatsapp-numbers', (req, res) => {
    const socketId = req.body?.socketId;
    const numbers = req.body?.numbers;

    if (!engineAvailable) {
      if (typeof socketId === 'string') {
        const clientSocket = io.sockets.sockets.get(socketId);
        if (clientSocket) {
          clientSocket.emit('scan_error', {
            type: 'mass',
            message: ENGINE_UNAVAILABLE_MSG,
          });
        }
      }
      res.status(503).json({
        error: ENGINE_UNAVAILABLE_MSG,
        engineAvailable: false,
      });
      return;
    }

    const clientSocket = typeof socketId === 'string' ? io.sockets.sockets.get(socketId) : null;
    if (!clientSocket || !clientSocket.connected) {
      res.status(400).json({ error: 'ID Soket tidak valid atau koneksi terputus.' });
      return;
    }
    if (!client || !isClientReady) {
      clientSocket.emit('scan_error', {
        message: 'Klien WhatsApp belum siap. Pindai QR Code terlebih dahulu.',
        type: 'mass',
      });
      res.status(503).json({ error: 'Klien WhatsApp belum siap.' });
      return;
    }
    if (!Array.isArray(numbers) || numbers.length === 0) {
      clientSocket.emit('scan_error', {
        message: 'Daftar nomor telepon kosong atau tidak valid.',
        type: 'mass',
      });
      res.status(400).json({ error: 'Daftar nomor tidak valid.' });
      return;
    }
    // Bersihkan state scan basi bila pemilik sudah putus atau failover menggantung
    if (currentScan.isActive && (!getScanOwnerSocket() || (currentScan.waitingForFailover && Date.now() - currentScan.failoverSince > 15000))) {
      resetScanState();
    }
    if (currentScan.isActive) {
      clientSocket.emit('scan_error', {
        message: 'Pemindaian lain sedang berjalan. Harap tunggu atau batalkan terlebih dahulu.',
        type: currentScan.type,
      });
      res.status(409).json({ error: 'Pemindaian sedang berlangsung.' });
      return;
    }

    const sanitizedList = numbers
      .map((n) => (typeof n === 'string' ? n.trim() : String(n ?? '').trim()))
      .filter(Boolean);

    if (sanitizedList.length === 0) {
      res.status(400).json({ error: 'Tidak ada nomor valid di dalam file.' });
      return;
    }

    currentScan.isActive = true;
    currentScan.type = 'mass';
    currentScan.numbers = sanitizedList;
    currentScan.index = 0;
    currentScan.ownerSocketId = clientSocket.id;
    currentScan.isPaused = false;
    currentScan.cancelRequested = false;

    clientSocket.emit('mass_scan_started', {
      message: `Pemindaian massal dimulai (${sanitizedList.length} nomor).`,
      total: sanitizedList.length,
      type: 'mass',
    });

    runScanStep().catch((err: unknown) => {
      const msg = err instanceof Error ? err.message : String(err);
      console.error('Gagal memulai pemindaian massal:', msg);
      clientSocket.emit('scan_error', { message: msg, type: 'mass' });
      resetScanState();
    });

    res.json({ message: 'Pemindaian nomor WhatsApp dimulai.', total: sanitizedList.length });
  });

  app.get('/api/fixed-files', (_req, res) => {
    const files = Object.keys(ALLOWED_FILES).map((key) => {
      const resolved = path.resolve(STANDALONE_DIR, ALLOWED_FILES[key].filename);
      if (!resolved.startsWith(STANDALONE_DIR + path.sep) || !fs.existsSync(resolved)) {
        return { name: key, size: 0, available: false };
      }
      const stat = fs.statSync(resolved);
      return { name: key, size: stat.size, available: true };
    });
    res.json({ files });
  });

  app.get('/api/fixed-files/:name', (req, res) => {
    const requested = req.params.name;
    const entry = Object.prototype.hasOwnProperty.call(ALLOWED_FILES, requested)
      ? ALLOWED_FILES[requested]
      : null;
    if (!entry) {
      res.status(404).json({ error: 'File tidak ditemukan.' });
      return;
    }
    const resolved = path.resolve(STANDALONE_DIR, entry.filename);
    if (!resolved.startsWith(STANDALONE_DIR + path.sep) || !fs.existsSync(resolved)) {
      res.status(404).json({ error: 'File belum tersedia.' });
      return;
    }
    res.setHeader('Content-Type', entry.contentType);
    res.setHeader('X-Content-Type-Options', 'nosniff');
    if (req.query.download === '1') {
      res.setHeader('Content-Disposition', `attachment; filename="${entry.filename}"`);
    }
    res.sendFile(resolved);
  });

  async function repairPairingBridge(instance: WhatsAppClientInstance): Promise<boolean> {
    if (!instance?.pupPage || isPupPageDetached(instance)) return false;
    try {
      const ok = await withTimeout(
        instance.pupPage.evaluate(() => {
          const w = window as unknown as {
            AuthStore?: Record<string, unknown>;
            require?: (mod: string) => unknown;
            webpackChunkwhatsapp_web_client?: unknown[];
          };
          const authStore = (w.AuthStore && typeof w.AuthStore === 'object' ? w.AuthStore : {}) as Record<string, unknown>;
          w.AuthStore = authStore;

          const hasValidLinkUtils = (obj: unknown): boolean => {
            if (!obj || typeof obj !== 'object') return false;
            const rec = obj as Record<string, unknown>;
            return typeof rec.setPairingType === 'function';
          };

          if (hasValidLinkUtils(authStore.PairingCodeLinkUtils)) {
            return true;
          }

          const tryReq = (name: string): unknown => {
            try {
              return typeof w.require === 'function' ? w.require(name) : null;
            } catch {
              return null;
            }
          };

          const moduleNames = [
            'WAWebAltDeviceLinkingApi',
            'WAWebLinkDevicePairingCodeUtils',
            'WAWebCompanionRegUtils',
            'WAWebCompanionRegClientUtils',
          ];
          for (const modName of moduleNames) {
            const m = tryReq(modName) as Record<string, unknown> | null;
            if (hasValidLinkUtils(m)) {
              authStore.PairingCodeLinkUtils = m;
              break;
            }
            if (m && typeof m === 'object') {
              for (const k of Object.keys(m)) {
                if (hasValidLinkUtils(m[k])) {
                  authStore.PairingCodeLinkUtils = m[k];
                  break;
                }
              }
            }
            if (hasValidLinkUtils(authStore.PairingCodeLinkUtils)) break;
          }

          if (!hasValidLinkUtils(authStore.PairingCodeLinkUtils) && Array.isArray(w.webpackChunkwhatsapp_web_client)) {
            try {
              let mods: Array<{ exports?: unknown }> = [];
              w.webpackChunkwhatsapp_web_client.push([
                [`__wantap_pair_${Date.now()}`],
                {},
                (r: unknown) => {
                  const req = r as { c?: Record<string, { exports?: unknown }> } | null;
                  if (req?.c && typeof req.c === 'object') {
                    mods = Object.values(req.c);
                  }
                },
              ]);
              for (let i = 0; i < mods.length; i += 1) {
                const exp = mods[i]?.exports as Record<string, unknown> | undefined;
                if (!exp || typeof exp !== 'object') continue;
                if (hasValidLinkUtils(exp)) {
                  authStore.PairingCodeLinkUtils = exp;
                  break;
                }
                if (exp.default && hasValidLinkUtils(exp.default)) {
                  authStore.PairingCodeLinkUtils = exp.default;
                  break;
                }
              }
            } catch {
              // abaikan error webpack push
            }
          }

          if (!authStore.AppState) {
            const sockMod = tryReq('WAWebSocketModel') as Record<string, unknown> | null;
            if (sockMod?.Socket) authStore.AppState = sockMod.Socket;
          }
          if (!authStore.Cmd) {
            const cmdMod = tryReq('WAWebCmd') as Record<string, unknown> | null;
            if (cmdMod?.Cmd) authStore.Cmd = cmdMod.Cmd;
          }
          if (!authStore.Conn) {
            const connMod = tryReq('WAWebConnModel') as Record<string, unknown> | null;
            if (connMod?.Conn) authStore.Conn = connMod.Conn;
          }
          if (!authStore.OfflineMessageHandler) {
            const offMod = tryReq('WAWebOfflineMsgHandler') as Record<string, unknown> | null;
            if (offMod?.OfflineMessageHandler) authStore.OfflineMessageHandler = offMod.OfflineMessageHandler;
          }

          return hasValidLinkUtils(authStore.PairingCodeLinkUtils);
        }),
        4500,
        'repairPairingBridge',
      );
      return Boolean(ok);
    } catch {
      return false;
    }
  }

  async function requestPairingCodeViaDom(instance: WhatsAppClientInstance, cleanedDigits: string): Promise<string> {
    const page = instance.pupPage;
    if (!page || isPupPageDetached(instance)) {
      throw new Error('Halaman WhatsApp Web terputus.');
    }
    // 1. Klik tombol "Link with phone number" / "Tautkan dengan nomor telepon" bila masih di halaman QR
    await withTimeout(
      page.evaluate(() => {
        const candidates = Array.from(document.querySelectorAll('button, [role="button"], span[role="button"], a'));
        const target = candidates.find((el) => {
          const txt = (el.textContent || '').trim().toLowerCase();
          return (
            txt.includes('link with phone number') ||
            txt.includes('tautkan dengan nomor telepon') ||
            txt.includes('phone number instead')
          );
        }) as HTMLElement | undefined;
        if (target) target.click();
      }),
      3500,
      'dom.clickLinkWithPhone',
    );

    // 2. Tunggu kolom input nomor telepon muncul
    let foundInput = false;
    for (let i = 0; i < 20; i += 1) {
      const ok = await page.evaluate(() => {
        const inp = document.querySelector(
          'input[aria-label*="phone" i], input[aria-label*="telepon" i], input[type="tel"], input[type="text"]',
        ) as HTMLInputElement | null;
        if (!inp) return false;
        inp.focus();
        inp.select?.();
        return true;
      });
      if (ok) {
        foundInput = true;
        break;
      }
      await new Promise((r) => setTimeout(r, 400));
    }
    if (!foundInput) {
      throw new Error('Kolom input nomor telepon WhatsApp Web belum tersedia.');
    }

    // 3. Kosongkan lalu isi nomor lengkap (+cleanedDigits)
    await page.evaluate((digits: string) => {
      const inp = document.querySelector(
        'input[aria-label*="phone" i], input[aria-label*="telepon" i], input[type="tel"], input[type="text"]',
      ) as HTMLInputElement | null;
      if (!inp) return;
      const proto = Object.getOwnPropertyDescriptor(window.HTMLInputElement.prototype, 'value');
      proto?.set?.call(inp, '');
      inp.dispatchEvent(new Event('input', { bubbles: true }));
      proto?.set?.call(inp, `+${digits}`);
      inp.dispatchEvent(new Event('input', { bubbles: true }));
      inp.dispatchEvent(new Event('change', { bubbles: true }));
    }, cleanedDigits);

    await new Promise((r) => setTimeout(r, 250));
    await page.evaluate(() => {
      const buttons = Array.from(document.querySelectorAll('button, [role="button"]')) as HTMLElement[];
      const nextBtn = buttons.find((el) => {
        const txt = (el.textContent || '').trim().toLowerCase();
        return txt === 'next' || txt === 'lanjut' || txt === 'lanjutkan' || txt === 'continue';
      });
      if (nextBtn) nextBtn.click();
    });

    // 4. Tunggu kode 8 karakter muncul pada layar
    for (let i = 0; i < 35; i += 1) {
      const extracted = await page.evaluate(() => {
        const attrEl = document.querySelector('[data-link-code]');
        if (attrEl) {
          const v = String(attrEl.getAttribute('data-link-code') || '').replace(/[^A-Za-z0-9]/g, '');
          if (v.length === 8) return v;
        }
        const wrap =
          document.querySelector('[data-testid*="link-with-phone-number-code" i]') ||
          document.querySelector('[aria-label*="Enter code on phone" i]') ||
          document.querySelector('[aria-label*="Masukkan kode" i]');
        if (wrap) {
          const raw = (wrap.textContent || '').replace(/[^A-Za-z0-9]/g, '');
          if (raw.length === 8) return raw;
        }
        const charNodes = Array.from(document.querySelectorAll('div[aria-hidden="true"], span[aria-hidden="true"], div, span'))
          .map((el) => (el.children.length === 0 ? (el.textContent || '').trim() : ''))
          .filter((t) => /^[A-Z0-9]$/.test(t));
        if (charNodes.length >= 8) {
          return charNodes.slice(0, 8).join('');
        }
        return '';
      });
      if (extracted && extracted.length >= 8) {
        return extracted.slice(0, 8).toUpperCase();
      }
      await new Promise((r) => setTimeout(r, 450));
    }
    throw new Error('Kode tautan nomor HP tidak muncul dari WhatsApp Web.');
  }

  async function requestPairingCodeForSession(
    sessionId: SessionId,
    rawPhoneInput: unknown,
    { targetSocket = null, forceRefresh = false }: { targetSocket?: Socket | null; forceRefresh?: boolean } = {},
  ) {
    const emitErr = (msg: string) => {
      if (targetSocket) {
        targetSocket.emit('pairing_code_error', { message: msg, sessionId });
        targetSocket.emit('session_pairing_error', { sessionId, message: msg });
      } else {
        io.emit('pairing_code_error', { message: msg, sessionId });
        io.emit('session_pairing_error', { sessionId, message: msg });
      }
    };

    if (!engineAvailable) {
      emitErr(ENGINE_UNAVAILABLE_MSG);
      return;
    }
    const rt = sessionRuntimes.get(sessionId);
    const meta = sessionMetaMap.get(sessionId);
    if (!rt || !meta) {
      emitErr('Sesi tidak valid.');
      return;
    }
    if (rt.isReady) {
      emitErr(`${meta.label} sudah terhubung.`);
      return;
    }
    const rawPhone = typeof rawPhoneInput === 'string' ? rawPhoneInput.trim() : String(rt.pairingPhone || '');
    const cleanedDigits = cleanAndFormatNumber(rawPhone);
    if (!cleanedDigits || !/^[1-9][0-9]{6,16}$/.test(cleanedDigits)) {
      emitErr('Format nomor HP tidak valid. Sertakan kode negara, contoh: +6281234567890 atau 081234567890.');
      return;
    }

    rt.pairingPhone = cleanedDigits;
    rt.pairingPending = true;
    rt.pairingRequestedAt = Date.now();
    if (forceRefresh) {
      rt.pairingCode = null;
    }
    setSessionAuthProgress(
      sessionId,
      'pairing_requesting',
      `Meminta kode tautan WhatsApp untuk +${cleanedDigits}...`,
      null,
      { broadcast: false },
    );
    if (sessionId === activeSessionId) syncActiveSessionPointers();
    broadcastSessionsUpdate();

    try {
      const pairingExpiredOrStuck =
        forceRefresh &&
        (!rt.instance ||
          isPupPageDetached(rt.instance) ||
          (rt.isInitializing && !rt.qrCodeUrl && rt.initStartedAt > 0 && Date.now() - rt.initStartedAt > 45000));

      if (pairingExpiredOrStuck) {
        cleanStaleBrowserLocks(sessionId);
        await initializeSessionClient(sessionId, { forceRestart: true, priority: true });
      } else if (!rt.instance && !rt.isInitializing) {
        initializeSessionClient(sessionId, { priority: true }).catch(() => {});
      }

      // Tunggu lebih sabar hingga 120 detik (jaringan lelet sekalipun tetap diberi kesempatan)
      const deadline = Date.now() + 120000;
      while (Date.now() < deadline) {
        if (rt.isReady) {
          rt.pairingPending = false;
          rt.pairingRequestedAt = 0;
          broadcastSessionsUpdate();
          emitErr(`${meta.label} sudah terhubung.`);
          return;
        }
        if (rt.instance && rt.instance.pupPage && !isPupPageDetached(rt.instance) && (rt.status === 'qr' || rt.qrCodeUrl)) {
          break;
        }
        await new Promise((r) => setTimeout(r, 450));
      }

      if (!rt.instance || !rt.instance.pupPage || isPupPageDetached(rt.instance)) {
        throw new Error('Halaman WhatsApp Web belum siap. Klik Segarkan Kode atau tunggu koneksi stabil.');
      }

      // Pulihkan AuthStore.PairingCodeLinkUtils agar tidak error setPairingType undefined
      let bridgeReady = await repairPairingBridge(rt.instance);
      if (!bridgeReady) {
        for (let attempt = 0; attempt < 8 && !bridgeReady; attempt += 1) {
          await new Promise((r) => setTimeout(r, 600));
          if (!rt.instance) break;
          bridgeReady = await repairPairingBridge(rt.instance);
        }
      }

      let code = '';
      if (typeof rt.instance.requestPairingCode === 'function' && bridgeReady) {
        try {
          const codeRaw = await withTimeout(
            rt.instance.requestPairingCode(cleanedDigits, true),
            45000,
            'requestPairingCode',
          );
          code = String(codeRaw || '').trim();
        } catch (pairApiErr: unknown) {
          const apiMsg = pairApiErr instanceof Error ? pairApiErr.message : String(pairApiErr);
          if (/setPairingType|PairingCodeLinkUtils|AuthStore/i.test(apiMsg)) {
            console.warn(`[PAIRING][${sessionId}] Fallback ke UI WhatsApp Web karena bridge (${apiMsg})...`);
            code = await requestPairingCodeViaDom(rt.instance, cleanedDigits);
          } else {
            throw pairApiErr;
          }
        }
      } else {
        console.warn(`[PAIRING][${sessionId}] Bridge PairingCodeLinkUtils tidak ditemukan, memakai fallback UI WhatsApp Web...`);
        code = await requestPairingCodeViaDom(rt.instance, cleanedDigits);
      }

      if (!code) {
        throw new Error('Kode pemasangan kosong dari WhatsApp.');
      }
      rt.pairingCode = code;
      rt.pairingPending = false;
      rt.pairingWatchdogRepairing = false;
      if (!rt.pairingRequestedAt) rt.pairingRequestedAt = Date.now();
      setSessionAuthProgress(
        sessionId,
        'pairing_code_ready',
        'Kode tautan 8 karakter siap — masukkan di WhatsApp HP Anda.',
        null,
        { broadcast: false },
      );
      if (sessionId === activeSessionId) {
        syncActiveSessionPointers();
        io.emit('pairing_code', {
          code,
          phoneNumber: cleanedDigits,
          pairingRequestedAt: rt.pairingRequestedAt,
          sessionId,
        });
      }
      io.emit('session_pairing_code', {
        sessionId,
        code,
        phoneNumber: cleanedDigits,
        pairingRequestedAt: rt.pairingRequestedAt,
      });
      broadcastSessionsUpdate();
    } catch (err: unknown) {
      rt.pairingPending = false;
      rt.pairingWatchdogRepairing = false;
      const errMsg = err instanceof Error ? err.message : String(err);
      setSessionAuthProgress(
        sessionId,
        'error',
        `Gagal meminta kode tautan: ${errMsg.slice(0, 100)}`,
        null,
        { broadcast: false },
      );
      console.warn(`[PAIRING][${sessionId}] Gagal meminta kode tautan nomor HP:`, errMsg);
      broadcastSessionsUpdate();
      emitErr(`Gagal membuat kode WhatsApp: ${errMsg}`);
    }
  }

  io.on('connection', (socket) => {
    onlineClients.add(socket.id);
    io.emit('client_count_update', { count: onlineClients.size });

    emitCurrentStateToSocket(socket);

    async function handleSessionPairingRequest(
      targetSocket: Socket,
      sessionId: SessionId,
      rawPhoneInput: unknown,
      forceRefresh = false,
    ) {
      await requestPairingCodeForSession(sessionId, rawPhoneInput, { targetSocket, forceRefresh });
    }

    socket.on('get_sessions', () => {
      socket.emit('sessions_update', getSessionsPayload());
    });

    socket.on('sessions_ping', async () => {
      await measureAllSessionsLatency(true);
      socket.emit('sessions_update', getSessionsPayload());
    });

    socket.on('get_saved_contacts', async (payload: { sessionId?: unknown } = {}) => {
      const targetId: SessionId = isValidSessionId(payload?.sessionId) ? payload.sessionId : activeSessionId;
      const result = await fetchSavedPhoneContacts(targetId);
      socket.emit('saved_contacts_result', result);
    });

    socket.on('switch_session', async (payload: { sessionId?: unknown; autoStart?: boolean } = {}) => {
      if (!isValidSessionId(payload.sessionId)) {
        socket.emit('scan_status', { status: 'error', message: 'ID sesi tidak valid.' });
        return;
      }
      const targetId = payload.sessionId;
      if (targetId !== activeSessionId) {
        cancelActiveScan('Dihentikan karena pergantian sesi WhatsApp.');
        cancelActiveSend('Dihentikan karena pergantian sesi WhatsApp.');
        activeSessionId = targetId;
        saveSessionsMetadata();
        syncActiveSessionPointers();
      }
      broadcastSessionsUpdate();
      emitCurrentStateToSocket(socket);
      // Emit state to all clients so header/inbox/tools stay synced
      for (const s of io.sockets.sockets.values()) {
        if (s.id !== socket.id && s.connected) {
          emitCurrentStateToSocket(s);
        }
      }
      const rt = sessionRuntimes.get(targetId)!;
      if (engineAvailable && payload.autoStart !== false && !rt.isReady && !rt.isInitializing && !rt.instance) {
        initializeSessionClient(targetId).catch((err: unknown) => {
          console.warn(`[${targetId}] Gagal start saat switch:`, err);
        });
      }
    });

    socket.on('start_session', async (payload: { sessionId?: unknown; forceRestart?: boolean; priority?: boolean } = {}) => {
      if (!engineAvailable) {
        socket.emit('scan_status', { status: 'error', message: ENGINE_UNAVAILABLE_MSG });
        return;
      }
      if (!isValidSessionId(payload.sessionId)) {
        socket.emit('scan_status', { status: 'error', message: 'ID sesi tidak valid.' });
        return;
      }
      const targetId = payload.sessionId;
      const rt = sessionRuntimes.get(targetId)!;
      if (rt.isReady && !payload.forceRestart) {
        socket.emit('whatsapp_ready', {
          sessionId: targetId,
          label: sessionMetaMap.get(targetId)?.label || targetId,
          phoneDigits: sessionMetaMap.get(targetId)?.phoneDigits || null,
          message: 'Terhubung',
        });
        broadcastSessionsUpdate();
        return;
      }
      if (!payload.forceRestart && rt.status === 'qr' && rt.qrCodeUrl) {
        socket.emit('session_qr', { sessionId: targetId, qrCodeUrl: rt.qrCodeUrl });
        socket.emit('sessions_update', getSessionsPayload());
        return;
      }
      const stuckInitializing =
        rt.isInitializing &&
        !rt.hasAuthenticated &&
        !rt.qrCodeUrl &&
        !isQueuedForInit(targetId) &&
        rt.initStartedAt > 0 &&
        Date.now() - rt.initStartedAt > 300000;
      await initializeSessionClient(targetId, {
        forceRestart: Boolean(payload.forceRestart || stuckInitializing),
        priority: payload.priority !== false,
      });
    });

    socket.on('rename_session', (payload: { sessionId?: unknown; label?: unknown } = {}) => {
      if (!isValidSessionId(payload.sessionId)) return;
      const meta = sessionMetaMap.get(payload.sessionId)!;
      const cleanLabel =
        typeof payload.label === 'string' && payload.label.trim()
          ? payload.label.trim().slice(0, 32)
          : `Sesi ${meta.slot}`;
      meta.label = cleanLabel;
      saveSessionsMetadata();
      broadcastSessionsUpdate();
    });

    socket.on(
      'set_session_proxy',
      async (
        payload: {
          sessionId?: unknown;
          protocol?: unknown;
          host?: unknown;
          port?: unknown;
          username?: unknown;
          password?: unknown;
          clearPassword?: boolean;
          connect?: boolean;
        } = {},
      ) => {
        if (!isValidSessionId(payload.sessionId)) {
          socket.emit('scan_status', { status: 'error', message: 'ID sesi tidak valid.' });
          return;
        }
        const targetId = payload.sessionId;
        const meta = sessionMetaMap.get(targetId)!;
        const rt = sessionRuntimes.get(targetId)!;
        const prevCfg = sanitizeProxyConfig(meta.proxyConfig);
        const nextCfg = sanitizeProxyConfig({
          protocol: payload.protocol,
          host: payload.host,
          port: payload.port,
          username: payload.username,
          password:
            payload.protocol === 'direct' || payload.clearPassword
              ? ''
              : typeof payload.password === 'string' && payload.password.length > 0
                ? payload.password
                : prevCfg.password,
        });
        if (nextCfg.protocol !== 'direct' && (!nextCfg.host || !nextCfg.port)) {
          socket.emit('scan_status', {
            status: 'error',
            message: `Konfigurasi proxy ${meta.label} tidak lengkap: isi Host dan Port terlebih dahulu.`,
          });
          return;
        }
        meta.proxyConfig = nextCfg;
        rt.ipInfo = null;
        saveSessionsMetadata();
        broadcastSessionsUpdate();

        if (payload.connect === true && engineAvailable) {
          await initializeSessionClient(targetId, {
            forceRestart: true,
            priority: true,
          });
        }
      },
    );

    socket.on('check_session_ip', async (payload: { sessionId?: unknown } = {}) => {
      if (!isValidSessionId(payload.sessionId)) return;
      await checkSessionPublicIp(payload.sessionId, { broadcast: true });
    });

    socket.on('request_session_pairing_code', async (payload: { sessionId?: unknown; phoneNumber?: unknown; forceRefresh?: boolean } = {}) => {
      if (!isValidSessionId(payload.sessionId)) {
        socket.emit('session_pairing_error', { sessionId: '', message: 'ID sesi tidak valid.' });
        return;
      }
      await handleSessionPairingRequest(socket, payload.sessionId, payload.phoneNumber, Boolean(payload.forceRefresh));
    });

    socket.on('logout_session', async (payload: { sessionId?: unknown } = {}) => {
      if (!engineAvailable) {
        socket.emit('scan_status', { status: 'error', message: ENGINE_UNAVAILABLE_MSG });
        return;
      }
      if (!isValidSessionId(payload.sessionId)) return;
      const targetId = payload.sessionId;
      const rt = sessionRuntimes.get(targetId)!;
      const meta = sessionMetaMap.get(targetId)!;
      const isTargetActive = targetId === activeSessionId;
      try {
        rt.intentionalLogout = true;
        clearSessionReconnectTimer(targetId);
        if (isTargetActive) {
          cancelActiveScan(`Dihentikan karena logout ${meta.label}.`);
          cancelActiveSend(`Dihentikan karena logout ${meta.label}.`);
        }
        if (rt.instance && rt.isReady) {
          try {
            await withTimeout(rt.instance.logout(), 8000, 'client.logout');
          } catch (logoutErr: unknown) {
            if (!isTransientPuppeteerError(logoutErr)) throw logoutErr;
          }
        }
        const inst = rt.instance;
        rt.instance = null;
        rt.isReady = false;
        rt.isInitializing = false;
        rt.hasAuthenticated = false;
        rt.qrCodeUrl = null;
        rt.pairingCode = null;
        rt.pairingPhone = null;
        rt.pairingRequestedAt = 0;
        rt.pairingPending = false;
        rt.pairingWatchdogRepairing = false;
        rt.status = 'disconnected';
        setSessionAuthProgress(targetId, 'idle', null, null, { broadcast: false });
        rt.profilePicCache.clear();
        rt.lidPhoneCache.clear();
        rt.messageAckMetaMap.clear();
        rt.recentCallLogs.length = 0;
        meta.everConnected = false;
        meta.phoneDigits = null;
        meta.pushname = null;
        meta.lastDisconnectedAt = Date.now();
        meta.lastDisconnectReason = 'Logout manual oleh pengguna.';
        saveSessionsMetadata();
        if (isTargetActive) {
          syncActiveSessionPointers();
          io.emit('whatsapp_disconnected', { sessionId: targetId, reason: `${meta.label} berhasil logout.` });
        }
        broadcastSessionsUpdate();
        await safeDestroyInstance(inst);
        await new Promise((r) => setTimeout(r, 800));
        await removeDirSafely(getSessionProfileDir(targetId));
        rt.intentionalLogout = false;
        if (isTargetActive) {
          scheduleSessionReconnect(targetId, 1800);
        }
      } catch (err: unknown) {
        rt.intentionalLogout = false;
        const msg = err instanceof Error ? err.message : String(err);
        socket.emit('scan_status', { status: 'error', message: `Logout ${meta.label} gagal: ${msg}` });
      }
    });

    socket.on('delete_session', async (payload: { sessionId?: unknown } = {}) => {
      if (!isValidSessionId(payload.sessionId)) return;
      const targetId = payload.sessionId;
      const rt = sessionRuntimes.get(targetId)!;
      const meta = sessionMetaMap.get(targetId)!;
      const isTargetActive = targetId === activeSessionId;
      try {
        rt.intentionalLogout = true;
        clearSessionReconnectTimer(targetId);
        if (isTargetActive) {
          cancelActiveScan(`Dihentikan karena ${meta.label} dihapus.`);
          cancelActiveSend(`Dihentikan karena ${meta.label} dihapus.`);
        }
        const inst = rt.instance;
        rt.instance = null;
        rt.isReady = false;
        rt.isInitializing = false;
        rt.qrCodeUrl = null;
        rt.pairingCode = null;
        rt.pairingPhone = null;
        rt.pairingRequestedAt = 0;
        rt.pairingPending = false;
        rt.pairingWatchdogRepairing = false;
        rt.status = engineAvailable ? 'idle' : 'disconnected';
        rt.consecutiveInitFailures = 0;
        rt.lastFailedAt = 0;
        rt.profilePicCache.clear();
        rt.lidPhoneCache.clear();
        rt.messageAckMetaMap.clear();
        rt.recentCallLogs.length = 0;
        meta.label = `Sesi ${meta.slot}`;
        meta.phoneDigits = null;
        meta.pushname = null;
        meta.everConnected = false;
        meta.lastConnectedAt = null;
        meta.lastDisconnectedAt = null;
        meta.lastDisconnectReason = null;
        meta.proxyConfig = { protocol: 'direct', host: '', port: null, username: '', password: '' };
        rt.ipInfo = null;
        rt.rxBytes = 0;
        rt.txBytes = 0;
        rt.rxBps = 0;
        rt.txBps = 0;
        saveSessionsMetadata();
        if (isTargetActive) {
          syncActiveSessionPointers();
          io.emit('whatsapp_disconnected', {
            sessionId: targetId,
            reason: `Data ${meta.label} telah dihapus.`,
          });
        }
        broadcastSessionsUpdate();
        await safeDestroyInstance(inst);
        await new Promise((r) => setTimeout(r, 700));
        await removeDirSafely(getSessionProfileDir(targetId));
        rt.intentionalLogout = false;
        broadcastSessionsUpdate();
        socket.emit('scan_status', {
          status: 'cache_cleared',
          message: `${meta.label} berhasil direset dan dihapus dari penyimpanan.`,
        });
      } catch (err: unknown) {
        rt.intentionalLogout = false;
        const msg = err instanceof Error ? err.message : String(err);
        socket.emit('scan_status', { status: 'error', message: `Gagal menghapus ${meta.label}: ${msg}` });
      }
    });

    socket.on('request_new_qr', async (payload: { force?: boolean } = {}) => {
      if (!engineAvailable) {
        emitCurrentStateToSocket(socket);
        return;
      }
      const rt = sessionRuntimes.get(activeSessionId);
      if (rt?.isReady) {
        socket.emit('whatsapp_ready', { message: 'Klien WhatsApp terhubung dan siap!' });
        return;
      }
      if (!payload?.force && rt?.status === 'qr' && rt.qrCodeUrl) {
        socket.emit('qr_code', { qrCodeUrl: rt.qrCodeUrl, sessionId: activeSessionId });
        return;
      }
      const stuckWithoutQr =
        Boolean(rt?.isInitializing) &&
        !rt?.hasAuthenticated &&
        !rt?.qrCodeUrl &&
        !isQueuedForInit(activeSessionId) &&
        ((rt?.initStartedAt || 0) > 0 && Date.now() - (rt?.initStartedAt || 0) > 300000);
      if (!rt?.isInitializing || stuckWithoutQr || payload?.force) {
        if (stuckWithoutQr || payload?.force) {
          cleanStaleBrowserLocks(activeSessionId);
        }
        await initializeSessionClient(activeSessionId, {
          forceRestart: Boolean(stuckWithoutQr || payload?.force),
          priority: true,
        });
      }
    });

    socket.on('request_pairing_code', async (payload: { phoneNumber?: unknown; sessionId?: unknown; forceRefresh?: boolean } = {}) => {
      const targetId = isValidSessionId(payload.sessionId) ? payload.sessionId : activeSessionId;
      await handleSessionPairingRequest(socket, targetId, payload.phoneNumber, Boolean(payload.forceRefresh));
    });

    socket.on('pause_scan', () => {
      if (!currentScan.isActive) return;
      if (!getScanOwnerSocket()) currentScan.ownerSocketId = socket.id;
      if (currentScan.ownerSocketId !== socket.id) return;
      if (!currentScan.isPaused) {
        currentScan.isPaused = true;
        socket.emit('scan_status', {
          status: 'paused',
          message: 'Pemindaian dijeda...',
          type: currentScan.type,
        });
      }
    });

    socket.on('resume_scan', async () => {
      if (!currentScan.isActive) return;
      if (!getScanOwnerSocket()) currentScan.ownerSocketId = socket.id;
      if (currentScan.ownerSocketId !== socket.id) return;

      // Jika sesi aktif terputus / menunggu failover, cari & pindah otomatis ke sesi cadangan yang siap (misal Sesi 2)
      const activeRt = sessionRuntimes.get(activeSessionId);
      const activeHealthy = Boolean(activeRt?.isReady && activeRt.instance && !isPupPageDetached(activeRt.instance));
      if (currentScan.waitingForFailover || !activeHealthy) {
        if (!activeHealthy) {
          const failedOver = await attemptAutoFailover(activeSessionId, 'Dilanjutkan manual ke sesi siap', { force: true });
          if (failedOver && client && isClientReady) {
            currentScan.isPaused = false;
            return;
          }
        }
        const postRt = sessionRuntimes.get(activeSessionId);
        const postHealthy = Boolean(postRt?.isReady && postRt.instance && !isPupPageDetached(postRt.instance));
        if (postHealthy) {
          currentScan.isPaused = false;
          resumeScanAfterFailover(
            400,
            `Melanjutkan pemeriksaan pada ${sessionMetaMap.get(activeSessionId)?.label || activeSessionId} (${currentScan.index + 1}/${currentScan.numbers.length})...`,
          );
        } else {
          socket.emit('scan_status', {
            status: 'failover_waiting',
            message: 'Belum ada sesi WhatsApp cadangan yang siap. Hubungkan Sesi 2 (atau tunggu pemulihan) lalu klik Lanjutkan.',
            type: currentScan.type,
          });
          socket.emit('self_heal_notice', {
            type: 'warning',
            title: 'Menunggu Sesi Cadangan',
            message: 'Belum ada sesi cadangan yang terhubung. Pastikan Sesi 2 sudah terhubung lalu tekan Lanjutkan.',
          });
        }
        return;
      }

      if (currentScan.isPaused) {
        currentScan.isPaused = false;
        if (currentScan.resumePromiseResolve) {
          currentScan.resumePromiseResolve();
        }
      }
    });

    socket.on('cancel_scan', () => {
      if (!currentScan.isActive) return;
      if (!getScanOwnerSocket()) currentScan.ownerSocketId = socket.id;
      if (currentScan.ownerSocketId !== socket.id) return;
      cancelActiveScan('Pemindaian dihentikan oleh pengguna.');
    });

    socket.on('start_instant_scan', async (payload: { numbers?: unknown[] } = {}) => {
      if (!engineAvailable) {
        socket.emit('scan_error', { type: 'instant', message: ENGINE_UNAVAILABLE_MSG });
        return;
      }
      const { numbers } = payload;
      if (!client || !isClientReady) {
        socket.emit('scan_error', {
          message: 'Klien WhatsApp belum siap. Pindai QR Code terlebih dahulu.',
          type: 'instant',
        });
        return;
      }
      if (!Array.isArray(numbers) || numbers.length === 0) {
        socket.emit('scan_error', {
          message: 'Daftar nomor instan kosong atau tidak valid.',
          type: 'instant',
        });
        return;
      }
      if (currentScan.isActive && (!getScanOwnerSocket() || (currentScan.waitingForFailover && Date.now() - currentScan.failoverSince > 15000))) {
        resetScanState();
      }
      if (currentScan.isActive) {
        socket.emit('scan_error', {
          message: 'Pemindaian lain sedang berlangsung. Tunggu atau batalkan terlebih dahulu.',
          type: currentScan.type,
        });
        return;
      }

      const sanitizedList = numbers
        .map((n) => (typeof n === 'string' ? n.trim() : String(n ?? '').trim()))
        .filter(Boolean);

      if (sanitizedList.length === 0) {
        socket.emit('scan_error', {
          message: 'Tidak ada nomor telepon valid untuk diperiksa.',
          type: 'instant',
        });
        return;
      }

      currentScan.isActive = true;
      currentScan.type = 'instant';
      currentScan.numbers = sanitizedList;
      currentScan.index = 0;
      currentScan.ownerSocketId = socket.id;
      currentScan.isPaused = false;
      currentScan.cancelRequested = false;

      socket.emit('instant_scan_started', {
        message: `Pemeriksaan instan dimulai (${sanitizedList.length} nomor).`,
        total: sanitizedList.length,
      });

      runScanStep().catch((err: unknown) => {
        const msg = err instanceof Error ? err.message : String(err);
        console.error('Gagal memulai pemindaian instan:', msg);
        socket.emit('scan_error', { message: msg, type: 'instant' });
        resetScanState();
      });
    });

    socket.on(
      'start_bulk_send',
      async (payload: { numbers?: unknown[]; message?: unknown; delaySeconds?: unknown } = {}) => {
        if (!engineAvailable) {
          socket.emit('bulk_send_error', { message: ENGINE_UNAVAILABLE_MSG });
          return;
        }
        if (!client || !isClientReady) {
          socket.emit('bulk_send_error', {
            message: 'Klien WhatsApp belum siap. Pindai QR Code terlebih dahulu.',
          });
          return;
        }
        if (currentSend.isActive) {
          socket.emit('bulk_send_error', {
            message: 'Pengiriman pesan lain sedang berlangsung. Tunggu atau hentikan terlebih dahulu.',
          });
          return;
        }

        const rawNumbers = Array.isArray(payload.numbers) ? payload.numbers : [];
        const sanitizedNumbers = rawNumbers
          .map((n) => (typeof n === 'string' ? n.trim() : String(n ?? '').trim()))
          .filter(Boolean);
        const messageText = typeof payload.message === 'string' ? payload.message.trim() : '';
        const parsedDelay = Number(payload.delaySeconds);
        const delaySeconds = Number.isFinite(parsedDelay)
          ? Math.min(300, Math.max(0, Math.round(parsedDelay)))
          : 1;

        if (sanitizedNumbers.length === 0) {
          socket.emit('bulk_send_error', { message: 'Masukkan minimal 1 nomor tujuan.' });
          return;
        }
        if (sanitizedNumbers.length > 10) {
          socket.emit('bulk_send_error', { message: 'Maksimal 10 nomor tujuan per sekali kirim.' });
          return;
        }
        if (!messageText) {
          socket.emit('bulk_send_error', { message: 'Isi pesan tidak boleh kosong.' });
          return;
        }

        currentSend.isActive = true;
        currentSend.ownerSocketId = socket.id;
        currentSend.cancelRequested = false;

        const total = sanitizedNumbers.length;
        let sentCount = 0;
        let failedCount = 0;

        socket.emit('bulk_send_started', {
          total,
          numbers: sanitizedNumbers,
          delaySeconds,
          message: `Memulai pengiriman pesan berurutan ke ${total} nomor (jeda ${delaySeconds} detik/nomor)...`,
        });

        try {
          for (let i = 0; i < total; i += 1) {
            const owner = getSendOwnerSocket();
            if (!owner || currentSend.cancelRequested) break;
            if (!client || !isClientReady) {
              owner.emit('bulk_send_error', {
                message: 'Klien WhatsApp terputus saat pengiriman pesan berlangsung.',
              });
              break;
            }

            const originalNumber = sanitizedNumbers[i];
            const formattedNumber = cleanAndFormatNumber(originalNumber);
            const seqIndex = i + 1;

            owner.emit('bulk_send_progress', {
              index: seqIndex,
              total,
              originalNumber,
              formattedNumber,
              status: 'sending',
              detail: `Mengirim pesan (${seqIndex}/${total})...`,
            });

            if (!formattedNumber || formattedNumber.length < 5 || !/^[0-9]+$/.test(formattedNumber)) {
              failedCount += 1;
              owner.emit('bulk_send_progress', {
                index: seqIndex,
                total,
                originalNumber,
                formattedNumber: '',
                status: 'failed',
                detail: 'Format nomor tidak valid.',
              });
            } else {
              try {
                const resolved = await resolveWhatsAppJid(formattedNumber);
                if (resolved.errorMessage) {
                  throw new Error(resolved.errorMessage);
                }
                const isRegistered = resolved.isRegistered;
                const resolvedJid = resolved.resolvedJid;

                if (!isRegistered) {
                  failedCount += 1;
                  owner.emit('bulk_send_progress', {
                    index: seqIndex,
                    total,
                    originalNumber,
                    formattedNumber,
                    status: 'failed',
                    detail: 'Nomor tidak terdaftar di WhatsApp.',
                  });
                } else {
                  await client.sendMessage(resolvedJid, messageText);
                  sentCount += 1;
                  owner.emit('bulk_send_progress', {
                    index: seqIndex,
                    total,
                    originalNumber,
                    formattedNumber,
                    status: 'sent',
                    detail: 'Pesan berhasil dikirim.',
                  });
                }
              } catch (sendErr: unknown) {
                failedCount += 1;
                const errMsg = sendErr instanceof Error ? sendErr.message : String(sendErr);
                owner.emit('bulk_send_progress', {
                  index: seqIndex,
                  total,
                  originalNumber,
                  formattedNumber,
                  status: 'failed',
                  detail: `Gagal mengirim: ${errMsg.slice(0, 100)}`,
                });
              }
            }

            if (i < total - 1 && !currentSend.cancelRequested) {
              const totalWaitMs = delaySeconds * 1000;
              if (totalWaitMs > 0) {
                const endAt = Date.now() + totalWaitMs;
                let lastSecReported = -1;
                while (Date.now() < endAt && !currentSend.cancelRequested) {
                  const remainMs = Math.max(0, endAt - Date.now());
                  const remainSec = Math.ceil(remainMs / 1000);
                  if (remainSec !== lastSecReported) {
                    lastSecReported = remainSec;
                    const activeOwner = getSendOwnerSocket();
                    if (activeOwner) {
                      activeOwner.emit('bulk_send_progress', {
                        index: i + 2,
                        total,
                        originalNumber: sanitizedNumbers[i + 1],
                        formattedNumber: cleanAndFormatNumber(sanitizedNumbers[i + 1]),
                        status: 'waiting',
                        delayRemainingSec: remainSec,
                        detail: `Menunggu jeda ${remainSec} detik sebelum mengirim...`,
                      });
                    }
                  }
                  await new Promise((resolve) => setTimeout(resolve, Math.min(200, remainMs || 1)));
                }
              } else {
                await new Promise((resolve) => setTimeout(resolve, 150));
              }
            }
          }

          const finalOwner = getSendOwnerSocket();
          if (finalOwner && !currentSend.cancelRequested && client && isClientReady) {
            finalOwner.emit('bulk_send_complete', {
              total,
              sentCount,
              failedCount,
              message: `Selesai: ${sentCount} terkirim, ${failedCount} gagal dari ${total} nomor.`,
            });
          }
        } finally {
          resetSendState();
        }
      },
    );

    socket.on('cancel_bulk_send', () => {
      if (!engineAvailable) {
        socket.emit('bulk_send_cancelled', {
          message: 'Tidak ada proses kirim pesan aktif.',
        });
        return;
      }
      if (!currentSend.isActive || currentSend.ownerSocketId !== socket.id) return;
      currentSend.cancelRequested = true;
      socket.emit('bulk_send_cancelled', {
        message: 'Pengiriman pesan dihentikan oleh pengguna.',
      });
    });

    socket.on('search_whatsapp_profile', async (payload: { phoneNumber?: unknown } = {}) => {
      if (!engineAvailable) {
        socket.emit('whatsapp_profile_result', {
          isRegistered: false,
          profilePicUrl: null,
          error: ENGINE_UNAVAILABLE_MSG,
        });
        return;
      }
      const phoneNumber = typeof payload.phoneNumber === 'string' ? payload.phoneNumber.trim() : '';
      if (!client || !isClientReady) {
        socket.emit('whatsapp_profile_result', {
          isRegistered: false,
          profilePicUrl: null,
          error: 'Klien WhatsApp belum siap. Pindai QR Code terlebih dahulu.',
        });
        return;
      }
      const profile = await lookupWhatsAppProfileDetail(phoneNumber);
      socket.emit('whatsapp_profile_result', {
        isRegistered: profile.isRegistered,
        profilePicUrl: profile.profilePicUrl,
        formattedNumber: profile.waLinkNumber,
        jid: profile.jid,
        displayName: profile.displayName,
        pushname: profile.pushname,
        savedName: profile.savedName,
        shortName: profile.shortName,
        verifiedName: profile.verifiedName,
        verifiedLevel: profile.verifiedLevel,
        about: profile.about,
        aboutUpdatedAt: profile.aboutUpdatedAt,
        isBusiness: profile.isBusiness,
        isEnterprise: profile.isEnterprise,
        isMyContact: profile.isMyContact,
        isBlocked: profile.isBlocked,
        commonGroupsCount: profile.commonGroupsCount,
        businessProfile: profile.businessProfile,
        error: profile.isError ? profile.debugInfo : null,
      });
    });

    function isWWebJSNotReadyError(err: unknown): boolean {
      const msg = err instanceof Error ? err.message : String(err ?? '');
      return /Cannot read properties of undefined \(reading '(getChats|getChat|getChatModel|getMessageModel|getMessages|serializeChat)'\)|WWebJS is not defined|Store is not defined|Cannot read properties of null \(reading '(getChats|getChat)'\)/i.test(
        msg,
      );
    }

    async function waitForWWebJSHydration(maxWaitMs = 8000): Promise<boolean> {
      const activeClient = client;
      if (!activeClient || !activeClient.pupPage) return false;
      const deadline = Date.now() + maxWaitMs;
      while (Date.now() < deadline) {
        try {
          const ok = await activeClient.pupPage.evaluate(() => {
            const w = globalThis as unknown as {
              WWebJS?: { getChats?: unknown };
            };
            return Boolean(w.WWebJS && typeof w.WWebJS.getChats === 'function');
          });
          if (ok) return true;
        } catch {
          return false;
        }
        await new Promise((r) => setTimeout(r, 500));
      }
      return false;
    }

    async function fetchChatsFromStoreFallback(): Promise<WhatsAppChat[]> {
      const activeClient = client;
      if (!activeClient || !activeClient.pupPage) return [];
      try {
        const rawList = await activeClient.pupPage.evaluate(() => {
          const w = globalThis as unknown as {
            Store?: { Chat?: { getModelsArray?: () => unknown[]; models?: unknown[] } };
            require?: (mod: string) => { ChatCollection?: { getModelsArray?: () => unknown[]; models?: unknown[] } } | null;
          };
          const safeReq = (name: string) => {
            try {
              return typeof w.require === 'function' ? w.require(name) : null;
            } catch {
              return null;
            }
          };
          const chatColl =
            (w.Store && w.Store.Chat) ||
            (safeReq('WAWebChatCollection') && safeReq('WAWebChatCollection')!.ChatCollection) ||
            null;
          const models =
            chatColl && typeof chatColl.getModelsArray === 'function'
              ? chatColl.getModelsArray()
              : chatColl && Array.isArray(chatColl.models)
                ? chatColl.models
                : [];
          const out: Array<{
            id: string;
            name: string;
            isGroup: boolean;
            unreadCount: number;
            timestamp: number;
            lastMsgBody: string;
            lastMsgType: string;
            lastMsgFromMe: boolean;
            lastMsgAck: number;
            lastMsgTs: number;
            lastMsgId: string;
          }> = [];
          for (const m of models) {
            const c = m as {
              id?: { _serialized?: string; server?: string };
              name?: string;
              formattedTitle?: string;
              contact?: { name?: string; pushname?: string; formattedName?: string };
              isGroup?: boolean;
              unreadCount?: number;
              t?: number;
              msgs?: { models?: Array<{ id?: { _serialized?: string }; body?: string; caption?: string; type?: string; fromMe?: boolean; ack?: number; t?: number }> };
              lastReceivedKey?: { fromMe?: boolean; _serialized?: string };
            };
            const id = c?.id?._serialized || '';
            if (!id || id.endsWith('@broadcast') || id === 'status@broadcast' || id.endsWith('@newsletter')) continue;
            const lastList = c?.msgs && Array.isArray(c.msgs.models) ? c.msgs.models : [];
            const lastMsg = lastList.length > 0 ? lastList[lastList.length - 1] : null;
            const ts = Number((lastMsg && lastMsg.t) || c?.t || 0);
            const name =
              (typeof c?.name === 'string' && c.name.trim()) ||
              (typeof c?.formattedTitle === 'string' && c.formattedTitle.trim()) ||
              (c?.contact && (c.contact.name || c.contact.pushname || c.contact.formattedName)) ||
              '';
            out.push({
              id,
              name: String(name || ''),
              isGroup: Boolean(c?.isGroup || id.endsWith('@g.us')),
              unreadCount: Number(c?.unreadCount || 0),
              timestamp: ts,
              lastMsgBody: String((lastMsg && (lastMsg.body || lastMsg.caption)) || ''),
              lastMsgType: String((lastMsg && lastMsg.type) || 'chat'),
              lastMsgFromMe: Boolean(lastMsg && lastMsg.fromMe),
              lastMsgAck: typeof lastMsg?.ack === 'number' ? lastMsg.ack : lastMsg?.fromMe ? 1 : 0,
              lastMsgTs: Number((lastMsg && lastMsg.t) || ts),
              lastMsgId: String((lastMsg && lastMsg.id && lastMsg.id._serialized) || ''),
            });
          }
          return out.sort((a, b) => b.timestamp - a.timestamp).slice(0, 60);
        });
        return rawList.map((item) => ({
          id: { _serialized: item.id },
          name: item.name,
          isGroup: item.isGroup,
          unreadCount: item.unreadCount,
          timestamp: item.timestamp,
          lastMessage: item.lastMsgId || item.lastMsgBody || item.lastMsgTs
            ? {
                id: { _serialized: item.lastMsgId },
                body: item.lastMsgBody,
                type: item.lastMsgType,
                fromMe: item.lastMsgFromMe,
                ack: item.lastMsgAck,
                timestamp: item.lastMsgTs,
              }
            : undefined,
        })) as WhatsAppChat[];
      } catch {
        return [];
      }
    }

    async function fetchChatsSafely(
      timeoutMs = 18000,
      label = 'getChats',
      onProgress?: (stage: string, percent: number, message: string) => void,
    ): Promise<WhatsAppChat[]> {
      const activeClient = client;
      if (!activeClient || typeof activeClient.getChats !== 'function') {
        throw new Error('Klien WhatsApp belum siap.');
      }
      await waitForWWebJSHydration(6000);
      try {
        return await withTimeout(activeClient.getChats(), timeoutMs, label);
      } catch (firstErr: unknown) {
        const firstMsg = firstErr instanceof Error ? firstErr.message : String(firstErr);
        console.warn(`[INBOX] ${label} gagal (${firstMsg}). Memulai perbaikan otomatis & fallback...`);

        if (isPupPageDetached(activeClient) || isTransientPuppeteerError(firstErr)) {
          throw firstErr;
        }

        // 1) Coba ambil cepat langsung dari Store.Chat sebagai fallback instan
        onProgress?.('repairing', 16, 'Terjadi gangguan memuat chat. Memperbaiki & membaca cadangan langsung...');
        const fastFallback = await fetchChatsFromStoreFallback();
        if (fastFallback.length > 0) {
          console.log(`[INBOX] Berhasil memulihkan ${fastFallback.length} chat langsung dari Store.Chat.`);
          return fastFallback;
        }

        // 2) Perbaiki modul/bridge halaman WhatsApp Web lalu coba ulang getChats
        onProgress?.('repairing', 20, 'Menjalankan perbaikan otomatis bridge WhatsApp Web...');
        await inspectAndRepairPage(activeClient, 5000).catch(() => null);
        await waitForWWebJSHydration(4500);
        await new Promise((r) => setTimeout(r, 1200));

        if (isPupPageDetached(activeClient)) {
          throw new Error('Attempted to use detached Frame (inbox auto-repair)');
        }

        onProgress?.('retrying', 22, 'Memuat ulang daftar chat setelah perbaikan otomatis...');
        try {
          return await withTimeout(activeClient.getChats(), Math.max(timeoutMs, 20000), `${label}Retry`);
        } catch (secondErr: unknown) {
          const secondMsg = secondErr instanceof Error ? secondErr.message : String(secondErr);
          console.warn(`[INBOX] ${label}Retry gagal (${secondMsg}). Mencoba fallback akhir Store.Chat...`);
          const fallback = await fetchChatsFromStoreFallback();
          if (fallback.length > 0) {
            console.log(`[INBOX] Berhasil memulihkan ${fallback.length} chat dari fallback akhir Store.Chat.`);
            return fallback;
          }
          if (isTransientPuppeteerError(secondErr) || isWhatsAppInjectionError(secondErr)) {
            throw secondErr;
          }
          throw new Error(`WhatsApp Web belum merespons (${secondMsg}). Sistem akan memuat ulang otomatis.`);
        }
      }
    }

    socket.on('inbox_get_chats', async () => {
      if (!engineAvailable) {
        socket.emit('inbox_chats', { chats: [], error: ENGINE_UNAVAILABLE_MSG });
        return;
      }
      if (!client || !isClientReady || typeof client.getChats !== 'function') {
        const rtActive = sessionRuntimes.get(activeSessionId);
        const isStillSyncing = Boolean(
          rtActive && (rtActive.isInitializing || rtActive.hasAuthenticated) && !rtActive.qrCodeUrl,
        );
        socket.emit('inbox_chats', {
          chats: [],
          autoRetry: true,
          recovering: !isStillSyncing,
          syncing: isStillSyncing,
          error: isStillSyncing
            ? 'Menyinkronkan sesi WhatsApp tersimpan...'
            : 'Klien WhatsApp belum siap. Sistem akan mencoba memuat ulang otomatis...',
        });
        return;
      }
      if (isPupPageDetached(client)) {
        io.emit('self_heal_notice', {
          type: 'warning',
          title: 'Perbaikan Otomatis',
          message: 'Frame browser terputus saat memuat daftar chat. Memulihkan sesi & beralih otomatis...',
        });
        handleTransientPuppeteerCrash('inbox_get_chats.precheck', new Error('Attempted to use detached Frame (inbox_get_chats)'));
        socket.emit('inbox_chats', {
          chats: [],
          autoRetry: true,
          recovering: true,
          error: 'Sesi browser terputus sementara. Sistem sedang memulihkan otomatis...',
        });
        return;
      }
      try {
        socket.emit('inbox_loading_progress', {
          stage: 'fetching',
          current: 0,
          total: 0,
          percent: 12,
          message: 'Menghubungkan & mengambil daftar percakapan dari WhatsApp...',
        });

        const allChats = await fetchChatsSafely(18000, 'getChats', (stage, percent, message) => {
          socket.emit('inbox_loading_progress', {
            stage,
            current: 0,
            total: 0,
            percent,
            message,
          });
        });
        // Cache daftar grup untuk Chat Wizard secara instan
        try {
          const cachedGroups: CachedWizardGroup[] = allChats
            .filter((c) => Boolean(c.isGroup || String(c.id?._serialized || '').endsWith('@g.us')))
            .map((c) => {
              const cObj = c as unknown as {
                id?: { _serialized?: string };
                name?: string;
                groupMetadata?: { participants?: unknown[] };
                participants?: unknown[];
              };
              const pList = Array.isArray(cObj.groupMetadata?.participants)
                ? cObj.groupMetadata.participants
                : Array.isArray(cObj.participants)
                  ? cObj.participants
                  : [];
              return {
                id: String(cObj.id?._serialized || ''),
                name: String(cObj.name || 'Grup Tanpa Nama').trim() || 'Grup Tanpa Nama',
                participantCount: pList.length,
              };
            })
            .filter((g) => g.id.endsWith('@g.us'))
            .sort((a, b) => a.name.localeCompare(b.name, 'id', { sensitivity: 'base' }));
          if (cachedGroups.length > 0) {
            sessionGroupsCache.set(activeSessionId, { list: cachedGroups, expiresAt: Date.now() + GROUPS_CACHE_TTL_MS });
          }
        } catch {
          // ignore
        }
        const filtered = allChats
          .filter((c) => hasRealChatActivity(c))
          .sort((a, b) => {
            const ta = Number(a.lastMessage?.timestamp || a.timestamp || 0);
            const tb = Number(b.lastMessage?.timestamp || b.timestamp || 0);
            return tb - ta;
          })
          .slice(0, 60);

        const total = filtered.length;
        socket.emit('inbox_loading_progress', {
          stage: 'processing',
          current: 0,
          total,
          percent: total > 0 ? 25 : 100,
          message:
            total > 0
              ? `Memproses ${total} percakapan & foto profil...`
              : 'Tidak ada percakapan untuk dimuat.',
        });

        await resolveLidPhonesBatch(filtered.map((c) => String(c.id?._serialized || ''))).catch(() => new Map());

        const serialized: Array<Awaited<ReturnType<typeof serializeChat>>> = [];
        const batchSize = 5;
        for (let i = 0; i < filtered.length; i += batchSize) {
          const batch = filtered.slice(i, i + batchSize);
          const chunk = await Promise.all(
            batch.map((chat, offset) =>
              withTimeout(serializeChat(chat, i + offset < 30), 8000, 'serializeChat').catch(() => {
                const cid = String(chat.id?._serialized || '');
                const isGrp = Boolean(chat.isGroup || cid.endsWith('@g.us'));
                const cachedDigits = extractPhoneDigitsFromChatId(cid, isGrp) || (cid.endsWith('@lid') ? lidPhoneCache.get(cid)?.digits || '' : '');
                const rawChatName = typeof chat.name === 'string' ? chat.name.trim() : '';
                const lidUser = cid.endsWith('@lid') ? (cid.split('@')[0] || '').replace(/[^0-9]/g, '') : '';
                const safeName = rawChatName && (!lidUser || rawChatName.replace(/[^0-9]/g, '') !== lidUser)
                  ? rawChatName
                  : formatFallbackChatTitle(cid, cachedDigits);
                return {
                  id: cid,
                  name: safeName,
                  phoneDigits: cachedDigits,
                  isGroup: isGrp,
                  participantCount: null,
                  profilePicUrl: null,
                  unreadCount: Number(chat.unreadCount || 0),
                  timestamp: Number(chat.lastMessage?.timestamp || chat.timestamp || 0),
                  lastMessageId: chat.lastMessage?.id?._serialized || null,
                  lastMessagePreview: getMessagePreviewText(chat.lastMessage || null),
                  lastMessageFromMe: Boolean(chat.lastMessage?.fromMe),
                  lastMessageAck:
                    chat.lastMessage && chat.lastMessage.fromMe
                      ? typeof chat.lastMessage.ack === 'number'
                        ? chat.lastMessage.ack
                        : 1
                      : null,
                };
              }),
            ),
          );
          serialized.push(...chunk.filter((item) => Boolean(item.id)));
          const processed = Math.min(total, i + batch.length);
          const percent = total > 0 ? Math.min(99, 25 + Math.round((processed / total) * 74)) : 100;
          socket.emit('inbox_loading_progress', {
            stage: 'processing',
            current: processed,
            total,
            percent,
            message: `Memproses percakapan & foto profil (${processed}/${total})...`,
          });
        }
        socket.emit('inbox_loading_progress', {
          stage: 'done',
          current: total,
          total,
          percent: 100,
          message: 'Selesai memuat percakapan.',
        });
        socket.emit('inbox_chats', { chats: serialized });
      } catch (err: unknown) {
        const rawMsg = err instanceof Error ? err.message : String(err);
        if (isTransientPuppeteerError(err) || isWhatsAppInjectionError(err)) {
          console.warn('[INBOX] Gangguan frame/injeksi saat memuat daftar chat (self-healing):', rawMsg);
          io.emit('self_heal_notice', {
            type: 'warning',
            title: 'Perbaikan Otomatis',
            message: 'Sesi terputus (detached frame) saat memuat daftar chat. Memulihkan & menyambungkan ulang otomatis...',
          });
          handleTransientPuppeteerCrash('inbox_get_chats.catch', err);
          socket.emit('inbox_chats', {
            chats: [],
            autoRetry: true,
            recovering: true,
            error: 'Sesi browser terputus sementara. Sistem sedang memulihkan otomatis...',
          });
          return;
        }
        const msg = isWWebJSNotReadyError(err)
          ? 'WhatsApp Web masih menyinkronkan data chat. Sistem sedang memperbaiki & memuat ulang otomatis...'
          : rawMsg;
        console.warn('[INBOX] Gagal memuat daftar chat:', rawMsg);
        socket.emit('inbox_chats', {
          chats: [],
          autoRetry: true,
          recovering: true,
          error: `Memperbaiki koneksi Inbox otomatis: ${msg}`,
        });
      }
    });

    socket.on('inbox_open_chat_by_phone', async (payload: { phoneNumber?: unknown } = {}) => {
      if (!engineAvailable) {
        socket.emit('inbox_messages', { chatId: '', messages: [], limit: 40, hasMore: false, error: ENGINE_UNAVAILABLE_MSG });
        return;
      }
      if (!client || !isClientReady) {
        socket.emit('inbox_messages', {
          chatId: '',
          messages: [],
          limit: 40,
          hasMore: false,
          error: 'Klien WhatsApp belum siap. Pindai QR Code terlebih dahulu.',
        });
        return;
      }
      const rawPhone = typeof payload.phoneNumber === 'string' ? payload.phoneNumber.trim() : '';
      const formattedDigits = cleanAndFormatNumber(rawPhone);
      if (!formattedDigits || formattedDigits.length < 5 || !/^[0-9]+$/.test(formattedDigits)) {
        socket.emit('inbox_messages', {
          chatId: '',
          messages: [],
          limit: 40,
          hasMore: false,
          error: 'Format nomor HP tidak valid. Contoh: +6281234567890 atau 081234567890.',
        });
        return;
      }
      try {
        const resolved = await resolveWhatsAppJid(formattedDigits);
        if (resolved.errorMessage) {
          throw new Error(resolved.errorMessage);
        }
        const resolvedJid = resolved.resolvedJid;
        const isRegistered = resolved.isRegistered;

        if (!isRegistered) {
          socket.emit('inbox_messages', {
            chatId: '',
            messages: [],
            limit: 40,
            hasMore: false,
            error: `Nomor +${formattedDigits} tidak terdaftar di WhatsApp.`,
          });
          return;
        }

        let chatObj: WhatsAppChat | null = null;
        if (typeof client.getChatById === 'function') {
          try {
            chatObj = await client.getChatById(resolvedJid);
          } catch {
            chatObj = null;
          }
        }

        const profilePicUrl = await getCachedProfilePicUrl(resolvedJid, formattedDigits);
        const chatSummary = chatObj
          ? await serializeChat(chatObj, true)
          : {
              id: resolvedJid,
              name: `+${formattedDigits}`,
              phoneDigits: formattedDigits,
              isGroup: false,
              profilePicUrl,
              unreadCount: 0,
              timestamp: Math.floor(Date.now() / 1000),
              lastMessagePreview: '',
              lastMessageFromMe: false,
              lastMessageAck: null,
            };
        if (!chatSummary.phoneDigits) chatSummary.phoneDigits = formattedDigits;
        if (!chatSummary.profilePicUrl && profilePicUrl) chatSummary.profilePicUrl = profilePicUrl;

        const limit = 40;
        let rawMessages: WhatsAppMessage[] = [];
        if (chatObj && typeof chatObj.fetchMessages === 'function') {
          try {
            rawMessages = await chatObj.fetchMessages({ limit });
          } catch {
            rawMessages = [];
          }
        }
        rawMessages.sort((a, b) => Number(a.timestamp || 0) - Number(b.timestamp || 0));
        const [messages, presence] = await Promise.all([
          Promise.all(rawMessages.map((m) => serializeMessage(m, resolvedJid))),
          fetchContactPresence(resolvedJid),
        ]);
        await enrichVideoThumbnails(messages);
        // Perkaya timestamp tersampaikan/dibaca untuk pesan keluar terbaru
        const newestOutgoingRaw = [...rawMessages].reverse().find((m) => m.fromMe);
        if (newestOutgoingRaw) {
          const infoRes = await extractMetaFromMsgInfo(newestOutgoingRaw);
          if (infoRes) {
            const target = messages.find((m) => m.id === newestOutgoingRaw.id?._serialized);
            if (target) {
              target.ackMeta = infoRes.ackMeta;
              target.ack = Math.max(target.ack, infoRes.ackMeta.ack);
            }
          }
        }
        socket.emit('inbox_messages', {
          chatId: resolvedJid,
          chat: chatSummary,
          messages,
          presence,
          limit,
          hasMore: rawMessages.length >= limit,
        });
      } catch (err: unknown) {
        const msg = err instanceof Error ? err.message : String(err);
        socket.emit('inbox_messages', {
          chatId: '',
          messages: [],
          limit: 40,
          hasMore: false,
          error: `Gagal membuka chat: ${msg}`,
        });
      }
    });

    socket.on('inbox_get_messages', async (payload: { chatId?: unknown; limit?: unknown } = {}) => {
      if (!engineAvailable) {
        socket.emit('inbox_messages', { chatId: '', messages: [], limit: 40, hasMore: false, error: ENGINE_UNAVAILABLE_MSG });
        return;
      }
      if (!client || !isClientReady || typeof client.getChatById !== 'function') {
        socket.emit('inbox_messages', {
          chatId: String(payload.chatId || ''),
          messages: [],
          limit: 40,
          hasMore: false,
          error: 'Klien WhatsApp belum siap. Pindai QR Code terlebih dahulu.',
        });
        return;
      }
      const chatId = payload.chatId;
      if (!isValidChatId(chatId)) {
        socket.emit('inbox_messages', {
          chatId: '',
          messages: [],
          limit: 40,
          hasMore: false,
          error: 'ID chat tidak valid.',
        });
        return;
      }
      const requestedLimit = Number(payload.limit);
      const limit = Number.isFinite(requestedLimit)
        ? Math.min(500, Math.max(20, Math.floor(requestedLimit)))
        : 40;

      try {
        let chatObj: WhatsAppChat | null = null;
        try {
          chatObj = await client.getChatById(chatId);
        } catch (chatErr: unknown) {
          if (isWWebJSNotReadyError(chatErr)) {
            await waitForWWebJSHydration(5000);
            await new Promise((r) => setTimeout(r, 1200));
            chatObj = await client.getChatById(chatId);
          } else {
            throw chatErr;
          }
        }
        if (!chatObj || typeof chatObj.fetchMessages !== 'function') {
          socket.emit('inbox_messages', {
            chatId,
            messages: [],
            limit,
            hasMore: false,
            error: 'Chat belum siap dimuat. Coba klik Segarkan beberapa detik lagi.',
          });
          return;
        }

        if (typeof chatObj.sendSeen === 'function') {
          chatObj.sendSeen().catch(() => {});
        }

        const [chatSummary, rawMessages, presence] = await Promise.all([
          serializeChat(chatObj, true),
          chatObj.fetchMessages({ limit }),
          fetchContactPresence(chatId),
        ]);

        rawMessages.sort((a, b) => Number(a.timestamp || 0) - Number(b.timestamp || 0));
        const messages = await Promise.all(rawMessages.map((m) => serializeMessage(m, chatId)));
        await enrichVideoThumbnails(messages);
        if (!chatSummary.lastMessagePreview && rawMessages.length > 0) {
          const newestRaw = rawMessages[rawMessages.length - 1];
          const newestSerialized = messages[messages.length - 1];
          chatSummary.lastMessagePreview =
            getMessagePreviewText(newestRaw) ||
            newestSerialized?.linkPreview?.url ||
            newestSerialized?.body ||
            '';
          chatSummary.lastMessageId = newestSerialized?.id || chatSummary.lastMessageId;
          chatSummary.timestamp = Math.max(chatSummary.timestamp || 0, newestSerialized?.timestamp || 0);
        }

        const newestOutgoingRaw = [...rawMessages].reverse().find((m) => m.fromMe);
        if (newestOutgoingRaw) {
          const infoRes = await extractMetaFromMsgInfo(newestOutgoingRaw);
          if (infoRes) {
            const target = messages.find((m) => m.id === newestOutgoingRaw.id?._serialized);
            if (target) {
              target.ackMeta = infoRes.ackMeta;
              target.ack = Math.max(target.ack, infoRes.ackMeta.ack);
            }
          }
        }

        socket.emit('inbox_messages', {
          chatId,
          chat: chatSummary,
          messages,
          presence,
          limit,
          hasMore: rawMessages.length >= limit,
        });
      } catch (err: unknown) {
        const msg = err instanceof Error ? err.message : String(err);
        if (isTransientPuppeteerError(err) || isWhatsAppInjectionError(err)) {
          io.emit('self_heal_notice', {
            type: 'warning',
            title: 'Perbaikan Otomatis',
            message: 'Frame browser terputus saat membuka chat. Memulihkan sesi otomatis...',
          });
          handleTransientPuppeteerCrash('inbox_get_messages.catch', err);
          socket.emit('inbox_messages', {
            chatId,
            messages: [],
            limit,
            hasMore: false,
            recovering: true,
            error: 'Sesi browser terputus sementara. Sistem sedang memulihkan otomatis...',
          });
          return;
        }
        socket.emit('inbox_messages', {
          chatId,
          messages: [],
          limit,
          hasMore: false,
          error: `Gagal memuat riwayat pesan: ${msg}`,
        });
      }
    });

    socket.on('inbox_get_presence', async (payload: { chatId?: unknown } = {}) => {
      const chatId = typeof payload.chatId === 'string' ? payload.chatId : '';
      if (!engineAvailable || !client || !isClientReady || !isValidChatId(chatId)) return;
      const presence = await fetchContactPresence(chatId);
      if (presence) {
        socket.emit('inbox_presence_update', { chatId, presence });
      }
    });

    socket.on('inbox_get_message_info', async (payload: { chatId?: unknown; messageId?: unknown } = {}) => {
      const chatId = typeof payload.chatId === 'string' ? payload.chatId : '';
      const messageId = typeof payload.messageId === 'string' ? payload.messageId : '';
      if (!engineAvailable || !client || !isClientReady) {
        socket.emit('inbox_message_info', {
          chatId,
          messageId,
          error: ENGINE_UNAVAILABLE_MSG,
        });
        return;
      }
      if (!isValidChatId(chatId) || !messageId) {
        socket.emit('inbox_message_info', {
          chatId,
          messageId,
          error: 'Parameter pesan tidak valid.',
        });
        return;
      }
      try {
        let targetMsg: WhatsAppMessage | null = null;
        if (typeof client.getChatById === 'function') {
          const chatObj = await client.getChatById(chatId);
          if (chatObj && typeof chatObj.fetchMessages === 'function') {
            const recent = await chatObj.fetchMessages({ limit: 200 });
            targetMsg = recent.find((m) => m.id?._serialized === messageId) || null;
          }
        }
        if (!targetMsg && typeof client.getMessageById === 'function') {
          try {
            targetMsg = (await client.getMessageById(messageId)) || null;
          } catch {
            targetMsg = null;
          }
        }
        if (!targetMsg) {
          const cached = messageAckMetaMap.get(messageId) || null;
          socket.emit('inbox_message_info', {
            chatId,
            messageId,
            ackMeta: cached,
            delivery: [],
            read: [],
            played: [],
            deliveryRemaining: 0,
            readRemaining: 0,
          });
          return;
        }
        const infoRes = await extractMetaFromMsgInfo(targetMsg);
        const ack = typeof targetMsg.ack === 'number' ? targetMsg.ack : 1;
        const fallbackMeta =
          infoRes?.ackMeta ||
          recordMessageAckMeta(messageId, ack, null, targetMsg.timestamp ?? null);
        socket.emit('inbox_message_info', {
          chatId,
          messageId,
          ackMeta: fallbackMeta,
          delivery: infoRes?.delivery || [],
          read: infoRes?.read || [],
          played: infoRes?.played || [],
          deliveryRemaining: infoRes?.deliveryRemaining || 0,
          readRemaining: infoRes?.readRemaining || 0,
        });
      } catch (err: unknown) {
        const msg = err instanceof Error ? err.message : String(err);
        socket.emit('inbox_message_info', {
          chatId,
          messageId,
          error: `Gagal mengambil info pesan: ${msg}`,
        });
      }
    });

    socket.on('inbox_get_calls', async () => {
      if (!engineAvailable) {
        socket.emit('inbox_calls', { calls: [], error: ENGINE_UNAVAILABLE_MSG });
        return;
      }
      if (!client || !isClientReady || typeof client.getChats !== 'function') {
        socket.emit('inbox_calls', {
          calls: [],
          error: 'Klien WhatsApp belum siap. Pindai QR Code terlebih dahulu.',
        });
        return;
      }
      try {
        const collected = new Map<string, InboxCallLogEntry>();
        const mergeEntry = (entry: InboxCallLogEntry) => {
          if (!entry.chatId) return;
          const dupKey = `${entry.chatId}|${Math.floor(entry.timestamp / 5)}|${entry.isVideo ? 'v' : 'a'}`;
          const existing = collected.get(entry.id) || collected.get(dupKey);
          if (existing) {
            const merged: InboxCallLogEntry = {
              ...existing,
              ...entry,
              name: entry.name && !entry.name.startsWith('+') ? entry.name : existing.name || entry.name,
              profilePicUrl: entry.profilePicUrl || existing.profilePicUrl,
              durationSec: Math.max(existing.durationSec || 0, entry.durationSec || 0),
              isMissed: existing.isMissed || entry.isMissed,
            };
            collected.set(entry.id, merged);
          } else {
            collected.set(dupKey, entry);
          }
        };

        recentCallLogs.forEach((c) => mergeEntry(c));

        const allChats = await fetchChatsSafely(20000, 'getChatsCalls');
        const activeChats = allChats
          .filter((c) => hasRealChatActivity(c))
          .sort((a, b) => Number(b.lastMessage?.timestamp || b.timestamp || 0) - Number(a.lastMessage?.timestamp || a.timestamp || 0))
          .slice(0, 30);

        const chatMetaMap = new Map<string, { name: string; phoneDigits: string; profilePicUrl: string | null }>();
        await resolveLidPhonesBatch(activeChats.map((c) => String(c.id?._serialized || ''))).catch(() => new Map());

        const batchSize = 5;
        for (let i = 0; i < activeChats.length; i += batchSize) {
          const batch = activeChats.slice(i, i + batchSize);
          await Promise.all(
            batch.map(async (chat) => {
              const cid = String(chat.id?._serialized || '');
              if (!cid || !isInboxChatId(cid)) return;
              const isGroup = Boolean(chat.isGroup || cid.endsWith('@g.us'));
              const phoneDigits = extractPhoneDigitsFromChatId(cid, isGroup) || (cid.endsWith('@lid') ? lidPhoneCache.get(cid)?.digits || '' : '');
              const rawName = typeof chat.name === 'string' ? chat.name.trim() : '';
              const lidUser = cid.endsWith('@lid') ? (cid.split('@')[0] || '').replace(/[^0-9]/g, '') : '';
              const name = (rawName && (!lidUser || rawName.replace(/[^0-9]/g, '') !== lidUser) ? rawName : '') || formatFallbackChatTitle(cid, phoneDigits);
              const profilePicUrl = profilePicCache.get(cid)?.url ?? null;
              chatMetaMap.set(cid, { name, phoneDigits, profilePicUrl });

              if (chat.lastMessage && String(chat.lastMessage.type || '') === 'call_log') {
                const info = extractCallInfo(chat.lastMessage);
                if (info) {
                  mergeEntry({
                    id: String(chat.lastMessage.id?._serialized || `call-${cid}-${chat.lastMessage.timestamp || 0}`),
                    chatId: cid,
                    name,
                    phoneDigits,
                    profilePicUrl,
                    timestamp: Number(chat.lastMessage.timestamp || chat.timestamp || 0),
                    isVideo: info.isVideo,
                    isMissed: info.isMissed,
                    isOutgoing: info.isOutgoing,
                    durationSec: info.durationSec,
                  });
                }
              }

              if (typeof chat.fetchMessages === 'function') {
                try {
                  const msgs = await withTimeout(chat.fetchMessages({ limit: 25 }), 5000, 'fetchMessagesCalls');
                  for (const m of msgs) {
                    if (String(m.type || '') !== 'call_log') continue;
                    const info = extractCallInfo(m);
                    if (!info) continue;
                    mergeEntry({
                      id: String(m.id?._serialized || `call-${cid}-${m.timestamp || 0}`),
                      chatId: cid,
                      name,
                      phoneDigits,
                      profilePicUrl,
                      timestamp: Number(m.timestamp || 0),
                      isVideo: info.isVideo,
                      isMissed: info.isMissed,
                      isOutgoing: info.isOutgoing,
                      durationSec: info.durationSec,
                    });
                  }
                } catch {
                  // Abaikan chat yang gagal diambil riwayatnya
                }
              }
            }),
          );
        }

        // Fallback baca Store.Call internal WhatsApp Web jika tersedia
        if (client.pupPage) {
          try {
            const storeCalls = await withTimeout(
              client.pupPage.evaluate(() => {
                const win = window as unknown as {
                  Store?: Record<string, Record<string, unknown> | undefined>;
                  require?: (name: string) => Record<string, unknown> | undefined;
                };
                const safeReq = (m: string) => {
                  try {
                    return typeof win.require === 'function' ? win.require(m) : null;
                  } catch {
                    return null;
                  }
                };
                const callColl =
                  win.Store?.Call ||
                  (safeReq('WAWebCallCollection')?.CallCollection as Record<string, unknown> | undefined) ||
                  null;
                const models = callColl && typeof (callColl as { getModelsArray?: () => unknown[] }).getModelsArray === 'function'
                  ? (callColl as { getModelsArray: () => Array<Record<string, unknown>> }).getModelsArray()
                  : Array.isArray((callColl as { models?: unknown[] } | null)?.models)
                    ? ((callColl as { models: Array<Record<string, unknown>> }).models)
                    : [];
                return models.slice(-60).map((item) => {
                  const peer = item.peerJid as Record<string, unknown> | string | undefined;
                  const peerStr =
                    typeof peer === 'string'
                      ? peer
                      : peer && typeof peer._serialized === 'string'
                        ? peer._serialized
                        : '';
                  return {
                    id: String(item.id || ''),
                    chatId: peerStr,
                    timestamp: Number(item.offerTime || item.t || 0),
                    isVideo: Boolean(item.isVideo),
                    isOutgoing: Boolean(item.outgoing),
                    isMissed: Boolean(item.isMissed || item.missed),
                    durationSec: Number(item.duration || 0),
                  };
                });
              }),
              5000,
              'pupPage.Store.Call',
            );
            await resolveLidPhonesBatch(storeCalls.map((s) => s.chatId)).catch(() => new Map());
            for (const sc of storeCalls) {
              if (!sc.chatId || !isInboxChatId(sc.chatId)) continue;
              const meta = chatMetaMap.get(sc.chatId);
              const digits = meta?.phoneDigits || extractPhoneDigitsFromChatId(sc.chatId, sc.chatId.endsWith('@g.us')) || (sc.chatId.endsWith('@lid') ? lidPhoneCache.get(sc.chatId)?.digits || '' : '');
              mergeEntry({
                id: sc.id || `store-call-${sc.chatId}-${sc.timestamp}`,
                chatId: sc.chatId,
                name: meta?.name || formatFallbackChatTitle(sc.chatId, digits),
                phoneDigits: digits,
                profilePicUrl: meta?.profilePicUrl ?? null,
                timestamp: sc.timestamp > 1e12 ? Math.floor(sc.timestamp / 1000) : sc.timestamp,
                isVideo: sc.isVideo,
                isMissed: sc.isMissed,
                isOutgoing: sc.isOutgoing,
                durationSec: sc.durationSec,
              });
            }
          } catch {
            // Abaikan jika Store.Call tidak tersedia
          }
        }

        const uniqueMap = new Map<string, InboxCallLogEntry>();
        for (const item of collected.values()) {
          const sig = `${item.chatId}|${Math.floor(item.timestamp / 5)}|${item.isVideo ? 'v' : 'a'}`;
          if (!uniqueMap.has(sig)) {
            uniqueMap.set(sig, item);
          }
        }

        const finalList = Array.from(uniqueMap.values())
          .sort((a, b) => b.timestamp - a.timestamp)
          .slice(0, 80);

        // Lengkapi avatar teratas jika belum ada di cache
        for (const item of finalList.slice(0, 20)) {
          if (!item.profilePicUrl) {
            item.profilePicUrl = await getCachedProfilePicUrl(item.chatId, item.phoneDigits).catch(() => null);
          }
          upsertRecentCallLog(item);
        }

        socket.emit('inbox_calls', { calls: finalList });
      } catch (err: unknown) {
        const msg = err instanceof Error ? err.message : String(err);
        if (isTransientPuppeteerError(err) || isWhatsAppInjectionError(err)) {
          io.emit('self_heal_notice', {
            type: 'warning',
            title: 'Perbaikan Otomatis',
            message: 'Frame browser terputus saat memuat panggilan. Memulihkan sesi otomatis...',
          });
          handleTransientPuppeteerCrash('inbox_get_calls.catch', err);
          socket.emit('inbox_calls', {
            calls: recentCallLogs,
            recovering: true,
            error: 'Sesi browser terputus sementara. Sistem sedang memulihkan otomatis...',
          });
          return;
        }
        socket.emit('inbox_calls', {
          calls: recentCallLogs,
          error: `Gagal memuat log panggilan: ${msg}`,
        });
      }
    });

    // --- Contacts, Save Contact, Create Group, & Stories / Status ---
    const customContactsFilePath = path.join(__dirname, 'data', 'custom-contacts.json');
    interface CustomSavedContact {
      id: string;
      jid: string;
      number: string;
      name: string;
      createdAt: number;
    }
    const readCustomContactsStore = (): Record<string, CustomSavedContact[]> => {
      try {
        if (!fs.existsSync(customContactsFilePath)) return {};
        const parsed = JSON.parse(fs.readFileSync(customContactsFilePath, 'utf-8'));
        return parsed && typeof parsed === 'object' ? (parsed as Record<string, CustomSavedContact[]>) : {};
      } catch {
        return {};
      }
    };
    const writeCustomContactsStore = (store: Record<string, CustomSavedContact[]>) => {
      try {
        fs.mkdirSync(path.dirname(customContactsFilePath), { recursive: true });
        fs.writeFileSync(customContactsFilePath, JSON.stringify(store, null, 2), 'utf-8');
      } catch (err) {
        console.warn('[CONTACTS] Gagal menyimpan custom-contacts.json:', err);
      }
    };

    socket.on('inbox_get_contacts', async (payload: { force?: boolean } = {}) => {
      if (!engineAvailable) {
        socket.emit('inbox_contacts', { contacts: [], error: ENGINE_UNAVAILABLE_MSG });
        return;
      }
      if (!client || !isClientReady) {
        socket.emit('inbox_contacts', { contacts: [], error: 'Klien WhatsApp belum siap.' });
        return;
      }
      const targetSid = activeSessionId;
      const rtSnap = sessionRuntimes.get(targetSid);
      const forceRefresh = Boolean(payload && payload.force);
      const cached = sessionContactsCache.get(targetSid);
      if (!forceRefresh && cached && cached.expiresAt > Date.now() && cached.list.length > 0) {
        // Hydrate latest cached avatars in 0ms
        const hydrated = cached.list.map((item) => {
          const hit = rtSnap?.profilePicCache.get(item.jid) || (item.phoneDigits ? rtSnap?.profilePicCache.get(`${item.phoneDigits}@c.us`) : undefined);
          return hit?.url ? { ...item, profilePicUrl: hit.url } : item;
        });
        socket.emit('inbox_contacts', { contacts: hydrated, cached: true });
        return;
      }
      try {
        const savedRes = await fetchSavedPhoneContacts(targetSid);
        const store = readCustomContactsStore();
        const customList = Array.isArray(store[targetSid]) ? store[targetSid] : [];
        const byDigits = new Map<string, CachedInboxContact>();

        for (const c of customList) {
          const digits = String(c.number || '').replace(/[^0-9]/g, '');
          if (digits.length < 8) continue;
          const jid = c.jid || `${digits}@c.us`;
          const picHit = rtSnap?.profilePicCache.get(jid) || rtSnap?.profilePicCache.get(`${digits}@c.us`);
          byDigits.set(digits, {
            id: jid,
            jid,
            name: String(c.name || `+${digits}`).trim(),
            phoneDigits: digits,
            profilePicUrl: picHit?.url || null,
            isCustom: true,
          });
        }
        for (const c of savedRes.contacts || []) {
          const digits = String(c.number || '').replace(/[^0-9]/g, '');
          if (digits.length < 8) continue;
          const jid = `${digits}@c.us`;
          const picHit = rtSnap?.profilePicCache.get(jid);
          if (!byDigits.has(digits)) {
            byDigits.set(digits, {
              id: jid,
              jid,
              name: String(c.name || `+${digits}`).trim(),
              phoneDigits: digits,
              profilePicUrl: picHit?.url || null,
            });
          } else if (!byDigits.get(digits)?.name && c.name) {
            const existing = byDigits.get(digits)!;
            existing.name = c.name;
          }
        }

        const list = Array.from(byDigits.values()).sort((a, b) =>
          (a.name || a.phoneDigits).localeCompare(b.name || b.phoneDigits, 'id', { sensitivity: 'base' }),
        );
        sessionContactsCache.set(targetSid, { list, expiresAt: Date.now() + 90 * 1000 });

        // Kirim daftar kontak SECARA INSTAN tanpa menunggu unduhan foto profil
        socket.emit('inbox_contacts', { contacts: list });

        // Ambil foto profil missing di background lalu kirim update ringan
        const missingPics = list.filter((it) => !it.profilePicUrl).slice(0, 35);
        if (missingPics.length > 0) {
          void (async () => {
            const updates: Array<{ phoneDigits: string; profilePicUrl: string }> = [];
            const batchSize = 6;
            for (let i = 0; i < missingPics.length; i += batchSize) {
              if (targetSid !== activeSessionId || !isClientReady) break;
              const batch = missingPics.slice(i, i + batchSize);
              await Promise.all(
                batch.map(async (item) => {
                  try {
                    const pic = await withTimeout(getCachedProfilePicUrl(item.jid, item.phoneDigits), 2500, 'contactPic');
                    if (pic) {
                      item.profilePicUrl = pic;
                      updates.push({ phoneDigits: item.phoneDigits, profilePicUrl: pic });
                    }
                  } catch {
                    // ignore
                  }
                }),
              );
            }
            if (updates.length > 0) {
              socket.emit('inbox_contacts_pics', { updates });
            }
          })();
        }
      } catch (err: unknown) {
        const msg = err instanceof Error ? err.message : String(err);
        socket.emit('inbox_contacts', { contacts: [], error: `Gagal memuat daftar kontak: ${msg}` });
      }
    });

    socket.on('inbox_save_contact', async (payload: { phoneNumber?: unknown; name?: unknown } = {}) => {
      if (!engineAvailable) {
        socket.emit('inbox_save_contact_result', { ok: false, error: ENGINE_UNAVAILABLE_MSG });
        return;
      }
      const rawPhone = typeof payload.phoneNumber === 'string' ? payload.phoneNumber.trim() : '';
      const rawName = typeof payload.name === 'string' ? payload.name.trim().slice(0, 60) : '';
      const digits = cleanAndFormatNumber(rawPhone);
      if (!digits || digits.length < 8 || digits.length > 15) {
        socket.emit('inbox_save_contact_result', { ok: false, error: 'Nomor telepon tidak valid (8–15 digit).' });
        return;
      }
      if (!rawName) {
        socket.emit('inbox_save_contact_result', { ok: false, error: 'Nama kontak wajib diisi.' });
        return;
      }

      let jid = `${digits}@c.us`;
      let syncedToPhone = false;
      if (client && isClientReady) {
        try {
          if (typeof client.getNumberId === 'function') {
            const wid = await withTimeout(client.getNumberId(digits), 6000, 'saveContact.getNumberId');
            if (wid && wid._serialized) jid = wid._serialized;
          }
        } catch {
          // keep fallback jid
        }
        try {
          if (typeof client.saveOrEditAddressbookContact === 'function') {
            const parts = rawName.split(/\s+/);
            const firstName = parts[0] || rawName;
            const lastName = parts.slice(1).join(' ');
            await withTimeout(
              client.saveOrEditAddressbookContact(digits, firstName, lastName, true),
              8000,
              'saveOrEditAddressbookContact',
            );
            syncedToPhone = true;
          }
        } catch (err) {
          console.warn('[CONTACTS] Sinkronisasi buku alamat WhatsApp dilewati:', err instanceof Error ? err.message : err);
        }
      }

      const store = readCustomContactsStore();
      const current = Array.isArray(store[activeSessionId]) ? store[activeSessionId] : [];
      const filtered = current.filter((c) => c.number !== digits);
      const entry: CustomSavedContact = {
        id: jid,
        jid,
        number: digits,
        name: rawName,
        createdAt: Date.now(),
      };
      store[activeSessionId] = [entry, ...filtered];
      writeCustomContactsStore(store);
      sessionContactsCache.delete(activeSessionId);

      socket.emit('inbox_save_contact_result', {
        ok: true,
        syncedToPhone,
        contact: {
          id: jid,
          jid,
          name: rawName,
          phoneDigits: digits,
          profilePicUrl: null,
          isCustom: true,
        },
      });
    });

    socket.on('inbox_create_group', async (payload: { title?: unknown; participants?: unknown } = {}) => {
      if (!engineAvailable) {
        socket.emit('inbox_create_group_result', { ok: false, error: ENGINE_UNAVAILABLE_MSG });
        return;
      }
      if (!client || !isClientReady) {
        socket.emit('inbox_create_group_result', { ok: false, error: 'Klien WhatsApp belum siap.' });
        return;
      }
      const title = typeof payload.title === 'string' ? payload.title.trim().slice(0, 100) : '';
      const rawParticipants = Array.isArray(payload.participants) ? payload.participants : [];
      if (!title) {
        socket.emit('inbox_create_group_result', { ok: false, error: 'Nama grup wajib diisi.' });
        return;
      }

      const uniqueDigits = new Set<string>();
      for (const item of rawParticipants) {
        const s = typeof item === 'string' ? item.trim() : '';
        if (!s) continue;
        const clean = s.includes('@') ? s.split('@')[0].replace(/[^0-9]/g, '') : cleanAndFormatNumber(s);
        if (clean.length >= 8 && clean.length <= 15) uniqueDigits.add(clean);
        if (uniqueDigits.size >= 256) break;
      }
      if (uniqueDigits.size === 0) {
        socket.emit('inbox_create_group_result', { ok: false, error: 'Pilih minimal 1 kontak / nomor peserta yang valid.' });
        return;
      }

      const participantJids: string[] = [];
      for (const d of uniqueDigits) {
        let jid = `${d}@c.us`;
        if (typeof client.getNumberId === 'function') {
          try {
            const wid = await withTimeout(client.getNumberId(d), 4000, 'createGroup.getNumberId');
            if (wid && wid._serialized) jid = wid._serialized;
          } catch {
            // fallback jid
          }
        }
        participantJids.push(jid);
      }

      try {
        if (typeof client.createGroup !== 'function') {
          socket.emit('inbox_create_group_result', {
            ok: false,
            error: 'Versi whatsapp-web.js ini belum mendukung pembuatan grup otomatis.',
          });
          return;
        }
        const created = (await withTimeout(
          client.createGroup(title, participantJids),
          20000,
          'createGroup',
        )) as { gid?: { _serialized?: string } | string; title?: string; missingParticipants?: Record<string, unknown> } | string;

        const groupId =
          typeof created === 'string'
            ? created
            : typeof created?.gid === 'string'
              ? created.gid
              : String(created?.gid?._serialized || '');

        socket.emit('inbox_create_group_result', {
          ok: true,
          groupId,
          title: (typeof created === 'object' && created?.title) || title,
          participantCount: participantJids.length,
        });
      } catch (err: unknown) {
        const msg = err instanceof Error ? err.message : String(err);
        socket.emit('inbox_create_group_result', { ok: false, error: `Gagal membuat grup: ${msg}` });
      }
    });

    const normalizeWizardDigits = (raw: string): string => {
      let d = String(raw || '').replace(/[^0-9]/g, '');
      if (!d) return '';
      if (d.startsWith('00')) d = d.slice(2);
      if (d.startsWith('0') && d.length >= 9) d = `62${d.slice(1)}`;
      return d.length >= 7 && d.length <= 16 ? d : '';
    };

    socket.on('wizard_get_groups', async (payload: { force?: boolean } = {}) => {
      const targetSid = activeSessionId;
      if (!engineAvailable) {
        socket.emit('wizard_groups', { sessionId: targetSid, groups: [], error: ENGINE_UNAVAILABLE_MSG });
        return;
      }
      if (!client || !isClientReady) {
        socket.emit('wizard_groups', { sessionId: targetSid, groups: [], error: 'Klien WhatsApp belum siap.' });
        return;
      }
      const forceRefresh = Boolean(payload && payload.force);
      const cachedGroups = sessionGroupsCache.get(targetSid);
      if (!forceRefresh && cachedGroups && cachedGroups.expiresAt > Date.now() && cachedGroups.list.length > 0) {
        socket.emit('wizard_groups', { sessionId: targetSid, groups: cachedGroups.list, cached: true });
        return;
      }
      try {
        let groups: CachedWizardGroup[] = [];
        // Fast path: baca grup langsung dari ChatCollection di browser (<50ms) tanpa serialisasi penuh getChats()
        if (client.pupPage && !isPupPageDetached(client) && typeof client.pupPage.evaluate === 'function') {
          const fast = await withTimeout(
            client.pupPage.evaluate(() => {
              const w = window as unknown as {
                Store?: Record<string, Record<string, unknown> | undefined>;
                require?: (name: string) => Record<string, unknown> | undefined;
                webpackChunkwhatsapp_web_client?: unknown[];
              };
              const safeReq = (m: string): Record<string, unknown> | null => {
                try {
                  return typeof w.require === 'function' ? ((w.require(m) as Record<string, unknown>) || null) : null;
                } catch {
                  return null;
                }
              };
              const toArr = (col: unknown): Array<Record<string, unknown>> => {
                if (!col || typeof col !== 'object') return [];
                const c = col as Record<string, unknown>;
                if (typeof c.getModelsArray === 'function') {
                  try {
                    const r = (c.getModelsArray as () => unknown)();
                    return Array.isArray(r) ? (r as Array<Record<string, unknown>>) : [];
                  } catch {
                    return [];
                  }
                }
                if (Array.isArray(c.models)) return c.models as Array<Record<string, unknown>>;
                if (Array.isArray(c._models)) return c._models as Array<Record<string, unknown>>;
                return [];
              };
              const getIdStr = (val: unknown): string => {
                if (!val) return '';
                if (typeof val === 'string') return val;
                if (typeof val === 'object') {
                  const o = val as { _serialized?: string; user?: string; server?: string };
                  if (typeof o._serialized === 'string' && o._serialized) return o._serialized;
                  if (typeof o.user === 'string' && typeof o.server === 'string') return `${o.user}@${o.server}`;
                }
                return '';
              };
              const waChatMod = safeReq('WAWebChatCollection');
              const waCols = safeReq('WAWebCollections');
              let chatColl: Record<string, unknown> | null =
                (waChatMod?.ChatCollection as Record<string, unknown> | undefined) ||
                (waCols?.Chat as Record<string, unknown> | undefined) ||
                (w.Store?.Chat as Record<string, unknown> | undefined) ||
                null;
              let models = toArr(chatColl);
              if (models.length === 0 && Array.isArray(w.webpackChunkwhatsapp_web_client)) {
                try {
                  w.webpackChunkwhatsapp_web_client.push([
                    [`__wantap_grp_scan_${Date.now()}`],
                    {},
                    (wpReq: { c?: Record<string, { exports?: Record<string, unknown> }> }) => {
                      if (!wpReq || !wpReq.c) return;
                      for (const mod of Object.values(wpReq.c)) {
                        const exp = mod?.exports;
                        if (!exp || typeof exp !== 'object') continue;
                        const candidate = (exp.ChatCollection || exp.Chat) as Record<string, unknown> | undefined;
                        if (candidate && typeof candidate.getModelsArray === 'function') {
                          const arr = toArr(candidate);
                          if (arr.length > models.length) {
                            chatColl = candidate;
                            models = arr;
                          }
                        }
                      }
                    },
                  ]);
                } catch {
                  // ignore
                }
              }
              const out: Array<{ id: string; name: string; participantCount: number }> = [];
              const seen = new Set<string>();
              for (const ch of models) {
                const id = getIdStr(ch.id || ch.__x_id);
                if (!id || seen.has(id)) continue;
                const isGroup = Boolean(ch.isGroup || ch.__x_isGroup || id.endsWith('@g.us'));
                if (!isGroup || !id.endsWith('@g.us')) continue;
                seen.add(id);
                const contact = (ch.contact || null) as Record<string, unknown> | null;
                const rawName = String(
                  ch.name || ch.formattedTitle || ch.__x_name || contact?.name || contact?.formattedName || 'Grup Tanpa Nama',
                ).trim();
                const gm = (ch.groupMetadata || ch.__x_groupMetadata || null) as Record<string, unknown> | null;
                const parts = gm?.participants || ch.participants;
                const partArr = Array.isArray(parts) ? parts : toArr(parts);
                out.push({
                  id,
                  name: rawName || 'Grup Tanpa Nama',
                  participantCount: partArr.length,
                });
              }
              return out;
            }),
            5000,
            'wizard.fastGroups',
          ).catch(() => null);
          if (Array.isArray(fast) && fast.length > 0) {
            groups = fast.sort((a, b) => a.name.localeCompare(b.name, 'id', { sensitivity: 'base' }));
          }
        }
        // Fallback ke fetchChatsSafely hanya jika pembacaan cepat Store.Chat kosong/gagal
        if (groups.length === 0) {
          const chats = await fetchChatsSafely(12000, 'wizard.getChats');
          groups = chats
            .filter((c) => Boolean(c.isGroup || String(c.id?._serialized || '').endsWith('@g.us')))
            .map((c) => {
              const cObj = c as unknown as {
                id?: { _serialized?: string };
                name?: string;
                groupMetadata?: { participants?: unknown[] };
                participants?: unknown[];
              };
              const pList = Array.isArray(cObj.groupMetadata?.participants)
                ? cObj.groupMetadata.participants
                : Array.isArray(cObj.participants)
                  ? cObj.participants
                  : [];
              return {
                id: String(cObj.id?._serialized || ''),
                name: String(cObj.name || 'Grup Tanpa Nama').trim() || 'Grup Tanpa Nama',
                participantCount: pList.length,
              };
            })
            .filter((g) => g.id.endsWith('@g.us'))
            .sort((a, b) => a.name.localeCompare(b.name, 'id', { sensitivity: 'base' }));
        }
        if (groups.length > 0) {
          sessionGroupsCache.set(targetSid, { list: groups, expiresAt: Date.now() + GROUPS_CACHE_TTL_MS });
        }
        socket.emit('wizard_groups', { sessionId: targetSid, groups });
      } catch (err: unknown) {
        const msg = err instanceof Error ? err.message : String(err);
        if (cachedGroups && cachedGroups.list.length > 0) {
          socket.emit('wizard_groups', { sessionId: targetSid, groups: cachedGroups.list, stale: true });
          return;
        }
        socket.emit('wizard_groups', { sessionId: targetSid, groups: [], error: `Gagal memuat daftar grup: ${msg}` });
      }
    });

    socket.on('wizard_add_to_group', async (payload: { groupId?: unknown; numbers?: unknown } = {}) => {
      const targetSid = activeSessionId;
      if (!engineAvailable) {
        socket.emit('wizard_group_result', { sessionId: targetSid, ok: false, mode: 'add', error: ENGINE_UNAVAILABLE_MSG, results: [] });
        return;
      }
      if (!client || !isClientReady || typeof client.getChatById !== 'function') {
        socket.emit('wizard_group_result', { sessionId: targetSid, ok: false, mode: 'add', error: 'Klien WhatsApp belum siap. Tunggu beberapa detik hingga terhubung.', results: [] });
        return;
      }
      if (isPupPageDetached(client)) {
        handleTransientPuppeteerCrash('wizard_add_to_group.precheck', new Error('Attempted to use detached Frame (wizard_add_to_group)'), targetSid);
        socket.emit('wizard_group_result', {
          sessionId: targetSid,
          ok: false,
          mode: 'add',
          error: 'Koneksi browser WhatsApp terputus sementara. Auto-Heal sedang memulihkan sesi — silakan coba lagi dalam beberapa detik.',
          results: [],
        });
        return;
      }
      const groupId = typeof payload.groupId === 'string' ? payload.groupId.trim() : '';
      if (!groupId.endsWith('@g.us')) {
        socket.emit('wizard_group_result', { sessionId: targetSid, ok: false, mode: 'add', error: 'Pilih grup tujuan yang valid.', results: [] });
        return;
      }
      const rawNumbers = Array.isArray(payload.numbers) ? payload.numbers.map((x) => String(x || '').trim()).filter(Boolean) : [];
      if (rawNumbers.length === 0) {
        socket.emit('wizard_group_result', { sessionId: targetSid, ok: false, mode: 'add', error: 'Masukkan minimal 1 nomor.', results: [] });
        return;
      }
      if (rawNumbers.length > 10) {
        socket.emit('wizard_group_result', { sessionId: targetSid, ok: false, mode: 'add', error: 'Maksimal 10 nomor per proses.', results: [] });
        return;
      }
      try {
        const groupChat = (await withTimeout(client.getChatById(groupId), 12000, 'wizard.getGroup')) as unknown as {
          name?: string;
          isGroup?: boolean;
          participants?: Array<{ id?: { _serialized?: string; user?: string } }>;
          groupMetadata?: { participants?: Array<{ id?: { _serialized?: string; user?: string }; phoneNumber?: { _serialized?: string; user?: string } }> };
          addParticipants?: (ids: string[]) => Promise<unknown>;
        } | null;
        if (!groupChat || typeof groupChat.addParticipants !== 'function') {
          socket.emit('wizard_group_result', {
            sessionId: targetSid,
            ok: false,
            mode: 'add',
            groupId,
            error: 'Grup tidak ditemukan atau fitur tambah anggota tidak didukung.',
            results: [],
          });
          return;
        }
        const groupName = String(groupChat.name || groupId);
        // Kumpulkan semua anggota yang sudah ada di grup (termasuk nomor dari @lid) agar bisa langsung deteksi duplikat
        const existingMemberJids = new Set<string>();
        const existingMemberDigits = new Set<string>();
        const registerExisting = (idVal: unknown) => {
          const s = typeof idVal === 'string' ? idVal : (idVal as { _serialized?: string } | null)?.['_serialized'] || '';
          if (!s) return;
          existingMemberJids.add(s);
          if (s.endsWith('@c.us') || s.endsWith('@s.whatsapp.net')) {
            const d = s.split('@')[0].replace(/[^0-9]/g, '');
            if (d.length >= 7) existingMemberDigits.add(d);
          } else if (s.endsWith('@lid')) {
            const lidHit = lidPhoneCache.get(s)?.digits;
            if (lidHit && lidHit.length >= 7) existingMemberDigits.add(lidHit);
          }
        };
        const rawParts = Array.isArray(groupChat.participants)
          ? groupChat.participants
          : Array.isArray(groupChat.groupMetadata?.participants)
            ? groupChat.groupMetadata!.participants
            : [];
        for (const p of rawParts) {
          registerExisting(p?.id);
          registerExisting((p as { phoneNumber?: unknown })?.phoneNumber);
        }
        if (client.pupPage && !isPupPageDetached(client)) {
          const domParts = await withTimeout(
            client.pupPage.evaluate((gid: string) => {
              const w = window as unknown as {
                Store?: Record<string, Record<string, unknown> | undefined>;
                require?: (name: string) => Record<string, unknown> | undefined;
              };
              const safeReq = (m: string): Record<string, unknown> | null => {
                try { return typeof w.require === 'function' ? ((w.require(m) as Record<string, unknown>) || null) : null; } catch { return null; }
              };
              const getId = (v: unknown): string => {
                if (!v) return '';
                if (typeof v === 'string') return v;
                const o = v as { _serialized?: string; user?: string; server?: string };
                if (typeof o._serialized === 'string' && o._serialized) return o._serialized;
                if (typeof o.user === 'string' && typeof o.server === 'string') return `${o.user}@${o.server}`;
                return '';
              };
              const chatColl =
                (safeReq('WAWebChatCollection')?.ChatCollection as Record<string, unknown> | undefined) ||
                (safeReq('WAWebCollections')?.Chat as Record<string, unknown> | undefined) ||
                (w.Store?.Chat as Record<string, unknown> | undefined) ||
                null;
              const contactColl =
                (safeReq('WAWebContactCollection')?.ContactCollection as Record<string, unknown> | undefined) ||
                (safeReq('WAWebCollections')?.Contact as Record<string, unknown> | undefined) ||
                (w.Store?.Contact as Record<string, unknown> | undefined) ||
                null;
              if (!chatColl || typeof chatColl.get !== 'function') return [];
              const ch = (chatColl.get as (id: string) => Record<string, unknown> | undefined)(gid);
              const gm = (ch?.groupMetadata || null) as Record<string, unknown> | null;
              const pCol = gm?.participants as Record<string, unknown> | unknown[] | undefined;
              const arr = Array.isArray(pCol)
                ? pCol
                : pCol && typeof pCol === 'object' && typeof (pCol as Record<string, unknown>).getModelsArray === 'function'
                  ? ((pCol as Record<string, unknown>).getModelsArray as () => unknown[])()
                  : [];
              const ids: string[] = [];
              for (const item of arr) {
                if (!item || typeof item !== 'object') continue;
                const rec = item as Record<string, unknown>;
                const idStr = getId(rec.id);
                if (idStr) ids.push(idStr);
                const pnStr = getId(rec.phoneNumber || rec.__x_phoneNumber);
                if (pnStr) ids.push(pnStr);
                if (idStr.endsWith('@lid') && contactColl && typeof contactColl.get === 'function') {
                  try {
                    const c = (contactColl.get as (id: string) => Record<string, unknown> | undefined)(idStr);
                    const cPn = getId(c?.phoneNumber || c?.__x_phoneNumber);
                    if (cPn) ids.push(cPn);
                  } catch { /* ignore */ }
                }
              }
              return ids;
            }, groupId),
            4000,
            'wizard.groupMembers',
          ).catch(() => [] as string[]);
          for (const idStr of domParts) registerExisting(idStr);
        }

        const results: Array<{ number: string; status: 'success' | 'exists' | 'error'; message: string }> = [];
        for (let i = 0; i < rawNumbers.length; i += 1) {
          const raw = rawNumbers[i];
          const digits = normalizeWizardDigits(raw);
          if (!digits) {
            const entry = { number: raw, status: 'error' as const, message: 'Format nomor tidak valid.' };
            results.push(entry);
            socket.emit('wizard_group_progress', { sessionId: targetSid, mode: 'add', current: i + 1, total: rawNumbers.length, entry });
            continue;
          }
          if (isPupPageDetached(client)) {
            handleTransientPuppeteerCrash('wizard_add_to_group.loop', new Error('Attempted to use detached Frame (wizard loop)'), targetSid);
            socket.emit('wizard_group_result', {
              sessionId: targetSid,
              ok: results.some((r) => r.status === 'success'),
              mode: 'add',
              groupId,
              groupName,
              error: 'Koneksi browser terputus di tengah proses. Auto-Heal sedang memulihkan sesi — silakan coba lagi beberapa detik lagi.',
              results,
            });
            return;
          }
          let jid = `${digits}@c.us`;
          if (typeof client.getNumberId === 'function') {
            try {
              const wid = await withTimeout(client.getNumberId(digits), 4500, 'wizard.getNumberId');
              if (wid && wid._serialized) {
                jid = wid._serialized;
              } else {
                const entry = { number: `+${digits}`, status: 'error' as const, message: 'Nomor tidak terdaftar di WhatsApp.' };
                results.push(entry);
                socket.emit('wizard_group_progress', { sessionId: targetSid, mode: 'add', current: i + 1, total: rawNumbers.length, entry });
                continue;
              }
            } catch (numErr: unknown) {
              if (isTransientPuppeteerError(numErr)) {
                handleTransientPuppeteerCrash('wizard_add_to_group.getNumberId', numErr, targetSid);
                socket.emit('wizard_group_result', {
                  sessionId: targetSid,
                  ok: results.some((r) => r.status === 'success'),
                  mode: 'add',
                  groupId,
                  groupName,
                  error: 'Koneksi browser terputus sementara. Auto-Heal sedang memulihkan sesi — silakan coba lagi beberapa detik lagi.',
                  results,
                });
                return;
              }
            }
          }
          if (existingMemberJids.has(jid) || existingMemberJids.has(`${digits}@c.us`) || existingMemberDigits.has(digits)) {
            const entry = { number: `+${digits}`, status: 'exists' as const, message: 'Nomor ini sudah ada di grup.' };
            results.push(entry);
            socket.emit('wizard_group_progress', { sessionId: targetSid, mode: 'add', current: i + 1, total: rawNumbers.length, entry });
            continue;
          }
          try {
            const addRes = (await withTimeout(groupChat.addParticipants([jid]), 15000, 'wizard.addParticipant')) as Record<string, { code?: number | string; message?: string }> | string | undefined;
            const resObj =
              typeof addRes === 'object' && addRes !== null
                ? addRes[jid] || addRes[`${digits}@c.us`] || Object.values(addRes)[0]
                : undefined;
            const codeNum = resObj && resObj.code !== undefined ? Number(resObj.code) : NaN;
            const resMsg = typeof resObj?.message === 'string' ? resObj.message : typeof addRes === 'string' ? addRes : '';
            const isAlready =
              codeNum === 409 || /already|sudah|exist|participant.*present/i.test(resMsg);
            if (isAlready) {
              existingMemberJids.add(jid);
              existingMemberDigits.add(digits);
              const entry = { number: `+${digits}`, status: 'exists' as const, message: 'Nomor ini sudah ada di grup.' };
              results.push(entry);
              socket.emit('wizard_group_progress', { sessionId: targetSid, mode: 'add', current: i + 1, total: rawNumbers.length, entry });
            } else if (Number.isFinite(codeNum) && codeNum !== 200) {
              const reason =
                codeNum === 403
                  ? 'Privasi nomor menolak undangan grup.'
                  : codeNum === 404
                    ? 'Nomor tidak ditemukan.'
                    : codeNum === 408 || /invite/i.test(resMsg)
                      ? 'Nomor memerlukan tautan undangan grup.'
                      : resMsg || `Gagal (kode ${codeNum}).`;
              const entry = { number: `+${digits}`, status: 'error' as const, message: reason };
              results.push(entry);
              socket.emit('wizard_group_progress', { sessionId: targetSid, mode: 'add', current: i + 1, total: rawNumbers.length, entry });
            } else {
              existingMemberJids.add(jid);
              existingMemberDigits.add(digits);
              const entry = { number: `+${digits}`, status: 'success' as const, message: 'Berhasil ditambahkan ke grup.' };
              results.push(entry);
              socket.emit('wizard_group_progress', { sessionId: targetSid, mode: 'add', current: i + 1, total: rawNumbers.length, entry });
            }
          } catch (err: unknown) {
            const msg = err instanceof Error ? err.message : String(err);
            if (isTransientPuppeteerError(err) || isWhatsAppInjectionError(err)) {
              handleTransientPuppeteerCrash('wizard_add_to_group.addParticipant', err, targetSid);
              socket.emit('wizard_group_result', {
                sessionId: targetSid,
                ok: results.some((r) => r.status === 'success'),
                mode: 'add',
                groupId,
                groupName,
                error: 'Koneksi browser WhatsApp terputus sementara. Auto-Heal sedang memperbaiki sesi — silakan coba lagi beberapa detik lagi.',
                results,
              });
              return;
            }
            if (/already|sudah|409/i.test(msg)) {
              const entry = { number: `+${digits}`, status: 'exists' as const, message: 'Nomor ini sudah ada di grup.' };
              results.push(entry);
              socket.emit('wizard_group_progress', { sessionId: targetSid, mode: 'add', current: i + 1, total: rawNumbers.length, entry });
            } else {
              const entry = { number: `+${digits}`, status: 'error' as const, message: `Gagal: ${msg.slice(0, 120)}` };
              results.push(entry);
              socket.emit('wizard_group_progress', { sessionId: targetSid, mode: 'add', current: i + 1, total: rawNumbers.length, entry });
            }
          }
          if (i < rawNumbers.length - 1) {
            await new Promise((resolve) => setTimeout(resolve, 1200));
          }
        }
        sessionGroupsCache.delete(targetSid);
        const okCount = results.filter((r) => r.status === 'success' || r.status === 'exists').length;
        socket.emit('wizard_group_result', {
          sessionId: targetSid,
          ok: okCount > 0,
          mode: 'add',
          groupId,
          groupName,
          results,
        });
      } catch (err: unknown) {
        const msg = err instanceof Error ? err.message : String(err);
        if (isTransientPuppeteerError(err) || isWhatsAppInjectionError(err)) {
          handleTransientPuppeteerCrash('wizard_add_to_group.catch', err, targetSid);
          socket.emit('wizard_group_result', {
            sessionId: targetSid,
            ok: false,
            mode: 'add',
            groupId,
            error: 'Koneksi browser WhatsApp terputus sementara. Auto-Heal sedang memulihkan sesi — silakan coba lagi beberapa detik lagi.',
            results: [],
          });
          return;
        }
        socket.emit('wizard_group_result', { sessionId: targetSid, ok: false, mode: 'add', groupId, error: `Gagal memproses grup: ${msg}`, results: [] });
      }
    });

    socket.on('wizard_create_group_bulk', async (payload: { title?: unknown; numbers?: unknown } = {}) => {
      const targetSid = activeSessionId;
      if (!engineAvailable) {
        socket.emit('wizard_group_result', { sessionId: targetSid, ok: false, mode: 'create', error: ENGINE_UNAVAILABLE_MSG, results: [] });
        return;
      }
      if (!client || !isClientReady || typeof client.createGroup !== 'function') {
        socket.emit('wizard_group_result', { sessionId: targetSid, ok: false, mode: 'create', error: 'Klien WhatsApp belum siap atau pembuatan grup tidak didukung.', results: [] });
        return;
      }
      const title = typeof payload.title === 'string' ? payload.title.trim().slice(0, 100) : '';
      if (!title) {
        socket.emit('wizard_group_result', { sessionId: targetSid, ok: false, mode: 'create', error: 'Nama grup wajib diisi.', results: [] });
        return;
      }
      const rawNumbers = Array.isArray(payload.numbers) ? payload.numbers.map((x) => String(x || '').trim()).filter(Boolean) : [];
      if (rawNumbers.length === 0) {
        socket.emit('wizard_group_result', { sessionId: targetSid, ok: false, mode: 'create', error: 'Masukkan minimal 1 nomor anggota.', results: [] });
        return;
      }
      if (rawNumbers.length > 10) {
        socket.emit('wizard_group_result', { sessionId: targetSid, ok: false, mode: 'create', error: 'Maksimal 10 nomor anggota per grup.', results: [] });
        return;
      }
      const results: Array<{ number: string; status: 'success' | 'error'; message: string }> = [];
      const jidToLabel = new Map<string, string>();
      const validJids: string[] = [];
      for (let i = 0; i < rawNumbers.length; i += 1) {
        const raw = rawNumbers[i];
        const digits = normalizeWizardDigits(raw);
        if (!digits) {
          results.push({ number: raw, status: 'error', message: 'Format nomor tidak valid.' });
          continue;
        }
        let jid = `${digits}@c.us`;
        let valid = true;
        if (typeof client.getNumberId === 'function') {
          try {
            const wid = await withTimeout(client.getNumberId(digits), 4500, 'wizard.create.getNumberId');
            if (wid && wid._serialized) {
              jid = wid._serialized;
            } else {
              valid = false;
              results.push({ number: `+${digits}`, status: 'error', message: 'Nomor tidak terdaftar di WhatsApp.' });
            }
          } catch {
            // lanjut pakai fallback @c.us
          }
        }
        if (valid && !jidToLabel.has(jid)) {
          jidToLabel.set(jid, `+${digits}`);
          validJids.push(jid);
        }
        socket.emit('wizard_group_progress', { sessionId: targetSid, mode: 'create', current: i + 1, total: rawNumbers.length });
      }
      if (validJids.length === 0) {
        socket.emit('wizard_group_result', {
          sessionId: targetSid,
          ok: false,
          mode: 'create',
          groupName: title,
          error: 'Tidak ada nomor valid untuk membuat grup.',
          results,
        });
        return;
      }
      try {
        const created = (await withTimeout(client.createGroup(title, validJids), 25000, 'wizard.createGroup')) as
          | { gid?: { _serialized?: string } | string; title?: string; missingParticipants?: Record<string, { code?: number; message?: string } | string | number> }
          | string;
        const groupId =
          typeof created === 'string'
            ? created
            : typeof created?.gid === 'string'
              ? created.gid
              : String(created?.gid?._serialized || '');
        const groupName = (typeof created === 'object' && created?.title) || title;
        const missing = typeof created === 'object' && created?.missingParticipants ? created.missingParticipants : {};
        for (const jid of validJids) {
          const label = jidToLabel.get(jid) || jid;
          const miss = missing[jid];
          if (miss !== undefined) {
            const code = typeof miss === 'object' && miss ? miss.code : typeof miss === 'number' ? miss : undefined;
            const reason =
              code === 403
                ? 'Privasi nomor menolak undangan grup.'
                : code === 404
                  ? 'Nomor tidak ditemukan.'
                  : 'Gagal ditambahkan saat pembuatan grup.';
            results.push({ number: label, status: 'error', message: reason });
          } else {
            results.push({ number: label, status: 'success', message: 'Berhasil masuk ke grup baru.' });
          }
        }
        sessionGroupsCache.delete(targetSid);
        socket.emit('wizard_group_result', {
          sessionId: targetSid,
          ok: Boolean(groupId) || results.some((r) => r.status === 'success'),
          mode: 'create',
          groupId,
          groupName,
          results,
        });
      } catch (err: unknown) {
        const msg = err instanceof Error ? err.message : String(err);
        if (isTransientPuppeteerError(err) || isWhatsAppInjectionError(err)) {
          handleTransientPuppeteerCrash('wizard_create_group_bulk.catch', err, targetSid);
          socket.emit('wizard_group_result', {
            sessionId: targetSid,
            ok: false,
            mode: 'create',
            groupName: title,
            error: 'Koneksi browser WhatsApp terputus sementara. Auto-Heal sedang memulihkan sesi — silakan coba lagi beberapa detik lagi.',
            results,
          });
          return;
        }
        socket.emit('wizard_group_result', {
          sessionId: targetSid,
          ok: false,
          mode: 'create',
          groupName: title,
          error: `Gagal membuat grup: ${msg}`,
          results,
        });
      }
    });

    socket.on('inbox_get_stories', async (payload: { force?: boolean } = {}) => {
      const targetSid = activeSessionId;
      if (!engineAvailable) {
        socket.emit('inbox_stories', { sessionId: targetSid, stories: [], error: ENGINE_UNAVAILABLE_MSG });
        return;
      }
      if (!client || !isClientReady) {
        socket.emit('inbox_stories', { sessionId: targetSid, stories: [], error: 'Klien WhatsApp belum siap.' });
        return;
      }
      const rtSnap = sessionRuntimes.get(targetSid);
      const forceRefresh = Boolean(payload && payload.force);
      const cached = sessionStoriesCache.get(targetSid);
      if (!forceRefresh && cached && cached.expiresAt > Date.now() && cached.list.length > 0) {
        socket.emit('inbox_stories', { sessionId: targetSid, stories: cached.list, cached: true });
        return;
      }

      // Deduplikasi request story yang sedang berjalan agar Chrome tidak terbebani ganda
      const existingJob = storiesFetchInFlight.get(targetSid);
      if (existingJob) {
        const res = await existingJob;
        socket.emit('inbox_stories', { sessionId: targetSid, ...res });
        return;
      }

      const job = (async (): Promise<{ stories: CachedInboxStoryGroup[]; stale?: boolean; error?: string }> => {
        try {
          const rawGroups: CachedInboxStoryGroup[] = [];
          let evaluatedTimedOut = false;

          // Siapkan peta nama kontak lokal (custom store + contacts cache) agar story tidak pernah turun menjadi nomor
          const localNameByDigits = new Map<string, string>();
          const localNameByJid = new Map<string, string>();
          const isReadableName = (v: unknown): v is string => {
            if (typeof v !== 'string') return false;
            const s = v.trim();
            if (!s || s === 'Kontak' || /^[+0-9\s\-()]+$/.test(s)) return false;
            return true;
          };
          const registerLocalName = (jid: string, digits: string, nm: string) => {
            if (!isReadableName(nm)) return;
            const clean = nm.trim();
            if (jid && !localNameByJid.has(jid)) localNameByJid.set(jid, clean);
            if (digits && digits.length >= 7 && !localNameByDigits.has(digits)) localNameByDigits.set(digits, clean);
          };
          try {
            const cStore = readCustomContactsStore();
            const customArr = Array.isArray(cStore[targetSid]) ? cStore[targetSid] : [];
            for (const c of customArr) {
              registerLocalName(String(c.jid || ''), String(c.number || '').replace(/[^0-9]/g, ''), String(c.name || ''));
            }
          } catch {
            // ignore
          }
          const cachedContacts = sessionContactsCache.get(targetSid);
          if (cachedContacts && Array.isArray(cachedContacts.list)) {
            for (const c of cachedContacts.list) {
              registerLocalName(String(c.jid || ''), String(c.phoneDigits || '').replace(/[^0-9]/g, ''), String(c.name || ''));
            }
          }
          const pickBestStoryName = (authorId: string, phoneDigits: string, candidateName: string): string => {
            if (isReadableName(candidateName)) return candidateName.trim();
            const fromJid = localNameByJid.get(authorId);
            if (isReadableName(fromJid)) return fromJid.trim();
            if (phoneDigits) {
              const fromCus = localNameByJid.get(`${phoneDigits}@c.us`);
              if (isReadableName(fromCus)) return fromCus.trim();
              const fromDigits = localNameByDigits.get(phoneDigits);
              if (isReadableName(fromDigits)) return fromDigits.trim();
            }
            return phoneDigits ? `+${phoneDigits}` : 'Kontak';
          };

          if (client && client.pupPage && !isPupPageDetached(client)) {
            const evaluated = await withTimeout(
              client.pupPage.evaluate(async () => {
                const w = window as unknown as {
                  Store?: Record<string, Record<string, unknown> | undefined>;
                  require?: (name: string) => Record<string, unknown> | undefined;
                };
                const safeReq = (mod: string): Record<string, unknown> | null => {
                  try {
                    return typeof w.require === 'function' ? ((w.require(mod) as Record<string, unknown>) || null) : null;
                  } catch {
                    return null;
                  }
                };
                const toArr = (col: unknown): Array<Record<string, unknown>> => {
                  if (!col || typeof col !== 'object') return [];
                  if (Array.isArray(col)) return col as Array<Record<string, unknown>>;
                  const c = col as Record<string, unknown>;
                  if (typeof c.getModelsArray === 'function') {
                    try {
                      const r = (c.getModelsArray as () => unknown)();
                      return Array.isArray(r) ? (r as Array<Record<string, unknown>>) : [];
                    } catch {
                      return [];
                    }
                  }
                  if (Array.isArray(c.models)) return c.models as Array<Record<string, unknown>>;
                  if (Array.isArray(c._models)) return c._models as Array<Record<string, unknown>>;
                  if (c.byId && typeof c.byId === 'object') {
                    return Object.values(c.byId as Record<string, unknown>).filter((v): v is Record<string, unknown> => Boolean(v && typeof v === 'object'));
                  }
                  return [];
                };
                const getIdStr = (val: unknown): string => {
                  if (!val) return '';
                  if (typeof val === 'string') return val;
                  if (typeof val === 'object') {
                    const o = val as { _serialized?: string; user?: string; server?: string; toString?: () => string };
                    if (typeof o._serialized === 'string' && o._serialized) return o._serialized;
                    if (typeof o.user === 'string' && typeof o.server === 'string') return `${o.user}@${o.server}`;
                  }
                  return '';
                };

                const waCollections = safeReq('WAWebCollections');
                const waStatusMod = safeReq('WAWebStatusCollection');
                const waContactMod = safeReq('WAWebContactCollection');
                const waChatMod = safeReq('WAWebChatCollection');
                const waMsgMod = safeReq('WAWebMsgCollection');
                const waLidUtilsMod = safeReq('WAWebLidUtils');
                const waApiContactMod = safeReq('WAWebApiContact');
                const waWidFactoryMod = safeReq('WAWebWidFactory');

                const contactColl =
                  (waContactMod?.ContactCollection as Record<string, unknown> | undefined) ||
                  (waCollections?.Contact as Record<string, unknown> | undefined) ||
                  (w.Store?.Contact as Record<string, unknown> | undefined) ||
                  null;
                const chatCollEarly =
                  (waChatMod?.ChatCollection as Record<string, unknown> | undefined) ||
                  (waCollections?.Chat as Record<string, unknown> | undefined) ||
                  (w.Store?.Chat as Record<string, unknown> | undefined) ||
                  null;
                const lidUtils =
                  (w.Store?.LidUtils as Record<string, unknown> | undefined) ||
                  (waLidUtilsMod as Record<string, unknown> | null) ||
                  null;
                const apiContact =
                  (w.Store?.ApiContact as Record<string, unknown> | undefined) ||
                  (waApiContactMod as Record<string, unknown> | null) ||
                  null;
                const widFactory =
                  (w.Store?.WidFactory as Record<string, unknown> | undefined) ||
                  (waWidFactoryMod as Record<string, unknown> | null) ||
                  null;

                const isRealName = (v: unknown): string => {
                  if (typeof v !== 'string') return '';
                  const s = v.trim();
                  if (!s || s === 'Kontak' || /^[+0-9\s\-()]+$/.test(s)) return '';
                  return s;
                };

                const lidToPhoneDigitsMap = new Map<string, string>();
                const resolveAuthorPhoneDigits = async (authorId: string, contactObj?: Record<string, unknown> | null): Promise<string> => {
                  if (authorId.endsWith('@c.us') || authorId.endsWith('@s.whatsapp.net')) {
                    return authorId.split('@')[0].replace(/[^0-9]/g, '');
                  }
                  if (!authorId.endsWith('@lid')) return '';
                  if (lidToPhoneDigitsMap.has(authorId)) return lidToPhoneDigitsMap.get(authorId) || '';
                  let digits = '';
                  const checkObj = (c: Record<string, unknown> | null | undefined) => {
                    if (!c || digits) return;
                    const pnStr = getIdStr(c.phoneNumber || c.__x_phoneNumber || c.pn);
                    if (pnStr && (pnStr.endsWith('@c.us') || pnStr.endsWith('@s.whatsapp.net'))) {
                      digits = pnStr.split('@')[0].replace(/[^0-9]/g, '');
                    }
                  };
                  checkObj(contactObj);
                  if (!digits && contactColl && typeof contactColl.get === 'function') {
                    try {
                      checkObj((contactColl.get as (id: string) => Record<string, unknown> | undefined)(authorId));
                    } catch {
                      // ignore
                    }
                  }
                  if (!digits && (lidUtils || apiContact)) {
                    let wid: unknown = authorId;
                    if (widFactory && typeof widFactory.createWid === 'function') {
                      try {
                        wid = (widFactory.createWid as (s: string) => unknown)(authorId);
                      } catch {
                        wid = authorId;
                      }
                    }
                    if (!digits && lidUtils && typeof lidUtils.getPhoneNumber === 'function') {
                      try {
                        const pn = await (lidUtils.getPhoneNumber as (w: unknown) => Promise<unknown>)(wid);
                        const pnStr = getIdStr(pn);
                        if (pnStr && !pnStr.endsWith('@lid')) digits = pnStr.split('@')[0].replace(/[^0-9]/g, '');
                      } catch {
                        // ignore
                      }
                    }
                    if (!digits && apiContact && typeof apiContact.getPhoneNumber === 'function') {
                      try {
                        const pn = await (apiContact.getPhoneNumber as (w: unknown) => Promise<unknown>)(wid);
                        const pnStr = getIdStr(pn);
                        if (pnStr && !pnStr.endsWith('@lid')) digits = pnStr.split('@')[0].replace(/[^0-9]/g, '');
                      } catch {
                        // ignore
                      }
                    }
                  }
                  lidToPhoneDigitsMap.set(authorId, digits);
                  return digits;
                };

                const resolveNameFromContact = (
                  authorId: string,
                  fallbackObj?: Record<string, unknown> | null,
                  resolvedDigits?: string,
                ): string => {
                  const pick = (c: Record<string, unknown> | null | undefined): string => {
                    if (!c) return '';
                    return (
                      isRealName(c.name) ||
                      isRealName(c.shortName) ||
                      isRealName(c.pushname) ||
                      isRealName(c.formattedName) ||
                      isRealName(c.verifiedName) ||
                      isRealName(c.formattedTitle) ||
                      ''
                    );
                  };
                  const direct = pick(fallbackObj);
                  if (direct) return direct;
                  const lookupIds = [authorId];
                  if (resolvedDigits) lookupIds.push(`${resolvedDigits}@c.us`, `${resolvedDigits}@s.whatsapp.net`);
                  for (const lid of lookupIds) {
                    if (contactColl && typeof contactColl.get === 'function') {
                      try {
                        const resolved = pick((contactColl.get as (id: string) => Record<string, unknown> | undefined)(lid));
                        if (resolved) return resolved;
                      } catch {
                        // ignore
                      }
                    }
                    if (chatCollEarly && typeof chatCollEarly.get === 'function') {
                      try {
                        const ch = (chatCollEarly.get as (id: string) => Record<string, unknown> | undefined)(lid);
                        const resolved = pick(ch) || pick((ch?.contact as Record<string, unknown> | undefined) || null);
                        if (resolved) return resolved;
                      } catch {
                        // ignore
                      }
                    }
                  }
                  return '';
                };

                type EvalStoryItem = {
                  id: string;
                  type: string;
                  body: string;
                  caption: string;
                  backgroundColor: string;
                  timestamp: number;
                  isFromMe: boolean;
                  hasMedia: boolean;
                  viewed: boolean;
                  mimetype: string;
                  thumbnail: string | null;
                };
                const grouped = new Map<
                  string,
                  {
                    authorId: string;
                    name: string;
                    phoneDigits: string;
                    unreadHint: boolean;
                    itemsMap: Map<string, EvalStoryItem>;
                  }
                >();

                const upsertStoryMsg = (
                  authorRaw: string,
                  m: Record<string, unknown>,
                  contactObj?: Record<string, unknown> | null,
                  parentUnread?: boolean,
                ) => {
                  if (!authorRaw || authorRaw === 'status@broadcast' || authorRaw.endsWith('@newsletter')) return;
                  const idRaw = getIdStr(m.id || m.__x_id);
                  if (!idRaw) return;
                  const idObj = (m.id && typeof m.id === 'object' ? m.id : {}) as { fromMe?: boolean };
                  const type = String(m.type || m.__x_type || 'chat');
                  if (type === 'revoked' || type === 'gp2' || type === 'e2e_notification' || type === 'protocol') return;
                  const rawBg = m.backgroundColor ?? m.__x_backgroundColor;
                  const bgNum = typeof rawBg === 'number' ? rawBg : null;
                  const bgHex =
                    bgNum !== null
                      ? `#${(bgNum & 0xffffff).toString(16).padStart(6, '0')}`
                      : typeof rawBg === 'string' && /^#[0-9a-fA-F]{6}$/.test(rawBg)
                        ? rawBg
                        : '#075e54';
                  const hasMedia = type === 'image' || type === 'video' || Boolean(m.isMedia || m.mediaData);
                  const rawBody = typeof m.body === 'string' ? m.body : '';
                  const safeBody = hasMedia ? '' : rawBody.slice(0, 600);
                  const safeCaption = typeof m.caption === 'string' ? m.caption.slice(0, 400) : '';
                  const isFromMe = Boolean(idObj.fromMe || m.fromMe);
                  const viewed = Boolean(m.viewed || m.isViewed || (parentUnread === false && !isFromMe));
                  const rawTs = Number(m.t || m.timestamp || m.__x_t || 0);
                  const ts = rawTs > 1e12 ? Math.floor(rawTs / 1000) : rawTs;
                  const mime = typeof m.mimetype === 'string' ? m.mimetype : '';
                  const mediaDataObj = (m.mediaData && typeof m.mediaData === 'object' ? m.mediaData : null) as { preview?: { _b64?: string } } | null;
                  let inlineThumb: string | null = null;
                  if (hasMedia) {
                    const prevB64 = typeof mediaDataObj?.preview?._b64 === 'string' ? mediaDataObj.preview._b64 : '';
                    const bodyB64 = !prevB64 && rawBody.length > 80 && rawBody.length < 48000 && !rawBody.includes(' ') ? rawBody : '';
                    const chosenB64 = prevB64 && prevB64.length < 48000 ? prevB64 : bodyB64;
                    if (chosenB64) {
                      inlineThumb = `data:image/jpeg;base64,${chosenB64}`;
                    }
                  }

                  let g = grouped.get(authorRaw);
                  if (!g) {
                    const phoneDigits = authorRaw.endsWith('@c.us') ? authorRaw.split('@')[0].replace(/[^0-9]/g, '') : '';
                    const resolvedName = resolveNameFromContact(authorRaw, contactObj);
                    g = {
                      authorId: authorRaw,
                      name: resolvedName || (phoneDigits ? `+${phoneDigits}` : 'Kontak'),
                      phoneDigits,
                      unreadHint: Boolean(parentUnread),
                      itemsMap: new Map(),
                    };
                    grouped.set(authorRaw, g);
                  } else if (g.name === 'Kontak' || g.name.startsWith('+')) {
                    const betterName = resolveNameFromContact(authorRaw, contactObj);
                    if (betterName) g.name = betterName;
                  }
                  if (parentUnread) g.unreadHint = true;
                  if (!g.itemsMap.has(idRaw)) {
                    g.itemsMap.set(idRaw, {
                      id: idRaw,
                      type,
                      body: safeBody,
                      caption: safeCaption,
                      backgroundColor: bgHex,
                      timestamp: ts,
                      isFromMe,
                      hasMedia,
                      viewed,
                      mimetype: mime,
                      thumbnail: inlineThumb,
                    });
                  }
                };

                // Layer A: Cek semua koleksi Status WA Web terbaru
                const statusCollections: Array<Record<string, unknown>> = [];
                const maybePushColl = (c: unknown) => {
                  if (c && typeof c === 'object' && !statusCollections.includes(c as Record<string, unknown>)) {
                    statusCollections.push(c as Record<string, unknown>);
                  }
                };
                const waStatusV3Mod = safeReq('WAWebStatusV3Collection');
                const waStatusUtilsMod = safeReq('WAWebStatusUtils');
                maybePushColl(w.Store?.StatusV3);
                maybePushColl(w.Store?.Status);
                maybePushColl(waStatusMod?.StatusV3Collection);
                maybePushColl(waStatusMod?.StatusCollection);
                maybePushColl(waStatusV3Mod?.StatusV3Collection);
                maybePushColl(waStatusV3Mod?.StatusCollection);
                maybePushColl(waStatusUtilsMod?.StatusV3Collection);
                maybePushColl(waCollections?.StatusV3);
                maybePushColl(waCollections?.Status);

                const scanStatusCollections = (scList: Array<Record<string, unknown>>) => {
                  for (const sc of scList) {
                    const entries = toArr(sc);
                    if (typeof sc.getMyStatus === 'function') {
                      try {
                        const mine = (sc.getMyStatus as () => Record<string, unknown> | null)();
                        if (mine && !entries.includes(mine)) entries.unshift(mine);
                      } catch {
                        // ignore
                      }
                    }
                    if (entries.length === 0) {
                      for (const fnName of ['load', 'fetch', 'sync', 'getStatus', 'fetchStatus'] as const) {
                        const fn = sc[fnName];
                        if (typeof fn === 'function') {
                          try {
                            const res = (fn as () => unknown).call(sc);
                            if (Array.isArray(res)) entries.push(...(res as Array<Record<string, unknown>>));
                            else entries.push(...toArr(sc));
                            if (entries.length > 0) break;
                          } catch {
                            // ignore
                          }
                        }
                      }
                    }
                    for (const entry of entries) {
                      const authorRaw = getIdStr(entry.id || entry.__x_id || entry.author || entry.contact);
                      if (!authorRaw || authorRaw === 'status@broadcast') continue;
                      const contactObj = (entry.contact || entry.senderObj || null) as Record<string, unknown> | null;
                      const parentUnread =
                        typeof entry.unreadCount === 'number' ? entry.unreadCount > 0 : typeof entry.hasUnread === 'boolean' ? entry.hasUnread : undefined;
                      const msgList = toArr(entry.msgs || entry.messages || entry.statusMessages || entry.__x_msgs);
                      for (const m of msgList.slice(-25)) {
                        upsertStoryMsg(authorRaw, m, contactObj, parentUnread);
                      }
                      for (const singleKey of ['msg', 'latestStatus', '__x_latestStatus', 'lastMessage', 'lastReceivedKey'] as const) {
                        const single = entry[singleKey];
                        if (single && typeof single === 'object') {
                          upsertStoryMsg(authorRaw, single as Record<string, unknown>, contactObj, parentUnread);
                        }
                      }
                    }
                  }
                };

                scanStatusCollections(statusCollections);

                // Webpack chunk scan: jalankan setiap kali hasil masih kosong (bahkan jika koleksi kosong sudah ada!)
                if (grouped.size === 0) {
                  const wpExtraColls: Array<Record<string, unknown>> = [];
                  const maybePushExtra = (c: unknown) => {
                    if (c && typeof c === 'object' && !statusCollections.includes(c as Record<string, unknown>) && !wpExtraColls.includes(c as Record<string, unknown>)) {
                      wpExtraColls.push(c as Record<string, unknown>);
                    }
                  };
                  try {
                    const wpChunk = (window as unknown as { webpackChunkwhatsapp_web_client?: unknown[] }).webpackChunkwhatsapp_web_client;
                    if (Array.isArray(wpChunk)) {
                      const scanId = `__wantap_status_scan_${Date.now()}`;
                      wpChunk.push([
                        [scanId],
                        {},
                        (wpReq: { c?: Record<string, { exports?: Record<string, unknown> }> }) => {
                          if (!wpReq || !wpReq.c) return;
                          for (const mod of Object.values(wpReq.c)) {
                            const exp = mod?.exports;
                            if (!exp || typeof exp !== 'object') continue;
                            if (exp.StatusV3Collection) maybePushExtra(exp.StatusV3Collection);
                            if (exp.StatusCollection) maybePushExtra(exp.StatusCollection);
                            if (exp.StatusV4Collection) maybePushExtra(exp.StatusV4Collection);
                            for (const [k, val] of Object.entries(exp)) {
                              if (val && typeof val === 'object') {
                                const obj = val as Record<string, unknown>;
                                if (
                                  (typeof obj.getMyStatus === 'function' && typeof obj.getModelsArray === 'function') ||
                                  (/status.*collection/i.test(k) && typeof obj.getModelsArray === 'function')
                                ) {
                                  maybePushExtra(obj);
                                }
                              }
                            }
                          }
                        },
                      ]);
                    }
                  } catch {
                    // ignore
                  }
                  if (wpExtraColls.length > 0) {
                    statusCollections.push(...wpExtraColls);
                    scanStatusCollections(wpExtraColls);
                  }
                }

                // Trigger async sync singkat bila koleksi ada tapi masih kosong
                if (grouped.size === 0 && statusCollections.length > 0) {
                  for (const sc of statusCollections.slice(0, 4)) {
                    for (const fnName of ['load', 'fetch', 'sync'] as const) {
                      const fn = sc[fnName];
                      if (typeof fn === 'function') {
                        try {
                          await Promise.race([
                            Promise.resolve((fn as () => unknown).call(sc)),
                            new Promise((resolve) => setTimeout(resolve, 1500)),
                          ]);
                          scanStatusCollections([sc]);
                          if (grouped.size > 0) break;
                        } catch {
                          // ignore
                        }
                      }
                    }
                    if (grouped.size > 0) break;
                  }
                }
                const layerACount = grouped.size;

                // Layer B: Cek chat 'status@broadcast' langsung di ChatCollection
                const chatColl =
                  (waChatMod?.ChatCollection as Record<string, unknown> | undefined) ||
                  (waCollections?.Chat as Record<string, unknown> | undefined) ||
                  (w.Store?.Chat as Record<string, unknown> | undefined) ||
                  null;
                const statusChats: Array<Record<string, unknown>> = [];
                if (chatColl && typeof chatColl.get === 'function') {
                  try {
                    const direct = (chatColl.get as (id: string) => Record<string, unknown> | undefined)('status@broadcast');
                    if (direct) statusChats.push(direct);
                  } catch {
                    // ignore
                  }
                }
                if (statusChats.length === 0 && chatColl) {
                  for (const ch of toArr(chatColl)) {
                    const cid = getIdStr(ch.id || ch.__x_id);
                    if (cid === 'status@broadcast' || Boolean(ch.isStatus)) statusChats.push(ch);
                  }
                }
                for (const statusChat of statusChats) {
                  try {
                    let msgList = toArr(statusChat.msgs || statusChat.messages);
                    if (msgList.length === 0 && typeof statusChat.loadEarlierMsgs === 'function') {
                      try {
                        await Promise.race([
                          Promise.resolve((statusChat.loadEarlierMsgs as () => unknown).call(statusChat)),
                          new Promise((resolve) => setTimeout(resolve, 1600)),
                        ]);
                        msgList = toArr(statusChat.msgs || statusChat.messages);
                      } catch {
                        // ignore
                      }
                    }
                    for (const m of msgList.slice(-150)) {
                      const authorRaw = getIdStr(m.author || m.__x_author || m.from || (m.senderObj as Record<string, unknown> | undefined)?.id);
                      upsertStoryMsg(authorRaw, m, (m.senderObj || null) as Record<string, unknown> | null);
                    }
                  } catch {
                    // ignore
                  }
                }
                const layerBCount = grouped.size - layerACount;

                // Layer C: Pindai langsung MsgCollection untuk pesan ber-flag status / remote status@broadcast
                const msgColl =
                  (waMsgMod?.MsgCollection as Record<string, unknown> | undefined) ||
                  (waCollections?.Msg as Record<string, unknown> | undefined) ||
                  (w.Store?.Msg as Record<string, unknown> | undefined) ||
                  null;
                const allMsgs = toArr(msgColl);
                for (const m of allMsgs) {
                  const idRaw = getIdStr(m.id || m.__x_id);
                  const idObj = (m.id && typeof m.id === 'object' ? m.id : {}) as { remote?: string | { _serialized?: string } };
                  const remoteStr = getIdStr(idObj.remote || m.to);
                  const fromStr = getIdStr(m.from);
                  const isStatusMsg = Boolean(
                    m.isStatus ||
                      m.isStatusV3 ||
                      remoteStr === 'status@broadcast' ||
                      fromStr === 'status@broadcast' ||
                      idRaw.includes('status@broadcast'),
                  );
                  if (!isStatusMsg) continue;
                  const authorRaw = getIdStr(m.author || m.__x_author || (m.senderObj as Record<string, unknown> | undefined)?.id || (fromStr !== 'status@broadcast' ? fromStr : ''));
                  upsertStoryMsg(authorRaw, m, (m.senderObj || null) as Record<string, unknown> | null);
                }
                const layerCCount = grouped.size - layerACount - layerBCount;

                // Layer D: Fallback IndexedDB 'model-storage' (48 jam terakhir) jika status belum ter-hydrate ke memori
                let layerDCount = 0;
                if (grouped.size === 0 && typeof indexedDB !== 'undefined' && typeof indexedDB.open === 'function') {
                  try {
                    const beforeD = grouped.size;
                    await Promise.race([
                      new Promise<void>((resolve) => {
                        let settled = false;
                        const done = () => { if (!settled) { settled = true; resolve(); } };
                        const req = indexedDB.open('model-storage');
                        req.onerror = done;
                        req.onblocked = done;
                        req.onsuccess = () => {
                          try {
                            const db = req.result;
                            const storeNames = Array.from(db.objectStoreNames || []).filter((n) => /(msg|message|status)/i.test(n)).slice(0, 3);
                            if (!storeNames.length) {
                              db.close();
                              done();
                              return;
                            }
                            const cutoffSec = Math.floor(Date.now() / 1000) - 48 * 3600;
                            let remaining = storeNames.length;
                            const finishOne = () => {
                              remaining -= 1;
                              if (remaining <= 0) {
                                try { db.close(); } catch { /* ignore */ }
                                done();
                              }
                            };
                            for (const sn of storeNames) {
                              try {
                                const tx = db.transaction(sn, 'readonly');
                                const store = tx.objectStore(sn);
                                let scanned = 0;
                                const cursorReq = store.openCursor(null, 'prev');
                                cursorReq.onerror = finishOne;
                                cursorReq.onsuccess = () => {
                                  const cursor = cursorReq.result;
                                  if (!cursor || scanned >= 800) {
                                    finishOne();
                                    return;
                                  }
                                  scanned += 1;
                                  const val = cursor.value as Record<string, unknown> | null;
                                  if (val && typeof val === 'object') {
                                    const idStr = getIdStr(val.id);
                                    const fromStr = getIdStr(val.from);
                                    const toStr = getIdStr(val.to);
                                    const rawT = Number(val.t || val.timestamp || 0);
                                    const tSec = rawT > 1e12 ? Math.floor(rawT / 1000) : rawT;
                                    const isSt = Boolean(
                                      sn.toLowerCase().includes('status') ||
                                        val.isStatus ||
                                        val.isStatusV3 ||
                                        idStr.includes('status@broadcast') ||
                                        fromStr === 'status@broadcast' ||
                                        toStr === 'status@broadcast',
                                    );
                                    if (isSt && (!tSec || tSec >= cutoffSec)) {
                                      const authorRaw = getIdStr(val.author || (fromStr !== 'status@broadcast' ? fromStr : '') || val.sender);
                                      if (authorRaw && authorRaw !== 'status@broadcast') {
                                        upsertStoryMsg(authorRaw, val, null);
                                      }
                                    }
                                  }
                                  cursor.continue();
                                };
                              } catch {
                                finishOne();
                              }
                            }
                          } catch {
                            done();
                          }
                        };
                      }),
                      new Promise<void>((resolve) => setTimeout(resolve, 2600)),
                    ]);
                    layerDCount = grouped.size - beforeD;
                  } catch {
                    // ignore
                  }
                }

                const out: Array<{
                  authorId: string;
                  name: string;
                  phoneDigits: string;
                  hasUnviewed: boolean;
                  latestTimestamp: number;
                  items: EvalStoryItem[];
                }> = [];

                for (const g of grouped.values()) {
                  const items = Array.from(g.itemsMap.values()).sort((a, b) => a.timestamp - b.timestamp).slice(-15);
                  if (!items.length) continue;
                  const resolvedDigits = g.phoneDigits || (await resolveAuthorPhoneDigits(g.authorId));
                  const betterName =
                    isRealName(g.name) || resolveNameFromContact(g.authorId, null, resolvedDigits);
                  out.push({
                    authorId: g.authorId,
                    name: betterName || (resolvedDigits ? `+${resolvedDigits}` : 'Kontak'),
                    phoneDigits: resolvedDigits,
                    hasUnviewed: items.some((it) => !it.viewed && !it.isFromMe) || g.unreadHint,
                    latestTimestamp: items[items.length - 1]?.timestamp || 0,
                    items,
                  });
                }
                return {
                  groups: out,
                  diag: {
                    colls: statusCollections.length,
                    layerA: layerACount,
                    layerB: layerBCount,
                    layerC: layerCCount,
                    layerD: layerDCount,
                    msgCollSize: allMsgs.length,
                  },
                };
              }),
              10000,
              'getStories',
            ).catch(() => null);

            if (evaluated === null) {
              evaluatedTimedOut = true;
            } else {
              const diag = evaluated.diag;
              console.log(
                `[STORIES][${targetSid}] colls=${diag.colls} A=${diag.layerA} B=${diag.layerB} C=${diag.layerC} D=${diag.layerD} msgs=${diag.msgCollSize} total=${evaluated.groups.length}`,
              );
              for (const g of evaluated.groups) {
                const picHit = rtSnap?.profilePicCache.get(g.authorId) || (g.phoneDigits ? rtSnap?.profilePicCache.get(`${g.phoneDigits}@c.us`) : undefined);
                const lidHit = !g.phoneDigits && g.authorId.endsWith('@lid') ? lidPhoneCache.get(g.authorId)?.digits : '';
                const resolvedDigits = g.phoneDigits || lidHit || '';
                rawGroups.push({
                  ...g,
                  phoneDigits: resolvedDigits,
                  name: pickBestStoryName(g.authorId, resolvedDigits, g.name),
                  profilePicUrl: picHit?.url || null,
                });
              }
            }
          }

          // Jika evaluate gagal/timeout & kita punya cache lama, kembalikan cache (JANGAN timpa dengan [])
          if (evaluatedTimedOut && cached && cached.list.length > 0) {
            return { stories: cached.list, stale: true };
          }

          // Layer E: Gabungkan story live yang tertangkap event message_create khusus sesi ini
          const liveMap = sessionLiveStoriesMap.get(targetSid);
          let layerECount = 0;
          if (liveMap && liveMap.size > 0) {
            const cutoffSec = Math.floor((Date.now() - LIVE_STORY_TTL_MS) / 1000);
            for (const [k, entry] of liveMap.entries()) {
              if (entry.item.timestamp > 0 && entry.item.timestamp < cutoffSec) {
                liveMap.delete(k);
                continue;
              }
              layerECount += 1;
              const resolvedDigits = entry.phoneDigits || (entry.authorId.endsWith('@lid') ? lidPhoneCache.get(entry.authorId)?.digits || '' : '');
              const picHit = rtSnap?.profilePicCache.get(entry.authorId) || (resolvedDigits ? rtSnap?.profilePicCache.get(`${resolvedDigits}@c.us`) : undefined);
              rawGroups.push({
                authorId: entry.authorId,
                name: pickBestStoryName(entry.authorId, resolvedDigits, entry.name),
                phoneDigits: resolvedDigits,
                profilePicUrl: picHit?.url || null,
                hasUnviewed: !entry.item.viewed && !entry.item.isFromMe,
                latestTimestamp: entry.item.timestamp,
                items: [entry.item],
              });
            }
            if (layerECount > 0) {
              console.log(`[STORIES][${targetSid}] LayerE(live)=${layerECount}`);
            }
          }

          // Layer F: Buka sementara tab Status di DOM WhatsApp Web untuk memaksa hidrasi & scrape daftar Terbaru + Telah dilihat
          if (
            rawGroups.length === 0 &&
            !currentScan.isActive &&
            !currentSend.isActive &&
            client &&
            client.pupPage &&
            !isPupPageDetached(client)
          ) {
            const hydrated = await withTimeout(
              client.pupPage.evaluate(async () => {
                const findNavBtn = (patterns: RegExp[], testIds: string[], iconMatches: string[]): HTMLElement | null => {
                  for (const tid of testIds) {
                    const el = document.querySelector(`[data-testid="${tid}"]`);
                    if (el) return ((el.closest('button, [role="button"]') || el) as HTMLElement);
                  }
                  const buttons = Array.from(document.querySelectorAll('button, [role="button"], [role="tab"]')) as HTMLElement[];
                  for (const btn of buttons) {
                    const lbl = `${btn.getAttribute('aria-label') || ''} ${btn.getAttribute('title') || ''}`.trim();
                    if (lbl && patterns.some((re) => re.test(lbl))) return btn;
                  }
                  for (const ic of iconMatches) {
                    const iconEl = document.querySelector(`[data-icon*="${ic}"]`);
                    if (iconEl) return ((iconEl.closest('button, [role="button"], [role="tab"]') || iconEl) as HTMLElement);
                  }
                  return null;
                };
                const statusBtn = findNavBtn(
                  [/\bstatus\b/i, /\bpembaruan\b/i, /\bupdates\b/i],
                  ['status-v3-unread', 'menu-bar-status', 'status'],
                  ['status-v3-unread', 'status-outline', 'status-refreshed', 'status-filled'],
                );
                const chatsBtn = findNavBtn(
                  [/\bchats?\b/i, /\bobrolan\b/i],
                  ['menu-bar-chats', 'chats'],
                  ['chat-filled-refreshed', 'chat-outline', 'chat-filled', 'chat'],
                );
                const toArr = (col: unknown): Array<Record<string, unknown>> => {
                  if (!col || typeof col !== 'object') return [];
                  if (Array.isArray(col)) return col as Array<Record<string, unknown>>;
                  const c = col as Record<string, unknown>;
                  if (typeof c.getModelsArray === 'function') {
                    try { const r = (c.getModelsArray as () => unknown)(); return Array.isArray(r) ? (r as Array<Record<string, unknown>>) : []; } catch { return []; }
                  }
                  if (Array.isArray(c.models)) return c.models as Array<Record<string, unknown>>;
                  if (Array.isArray(c._models)) return c._models as Array<Record<string, unknown>>;
                  return [];
                };
                const getIdStr = (val: unknown): string => {
                  if (!val) return '';
                  if (typeof val === 'string') return val;
                  const o = val as { _serialized?: string; user?: string; server?: string };
                  if (typeof o._serialized === 'string' && o._serialized) return o._serialized;
                  if (typeof o.user === 'string' && typeof o.server === 'string') return `${o.user}@${o.server}`;
                  return '';
                };
                const readStoreStatuses = () => {
                  const w = window as unknown as { Store?: Record<string, Record<string, unknown> | undefined>; require?: (n: string) => Record<string, unknown> | undefined };
                  const safeReq = (n: string) => { try { return typeof w.require === 'function' ? w.require(n) : null; } catch { return null; } };
                  const colls = [
                    w.Store?.StatusV3,
                    w.Store?.Status,
                    safeReq('WAWebStatusCollection')?.StatusV3Collection,
                    safeReq('WAWebStatusCollection')?.StatusCollection,
                    safeReq('WAWebStatusV3Collection')?.StatusV3Collection,
                    safeReq('WAWebCollections')?.StatusV3,
                  ].filter(Boolean);
                  const found: Array<{ authorId: string; name: string; phoneDigits: string; hasUnviewed: boolean; latestTimestamp: number; items: Array<{ id: string; type: string; body: string; caption: string; backgroundColor: string; timestamp: number; isFromMe: boolean; hasMedia: boolean; viewed: boolean; mimetype: string; thumbnail: string | null }> }> = [];
                  for (const sc of colls) {
                    for (const entry of toArr(sc)) {
                      const authorId = getIdStr(entry.id || entry.__x_id || entry.author);
                      if (!authorId || authorId === 'status@broadcast') continue;
                      const msgs = toArr(entry.msgs || entry.messages || entry.__x_msgs);
                      if (!msgs.length) continue;
                      const contact = (entry.contact || entry.senderObj || {}) as Record<string, unknown>;
                      const phoneDigits = authorId.endsWith('@c.us') ? authorId.split('@')[0].replace(/[^0-9]/g, '') : '';
                      const name = String(contact.name || contact.shortName || contact.pushname || contact.formattedName || (phoneDigits ? `+${phoneDigits}` : 'Kontak'));
                      const parentUnread = typeof entry.unreadCount === 'number' ? entry.unreadCount > 0 : Boolean(entry.hasUnread);
                      const items = msgs.slice(-15).map((m) => {
                        const t = String(m.type || 'chat');
                        const rawTs = Number(m.t || m.timestamp || 0);
                        const ts = rawTs > 1e12 ? Math.floor(rawTs / 1000) : rawTs;
                        const hasMedia = t === 'image' || t === 'video' || Boolean(m.isMedia);
                        return {
                          id: getIdStr(m.id || m.__x_id),
                          type: t,
                          body: hasMedia ? '' : (typeof m.body === 'string' ? m.body.slice(0, 600) : ''),
                          caption: typeof m.caption === 'string' ? m.caption.slice(0, 400) : '',
                          backgroundColor: '#075e54',
                          timestamp: ts,
                          isFromMe: Boolean(m.fromMe),
                          hasMedia,
                          viewed: Boolean(m.viewed || m.isViewed || (!parentUnread && !m.fromMe)),
                          mimetype: typeof m.mimetype === 'string' ? m.mimetype : '',
                          thumbnail: null,
                        };
                      }).filter((it) => Boolean(it.id));
                      if (items.length) {
                        found.push({
                          authorId,
                          name,
                          phoneDigits,
                          hasUnviewed: items.some((it) => !it.viewed && !it.isFromMe) || parentUnread,
                          latestTimestamp: items[items.length - 1].timestamp || Math.floor(Date.now() / 1000),
                          items,
                        });
                      }
                    }
                    if (found.length) break;
                  }
                  return found;
                };

                try {
                  if (statusBtn) {
                    statusBtn.click();
                    for (let step = 0; step < 8; step += 1) {
                      await new Promise((r) => setTimeout(r, 300));
                      const mem = readStoreStatuses();
                      if (mem.length > 0) return { mode: 'store', groups: mem };
                    }
                  }
                  const memFinal = readStoreStatuses();
                  if (memFinal.length > 0) return { mode: 'store', groups: memFinal };

                  // Scrape DOM panel Status (Terbaru & Telah dilihat)
                  const domGroups: Array<{ authorId: string; name: string; phoneDigits: string; hasUnviewed: boolean; latestTimestamp: number; profilePicUrl: string | null; items: Array<{ id: string; type: string; body: string; caption: string; backgroundColor: string; timestamp: number; isFromMe: boolean; hasMedia: boolean; viewed: boolean; mimetype: string; thumbnail: string | null }> }> = [];
                  const panel = document.querySelector('#pane-side, [data-testid="status-list"], [role="region"], aside') || document.body;
                  const nodes = Array.from(panel.querySelectorAll('div, span, h2, h3, [role="listitem"], [role="button"]')) as HTMLElement[];
                  let currentViewed = false;
                  let sawSection = false;
                  const seenNames = new Set<string>();
                  const nowSec = Math.floor(Date.now() / 1000);
                  for (const el of nodes) {
                    const txt = (el.innerText || '').replace(/\s+/g, ' ').trim();
                    if (!txt || txt.length > 140) continue;
                    if (/^(terbaru|recent|recent updates|pembaruan terbaru)$/i.test(txt)) { currentViewed = false; sawSection = true; continue; }
                    if (/^(telah dilihat|dilihat|viewed|viewed updates|sudah dilihat)$/i.test(txt)) { currentViewed = true; sawSection = true; continue; }
                    if (!sawSection) continue;
                    if (el.getAttribute('role') !== 'listitem' && el.getAttribute('role') !== 'button') continue;
                    const lines = (el.innerText || '').split('\n').map((l) => l.trim()).filter(Boolean);
                    if (lines.length < 1) continue;
                    const candidateName = lines[0];
                    if (!candidateName || candidateName.length > 60) continue;
                    if (/^(status saya|my status|klik untuk menambahkan|click to add|bisu|muted|saluran|channels)$/i.test(candidateName)) continue;
                    if (seenNames.has(`${candidateName}|${currentViewed}`)) continue;
                    seenNames.add(`${candidateName}|${currentViewed}`);
                    const timeHint = lines.slice(1).join(' · ').slice(0, 80);
                    const img = el.querySelector('img');
                    const src = img && img.src && (img.src.startsWith('https://') || img.src.startsWith('data:image/')) ? img.src : null;
                    const slug = candidateName.toLowerCase().replace(/[^a-z0-9]+/g, '_').slice(0, 32) || `u${domGroups.length}`;
                    const ts = nowSec - domGroups.length;
                    domGroups.push({
                      authorId: `dom-author:${slug}`,
                      name: candidateName,
                      phoneDigits: '',
                      profilePicUrl: src,
                      hasUnviewed: !currentViewed,
                      latestTimestamp: ts,
                      items: [
                        {
                          id: `dom-story:${slug}:${currentViewed ? 'viewed' : 'recent'}`,
                          type: 'chat',
                          body: timeHint
                            ? `Status ${candidateName} (${timeHint}) — ${currentViewed ? 'Sudah dilihat' : 'Belum dilihat'}`
                            : `Status ${candidateName} — ${currentViewed ? 'Sudah dilihat' : 'Belum dilihat'}`,
                          caption: 'Buka WhatsApp Web/HP untuk melihat media penuh.',
                          backgroundColor: currentViewed ? '#202c33' : '#005c4b',
                          timestamp: ts,
                          isFromMe: false,
                          hasMedia: false,
                          viewed: currentViewed,
                          mimetype: '',
                          thumbnail: null,
                        },
                      ],
                    });
                    if (domGroups.length >= 60) break;
                  }
                  return { mode: 'dom', groups: domGroups };
                } finally {
                  if (chatsBtn) {
                    try { chatsBtn.click(); } catch { /* ignore */ }
                  }
                }
              }),
              7000,
              'hydrateStatusTab',
            ).catch(() => null);
            if (hydrated && Array.isArray(hydrated.groups) && hydrated.groups.length > 0) {
              console.log(`[STORIES][${targetSid}] LayerF(${hydrated.mode})=${hydrated.groups.length}`);
              for (const g of hydrated.groups) {
                const picHit = rtSnap?.profilePicCache.get(g.authorId) || (g.phoneDigits ? rtSnap?.profilePicCache.get(`${g.phoneDigits}@c.us`) : undefined);
                rawGroups.push({
                  ...g,
                  name: pickBestStoryName(g.authorId, g.phoneDigits, g.name),
                  profilePicUrl: (g as { profilePicUrl?: string | null }).profilePicUrl || picHit?.url || null,
                });
              }
            }
          }

          // Fallback ringan via status@broadcast hanya jika seluruh layer masih kosong
          if (rawGroups.length === 0 && client && typeof client.getChatById === 'function') {
            try {
              const statusChat = await withTimeout(client.getChatById('status@broadcast'), 5000, 'statusChat');
              if (statusChat && typeof statusChat.fetchMessages === 'function') {
                const msgs = await withTimeout(statusChat.fetchMessages({ limit: 80 }), 6500, 'statusMessages');
                const map = new Map<string, CachedInboxStoryGroup>();
                for (const m of msgs) {
                  const authorId = String((m as unknown as { author?: string }).author || m.from || '');
                  if (!authorId || authorId === 'status@broadcast') continue;
                  const phoneDigits = authorId.endsWith('@c.us') ? authorId.split('@')[0].replace(/[^0-9]/g, '') : '';
                  let g = map.get(authorId);
                  if (!g) {
                    const resolvedDigits = phoneDigits || (authorId.endsWith('@lid') ? lidPhoneCache.get(authorId)?.digits || '' : '');
                    const picHit = rtSnap?.profilePicCache.get(authorId) || (resolvedDigits ? rtSnap?.profilePicCache.get(`${resolvedDigits}@c.us`) : undefined);
                    g = {
                      authorId,
                      name: pickBestStoryName(authorId, resolvedDigits, ''),
                      phoneDigits: resolvedDigits,
                      profilePicUrl: picHit?.url || null,
                      hasUnviewed: true,
                      latestTimestamp: 0,
                      items: [],
                    };
                    map.set(authorId, g);
                  }
                  const rawTs = Number(m.timestamp || 0);
                  const ts = rawTs > 1e12 ? Math.floor(rawTs / 1000) : rawTs;
                  const hasMedia = Boolean(m.hasMedia || m.type === 'image' || m.type === 'video');
                  g.items.push({
                    id: String(m.id?._serialized || ''),
                    type: String(m.type || 'chat'),
                    body: hasMedia ? '' : (typeof m.body === 'string' ? m.body.slice(0, 600) : ''),
                    caption: '',
                    backgroundColor: '#075e54',
                    timestamp: ts,
                    isFromMe: Boolean(m.fromMe),
                    hasMedia,
                    viewed: false,
                    mimetype: '',
                    thumbnail: null,
                  });
                  g.latestTimestamp = Math.max(g.latestTimestamp, ts);
                }
                rawGroups.push(...map.values());
              }
            } catch {
              // status@broadcast unavailable
            }
          }

          if (rawGroups.length === 0 && cached && cached.list.length > 0 && evaluatedTimedOut) {
            return { stories: cached.list, stale: true };
          }

          // Gabungkan grup story jika ada @lid & @c.us milik nomor yang sama
          const mergedByKey = new Map<string, CachedInboxStoryGroup>();
          for (const g of rawGroups) {
            const mergeKey = g.phoneDigits && g.phoneDigits.length >= 7 ? `pn:${g.phoneDigits}` : `id:${g.authorId}`;
            const existing = mergedByKey.get(mergeKey);
            if (!existing) {
              mergedByKey.set(mergeKey, { ...g, name: pickBestStoryName(g.authorId, g.phoneDigits, g.name) });
            } else {
              const seenIds = new Set(existing.items.map((it) => it.id));
              for (const it of g.items) {
                if (!seenIds.has(it.id)) existing.items.push(it);
              }
              existing.items.sort((a, b) => a.timestamp - b.timestamp);
              existing.latestTimestamp = Math.max(existing.latestTimestamp, g.latestTimestamp);
              existing.hasUnviewed = existing.hasUnviewed || g.hasUnviewed;
              existing.profilePicUrl = existing.profilePicUrl || g.profilePicUrl;
              existing.name = pickBestStoryName(existing.authorId, existing.phoneDigits || g.phoneDigits, isReadableName(existing.name) ? existing.name : g.name);
            }
          }
          rawGroups.length = 0;
          rawGroups.push(...mergedByKey.values());

          rawGroups.sort((a, b) => {
            if (a.hasUnviewed !== b.hasUnviewed) return a.hasUnviewed ? -1 : 1;
            return b.latestTimestamp - a.latestTimestamp;
          });

          if (rawGroups.length > 0) {
            sessionStoriesCache.set(targetSid, { list: rawGroups, expiresAt: Date.now() + STORY_LIST_CACHE_TTL_MS });
          } else if (!cached || cached.list.length === 0) {
            // Jangan cache daftar kosong selama 90 detik agar story yang baru tersinkron langsung tampil
            sessionStoriesCache.set(targetSid, { list: [], expiresAt: Date.now() + STORY_EMPTY_CACHE_TTL_MS });
          }

          // Perkaya avatar, nama kontak asli, & nomor @lid di background menggunakan event ringan `inbox_stories_meta`
          if (rawGroups.length > 0) {
            void (async () => {
              try {
                const updates: Array<{ authorId: string; name?: string; phoneDigits?: string; profilePicUrl?: string | null }> = [];
                const lidAuthors = rawGroups.filter((g) => !g.phoneDigits && g.authorId.endsWith('@lid')).map((g) => g.authorId);
                if (lidAuthors.length > 0) {
                  await resolveLidPhonesBatch(lidAuthors).catch(() => new Map());
                  for (const g of rawGroups) {
                    if (!g.phoneDigits && g.authorId.endsWith('@lid')) {
                      const resolved = lidPhoneCache.get(g.authorId)?.digits;
                      if (resolved) {
                        g.phoneDigits = resolved;
                        g.name = pickBestStoryName(g.authorId, resolved, g.name);
                        updates.push({ authorId: g.authorId, name: g.name, phoneDigits: g.phoneDigits });
                      }
                    }
                  }
                }
                // Cari nama kontak asli bagi story yang namanya masih berupa angka / 'Kontak'
                const needNames = rawGroups.filter((g) => !isReadableName(g.name) && (g.phoneDigits || g.authorId)).slice(0, 15);
                if (needNames.length > 0 && client && typeof client.getContactById === 'function') {
                  for (const g of needNames) {
                    if (targetSid !== activeSessionId) break;
                    try {
                      const lookupId = g.phoneDigits ? `${g.phoneDigits}@c.us` : g.authorId;
                      const cObj = await withTimeout(client.getContactById(lookupId), 2000, 'storyContactName');
                      const realName = String(cObj?.name || cObj?.shortName || cObj?.pushname || '').trim();
                      if (isReadableName(realName)) {
                        g.name = realName;
                        updates.push({ authorId: g.authorId, name: realName, phoneDigits: g.phoneDigits || undefined });
                      }
                    } catch {
                      // ignore
                    }
                  }
                }
                const missingPics = rawGroups.filter((g) => !g.profilePicUrl).slice(0, 12);
                for (let i = 0; i < missingPics.length; i += 4) {
                  if (targetSid !== activeSessionId) break;
                  const batch = missingPics.slice(i, i + 4);
                  await Promise.all(
                    batch.map(async (g) => {
                      try {
                        const pic = await withTimeout(getCachedProfilePicUrl(g.authorId, g.phoneDigits), 2000, 'storyPic');
                        if (pic) {
                          g.profilePicUrl = pic;
                          updates.push({ authorId: g.authorId, profilePicUrl: pic });
                        }
                      } catch {
                        // ignore
                      }
                    }),
                  );
                }
                if (updates.length > 0 && targetSid === activeSessionId) {
                  sessionStoriesCache.set(targetSid, { list: rawGroups, expiresAt: Date.now() + STORY_LIST_CACHE_TTL_MS });
                  socket.emit('inbox_stories_meta', { sessionId: targetSid, updates });
                }
              } catch {
                // ignore background error
              }
            })();
          }

          return { stories: rawGroups };
        } catch (err: unknown) {
          if (cached && cached.list.length > 0) {
            return { stories: cached.list, stale: true };
          }
          const msg = err instanceof Error ? err.message : String(err);
          return { stories: [], error: `Gagal memuat status/story: ${msg}` };
        }
      })();

      storiesFetchInFlight.set(targetSid, job);
      try {
        const result = await job;
        socket.emit('inbox_stories', { sessionId: targetSid, ...result });
      } finally {
        if (storiesFetchInFlight.get(targetSid) === job) {
          storiesFetchInFlight.delete(targetSid);
        }
      }
    });

    socket.on('inbox_get_story_media', async (payload: { storyId?: unknown } = {}) => {
      const targetSid = activeSessionId;
      const storyId = typeof payload.storyId === 'string' ? payload.storyId : '';
      if (!engineAvailable || !client || !isClientReady || !storyId) {
        socket.emit('inbox_story_media', { sessionId: targetSid, storyId, error: 'Story belum siap dimuat.' });
        return;
      }
      if (storyId.startsWith('dom-story:')) {
        socket.emit('inbox_story_media', { sessionId: targetSid, storyId, error: 'Status dibaca dari ringkasan WhatsApp Web. Buka di WhatsApp HP/Web untuk media penuh.' });
        return;
      }
      if (isPupPageDetached(client)) {
        handleTransientPuppeteerCrash('inbox_get_story_media.precheck', new Error('Attempted to use detached Frame (story media)'), targetSid);
        socket.emit('inbox_story_media', { sessionId: targetSid, storyId, error: 'Koneksi browser terputus sementara — Auto-Heal sedang memulihkan.' });
        return;
      }
      const cacheKey = `${targetSid}::${storyId}`;
      const hit = storyMediaMemoryCache.get(cacheKey);
      if (hit && hit.expiresAt > Date.now()) {
        socket.emit('inbox_story_media', {
          sessionId: targetSid,
          storyId,
          mimetype: hit.mimetype,
          dataUrl: hit.dataUrl,
          cached: true,
        });
        return;
      }
      const existingMediaJob = storyMediaInFlight.get(cacheKey);
      if (existingMediaJob) {
        const res = await existingMediaJob;
        socket.emit('inbox_story_media', { sessionId: targetSid, ...res });
        return;
      }
      const mediaJob = (async (): Promise<{ storyId: string; mimetype?: string; dataUrl?: string; error?: string }> => {
        try {
          let targetMsg: WhatsAppMessage | null = null;
          if (client && typeof client.getMessageById === 'function') {
            targetMsg = (await withTimeout(client.getMessageById(storyId), 4500, 'story.getMessageById').catch(() => null)) || null;
          }
          if (!targetMsg && client && typeof client.getChatById === 'function') {
            const statusChat = await withTimeout(client.getChatById('status@broadcast'), 5000, 'story.statusChat').catch(() => null);
            if (statusChat && typeof statusChat.fetchMessages === 'function') {
              const list = await withTimeout(statusChat.fetchMessages({ limit: 60 }), 6000, 'story.fetchMessages').catch(() => []);
              targetMsg = list.find((m) => m.id?._serialized === storyId) || null;
            }
          }
          if (targetMsg && typeof targetMsg.downloadMedia === 'function') {
            const media = await withTimeout(targetMsg.downloadMedia(), 18000, 'story.downloadMedia').catch(() => null);
            if (media && media.data) {
              const mime = String(media.mimetype || 'image/jpeg').split(';')[0].trim().toLowerCase();
              if (mime.startsWith('image/') || mime.startsWith('video/')) {
                const dataUrl = `data:${mime};base64,${media.data}`;
                setStoryMediaCacheEntry(cacheKey, dataUrl, mime);
                return { storyId, mimetype: mime, dataUrl };
              }
            }
          }
          // Fallback: ambil thumbnail/media langsung dari Msg/Status collection via pupPage
          if (client && client.pupPage && !isPupPageDetached(client)) {
            const evalMedia = await withTimeout(
              client.pupPage.evaluate(async (idStr: string) => {
                const w = window as unknown as {
                  Store?: Record<string, Record<string, unknown> | undefined>;
                  require?: (name: string) => Record<string, unknown> | undefined;
                };
                const safeReq = (mod: string): Record<string, unknown> | null => {
                  try {
                    return typeof w.require === 'function' ? ((w.require(mod) as Record<string, unknown>) || null) : null;
                  } catch {
                    return null;
                  }
                };
                const waCollections = safeReq('WAWebCollections');
                const waMsgMod = safeReq('WAWebMsgCollection');
                const waStatusMod = safeReq('WAWebStatusCollection');
                const msgColl =
                  (waMsgMod?.MsgCollection as Record<string, unknown> | undefined) ||
                  (waCollections?.Msg as Record<string, unknown> | undefined) ||
                  (w.Store?.Msg as Record<string, unknown> | undefined) ||
                  null;
                let msg: Record<string, unknown> | null = null;
                if (msgColl && typeof msgColl.get === 'function') {
                  try {
                    msg = (msgColl.get as (id: string) => Record<string, unknown> | null)(idStr) || null;
                  } catch {
                    msg = null;
                  }
                }
                if (!msg) {
                  const sc =
                    (w.Store?.StatusV3 as Record<string, unknown> | undefined) ||
                    (w.Store?.Status as Record<string, unknown> | undefined) ||
                    (waStatusMod?.StatusV3Collection as Record<string, unknown> | undefined) ||
                    (waStatusMod?.StatusCollection as Record<string, unknown> | undefined) ||
                    null;
                  const models = sc && typeof sc.getModelsArray === 'function' ? (sc.getModelsArray as () => Array<Record<string, unknown>>)() : [];
                  for (const entry of models) {
                    const msgsObj = entry.msgs as { getModelsArray?: () => Array<Record<string, unknown>> } | undefined;
                    const arr = msgsObj && typeof msgsObj.getModelsArray === 'function' ? msgsObj.getModelsArray() : [];
                    const found = arr.find((m) => String((m.id as { _serialized?: string } | undefined)?._serialized || m.id || '') === idStr);
                    if (found) {
                      msg = found;
                      break;
                    }
                  }
                }
                if (!msg) return null;
                if (typeof msg.downloadMedia === 'function') {
                  try {
                    await (msg.downloadMedia as (opts?: Record<string, unknown>) => Promise<unknown>)({ rmrReason: 1 });
                  } catch {
                    // ignore
                  }
                }
                const mediaData = msg.mediaData as { mediaStage?: string; preview?: { _b64?: string }; mimetype?: string } | undefined;
                const thumb = typeof msg.body === 'string' && msg.body.length > 64 && !msg.body.includes(' ') ? msg.body : '';
                const b64 = (mediaData?.preview?._b64 as string | undefined) || thumb;
                if (!b64) return null;
                const rawMime = String(msg.mimetype || mediaData?.mimetype || 'image/jpeg').split(';')[0].trim().toLowerCase();
                const mime = rawMime.startsWith('image/') || rawMime.startsWith('video/') ? rawMime : 'image/jpeg';
                return { mimetype: mime, dataUrl: `data:${mime};base64,${b64}` };
              }, storyId),
              9000,
              'story.evalMedia',
            ).catch(() => null);
            if (evalMedia && evalMedia.dataUrl) {
              setStoryMediaCacheEntry(cacheKey, evalMedia.dataUrl, evalMedia.mimetype);
              return { storyId, mimetype: evalMedia.mimetype, dataUrl: evalMedia.dataUrl };
            }
          }
          return { storyId, error: 'Media status tidak tersedia atau sudah kedaluwarsa.' };
        } catch (err: unknown) {
          const msg = err instanceof Error ? err.message : String(err);
          return { storyId, error: `Gagal mengunduh media status: ${msg}` };
        }
      })();
      storyMediaInFlight.set(cacheKey, mediaJob);
      try {
        const res = await mediaJob;
        socket.emit('inbox_story_media', { sessionId: targetSid, ...res });
      } finally {
        if (storyMediaInFlight.get(cacheKey) === mediaJob) {
          storyMediaInFlight.delete(cacheKey);
        }
      }
    });

    socket.on('inbox_get_media', async (payload: { chatId?: unknown; messageId?: unknown } = {}) => {
      const targetSid = activeSessionId;
      const chatId = typeof payload.chatId === 'string' ? payload.chatId : '';
      const messageId = typeof payload.messageId === 'string' ? payload.messageId : '';
      if (!engineAvailable || !client || !isClientReady || typeof client.getChatById !== 'function') {
        socket.emit('inbox_media', { sessionId: targetSid, chatId, messageId, error: 'Klien WhatsApp belum siap.' });
        return;
      }
      if (!isValidChatId(chatId) || !messageId) {
        socket.emit('inbox_media', { sessionId: targetSid, chatId, messageId, error: 'Parameter media tidak valid.' });
        return;
      }
      const cacheKey = `${targetSid}::${messageId}`;
      const memHit = chatMediaMemoryCache.get(cacheKey);
      if (memHit && memHit.expiresAt > Date.now()) {
        socket.emit('inbox_media', {
          sessionId: targetSid,
          chatId,
          messageId,
          mimetype: memHit.mimetype,
          dataUrl: memHit.dataUrl,
          filename: memHit.filename,
          cached: true,
        });
        return;
      }
      const existingJob = chatMediaInFlight.get(cacheKey);
      if (existingJob) {
        const res = await existingJob;
        socket.emit('inbox_media', res);
        return;
      }
      const mediaJob = (async () => {
        try {
          let media: WhatsAppMedia | undefined;
          let fallbackFilename: string | null = null;

          // Fast path: baca blob/media yang sudah ter-cache langsung di memori WA Web (1 roundtrip cepat)
          if (client && client.pupPage && !isPupPageDetached(client)) {
            const fastHit = await withTimeout(
              client.pupPage.evaluate(async (mId: string) => {
                const w = window as unknown as {
                  Store?: Record<string, Record<string, unknown> | undefined>;
                  require?: (name: string) => Record<string, unknown> | undefined;
                };
                const safeReq = (mod: string): Record<string, unknown> | null => {
                  try {
                    return typeof w.require === 'function' ? ((w.require(mod) as Record<string, unknown>) || null) : null;
                  } catch {
                    return null;
                  }
                };
                const blobToBase64 = (blob: Blob): Promise<string> =>
                  new Promise((resolve, reject) => {
                    const reader = new FileReader();
                    reader.onloadend = () => {
                      const res = String(reader.result || '');
                      const idx = res.indexOf('base64,');
                      resolve(idx >= 0 ? res.slice(idx + 7) : '');
                    };
                    reader.onerror = () => reject(new Error('FileReader gagal'));
                    reader.readAsDataURL(blob);
                  });
                const msgStore =
                  (w.Store?.Msg as Record<string, unknown> | undefined) ||
                  (safeReq('WAWebMsgCollection')?.MsgCollection as Record<string, unknown> | undefined) ||
                  null;
                const msgModel =
                  msgStore && typeof msgStore.get === 'function'
                    ? (msgStore.get as (id: string) => Record<string, unknown> | null)(mId)
                    : null;
                if (!msgModel) return null;
                const mime = String(msgModel.mimetype || 'application/octet-stream');
                const filename = typeof msgModel.filename === 'string' ? msgModel.filename : null;
                const md = msgModel.mediaData as Record<string, unknown> | undefined;
                const blobUrl =
                  (typeof md?.renderableUrl === 'string' && md.renderableUrl.startsWith('blob:') ? md.renderableUrl : null) ||
                  (typeof msgModel.clientUrl === 'string' && String(msgModel.clientUrl).startsWith('blob:') ? String(msgModel.clientUrl) : null);
                if (blobUrl) {
                  try {
                    const resp = await fetch(blobUrl);
                    if (resp.ok) {
                      const b64 = await blobToBase64(await resp.blob());
                      if (b64) return { mimetype: mime, data: b64, filename };
                    }
                  } catch {
                    // ignore
                  }
                }
                const mediaBlob = md?.mediaBlob as { _blob?: Blob } | Blob | undefined;
                if (mediaBlob instanceof Blob) {
                  const b64 = await blobToBase64(mediaBlob);
                  if (b64) return { mimetype: mime, data: b64, filename };
                }
                if (mediaBlob && typeof mediaBlob === 'object' && '_blob' in mediaBlob && mediaBlob._blob instanceof Blob) {
                  const b64 = await blobToBase64(mediaBlob._blob);
                  if (b64) return { mimetype: mime, data: b64, filename };
                }
                return null;
              }, messageId),
              4500,
              'fastMediaBlob',
            ).catch(() => null);
            if (fastHit && fastHit.data) {
              media = { mimetype: fastHit.mimetype, data: fastHit.data, filename: fastHit.filename || undefined };
              fallbackFilename = fastHit.filename;
            }
          }

          let targetMsg: WhatsAppMessage | null = null;
          if (!media || !media.data) {
            if (typeof client.getMessageById === 'function') {
              try {
                targetMsg = (await withTimeout(client.getMessageById(messageId), 6500, 'getMessageById')) || null;
              } catch {
                targetMsg = null;
              }
            }
            if (!targetMsg && typeof client.getChatById === 'function') {
              const chatObj = await client.getChatById(chatId);
              if (chatObj && typeof chatObj.fetchMessages === 'function') {
                const recent = await chatObj.fetchMessages({ limit: 120 });
                targetMsg = recent.find((m) => m.id?._serialized === messageId) || null;
              }
            }
            if (!targetMsg) {
              return {
                sessionId: targetSid,
                chatId,
                messageId,
                error: 'Media tidak ditemukan di riwayat chat.',
              };
            }
            fallbackFilename = targetMsg._data?.filename || null;
          }
        if (targetMsg && (!media || !media.data) && typeof targetMsg.downloadMedia === 'function') {
          for (let attempt = 0; attempt < 2; attempt += 1) {
            try {
              media = await withTimeout(targetMsg.downloadMedia(), 60000, 'downloadMedia');
              if (media && media.data) break;
            } catch {
              media = undefined;
            }
            if (attempt === 0) {
              await new Promise((r) => setTimeout(r, 600));
            }
          }
        }

        // Pemulihan lanjutan langsung via WhatsApp Web DownloadManager / mediaData (sangat efektif untuk video)
        if ((!media || !media.data) && client.pupPage) {
          try {
            const recovered = await withTimeout(
              client.pupPage.evaluate(async (mId: string) => {
                const w = window as unknown as {
                  Store?: Record<string, Record<string, unknown> | undefined>;
                  require?: (name: string) => Record<string, unknown> | undefined;
                };
                const safeReq = (mod: string): Record<string, unknown> | null => {
                  try {
                    return typeof w.require === 'function' ? (w.require(mod) as Record<string, unknown>) || null : null;
                  } catch {
                    return null;
                  }
                };
                const blobToBase64 = (blob: Blob): Promise<string> =>
                  new Promise((resolve, reject) => {
                    const reader = new FileReader();
                    reader.onloadend = () => {
                      const res = String(reader.result || '');
                      const idx = res.indexOf('base64,');
                      resolve(idx >= 0 ? res.slice(idx + 7) : '');
                    };
                    reader.onerror = () => reject(new Error('FileReader gagal'));
                    reader.readAsDataURL(blob);
                  });
                const bufferToBase64 = (buf: ArrayBuffer | Uint8Array, mime: string): Promise<string> => {
                  const bytes = new Uint8Array(buf instanceof Uint8Array ? buf : new Uint8Array(buf));
                  return blobToBase64(new Blob([bytes.buffer], { type: mime }));
                };

                const msgStore =
                  (w.Store?.Msg as Record<string, unknown> | undefined) ||
                  (safeReq('WAWebMsgCollection')?.MsgCollection as Record<string, unknown> | undefined) ||
                  null;
                const msgModel =
                  msgStore && typeof msgStore.get === 'function'
                    ? ((msgStore.get as (id: string) => Record<string, unknown> | null)(mId))
                    : null;
                if (!msgModel) return null;

                const mime = String(msgModel.mimetype || 'video/mp4');
                const filename = typeof msgModel.filename === 'string' ? msgModel.filename : null;
                const readCurrentBlob = async (): Promise<string | null> => {
                  const md = msgModel.mediaData as Record<string, unknown> | undefined;
                  const blobUrl =
                    (typeof md?.renderableUrl === 'string' && md.renderableUrl.startsWith('blob:')
                      ? md.renderableUrl
                      : null) ||
                    (typeof msgModel.clientUrl === 'string' && String(msgModel.clientUrl).startsWith('blob:')
                      ? String(msgModel.clientUrl)
                      : null);
                  if (blobUrl) {
                    try {
                      const resp = await fetch(blobUrl);
                      if (resp.ok) {
                        const b = await resp.blob();
                        const b64 = await blobToBase64(b);
                        if (b64) return b64;
                      }
                    } catch {
                      // Lanjut coba sumber blob berikutnya
                    }
                  }
                  const mediaBlob = md?.mediaBlob as { _blob?: Blob } | Blob | undefined;
                  if (mediaBlob instanceof Blob) {
                    return await blobToBase64(mediaBlob);
                  }
                  if (mediaBlob && typeof mediaBlob === 'object' && mediaBlob._blob instanceof Blob) {
                    return await blobToBase64(mediaBlob._blob);
                  }
                  return null;
                };

                const existing = await readCurrentBlob();
                if (existing) return { mimetype: mime, data: existing, filename };

                // Paksa WA Web mengunduh ulang walau berukuran besar / perlu RMReq
                if (typeof msgModel.downloadMedia === 'function') {
                  try {
                    await (msgModel.downloadMedia as (opts?: Record<string, unknown>) => Promise<unknown>)({
                      downloadEvenIfExpensive: true,
                      rmrReason: 1,
                    });
                    const afterDl = await readCurrentBlob();
                    if (afterDl) return { mimetype: mime, data: afterDl, filename };
                  } catch {
                    // Lanjut ke DownloadManager langsung
                  }
                }

                // Panggil DownloadManager.downloadAndMaybeCallDecrypt langsung bila tersedia
                const dmMod = safeReq('WAWebDownloadManager');
                const dlManager =
                  (w.Store?.DownloadManager as Record<string, unknown> | undefined) ||
                  (dmMod?.downloadManager as Record<string, unknown> | undefined) ||
                  null;
                const fnDecrypt =
                  dlManager && typeof dlManager.downloadAndMaybeCallDecrypt === 'function'
                    ? (dlManager.downloadAndMaybeCallDecrypt as (opts: Record<string, unknown>) => Promise<unknown>)
                    : null;

                if (fnDecrypt && msgModel.mediaKey && (msgModel.directPath || msgModel.deprecatedMms3Url)) {
                  try {
                    const mediaType =
                      typeof msgModel.getMediaType === 'function'
                        ? (msgModel.getMediaType as () => string)()
                        : String(msgModel.type || 'video');
                    const decrypted = await fnDecrypt({
                      directPath: msgModel.directPath,
                      encFilehash: msgModel.encFilehash,
                      filehash: msgModel.filehash,
                      mediaKey: msgModel.mediaKey,
                      mediaKeyTimestamp: msgModel.mediaKeyTimestamp,
                      mimetype: mime,
                      type: mediaType,
                      signal: new AbortController().signal,
                      isViewOnce: Boolean(msgModel.isViewOnce),
                    });
                    if (decrypted instanceof ArrayBuffer || decrypted instanceof Uint8Array) {
                      const b64 = await bufferToBase64(decrypted, mime);
                      if (b64) return { mimetype: mime, data: b64, filename };
                    }
                    if (decrypted instanceof Blob) {
                      const b64 = await blobToBase64(decrypted);
                      if (b64) return { mimetype: mime, data: b64, filename };
                    }
                  } catch {
                    // Abaikan jika gagal dekripsi langsung
                  }
                }

                return null;
              }, messageId),
              55000,
              'pupPage.recoverMedia',
            );
            if (recovered && recovered.data) {
              media = {
                mimetype: recovered.mimetype || 'video/mp4',
                data: recovered.data,
                filename: recovered.filename || fallbackFilename || undefined,
              };
            }
          } catch {
            // Abaikan error pemulihan lanjutan
          }
        }

        // Fallback thumbnail base64 untuk stiker/foto jika downloadMedia gagal atau kedaluwarsa
        if (targetMsg && (!media || !media.data) && (targetMsg.type === 'sticker' || targetMsg.type === 'image')) {
          const thumbBody = typeof targetMsg._data?.body === 'string' ? targetMsg._data.body.replace(/\s+/g, '') : '';
          if (thumbBody.length > 64 && /^[A-Za-z0-9+/=]+$/.test(thumbBody)) {
            media = {
              mimetype: targetMsg.type === 'sticker' ? 'image/webp' : 'image/jpeg',
              data: thumbBody,
              filename: fallbackFilename || (targetMsg.type === 'sticker' ? 'sticker.webp' : 'image.jpg'),
            };
          }
        }

        if (!media || !media.data || !media.mimetype) {
          return {
            sessionId: targetSid,
            chatId,
            messageId,
            error: 'Video/media sudah tidak tersedia di server WhatsApp (kedaluwarsa atau belum sinkron di ponsel).',
          };
        }
        if (!isSafeMediaMime(media.mimetype)) {
          return {
            sessionId: targetSid,
            chatId,
            messageId,
            error: `Tipe media tidak didukung untuk pratinjau (${media.mimetype}).`,
          };
        }

        // Batasi ukuran base64 agar tetap aman di Socket.IO & browser
        const cleanMime = media.mimetype.split(';')[0].trim().toLowerCase();
        const maxBase64Chars = 40_000_000;
        if (media.data.length > maxBase64Chars) {
          return {
            sessionId: targetSid,
            chatId,
            messageId,
            error: 'Ukuran media terlalu besar (>30 MB) untuk pratinjau langsung di browser.',
          };
        }

        const dataUrl = `data:${cleanMime};base64,${media.data}`;
        const finalFilename = media.filename || fallbackFilename || null;
        setChatMediaCacheEntry(cacheKey, dataUrl, cleanMime, finalFilename);
        return {
          sessionId: targetSid,
          chatId,
          messageId,
          mimetype: cleanMime,
          dataUrl,
          filename: finalFilename,
        };
      } catch (err: unknown) {
        const msg = err instanceof Error ? err.message : String(err);
        return {
          sessionId: targetSid,
          chatId,
          messageId,
          error: `Gagal mengunduh media: ${msg}`,
        };
      }
      })();
      chatMediaInFlight.set(cacheKey, mediaJob);
      try {
        const res = await mediaJob;
        socket.emit('inbox_media', res);
      } finally {
        if (chatMediaInFlight.get(cacheKey) === mediaJob) {
          chatMediaInFlight.delete(cacheKey);
        }
      }
    });

    socket.on(
      'inbox_send_message',
      async (payload: { chatId?: unknown; text?: unknown; quotedMessageId?: unknown } = {}) => {
        const chatId = typeof payload.chatId === 'string' ? payload.chatId : '';
        const text = typeof payload.text === 'string' ? payload.text.trim() : '';
        const quotedMessageId =
          typeof payload.quotedMessageId === 'string' && payload.quotedMessageId.trim()
            ? payload.quotedMessageId.trim()
            : undefined;

        if (!engineAvailable) {
          socket.emit('inbox_send_error', { chatId, message: ENGINE_UNAVAILABLE_MSG });
          return;
        }
        if (!client || !isClientReady) {
          socket.emit('inbox_send_error', {
            chatId,
            message: 'Klien WhatsApp belum siap. Pindai QR Code terlebih dahulu.',
          });
          return;
        }
        if (!isValidChatId(chatId)) {
          socket.emit('inbox_send_error', { chatId, message: 'ID chat tujuan tidak valid.' });
          return;
        }
        if (!text) {
          socket.emit('inbox_send_error', { chatId, message: 'Isi balasan tidak boleh kosong.' });
          return;
        }

        try {
          const options: Record<string, unknown> = {};
          if (quotedMessageId) {
            options.quotedMessageId = quotedMessageId;
          }
          const sentRaw = await client.sendMessage(
            chatId,
            text,
            Object.keys(options).length > 0 ? options : undefined,
          );
          const sentMsg =
            sentRaw && typeof sentRaw === 'object'
              ? await serializeMessage(sentRaw as WhatsAppMessage, chatId)
              : {
                  id: `local-${Date.now()}`,
                  chatId,
                  body: text,
                  fromMe: true,
                  timestamp: Math.floor(Date.now() / 1000),
                  type: 'chat',
                  ack: 1,
                  hasMedia: false,
                  senderName: '',
                  senderPhone: '',
                  quotedBody: null,
                  quotedId: quotedMessageId || null,
                  filename: null,
                  callInfo: null,
                  linkPreview: extractMessageLinkPreview({ body: text }),
                };
          socket.emit('inbox_message_sent', { chatId, message: sentMsg });
        } catch (err: unknown) {
          const msg = err instanceof Error ? err.message : String(err);
          socket.emit('inbox_send_error', {
            chatId,
            message: `Gagal mengirim balasan: ${msg}`,
          });
        }
      },
    );

    socket.on(
      'inbox_send_media',
      async (
        payload: {
          chatId?: unknown;
          mimetype?: unknown;
          data?: unknown;
          filename?: unknown;
          caption?: unknown;
          quotedMessageId?: unknown;
          sendAs?: unknown;
        } = {},
      ) => {
        const chatId = typeof payload.chatId === 'string' ? payload.chatId : '';
        if (!engineAvailable || !waEngine?.MessageMedia) {
          socket.emit('inbox_send_error', { chatId, message: ENGINE_UNAVAILABLE_MSG });
          return;
        }
        if (!client || !isClientReady) {
          socket.emit('inbox_send_error', {
            chatId,
            message: 'Klien WhatsApp belum siap. Pindai QR Code terlebih dahulu.',
          });
          return;
        }
        if (!isValidChatId(chatId)) {
          socket.emit('inbox_send_error', { chatId, message: 'ID chat tujuan tidak valid.' });
          return;
        }

        const rawMime = typeof payload.mimetype === 'string' ? payload.mimetype : '';
        const cleanMime = rawMime.split(';')[0].trim().toLowerCase();
        if (!cleanMime || !isSafeMediaMime(cleanMime)) {
          socket.emit('inbox_send_error', { chatId, message: 'Tipe file/media tidak didukung atau tidak aman.' });
          return;
        }

        let rawData = typeof payload.data === 'string' ? payload.data.trim() : '';
        const dataUrlMatch = /^data:[^;]+;base64,(.+)$/i.exec(rawData);
        if (dataUrlMatch) {
          rawData = dataUrlMatch[1];
        }
        const cleanBase64 = rawData.replace(/\s+/g, '');
        if (!cleanBase64 || !/^[A-Za-z0-9+/=]+$/.test(cleanBase64)) {
          socket.emit('inbox_send_error', { chatId, message: 'Data base64 lampiran tidak valid.' });
          return;
        }
        if (cleanBase64.length > 28_000_000) {
          socket.emit('inbox_send_error', { chatId, message: 'Ukuran file maksimal adalah 20 MB.' });
          return;
        }

        const rawFilename = typeof payload.filename === 'string' ? payload.filename : 'attachment';
        const safeFilename =
          rawFilename
            .replace(/[\\/:*?"<>|\r\n]+/g, '_')
            .trim()
            .slice(0, 120) || 'attachment';
        const caption = typeof payload.caption === 'string' ? payload.caption.trim() : '';
        const quotedMessageId =
          typeof payload.quotedMessageId === 'string' && payload.quotedMessageId.trim()
            ? payload.quotedMessageId.trim()
            : undefined;
        const sendAs = typeof payload.sendAs === 'string' ? payload.sendAs : '';

        try {
          const mediaObj = new waEngine.MessageMedia(cleanMime, cleanBase64, safeFilename);
          const options: Record<string, unknown> = {};
          if (caption && sendAs !== 'voice') {
            options.caption = caption;
          }
          if (quotedMessageId) {
            options.quotedMessageId = quotedMessageId;
          }
          if (sendAs === 'document') {
            options.sendMediaAsDocument = true;
          } else if (sendAs === 'voice') {
            options.sendAudioAsVoice = true;
          }

          let sentRaw: unknown;
          try {
            sentRaw = await client.sendMessage(chatId, mediaObj, options);
          } catch (firstErr: unknown) {
            const firstMsg = firstErr instanceof Error ? firstErr.message : String(firstErr);
            if (options.sendAudioAsVoice && /ffmpeg|voice|opus|evaluation failed|convert/i.test(firstMsg)) {
              const fallbackOpts: Record<string, unknown> = {};
              if (quotedMessageId) fallbackOpts.quotedMessageId = quotedMessageId;
              sentRaw = await client.sendMessage(chatId, mediaObj, fallbackOpts);
            } else {
              throw firstErr;
            }
          }

          const fallbackType =
            sendAs === 'voice'
              ? 'ptt'
              : sendAs === 'document'
                ? 'document'
                : cleanMime.startsWith('video/')
                  ? 'video'
                  : cleanMime.startsWith('audio/')
                    ? 'audio'
                    : cleanMime.startsWith('image/')
                      ? 'image'
                      : 'document';

          const sentMsg =
            sentRaw && typeof sentRaw === 'object'
              ? await serializeMessage(sentRaw as WhatsAppMessage, chatId)
              : {
                  id: `local-media-${Date.now()}`,
                  chatId,
                  body: caption,
                  fromMe: true,
                  timestamp: Math.floor(Date.now() / 1000),
                  type: fallbackType,
                  ack: 1,
                  hasMedia: true,
                  senderName: '',
                  senderPhone: '',
                  quotedBody: null,
                  quotedId: quotedMessageId || null,
                  filename: safeFilename,
                  callInfo: null,
                };
          socket.emit('inbox_message_sent', { chatId, message: sentMsg });
        } catch (err: unknown) {
          const msg = err instanceof Error ? err.message : String(err);
          socket.emit('inbox_send_error', {
            chatId,
            message: `Gagal mengirim media: ${msg}`,
          });
        }
      },
    );

    socket.on('logout_whatsapp', async () => {
      if (!engineAvailable) {
        socket.emit('scan_status', { status: 'error', message: ENGINE_UNAVAILABLE_MSG });
        return;
      }
      const targetId = activeSessionId;
      const rt = sessionRuntimes.get(targetId)!;
      const meta = sessionMetaMap.get(targetId)!;
      try {
        rt.intentionalLogout = true;
        clearSessionReconnectTimer(targetId);
        cancelActiveScan('Dihentikan karena logout WhatsApp.');
        cancelActiveSend('Dihentikan karena logout WhatsApp.');
        if (rt.instance && rt.isReady) {
          try {
            await withTimeout(rt.instance.logout(), 8000, 'client.logout');
          } catch (logoutErr: unknown) {
            if (!isTransientPuppeteerError(logoutErr)) {
              throw logoutErr;
            }
          }
          const inst = rt.instance;
          rt.instance = null;
          rt.recentCallLogs.length = 0;
          rt.messageAckMetaMap.clear();
          rt.profilePicCache.clear();
          rt.lidPhoneCache.clear();
          rt.isReady = false;
          rt.isInitializing = false;
          rt.qrCodeUrl = null;
          rt.pairingCode = null;
          rt.pairingPhone = null;
          rt.pairingRequestedAt = 0;
          rt.pairingPending = false;
          rt.pairingWatchdogRepairing = false;
          rt.status = 'disconnected';
          meta.everConnected = false;
          meta.phoneDigits = null;
          meta.pushname = null;
          meta.lastDisconnectedAt = Date.now();
          meta.lastDisconnectReason = 'Logout berhasil oleh pengguna.';
          saveSessionsMetadata();
          syncActiveSessionPointers();
          io.emit('whatsapp_disconnected', {
            sessionId: targetId,
            reason: `${meta.label}: Logout berhasil oleh pengguna.`,
          });
          broadcastSessionsUpdate();
          await safeDestroyInstance(inst);
          await new Promise((r) => setTimeout(r, 900));
          await removeDirSafely(getSessionProfileDir(targetId));
          rt.intentionalLogout = false;
          scheduleSessionReconnect(targetId, 2000);
        } else {
          rt.intentionalLogout = false;
          socket.emit('whatsapp_disconnected', {
            sessionId: targetId,
            reason: 'Klien belum terhubung atau sudah logout.',
          });
        }
      } catch (error: unknown) {
        rt.intentionalLogout = false;
        const msg = error instanceof Error ? error.message : String(error);
        socket.emit('scan_status', { status: 'error', message: `Logout gagal: ${msg}` });
      }
    });

    socket.on('destroy_session_and_clear_cache', async () => {
      if (!engineAvailable) {
        socket.emit('scan_status', { status: 'error', message: ENGINE_UNAVAILABLE_MSG });
        return;
      }
      const targetId = activeSessionId;
      const rt = sessionRuntimes.get(targetId)!;
      const meta = sessionMetaMap.get(targetId)!;
      try {
        rt.intentionalLogout = true;
        clearSessionReconnectTimer(targetId);
        cancelActiveScan('Dihentikan karena sesi dihancurkan.');
        cancelActiveSend('Dihentikan karena sesi dihancurkan.');
        const inst = rt.instance;
        rt.instance = null;
        rt.recentCallLogs.length = 0;
        rt.messageAckMetaMap.clear();
        rt.profilePicCache.clear();
        rt.lidPhoneCache.clear();
        rt.isReady = false;
        rt.isInitializing = false;
        rt.qrCodeUrl = null;
        rt.pairingCode = null;
        rt.pairingPhone = null;
        rt.pairingRequestedAt = 0;
        rt.pairingPending = false;
        rt.pairingWatchdogRepairing = false;
        rt.status = 'disconnected';
        rt.consecutiveInitFailures = 0;
        meta.everConnected = false;
        meta.phoneDigits = null;
        meta.pushname = null;
        saveSessionsMetadata();
        syncActiveSessionPointers();
        broadcastSessionsUpdate();

        await safeDestroyInstance(inst);
        await new Promise((r) => setTimeout(r, 800));
        await removeDirSafely(getSessionProfileDir(targetId));
        await removeDirSafely(CACHE_DIR);
        rt.intentionalLogout = false;

        io.emit('whatsapp_disconnected', {
          sessionId: targetId,
          reason: `${meta.label} dan cache berhasil dihapus. Menyiapkan QR baru...`,
        });
        io.to(socket.id).emit('scan_status', {
          status: 'cache_cleared',
          message: `${meta.label} dan cache berhasil dihapus.`,
        });
        broadcastSessionsUpdate();

        scheduleSessionReconnect(targetId, 1500);
      } catch (error: unknown) {
        rt.intentionalLogout = false;
        const msg = error instanceof Error ? error.message : String(error);
        socket.emit('scan_status', {
          status: 'error',
          message: `Gagal menghancurkan sesi: ${msg}`,
        });
      }
    });

    socket.on('clear_cache', () => {
      if (!engineAvailable) {
        socket.emit('scan_status', { status: 'error', message: ENGINE_UNAVAILABLE_MSG });
        return;
      }
      try {
        if (fs.existsSync(CACHE_DIR)) {
          fs.rmSync(CACHE_DIR, { recursive: true, force: true });
          socket.emit('scan_status', {
            status: 'cache_cleared',
            message: 'Cache web (.wwebjs_cache) berhasil dibersihkan tanpa mengakhiri sesi.',
          });
        } else {
          socket.emit('scan_status', {
            status: 'cache_cleared',
            message: 'Tidak ada file cache web tambahan yang perlu dihapus.',
          });
        }
      } catch (error: unknown) {
        const msg = error instanceof Error ? error.message : String(error);
        socket.emit('scan_status', {
          status: 'error',
          message: `Gagal membersihkan cache: ${msg}`,
        });
      }
    });

    socket.on('disconnect', () => {
      onlineClients.delete(socket.id);
      io.emit('client_count_update', { count: onlineClients.size });

      if (currentScan.isActive && currentScan.ownerSocketId === socket.id) {
        cancelActiveScan('Klien pemilik pemindaian terputus.');
      }
      if (currentSend.isActive && currentSend.ownerSocketId === socket.id) {
        cancelActiveSend('Klien pemilik pengiriman terputus.');
      }
    });
  });

  if (process.env.NODE_ENV !== 'production') {
    const vite = await createViteServer({
      server: {
        middlewareMode: true,
        hmr: false,
        ws: false,
        watch: null,
      },
      appType: 'spa',
    });
    // Cegah @vite/client mencoba membuka WebSocket HMR ke port 24678 saat dijalankan dalam middlewareMode
    app.get('/@vite/client', async (_req, res, next) => {
      try {
        const result = await vite.transformRequest('/@vite/client');
        if (!result?.code) {
          next();
          return;
        }
        const patched = result.code.replace(
          'transport.connect(createHMRHandler(handleMessage));',
          '/* WebSocket HMR dinonaktifkan pada server middleware */',
        );
        res.type('application/javascript; charset=utf-8').send(patched);
      } catch (err) {
        next(err);
      }
    });
    app.use(vite.middlewares);
  } else {
    const distDir = path.resolve(__dirname, 'dist');
    app.use(express.static(distDir));
    app.get('*', (_req, res) => {
      res.sendFile(path.join(distDir, 'index.html'));
    });
  }

  void collectSystemMetricsSnapshot();
  const systemMetricsInterval = setInterval(() => {
    if (io.engine.clientsCount > 0) {
      void collectSystemMetricsSnapshot().then((payload) => {
        if (payload) {
          io.emit('system_metrics', payload);
        }
      });
    }
  }, 2000);
  systemMetricsInterval.unref?.();

  // Watchdog self-healing & pengukuran ping/latency berkala tiap 15 detik
  if (engineAvailable) {
    const pingInterval = setInterval(() => {
      void measureAllSessionsLatency(false);
    }, 15000);
    pingInterval.unref?.();

    let lastWatchdogTick = Date.now();
    const watchdogInterval = setInterval(() => {
      try {
        const now = Date.now();
        const tickGapMs = now - lastWatchdogTick;
        lastWatchdogTick = now;

        // 0. Deteksi PC baru bangun dari Sleep / Hibernate (jeda interval > 25 detik)
        if (tickGapMs > 25000) {
          const gapSec = Math.round(tickGapMs / 1000);
          serverStats.watchdogRepairs += 1;
          console.warn(`[WATCHDOG] PC terdeteksi baru bangun dari sleep (jeda ~${gapSec}d). Memverifikasi semua sesi WhatsApp...`);
          io.emit('self_heal_notice', {
            type: 'warning',
            title: 'Pemulihan Pasca-Sleep',
            message: `PC baru aktif kembali (jeda ~${gapSec}d). Memeriksa kesehatan semua sesi & menyiapkan failover otomatis...`,
          });
          for (const sid of SESSION_IDS) {
            const wRt = sessionRuntimes.get(sid);
            if (!wRt || wRt.intentionalLogout) continue;
            if (wRt.isInitializing && (!wRt.instance || isPupPageDetached(wRt.instance))) {
              // Bersihkan browser sisa yang menggantung pasca-sleep lalu sambung ulang otomatis
              releaseInitSlot(sid);
              wRt.isInitializing = false;
              wRt.hasAuthenticated = false;
              wRt.initStartedAt = 0;
              wRt.status = 'disconnected';
              const staleInst = wRt.instance;
              wRt.instance = null;
              void safeDestroyInstance(staleInst)
                .then(() => releaseBrowserProfileLock(sid, true))
                .finally(() => scheduleSessionReconnect(sid, 2000));
              continue;
            }
            if (wRt.isReady) {
              wRt.qrCodeUrl = null;
              wRt.pairingCode = null;
              if (!wRt.instance || isPupPageDetached(wRt.instance)) {
                wRt.isReady = false;
                wRt.status = 'disconnected';
                wRt.lastFailedAt = now;
                wRt.consecutiveWatchdogMisses = 0;
                const staleInst = wRt.instance;
                wRt.instance = null;
                void safeDestroyInstance(staleInst)
                  .then(() => releaseBrowserProfileLock(sid, true))
                  .finally(() => {
                    if (sid === activeSessionId) {
                      syncActiveSessionPointers();
                      if (currentScan.isActive && !currentScan.cancelRequested) {
                        pauseScanForFailover(`Sesi ${sessionMetaMap.get(sid)?.label || sid} terputus saat PC sleep. Mencari sesi cadangan...`);
                      }
                      void attemptAutoFailover(sid, 'Sesi terputus saat PC sleep').then((didFail) => {
                        if (!didFail) scheduleSessionReconnect(sid, 1800);
                      });
                    } else {
                      scheduleSessionReconnect(sid, 2500);
                    }
                  });
              } else if (wRt.instance.pupPage) {
                // Tunggu 1.5s agar adaptor jaringan PC stabil setelah wake sebelum probe
                setTimeout(() => {
                  if (!wRt.isReady || !wRt.instance || !wRt.instance.pupPage) return;
                  void inspectAndRepairPage(wRt.instance, 6000)
                    .then((res) => {
                      if (!wRt.isReady) return;
                      if (!res.pageAlive || (!res.hasAppShell && !res.hasBridge)) {
                        wRt.isReady = false;
                        wRt.qrCodeUrl = null;
                        wRt.status = 'disconnected';
                        wRt.lastFailedAt = Date.now();
                        const staleInst = wRt.instance;
                        wRt.instance = null;
                        void safeDestroyInstance(staleInst)
                          .then(() => releaseBrowserProfileLock(sid, true))
                          .finally(() => {
                            if (sid === activeSessionId) {
                              syncActiveSessionPointers();
                              if (currentScan.isActive && !currentScan.cancelRequested) {
                                pauseScanForFailover(`Sesi ${sessionMetaMap.get(sid)?.label || sid} tidak merespons pasca-sleep. Beralih ke sesi cadangan...`);
                              }
                              void attemptAutoFailover(sid, 'Tidak merespons pasca-sleep').then((didFail) => {
                                if (!didFail) scheduleSessionReconnect(sid, 1800);
                              });
                            } else {
                              scheduleSessionReconnect(sid, 2500);
                            }
                            broadcastSessionsUpdate();
                          });
                      }
                    })
                    .catch(() => {});
                }, 1500);
              }
            }
          }
          broadcastSessionsUpdate();
        }

        // 1. Jika pemindaian menunggu failover dan ada sesi cadangan yang siap (misal Sesi 2), langsung lanjut otomatis!
        if (currentScan.isActive && currentScan.waitingForFailover && !currentScan.cancelRequested) {
          const curActiveRt = sessionRuntimes.get(activeSessionId);
          const curActiveHealthy = Boolean(curActiveRt?.isReady && curActiveRt.instance && !isPupPageDetached(curActiveRt.instance));
          if (curActiveHealthy) {
            resumeScanAfterFailover(800, `${sessionMetaMap.get(activeSessionId)?.label || activeSessionId} aktif kembali! Melanjutkan pemeriksaan...`);
          } else {
            const backupId = findHealthyReadyBackupSession(activeSessionId);
            if (backupId) {
              void attemptAutoFailover(activeSessionId, 'Melanjutkan otomatis ke sesi cadangan', { force: true });
            } else if (currentScan.failoverSince > 0 && now - currentScan.failoverSince > 600000) {
              const owner = getScanOwnerSocket();
              if (owner) {
                owner.emit('scan_status', {
                  status: 'cancelled',
                  message: 'Waktu tunggu pemulihan koneksi habis (>10 menit). Klik periksa lagi setelah WhatsApp terhubung.',
                  type: currentScan.type,
                });
              }
              resetScanState();
            }
          }
        }

        // 2. Pantau semua sesi (aktif & Multi Sesi) terhadap QR macet, state kontradiktif, atau error inisialisasi
        for (const sid of SESSION_IDS) {
          const sRt = sessionRuntimes.get(sid);
          const sMeta = sessionMetaMap.get(sid);
          if (!sRt || !sMeta || sRt.intentionalLogout) continue;

          // Pastikan tidak pernah ada status "Terhubung" sekaligus menampilkan QR
          if (sRt.isReady && sRt.qrCodeUrl) {
            sRt.qrCodeUrl = null;
            sRt.pairingCode = null;
            broadcastSessionsUpdate();
          }

          // Deteksi macet: beri waktu 95 detik untuk sesi tersimpan / terautentikasi, 120 detik untuk QR baru
          const sStuckTimeoutMs = sRt.hasAuthenticated || hasSavedAuthDir(sid) ? 95000 : 120000;
          if (
            sRt.isInitializing &&
            sRt.initStartedAt > 0 &&
            !sRt.qrCodeUrl &&
            !isQueuedForInit(sid) &&
            now - sRt.initStartedAt > sStuckTimeoutMs
          ) {
            serverStats.watchdogRepairs += 1;
            console.warn(
              `[WATCHDOG] ${sid} macet inisialisasi >${Math.round(sStuckTimeoutMs / 1000)}d (auth=${sRt.hasAuthenticated}). Membersihkan lock & memulai ulang otomatis...`,
            );
            releaseInitSlot(sid);
            cleanStaleBrowserLocks(sid);
            sRt.isInitializing = false;
            sRt.hasAuthenticated = false;
            sRt.initStartedAt = 0;
            const staleInst = sRt.instance;
            sRt.instance = null;
            safeDestroyInstance(staleInst)
              .catch(() => {})
              .finally(() => {
                scheduleSessionReconnect(sid, 1200);
              });
            continue;
          }

          // Watchdog tautan kode nomor HP >5 menit (300 detik): perbaiki & minta ulang kode baru otomatis
          if (
            !sRt.isReady &&
            !sRt.hasAuthenticated &&
            !sRt.pairingWatchdogRepairing &&
            sRt.pairingPhone &&
            sRt.pairingRequestedAt > 0 &&
            (sRt.pairingPending || Boolean(sRt.pairingCode)) &&
            now - sRt.pairingRequestedAt > 300000
          ) {
            sRt.pairingWatchdogRepairing = true;
            serverStats.watchdogRepairs += 1;
            console.warn(
              `[WATCHDOG] Tautan kode nomor HP ${sid} melewati >5 menit (${Math.round((now - sRt.pairingRequestedAt) / 1000)}d). Memperbaiki & menyegarkan otomatis...`,
            );
            cleanStaleBrowserLocks(sid);
            void requestPairingCodeForSession(sid, sRt.pairingPhone, { forceRefresh: true }).finally(() => {
              sRt.pairingWatchdogRepairing = false;
            });
            continue;
          }

          // Reconnect otomatis untuk sesi aktif atau sesi tersimpan (status idle maupun disconnected)
          if (
            !sRt.isReady &&
            !sRt.isInitializing &&
            !sRt.reconnectTimer &&
            (sRt.status === 'disconnected' || sRt.status === 'idle') &&
            (sid === activeSessionId || ((sMeta.everConnected || hasSavedAuthDir(sid)) && hasSavedAuthDir(sid)))
          ) {
            serverStats.watchdogRepairs += 1;
            const delayMs = getReconnectDelayMs(sRt.consecutiveInitFailures, 2500);
            console.log(`[WATCHDOG] Menjadwalkan reconnect otomatis untuk ${sid} (${delayMs}ms)...`);
            scheduleSessionReconnect(sid, delayMs);
          }
        }

        const rt = sessionRuntimes.get(activeSessionId);
        const meta = sessionMetaMap.get(activeSessionId);
        if (!rt || !meta || rt.intentionalLogout || isRecoveringFromCrash) return;

        // 3. Deteksi proses Chromium mati diam-diam atau detached frame pada sesi aktif (termasuk saat pemindaian berlangsung!)
        if (rt.isReady && rt.instance) {
          if (isPupPageDetached(rt.instance)) {
            serverStats.watchdogRepairs += 1;
            console.warn(`[WATCHDOG] Frame/browser ${activeSessionId} detached atau mati diam-diam. Memulai pemulihan & failover otomatis...`);
            handleTransientPuppeteerCrash('watchdog.pageDetached', new Error('Attempted to use detached Frame (watchdog)'));
            return;
          }
          if (currentScan.isActive || currentSend.isActive) {
            return;
          }
          // Beri masa jeda 25 detik pasca-ready agar WhatsApp Web selesai sinkronisasi
          if (rt.readyAt > 0 && now - rt.readyAt < 25000) {
            return;
          }
          if (rt.instance.pupPage) {
            const watchedId = activeSessionId;
            void inspectAndRepairPage(rt.instance, 4500)
              .then((res) => {
                if (!rt.isReady || activeSessionId !== watchedId || isRecoveringFromCrash) return;
                if (res.repairedNow) {
                  console.log(`[SELF-HEAL][${rt.id}] Modul Store.WidFactory dipulihkan otomatis oleh watchdog tanpa memutus sesi.`);
                }
                if (res.pageAlive && (res.hasAppShell || res.hasBridge)) {
                  rt.consecutiveWatchdogMisses = 0;
                  return;
                }
                rt.consecutiveWatchdogMisses += 1;
                if (rt.consecutiveWatchdogMisses >= 2) {
                  rt.consecutiveWatchdogMisses = 0;
                  serverStats.watchdogRepairs += 1;
                  console.warn(`[WATCHDOG] Halaman WhatsApp Web ${rt.id} tidak merespons / keluar sesi. Memulihkan otomatis...`);
                  handleTransientPuppeteerCrash(
                    'watchdog.pageUnresponsive',
                    new Error('WhatsApp Web page unresponsive or unloaded'),
                  );
                }
              })
              .catch(() => {});
          }
        }
      } catch (watchErr) {
        const msg = watchErr instanceof Error ? watchErr.message : String(watchErr);
        console.warn('[WATCHDOG] Peringatan pemeriksaan kesehatan:', msg);
      }
    }, 10000);
    if (typeof watchdogInterval.unref === 'function') {
      watchdogInterval.unref();
    }
  }

  const PORT = Number(process.env.PORT) || 3000;
  const MAX_PORT_RECOVERY_ATTEMPTS = 3;
  let portRecoveryAttempts = 0;
  let isRecoveringPort = false;
  let listeningHandled = false;

  const onServerListening = () => {
    if (listeningHandled) return;
    listeningHandled = true;
    console.log(`Server berjalan di http://localhost:${PORT}`);
    if (engineAvailable) {
      console.log('Engine whatsapp-web.js terdeteksi! Menginisialisasi sesi aktif & perangkat tertaut...');
      initializeSessionClient(activeSessionId, { priority: true }).catch((err: unknown) => {
        const msg = err instanceof Error ? err.message : String(err);
        console.error('Error inisialisasi awal WhatsApp:', msg);
        scheduleSessionReconnect(activeSessionId, 3000);
      });
      // Pulihkan juga seluruh sesi lain yang pernah tertaut setelah sesi aktif mendapat giliran awal (hindari rebutan bandwidth di jaringan lambat)
      const savedSecondary = SESSION_IDS.filter((sid) => {
        if (sid === activeSessionId) return false;
        const sMeta = sessionMetaMap.get(sid);
        return Boolean(sMeta && (sMeta.everConnected || hasSavedAuthDir(sid)) && hasSavedAuthDir(sid));
      });
      if (savedSecondary.length > 0) {
        const secondaryTimer = setTimeout(() => {
          for (const sid of savedSecondary) {
            const sMeta = sessionMetaMap.get(sid);
            const sRt = sessionRuntimes.get(sid);
            if (sMeta && sRt && !sRt.isReady && !sRt.isInitializing) {
              console.log(`[BOOT] Memulihkan otomatis sesi tertaut: ${sid} (${sMeta.label})`);
              initializeSessionClient(sid, { priority: false }).catch((err: unknown) => {
                const msg = err instanceof Error ? err.message : String(err);
                console.warn(`[BOOT][${sid}] Gagal memulihkan sesi tertaut:`, msg);
              });
            }
          }
        }, 2500);
        if (typeof secondaryTimer.unref === 'function') secondaryTimer.unref();
      }
    } else {
      console.log(
        '[INFO] whatsapp-web.js belum terpasang atau terhapus oleh npm update. Jalankan salah satu perintah berikut:',
      );
      console.log('  Opsi 1 (Direkomendasikan): npm run setup  (otomatis deteksi Chrome/Edge & build ulang)');
      console.log('  Opsi 2 (Cepat): npm install --no-save --legacy-peer-deps whatsapp-web.js qrcode-terminal  (lalu npm start)');
      console.log('  Opsi 3 (Standalone): cd fixed-standalone && npm install && npm start');
    }
  };

  function handlePortInUseAndRestart(targetPort: number) {
    if (isRecoveringPort) return;
    isRecoveringPort = true;
    portRecoveryAttempts += 1;

    if (portRecoveryAttempts > MAX_PORT_RECOVERY_ATTEMPTS) {
      console.error(
        `[FATAL] Port ${targetPort} masih dipakai proses lain setelah ${MAX_PORT_RECOVERY_ATTEMPTS} percobaan penutupan otomatis. Tutup aplikasi lain di port ${targetPort} (atau jalankan sebagai Administrator).`,
      );
      process.exit(1);
    }

    console.warn(
      `[PORT] Port ${targetPort} sedang dipakai proses lain (EADDRINUSE). Menutup port & memulai ulang otomatis (percobaan ${portRecoveryAttempts}/${MAX_PORT_RECOVERY_ATTEMPTS})...`,
    );

    void (async () => {
      try {
        const killedPids = killPidsOnPort(targetPort);
        if (killedPids.length > 0) {
          console.log(`[PORT] Proses di port ${targetPort} dihentikan: PID ${killedPids.join(', ')}`);
        } else {
          console.log(`[PORT] Menunggu pelepasan port ${targetPort} oleh sistem operasi...`);
        }
        const freed = await waitForPortAvailable(targetPort, 5000);
        if (freed) {
          console.log(`[PORT] Port ${targetPort} berhasil dibebaskan! Memulai ulang server...`);
        } else {
          console.warn(`[PORT] Port ${targetPort} belum sepenuhnya bebas, mencoba mengikat ulang...`);
        }
      } catch (err) {
        console.warn('[PORT] Peringatan saat membebaskan port:', err instanceof Error ? err.message : err);
      } finally {
        isRecoveringPort = false;
        try {
          server.close(() => {
            // abaikan
          });
        } catch {
          // ignore
        }
        setTimeout(() => {
          server.listen(targetPort, '0.0.0.0');
        }, 350);
      }
    })();
  }

  server.on('error', (srvErr: Error) => {
    const code = (srvErr as { code?: string } | null)?.code;
    if (code === 'EADDRINUSE') {
      handlePortInUseAndRestart(PORT);
      return;
    }
    serverStats.recoveredErrors += 1;
    console.error('[ERROR] Server HTTP error:', srvErr.message);
  });

  server.on('listening', onServerListening);
  server.listen(PORT, '0.0.0.0');
}

startServer().catch((err) => {
  console.error('Gagal menjalankan server:', err);
  process.exit(1);
});
