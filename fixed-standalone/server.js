// server.js (Versi Perbaikan Bug)
const express = require('express');
const http = require('http');
const path = require('path');
const fs = require('fs');
const os = require('os');
const net = require('net');
const dns = require('dns');
const { execFile, execFileSync, spawn } = require('child_process');
const cors = require('cors');
const { Server } = require('socket.io');
const qrcodeTerminal = require('qrcode-terminal');
const QRCode = require('qrcode');
const { Client, LocalAuth, MessageMedia } = require('whatsapp-web.js');

const app = express();
const server = http.createServer(app);

// Izinkan origin dari env ALLOWED_ORIGINS (dipisahkan koma), atau otomatis izinkan request lokal/LAN
const allowedOriginsEnv = process.env.ALLOWED_ORIGINS
  ? process.env.ALLOWED_ORIGINS.split(',').map((item) => item.trim()).filter(Boolean)
  : null;

const corsOrigin = allowedOriginsEnv && allowedOriginsEnv.length > 0 ? allowedOriginsEnv : true;

const io = new Server(server, {
  maxHttpBufferSize: 64 * 1024 * 1024,
  cors: {
    origin: corsOrigin,
    methods: ['GET', 'POST'],
  },
});

app.use(
  cors({
    origin: corsOrigin,
    methods: ['GET', 'POST'],
  }),
);
app.use(express.json({ limit: '50mb' }));
app.use(express.urlencoded({ limit: '50mb', extended: true }));

// Sajikan index.html langsung dari server agar same-origin & Socket.IO selalu cocok versinya
app.use(express.static(__dirname));

const SESSION_DIR = path.resolve(__dirname, '.wwebjs_auth');
const CACHE_DIR = path.resolve(__dirname, '.wwebjs_cache');
const SESSIONS_META_FILE = path.resolve(__dirname, '.wwebjs_sessions.json');
const MAX_SESSIONS = 6;
const SESSION_IDS = ['session-1', 'session-2', 'session-3', 'session-4', 'session-5', 'session-6'];

function isValidSessionId(val) {
  return typeof val === 'string' && SESSION_IDS.includes(val);
}

function getSessionAuthClientId(sessionId) {
  if (sessionId === 'session-1') {
    const legacyDir = path.join(SESSION_DIR, 'session-whatsapp-checker');
    const newDir = path.join(SESSION_DIR, 'session-wantap-session-1');
    if (fs.existsSync(legacyDir) && !fs.existsSync(newDir)) {
      return 'whatsapp-checker';
    }
  }
  return `wantap-${sessionId}`;
}

function getSessionAuthDir(sessionId) {
  return path.join(SESSION_DIR, `session-${getSessionAuthClientId(sessionId)}`);
}

function hasSavedAuthDir(sessionId) {
  try {
    const dir = getSessionAuthDir(sessionId);
    return fs.existsSync(dir) && fs.readdirSync(dir).length > 0;
  } catch {
    return false;
  }
}

const VALID_PROXY_PROTOCOLS = new Set(['direct', 'http', 'https', 'socks4', 'socks5']);

function sanitizeProxyConfig(raw) {
  const src = raw && typeof raw === 'object' ? raw : {};
  const rawProto = typeof src.protocol === 'string' ? src.protocol.trim().toLowerCase() : 'direct';
  const protocol = VALID_PROXY_PROTOCOLS.has(rawProto) ? rawProto : 'direct';
  const host = typeof src.host === 'string' ? src.host.trim().replace(/[^a-zA-Z0-9.:_-]/g, '').slice(0, 128) : '';
  const portNum = Number(src.port);
  const port = Number.isInteger(portNum) && portNum >= 1 && portNum <= 65535 ? portNum : null;
  const username = typeof src.username === 'string' ? src.username.trim().slice(0, 128) : '';
  const password = typeof src.password === 'string' ? src.password.slice(0, 128) : '';
  if (protocol === 'direct' || !host || !port) {
    return { protocol: 'direct', host: '', port: null, username: '', password: '' };
  }
  return { protocol, host, port, username, password };
}

function createDefaultSessionMeta(sessionId, slot) {
  return {
    id: sessionId,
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

function createSessionRuntime() {
  return {
    instance: null,
    status: 'idle',
    isReady: false,
    isInitializing: false,
    initStartedAt: 0,
    hasAuthenticated: false,
    authStage: 'idle',
    authMessage: null,
    authProgress: null,
    lastAuthBroadcastAt: 0,
    latencyMs: null,
    pingCheckedAt: null,
    ipInfo: null,
    ipLookupPending: false,
    rxBytes: 0,
    txBytes: 0,
    rxBps: 0,
    txBps: 0,
    lastBwRxBytes: 0,
    lastBwTxBytes: 0,
    lastBwSampleAt: 0,
    readyAt: 0,
    consecutiveWatchdogMisses: 0,
    lastInjectionCrashAt: 0,
    qrCodeUrl: null,
    pairingCode: null,
    pairingPhone: null,
    pairingRequestedAt: 0,
    pairingPending: false,
    pairingWatchdogRepairing: false,
    reconnectTimer: null,
    consecutiveInitFailures: 0,
    intentionalLogout: false,
    lastFailedAt: 0,
    profilePicCache: new Map(),
    lidPhoneCache: new Map(),
    messageAckMetaMap: new Map(),
    recentCallLogs: [],
  };
}

const sessionMetaMap = new Map();
const sessionRuntimes = new Map();
let activeSessionId = 'session-1';
let lastFailoverAt = 0;

function loadSessionsMetadata() {
  let savedActive = 'session-1';
  let parsedSessions = {};
  try {
    if (fs.existsSync(SESSIONS_META_FILE)) {
      const raw = JSON.parse(fs.readFileSync(SESSIONS_META_FILE, 'utf8'));
      if (raw && typeof raw === 'object') {
        if (isValidSessionId(raw.activeSessionId)) {
          savedActive = raw.activeSessionId;
        }
        if (raw.sessions && typeof raw.sessions === 'object') {
          parsedSessions = raw.sessions;
        }
      }
    }
  } catch (err) {
    console.warn('[WARN] Gagal membaca metadata sesi:', err.message);
  }
  activeSessionId = savedActive;
  SESSION_IDS.forEach((id, idx) => {
    const slot = idx + 1;
    const base = createDefaultSessionMeta(id, slot);
    const saved = parsedSessions[id];
    if (saved && typeof saved === 'object') {
      base.label =
        typeof saved.label === 'string' && saved.label.trim()
          ? saved.label.trim().slice(0, 40)
          : base.label;
      base.phoneDigits =
        typeof saved.phoneDigits === 'string' && /^[0-9]{5,18}$/.test(saved.phoneDigits)
          ? saved.phoneDigits
          : null;
      base.pushname =
        typeof saved.pushname === 'string' && saved.pushname.trim()
          ? saved.pushname.trim().slice(0, 60)
          : null;
      base.everConnected = Boolean(saved.everConnected);
      base.lastConnectedAt = typeof saved.lastConnectedAt === 'number' ? saved.lastConnectedAt : null;
      base.lastDisconnectedAt =
        typeof saved.lastDisconnectedAt === 'number' ? saved.lastDisconnectedAt : null;
      base.lastDisconnectReason =
        typeof saved.lastDisconnectReason === 'string' ? saved.lastDisconnectReason : null;
      base.proxyConfig = sanitizeProxyConfig(saved.proxyConfig);
    }
    sessionMetaMap.set(id, base);
    if (!sessionRuntimes.has(id)) {
      sessionRuntimes.set(id, createSessionRuntime());
    }
  });
}

function saveSessionsMetadata() {
  try {
    const sessionsObj = {};
    SESSION_IDS.forEach((id) => {
      const m = sessionMetaMap.get(id);
      if (m) sessionsObj[id] = m;
    });
    fs.writeFileSync(
      SESSIONS_META_FILE,
      JSON.stringify({ activeSessionId, sessions: sessionsObj }, null, 2),
      'utf8',
    );
  } catch (err) {
    console.warn('[WARN] Gagal menyimpan metadata sesi:', err.message);
  }
}

loadSessionsMetadata();

let client = null;
let connectionState = 'initializing'; // 'initializing' | 'qr' | 'ready' | 'disconnected'
let isClientReady = false;
let isInitializingClient = false;
let latestQrDataUrl = null;
let latestPairingCode = null;
let latestPairingPhone = null;
let reconnectTimer = null;

function getSessionSnapshot(sessionId) {
  const meta = sessionMetaMap.get(sessionId);
  const rt = sessionRuntimes.get(sessionId);
  const hasSavedAuth = hasSavedAuthDir(sessionId);
  const healthyReady = Boolean(rt && rt.isReady && rt.instance !== null);
  const pCfg = sanitizeProxyConfig(meta && meta.proxyConfig);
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
    status: rt ? (healthyReady ? 'ready' : rt.status === 'ready' ? 'disconnected' : rt.status) : 'idle',
    isReady: healthyReady,
    isInitializing: healthyReady ? false : Boolean(rt && rt.isInitializing),
    isActive: sessionId === activeSessionId,
    hasSavedAuth,
    hasAuthenticated: healthyReady ? false : Boolean(rt && rt.hasAuthenticated),
    authStage: healthyReady ? 'ready' : rt && rt.authStage ? rt.authStage : 'idle',
    authMessage: rt && rt.authMessage ? rt.authMessage : null,
    authProgress: healthyReady ? 100 : rt && typeof rt.authProgress === 'number' ? rt.authProgress : null,
    qrCodeUrl: healthyReady ? null : rt ? rt.qrCodeUrl : null,
    pairingCode: healthyReady ? null : rt ? rt.pairingCode : null,
    pairingPhone: healthyReady ? null : rt ? rt.pairingPhone : null,
    pairingRequestedAt: healthyReady ? null : rt && rt.pairingRequestedAt > 0 ? rt.pairingRequestedAt : null,
    pairingLoading: healthyReady ? false : Boolean(rt && rt.pairingPending),
    latencyMs: healthyReady ? rt.latencyMs : null,
    pingCheckedAt: rt ? rt.pingCheckedAt : null,
    proxyConfig: {
      protocol: pCfg.protocol,
      host: pCfg.host,
      port: pCfg.port,
      username: pCfg.username || '',
      hasPassword: Boolean(pCfg.password),
      enabled: proxyEnabled,
    },
    ipInfo: rt ? rt.ipInfo : null,
    bandwidth: {
      rxBytes: rt ? rt.rxBytes : 0,
      txBytes: rt ? rt.txBytes : 0,
      rxBps: rt ? rt.rxBps : 0,
      txBps: rt ? rt.txBps : 0,
    },
  };
}

function getSessionsPayload() {
  return {
    activeSessionId,
    maxSessions: MAX_SESSIONS,
    engineAvailable: true,
    sessions: SESSION_IDS.map((id) => getSessionSnapshot(id)),
  };
}

function broadcastSessionsUpdate() {
  io.emit('sessions_update', getSessionsPayload());
}

function setSessionAuthProgress(sessionId, stage, message = null, progress = null, opts = {}) {
  const rt = sessionRuntimes.get(sessionId);
  if (!rt) return;
  const broadcast = opts.broadcast !== false;
  const throttleMs = Number(opts.throttleMs || 0);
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
    now - (rt.lastAuthBroadcastAt || 0) < throttleMs &&
    (rt.authProgress === null || rt.authProgress < 100) &&
    (prevProgress === null || rt.authProgress === null || Math.abs(rt.authProgress - prevProgress) < 5)
  ) {
    return;
  }
  rt.lastAuthBroadcastAt = now;
  broadcastSessionsUpdate();
}

function measureTcpPing(host, port, timeoutMs = 2500) {
  return new Promise((resolve) => {
    const started = Date.now();
    let settled = false;
    const sock = net.createConnection({ host, port });
    const finish = (ms) => {
      if (settled) return;
      settled = true;
      try {
        sock.destroy();
      } catch {
        // ignore
      }
      resolve(ms);
    };
    sock.setTimeout(timeoutMs);
    sock.once('connect', () => finish(Math.max(1, Date.now() - started)));
    sock.once('timeout', () => finish(null));
    sock.once('error', () => finish(null));
  });
}

function measureIcmpPing(host = '8.8.8.8', timeoutMs = 3000) {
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

async function measurePingTo8888() {
  const icmpMs = await measureIcmpPing('8.8.8.8', 3000);
  if (icmpMs !== null) return icmpMs;
  const tcp443 = await measureTcpPing('8.8.8.8', 443, 2500);
  if (tcp443 !== null) return tcp443;
  return measureTcpPing('8.8.8.8', 53, 2500);
}

async function measureSessionLatency(sessionId) {
  const rt = sessionRuntimes.get(sessionId);
  if (!rt || !rt.isReady || !rt.instance) {
    if (rt) rt.latencyMs = null;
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
      new Promise((_, reject) => setTimeout(() => reject(new Error('ping timeout')), 3000)),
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
const lastSignalOnlineMap = new Map();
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

function mapGeoPayload(data, viaProxy, proxyProtocol) {
  const ip = String(data.ip || data.query || '').trim();
  if (!ip || net.isIP(ip) === 0) return null;
  const ccRaw = String(data.country_code || data.countryCode || '').trim().toUpperCase();
  const connObj = data.connection && typeof data.connection === 'object' ? data.connection : null;
  const isp = String((connObj && (connObj.isp || connObj.org)) || data.org || data.isp || '').trim() || null;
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

async function fetchGeoViaBrowserPage(browserObj, pCfg, viaProxy) {
  if (!browserObj || typeof browserObj.newPage !== 'function') return null;
  let tempPage = null;
  try {
    tempPage = await withTimeout(browserObj.newPage(), 5000, 'newPageIp');
    if (
      viaProxy &&
      (pCfg.protocol === 'http' || pCfg.protocol === 'https') &&
      pCfg.username &&
      typeof tempPage.authenticate === 'function'
    ) {
      await tempPage.authenticate({ username: pCfg.username, password: pCfg.password || '' }).catch(() => {});
    }
    const endpoints = [
      'https://ipwho.is/?fields=success,ip,country_code,country,city,region,connection',
      'https://ipapi.co/json/',
      'https://api.ipify.org?format=json',
    ];
    for (const endpoint of endpoints) {
      try {
        await withTimeout(tempPage.goto(endpoint, { waitUntil: 'domcontentloaded', timeout: 7500 }), 8000, 'geoGoto');
        const rawText = await withTimeout(
          tempPage.evaluate(() => (document.body ? document.body.innerText || document.body.textContent || '' : '')),
          2000,
          'geoBody',
        );
        const parsed = JSON.parse(String(rawText || '').trim());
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

async function fetchDirectGeoFromNode() {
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
      const parsed = await resp.json();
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

async function checkSessionPublicIp(sessionId, { broadcast = true } = {}) {
  const rt = sessionRuntimes.get(sessionId);
  const meta = sessionMetaMap.get(sessionId);
  if (!rt || !meta) return null;
  if (rt.ipLookupPending) return rt.ipInfo;

  const pCfg = sanitizeProxyConfig(meta.proxyConfig);
  const viaProxy = Boolean(pCfg.protocol !== 'direct' && pCfg.host && pCfg.port);
  rt.ipLookupPending = true;
  try {
    let result = null;
    const inst = rt.instance;
    if (inst && !isPupPageDetached(inst)) {
      const browserObj = inst.pupBrowser || (inst.pupPage && typeof inst.pupPage.browser === 'function' ? inst.pupPage.browser() : null);
      if (browserObj) {
        result = await fetchGeoViaBrowserPage(browserObj, pCfg, viaProxy).catch(() => null);
      }
    }
    if (!result && !viaProxy) {
      result = await fetchDirectGeoFromNode().catch(() => null);
    }
    if (!result) {
      rt.ipInfo = {
        publicIp: rt.ipInfo && rt.ipInfo.viaProxy === viaProxy ? rt.ipInfo.publicIp : null,
        countryCode: rt.ipInfo && rt.ipInfo.viaProxy === viaProxy ? rt.ipInfo.countryCode : null,
        countryName: rt.ipInfo && rt.ipInfo.viaProxy === viaProxy ? rt.ipInfo.countryName : null,
        city: rt.ipInfo && rt.ipInfo.viaProxy === viaProxy ? rt.ipInfo.city : null,
        region: rt.ipInfo && rt.ipInfo.viaProxy === viaProxy ? rt.ipInfo.region : null,
        isp: rt.ipInfo && rt.ipInfo.viaProxy === viaProxy ? rt.ipInfo.isp : null,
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
    if (broadcast) broadcastSessionsUpdate();
    return rt.ipInfo;
  } finally {
    rt.ipLookupPending = false;
  }
}

async function fetchSavedPhoneContacts(targetSessionId) {
  const rt = sessionRuntimes.get(targetSessionId);
  const meta = sessionMetaMap.get(targetSessionId);
  const label = (meta && meta.label) || targetSessionId;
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
  const rawList = [];

  if (typeof inst.getContacts === 'function') {
    try {
      const contacts = await withTimeout(inst.getContacts(), 15000, 'getContacts');
      if (Array.isArray(contacts)) {
        const extractStrJid = (v) => {
          if (!v) return '';
          if (typeof v === 'string') return v.trim();
          if (typeof v === 'object') {
            if (typeof v._serialized === 'string') return v._serialized.trim();
            if (v.user && v.server) return `${v.user}@${v.server}`;
          }
          return '';
        };
        for (const c of contacts) {
          const jid = String((c && c.id && c.id._serialized) || '');
          const isLid = jid.endsWith('@lid') || (c && c.id && c.id.server === 'lid') || Boolean(c && c.isLID);
          const pnJid = extractStrJid(c && (c.phoneNumber || c.pn || c.__x_phoneNumber));
          const pnDigits = pnJid && !pnJid.endsWith('@lid') ? pnJid.split('@')[0].replace(/[^0-9]/g, '') : '';
          const lidCacheHit = !pnDigits && isLid && jid ? rt.lidPhoneCache.get(jid) : null;
          const lidDigits = lidCacheHit && lidCacheHit.digits ? lidCacheHit.digits : '';
          const rawIdUser = String((c && c.id && c.id.user) || jid.split('@')[0] || '').replace(/[^0-9]/g, '');
          const candidateNum = String((c && c.number) || '').replace(/[^0-9]/g, '');
          let rawNum = pnDigits || lidDigits;
          if (!rawNum && !isLid) {
            rawNum = candidateNum || rawIdUser;
          } else if (!rawNum && isLid && candidateNum && candidateNum !== rawIdUser) {
            rawNum = candidateNum;
          }
          const effectiveJid = pnJid && !pnJid.endsWith('@lid')
            ? pnJid
            : rawNum && isLid && rawNum !== rawIdUser
              ? `${rawNum}@c.us`
              : jid;
          const name = String((c && (c.name || c.shortName || c.pushname)) || '').trim();
          rawList.push({
            jid: effectiveJid,
            number: rawNum,
            name,
            isMyContact: Boolean(c && c.isMyContact),
            isWAContact: Boolean(c && c.isWAContact),
            isGroup: Boolean(c && c.isGroup) || jid.endsWith('@g.us'),
          });
        }
      }
    } catch (err) {
      console.warn(`[CONTACTS][${targetSessionId}] getContacts gagal (${err && err.message ? err.message : err}), mencoba fallback Store...`);
    }
  }

  if (rawList.length === 0 && inst.pupPage && !isPupPageDetached(inst)) {
    try {
      const pageContacts = await withTimeout(
        inst.pupPage.evaluate(async () => {
          let storeContact = window.Store && window.Store.Contact;
          if (!storeContact && typeof window.require === 'function') {
            try {
              const mod = window.require('WAWebContactCollection');
              if (mod && mod.ContactCollection) storeContact = mod.ContactCollection;
            } catch {
              // ignore
            }
          }
          if (!storeContact && Array.isArray(window.webpackChunkwhatsapp_web_client)) {
            try {
              let wpReq = null;
              window.webpackChunkwhatsapp_web_client.push([
                [`__wantap_contacts_${Date.now()}`],
                {},
                (r) => { wpReq = r; },
              ]);
              const mods = wpReq && wpReq.c && typeof wpReq.c === 'object' ? Object.values(wpReq.c) : [];
              for (let i = 0; i < mods.length; i += 1) {
                const expObj = mods[i] && mods[i].exports;
                const cc = (expObj && expObj.ContactCollection) || expObj;
                if (cc && typeof cc.getModelsArray === 'function' && Array.isArray(cc.models)) {
                  storeContact = cc;
                  break;
                }
              }
            } catch {
              // ignore
            }
          }
          const safeReq = (m) => {
            try {
              return typeof window.require === 'function' ? window.require(m) : null;
            } catch {
              return null;
            }
          };
          const lidUtils = (window.Store && window.Store.LidUtils) || safeReq('WAWebLidUtils') || null;
          const pickStr = (v) => {
            if (!v) return '';
            if (typeof v === 'string') return v.trim();
            if (typeof v === 'object') {
              if (typeof v._serialized === 'string') return v._serialized.trim();
              if (v.user && v.server) return `${v.user}@${v.server}`;
            }
            return '';
          };
          const arr =
            storeContact && typeof storeContact.getModelsArray === 'function'
              ? storeContact.getModelsArray()
              : storeContact && Array.isArray(storeContact.models)
                ? storeContact.models
                : [];
          const out = [];
          for (const c of arr) {
            const idObj = (c && c.id) || {};
            const jid = String(idObj._serialized || '');
            const isLid = jid.endsWith('@lid') || idObj.server === 'lid';
            let pnStr =
              pickStr(c && c.phoneNumber) ||
              pickStr(c && c.__x_phoneNumber) ||
              pickStr(c && c.pn) ||
              (c && typeof c.userid === 'string' && /^[0-9]{6,15}$/.test(c.userid) ? `${c.userid}@c.us` : '');
            if (!pnStr && isLid && lidUtils && typeof lidUtils.getPhoneNumber === 'function' && c && c.id) {
              try {
                const resolved = await lidUtils.getPhoneNumber(c.id);
                pnStr = pickStr(resolved);
              } catch {
                // ignore
              }
            }
            const pnDigits = pnStr && !pnStr.endsWith('@lid') ? pnStr.split('@')[0].replace(/[^0-9]/g, '') : '';
            const num =
              pnDigits ||
              (!isLid ? String((c && c.number) || idObj.user || jid.split('@')[0] || '') : '');
            const nm = String((c && (c.name || c.shortName || c.pushname || c.verifiedName)) || '').trim();
            out.push({
              jid: pnStr && !pnStr.endsWith('@lid') ? pnStr : jid,
              number: num,
              name: nm,
              isMyContact: Boolean(c && (c.isMyContact || c.isAddressBookContact)),
              isWAContact: Boolean(c && c.isWAContact),
              isGroup: Boolean(c && c.isGroup) || idObj.server === 'g.us' || jid.endsWith('@g.us'),
            });
          }
          return out;
        }),
        12000,
        'storeContacts',
      );
      if (Array.isArray(pageContacts)) {
        rawList.push(...pageContacts);
      }
    } catch (err) {
      console.warn(`[CONTACTS][${targetSessionId}] Store fallback gagal: ${err && err.message ? err.message : err}`);
    }
  }

  const filterValid = (onlySaved) => {
    const seen = new Map();
    for (const item of rawList) {
      if (item.isGroup) continue;
      if (
        item.jid.endsWith('@g.us') ||
        item.jid.endsWith('@broadcast') ||
        item.jid.endsWith('@newsletter') ||
        item.jid === 'status@broadcast' ||
        item.jid.endsWith('@lid')
      ) {
        continue;
      }
      if (onlySaved && !item.isMyContact && !item.name) continue;
      const cleaned = cleanAndFormatNumber(item.number);
      if (!cleaned || cleaned.length < 7 || cleaned.length > 15 || !/^[0-9]+$/.test(cleaned)) continue;
      const existingName = seen.get(cleaned);
      if (!existingName || (!existingName && item.name)) {
        seen.set(cleaned, item.name || '');
      }
    }
    const byName = new Map();
    for (const [number, name] of seen.entries()) {
      const normName = String(name || '').trim().toLowerCase();
      if (!normName || /^[+0-9\s\-()]+$/.test(normName)) continue;
      const arr = byName.get(normName) || [];
      arr.push(number);
      byName.set(normName, arr);
    }
    for (const nums of byName.values()) {
      if (nums.length < 2) continue;
      if (!nums.some((n) => n.length >= 8 && n.length <= 13)) continue;
      for (const n of nums) {
        if (n.length >= 14) seen.delete(n);
      }
    }
    return Array.from(seen.entries())
      .map(([number, name]) => ({ number, name }))
      .sort((a, b) => (a.name || a.number).localeCompare(b.name || b.number));
  };

  let contacts = filterValid(true);
  if (contacts.length === 0) {
    contacts = filterValid(false);
  }

  return {
    ok: true,
    sessionId: targetSessionId,
    label,
    total: contacts.length,
    contacts,
    txtContent: contacts.map((c) => c.number).join('\n'),
  };
}

const serverStats = {
  startedAt: Date.now(),
  recoveredErrors: 0,
  autoReconnects: 0,
  watchdogRepairs: 0,
  lastRecoveryAt: 0,
  lastRecoveryMessage: '',
};

// Status pemindaian tunggal yang aman & terikat pemilik socket
const currentScan = {
  isActive: false,
  type: null, // 'mass' | 'instant'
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

const currentSend = {
  isActive: false,
  ownerSocketId: null,
  cancelRequested: false,
};

const onlineClients = new Set();

let consecutiveInitFailures = 0;

const attachedPupPages = new WeakSet();

function isTransientPuppeteerError(err) {
  const msg = err && err.message ? err.message : String(err || '');
  return /detached\s*frame|frame.*detached|Attempted to use detached|Execution context was destroyed|Target closed|Session closed|Protocol error|browser has disconnected|page has been closed|Page crashed|Most likely the page has been closed|Evaluation failed|Runtime\.callFunctionOn|Cannot read properties of undefined \(reading 'evaluate'\)|WebSocket is not open|ERR_NETWORK|ERR_INTERNET_DISCONNECTED|ERR_CONNECTION_RESET|ERR_CONNECTION_CLOSED/i.test(
    msg,
  );
}

function isPupPageDetached(inst) {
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

function attachPupPageHealthListeners(sessionId, inst) {
  const page = inst && inst.pupPage;
  if (!page || typeof page.on !== 'function' || attachedPupPages.has(page)) return;
  attachedPupPages.add(page);

  const onDeadPage = (reason) => {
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

function isWhatsAppInjectionError(err) {
  const msg = err && err.message ? err.message : String(err || '');
  return /window\.require is not a function|reading 'createWid'|WidFactory|WAWebQueryExistsJob:missing|WWebJS is not defined|Store is not defined|reading 'getNumberId'|reading 'isRegisteredUser'|reading 'getChats'|reading 'getChat'|reading 'getChatModel'|reading 'getMessageModel'|reading 'getMessages'|reading 'serializeChat'|Cannot read properties of (?:null|undefined) \(reading '(createWid|getChats|getChat|WidFactory)'\)/i.test(
    msg,
  );
}

async function inspectAndRepairPage(targetInstance, timeoutMs = 4500) {
  if (!targetInstance || !targetInstance.pupPage || isPupPageDetached(targetInstance)) {
    return { pageAlive: false, hasAppShell: false, hasBridge: false, hasWidFactory: false, repairedNow: false };
  }
  try {
    return await withTimeout(
      targetInstance.pupPage.evaluate(() => {
        const safeReq = (name) => {
          try {
            if (typeof window.require === 'function') {
              const mod = window.require(name);
              if (mod && (typeof mod === 'object' || typeof mod === 'function')) return mod;
            }
          } catch {
            return null;
          }
          return null;
        };
        let cachedMods = null;
        const getWebpackModules = () => {
          if (cachedMods) return cachedMods;
          try {
            const chunks = window.webpackChunkwhatsapp_web_client;
            if (!Array.isArray(chunks)) { cachedMods = []; return cachedMods; }
            let wpReq = null;
            const probeId = `__wantap_probe_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`;
            chunks.push([[probeId], {}, (r) => { wpReq = r; }]);
            const cache = wpReq && wpReq.c;
            cachedMods = cache && typeof cache === 'object' ? Object.values(cache) : [];
            return cachedMods;
          } catch {
            cachedMods = [];
            return cachedMods;
          }
        };
        const findWebpackExport = (predicate) => {
          const mods = getWebpackModules();
          for (let i = 0; i < mods.length; i += 1) {
            const rawExp = mods[i] && mods[i].exports;
            if (!rawExp || (typeof rawExp !== 'object' && typeof rawExp !== 'function')) continue;
            try {
              if (predicate(rawExp)) return rawExp;
              if (rawExp.default && (typeof rawExp.default === 'object' || typeof rawExp.default === 'function') && predicate(rawExp.default)) {
                return rawExp.default;
              }
            } catch {
              // ignore
            }
          }
          return null;
        };
        const findMrModule = (propName) => {
          try {
            if (window.mR && typeof window.mR.findModule === 'function') {
              const res = window.mR.findModule((m) => m && typeof m[propName] === 'function');
              if (Array.isArray(res) && res[0]) return res[0];
            }
          } catch {
            return null;
          }
          return null;
        };

        let repairedNow = false;
        const curWf = window.Store && window.Store.WidFactory;
        if (!curWf || typeof curWf.createWid !== 'function') {
          const wfMod = safeReq('WAWebWidFactory');
          const widMod = safeReq('WAWebWid');
          const wfDirect =
            (wfMod && typeof wfMod.createWid === 'function' ? wfMod : null) ||
            (wfMod && wfMod.default && typeof wfMod.default.createWid === 'function' ? wfMod.default : null) ||
            (widMod && typeof widMod.createWid === 'function' ? widMod : null) ||
            findMrModule('createWid') ||
            findWebpackExport((exp) => typeof exp.createWid === 'function' && typeof exp.isWidlike === 'function') ||
            findWebpackExport((exp) => typeof exp.createWid === 'function');

          let repaired = wfDirect;
          if (!repaired) {
            const widCtorMod =
              (widMod && widMod.prototype && typeof widMod.prototype.isUser === 'function' ? widMod : null) ||
              (widMod && widMod.Wid && widMod.Wid.prototype && typeof widMod.Wid.prototype.isUser === 'function' ? widMod.Wid : null) ||
              findWebpackExport((exp) => {
                const p = exp && exp.prototype;
                return Boolean(p && typeof p.isUser === 'function' && typeof p.isGroup === 'function' && typeof p.toJid === 'function');
              });
            if (typeof widCtorMod === 'function') {
              repaired = {
                createWid: (idStr) => new widCtorMod(String(idStr)),
                createWidFromWidLike: (idLike) => {
                  const s = typeof idLike === 'string' ? idLike : String((idLike && idLike._serialized) || idLike || '');
                  return new widCtorMod(s);
                },
              };
            }
          }
          if (repaired) {
            if (!window.Store || typeof window.Store !== 'object') window.Store = {};
            window.Store.WidFactory = repaired;
            repairedNow = true;
          }
        }

        const hasAppShell = Boolean(
          document.querySelector('#pane-side, [data-testid="chat-list"], #app .two, [data-testid="conversation-panel-wrapper"]'),
        );
        const hasWidFactory = Boolean(
          window.Store && window.Store.WidFactory && typeof window.Store.WidFactory.createWid === 'function',
        );
        const hasBridge = Boolean(
          window.Store ||
            typeof window.require === 'function' ||
            (window.WWebJS &&
              (typeof window.WWebJS.getNumberId === 'function' || typeof window.WWebJS.getChats === 'function')),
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

async function waitForPageInjection(maxWaitMs = 6000) {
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

function isRecoverableRuntimeError(err) {
  const msg = err && err.message ? err.message : String(err || '');
  const code = err && err.code ? String(err.code) : '';
  if (/^(ECONNRESET|EPIPE|EBUSY|ENOENT|EPERM|ETIMEDOUT|ENOTFOUND|EAI_AGAIN|ECONNREFUSED|ERR_HTTP_HEADERS_SENT|ERR_STREAM_DESTROYED|ENOTEMPTY)$/.test(code)) {
    return true;
  }
  return /ECONNRESET|EPIPE|EBUSY|ETIMEDOUT|ENOTFOUND|EAI_AGAIN|socket hang up|write after end|ERR_HTTP_HEADERS_SENT/i.test(msg);
}

function isWaitingTimeoutError(err) {
  const msg = err && err.message ? err.message : String(err || '');
  return /Waiting failed|timeout.*exceeded|Navigation timeout|auth timeout|ERR_TIMED_OUT/i.test(msg);
}

function getReconnectDelayMs(consecutiveFailures, baseMs = 4000) {
  const exp = Math.min(Math.max(0, consecutiveFailures || 0), 5);
  return Math.min(30000, Math.round(baseMs * Math.pow(1.45, exp)));
}

async function removeDirSafely(targetDir, retries = 4) {
  for (let attempt = 1; attempt <= retries; attempt++) {
    try {
      if (fs.existsSync(targetDir)) {
        fs.rmSync(targetDir, { recursive: true, force: true });
      }
      return true;
    } catch (err) {
      if (attempt < retries) {
        await new Promise((r) => setTimeout(r, 800));
      } else {
        console.warn(`[WARN] Gagal menghapus folder ${path.basename(targetDir)}:`, err.message);
      }
    }
  }
  return false;
}

function isBrowserAlreadyRunningError(err) {
  const msg = err && err.message ? err.message : String(err || '');
  return /already running for|use a different .?userDataDir|stop the running browser|user data directory is already in use|processsingleton|singletonlock|failed to launch.*singleton|lockfile/i.test(
    msg,
  );
}

function cleanStaleBrowserLocks(sessionId) {
  const idsToClean = sessionId ? [sessionId] : SESSION_IDS;
  for (const id of idsToClean) {
    const profileDir = getSessionAuthDir(id);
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
}

function killOrphanedBrowsersForProfile(profileDir) {
  let killedCount = 0;
  try {
    const resolvedRoot = path.resolve(SESSION_DIR);
    const resolvedProfile = path.resolve(profileDir);
    if (!resolvedProfile || resolvedProfile === resolvedRoot || !resolvedProfile.startsWith(resolvedRoot + path.sep)) {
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
  } catch (err) {
    console.warn('[LOCK-REPAIR] Pemeriksaan proses browser sisa gagal:', err && err.message ? err.message : err);
  }
  return killedCount;
}

async function releaseBrowserProfileLock(sessionId, forceKillOrphans = true) {
  const profileDir = getSessionAuthDir(sessionId);
  let killed = 0;
  if (forceKillOrphans) {
    killed = killOrphanedBrowsersForProfile(profileDir);
    if (killed > 0) await new Promise((resolve) => setTimeout(resolve, 1100));
  }
  cleanStaleBrowserLocks(sessionId);
  if (killed > 0) {
    await new Promise((resolve) => setTimeout(resolve, 350));
    cleanStaleBrowserLocks(sessionId);
  }
  return killed;
}

const sessionContactsCache = new Map();
const sessionGroupsCache = new Map();
const sessionStoriesCache = new Map();
const sessionLiveStoriesMap = new Map();
const storiesFetchInFlight = new Map();
const storyMediaInFlight = new Map();
const storyMediaMemoryCache = new Map();
const GROUPS_CACHE_TTL_MS = 60 * 1000;
const LIVE_STORY_TTL_MS = 36 * 60 * 60 * 1000;
const LIVE_STORY_MAX_PER_SESSION = 200;
const STORY_LIST_CACHE_TTL_MS = 90 * 1000;
const STORY_EMPTY_CACHE_TTL_MS = 5 * 1000;
function recordLiveStory(sid, entry) {
  if (!sid || !entry || !entry.authorId || !entry.item || !entry.item.id) return;
  let map = sessionLiveStoriesMap.get(sid);
  if (!map) {
    map = new Map();
    sessionLiveStoriesMap.set(sid, map);
  }
  map.set(entry.item.id, entry);
  const cutoffSec = Math.floor((Date.now() - LIVE_STORY_TTL_MS) / 1000);
  for (const [k, v] of map.entries()) {
    if (v && v.item && v.item.timestamp > 0 && v.item.timestamp < cutoffSec) map.delete(k);
  }
  while (map.size > LIVE_STORY_MAX_PER_SESSION) {
    const oldestKey = map.keys().next().value;
    if (!oldestKey) break;
    map.delete(oldestKey);
  }
  sessionStoriesCache.delete(sid);
}
const STORY_MEDIA_CACHE_MAX = 45;
function setStoryMediaCacheEntry(key, dataUrl, mimetype) {
  if (storyMediaMemoryCache.has(key)) storyMediaMemoryCache.delete(key);
  storyMediaMemoryCache.set(key, { dataUrl, mimetype, expiresAt: Date.now() + 10 * 60 * 1000 });
  while (storyMediaMemoryCache.size > STORY_MEDIA_CACHE_MAX) {
    const oldestKey = storyMediaMemoryCache.keys().next().value;
    if (!oldestKey) break;
    storyMediaMemoryCache.delete(oldestKey);
  }
}
const chatMediaInFlight = new Map();
const chatMediaMemoryCache = new Map();
const CHAT_MEDIA_CACHE_MAX = 24;
const CHAT_MEDIA_CACHE_TTL_MS = 15 * 60 * 1000;
const CHAT_MEDIA_CACHE_MAX_CHARS = 12000000;
function setChatMediaCacheEntry(key, dataUrl, mimetype, filename) {
  if (dataUrl.length > CHAT_MEDIA_CACHE_MAX_CHARS) return;
  if (chatMediaMemoryCache.has(key)) chatMediaMemoryCache.delete(key);
  chatMediaMemoryCache.set(key, { dataUrl, mimetype, filename, expiresAt: Date.now() + CHAT_MEDIA_CACHE_TTL_MS });
  while (chatMediaMemoryCache.size > CHAT_MEDIA_CACHE_MAX) {
    const oldestKey = chatMediaMemoryCache.keys().next().value;
    if (!oldestKey) break;
    chatMediaMemoryCache.delete(oldestKey);
  }
}

function clearSessionReconnectTimer(sessionId) {
  const rt = sessionRuntimes.get(sessionId);
  if (rt && rt.reconnectTimer) {
    clearTimeout(rt.reconnectTimer);
    rt.reconnectTimer = null;
  }
}

function scheduleSessionReconnect(sessionId, delayMs = 5000) {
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
    initializeSessionClient(sessionId).catch((err) => {
      console.error(`[${sessionId}] Gagal inisialisasi ulang:`, err.message);
      const nextDelay = getReconnectDelayMs(rt.consecutiveInitFailures + 1, 4000);
      scheduleSessionReconnect(sessionId, nextDelay);
    });
  }, safeDelay);
}

function clearReconnectTimer() {
  clearSessionReconnectTimer(activeSessionId);
}

function scheduleReconnect(delayMs = 5000) {
  scheduleSessionReconnect(activeSessionId, delayMs);
}

let isRecoveringFromCrash = false;
const recoveringSessions = new Map();
const RECOVER_LOCK_TTL_MS = 18000;
function refreshRecoveringFlag() {
  const now = Date.now();
  for (const [sid, ts] of recoveringSessions.entries()) {
    if (now - ts > RECOVER_LOCK_TTL_MS) recoveringSessions.delete(sid);
  }
  isRecoveringFromCrash = recoveringSessions.size > 0;
}
function handleTransientPuppeteerCrash(source, err, targetSessionId) {
  const msg = err && err.message ? err.message : String(err || '');
  serverStats.recoveredErrors += 1;
  serverStats.lastRecoveryAt = Date.now();
  serverStats.lastRecoveryMessage = `[${source}] ${msg.slice(0, 120)}`;
  console.warn(`[WARN] Gangguan frame Puppeteer (${source}) ditangani tanpa mematikan server: ${msg}`);
  const sid = targetSessionId && sessionRuntimes.has(targetSessionId) ? targetSessionId : activeSessionId;
  refreshRecoveringFlag();
  if (recoveringSessions.has(sid)) return;
  recoveringSessions.set(sid, Date.now());
  refreshRecoveringFlag();
  const rt = sessionRuntimes.get(sid);
  const meta = sessionMetaMap.get(sid);
  const wasActive = sid === activeSessionId;
  const crashedBeforeReady = rt ? !rt.isReady : !isClientReady;
  if (wasActive && currentScan.isActive && !currentScan.cancelRequested) {
    pauseScanForFailover(
      `Koneksi ${meta ? meta.label : sid} terputus sementara — memulihkan & melanjutkan pemindaian...`,
    );
  }
  if (wasActive) cancelActiveSend('Koneksi browser WhatsApp terputus sementara.');
  if (rt) {
    rt.profilePicCache.clear();
    rt.lidPhoneCache.clear();
    rt.isReady = false;
    rt.isInitializing = false;
    rt.hasAuthenticated = false;
    rt.initStartedAt = 0;
    rt.qrCodeUrl = null;
    rt.pairingCode = null;
    rt.pairingPhone = null;
    rt.status = 'disconnected';
    rt.lastFailedAt = Date.now();
    if (crashedBeforeReady) rt.consecutiveInitFailures += 1;
  }
  if (meta) {
    meta.lastDisconnectedAt = Date.now();
    meta.lastDisconnectReason = msg.slice(0, 140);
    saveSessionsMetadata();
  }
  if (wasActive) syncActiveSessionPointers();
  io.emit('self_heal_notice', {
    type: 'warning',
    title: 'Auto-Heal Aktif',
    message: `Koneksi ${meta ? meta.label : sid} mengalami gangguan frame browser. Sistem sedang memperbaiki & menyambungkan ulang otomatis tanpa menghapus sesi.`,
  });
  if (wasActive) {
    io.emit('whatsapp_disconnected', {
      sessionId: sid,
      reason: `Sesi ${meta ? meta.label : sid} terputus sementara. Memulihkan otomatis (Auto-Heal)...`,
    });
  }
  broadcastSessionsUpdate();
  const prevInstance = rt ? rt.instance : client;
  if (rt) rt.instance = null;
  if (wasActive) syncActiveSessionPointers();
  safeDestroyInstance(prevInstance)
    .then(async () => {
      await withTimeout(releaseBrowserProfileLock(sid, true), 6000, 'releaseLock').catch(() => {});
      cleanStaleBrowserLocks(sid);
    })
    .catch(() => {})
    .finally(async () => {
      try {
        if (wasActive) {
          const didFailover = await withTimeout(
            Promise.resolve(attemptAutoFailover(sid, 'Gangguan browser mendadak')),
            12000,
            'autoFailover',
          ).catch(() => false);
          if (!didFailover) {
            const delayMs = getReconnectDelayMs(Math.min(rt ? rt.consecutiveInitFailures : 0, 3), 2500);
            scheduleSessionReconnect(sid, delayMs);
          }
        } else {
          const delayMs = getReconnectDelayMs(Math.min(rt ? rt.consecutiveInitFailures : 0, 3), 3500);
          scheduleSessionReconnect(sid, delayMs);
        }
      } finally {
        recoveringSessions.delete(sid);
        refreshRecoveringFlag();
      }
    });
}

process.on('unhandledRejection', (reason) => {
  serverStats.recoveredErrors += 1;
  serverStats.lastRecoveryAt = Date.now();
  const msg = reason && reason.message ? reason.message : String(reason || '');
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

process.on('uncaughtException', (err) => {
  serverStats.recoveredErrors += 1;
  serverStats.lastRecoveryAt = Date.now();
  const msg = err && err.message ? err.message : String(err || '');
  serverStats.lastRecoveryMessage = `[uncaughtException] ${msg.slice(0, 120)}`;
  if (err && err.code === 'EADDRINUSE') {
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
  if (!isRecoveringFromCrash) {
    const rt = sessionRuntimes.get(activeSessionId);
    if (rt && !rt.isReady && !rt.isInitializing && !rt.reconnectTimer && !rt.intentionalLogout) {
      scheduleSessionReconnect(activeSessionId, 4000);
    }
  }
});

function getOwnerSocket() {
  if (!currentScan.ownerSocketId) return null;
  const sock = io.sockets.sockets.get(currentScan.ownerSocketId);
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

function pauseScanForFailover(reasonMessage) {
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

function resumeScanAfterFailover(delayMs = 1600, reasonMessage) {
  if (!currentScan.isActive || !currentScan.waitingForFailover || currentScan.cancelRequested) return;
  if (currentScan.failoverTimer) {
    clearTimeout(currentScan.failoverTimer);
    currentScan.failoverTimer = null;
  }
  currentScan.failoverTimer = setTimeout(() => {
    currentScan.failoverTimer = null;
    if (!currentScan.isActive || currentScan.cancelRequested) return;
    if (!client || !isClientReady) {
      return;
    }
    currentScan.waitingForFailover = false;
    currentScan.failoverSince = 0;
    const owner = getOwnerSocket();
    if (owner) {
      owner.emit('scan_status', {
        status: 'resumed',
        message:
          reasonMessage ||
          `Koneksi pulih! Melanjutkan pemeriksaan dari nomor ${currentScan.numbers[currentScan.index] || '-'} (${currentScan.index + 1}/${currentScan.numbers.length}).`,
        type: currentScan.type,
      });
    }
    runScanStep().catch((err) => {
      const msg = err && err.message ? err.message : String(err || '');
      if (isTransientPuppeteerError(err)) {
        pauseScanForFailover(`Gangguan sementara saat melanjutkan (${msg.slice(0, 80)}). Mencoba ulang otomatis...`);
        handleTransientPuppeteerCrash('resumeScanAfterFailover', err);
        return;
      }
      console.error('Gagal melanjutkan pemindaian pasca-failover:', msg);
      const errOwner = getOwnerSocket();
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

function cancelActiveScan(reasonMessage = 'Pemindaian dibatalkan.') {
  if (!currentScan.isActive) return;
  currentScan.cancelRequested = true;
  if (currentScan.nextTimer) {
    clearTimeout(currentScan.nextTimer);
    currentScan.nextTimer = null;
    const owner = getOwnerSocket();
    if (owner) {
      owner.emit('scan_status', {
        status: 'cancelled',
        message: reasonMessage,
        type: currentScan.type,
      });
    }
    resetScanState();
    return;
  }
  if (currentScan.failoverTimer || currentScan.waitingForFailover) {
    if (currentScan.failoverTimer) {
      clearTimeout(currentScan.failoverTimer);
      currentScan.failoverTimer = null;
    }
    const owner = getOwnerSocket();
    if (owner) {
      owner.emit('scan_status', {
        status: 'cancelled',
        message: reasonMessage,
        type: currentScan.type,
      });
    }
    resetScanState();
    return;
  }
  if (currentScan.isPaused && currentScan.resumePromiseResolve) {
    currentScan.resumePromiseResolve();
  }
}

function getSendOwnerSocket() {
  if (!currentSend.ownerSocketId) return null;
  const sock = io.sockets.sockets.get(currentSend.ownerSocketId);
  return sock && sock.connected ? sock : null;
}

function resetSendState() {
  currentSend.isActive = false;
  currentSend.ownerSocketId = null;
  currentSend.cancelRequested = false;
}

function cancelActiveSend(reasonMessage = 'Pengiriman pesan dibatalkan.') {
  if (!currentSend.isActive) return;
  currentSend.cancelRequested = true;
  const owner = getSendOwnerSocket();
  if (owner) {
    owner.emit('bulk_send_cancelled', { message: reasonMessage });
  }
}

let profilePicCache = new Map();
let lidPhoneCache = new Map();
const PROFILE_PIC_TTL_MS = 10 * 60 * 1000;
const PROFILE_PIC_MISS_TTL_MS = 30 * 1000;
const LID_PHONE_TTL_MS = 30 * 60 * 1000;
const LID_PHONE_MISS_TTL_MS = 2 * 60 * 1000;
const MAX_CACHE_ENTRIES = 300;
let messageAckMetaMap = new Map();
const MAX_ACK_META_ENTRIES = 5000;
let recentCallLogs = [];
const MAX_CALL_LOG_ENTRIES = 150;

function syncActiveSessionPointers() {
  const rt = sessionRuntimes.get(activeSessionId);
  if (!rt) return;
  client = rt.instance;
  isClientReady = rt.isReady;
  isInitializingClient = rt.isInitializing;
  latestQrDataUrl = rt.qrCodeUrl;
  latestPairingCode = rt.pairingCode;
  latestPairingPhone = rt.pairingPhone;
  connectionState =
    rt.status === 'ready'
      ? 'ready'
      : rt.status === 'qr'
        ? 'qr'
        : rt.status === 'initializing'
          ? 'initializing'
          : 'disconnected';
  reconnectTimer = rt.reconnectTimer;
  consecutiveInitFailures = rt.consecutiveInitFailures;
  profilePicCache = rt.profilePicCache;
  lidPhoneCache = rt.lidPhoneCache;
  messageAckMetaMap = rt.messageAckMetaMap;
  recentCallLogs = rt.recentCallLogs;
}

syncActiveSessionPointers();

function findHealthyReadyBackupSession(excludeId) {
  const now = Date.now();
  for (const candId of SESSION_IDS) {
    if (excludeId && candId === excludeId) continue;
    const candRt = sessionRuntimes.get(candId);
    if (candRt && candRt.isReady && candRt.instance) {
      if (isPupPageDetached(candRt.instance)) {
        candRt.isReady = false;
        candRt.qrCodeUrl = null;
        candRt.status = 'disconnected';
        candRt.lastFailedAt = now;
        setSessionAuthProgress(
          candId,
          'reconnecting',
          'Frame browser terputus di latar belakang — menjadwalkan pemulihan otomatis...',
          null,
          { broadcast: false },
        );
        scheduleSessionReconnect(candId, 2500);
        continue;
      }
      return candId;
    }
  }
  return null;
}

function attemptAutoFailover(disconnectedId, reason, options) {
  const force = Boolean(options && options.force);
  if (!force && disconnectedId !== activeSessionId) return false;
  const now = Date.now();
  const fromMeta = sessionMetaMap.get(disconnectedId);
  if (!fromMeta) return false;

  // Priority 1: live ready session (skip 15s cooldown if a live ready backup is available)
  const candId = findHealthyReadyBackupSession(disconnectedId);
  if (candId) {
    const candMeta = sessionMetaMap.get(candId);
    if (candMeta) {
      lastFailoverAt = now;
      activeSessionId = candId;
      saveSessionsMetadata();
      syncActiveSessionPointers();
      io.emit('session_failover', {
        fromSessionId: disconnectedId,
        fromLabel: fromMeta.label,
        toSessionId: candId,
        toLabel: candMeta.label,
        toPhone: candMeta.phoneDigits,
        reason,
      });
      broadcastSessionsUpdate();
      emitCurrentStateToSocket(io);
      console.log(`[FAILOVER] ${disconnectedId} -> ${candId} (${candMeta.label}, sudah siap).`);
      if (currentScan.isActive && currentScan.waitingForFailover && !currentScan.cancelRequested) {
        resumeScanAfterFailover(1200, `Beralih ke ${candMeta.label}. Melanjutkan pemindaian...`);
      }
      return true;
    }
  }

  if (!force && now - lastFailoverAt < 15000) return false;

  // Priority 2: previously connected session with saved auth on disk
  for (const candId of SESSION_IDS) {
    if (candId === disconnectedId) continue;
    const candRt = sessionRuntimes.get(candId);
    const candMeta = sessionMetaMap.get(candId);
    const recentlyFailed = candRt && candRt.lastFailedAt > 0 && now - candRt.lastFailedAt < 15000;
    if (candMeta && candMeta.everConnected && fs.existsSync(getSessionAuthDir(candId)) && !recentlyFailed) {
      lastFailoverAt = now;
      activeSessionId = candId;
      saveSessionsMetadata();
      syncActiveSessionPointers();
      io.emit('session_failover', {
        fromSessionId: disconnectedId,
        fromLabel: fromMeta.label,
        toSessionId: candId,
        toLabel: candMeta.label,
        toPhone: candMeta.phoneDigits,
        reason,
      });
      broadcastSessionsUpdate();
      emitCurrentStateToSocket(io);
      console.log(`[FAILOVER] ${disconnectedId} -> ${candId} (${candMeta.label}, memuat ulang sesi tersimpan).`);
      initializeSessionClient(candId).catch((err) => {
        console.error(`[FAILOVER][${candId}] Gagal memuat sesi cadangan:`, err.message);
      });
      return true;
    }
  }
  return false;
}
const IGNORED_INBOX_MSG_TYPES = new Set([
  'e2e_notification',
  'notification_template',
  'protocol',
  'gp2',
  'broadcast_notification',
]);

function normalizeUnixSec(raw) {
  const n = Number(raw);
  if (!Number.isFinite(n) || n <= 0) return null;
  return n > 1e12 ? Math.floor(n / 1000) : Math.floor(n);
}

function recordMessageAckMeta(messageId, ack, eventTimestamp = null, msgSentTimestamp = null) {
  const existing = messageAckMetaMap.get(messageId) || {
    ack: 0,
    sentAt: null,
    deliveredAt: null,
    readAt: null,
  };
  const evTs = normalizeUnixSec(eventTimestamp);
  const msgTs = normalizeUnixSec(msgSentTimestamp);
  const next = {
    ack: Math.max(existing.ack, ack),
    sentAt: existing.sentAt != null ? existing.sentAt : (ack >= 1 ? (msgTs != null ? msgTs : evTs) : null),
    deliveredAt: existing.deliveredAt != null ? existing.deliveredAt : (ack >= 2 ? evTs : null),
    readAt: existing.readAt != null ? existing.readAt : (ack >= 3 ? evTs : null),
  };
  if (ack >= 3 && !next.readAt && evTs) next.readAt = evTs;
  if (ack >= 2 && !next.deliveredAt && evTs) next.deliveredAt = evTs;
  if (ack >= 1 && !next.sentAt && (msgTs || evTs)) next.sentAt = msgTs != null ? msgTs : evTs;

  if (!messageAckMetaMap.has(messageId) && messageAckMetaMap.size >= MAX_ACK_META_ENTRIES) {
    const oldestKey = messageAckMetaMap.keys().next().value;
    if (oldestKey) messageAckMetaMap.delete(oldestKey);
  }
  messageAckMetaMap.set(messageId, next);
  return next;
}

function mapReceiptList(rawList) {
  if (!Array.isArray(rawList)) return [];
  return rawList
    .map((item) => {
      const rawId =
        typeof (item && item.id) === 'string'
          ? item.id
          : item && item.id && typeof item.id._serialized === 'string'
            ? item.id._serialized
            : item && item.id && typeof item.id.user === 'string'
              ? `${item.id.user}@c.us`
              : '';
      const t = normalizeUnixSec(item && item.t) || 0;
      return { id: rawId, t };
    })
    .filter((r) => Boolean(r.id) || r.t > 0)
    .sort((a, b) => a.t - b.t);
}

async function extractMetaFromMsgInfo(msg) {
  const id = String((msg && msg.id && msg.id._serialized) || '');
  if (!id || !msg.fromMe || typeof msg.getInfo !== 'function') return null;
  try {
    const info = await withTimeout(msg.getInfo(), 1800, 'msg.getInfo');
    if (!info) return null;
    const delivery = mapReceiptList(info.delivery);
    const read = mapReceiptList(info.read);
    const played = mapReceiptList(info.played);
    const firstDeliv = delivery.find((r) => r.t > 0);
    const firstRead = read.find((r) => r.t > 0) || played.find((r) => r.t > 0);
    const earliestDelivery = firstDeliv ? firstDeliv.t : null;
    const earliestRead = firstRead ? firstRead.t : null;
    const ack = typeof msg.ack === 'number' ? msg.ack : 1;
    const base = recordMessageAckMeta(id, ack, null, msg.timestamp != null ? msg.timestamp : null);
    const merged = {
      ack: Math.max(base.ack, earliestRead ? 3 : earliestDelivery ? 2 : ack),
      sentAt: base.sentAt != null ? base.sentAt : normalizeUnixSec(msg.timestamp),
      deliveredAt: earliestDelivery != null ? earliestDelivery : (base.deliveredAt != null ? base.deliveredAt : earliestRead),
      readAt: earliestRead != null ? earliestRead : base.readAt,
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

async function fetchContactPresence(targetJid) {
  if (!client || !isClientReady || !client.pupPage || !targetJid || targetJid.endsWith('@g.us')) {
    return null;
  }
  try {
    const presence = await withTimeout(
      client.pupPage.evaluate(async (jid) => {
        const safeReq = (mod) => {
          try {
            return typeof window.require === 'function' ? window.require(mod) : null;
          } catch {
            return null;
          }
        };
        const widFactory = safeReq('WAWebWidFactory') || (window.Store && window.Store.WidFactory) || null;
        const presCollMod = safeReq('WAWebPresenceCollection');
        const presenceStore =
          (window.Store && window.Store.Presence) ||
          (presCollMod && presCollMod.PresenceCollection) ||
          null;
        const chatCollMod = safeReq('WAWebChatCollection');
        const chatStore =
          (window.Store && window.Store.Chat) ||
          (chatCollMod && chatCollMod.ChatCollection) ||
          null;
        const presenceBridge = safeReq('WAWebPresenceBridge') || null;
        const chatPresenceBridge = safeReq('WAWebChatPresenceBridge') || null;
        const apiContact = safeReq('WAWebApiContact') || null;
        const lidUtils = (window.Store && window.Store.LidUtils) || safeReq('WAWebLidUtils') || null;

        if (!presenceStore && !chatStore) return null;

        const makeWid = (id) => {
          if (widFactory && typeof widFactory.createWid === 'function') {
            try {
              return widFactory.createWid(id);
            } catch {
              return id;
            }
          }
          return id;
        };

        const candidateStrs = [jid];
        const primaryWid = makeWid(jid);
        try {
          if (jid.endsWith('@lid') && lidUtils && typeof lidUtils.getPhoneNumber === 'function') {
            const pn = await lidUtils.getPhoneNumber(primaryWid);
            if (pn && typeof pn._serialized === 'string') candidateStrs.push(pn._serialized);
          } else if (!jid.endsWith('@lid') && apiContact && typeof apiContact.getCurrentLid === 'function') {
            const lid = await apiContact.getCurrentLid(primaryWid);
            if (lid && typeof lid._serialized === 'string') candidateStrs.push(lid._serialized);
          }
        } catch {
          // Opsional
        }

        const uniqueStrs = Array.from(new Set(candidateStrs));
        const candidateWids = uniqueStrs.map((s) => makeWid(s));

        const readEntry = () => {
          for (let i = 0; i < uniqueStrs.length; i += 1) {
            const s = uniqueStrs[i];
            const wObj = candidateWids[i];
            if (presenceStore && typeof presenceStore.get === 'function') {
              try {
                const byWid = presenceStore.get(wObj);
                if (byWid) return byWid;
                const byStr = presenceStore.get(s);
                if (byStr) return byStr;
              } catch {
                // Abaikan
              }
            }
            if (chatStore && typeof chatStore.get === 'function') {
              try {
                const ch = chatStore.get(wObj) || chatStore.get(s);
                if (ch && ch.presence && typeof ch.presence === 'object') return ch.presence;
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
                  presenceBridge.subscribePresence(wObj),
                  new Promise((r) => setTimeout(r, 700)),
                ]);
              } else if (chatPresenceBridge && typeof chatPresenceBridge.subscribePresence === 'function') {
                await Promise.race([
                  chatPresenceBridge.subscribePresence(wObj),
                  new Promise((r) => setTimeout(r, 700)),
                ]);
              } else if (presenceStore && typeof presenceStore.find === 'function') {
                entry = (await Promise.race([
                  presenceStore.find(wObj),
                  new Promise((r) => setTimeout(() => r(null), 700)),
                ])) || entry;
              }
            } catch {
              // Opsional
            }
          }
          for (let retry = 0; retry < 3; retry += 1) {
            entry = readEntry() || entry;
            if (entry && (entry.hasData || entry.isOnline || entry.chatstate)) break;
            await new Promise((r) => setTimeout(r, 260));
          }
          entry = readEntry() || entry;
        }
        if (!entry) return { isOnline: false, state: 'unavailable', lastSeen: null };

        const chatstate = entry.chatstate || null;
        const rawType = String(
          (chatstate && chatstate.type) || entry.type || (entry.isOnline ? 'available' : 'unavailable'),
        ).toLowerCase();
        const rawLastSeen = Number(
          (chatstate && chatstate.t != null
            ? chatstate.t
            : chatstate && chatstate.lastSeen != null
              ? chatstate.lastSeen
              : entry.t != null
                ? entry.t
                : entry.lastSeen) || 0,
        );
        const isOnline = Boolean(
          entry.isOnline || rawType === 'available' || rawType === 'composing' || rawType === 'recording',
        );
        const state =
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
        return { isOnline, state, lastSeen };
      }, targetJid),
      3500,
      'pupPage.presence',
    );
    return presence;
  } catch {
    return null;
  }
}

function upsertRecentCallLog(entry) {
  if (!entry || !entry.chatId) return;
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

function isValidChatId(chatId) {
  return (
    typeof chatId === 'string' &&
    chatId.length >= 6 &&
    chatId.length <= 128 &&
    /^[0-9a-zA-Z._-]+@(c\.us|g\.us|lid|s\.whatsapp\.net|newsletter)$/.test(chatId)
  );
}

function isInboxChatId(chatId) {
  if (!isValidChatId(chatId)) return false;
  return chatId !== 'status@broadcast' && !chatId.endsWith('@broadcast') && !chatId.endsWith('@newsletter');
}

function hasRealChatActivity(chat) {
  const cid = String((chat && chat.id && chat.id._serialized) || '');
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

function extractPhoneDigitsFromChatId(chatId, isGroup) {
  if (isGroup) return '';
  if (chatId.endsWith('@c.us') || chatId.endsWith('@s.whatsapp.net')) {
    const digits = String(chatId.split('@')[0] || '').replace(/[^0-9]/g, '');
    return digits.length >= 5 ? digits : '';
  }
  return '';
}

function isRealPhoneDigitsForJid(jid, candidateDigits) {
  const clean = String(candidateDigits || '').replace(/[^0-9]/g, '');
  if (clean.length < 6 || clean.length > 15) return false;
  if (jid && jid.endsWith('@lid')) {
    const lidUser = String(jid.split('@')[0] || '').replace(/[^0-9]/g, '');
    if (clean === lidUser) return false;
  }
  return true;
}

function formatFallbackChatTitle(jid, phoneDigits) {
  if (phoneDigits) return `+${phoneDigits}`;
  if (jid && jid.endsWith('@lid')) return 'Kontak WhatsApp';
  return String(jid || '').split('@')[0] || 'Kontak WhatsApp';
}

function extractPhoneDigitsFromPnSerialized(pnStr, lidJid) {
  if (typeof pnStr !== 'string') return '';
  const trimmed = pnStr.trim();
  if (!trimmed || trimmed.endsWith('@lid')) return '';
  if (trimmed.endsWith('@c.us') || trimmed.endsWith('@s.whatsapp.net')) {
    const digits = String(trimmed.split('@')[0] || '').replace(/[^0-9]/g, '');
    return isRealPhoneDigitsForJid(lidJid, digits) ? digits : '';
  }
  if (/^[+0-9\s()-]{6,22}$/.test(trimmed)) {
    const digits = trimmed.replace(/[^0-9]/g, '');
    return isRealPhoneDigitsForJid(lidJid, digits) ? digits : '';
  }
  return '';
}

async function resolveLidPhonesBatch(jids) {
  const out = new Map();
  const now = Date.now();
  const pending = [];

  for (const raw of jids || []) {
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

  const setLidEntry = (lidJid, digits) => {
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

  const unresolved = [];
  if (typeof client.getContactLidAndPhone === 'function') {
    for (let i = 0; i < pending.length; i += 40) {
      const chunk = pending.slice(i, i + 40);
      try {
        const pairs = await withTimeout(client.getContactLidAndPhone(chunk), 5000, 'getContactLidAndPhone');
        const matchedInChunk = new Set();
        if (Array.isArray(pairs)) {
          for (const pair of pairs) {
            const lidId = typeof (pair && pair.lid) === 'string' ? pair.lid.trim() : '';
            const digits = extractPhoneDigitsFromPnSerialized(pair && pair.pn, lidId);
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
        client.pupPage.evaluate(async (lidList) => {
          const safeReq = (m) => {
            try {
              return typeof window.require === 'function' ? window.require(m) : null;
            } catch {
              return null;
            }
          };
          const widFactory = safeReq('WAWebWidFactory') || (window.Store && window.Store.WidFactory) || null;
          const lidUtils = (window.Store && window.Store.LidUtils) || safeReq('WAWebLidUtils') || null;
          const apiContact = safeReq('WAWebApiContact') || null;
          const contactStore =
            (window.Store && window.Store.Contact) ||
            (safeReq('WAWebContactCollection') && safeReq('WAWebContactCollection').ContactCollection) ||
            null;
          const chatStore =
            (window.Store && window.Store.Chat) ||
            (safeReq('WAWebChatCollection') && safeReq('WAWebChatCollection').ChatCollection) ||
            null;

          const makeWid = (s) => {
            if (widFactory && typeof widFactory.createWid === 'function') {
              try { return widFactory.createWid(s); } catch { return s; }
            }
            return s;
          };
          const pickSerialized = (v) => {
            if (!v) return '';
            if (typeof v === 'string') return v;
            if (typeof v === 'object') {
              if (typeof v._serialized === 'string') return v._serialized;
              if (typeof v.user === 'string' && typeof v.server === 'string') return `${v.user}@${v.server}`;
            }
            return '';
          };

          const res = {};
          for (const lidJid of lidList) {
            const wid = makeWid(lidJid);
            let pnSerialized = '';

            if (lidUtils && typeof lidUtils.getPhoneNumber === 'function') {
              try {
                const pn = await lidUtils.getPhoneNumber(wid);
                pnSerialized = pickSerialized(pn);
              } catch {
                // ignore
              }
            }
            if (!pnSerialized && apiContact && typeof apiContact.getPhoneNumber === 'function') {
              try {
                const pn = await apiContact.getPhoneNumber(wid);
                pnSerialized = pickSerialized(pn);
              } catch {
                // ignore
              }
            }
            if (!pnSerialized && contactStore && typeof contactStore.get === 'function') {
              try {
                const c = contactStore.get(wid) || contactStore.get(lidJid);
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
                const ch = chatStore.get(wid) || chatStore.get(lidJid);
                const chContact = ch && ch.contact;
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
        const digits = extractPhoneDigitsFromPnSerialized(resolvedMap && resolvedMap[lidJid], lidJid);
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

async function resolveLidPhoneDigits(jid) {
  if (!jid || !jid.endsWith('@lid')) return '';
  const map = await resolveLidPhonesBatch([jid]);
  return map.get(jid) || '';
}

function withTimeout(promise, ms, label = 'operasi') {
  let timer = null;
  const timeoutPromise = new Promise((_, reject) => {
    timer = setTimeout(() => reject(new Error(`Timeout setelah ${Math.round(ms / 1000)}d saat ${label}`)), ms);
  });
  return Promise.race([promise, timeoutPromise]).finally(() => {
    if (timer) clearTimeout(timer);
  });
}

function extractJidFromResult(raw) {
  if (!raw) return null;
  if (typeof raw === 'string' && raw.includes('@')) return raw;
  if (typeof raw !== 'object') return null;
  if (typeof raw._serialized === 'string' && raw._serialized.includes('@')) return raw._serialized;
  if (raw.wid && typeof raw.wid._serialized === 'string' && raw.wid._serialized.includes('@')) return raw.wid._serialized;
  if (raw.jid && typeof raw.jid._serialized === 'string' && raw.jid._serialized.includes('@')) return raw.jid._serialized;
  if (raw.lid && typeof raw.lid._serialized === 'string' && raw.lid._serialized.includes('@')) return raw.lid._serialized;
  if (typeof raw.user === 'string' && typeof raw.server === 'string' && raw.user && raw.server) {
    return `${raw.user}@${raw.server}`;
  }
  return null;
}

async function probeWhatsAppRegistrationViaPage(digits) {
  if (!client || !client.pupPage || !/^[0-9]{5,18}$/.test(digits)) {
    return { found: false, jid: null, method: 'none', diag: 'pupPage:unavailable', error: null };
  }
  try {
    const result = await withTimeout(
      client.pupPage.evaluate(async (cleanDigits) => {
        const notes = [];
        const pickJid = (val) => {
          if (!val) return null;
          if (typeof val === 'string' && val.includes('@')) return val;
          if (typeof val !== 'object') return null;
          if (typeof val._serialized === 'string' && val._serialized.includes('@')) return val._serialized;
          if (val.wid && typeof val.wid._serialized === 'string' && val.wid._serialized.includes('@')) return val.wid._serialized;
          if (val.jid && typeof val.jid._serialized === 'string' && val.jid._serialized.includes('@')) return val.jid._serialized;
          if (val.lid && typeof val.lid._serialized === 'string' && val.lid._serialized.includes('@')) return val.lid._serialized;
          if (typeof val.user === 'string' && typeof val.server === 'string' && val.user && val.server) return `${val.user}@${val.server}`;
          return null;
        };
        const safeRequire = (modName) => {
          try {
            if (typeof window.require === 'function') return window.require(modName) || null;
          } catch {
            return null;
          }
          return null;
        };
        let cachedWebpackModules = null;
        const findWebpackExport = (predicate) => {
          try {
            if (!cachedWebpackModules) {
              const chunks = window.webpackChunkwhatsapp_web_client;
              if (!Array.isArray(chunks)) return null;
              let wpReq = null;
              const probeId = `__wantap_wp_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`;
              chunks.push([[probeId], {}, (r) => { wpReq = r; }]);
              cachedWebpackModules = wpReq && wpReq.c && typeof wpReq.c === 'object' ? Object.values(wpReq.c) : [];
            }
            for (let i = 0; i < cachedWebpackModules.length; i += 1) {
              const mod = cachedWebpackModules[i];
              const rawExp = mod && mod.exports;
              if (!rawExp || (typeof rawExp !== 'object' && typeof rawExp !== 'function')) continue;
              if (predicate(rawExp)) return rawExp;
              if (rawExp.default && typeof rawExp.default === 'object' && predicate(rawExp.default)) {
                return rawExp.default;
              }
            }
          } catch {
            return null;
          }
          return null;
        };
        const jidStr = `${cleanDigits}@c.us`;
        const store = window.Store || null;
        let wid = null;
        const storeWf = store && store.WidFactory;
        const reqWf = safeRequire('WAWebWidFactory');
        const reqWid = safeRequire('WAWebWid');
        const widFactory =
          (storeWf && typeof storeWf.createWid === 'function' ? storeWf : null) ||
          (reqWf && typeof reqWf.createWid === 'function' ? reqWf : null) ||
          (reqWf && reqWf.default && typeof reqWf.default.createWid === 'function' ? reqWf.default : null) ||
          (reqWid && typeof reqWid.createWid === 'function' ? reqWid : null) ||
          findWebpackExport((exp) => typeof exp.createWid === 'function' && typeof exp.isWidlike === 'function') ||
          findWebpackExport((exp) => typeof exp.createWid === 'function');
        if (widFactory && typeof widFactory.createWid === 'function') {
          if (store && (!storeWf || typeof storeWf.createWid !== 'function')) {
            store.WidFactory = widFactory;
          }
          try { wid = widFactory.createWid(jidStr); } catch { notes.push('wid:err'); }
        } else {
          notes.push('WidFactory:missing');
        }

        const parseExistsResult = (raw) => {
          if (raw === true) return jidStr;
          if (!raw) return null;
          const res = Array.isArray(raw) ? raw[0] : raw;
          if (res === true) return jidStr;
          if (typeof res === 'string' && res.includes('@')) return res;
          if (typeof res === 'object' && res !== null) {
            if (res.status === 404 || res.exists === false || res.isRegistered === false) return null;
            const jid = pickJid(res) || pickJid(res.wid) || pickJid(res.jid) || pickJid(res.lid);
            if (jid) return jid;
            if (res.status === 200 || res.exists === true || res.isRegistered === true || res.biz === true || res.isBusiness === true) {
              return jidStr;
            }
          }
          return null;
        };

        const existsJob =
          safeRequire('WAWebQueryExistsJob') ||
          findWebpackExport(
            (exp) =>
              typeof exp.queryWidExists === 'function' ||
              typeof exp.queryPhoneExists === 'function' ||
              typeof exp.queryExist === 'function',
          );
        if (existsJob) {
          for (const fnName of ['queryWidExists', 'queryExist', 'queryPhoneExists']) {
            const fn = existsJob[fnName];
            if (typeof fn !== 'function') continue;
            const candidates = fnName === 'queryPhoneExists'
              ? [`+${cleanDigits}`, cleanDigits, { phone: `+${cleanDigits}` }]
              : [wid || jidStr, jidStr];
            for (const arg of candidates) {
              try {
                const res = await fn(arg);
                const foundJid = parseExistsResult(res);
                if (foundJid) return { found: true, jid: foundJid, method: `WAWebQueryExistsJob.${fnName}`, diag: 'ok' };
                notes.push(`${fnName}:null`);
              } catch {
                notes.push(`${fnName}:err`);
              }
            }
          }
        } else {
          notes.push('WAWebQueryExistsJob:missing');
        }

        // 2) USyncQuery (protokol resmi WA Web modern)
        try {
          const usyncMod = safeRequire('WAWebUSync');
          const usyncQMod = safeRequire('WAWebUSyncQuery');
          const usyncUMod = safeRequire('WAWebUSyncUser');
          const wpUSyncQMod = !usyncMod && !usyncQMod ? findWebpackExport((exp) => typeof exp.USyncQuery === 'function') : null;
          const wpUSyncUMod = !usyncMod && !usyncUMod ? findWebpackExport((exp) => typeof exp.USyncUser === 'function') : null;
          const USyncQuery = (store && store.USyncQuery) || (usyncMod && usyncMod.USyncQuery) || (usyncQMod && (usyncQMod.USyncQuery || usyncQMod.default)) || (wpUSyncQMod && wpUSyncQMod.USyncQuery);
          const USyncUser = (store && store.USyncUser) || (usyncMod && usyncMod.USyncUser) || (usyncUMod && (usyncUMod.USyncUser || usyncUMod.default)) || (wpUSyncUMod && wpUSyncUMod.USyncUser);
          if (typeof USyncQuery === 'function' && typeof USyncUser === 'function') {
            const user = new USyncUser();
            if (typeof user.withPhone === 'function') user.withPhone(`+${cleanDigits}`);
            if (wid && typeof user.withId === 'function') user.withId(wid);
            const q = new USyncQuery();
            if (typeof q.withContactProtocol === 'function') q.withContactProtocol();
            if (typeof q.withLidProtocol === 'function') q.withLidProtocol();
            if (typeof q.withUser === 'function') q.withUser(user);
            if (typeof q.execute === 'function') {
              const uRes = (await q.execute()) || null;
              const list = uRes && Array.isArray(uRes.list) ? uRes.list : [];
              const item = list[0];
              if (item) {
                const contact = item.contact || null;
                const cType = String((contact && contact.type) || '').toLowerCase();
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

        if (store && typeof store.QueryExist === 'function') {
          for (const arg of [wid || jidStr, { type: 'phone', phone: `+${cleanDigits}` }]) {
            try {
              const res = await store.QueryExist(arg);
              const foundJid = parseExistsResult(res);
              if (foundJid) return { found: true, jid: foundJid, method: 'Store.QueryExist', diag: 'ok' };
              notes.push('Store.QueryExist:null');
            } catch {
              notes.push('Store.QueryExist:err');
            }
          }
        }
        if (store && store.WapQuery && typeof store.WapQuery.queryExist === 'function') {
          for (const arg of [jidStr, `+${cleanDigits}`]) {
            try {
              const res = await store.WapQuery.queryExist(arg);
              const foundJid = parseExistsResult(res);
              if (foundJid) return { found: true, jid: foundJid, method: 'Store.WapQuery.queryExist', diag: 'ok' };
              notes.push('WapQuery:null');
            } catch {
              notes.push('WapQuery:err');
            }
          }
        }

        const apiContact = safeRequire('WAWebApiContact');
        if (apiContact && wid && typeof apiContact.getCurrentLid === 'function') {
          try {
            const lid = await apiContact.getCurrentLid(wid);
            if (pickJid(lid)) return { found: true, jid: jidStr, method: 'WAWebApiContact.getCurrentLid', diag: 'lid' };
            notes.push('ApiContact:null');
          } catch {
            notes.push('ApiContact:err');
          }
        }
        const lidUtils = (store && store.LidUtils) || safeRequire('WAWebLidUtils');
        if (lidUtils && wid && typeof lidUtils.getCurrentLid === 'function') {
          try {
            const lid = await lidUtils.getCurrentLid(wid);
            if (pickJid(lid)) return { found: true, jid: jidStr, method: 'LidUtils.getCurrentLid', diag: 'lid' };
          } catch {
            notes.push('LidUtils:err');
          }
        }

        const chatColMod = safeRequire('WAWebChatCollection');
        const chatStore = (store && store.Chat) || (chatColMod && chatColMod.ChatCollection);
        if (chatStore && typeof chatStore.get === 'function') {
          try {
            if (chatStore.get(wid || jidStr) || chatStore.get(jidStr)) {
              return { found: true, jid: jidStr, method: 'ChatCache', diag: 'chat' };
            }
          } catch {
            // Abaikan
          }
        }

        const contactColMod = safeRequire('WAWebContactCollection');
        const contactStore = (store && store.Contact) || (contactColMod && contactColMod.ContactCollection);
        if (contactStore && typeof contactStore.get === 'function') {
          try {
            const contact = contactStore.get(jidStr);
            if (contact && contact.isWAContact === true) {
              return { found: true, jid: jidStr, method: 'ContactCache', diag: 'cached' };
            }
          } catch {
            // Abaikan
          }
        }

        try {
          const thumbBridge = safeRequire('WAWebContactProfilePicThumbBridge');
          if (thumbBridge && typeof thumbBridge.requestProfilePicFromServer === 'function') {
            const res = await thumbBridge.requestProfilePicFromServer(wid || jidStr);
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
  } catch (err) {
    return { found: false, jid: null, method: 'pageProbe', diag: 'page:err', error: err && err.message ? err.message : String(err) };
  }
}

async function resolveWhatsAppJid(formattedNumber) {
  const fallbackJid = `${formattedNumber}@c.us`;
  if (!client || !isClientReady) {
    return { isRegistered: false, resolvedJid: fallbackJid, errorMessage: 'Klien WhatsApp belum siap.', method: 'none', diag: 'client-not-ready' };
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

  const diagParts = [];
  let firstError = null;
  if (typeof client.getNumberId === 'function') {
    for (const candidate of [formattedNumber, fallbackJid]) {
      try {
        const numberId = await withTimeout(client.getNumberId(candidate), 10000, 'getNumberId');
        const extracted = extractJidFromResult(numberId);
        if (extracted) {
          return { isRegistered: true, resolvedJid: extracted, errorMessage: null, method: 'getNumberId', diag: 'ok' };
        }
        diagParts.push('getNumberId:null');
      } catch (err) {
        firstError = err && err.message ? err.message : String(err);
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

  const isTransient = Boolean(
    firstError && /evaluation failed|timeout|protocol error|execution context|no lid|window\.require|createWid|WidFactory/i.test(firstError),
  );
  if (isTransient) {
    await waitForPageInjection(2500);
  }

  let isRegError = null;
  try {
    const registered = await withTimeout(client.isRegisteredUser(fallbackJid), 10000, 'isRegisteredUser');
    if (registered) {
      return { isRegistered: true, resolvedJid: fallbackJid, errorMessage: null, method: 'isRegisteredUser', diag: 'ok' };
    }
    diagParts.push('isReg:false');
  } catch (fallbackErr) {
    isRegError = fallbackErr && fallbackErr.message ? fallbackErr.message : String(fallbackErr);
    diagParts.push(`isReg:err(${isRegError.slice(0, 40)})`);
  }

  const probe = await probeWhatsAppRegistrationViaPage(formattedNumber);
  if (probe.found && probe.jid) {
    return { isRegistered: true, resolvedJid: probe.jid, errorMessage: null, method: probe.method, diag: probe.diag };
  }
  diagParts.push(`page:${probe.diag}`);

  if (typeof client.getProfilePicUrl === 'function') {
    try {
      const pic = await withTimeout(client.getProfilePicUrl(fallbackJid), 5000, 'verifyPicUrl');
      if (typeof pic === 'string' && /^https?:\/\//i.test(pic)) {
        return { isRegistered: true, resolvedJid: fallbackJid, errorMessage: null, method: 'getProfilePicUrl', diag: 'pic-verified' };
      }
    } catch {
      // Lanjut
    }
  }

  const fatalErr = probe.error || isRegError || firstError;
  const bothApiInjectionBroken = Boolean(
    firstError &&
      isRegError &&
      isWhatsAppInjectionError(firstError) &&
      isWhatsAppInjectionError(isRegError),
  );
  const hadAnyError = Boolean(firstError || isRegError || probe.error);
  const hadCleanNotFound =
    !firstError && !isRegError && !probe.error && probe.diag === 'not_found';
  // Jangan pernah anggap nomor "Tidak Ada" bila salah satu layer mengalami error/timeout/injeksi hilang
  if (
    fatalErr &&
    ((!hadCleanNotFound && hadAnyError) ||
      diagParts.every((p) => p.includes(':err') || p.includes(':missing')) ||
      bothApiInjectionBroken)
  ) {
    return { isRegistered: false, resolvedJid: fallbackJid, errorMessage: fatalErr, method: 'failed', diag: diagParts.join(' | ') };
  }

  return { isRegistered: false, resolvedJid: fallbackJid, errorMessage: null, method: 'not_found', diag: diagParts.join(' | ') };
}

async function getCachedProfilePicUrl(targetJid, fallbackDigits) {
  if (!client || !isClientReady || !targetJid) return null;
  const now = Date.now();
  const cached = profilePicCache.get(targetJid);
  if (cached && cached.expiresAt > now) return cached.url;

  const cleanFallback = fallbackDigits ? String(fallbackDigits).replace(/[^0-9]/g, '') : '';
  const candidateJids = Array.from(
    new Set([targetJid, ...(cleanFallback.length >= 5 ? [`${cleanFallback}@c.us`] : [])].filter(Boolean)),
  );

  const setCacheEntry = (key, url) => {
    if (profilePicCache.size >= MAX_CACHE_ENTRIES) {
      const firstKey = profilePicCache.keys().next().value;
      if (firstKey) profilePicCache.delete(firstKey);
    }
    profilePicCache.set(key, {
      url,
      expiresAt: now + (url ? PROFILE_PIC_TTL_MS : PROFILE_PIC_MISS_TTL_MS),
    });
  };

  let resolvedUrl = null;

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

  if (!resolvedUrl && client.pupPage) {
    try {
      const thumbUrl = await withTimeout(
        client.pupPage.evaluate(async (jids) => {
          const safeReq = (mod) => {
            try {
              if (typeof window.require === 'function') return window.require(mod) || null;
            } catch {
              return null;
            }
            return null;
          };
          const widFactory = safeReq('WAWebWidFactory') || (window.Store && window.Store.WidFactory) || null;
          const thumbBridge = safeReq('WAWebContactProfilePicThumbBridge') || null;
          const thumbStore =
            (window.Store && window.Store.ProfilePicThumb) ||
            (safeReq('WAWebProfilePicThumbCollection') && safeReq('WAWebProfilePicThumbCollection').ProfilePicThumbCollection) ||
            null;

          for (const jid of jids) {
            try {
              let wid = jid;
              if (widFactory && typeof widFactory.createWid === 'function') {
                wid = widFactory.createWid(jid);
              }
              if (thumbBridge && typeof thumbBridge.requestProfilePicFromServer === 'function') {
                const res = await thumbBridge.requestProfilePicFromServer(wid);
                const u = res && (res.eurl || res.imgFull || res.img);
                if (typeof u === 'string' && /^https?:\/\//i.test(u)) return u;
              }
              if (thumbStore) {
                let entry = null;
                if (typeof thumbStore.find === 'function') entry = await thumbStore.find(wid);
                else if (typeof thumbStore.get === 'function') entry = thumbStore.get(wid);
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

function extractCallInfo(msg) {
  if (!msg || String(msg.type || '') !== 'call_log') return null;
  const data = msg._data || {};
  const subtype = String(data.subtype || '').toLowerCase();
  const isVideo = Boolean(data.isVideo || subtype.includes('video'));
  const isMissed = Boolean(
    subtype.includes('miss') ||
      subtype.includes('declined') ||
      subtype.includes('reject') ||
      subtype.includes('silence') ||
      subtype.includes('no_answer'),
  );
  const isOutgoing = Boolean(msg.fromMe || subtype.includes('outgoing'));
  const durationSec = Number(data.duration != null ? data.duration : msg.duration || 0) || 0;
  return { isVideo, isMissed, isOutgoing, durationSec, subtype };
}

function extractFirstHttpUrl(rawText) {
  if (typeof rawText !== 'string' || !rawText.trim()) return null;
  const match = rawText.match(/https?:\/\/[^\s<>"'`]+/i);
  if (!match) return null;
  let cleaned = match[0].replace(/[),.!?;:'"\]]+$/, '');
  try {
    const parsed = new URL(cleaned);
    if (parsed.protocol === 'http:' || parsed.protocol === 'https:') {
      return parsed.href;
    }
  } catch {
    return null;
  }
  return null;
}

function extractMessageLinkPreview(msg) {
  if (!msg) return null;
  const data = msg._data || {};
  const rawMatched = typeof data.matchedText === 'string' ? data.matchedText.trim() : '';
  const rawCanonical = typeof data.canonicalUrl === 'string' ? data.canonicalUrl.trim() : '';
  const rawBody = typeof msg.body === 'string' ? msg.body.trim() : '';
  const rawCaption = typeof data.caption === 'string' ? data.caption.trim() : '';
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

  const title = typeof data.title === 'string' && data.title.trim() ? data.title.trim().slice(0, 220) : null;
  const description = typeof data.description === 'string' && data.description.trim() ? data.description.trim().slice(0, 420) : null;
  let thumbnailUrl = null;
  const rawThumbCandidate =
    (typeof data.hqThumbnail === 'string' && data.hqThumbnail) ||
    (typeof data.thumbnail === 'string' && data.thumbnail) ||
    (typeof data.jpegThumbnail === 'string' && data.jpegThumbnail) ||
    (rawMatched && typeof data.body === 'string' ? data.body : '');
  if (rawThumbCandidate) {
    const cleaned = rawThumbCandidate.replace(/^data:image\/[a-zA-Z0-9.+-]+;base64,/i, '').replace(/\s+/g, '');
    if (cleaned.length > 48 && /^[A-Za-z0-9+/=]+$/.test(cleaned)) {
      thumbnailUrl = `data:image/jpeg;base64,${cleaned}`;
    }
  }
  return { url: candidateUrl, domain, title, description, thumbnailUrl };
}

function getMessagePreviewText(msg) {
  if (!msg) return '';
  const data = msg._data || {};
  const rawBodyRaw = typeof msg.body === 'string' ? msg.body.trim() : '';
  const looksLikeBase64Blob =
    rawBodyRaw.length > 120 && !/\s/.test(rawBodyRaw) && /^[A-Za-z0-9+/=]+$/.test(rawBodyRaw);
  const body = looksLikeBase64Blob ? '' : rawBodyRaw;
  const caption = typeof data.caption === 'string' ? data.caption.trim() : '';
  const matchedUrl = typeof data.matchedText === 'string' ? data.matchedText.trim() : '';
  const canonicalUrl = typeof data.canonicalUrl === 'string' ? data.canonicalUrl.trim() : '';
  const linkTitle = typeof data.title === 'string' ? data.title.trim() : '';
  const textCandidate = body || caption || matchedUrl || canonicalUrl || linkTitle;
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
    const fname = data.filename || textCandidate;
    return fname ? `[Dokumen] ${fname}` : '[Dokumen]';
  }
  if (type === 'location') return '[Lokasi]';
  if (type === 'vcard' || type === 'multi_vcard') return '[Kontak]';
  if (type === 'revoked') return 'Pesan telah dihapus';
  if (textCandidate) return textCandidate;
  if (msg.hasMedia) return '[Media]';
  return '';
}

async function serializeChat(chat, fetchAvatar = true) {
  const id = String((chat.id && chat.id._serialized) || '');
  const isGroup = Boolean(chat.isGroup || id.endsWith('@g.us'));
  const isLid = !isGroup && id.endsWith('@lid');
  const lidUserDigits = isLid ? String(id.split('@')[0] || '').replace(/[^0-9]/g, '') : '';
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
          const contactIdStr = String((contact.id && contact.id._serialized) || '');
          const contactIsLid = contactIdStr.endsWith('@lid') || (contact.id && contact.id.server === 'lid');
          if (!phoneDigits) {
            const pnDirect =
              extractPhoneDigitsFromPnSerialized(
                typeof contact.phoneNumber === 'string'
                  ? contact.phoneNumber
                  : contact.phoneNumber && contact.phoneNumber._serialized,
                id,
              ) ||
              extractPhoneDigitsFromPnSerialized(
                typeof contact.pn === 'string'
                  ? contact.pn
                  : contact.pn && contact.pn._serialized,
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
            const candName = String(contact.name || contact.pushname || contact.verifiedName || '').trim();
            const candDigits = candName.replace(/[^0-9]/g, '');
            if (candName && (!isLid || !lidUserDigits || candDigits !== lidUserDigits)) {
              displayName = candName;
            }
          }
        }
      }
    } catch {
      // Gunakan fallback
    }
  }
  if (!displayName) {
    displayName = formatFallbackChatTitle(id, phoneDigits);
  }

  const profilePicUrl = fetchAvatar && id ? await getCachedProfilePicUrl(id, phoneDigits) : null;
  const lastMsg = chat.lastMessage || null;
  const timestamp = Number((lastMsg && lastMsg.timestamp) || chat.timestamp || 0);
  const lastMessageAck =
    lastMsg && lastMsg.fromMe
      ? typeof lastMsg.ack === 'number'
        ? lastMsg.ack
        : 1
      : null;
  const participantCount =
    isGroup && Array.isArray(chat.participants) ? chat.participants.length : null;
  const lastMessageId =
    lastMsg && lastMsg.id && lastMsg.id._serialized ? String(lastMsg.id._serialized) : null;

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
    lastMessageFromMe: Boolean(lastMsg && lastMsg.fromMe),
    lastMessageAck,
  };
}

function formatMinuteOfDay(val) {
  if (typeof val === 'string') {
    const trimmed = val.trim();
    if (/^\d{1,2}:\d{2}$/.test(trimmed)) {
      const parts = trimmed.split(':').map(Number);
      if (parts[0] >= 0 && parts[0] <= 24 && parts[1] >= 0 && parts[1] < 60) {
        return `${String(parts[0]).padStart(2, '0')}:${String(parts[1]).padStart(2, '0')}`;
      }
    }
    const asNum = Number(trimmed);
    if (!Number.isFinite(asNum)) return null;
    val = asNum;
  }
  const num = Number(val);
  if (!Number.isFinite(num) || num < 0 || num > 1440) return null;
  const mins = Math.round(num);
  return `${String(Math.floor(mins / 60)).padStart(2, '0')}:${String(mins % 60).padStart(2, '0')}`;
}

function parseBusinessHoursObject(raw) {
  if (!raw || typeof raw !== 'object') return null;
  const config = (raw.config && typeof raw.config === 'object')
    ? raw.config
    : (raw.hours_config && typeof raw.hours_config === 'object' ? raw.hours_config : raw);
  const timezone = (typeof raw.timezone === 'string' && raw.timezone.trim())
    ? raw.timezone.trim()
    : (typeof raw.time_zone === 'string' && raw.time_zone.trim() ? raw.time_zone.trim() : null);
  const dayOrder = ['mon', 'tue', 'wed', 'thu', 'fri', 'sat', 'sun'];
  const dayAliases = {
    mon: ['mon', 'monday', '1'],
    tue: ['tue', 'tuesday', '2'],
    wed: ['wed', 'wednesday', '3'],
    thu: ['thu', 'thursday', '4'],
    fri: ['fri', 'friday', '5'],
    sat: ['sat', 'saturday', '6'],
    sun: ['sun', 'sunday', '0', '7'],
  };
  const days = [];
  let hasAny = false;
  for (const dayKey of dayOrder) {
    let entry;
    for (const alias of dayAliases[dayKey]) {
      if (config[alias] !== undefined) { entry = config[alias]; break; }
      const up = alias.toUpperCase();
      if (config[up] !== undefined) { entry = config[up]; break; }
    }
    if (!entry || typeof entry !== 'object') {
      days.push({ day: dayKey, mode: 'closed', slots: [] });
      continue;
    }
    const rawMode = String(entry.mode || '').toLowerCase();
    const rawHours = Array.isArray(entry.hours) ? entry.hours : (Array.isArray(entry.intervals) ? entry.intervals : []);
    const slots = [];
    for (const slot of rawHours) {
      if (Array.isArray(slot) && slot.length >= 2) {
        const open = formatMinuteOfDay(slot[0]);
        const close = formatMinuteOfDay(slot[1]);
        if (open && close) slots.push({ open, close });
      } else if (slot && typeof slot === 'object') {
        const open = formatMinuteOfDay(slot.open ?? slot.openTime ?? slot.open_time ?? slot.start);
        const close = formatMinuteOfDay(slot.close ?? slot.closeTime ?? slot.close_time ?? slot.end);
        if (open && close) slots.push({ open, close });
      }
    }
    if (rawMode.includes('24')) { hasAny = true; days.push({ day: dayKey, mode: 'open_24h', slots: [] }); }
    else if (rawMode.includes('appoint')) { hasAny = true; days.push({ day: dayKey, mode: 'appointment_only', slots }); }
    else if (slots.length > 0) { hasAny = true; days.push({ day: dayKey, mode: 'specific_hours', slots }); }
    else { days.push({ day: dayKey, mode: 'closed', slots: [] }); }
  }
  return hasAny ? { timezone, days } : null;
}

function extractWaveformSamples(raw) {
  try {
    if (!raw) return null;
    let bytes = [];
    if (typeof raw === 'string' && raw.trim().length > 4) {
      bytes = Array.from(Buffer.from(raw.trim(), 'base64')).map((v) => Math.max(0, Math.min(100, Math.round(v))));
    } else if (Array.isArray(raw)) {
      bytes = raw.map(Number).filter((v) => Number.isFinite(v) && v >= 0).map((v) => Math.max(0, Math.min(100, Math.round(v))));
    } else if (raw instanceof Uint8Array || ArrayBuffer.isView(raw)) {
      bytes = Array.from(new Uint8Array(raw.buffer, raw.byteOffset, raw.byteLength)).map((v) => Math.max(0, Math.min(100, Math.round(v))));
    }
    if (bytes.length < 4) return null;
    const maxVal = Math.max(...bytes, 1);
    const outCount = Math.min(48, bytes.length);
    const out = [];
    for (let i = 0; i < outCount; i += 1) {
      const idx = Math.min(bytes.length - 1, Math.floor((i * bytes.length) / outCount));
      out.push(Math.max(12, Math.min(100, Math.round((bytes[idx] / maxVal) * 100))));
    }
    return out;
  } catch {
    return null;
  }
}

async function serializeMessage(msg, chatId) {
  const id = String((msg.id && msg.id._serialized) || `${msg.timestamp || Date.now()}-${Math.random().toString(36).slice(2, 8)}`);
  const type = String(msg.type || 'chat');
  const fromMe = Boolean(msg.fromMe);
  let senderName = '';
  let senderPhone = '';

  if (!fromMe) {
    const authorJid = String(msg.author || msg.from || '');
    if (authorJid.endsWith('@c.us') || authorJid.endsWith('@s.whatsapp.net')) {
      senderPhone = String(authorJid.split('@')[0] || '').replace(/[^0-9]/g, '');
    } else if (authorJid.endsWith('@lid')) {
      senderPhone = await resolveLidPhoneDigits(authorJid);
    }
    if (chatId.endsWith('@g.us') && typeof msg.getContact === 'function') {
      try {
        const contact = await msg.getContact();
        if (contact) {
          senderName = String(contact.name || contact.pushname || '').trim();
          const contactIsLid =
            String((contact.id && contact.id._serialized) || '').endsWith('@lid') ||
            (contact.id && contact.id.server === 'lid');
          if (!senderPhone) {
            const pnDirect = extractPhoneDigitsFromPnSerialized(
              typeof contact.phoneNumber === 'string'
                ? contact.phoneNumber
                : contact.phoneNumber && contact.phoneNumber._serialized,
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
        // Lewati
      }
    }
  }

  let quotedBody = null;
  let quotedId = null;
  if (msg.hasQuotedMsg && typeof msg.getQuotedMessage === 'function') {
    try {
      const quoted = await msg.getQuotedMessage();
      if (quoted) {
        quotedId = (quoted.id && quoted.id._serialized) || null;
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

  let thumbnailUrl = null;
  if (type === 'video' || type === 'image') {
    const rawThumb = msg._data && typeof msg._data.body === 'string' ? msg._data.body.replace(/\s+/g, '') : '';
    if (rawThumb.length > 64 && /^[A-Za-z0-9+/=]+$/.test(rawThumb)) {
      thumbnailUrl = `data:image/jpeg;base64,${rawThumb}`;
    }
  }

  const durationSec = (type === 'audio' || type === 'ptt' || type === 'video')
    ? (() => {
        const d = Number(msg.duration ?? (msg._data && msg._data.duration) ?? 0);
        return Number.isFinite(d) && d > 0 ? Math.round(d) : null;
      })()
    : null;
  const waveform = (type === 'audio' || type === 'ptt')
    ? extractWaveformSamples(msg._data && msg._data.waveform)
    : null;

  const linkPreview = extractMessageLinkPreview(msg);
  const resolvedBody =
    typeof msg.body === 'string' && msg.body.trim()
      ? msg.body
      : msg._data && typeof msg._data.caption === 'string' && msg._data.caption.trim()
        ? msg._data.caption
        : (linkPreview && linkPreview.url) || '';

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
    filename: msg._data && typeof msg._data.filename === 'string' ? msg._data.filename : null,
    thumbnailUrl,
    durationSec,
    waveform,
    callInfo,
    linkPreview,
  };
}

async function enrichVideoThumbnails(serializedList) {
  if (!client || !client.pupPage || !Array.isArray(serializedList)) return;
  const missingIds = serializedList
    .filter((m) => m.type === 'video' && !m.thumbnailUrl && m.id)
    .slice(-20)
    .map((m) => m.id);
  if (missingIds.length === 0) return;
  try {
    const thumbMap = await withTimeout(
      client.pupPage.evaluate((ids) => {
        const safeReq = (mod) => {
          try {
            return typeof window.require === 'function' ? window.require(mod) : null;
          } catch {
            return null;
          }
        };
        const msgCollMod = safeReq('WAWebMsgCollection');
        const msgStore = (window.Store && window.Store.Msg) || (msgCollMod && msgCollMod.MsgCollection) || null;
        const out = {};
        if (!msgStore || typeof msgStore.get !== 'function') return out;
        for (const id of ids) {
          try {
            const m = msgStore.get(id);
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
    // Abaikan
  }
}

function isSafeMediaMime(mime) {
  const clean = String(mime || '').split(';')[0].trim().toLowerCase();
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

function emitCurrentStateToSocket(targetSocket) {
  syncActiveSessionPointers();
  if (typeof targetSocket.emit === 'function') {
    targetSocket.emit('sessions_update', getSessionsPayload());
  }
  if (isClientReady) {
    targetSocket.emit('whatsapp_ready', {
      message: 'Klien WhatsApp terhubung dan siap!',
    });
  } else if (connectionState === 'qr' && latestQrDataUrl) {
    targetSocket.emit('qr_code', {
      qrCodeUrl: latestQrDataUrl,
    });
    if (latestPairingCode) {
      const activeRt = sessionRuntimes.get(activeSessionId);
      targetSocket.emit('pairing_code', {
        code: latestPairingCode,
        phoneNumber: latestPairingPhone,
        pairingRequestedAt: activeRt && activeRt.pairingRequestedAt > 0 ? activeRt.pairingRequestedAt : null,
        sessionId: activeSessionId,
      });
    }
  } else {
    targetSocket.emit('engine_status', {
      engineAvailable: true,
      status: connectionState,
      message:
        connectionState === 'initializing'
          ? 'Sedang menyiapkan koneksi WhatsApp dan menunggu QR Code...'
          : 'Koneksi WhatsApp terputus. Menunggu inisialisasi ulang...',
    });
  }
}

async function safeDestroyInstance(instance) {
  if (!instance) return;
  const browser = instance.pupBrowser;
  const destroyTask = Promise.resolve()
    .then(() => instance.destroy())
    .catch((err) => {
      if (!isTransientPuppeteerError(err)) {
        console.warn('Peringatan saat menghancurkan klien WhatsApp:', err.message);
      }
    });
  await Promise.race([destroyTask, new Promise((resolve) => setTimeout(resolve, 3500))]);
  try {
    if (browser && typeof browser.close === 'function') {
      await Promise.race([
        browser.close().catch(() => {}),
        new Promise((resolve) => setTimeout(resolve, 1500)),
      ]);
    }
  } catch {
    // Browser sudah tertutup
  }
  try {
    const proc = browser && typeof browser.process === 'function' ? browser.process() : null;
    if (proc && !proc.killed && typeof proc.kill === 'function') {
      proc.kill('SIGKILL');
    }
  } catch {
    // Abaikan jika proses sudah keluar
  }
}

async function safeDestroyClient() {
  const rt = sessionRuntimes.get(activeSessionId);
  const inst = rt ? rt.instance : client;
  if (rt) rt.instance = null;
  client = null;
  await safeDestroyInstance(inst);
}

async function initializeWhatsAppClient({ forceRestart = false } = {}) {
  return initializeSessionClient(activeSessionId, { forceRestart });
}

let cachedLocalBrowserExecutable = undefined;
function findLocalBrowserExecutableCached() {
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
            path.join(home, 'Applications', 'Google Chrome.app', 'Contents/MacOS', 'Google Chrome'),
            '/Applications/Microsoft Edge.app/Contents/MacOS/Microsoft Edge',
            path.join(home, 'Applications', 'Microsoft Edge.app', 'Contents/MacOS', 'Microsoft Edge'),
            '/Applications/Brave Browser.app/Contents/MacOS/Brave Browser',
            path.join(home, 'Applications', 'Brave Browser.app', 'Contents/MacOS', 'Brave Browser'),
            '/Applications/Chromium.app/Contents/MacOS/Chromium',
            path.join(home, 'Applications', 'Chromium.app', 'Contents/MacOS', 'Chromium'),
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
      : ['google-chrome', 'google-chrome-stable', 'chromium', 'chromium-browser', 'microsoft-edge', 'brave-browser'];
  for (const bin of binaries) {
    try {
      const out = execFileSync(lookupCmd, [bin], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'], timeout: 3000 }).trim();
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

const MAX_CONCURRENT_QR_INITS = MAX_SESSIONS;
const activeInitSet = new Set();
const initSlotTimers = new Map();
const pendingInitQueue = [];
let lastInitLaunchAt = 0;

function isQueuedForInit(sessionId) {
  return pendingInitQueue.some((item) => item.sessionId === sessionId);
}

function releaseInitSlot(sessionId) {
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
    const next = pendingInitQueue.shift();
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
      .then(() => (waitMs > 0 ? new Promise((r) => setTimeout(r, waitMs)) : undefined))
      .then(() => runInitializeSessionClient(next.sessionId, { forceRestart: next.forceRestart }))
      .catch(() => {})
      .finally(() => {
        releaseInitSlot(next.sessionId);
        next.resolvers.forEach((r) => r());
      });
  }
}

async function initializeSessionClient(sessionId, { forceRestart = false, priority = false } = {}) {
  if (!isValidSessionId(sessionId)) return;
  const rt = sessionRuntimes.get(sessionId);
  const meta = sessionMetaMap.get(sessionId);
  if (!rt || !meta) return;

  clearSessionReconnectTimer(sessionId);
  rt.intentionalLogout = false;

  if (rt.isReady && !forceRestart) {
    if (sessionId === activeSessionId) syncActiveSessionPointers();
    return;
  }

  const existingIdx = pendingInitQueue.findIndex((item) => item.sessionId === sessionId);
  if (existingIdx >= 0) {
    const existing = pendingInitQueue[existingIdx];
    if (forceRestart) existing.forceRestart = true;
    if (priority && !existing.priority) {
      existing.priority = true;
      pendingInitQueue.splice(existingIdx, 1);
      pendingInitQueue.unshift(existing);
    }
    return new Promise((resolve) => {
      existing.resolvers.push(resolve);
    });
  }

  if (rt.isInitializing && !forceRestart) {
    const elapsed = rt.initStartedAt > 0 ? Date.now() - rt.initStartedAt : 0;
    const maxInitWaitMs = rt.hasAuthenticated || hasSavedAuthDir(sessionId) ? 95000 : 120000;
    if (elapsed < maxInitWaitMs) {
      console.log(`[${sessionId}] Inisialisasi klien sudah berjalan (${Math.round(elapsed / 1000)}d), mengabaikan duplikat.`);
      return;
    }
    console.warn(`[AUTO-HEAL][${sessionId}] Inisialisasi melewati ${Math.round(maxInitWaitMs / 1000)}d — memulai ulang otomatis...`);
    forceRestart = true;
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
  if (sessionId === activeSessionId) syncActiveSessionPointers();
  broadcastSessionsUpdate();

  return new Promise((resolve) => {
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

async function runInitializeSessionClient(sessionId, { forceRestart = false } = {}) {
  if (!isValidSessionId(sessionId)) return;
  const rt = sessionRuntimes.get(sessionId);
  const meta = sessionMetaMap.get(sessionId);
  if (!rt || !meta) return;

  clearSessionReconnectTimer(sessionId);

  if (rt.isReady && !forceRestart) {
    if (sessionId === activeSessionId) {
      syncActiveSessionPointers();
    }
    return;
  }

  rt.intentionalLogout = false;
  rt.isInitializing = true;
  rt.initStartedAt = Date.now();
  rt.hasAuthenticated = false;
  rt.isReady = false;
  rt.readyAt = 0;
  rt.consecutiveWatchdogMisses = 0;
  rt.qrCodeUrl = null;
  rt.pairingCode = null;
  rt.pairingPhone = null;
  rt.pairingRequestedAt = 0;
  rt.pairingPending = false;
  rt.pairingWatchdogRepairing = false;
  rt.status = 'initializing';
  setSessionAuthProgress(
    sessionId,
    'starting',
    `Menyiapkan browser Chromium untuk ${meta.label}...`,
    null,
    { broadcast: false },
  );
  if (sessionId === activeSessionId) syncActiveSessionPointers();
  broadcastSessionsUpdate();
  console.log(`[${sessionId}] Menginisialisasi klien WhatsApp (${meta.label})...`);

  if (rt.instance) {
    const oldInst = rt.instance;
    rt.instance = null;
    if (sessionId === activeSessionId) syncActiveSessionPointers();
    await safeDestroyInstance(oldInst);
  }

  await releaseBrowserProfileLock(sessionId, true);

  const proxyCfg = sanitizeProxyConfig(meta.proxyConfig);
  const proxyEnabled = Boolean(proxyCfg.protocol !== 'direct' && proxyCfg.host && proxyCfg.port);
  const proxyArgValue = proxyEnabled ? `${proxyCfg.protocol}://${proxyCfg.host}:${proxyCfg.port}` : null;

  // Flag Chromium ringan & hemat bandwidth agar QR cepat muncul walau jaringan lambat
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
    ...(proxyArgValue ? [`--proxy-server=${proxyArgValue}`] : []),
  ];

  if (proxyArgValue) {
    console.log(`[PROXY][${sessionId}] Menggunakan proxy ${proxyArgValue}${proxyCfg.username ? ' (auth)' : ''}`);
  }

  const executablePath = findLocalBrowserExecutableCached();
  const puppeteerOptions = {
    headless: true,
    timeout: 300000,
    protocolTimeout: 300000,
    defaultViewport: null,
    args: launchArgs,
  };
  if (executablePath) {
    puppeteerOptions.executablePath = executablePath;
    console.log(`[BOOT][${sessionId}] Sistem: ${process.platform}/${process.arch} | Browser lokal: ${executablePath}`);
  } else {
    console.log(`[BOOT][${sessionId}] Sistem: ${process.platform}/${process.arch} | Menggunakan browser bawaan Puppeteer...`);
  }

  const authClientId = getSessionAuthClientId(sessionId);
  const instance = new Client({
    authStrategy: new LocalAuth({
      clientId: authClientId,
      dataPath: SESSION_DIR,
    }),
    authTimeoutMs: 300000,
    webVersionCache: {
      type: 'none',
    },
    puppeteer: puppeteerOptions,
  });

  rt.instance = instance;
  if (sessionId === activeSessionId) syncActiveSessionPointers();

  let cdpNetworkSession = null;
  let lastEmittedQrRaw = '';
  let qrEmitLock = false;

  const emitQrString = async (rawQr, sourceTag) => {
    const cleanQr = String(rawQr || '').trim();
    if (!cleanQr || cleanQr === lastEmittedQrRaw || qrEmitLock || rt.instance !== instance || rt.isReady || rt.hasAuthenticated) return;
    if (
      sourceTag === 'dom' &&
      hasSavedAuthDir(sessionId) &&
      Date.now() - (rt.initStartedAt || 0) < 35000
    ) {
      return;
    }
    qrEmitLock = true;
    try {
      lastEmittedQrRaw = cleanQr;
      releaseInitSlot(sessionId);
      rt.consecutiveInitFailures = 0;
      rt.isInitializing = false;
      rt.hasAuthenticated = false;
      rt.isReady = false;
      rt.status = 'qr';
      if (sessionId === activeSessionId) {
        syncActiveSessionPointers();
      }
      const dataUrl = await QRCode.toDataURL(cleanQr, {
        width: 280,
        margin: 2,
        errorCorrectionLevel: 'L',
      });
      if (rt.instance !== instance || rt.isReady || rt.hasAuthenticated) return;
      rt.qrCodeUrl = dataUrl;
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
    } catch (qrErr) {
      console.error(`[QR][${sessionId}] Gagal membuat gambar QR lokal (${sourceTag}):`, qrErr && qrErr.message ? qrErr.message : qrErr);
      if (sessionId === activeSessionId) {
        qrcodeTerminal.generate(cleanQr, { small: true });
      }
    } finally {
      qrEmitLock = false;
    }
  };

  // Pantau progress browser, blokir telemetri/font/media di level CDP agar halaman cepat dimuat di jaringan lambat, dan tangkap QR lebih awal dari DOM
  let bootBrowserAttached = false;
  let bootPageAttached = false;
  let cdpUrlsBlocked = false;
  const bootMonitorTimer = setInterval(() => {
    if (rt.instance !== instance || rt.isReady || rt.hasAuthenticated) {
      clearInterval(bootMonitorTimer);
      return;
    }
    const pupBrowser = instance.pupBrowser;
    if (pupBrowser && !bootBrowserAttached) {
      bootBrowserAttached = true;
      console.log(`[BOOT][${sessionId}] Browser Chromium terbuka, memuat WhatsApp Web...`);
      setSessionAuthProgress(
        sessionId,
        'loading_wa',
        'Browser Chromium terbuka — memuat WhatsApp Web...',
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
      if (typeof pupBrowser.once === 'function') {
        pupBrowser.once('disconnected', () => {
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
    }
    const pupPage = instance.pupPage;
    if (pupPage && !bootPageAttached) {
      bootPageAttached = true;
      releaseInitSlot(sessionId);
      console.log(`[BOOT][${sessionId}] Halaman WhatsApp Web aktif, menunggu QR / sinkronisasi sesi...`);
      if (!rt.qrCodeUrl && !rt.hasAuthenticated) {
        setSessionAuthProgress(
          sessionId,
          'loading_wa',
          'Halaman WhatsApp Web aktif — menyiapkan QR Code / tautan perangkat...',
          null,
        );
      }
      if (
        proxyEnabled &&
        (proxyCfg.protocol === 'http' || proxyCfg.protocol === 'https') &&
        proxyCfg.username &&
        typeof pupPage.authenticate === 'function'
      ) {
        pupPage.authenticate({
          username: proxyCfg.username,
          password: proxyCfg.password || '',
        }).catch(() => {});
      }
      if (!cdpUrlsBlocked && typeof pupPage.target === 'function') {
        cdpUrlsBlocked = true;
        Promise.resolve()
          .then(async () => {
            const target = pupPage.target();
            const cdp = target && typeof target.createCDPSession === 'function' ? await target.createCDPSession() : null;
            if (cdp && typeof cdp.send === 'function') {
              cdpNetworkSession = cdp;
              if (typeof cdp.on === 'function') {
                cdp.on('Network.loadingFinished', (ev) => {
                  const len = Number((ev && ev.encodedDataLength) || 0);
                  if (Number.isFinite(len) && len > 0) rt.rxBytes += len;
                });
                cdp.on('Network.webSocketFrameReceived', (ev) => {
                  const data = ev && ev.response && typeof ev.response.payloadData === 'string' ? ev.response.payloadData : '';
                  if (data) rt.rxBytes += rt.isReady ? Buffer.byteLength(data, 'utf8') : data.length;
                });
                cdp.on('Network.webSocketFrameSent', (ev) => {
                  const data = ev && ev.response && typeof ev.response.payloadData === 'string' ? ev.response.payloadData : '';
                  if (data) rt.txBytes += rt.isReady ? Buffer.byteLength(data, 'utf8') : data.length;
                });
                cdp.on('Network.requestWillBeSent', (ev) => {
                  const postLen = ev && ev.request && typeof ev.request.postData === 'string' ? Buffer.byteLength(ev.request.postData, 'utf8') : 0;
                  rt.txBytes += 280 + postLen;
                });
              }
              await cdp.send('Network.enable');
              await cdp.send('Network.setBlockedURLs', {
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
            }
          })
          .catch(() => {});
      }
    }
    const allowFastDomQr = !hasSavedAuthDir(sessionId) || Date.now() - (rt.initStartedAt || 0) >= 35000;
    if (allowFastDomQr && pupPage && !rt.qrCodeUrl && !rt.hasAuthenticated && !qrEmitLock && !isPupPageDetached(instance)) {
      Promise.resolve(
        withTimeout(
          pupPage.evaluate(() => {
            const el = document.querySelector('[data-ref]');
            return el ? String(el.getAttribute('data-ref') || '') : '';
          }),
          900,
          'earlyQrPoll',
        ),
      )
        .then((refStr) => {
          if (refStr && refStr.length > 20) {
            void emitQrString(refStr, 'dom');
          }
        })
        .catch(() => {});
    }
  }, 350);
  if (typeof bootMonitorTimer.unref === 'function') bootMonitorTimer.unref();

  let lastWaStateLogged = '';
  instance.on('change_state', (rawState) => {
    if (rt.instance !== instance) return;
    const nextState = String(rawState || '').trim();
    if (!nextState || nextState === lastWaStateLogged) return;
    lastWaStateLogged = nextState;
    console.log(`[SIGNAL][${sessionId}] Status WhatsApp: ${nextState}`);
  });

  instance.on('qr', (qr) => {
    void emitQrString(qr, 'wwebjs');
  });

  instance.on('code', (rawCode) => {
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

  instance.on('loading_screen', (rawPercent, rawMsg) => {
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
  const finalizeSessionReady = (source) => {
    if (finalizedReady || rt.instance !== instance || rt.intentionalLogout) return;
    finalizedReady = true;
    clearInterval(bootMonitorTimer);
    clearInterval(postAuthReadyProbe);
    if (cdpNetworkSession && typeof cdpNetworkSession.send === 'function') {
      cdpNetworkSession.send('Network.setBlockedURLs', { urls: [] }).catch(() => {});
    }
    releaseInitSlot(sessionId);
    console.log(`[${sessionId}] Klien WhatsApp siap digunakan [${source}].`);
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
    setSessionAuthProgress(sessionId, 'ready', 'Terhubung dan siap digunakan.', 100, { broadcast: false });
    try {
      const info = instance.info || {};
      const widUser = info.wid && info.wid.user ? String(info.wid.user).replace(/[^0-9]/g, '') : '';
      if (widUser) meta.phoneDigits = widUser;
      if (info.pushname) meta.pushname = String(info.pushname).trim().slice(0, 60);
    } catch {
      // Abaikan jika info belum tersedia
    }
    meta.everConnected = true;
    meta.lastConnectedAt = Date.now();
    meta.lastDisconnectReason = null;
    saveSessionsMetadata();
    attachPupPageHealthListeners(sessionId, instance);
    measureSessionLatency(sessionId).then(() => broadcastSessionsUpdate()).catch(() => {});
    void checkSessionPublicIp(sessionId, { broadcast: true });
    setTimeout(() => {
      if (rt.instance === instance && rt.isReady) {
        inspectAndRepairPage(instance, 4000)
          .then((r) => {
            if (r.repairedNow) {
              console.log(`[SELF-HEAL][${sessionId}] Modul Store.WidFactory dipulihkan otomatis setelah terhubung.`);
            }
          })
          .catch(() => {});
      }
    }, 1500);
    if (sessionId === activeSessionId) {
      syncActiveSessionPointers();
      io.emit('whatsapp_ready', {
        message: `WhatsApp (${meta.label}) terhubung dan siap!`,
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
          let chatCount = 0;
          try {
            const waChatMod = typeof window.require === 'function' ? window.require('WAWebChatCollection') : null;
            const waCols = typeof window.require === 'function' ? window.require('WAWebCollections') : null;
            const chatCol = (waChatMod && waChatMod.ChatCollection) || (waCols && waCols.Chat) || (window.Store && window.Store.Chat) || null;
            if (chatCol && typeof chatCol.getModelsArray === 'function') {
              const arr = chatCol.getModelsArray();
              chatCount = Array.isArray(arr) ? arr.length : 0;
            }
          } catch {}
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

  instance.on('auth_failure', async (msg) => {
    if (rt.instance !== instance) return;
    clearInterval(bootMonitorTimer);
    clearInterval(postAuthReadyProbe);
    releaseInitSlot(sessionId);
    const reasonText = String(msg || 'Autentikasi gagal');
    console.error(`[${sessionId}] Autentikasi WhatsApp gagal:`, reasonText);
    if (sessionId === activeSessionId) {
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
    rt.lastFailedAt = Date.now();
    rt.qrCodeUrl = null;
    rt.pairingCode = null;
    rt.pairingPhone = null;
    rt.pairingRequestedAt = 0;
    rt.pairingPending = false;
    rt.pairingWatchdogRepairing = false;
    rt.status = 'auth_failure';
    rt.ipInfo = null;
    setSessionAuthProgress(sessionId, 'error', `Autentikasi gagal: ${reasonText.slice(0, 120)}`, null, { broadcast: false });
    meta.lastDisconnectedAt = Date.now();
    meta.lastDisconnectReason = reasonText;
    saveSessionsMetadata();
    rt.instance = null;
    if (sessionId === activeSessionId) {
      syncActiveSessionPointers();
      io.emit('auth_failure', { message: reasonText });
    }
    broadcastSessionsUpdate();
    await safeDestroyInstance(instance);
    if (!rt.intentionalLogout) {
      const didFailover = attemptAutoFailover(sessionId, `Auth gagal: ${reasonText}`);
      if (!didFailover) {
        scheduleSessionReconnect(sessionId, getReconnectDelayMs(rt.consecutiveInitFailures, 5000));
      }
    }
  });

  instance.on('disconnected', async (reason) => {
    if (rt.instance !== instance) return;
    clearInterval(bootMonitorTimer);
    clearInterval(postAuthReadyProbe);
    const reasonText = String(reason || 'Terputus');
    const isLogout = /LOGOUT/i.test(reasonText);
    const wasIntentional = rt.intentionalLogout;
    console.log(`[${sessionId}] Klien WhatsApp terputus:`, reasonText);
    if (sessionId === activeSessionId) {
      if (!wasIntentional && currentScan.isActive && !currentScan.cancelRequested) {
        pauseScanForFailover(`${meta.label} terputus (${reasonText}). Mencari sesi cadangan untuk melanjutkan pemeriksaan...`);
      } else {
        cancelActiveScan('Koneksi WhatsApp terputus.');
      }
      cancelActiveSend('Koneksi WhatsApp terputus.');
    }
    rt.profilePicCache.clear();
    rt.lidPhoneCache.clear();
    if (isLogout) {
      rt.messageAckMetaMap.clear();
    }
    rt.isReady = false;
    rt.isInitializing = false;
    rt.initStartedAt = 0;
    rt.lastFailedAt = Date.now();
    rt.qrCodeUrl = null;
    rt.pairingCode = null;
    rt.pairingPhone = null;
    rt.pairingRequestedAt = 0;
    rt.pairingPending = false;
    rt.pairingWatchdogRepairing = false;
    rt.status = 'disconnected';
    rt.ipInfo = null;
    meta.lastDisconnectedAt = Date.now();
    meta.lastDisconnectReason = reasonText;
    saveSessionsMetadata();
    rt.instance = null;
    if (sessionId === activeSessionId) {
      syncActiveSessionPointers();
      io.emit('whatsapp_disconnected', {
        reason: isLogout ? 'LOGOUT — Sesi berakhir. Menyiapkan QR Code baru...' : reasonText,
      });
    }
    broadcastSessionsUpdate();
    await safeDestroyInstance(instance);
    if (isLogout) {
      await new Promise((r) => setTimeout(r, 900));
      await removeDirSafely(getSessionAuthDir(sessionId));
    }
    if (!wasIntentional) {
      const didFailover = attemptAutoFailover(
        sessionId,
        isLogout ? 'Logout dari perangkat' : reasonText,
      );
      if (!didFailover) {
        const delayMs = getReconnectDelayMs(rt.consecutiveInitFailures, isLogout ? 2000 : 5000);
        scheduleSessionReconnect(sessionId, delayMs);
      }
    }
  });

  instance.on('message_create', async (msg) => {
    if (rt.instance !== instance || !msg) return;
    try {
      const rawFrom = String(msg.from || '');
      const rawTo = String(msg.to || '');
      const rawRemote = String((msg.id && msg.id.remote) || '');
      const msgType = String(msg.type || 'chat');
      const d = msg._data || {};
      const isStatusEvent = Boolean(
        msg.isStatus || d.isStatus || d.isStatusV3 ||
          rawFrom === 'status@broadcast' || rawTo === 'status@broadcast' || rawRemote === 'status@broadcast',
      );
      if (isStatusEvent && msgType !== 'revoked' && msgType !== 'protocol' && msgType !== 'e2e_notification') {
        const authorRaw = String(msg.author || (rawFrom !== 'status@broadcast' ? rawFrom : '') || '').trim();
        const idRaw = String((msg.id && msg.id._serialized) || '');
        if (authorRaw && authorRaw !== 'status@broadcast' && idRaw) {
          const rawTs = Number(msg.timestamp || Math.floor(Date.now() / 1000));
          const ts = rawTs > 1e12 ? Math.floor(rawTs / 1000) : rawTs;
          const phoneDigits = authorRaw.endsWith('@c.us') ? authorRaw.split('@')[0].replace(/[^0-9]/g, '') : '';
          const hasMedia = Boolean(msg.hasMedia || msgType === 'image' || msgType === 'video');
          const rawBg = msg.backgroundColor !== undefined ? msg.backgroundColor : d.backgroundColor;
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
              caption: typeof (msg.caption || d.caption) === 'string' ? String(msg.caption || d.caption).slice(0, 400) : '',
              backgroundColor: bgHex,
              timestamp: ts,
              isFromMe: Boolean(msg.fromMe),
              hasMedia,
              viewed: Boolean(msg.viewed),
              mimetype: typeof d.mimetype === 'string' ? d.mimetype : '',
              thumbnail: null,
            },
          });
        }
        return;
      }
      if (sessionId !== activeSessionId || !rt.isReady) return;
      const chatId = msg.fromMe
        ? String(msg.to || (msg.id && msg.id.remote) || '')
        : String(msg.from || (msg.id && msg.id.remote) || '');
      if (!chatId || !isInboxChatId(chatId) || IGNORED_INBOX_MSG_TYPES.has(msgType)) return;

      // Hindari membanjiri thread Puppeteer saat pemindaian nomor atau kirim massal aktif
      if (currentScan.isActive || currentSend.isActive) {
        const isGroup = chatId.endsWith('@g.us');
        const phoneDigits =
          extractPhoneDigitsFromChatId(chatId, isGroup) ||
          (chatId.endsWith('@lid') ? (lidPhoneCache.get(chatId) && lidPhoneCache.get(chatId).digits) || '' : '');
        const timestamp = Number(msg.timestamp || Math.floor(Date.now() / 1000));
        const type = String(msg.type || 'chat');
        const cachedEntry = profilePicCache.get(chatId);
        const callInfo = extractCallInfo(msg);
        const linkPreview = extractMessageLinkPreview(msg);
        const ack = typeof msg.ack === 'number' ? msg.ack : msg.fromMe ? 1 : 0;
        const msgId = String((msg.id && msg.id._serialized) || `${timestamp}-${Math.random().toString(36).slice(2, 8)}`);
        const ackMeta = msg.fromMe ? recordMessageAckMeta(msgId, ack, null, timestamp) : null;
        io.emit('inbox_incoming_message', {
          chat: {
            id: chatId,
            name: formatFallbackChatTitle(chatId, phoneDigits),
            phoneDigits,
            isGroup,
            participantCount: null,
            profilePicUrl: cachedEntry ? cachedEntry.url : null,
            unreadCount: msg.fromMe ? 0 : 1,
            timestamp,
            lastMessageId: msgId,
            lastMessagePreview: getMessagePreviewText(msg),
            lastMessageFromMe: Boolean(msg.fromMe),
            lastMessageAck: msg.fromMe ? ack : null,
          },
          message: {
            id: msgId,
            chatId,
            body:
              typeof msg.body === 'string' && msg.body.trim()
                ? msg.body
                : (linkPreview && linkPreview.url) || '',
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
            filename: msg._data && typeof msg._data.filename === 'string' ? msg._data.filename : null,
            durationSec: (type === 'audio' || type === 'ptt' || type === 'video')
              ? (() => {
                  const d = Number(msg.duration ?? (msg._data && msg._data.duration) ?? 0);
                  return Number.isFinite(d) && d > 0 ? Math.round(d) : null;
                })()
              : null,
            waveform: (type === 'audio' || type === 'ptt')
              ? extractWaveformSamples(msg._data && msg._data.waveform)
              : null,
            callInfo,
            linkPreview,
          },
        });
        return;
      }

      let chatObj = null;
      if (typeof msg.getChat === 'function') {
        try {
          chatObj = await withTimeout(msg.getChat(), 5000, 'msg.getChat');
        } catch {
          chatObj = null;
        }
      }
      const resolvedChatId = (chatObj && chatObj.id && chatObj.id._serialized) || chatId;
      if (!isInboxChatId(resolvedChatId)) return;

      const serializedMsg = await serializeMessage(msg, resolvedChatId);
      let serializedChat;
      if (chatObj) {
        serializedChat = await serializeChat(chatObj, true);
      } else {
        const resolvedFallbackPhone =
          extractPhoneDigitsFromChatId(resolvedChatId, resolvedChatId.endsWith('@g.us')) ||
          (resolvedChatId.endsWith('@lid') ? await resolveLidPhoneDigits(resolvedChatId) : '');
        serializedChat = {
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
      }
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
        const callEntry = {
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
      io.emit('inbox_incoming_message', { chat: serializedChat, message: serializedMsg });
    } catch (err) {
      console.warn('Peringatan pesan masuk:', err && err.message ? err.message : String(err));
    }
  });

  instance.on('message_ack', (msg, rawAck) => {
    if (sessionId !== activeSessionId || rt.instance !== instance || !rt.isReady || !msg) return;
    const chatId = msg.fromMe
      ? String(msg.to || (msg.id && msg.id.remote) || '')
      : String(msg.from || (msg.id && msg.id.remote) || '');
    const messageId = String((msg.id && msg.id._serialized) || '');
    const ack = typeof rawAck === 'number' ? rawAck : Number(rawAck != null ? rawAck : msg.ack || 0);
    if (!chatId || !messageId || !Number.isFinite(ack)) return;
    const ackMeta = recordMessageAckMeta(
      messageId,
      ack,
      Math.floor(Date.now() / 1000),
      msg.timestamp != null ? msg.timestamp : null,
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

  instance.on('call', async (rawCall) => {
    if (sessionId !== activeSessionId || rt.instance !== instance || !rt.isReady || !rawCall || typeof rawCall !== 'object') return;
    try {
      const rawFrom = String(rawCall.from || '');
      if (!isInboxChatId(rawFrom)) return;
      const isGroup = Boolean(rawCall.isGroup || rawFrom.endsWith('@g.us'));
      const phoneDigits =
        extractPhoneDigitsFromChatId(rawFrom, isGroup) ||
        (rawFrom.endsWith('@lid')
          ? (!currentScan.isActive && !currentSend.isActive
              ? await resolveLidPhoneDigits(rawFrom)
              : (lidPhoneCache.get(rawFrom) && lidPhoneCache.get(rawFrom).digits) || '')
          : '');
      const timestamp = Number(rawCall.timestamp || Math.floor(Date.now() / 1000));
      const isVideo = Boolean(rawCall.isVideo);
      const isOutgoing = Boolean(rawCall.fromMe);
      const callId = String(rawCall.id || `call-${rawFrom}-${timestamp}`);

      let displayName = formatFallbackChatTitle(rawFrom, phoneDigits);
      const cachedPic = profilePicCache.get(rawFrom);
      let profilePicUrl = cachedPic ? cachedPic.url : null;
      if (!currentScan.isActive && !currentSend.isActive) {
        try {
          if (typeof instance.getContactById === 'function') {
            const contact = await withTimeout(instance.getContactById(rawFrom), 4000, 'call.contact');
            if (contact) {
              const candidate = String(contact.name || contact.pushname || '').trim();
              const lidUser = rawFrom.endsWith('@lid') ? String(rawFrom.split('@')[0] || '').replace(/[^0-9]/g, '') : '';
              if (candidate && (!lidUser || candidate.replace(/[^0-9]/g, '') !== lidUser)) {
                displayName = candidate;
              }
            }
          }
          if (!profilePicUrl) {
            profilePicUrl = await getCachedProfilePicUrl(rawFrom, phoneDigits);
          }
        } catch {
          // Gunakan fallback
        }
      }
      const entry = {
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
    } catch (callErr) {
      console.warn('Peringatan event call:', callErr && callErr.message ? callErr.message : String(callErr));
    }
  });

  try {
    await instance.initialize();
  } catch (initError) {
    releaseInitSlot(sessionId);
    if (rt.instance !== instance) return;
    const msg = initError && initError.message ? initError.message : String(initError);
    rt.consecutiveInitFailures += 1;
    rt.lastFailedAt = Date.now();
    console.error(`[${sessionId}] Gagal menginisialisasi klien WhatsApp (percobaan #${rt.consecutiveInitFailures}):`, msg);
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
    if (sessionId === activeSessionId) syncActiveSessionPointers();
    broadcastSessionsUpdate();
    await safeDestroyInstance(instance);
    const isProfileLockedErr = isBrowserAlreadyRunningError(initError);
    await releaseBrowserProfileLock(sessionId, isProfileLockedErr || isTransientPuppeteerError(initError));

    if (isProfileLockedErr) {
      serverStats.recoveredErrors += 1;
      serverStats.lastRecoveryAt = Date.now();
      serverStats.lastRecoveryMessage = `[${sessionId}] Browser lock dibersihkan otomatis`;
      console.warn(`[LOCK-REPAIR][${sessionId}] Error userDataDir terkunci terdeteksi. Menghentikan proses sisa tanpa menghapus sesi login!`);
      if (sessionId === activeSessionId) {
        io.emit('self_heal_notice', {
          type: 'warning',
          title: 'Memperbaiki Kunci Browser',
          message: 'Browser sisa pasca-sleep/crash terdeteksi mengunci sesi. Menghentikan proses lama & menyambung ulang tanpa logout...',
        });
        io.emit('whatsapp_disconnected', {
          reason: 'Membersihkan proses browser sisa & menyambung ulang otomatis...',
        });
      }
      if (rt.consecutiveInitFailures <= 8 && !rt.intentionalLogout) {
        scheduleSessionReconnect(sessionId, 2400);
      }
      return;
    }

    const shouldAutoClean = isWaitingTimeoutError(initError) || isTransientPuppeteerError(initError);
    const shouldAutoResetSession = shouldAutoClean && !isProfileLockedErr && rt.consecutiveInitFailures >= 2;

    if (shouldAutoResetSession) {
      console.log(`[INFO][${sessionId}] Timeout berulang. Membersihkan data sesi ini...`);
      await new Promise((r) => setTimeout(r, 600));
      await removeDirSafely(getSessionAuthDir(sessionId));
      rt.consecutiveInitFailures = 0;
      if (sessionId === activeSessionId) {
        io.emit('whatsapp_disconnected', {
          reason: 'Sesi lama tidak merespons. Sesi dibersihkan — menyiapkan QR Code baru...',
        });
      }
      scheduleSessionReconnect(sessionId, 1500);
      return;
    }

    if (sessionId === activeSessionId) {
      io.emit('whatsapp_disconnected', {
        reason: shouldAutoClean
          ? `Inisialisasi gagal (${msg}). Memperbaiki otomatis...`
          : `Inisialisasi gagal (${msg}). Mencoba ulang otomatis...`,
      });
    }
    const didFailover = !rt.intentionalLogout && attemptAutoFailover(sessionId, msg);
    if (!didFailover && !rt.intentionalLogout) {
      scheduleSessionReconnect(sessionId, getReconnectDelayMs(rt.consecutiveInitFailures, 1800));
    }
  } finally {
    releaseInitSlot(sessionId);
  }
}

function cleanAndFormatNumber(rawNumber) {
  const input = typeof rawNumber === 'string' ? rawNumber : String(rawNumber ?? '');
  const cleaned = input.replace(/[^0-9+]/g, '');
  if (!cleaned) return '';

  if (cleaned.startsWith('+')) {
    const plusDigits = cleaned.slice(1).replace(/\+/g, '');
    if (/^620+/.test(plusDigits) && plusDigits.length >= 10) {
      return `62${plusDigits.slice(2).replace(/^0+/, '')}`;
    }
    return plusDigits;
  }
  const digitsOnly = cleaned.replace(/\+/g, '');
  if (digitsOnly.startsWith('00') && digitsOnly.length > 4) {
    const intl = digitsOnly.slice(2);
    if (/^620+/.test(intl) && intl.length >= 10) {
      return `62${intl.slice(2).replace(/^0+/, '')}`;
    }
    return intl;
  }
  if (/^620+/.test(digitsOnly) && digitsOnly.length >= 10) {
    return `62${digitsOnly.slice(2).replace(/^0+/, '')}`;
  }
  if (digitsOnly.startsWith('0') && digitsOnly.length >= 8) {
    return `62${digitsOnly.slice(1)}`;
  }
  if (digitsOnly.startsWith('8') && digitsOnly.length >= 8) {
    return `62${digitsOnly}`;
  }
  return digitsOnly;
}

async function lookupWhatsAppNumber(rawNumber) {
  const formattedNumber = cleanAndFormatNumber(rawNumber);
  if (!formattedNumber || formattedNumber.length < 5 || !/^[0-9]+$/.test(formattedNumber)) {
    return {
      formattedNumber,
      waLinkNumber: '',
      isRegistered: false,
      profilePicUrl: null,
      debugInfo: `Nomor '${rawNumber}' tidak valid setelah diformat ('${formattedNumber}').`,
      isError: true,
    };
  }

  if (!client || !isClientReady) {
    return {
      formattedNumber,
      waLinkNumber: formattedNumber,
      isRegistered: false,
      profilePicUrl: null,
      debugInfo: 'Klien WhatsApp belum siap.',
      isError: true,
      rawError: 'Klien WhatsApp belum siap.',
    };
  }

  let isRegistered = false;
  let resolvedJid = `${formattedNumber}@c.us`;
  let profilePicUrl = null;
  let debugInfo = 'OK';
  let isError = false;
  let rawError = null;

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
    waLinkNumber: formattedNumber, // Hanya digit E.164 tanpa '+' atau '0' agar tautan wa.me valid
    isRegistered,
    resolvedJid,
    profilePicUrl,
    debugInfo,
    isError,
    rawError,
  };
}

async function lookupWhatsAppProfileDetail(rawNumber) {
  const base = await lookupWhatsAppNumber(rawNumber);
  const activeClient = client;
  if (base.isError || !base.isRegistered || !activeClient || !isClientReady) {
    return {
      ...base,
      jid: base.resolvedJid || null,
      displayName: null,
      pushname: null,
      savedName: null,
      shortName: null,
      verifiedName: null,
      verifiedLevel: null,
      about: null,
      aboutUpdatedAt: null,
      isBusiness: false,
      isEnterprise: false,
      isMyContact: false,
      isBlocked: false,
      commonGroupsCount: null,
      businessProfile: null,
    };
  }

  const targetJid = base.resolvedJid || `${base.waLinkNumber}@c.us`;
  let savedName = null;
  let pushname = null;
  let shortName = null;
  let verifiedName = null;
  let verifiedLevel = null;
  let about = null;
  let aboutUpdatedAt = null;
  let isBusiness = false;
  let isEnterprise = false;
  let isMyContact = false;
  let isBlocked = false;
  let commonGroupsCount = null;
  let bizDescription = null;
  let bizCategory = null;
  let bizLabels = [];
  let bizHours = null;
  let bizEmail = null;
  let bizWebsites = [];
  let bizAddress = null;

  const addUniqueLabels = (items) => {
    for (const item of items) {
      const clean = String(item || '').trim();
      if (clean && !bizLabels.some((x) => x.toLowerCase() === clean.toLowerCase())) bizLabels.push(clean);
    }
  };
  const extractWebsites = (raw) => {
    if (!Array.isArray(raw)) return [];
    const out = [];
    for (const u of raw) {
      if (typeof u === 'string' && u.trim()) out.push(u.trim());
      else if (u && typeof u === 'object') {
        const s = u.url ?? u.value;
        if (typeof s === 'string' && s.trim()) out.push(s.trim());
      }
    }
    return out;
  };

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
            if (typeof aboutRes === 'string' && aboutRes.trim()) about = aboutRes.trim();
          } catch {
            // fallback in-page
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
        if (typeof contact.getBusinessProfile === 'function') {
          try {
            const bp = await withTimeout(contact.getBusinessProfile(), 4000, 'profile.getBusinessProfile');
            if (bp && typeof bp === 'object') {
              if (typeof bp.description === 'string' && bp.description.trim()) { bizDescription = bp.description.trim(); isBusiness = true; }
              if (typeof bp.email === 'string' && bp.email.trim()) { bizEmail = bp.email.trim(); isBusiness = true; }
              if (typeof bp.address === 'string' && bp.address.trim()) { bizAddress = bp.address.trim(); isBusiness = true; }
              const sites = extractWebsites(bp.website ?? bp.websites);
              if (sites.length > 0) { bizWebsites = sites; isBusiness = true; }
              const bpName =
                (typeof bp.verifiedName === 'string' && bp.verifiedName.trim()) ||
                (typeof bp.name === 'string' && bp.name.trim()) ||
                (typeof bp.business_name === 'string' && bp.business_name.trim()) ||
                '';
              if (bpName && !verifiedName) verifiedName = bpName;
              if (Array.isArray(bp.categories) && bp.categories.length > 0) {
                const names = bp.categories
                  .map((c) => (typeof c === 'string' ? c.trim() : (c && typeof c === 'object' ? String(c.localized_display_name || c.localizedDisplayName || c.name || '').trim() : '')))
                  .filter(Boolean);
                if (names.length > 0) {
                  bizCategory = names.join(', ');
                  addUniqueLabels(names);
                  isBusiness = true;
                }
              }
              if (typeof bp.category === 'string' && bp.category.trim()) {
                if (!bizCategory) bizCategory = bp.category.trim();
                addUniqueLabels([bp.category.trim()]);
                isBusiness = true;
              }
              const parsedHours = parseBusinessHoursObject(bp.businessHours ?? bp.business_hours ?? bp.hours);
              if (parsedHours) { bizHours = parsedHours; isBusiness = true; }
            }
          } catch {
            // opsional
          }
        }
      }
    }
  } catch {
    // lanjut ke fallback in-page
  }

  if (activeClient.pupPage && !isPupPageDetached(activeClient)) {
    try {
      const extra = await withTimeout(
        activeClient.pupPage.evaluate(async (jid) => {
          const w = window;
          const safeReq = (name) => {
            try {
              if (typeof w.require === 'function') return w.require(name) || null;
            } catch {
              return null;
            }
            return null;
          };
          let wpMods = null;
          const findWp = (pred) => {
            try {
              if (!wpMods) {
                if (!Array.isArray(w.webpackChunkwhatsapp_web_client)) return null;
                let wpReq = null;
                w.webpackChunkwhatsapp_web_client.push([[`__wantap_prof_${Date.now()}`], {}, (r) => { wpReq = r; }]);
                wpMods = wpReq && wpReq.c && typeof wpReq.c === 'object' ? Object.values(wpReq.c) : [];
              }
              for (let i = 0; i < wpMods.length; i += 1) {
                const rawExp = wpMods[i] && wpMods[i].exports;
                if (!rawExp || (typeof rawExp !== 'object' && typeof rawExp !== 'function')) continue;
                if (pred(rawExp)) return rawExp;
                if (rawExp.default && typeof rawExp.default === 'object' && pred(rawExp.default)) return rawExp.default;
              }
            } catch {
              return null;
            }
            return null;
          };
          const widFactory =
            (w.Store && w.Store.WidFactory) ||
            safeReq('WAWebWidFactory') ||
            safeReq('WAWebWid') ||
            findWp((e) => typeof e.createWid === 'function');
          let wid = jid;
          if (widFactory && typeof widFactory.createWid === 'function') {
            try { wid = widFactory.createWid(jid); } catch { wid = jid; }
          }
          const ccMod = safeReq('WAWebContactCollection');
          const contactStore = (w.Store && w.Store.Contact) || (ccMod && ccMod.ContactCollection) || null;
          let cObj = null;
          if (contactStore && typeof contactStore.get === 'function') {
            cObj = contactStore.get(wid) || contactStore.get(jid) || null;
          }
          if (!cObj && contactStore && typeof contactStore.find === 'function') {
            try {
              cObj = await Promise.race([contactStore.find(wid), new Promise((r) => setTimeout(() => r(null), 2000))]);
            } catch { cObj = null; }
          }

          let statusText = null;
          let statusTs = null;
          try {
            const stMod = safeReq('WAWebStatusCollection');
            const statusStore = (w.Store && w.Store.Status) || (stMod && stMod.StatusCollection) || null;
            const statusJob = safeReq('WAWebGetStatusJob') || findWp((e) => typeof e.getStatus === 'function');
            let stEntry = null;
            if (statusStore && typeof statusStore.get === 'function') {
              stEntry = statusStore.get(wid) || statusStore.get(jid) || null;
            }
            if ((!stEntry || !stEntry.status) && statusJob && typeof statusJob.getStatus === 'function') {
              try {
                const fetched = await Promise.race([statusJob.getStatus(wid), new Promise((r) => setTimeout(() => r(null), 2500))]);
                if (fetched && typeof fetched === 'object') stEntry = fetched;
              } catch {}
            }
            if ((!stEntry || !stEntry.status) && statusStore && typeof statusStore.find === 'function') {
              try {
                const foundSt = await Promise.race([statusStore.find(wid), new Promise((r) => setTimeout(() => r(null), 2500))]);
                if (foundSt && typeof foundSt === 'object') stEntry = foundSt;
              } catch {}
            }
            if (stEntry && typeof stEntry.status === 'string' && stEntry.status.trim()) {
              statusText = stEntry.status.trim();
            } else if (w.WWebJS && typeof w.WWebJS.getContactStatus === 'function') {
              const wSt = await Promise.race([w.WWebJS.getContactStatus(jid), new Promise((r) => setTimeout(() => r(null), 2000))]);
              if (wSt && typeof wSt.status === 'string' && wSt.status.trim()) statusText = wSt.status.trim();
            }
            const rawT = Number((stEntry && (stEntry.t || stEntry.timestamp)) || 0);
            if (Number.isFinite(rawT) && rawT > 0) statusTs = rawT > 1e12 ? Math.floor(rawT / 1000) : Math.floor(rawT);
          } catch {}

          let chatObj = null;
          try {
            const chatMod = safeReq('WAWebChatCollection');
            const chatStore = (w.Store && w.Store.Chat) || (chatMod && chatMod.ChatCollection) || null;
            if (chatStore && typeof chatStore.get === 'function') {
              chatObj = chatStore.get(wid) || chatStore.get(jid) || null;
            }
          } catch { chatObj = null; }

          let msgNotifyName = null;
          try {
            const targetDigits = jid.split('@')[0];
            const msgMod = safeReq('WAWebMsgCollection');
            const msgStore = (w.Store && w.Store.Msg) || (msgMod && msgMod.MsgCollection) || null;
            const rawModels = msgStore && typeof msgStore.getModelsArray === 'function' ? msgStore.getModelsArray() : (msgStore && Array.isArray(msgStore.models) ? msgStore.models : []);
            for (let i = rawModels.length - 1; i >= Math.max(0, rawModels.length - 600); i -= 1) {
              const m = rawModels[i];
              if (!m || (m.id && m.id.fromMe)) continue;
              const fStr = String((m.from && m.from._serialized) || m.from || '');
              const aStr = String((m.author && m.author._serialized) || m.author || '');
              if (fStr === jid || aStr === jid || (targetDigits && (fStr.startsWith(`${targetDigits}@`) || aStr.startsWith(`${targetDigits}@`)))) {
                const cand =
                  (typeof m.notifyName === 'string' && m.notifyName.trim()) ||
                  (m.senderObj && typeof m.senderObj.pushname === 'string' && m.senderObj.pushname.trim()) ||
                  (m.senderObj && typeof m.senderObj.verifiedName === 'string' && m.senderObj.verifiedName.trim()) ||
                  '';
                if (cand) { msgNotifyName = cand; break; }
              }
            }
          } catch { msgNotifyName = null; }

          let qeVerifiedName = null;
          let qeIsBiz = false;
          let qeStatusText = null;
          try {
            const qeMod = safeReq('WAWebQueryExistsJob') || safeReq('WAWebQueryExists') || findWp((e) => typeof e.queryWidExists === 'function' || typeof e.queryExist === 'function');
            const qFn = qeMod && (typeof qeMod.queryWidExists === 'function' ? qeMod.queryWidExists : (typeof qeMod.queryExist === 'function' ? qeMod.queryExist : null));
            if (qFn) {
              const qRes = await Promise.race([qFn(wid), new Promise((r) => setTimeout(() => r(null), 2500))]);
              if (qRes && typeof qRes === 'object') {
                if (qRes.biz) qeIsBiz = true;
                if (qRes.bizInfo && qRes.bizInfo.verifiedName && typeof qRes.bizInfo.verifiedName.name === 'string') {
                  qeVerifiedName = qRes.bizInfo.verifiedName.name.trim();
                } else if (qRes.bizInfo && typeof qRes.bizInfo.verifiedName === 'string') {
                  qeVerifiedName = qRes.bizInfo.verifiedName.trim();
                }
                if (typeof qRes.status === 'string' && qRes.status.trim()) qeStatusText = qRes.status.trim();
              }
            }
          } catch {}

          let bpObj = null;
          try {
            const bpMod = safeReq('WAWebBusinessProfileCollection');
            const bpStore = (w.Store && w.Store.BusinessProfile) || (bpMod && bpMod.BusinessProfileCollection) || null;
            if (bpStore && typeof bpStore.get === 'function') {
              bpObj = bpStore.get(wid) || bpStore.get(jid) || null;
            }
            if ((!bpObj || (!bpObj.description && !bpObj.businessHours)) && bpStore && typeof bpStore.fetchBizProfile === 'function') {
              const fetched = await Promise.race([bpStore.fetchBizProfile(wid), new Promise((r) => setTimeout(() => r(null), 3500))]);
              if (fetched && typeof fetched === 'object') bpObj = fetched;
            }
            if ((!bpObj || (!bpObj.description && !bpObj.businessHours)) && bpStore && typeof bpStore.find === 'function') {
              const foundBp = await Promise.race([bpStore.find(wid), new Promise((r) => setTimeout(() => r(null), 3000))]);
              if (foundBp && typeof foundBp === 'object') bpObj = foundBp;
            }
            if (!bpObj) {
              const bpJob = safeReq('WAWebGetBusinessProfileJob') || findWp((e) => typeof e.queryBusinessProfile === 'function');
              if (bpJob && typeof bpJob.queryBusinessProfile === 'function') {
                const resBp = await Promise.race([bpJob.queryBusinessProfile(wid), new Promise((r) => setTimeout(() => r(null), 3000))]);
                if (resBp && typeof resBp === 'object') bpObj = resBp;
              }
            }
          } catch {}

          const resolvedLabels = [];
          try {
            const lblMod = safeReq('WAWebLabelCollection');
            const lblStore = (w.Store && w.Store.Label) || (lblMod && lblMod.LabelCollection) || null;
            const pushLbl = (lv) => {
              if (typeof lv === 'string' && lv.trim()) {
                if (lblStore && typeof lblStore.get === 'function') {
                  const found = lblStore.get(lv.trim());
                  if (found && typeof found.name === 'string' && found.name.trim()) { resolvedLabels.push(found.name.trim()); return; }
                }
                if (!/^\d+$/.test(lv.trim())) resolvedLabels.push(lv.trim());
              } else if (lv && typeof lv === 'object') {
                const nm = lv.name || lv.localized_display_name || '';
                if (typeof nm === 'string' && nm.trim()) resolvedLabels.push(nm.trim());
              }
            };
            [cObj && cObj.labels, chatObj && chatObj.labels, bpObj && bpObj.labels].forEach((arr) => {
              if (Array.isArray(arr)) arr.forEach(pushLbl);
            });
          } catch {}

          const strOrNull = (v) => (typeof v === 'string' && v.trim() ? v.trim() : null);
          const bpCats = bpObj && Array.isArray(bpObj.categories)
            ? bpObj.categories.map((c) => (typeof c === 'string' ? strOrNull(c) : (strOrNull(c && c.localized_display_name) || strOrNull(c && c.localizedDisplayName) || strOrNull(c && c.name)))).filter(Boolean)
            : [];
          bpCats.forEach((c) => resolvedLabels.push(c));
          const singleCat = strOrNull(bpObj && bpObj.category);
          if (singleCat) resolvedLabels.push(singleCat);

          let bizHoursRaw = null;
          try {
            const rawH = bpObj && (bpObj.businessHours || bpObj.business_hours || bpObj.hours);
            if (rawH && typeof rawH === 'object') bizHoursRaw = JSON.parse(JSON.stringify(rawH));
          } catch { bizHoursRaw = null; }

          const chatContact = chatObj && chatObj.contact;
          const rawSites = bpObj && (bpObj.website || bpObj.websites);
          const bizSites = Array.isArray(rawSites)
            ? rawSites.map((u) => (typeof u === 'string' && u.trim() ? u.trim() : (u && typeof u === 'object' ? (strOrNull(u.url) || strOrNull(u.value)) : null))).filter(Boolean)
            : [];

          return {
            name: strOrNull(cObj && cObj.name) || strOrNull(chatObj && chatObj.name),
            pushname: strOrNull(cObj && cObj.pushname) || strOrNull(cObj && cObj.notifyName) || strOrNull(chatContact && chatContact.pushname) || msgNotifyName || strOrNull(cObj && cObj.displayName),
            shortName: strOrNull(cObj && cObj.shortName),
            verifiedName:
              strOrNull(cObj && cObj.verifiedName) ||
              strOrNull(cObj && cObj.bizName) ||
              qeVerifiedName ||
              strOrNull(bpObj && bpObj.verifiedName) ||
              strOrNull(bpObj && bpObj.name) ||
              strOrNull(bpObj && bpObj.business_name) ||
              strOrNull(chatContact && chatContact.verifiedName) ||
              (chatObj && typeof chatObj.formattedTitle === 'string' && !/^[+\d\s-]+$/.test(chatObj.formattedTitle.trim()) ? chatObj.formattedTitle.trim() : null) ||
              (cObj && typeof cObj.formattedName === 'string' && !/^[+\d\s-]+$/.test(cObj.formattedName.trim()) ? cObj.formattedName.trim() : null),
            verifiedLevel: cObj && typeof cObj.verifiedLevel === 'number' ? cObj.verifiedLevel : null,
            isBusiness: Boolean((cObj && (cObj.isBusiness || cObj.isSmb)) || qeIsBiz || bpObj),
            isEnterprise: Boolean(cObj && cObj.isEnterprise),
            isMyContact: Boolean(cObj && (cObj.isMyContact || cObj.isAddressBookContact)),
            isBlocked: Boolean(cObj && cObj.isContactBlocked),
            about: statusText || qeStatusText,
            aboutUpdatedAt: statusTs,
            bizDescription: strOrNull(bpObj && bpObj.description),
            bizCategory: bpCats.length > 0 ? bpCats.join(', ') : singleCat,
            bizLabels: resolvedLabels,
            bizHoursRaw,
            bizEmail: strOrNull(bpObj && bpObj.email),
            bizWebsites: bizSites,
            bizAddress: strOrNull(bpObj && bpObj.address),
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
      // Gunakan data yang sudah tersedia
    }
  }

  const cleanDisp = (v) => (v && v.trim() && !/^[+\d\s\-()]+$/.test(v.trim()) ? v.trim() : null);
  const displayName = cleanDisp(verifiedName) || cleanDisp(pushname) || cleanDisp(savedName) || cleanDisp(shortName) || null;
  const hasBusinessDetail = Boolean(isBusiness || isEnterprise || bizDescription || bizCategory || bizLabels.length > 0 || bizHours || bizEmail || bizWebsites.length > 0 || bizAddress);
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
  const owner = getOwnerSocket();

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
      const failedOver = attemptAutoFailover(activeSessionId, 'Koneksi tidak siap saat pemindaian');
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
    await new Promise((resolve) => {
      currentScan.resumePromiseResolve = resolve;
    });
    currentScan.resumePromiseResolve = null;

    if (currentScan.cancelRequested) {
      const currentOwner = getOwnerSocket();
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

    const currentOwner = getOwnerSocket();
    if (currentOwner) {
      currentOwner.emit('scan_status', {
        status: 'resumed',
        message: `Dilanjutkan dari nomor ${currentScan.numbers[currentScan.index] || '-'}.`,
        type: currentScan.type,
      });
    }
  }

  if (currentScan.index >= currentScan.numbers.length) {
    const doneOwner = getOwnerSocket();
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
  let lookup;
  try {
    lookup = await lookupWhatsAppNumber(originalNumber);
  } catch (lookupErr) {
    const errMsg = lookupErr && lookupErr.message ? lookupErr.message : String(lookupErr || '');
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
      profilePicUrl: null,
      debugInfo: `Error pemeriksaan: ${errMsg}`,
      isError: true,
      rawError: errMsg,
    };
  }

  const emitSelfHealNotice = (type, title, message, extra = {}) => {
    const target = getOwnerSocket();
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
        : `Error pemeriksaan pada ${originalNumber} (${String(effectiveErrorText).slice(0, 60)}). Memperbaiki otomatis & mengulang (${attempt}/3)...`,
    );

    if (client && isClientReady && !isPupPageDetached(client)) {
      try {
        const repair = await inspectAndRepairPage(client, 4000);
        if (repair && (repair.repairedNow || (repair.pageAlive && repair.hasBridge && repair.hasWidFactory))) {
          await waitForPageInjection(2500);
          resumeScanAfterFailover(
            attempt === 1 ? 900 : 1500,
            `Perbaikan otomatis selesai! Mengulang nomor ${originalNumber} (${attempt}/3)...`,
          );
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
        (sid) => sid !== activeSessionId && Boolean(sessionRuntimes.get(sid) && sessionRuntimes.get(sid).isReady),
      );
      const canCrashRecover =
        hasStandbyReady ||
        !activeRt ||
        Date.now() - (activeRt.lastInjectionCrashAt || 0) > 90000;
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
        const failedOver = attemptAutoFailover(activeSessionId, 'Terputus saat lookup nomor');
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
  const activeOwner = getOwnerSocket();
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
    runScanStep().catch((err) => {
      const msg = err && err.message ? err.message : String(err || '');
      if (isTransientPuppeteerError(err)) {
        pauseScanForFailover(`Gangguan browser saat memindai (${msg.slice(0, 80)}). Memulihkan otomatis...`);
        handleTransientPuppeteerCrash('runScanStep.loop', err);
        return;
      }
      console.error('Kesalahan tak terduga pada loop pemindaian:', msg);
      const errOwner = getOwnerSocket();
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

// Endpoint status / QR / Sesi
app.get('/api/health', (_req, res) => {
  res.json({
    ok: true,
    engineAvailable: true,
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
  });
});

const npmUpdateState = {
  running: false,
  status: 'idle',
  message: '',
  output: '',
  startedAt: null,
  finishedAt: null,
  exitCode: null,
};

const MAX_NPM_OUTPUT_CHARS = 6000;
const NPM_UPDATE_TIMEOUT_MS = 300000;

function emitNpmUpdateStatus() {
  io.emit('npm_update_status', { ...npmUpdateState });
}

function appendNpmOutput(chunk) {
  const text = String(chunk || '');
  if (!text) return;
  npmUpdateState.output = (npmUpdateState.output + text).slice(-MAX_NPM_OUTPUT_CHARS);
}

function isSameOriginRequest(req) {
  const origin = req.headers.origin;
  if (!origin || typeof origin !== 'string') return true;
  const hostHeader = String(req.headers['x-forwarded-host'] || req.headers.host || '').split(',')[0].trim();
  if (!hostHeader) return true;
  try {
    return new URL(origin).host === hostHeader;
  } catch {
    return false;
  }
}

app.get('/api/system/npm-update/status', (_req, res) => {
  res.json({ ok: true, ...npmUpdateState, engineAvailable: true, missingPackages: [] });
});

app.post('/api/system/setup-and-start', (req, res) => {
  if (!isSameOriginRequest(req)) {
    return res.status(403).json({
      ok: false,
      status: 'error',
      message: 'Permintaan lintas domain tidak diizinkan.',
    });
  }
  if (npmUpdateState.running) {
    return res.status(409).json({
      ok: false,
      ...npmUpdateState,
      message: 'Proses maintenance server sedang berjalan...',
    });
  }
  npmUpdateState.running = true;
  npmUpdateState.task = 'setup';
  npmUpdateState.status = 'running';
  npmUpdateState.message = 'Menjalankan npm install && npm start (standalone)...';
  npmUpdateState.output = '$ npm install && npm start\n';
  npmUpdateState.startedAt = Date.now();
  npmUpdateState.finishedAt = null;
  npmUpdateState.exitCode = null;
  emitNpmUpdateStatus();
  let settled = false;
  const finalize = (status, exitCode, message, shouldRestart = false) => {
    if (settled) return;
    settled = true;
    npmUpdateState.running = false;
    npmUpdateState.status = status;
    npmUpdateState.exitCode = exitCode;
    npmUpdateState.finishedAt = Date.now();
    npmUpdateState.message = message;
    emitNpmUpdateStatus();
    res.json({ ok: status === 'done', restarting: shouldRestart, ...npmUpdateState });
    if (shouldRestart) {
      setTimeout(() => {
        try { server.close(() => {}); } catch {}
        setTimeout(() => {
          try {
            const child = spawn(process.execPath, ['server.js'], { cwd: __dirname, detached: true, stdio: 'inherit' });
            child.unref();
          } finally {
            process.exit(0);
          }
        }, 650);
      }, 900);
    }
  };
  try {
    const child =
      process.platform === 'win32'
        ? spawn('npm install', [], { cwd: __dirname, shell: true, stdio: ['ignore', 'pipe', 'pipe'] })
        : spawn('npm', ['install'], { cwd: __dirname, shell: false, stdio: ['ignore', 'pipe', 'pipe'] });
    child.stdout.on('data', (c) => { process.stdout.write(String(c)); appendNpmOutput(c); emitNpmUpdateStatus(); });
    child.stderr.on('data', (c) => { process.stderr.write(String(c)); appendNpmOutput(c); emitNpmUpdateStatus(); });
    child.on('error', (err) => finalize('error', null, `Gagal menjalankan setup: ${err.message}`));
    child.on('close', (code) => {
      if (code === 0) finalize('done', 0, 'Setup standalone selesai! Server restart otomatis...', true);
      else finalize('error', code, `Setup gagal (kode ${code ?? 'unknown'}).`);
    });
  } catch (err) {
    finalize('error', null, `Gagal menjalankan setup: ${err.message}`);
  }
});

app.post('/api/system/install-legacy', (req, res) => {
  if (!isSameOriginRequest(req)) {
    return res.status(403).json({
      ok: false,
      status: 'error',
      message: 'Permintaan lintas domain tidak diizinkan.',
    });
  }
  if (npmUpdateState.running) {
    return res.status(409).json({
      ok: false,
      ...npmUpdateState,
      message: 'Proses maintenance server sedang berjalan...',
    });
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
  let settled = false;
  const finalize = (status, exitCode, message) => {
    if (settled) return;
    settled = true;
    npmUpdateState.running = false;
    npmUpdateState.status = status;
    npmUpdateState.exitCode = exitCode;
    npmUpdateState.finishedAt = Date.now();
    npmUpdateState.message = message;
    emitNpmUpdateStatus();
    res.json({ ok: status === 'done', ...npmUpdateState });
  };
  try {
    const child =
      process.platform === 'win32'
        ? spawn(cmdLabel, [], { cwd: __dirname, shell: true, stdio: ['ignore', 'pipe', 'pipe'] })
        : spawn('npm', args, { cwd: __dirname, shell: false, stdio: ['ignore', 'pipe', 'pipe'] });
    child.stdout.on('data', (c) => { process.stdout.write(String(c)); appendNpmOutput(c); emitNpmUpdateStatus(); });
    child.stderr.on('data', (c) => { process.stderr.write(String(c)); appendNpmOutput(c); emitNpmUpdateStatus(); });
    child.on('error', (err) => finalize('error', null, `Gagal menjalankan install: ${err.message}`));
    child.on('close', (code) => {
      if (code === 0) finalize('done', 0, 'Modul whatsapp-web.js & qrcode-terminal sudah terpasang.');
      else finalize('error', code, `${cmdLabel} gagal (kode ${code ?? 'unknown'}).`);
    });
  } catch (err) {
    finalize('error', null, `Gagal menjalankan install: ${err.message}`);
  }
});

app.post('/api/system/npm-update', (req, res) => {
  if (!isSameOriginRequest(req)) {
    return res.status(403).json({
      ok: false,
      status: 'error',
      message: 'Permintaan lintas domain tidak diizinkan.',
    });
  }
  if (npmUpdateState.running) {
    return res.status(409).json({
      ok: false,
      ...npmUpdateState,
      message: 'Proses npm update sedang berjalan...',
    });
  }

  npmUpdateState.running = true;
  npmUpdateState.status = 'running';
  npmUpdateState.message = 'Sedang mengupdate packet...';
  npmUpdateState.output = '$ npm update\n';
  npmUpdateState.startedAt = Date.now();
  npmUpdateState.finishedAt = null;
  npmUpdateState.exitCode = null;
  emitNpmUpdateStatus();
  console.log('\n[NPM UPDATE] Menjalankan: npm update');

  let settled = false;
  let timeoutHandle = null;
  let activeChild = null;

  const finalize = (status, exitCode, message) => {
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
      ...npmUpdateState,
    });
  };

  const isStandalonePkgHealthy = (pkgName) => {
    try {
      const pkgDir = path.join(__dirname, 'node_modules', pkgName);
      const pkgJsonPath = path.join(pkgDir, 'package.json');
      if (!fs.existsSync(pkgJsonPath)) return false;
      const raw = JSON.parse(fs.readFileSync(pkgJsonPath, 'utf8'));
      if (raw && typeof raw.main === 'string' && raw.main.trim()) {
        const mainPath = path.resolve(pkgDir, raw.main.trim());
        if (!fs.existsSync(mainPath) && !fs.existsSync(`${mainPath}.js`) && !fs.existsSync(path.join(mainPath, 'index.js'))) {
          return false;
        }
      }
      return true;
    } catch {
      return false;
    }
  };

  const getNpmEnv = () => {
    const env = { ...process.env };
    if (findLocalBrowserExecutableCached()) {
      env.PUPPETEER_SKIP_DOWNLOAD = 'true';
    }
    return env;
  };

  const spawnNpm = (args) => {
    const cmdLabel = `npm ${args.join(' ')}`;
    return process.platform === 'win32'
      ? spawn(cmdLabel, [], {
          cwd: __dirname,
          shell: true,
          env: getNpmEnv(),
          stdio: ['ignore', 'pipe', 'pipe'],
        })
      : spawn('npm', args, {
          cwd: __dirname,
          shell: false,
          env: getNpmEnv(),
          stdio: ['ignore', 'pipe', 'pipe'],
        });
  };

  const verifyAndRestoreEngine = (legacyPeerDeps) => {
    if (settled) return;
    const missing = [];
    if (!isStandalonePkgHealthy('whatsapp-web.js')) missing.push('whatsapp-web.js');
    if (!isStandalonePkgHealthy('qrcode-terminal')) missing.push('qrcode-terminal');

    if (missing.length === 0) {
      appendNpmOutput('\n[SELESAI] Semua paket & modul WhatsApp berhasil diperbarui tanpa ada yang hilang.\n');
      finalize(
        'done',
        0,
        legacyPeerDeps
          ? 'Semua paket berhasil diperbarui (legacy peer deps) & modul WhatsApp tetap utuh.'
          : 'Semua paket berhasil diperbarui & modul WhatsApp tetap utuh.',
      );
      return;
    }

    const restoreArgs = ['install', '--legacy-peer-deps', ...missing];
    const restoreCmd = `npm ${restoreArgs.join(' ')}`;
    appendNpmOutput(`\n[AUTO-FIX] Memulihkan paket yang hilang (disimpan di package.json):\n$ ${restoreCmd}\n`);
    npmUpdateState.message = `Memulihkan ${missing.join(', ')}...`;
    emitNpmUpdateStatus();
    try {
      const restoreChild = spawnNpm(restoreArgs);
      activeChild = restoreChild;
      if (restoreChild.stdout) {
        restoreChild.stdout.on('data', (c) => { process.stdout.write(String(c)); appendNpmOutput(c); emitNpmUpdateStatus(); });
      }
      if (restoreChild.stderr) {
        restoreChild.stderr.on('data', (c) => { process.stderr.write(String(c)); appendNpmOutput(c); emitNpmUpdateStatus(); });
      }
      restoreChild.on('error', (err) => {
        finalize('error', null, `Gagal memulihkan ${missing.join(', ')}: ${err && err.message ? err.message : err}`);
      });
      restoreChild.on('close', (eCode) => {
        if (settled) return;
        const allOk = missing.every((pkg) => isStandalonePkgHealthy(pkg));
        if (eCode === 0 && allOk) {
          appendNpmOutput('\n[SELESAI] Semua paket berhasil diperbarui & modul WhatsApp tetap utuh.\n');
          finalize('done', 0, 'Semua paket berhasil diperbarui & modul WhatsApp tetap utuh.');
        } else {
          appendNpmOutput(`\n[GAGAL] Gagal memulihkan ${missing.join(', ')} (kode ${eCode ?? 'unknown'}).\n`);
          finalize('error', eCode, `Gagal memulihkan ${missing.join(', ')}. Jalankan: npm install --legacy-peer-deps`);
        }
      });
    } catch (err) {
      finalize('error', null, `Gagal memulihkan ${missing.join(', ')}: ${err && err.message ? err.message : err}`);
    }
  };

  const runNpmAttempt = (legacyPeerDeps) => {
    if (settled) return;
    const args = legacyPeerDeps ? ['update', '--legacy-peer-deps'] : ['update'];
    const cmdLabel = `npm ${args.join(' ')}`;
    let attemptOutput = '';
    if (legacyPeerDeps) {
      const notice = '\n[AUTO-FIX] Konflik peer dependency (ERESOLVE) terdeteksi. Menjalankan ulang otomatis:\n$ npm update --legacy-peer-deps\n';
      appendNpmOutput(notice);
      console.log('[NPM UPDATE] Konflik ERESOLVE terdeteksi. Menjalankan ulang: npm update --legacy-peer-deps');
      npmUpdateState.message = 'Mengatasi konflik dependensi... Sedang mengupdate packet...';
      emitNpmUpdateStatus();
    }

    try {
      const child = spawnNpm(args);
      activeChild = child;

      if (child.stdout) {
        child.stdout.on('data', (chunk) => {
          const text = String(chunk || '');
          attemptOutput += text;
          process.stdout.write(text);
          appendNpmOutput(text);
          emitNpmUpdateStatus();
        });
      }

      if (child.stderr) {
        child.stderr.on('data', (chunk) => {
          const text = String(chunk || '');
          attemptOutput += text;
          process.stderr.write(text);
          appendNpmOutput(text);
          emitNpmUpdateStatus();
        });
      }

      child.on('error', (err) => {
        const errMsg = err && err.message ? err.message : String(err);
        appendNpmOutput(`\n[ERROR] ${errMsg}\n`);
        finalize('error', null, `Gagal menjalankan npm update: ${errMsg}`);
      });

      child.on('close', (code) => {
        if (settled) return;
        if (code === 0) {
          verifyAndRestoreEngine(legacyPeerDeps);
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
      const errMsg = err && err.message ? err.message : String(err);
      appendNpmOutput(`\n[ERROR] ${errMsg}\n`);
      finalize('error', null, `Gagal menjalankan npm update: ${errMsg}`);
    }
  };

  timeoutHandle = setTimeout(() => {
    try {
      if (activeChild) activeChild.kill('SIGTERM');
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
    return res.status(403).json({
      ok: false,
      status: 'error',
      message: 'Permintaan lintas domain tidak diizinkan.',
    });
  }
  if (npmUpdateState.running) {
    return res.status(409).json({
      ok: false,
      ...npmUpdateState,
      message: 'Proses maintenance server sedang berjalan...',
    });
  }

  let buildCwd = '';
  for (const candidateDir of [__dirname, path.resolve(__dirname, '..')]) {
    try {
      const pkgPath = path.join(candidateDir, 'package.json');
      if (fs.existsSync(pkgPath)) {
        const pkg = JSON.parse(fs.readFileSync(pkgPath, 'utf-8'));
        if (pkg && pkg.scripts && pkg.scripts.build) {
          buildCwd = candidateDir;
          break;
        }
      }
    } catch {
      // ignore
    }
  }
  if (!buildCwd) {
    return res.status(400).json({
      ok: false,
      ...npmUpdateState,
      task: 'build',
      status: 'error',
      message: 'Script "build" tidak ditemukan di package.json proyek.',
    });
  }

  npmUpdateState.running = true;
  npmUpdateState.task = 'build';
  npmUpdateState.status = 'running';
  npmUpdateState.message = 'Menjalankan npm run build...';
  npmUpdateState.output = `$ npm run build${buildCwd !== __dirname ? ` (cwd: ${path.basename(buildCwd) || 'root'})` : ''}\n`;
  npmUpdateState.startedAt = Date.now();
  npmUpdateState.finishedAt = null;
  npmUpdateState.exitCode = null;
  emitNpmUpdateStatus();
  console.log(`\n[NPM BUILD] Menjalankan: npm run build di ${buildCwd}`);

  let settled = false;
  let timeoutHandle = null;
  let activeChild = null;

  const finalize = (status, exitCode, message) => {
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
      ...npmUpdateState,
    });
  };

  try {
    const isWin = process.platform === 'win32';
    const child = spawn(isWin ? 'npm.cmd' : 'npm', ['run', 'build'], {
      cwd: buildCwd,
      shell: isWin,
      windowsHide: true,
      env: process.env,
    });
    activeChild = child;

    if (child.stdout) {
      child.stdout.on('data', (chunk) => {
        const text = String(chunk || '');
        process.stdout.write(text);
        appendNpmOutput(text);
        emitNpmUpdateStatus();
      });
    }
    if (child.stderr) {
      child.stderr.on('data', (chunk) => {
        const text = String(chunk || '');
        process.stderr.write(text);
        appendNpmOutput(text);
        emitNpmUpdateStatus();
      });
    }
    child.on('error', (err) => {
      const errMsg = err && err.message ? err.message : String(err);
      appendNpmOutput(`\n[ERROR] ${errMsg}\n`);
      finalize('error', null, `Gagal menjalankan npm run build: ${errMsg}`);
    });
    child.on('close', (code) => {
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
    const errMsg = err && err.message ? err.message : String(err);
    appendNpmOutput(`\n[ERROR] ${errMsg}\n`);
    finalize('error', null, `Gagal menjalankan npm run build: ${errMsg}`);
  }

  timeoutHandle = setTimeout(() => {
    try {
      if (activeChild) activeChild.kill('SIGTERM');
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

function canRunBinary(bin, args = ['--version']) {
  try {
    execFileSync(bin, args, { stdio: 'ignore', timeout: 5000 });
    return true;
  } catch {
    return false;
  }
}

function resolveGitBinary() {
  if (canRunBinary('git', ['--version'])) return 'git';
  const candidates =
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

function copyUpdatedRepoFiles(srcDir, destDir, relBase = '') {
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
          // ignore
        }
      }
      copied += 1;
    }
  }
  return copied;
}

async function downloadGithubArchiveFile(initialUrl, destFile) {
  let currentUrl = initialUrl;
  for (let redirects = 0; redirects < 6; redirects += 1) {
    const parsed = new URL(currentUrl);
    if (parsed.protocol !== 'https:' || !GITHUB_ALLOWED_ARCHIVE_HOSTS.has(parsed.hostname.toLowerCase())) {
      throw new Error(`URL unduhan tidak diizinkan: ${parsed.origin}`);
    }
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 90000);
    let resp;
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

function findExtractedRepoRoot(extractDir) {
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
    return res.status(403).json({
      ok: false,
      status: 'error',
      message: 'Permintaan lintas domain tidak diizinkan.',
    });
  }
  if (npmUpdateState.running) {
    return res.status(409).json({
      ok: false,
      ...npmUpdateState,
      message: 'Proses maintenance server sedang berjalan...',
    });
  }

  const rootDir = fs.existsSync(path.join(__dirname, '..', 'package.json')) ? path.resolve(__dirname, '..') : __dirname;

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
  let activeChild = null;
  const finalize = (status, exitCode, message) => {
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
    res.json({ ok: status === 'done', ...npmUpdateState });
  };

  const timeoutHandle = setTimeout(() => {
    try {
      if (activeChild) activeChild.kill('SIGTERM');
    } catch {
      // ignore
    }
    appendNpmOutput('\n[TIMEOUT] Update versi dari GitHub melebihi batas waktu 5 menit.\n');
    finalize('error', null, 'Update versi dari GitHub melebihi batas waktu (5 menit).');
  }, NPM_UPDATE_TIMEOUT_MS);

  const runToolCmd = (bin, cwd, args, extraEnv = {}) =>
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
        if (child.stdout) {
          child.stdout.on('data', (chunk) => {
            const text = String(chunk || '');
            stdout += text;
            appendNpmOutput(text);
            emitNpmUpdateStatus();
          });
        }
        if (child.stderr) {
          child.stderr.on('data', (chunk) => {
            const text = String(chunk || '');
            stderr += text;
            appendNpmOutput(text);
            emitNpmUpdateStatus();
          });
        }
        child.on('error', (err) => {
          activeChild = null;
          reject(err);
        });
        child.on('close', (code) => {
          activeChild = null;
          resolve({ code: code ?? 1, stdout, stderr });
        });
      } catch (err) {
        reject(err);
      }
    });

  const installGitForCurrentOs = async () => {
    const platform = process.platform;
    appendNpmOutput(`[INFO] Git belum terdeteksi di sistem (${platform}). Mencoba memasang Git otomatis...\n`);
    emitNpmUpdateStatus();

    try {
      if (platform === 'win32') {
        if (canRunBinary('winget', ['--version'])) {
          appendNpmOutput('[INFO] Menjalankan instalasi Git via winget...\n');
          await runToolCmd('winget', rootDir, [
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
          await runToolCmd('choco', rootDir, ['install', 'git', '-y']).catch(() => ({ code: 1, stdout: '', stderr: '' }));
          const found = resolveGitBinary();
          if (found) return found;
        }
        if (canRunBinary('scoop', ['--version'])) {
          appendNpmOutput('[INFO] Menjalankan instalasi Git via Scoop...\n');
          await runToolCmd('scoop', rootDir, ['install', 'git']).catch(() => ({ code: 1, stdout: '', stderr: '' }));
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
          await runToolCmd(brewBin, rootDir, ['install', 'git'], { HOMEBREW_NO_AUTO_UPDATE: '1' }).catch(() => ({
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
        const runPkg = (cmd, args, env = {}) =>
          isRoot ? runToolCmd(cmd, rootDir, args, env) : runToolCmd('sudo', rootDir, ['-n', cmd, ...args], env);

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
      const msg = err && err.message ? err.message : String(err);
      appendNpmOutput(`[INFO] Instalasi Git otomatis belum berhasil: ${msg}\n`);
    }
    return null;
  };

  const downloadAndApplyGithubArchive = async (tempDir) => {
    const extractDir = path.join(tempDir, 'extracted');
    fs.mkdirSync(extractDir, { recursive: true });
    const branches = ['main', 'master'];
    let lastErr = null;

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
        const copied = copyUpdatedRepoFiles(repoRoot, rootDir);
        return { copied, branch };
      } catch (err) {
        lastErr = err instanceof Error ? err : new Error(String(err));
        appendNpmOutput(`[INFO] Percobaan branch "${branch}" belum berhasil: ${lastErr.message}\n`);
      }
    }
    throw lastErr || new Error('Gagal mengunduh arsip dari GitHub.');
  };

  (async () => {
    const hasGitDir = fs.existsSync(path.join(rootDir, '.git'));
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

      const runGitCmd = (cwd, args) => runToolCmd(gitBin, cwd, args);

      if (hasGitDir) {
        appendNpmOutput('[INFO] Repositori Git terdeteksi. Memeriksa pembaruan terbaru...\n');
        emitNpmUpdateStatus();
        const remoteCheck = await runGitCmd(rootDir, ['remote', 'get-url', 'origin']).catch(() => ({ code: 1, stdout: '', stderr: '' }));
        if (remoteCheck.code !== 0) {
          await runGitCmd(rootDir, ['remote', 'add', 'origin', GITHUB_REPO_URL]);
        } else if (!remoteCheck.stdout.trim().includes('donny2806/Whatsapp-tool')) {
          await runGitCmd(rootDir, ['remote', 'set-url', 'origin', GITHUB_REPO_URL]);
        }
        const fetchRes = await runGitCmd(rootDir, ['fetch', 'origin', '--prune']).catch((err) => ({
          code: 1,
          stdout: '',
          stderr: err && err.message ? err.message : String(err),
        }));
        if (fetchRes.code !== 0) {
          appendNpmOutput('\n[INFO] git fetch gagal. Mencoba fallback arsip HTTPS GitHub...\n');
          const { copied, branch } = await downloadAndApplyGithubArchive(tempDir);
          appendNpmOutput(`\n[OK] ${copied} file proyek berhasil diperbarui dari arsip GitHub (${branch}).\n`);
          finalize('done', 0, `Berhasil memperbarui ${copied} file dari GitHub (${branch}).`);
          return;
        }
        let targetBranch = 'main';
        const mainCheck = await runGitCmd(rootDir, ['rev-parse', '--verify', 'origin/main']);
        if (mainCheck.code !== 0) {
          const masterCheck = await runGitCmd(rootDir, ['rev-parse', '--verify', 'origin/master']);
          if (masterCheck.code === 0) targetBranch = 'master';
        }
        const pullRes = await runGitCmd(rootDir, ['pull', '--ff-only', 'origin', targetBranch]);
        if (pullRes.code !== 0) {
          appendNpmOutput('\n[INFO] Ada perubahan lokal. Mencoba unduh bersih tanpa menyentuh file sesi/.env...\n');
          const cloneRes = await runGitCmd(tempDir, ['clone', '--depth', '1', GITHUB_REPO_URL, 'repo']);
          if (cloneRes.code !== 0) {
            const { copied, branch } = await downloadAndApplyGithubArchive(tempDir);
            appendNpmOutput(`\n[OK] ${copied} file terbaru berhasil disalin dari arsip GitHub (${branch}).\n`);
            finalize('done', 0, `Berhasil memperbarui ${copied} file dari GitHub (${branch}).`);
            return;
          }
          const copied = copyUpdatedRepoFiles(path.join(tempDir, 'repo'), rootDir);
          appendNpmOutput(`\n[OK] ${copied} file terbaru berhasil disalin (file sesi & .env tetap aman).\n`);
        }
        const logRes = await runGitCmd(rootDir, ['log', '-1', '--oneline']).catch(() => ({ code: 1, stdout: '', stderr: '' }));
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
      appendNpmOutput('[INFO] Folder bukan repositori .git. Mengunduh versi terbaru dari GitHub...\n');
      emitNpmUpdateStatus();
      const cloneRes = await runGitCmd(tempDir, ['clone', '--depth', '1', GITHUB_REPO_URL, 'repo']).catch((err) => ({
        code: 1,
        stdout: '',
        stderr: err && err.message ? err.message : String(err),
      }));
      if (cloneRes.code !== 0) {
        appendNpmOutput('\n[INFO] git clone gagal. Mencoba fallback arsip HTTPS GitHub...\n');
        const { copied, branch } = await downloadAndApplyGithubArchive(tempDir);
        appendNpmOutput(`\n[OK] ${copied} file proyek berhasil diperbarui dari arsip GitHub (${branch}).\n`);
        finalize('done', 0, `Berhasil memperbarui ${copied} file dari GitHub (${branch}).`);
        return;
      }
      const repoDir = path.join(tempDir, 'repo');
      const copied = copyUpdatedRepoFiles(repoDir, rootDir);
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
      const msg = err && err.message ? err.message : String(err);
      appendNpmOutput(`\n[ERROR] ${msg}\n`);
      finalize('error', null, `Gagal memperbarui dari GitHub: ${msg}`);
    } finally {
      try {
        fs.rmSync(tempDir, { recursive: true, force: true });
      } catch {
        // ignore
      }
    }
  })();
});

app.get('/og-wantap.jpg', (_req, res) => {
  const candidates = [
    path.join(__dirname, '..', 'public', 'og-wantap.jpg'),
    path.join(__dirname, '..', 'docs', 'banner.jpg'),
  ];
  for (const p of candidates) {
    if (fs.existsSync(p)) return res.sendFile(p);
  }
  return res.status(404).end();
});

app.get('/api/sessions', (_req, res) => {
  res.json(getSessionsPayload());
});

app.get('/api/sessions/ping', async (_req, res) => {
  await measureAllSessionsLatency(true);
  res.json(getSessionsPayload());
});

// SSRF-safe Link Preview Endpoint
const linkPreviewCache = new Map();

function isPrivateOrReservedIpv4(ip) {
  const parts = ip.split('.').map((n) => Number.parseInt(n, 10));
  if (parts.length !== 4 || parts.some((n) => !Number.isFinite(n) || n < 0 || n > 255)) return true;
  const [a, b] = parts;
  if (a === 0 || a === 10 || a === 127) return true;
  if (a === 169 && b === 254) return true;
  if (a === 172 && b >= 16 && b <= 31) return true;
  if (a === 192 && b === 168) return true;
  if (a === 100 && b >= 64 && b <= 127) return true;
  if (a >= 224) return true;
  return false;
}

function isPrivateOrReservedIp(rawIp) {
  const ip = String(rawIp || '').trim().toLowerCase();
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

async function validateSafeExternalUrl(rawUrl) {
  if (!rawUrl || rawUrl.length > 1500) throw new Error('URL tidak valid.');
  const parsed = new URL(rawUrl);
  if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
    throw new Error('Hanya protokol HTTP/HTTPS yang didukung.');
  }
  if (parsed.username || parsed.password) {
    throw new Error('URL dengan kredensial tidak diizinkan.');
  }
  const host = parsed.hostname.trim().toLowerCase();
  if (!host || host === 'localhost' || host.endsWith('.localhost') || host.endsWith('.local') || host.endsWith('.internal')) {
    throw new Error('Host lokal atau internal tidak diizinkan.');
  }
  if (net.isIP(host) !== 0) {
    if (isPrivateOrReservedIp(host)) throw new Error('Alamat IP lokal atau privat tidak diizinkan.');
    return parsed;
  }
  const resolved = await dns.promises.lookup(host, { all: true });
  if (!Array.isArray(resolved) || resolved.length === 0) throw new Error('Domain tidak ditemukan.');
  for (const addr of resolved) {
    if (isPrivateOrReservedIp(addr.address)) {
      throw new Error('Domain mengarah ke alamat IP internal yang tidak diizinkan.');
    }
  }
  return parsed;
}

function decodeHtmlEntities(input) {
  return String(input || '')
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

function extractHtmlMetaContent(html, keys) {
  const metaTags = html.match(/<meta\b[^>]*>/gi) || [];
  for (const key of keys) {
    const target = key.toLowerCase();
    for (const tag of metaTags) {
      const attrMatch = tag.match(/\b(?:property|name)\s*=\s*["']([^"']+)["']/i);
      if (!attrMatch || attrMatch[1].trim().toLowerCase() !== target) continue;
      const contentMatch = tag.match(/\bcontent\s*=\s*(?:"([^"]*)"|'([^']*)')/i);
      const val = contentMatch ? (contentMatch[1] ?? contentMatch[2] ?? '') : '';
      if (val.trim()) return decodeHtmlEntities(val).slice(0, 320);
    }
  }
  return null;
}

app.get('/api/link-preview', async (req, res) => {
  const rawUrl = typeof req.query.url === 'string' ? req.query.url.trim() : '';
  let validatedUrl;
  try {
    validatedUrl = await validateSafeExternalUrl(rawUrl);
  } catch (err) {
    res.status(400).json({ ok: false, error: err && err.message ? err.message : 'URL tidak valid.' });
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
    let finalResponse = null;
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
        if (!location || hop === 3) throw new Error('Terlalu banyak pengalihan URL.');
        currentUrl = await validateSafeExternalUrl(new URL(location, currentUrl).href);
        continue;
      }
      finalResponse = resp;
      break;
    }
    if (!finalResponse || !finalResponse.ok) throw new Error(`HTTP ${(finalResponse && finalResponse.status) || 502}`);

    const contentType = String(finalResponse.headers.get('content-type') || '').toLowerCase();
    let title = null;
    let description = null;
    let imageUrl = null;
    let siteName = null;

    if (contentType.includes('text/html') || contentType.includes('application/xhtml+xml')) {
      const reader = finalResponse.body && typeof finalResponse.body.getReader === 'function' ? finalResponse.body.getReader() : null;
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
          return m && m[1] ? decodeHtmlEntities(m[1]).slice(0, 200) : null;
        })();
      description = extractHtmlMetaContent(rawHtml, ['og:description', 'twitter:description', 'description']);
      siteName = extractHtmlMetaContent(rawHtml, ['og:site_name', 'application-name']);
      const rawImage = extractHtmlMetaContent(rawHtml, ['og:image', 'og:image:url', 'twitter:image']);
      if (rawImage) {
        try {
          const resolvedImg = new URL(rawImage, currentUrl);
          if (resolvedImg.protocol === 'http:' || resolvedImg.protocol === 'https:') imageUrl = resolvedImg.href;
        } catch {
          imageUrl = null;
        }
      }
    }

    const payload = {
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
  } catch (err) {
    res.json({
      ok: false,
      url: validatedUrl.href,
      domain: validatedUrl.hostname.replace(/^www\./i, ''),
      title: validatedUrl.hostname.replace(/^www\./i, ''),
      description: null,
      imageUrl: null,
      siteName: null,
      error: err && err.message ? err.message : 'Gagal mengambil pratinjau tautan.',
    });
  }
});

// Real OS Hardware (CPU, RAM, VGA/GPU, Local Network) & Multi-Session Bandwidth Monitor
function readCpuTotals() {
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

let prevCpuTick = readCpuTotals();
let lastCpuUsagePct = 0;
let prevLocalNetSample = null;
let cachedGpuAdapterName = null;
let cachedGpuAdapterVramMb = null;
let gpuStaticCheckedAt = 0;
const systemMetricsHistory = [];
let latestSystemMetricsPayload = null;
let metricsCollectPending = false;

function execCommandText(cmd, args, timeoutMs = 2000) {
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

async function readGpuInfo() {
  const nvOut = await execCommandText('nvidia-smi', [
    '--query-gpu=name,utilization.gpu,memory.used,memory.total',
    '--format=csv,noheader,nounits',
  ]);
  if (nvOut) {
    const cols = (nvOut.split(/\r?\n/)[0] || '').split(',').map((s) => s.trim());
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

  if (process.platform === 'linux') {
    try {
      const drmCards = fs.existsSync('/sys/class/drm')
        ? fs.readdirSync('/sys/class/drm').filter((d) => /^card\d+$/.test(d))
        : [];
      for (const card of drmCards) {
        const busyPath = `/sys/class/drm/${card}/device/gpu_busy_percent`;
        if (fs.existsSync(busyPath)) {
          const pct = Number.parseFloat(fs.readFileSync(busyPath, 'utf8').trim());
          let vramUsedMb = null;
          let vramTotalMb = null;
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
            if (lspci) cachedGpuAdapterName = lspci.replace(/^[^:]+:\s*(?:VGA compatible controller|3D controller|Display controller):\s*/i, '').trim();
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
      // ignore
    }
  }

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
        if (m && m[1]) cachedGpuAdapterName = m[1].trim();
        const vm = sp.match(/VRAM(?:\s*\([^)]+\))?:\s*(\d+)\s*(MB|GB)/i);
        if (vm) {
          const val = Number.parseInt(vm[1], 10);
          cachedGpuAdapterVramMb = vm[2].toUpperCase() === 'GB' ? val * 1024 : val;
        }
      }
    } else {
      const lspci = await execCommandText('sh', ['-c', 'lspci | grep -iE "vga|3d|display" | head -n 1']);
      if (lspci) cachedGpuAdapterName = lspci.replace(/^[^:]+:\s*(?:VGA compatible controller|3D controller|Display controller):\s*/i, '').trim();
    }
    if (!cachedGpuAdapterName) cachedGpuAdapterName = 'Virtual / Headless Display Adapter';
  }

  return {
    name: cachedGpuAdapterName,
    utilizationPct: null,
    vramUsedMb: null,
    vramTotalMb: cachedGpuAdapterVramMb,
    supportedLiveUsage: false,
  };
}

async function readLocalNetworkBytes() {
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
        return { rxBytes: Number.isFinite(r) ? r : 0, txBytes: Number.isFinite(t) ? t : 0 };
      }
    }
    return { rxBytes: 0, txBytes: 0 };
  }
  if (process.platform === 'darwin') {
    const out = await execCommandText('netstat', ['-ib']);
    if (out) {
      let rxBytes = 0;
      let txBytes = 0;
      const seen = new Set();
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

function getActiveLocalInterfaces() {
  const ifaces = os.networkInterfaces();
  const list = [];
  for (const [name, entries] of Object.entries(ifaces)) {
    if (!entries) continue;
    for (const e of entries) {
      if (e.family === 'IPv4' && !e.internal) list.push({ name, address: e.address });
    }
  }
  return list;
}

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
      const rt = sessionRuntimes.get(sid);
      const meta = sessionMetaMap.get(sid);
      const pCfg = sanitizeProxyConfig(meta && meta.proxyConfig);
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
        publicIp: rt.ipInfo ? rt.ipInfo.publicIp : null,
        countryCode: rt.ipInfo ? rt.ipInfo.countryCode : null,
        rxBytes: rt.rxBytes,
        txBytes: rt.txBytes,
        rxBps: rt.rxBps,
        txBps: rt.txBps,
      };
    });

    systemMetricsHistory.push({
      ts: now,
      cpuPct: lastCpuUsagePct,
      ramPct,
      gpuPct: gpuInfo.utilizationPct,
      localRxBps,
      localTxBps,
      waRxBps: totalWaRxBps,
      waTxBps: totalWaTxBps,
    });
    if (systemMetricsHistory.length > 60) systemMetricsHistory.shift();

    latestSystemMetricsPayload = {
      ts: now,
      platform: process.platform,
      cpu: {
        usagePct: lastCpuUsagePct,
        cores: cpus.length,
        model: (cpus[0] && cpus[0].model) || 'CPU',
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
  const targetSessionId = isValidSessionId(rawSession) ? rawSession : activeSessionId;
  const result = await fetchSavedPhoneContacts(targetSessionId);
  if (!result.ok) {
    res.status(400).json(result);
    return;
  }
  if (req.query.format === 'txt') {
    res.setHeader('Content-Type', 'text/plain; charset=utf-8');
    res.setHeader('Content-Disposition', `attachment; filename="kontak-whatsapp-${targetSessionId}.txt"`);
    res.send(result.txtContent);
    return;
  }
  res.json(result);
});

app.get('/external-auth', (_req, res) => {
  res.sendFile(path.join(__dirname, 'external-auth.html'));
});

app.get('/get-qr', (_req, res) => {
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

// Endpoint pemeriksaan massal dari file .txt
app.post('/check-whatsapp-numbers', (req, res) => {
  const body = req.body || {};
  const { numbers, socketId } = body;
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
  if (currentScan.isActive) {
    const owner = getOwnerSocket();
    const isStaleFailover = currentScan.waitingForFailover && Date.now() - currentScan.failoverSince > 15000;
    if (!owner || isStaleFailover) {
      resetScanState();
    } else {
      clientSocket.emit('scan_error', {
        message: 'Pemindaian lain sedang berjalan. Harap tunggu atau batalkan terlebih dahulu.',
        type: currentScan.type,
      });
      res.status(409).json({ error: 'Pemindaian sedang berlangsung.' });
      return;
    }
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

  // FIX: Gunakan event mass_scan_started, BUKAN scan_complete
  clientSocket.emit('mass_scan_started', {
    message: `Pemindaian massal dimulai (${sanitizedList.length} nomor).`,
    total: sanitizedList.length,
    type: 'mass',
  });

  runScanStep().catch((err) => {
    console.error('Gagal memulai pemindaian massal:', err);
    clientSocket.emit('scan_error', { message: err.message, type: 'mass' });
    resetScanState();
  });

  res.json({ message: 'Pemindaian nomor WhatsApp dimulai.', total: sanitizedList.length });
});

async function repairPairingBridge(instance) {
  const page = instance && instance.pupPage;
  if (!page || isPupPageDetached(instance)) return false;
  try {
    const ok = await withTimeout(
      page.evaluate(() => {
        const w = window;
        if (!w.AuthStore || typeof w.AuthStore !== 'object') {
          w.AuthStore = {};
        }
        const authStore = w.AuthStore;
        const hasValidLinkUtils = (obj) =>
          Boolean(obj && typeof obj === 'object' && typeof obj.setPairingType === 'function');

        if (hasValidLinkUtils(authStore.PairingCodeLinkUtils)) {
          return true;
        }

        const tryReq = (name) => {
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
          const m = tryReq(modName);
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
            let wpReq = null;
            w.webpackChunkwhatsapp_web_client.push([
              [`__wantap_pair_${Date.now()}`],
              {},
              (r) => { wpReq = r; },
            ]);
            const mods = wpReq && wpReq.c ? Object.values(wpReq.c) : [];
            for (let i = 0; i < mods.length; i += 1) {
              const exp = mods[i] && mods[i].exports;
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
          const sockMod = tryReq('WAWebSocketModel');
          if (sockMod && sockMod.Socket) authStore.AppState = sockMod.Socket;
        }
        if (!authStore.Cmd) {
          const cmdMod = tryReq('WAWebCmd');
          if (cmdMod && cmdMod.Cmd) authStore.Cmd = cmdMod.Cmd;
        }
        if (!authStore.Conn) {
          const connMod = tryReq('WAWebConnModel');
          if (connMod && connMod.Conn) authStore.Conn = connMod.Conn;
        }
        if (!authStore.OfflineMessageHandler) {
          const offMod = tryReq('WAWebOfflineMsgHandler');
          if (offMod && offMod.OfflineMessageHandler) authStore.OfflineMessageHandler = offMod.OfflineMessageHandler;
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

async function requestPairingCodeViaDom(instance, cleanedDigits) {
  const page = instance && instance.pupPage;
  if (!page || isPupPageDetached(instance)) {
    throw new Error('Halaman WhatsApp Web terputus.');
  }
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
      });
      if (target) target.click();
    }),
    3500,
    'dom.clickLinkWithPhone',
  );

  let foundInput = false;
  for (let i = 0; i < 20; i += 1) {
    const ok = await page.evaluate(() => {
      const inp = document.querySelector(
        'input[aria-label*="phone" i], input[aria-label*="telepon" i], input[type="tel"], input[type="text"]',
      );
      if (!inp) return false;
      inp.focus();
      if (typeof inp.select === 'function') inp.select();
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

  await page.evaluate((digits) => {
    const inp = document.querySelector(
      'input[aria-label*="phone" i], input[aria-label*="telepon" i], input[type="tel"], input[type="text"]',
    );
    if (!inp) return;
    const proto = Object.getOwnPropertyDescriptor(window.HTMLInputElement.prototype, 'value');
    if (proto && proto.set) {
      proto.set.call(inp, '');
      inp.dispatchEvent(new Event('input', { bubbles: true }));
      proto.set.call(inp, `+${digits}`);
      inp.dispatchEvent(new Event('input', { bubbles: true }));
      inp.dispatchEvent(new Event('change', { bubbles: true }));
    }
  }, cleanedDigits);

  await new Promise((r) => setTimeout(r, 250));
  await page.evaluate(() => {
    const buttons = Array.from(document.querySelectorAll('button, [role="button"]'));
    const nextBtn = buttons.find((el) => {
      const txt = (el.textContent || '').trim().toLowerCase();
      return txt === 'next' || txt === 'lanjut' || txt === 'lanjutkan' || txt === 'continue';
    });
    if (nextBtn) nextBtn.click();
  });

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

async function requestPairingCodeForSession(sessionId, rawPhoneInput, opts = {}) {
  const targetSocket = opts.targetSocket || null;
  const forceRefresh = Boolean(opts.forceRefresh);
  const emitErr = (msg) => {
    if (targetSocket) {
      targetSocket.emit('pairing_code_error', { message: msg, sessionId });
      targetSocket.emit('session_pairing_error', { sessionId, message: msg });
    } else {
      io.emit('pairing_code_error', { message: msg, sessionId });
      io.emit('session_pairing_error', { sessionId, message: msg });
    }
  };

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
      } catch (pairApiErr) {
        const apiMsg = pairApiErr && pairApiErr.message ? pairApiErr.message : String(pairApiErr);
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

    if (!code) throw new Error('Kode pemasangan kosong dari WhatsApp.');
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
  } catch (err) {
    rt.pairingPending = false;
    rt.pairingWatchdogRepairing = false;
    const errMsg = err && err.message ? err.message : String(err);
    setSessionAuthProgress(
      sessionId,
      'error',
      `Gagal meminta kode tautan: ${errMsg.slice(0, 100)}`,
      null,
      { broadcast: false },
    );
    console.warn(`[PAIRING][${sessionId}] Gagal meminta kode tautan:`, errMsg);
    broadcastSessionsUpdate();
    emitErr(`Gagal membuat kode WhatsApp: ${errMsg}`);
  }
}

// Socket.IO handlers
io.on('connection', (socket) => {
  onlineClients.add(socket.id);
  io.emit('client_count_update', { count: onlineClients.size });

  emitCurrentStateToSocket(socket);

  async function handleSessionPairingRequest(targetSocket, sessionId, rawPhoneInput, forceRefresh = false) {
    await requestPairingCodeForSession(sessionId, rawPhoneInput, { targetSocket, forceRefresh });
  }

  socket.on('get_sessions', () => {
    socket.emit('sessions_update', getSessionsPayload());
  });

  socket.on('sessions_ping', async () => {
    await measureAllSessionsLatency(true);
    socket.emit('sessions_update', getSessionsPayload());
  });

  socket.on('get_saved_contacts', async (payload = {}) => {
    const targetId = isValidSessionId(payload && payload.sessionId) ? payload.sessionId : activeSessionId;
    const result = await fetchSavedPhoneContacts(targetId);
    socket.emit('saved_contacts_result', result);
  });

  socket.on('switch_session', async (payload = {}) => {
    if (!isValidSessionId(payload.sessionId)) {
      socket.emit('scan_status', { status: 'error', message: 'ID sesi tidak valid.' });
      return;
    }
    const targetId = payload.sessionId;
    if (targetId !== activeSessionId) {
      cancelActiveScan('Berpindah ke sesi WhatsApp lain.');
      cancelActiveSend('Berpindah ke sesi WhatsApp lain.');
      activeSessionId = targetId;
      saveSessionsMetadata();
      syncActiveSessionPointers();
    }
    broadcastSessionsUpdate();
    emitCurrentStateToSocket(io);
    const rt = sessionRuntimes.get(targetId);
    if (payload.autoStart !== false && rt && !rt.isReady && !rt.isInitializing && !rt.instance) {
      initializeSessionClient(targetId).catch((err) => {
        console.error(`[${targetId}] Gagal memulai saat beralih:`, err.message);
      });
    }
  });

  socket.on('start_session', async (payload = {}) => {
    if (!isValidSessionId(payload.sessionId)) {
      socket.emit('scan_status', { status: 'error', message: 'ID sesi tidak valid.' });
      return;
    }
    const targetId = payload.sessionId;
    const rt = sessionRuntimes.get(targetId);
    if (rt && rt.isReady && !payload.forceRestart) {
      const meta = sessionMetaMap.get(targetId);
      socket.emit('whatsapp_ready', {
        sessionId: targetId,
        label: meta ? meta.label : targetId,
        phoneDigits: meta ? meta.phoneDigits : null,
        message: 'Terhubung',
      });
      broadcastSessionsUpdate();
      return;
    }
    if (!payload.forceRestart && rt && rt.status === 'qr' && rt.qrCodeUrl) {
      socket.emit('session_qr', { sessionId: targetId, qrCodeUrl: rt.qrCodeUrl });
      socket.emit('sessions_update', getSessionsPayload());
      return;
    }
    const stuckInitializing =
      Boolean(rt && rt.isInitializing) &&
      !(rt && rt.hasAuthenticated) &&
      !(rt && rt.qrCodeUrl) &&
      !isQueuedForInit(targetId) &&
      ((rt && rt.initStartedAt) || 0) > 0 &&
      Date.now() - ((rt && rt.initStartedAt) || 0) > 300000;
    await initializeSessionClient(targetId, {
      forceRestart: Boolean(payload.forceRestart || stuckInitializing),
      priority: payload.priority !== false,
    });
  });

  socket.on('rename_session', (payload = {}) => {
    if (!isValidSessionId(payload.sessionId)) return;
    const rawLabel = typeof payload.label === 'string' ? payload.label.trim().slice(0, 40) : '';
    if (!rawLabel) return;
    const meta = sessionMetaMap.get(payload.sessionId);
    if (!meta) return;
    meta.label = rawLabel;
    saveSessionsMetadata();
    broadcastSessionsUpdate();
  });

  socket.on('set_session_proxy', async (payload = {}) => {
    if (!isValidSessionId(payload.sessionId)) {
      socket.emit('scan_status', { status: 'error', message: 'ID sesi tidak valid.' });
      return;
    }
    const targetId = payload.sessionId;
    const meta = sessionMetaMap.get(targetId);
    const rt = sessionRuntimes.get(targetId);
    if (!meta || !rt) return;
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

    if (payload.connect === true) {
      await initializeSessionClient(targetId, { forceRestart: true, priority: true });
    }
  });

  socket.on('check_session_ip', async (payload = {}) => {
    if (!isValidSessionId(payload.sessionId)) return;
    await checkSessionPublicIp(payload.sessionId, { broadcast: true });
  });

  socket.on('request_session_pairing_code', async (payload = {}) => {
    if (!isValidSessionId(payload.sessionId)) {
      socket.emit('session_pairing_error', { sessionId: '', message: 'ID sesi tidak valid.' });
      return;
    }
    await handleSessionPairingRequest(socket, payload.sessionId, payload.phoneNumber, Boolean(payload.forceRefresh));
  });

  socket.on('request_new_qr', async (payload = {}) => {
    const sid = activeSessionId;
    const rt = sessionRuntimes.get(sid);
    if (rt && rt.isReady) {
      socket.emit('whatsapp_ready', { message: 'Klien WhatsApp terhubung dan siap!' });
      return;
    }
    if (!payload.force && rt && rt.status === 'qr' && rt.qrCodeUrl) {
      socket.emit('qr_code', { qrCodeUrl: rt.qrCodeUrl, sessionId: sid });
      return;
    }
    const stuckWithoutQr =
      Boolean(rt && rt.isInitializing) &&
      !(rt && rt.hasAuthenticated) &&
      !(rt && rt.qrCodeUrl) &&
      !isQueuedForInit(sid) &&
      ((rt && rt.initStartedAt) || 0) > 0 &&
      Date.now() - ((rt && rt.initStartedAt) || 0) > 300000;
    if (!rt || !rt.isInitializing || stuckWithoutQr || payload.force) {
      if (stuckWithoutQr || payload.force) {
        cleanStaleBrowserLocks(sid);
      }
      await initializeSessionClient(sid, {
        forceRestart: Boolean(stuckWithoutQr || payload.force),
        priority: true,
      });
    }
  });

  socket.on('request_pairing_code', async (payload = {}) => {
    const targetId = isValidSessionId(payload.sessionId) ? payload.sessionId : activeSessionId;
    await handleSessionPairingRequest(socket, targetId, payload.phoneNumber, Boolean(payload.forceRefresh));
  });

  socket.on('pause_scan', () => {
    if (!currentScan.isActive) return;
    if (!getOwnerSocket()) currentScan.ownerSocketId = socket.id;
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

  socket.on('resume_scan', () => {
    if (!currentScan.isActive) return;
    if (!getOwnerSocket()) currentScan.ownerSocketId = socket.id;
    if (currentScan.ownerSocketId !== socket.id) return;

    const activeRt = sessionRuntimes.get(activeSessionId);
    const activeHealthy = Boolean(activeRt && activeRt.isReady && activeRt.instance && !isPupPageDetached(activeRt.instance));
    if (currentScan.waitingForFailover || !activeHealthy) {
      if (!activeHealthy) {
        const failedOver = attemptAutoFailover(activeSessionId, 'Dilanjutkan manual ke sesi siap', { force: true });
        if (failedOver && client && isClientReady) {
          currentScan.isPaused = false;
          return;
        }
      }
      const postRt = sessionRuntimes.get(activeSessionId);
      const postHealthy = Boolean(postRt && postRt.isReady && postRt.instance && !isPupPageDetached(postRt.instance));
      if (postHealthy) {
        currentScan.isPaused = false;
        const lbl = (sessionMetaMap.get(activeSessionId) && sessionMetaMap.get(activeSessionId).label) || activeSessionId;
        resumeScanAfterFailover(400, `Melanjutkan pemeriksaan pada ${lbl} (${currentScan.index + 1}/${currentScan.numbers.length})...`);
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
    if (!getOwnerSocket()) currentScan.ownerSocketId = socket.id;
    if (currentScan.ownerSocketId !== socket.id) return;
    cancelActiveScan('Pemindaian dihentikan oleh pengguna.');
  });

  socket.on('start_instant_scan', async (payload = {}) => {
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
    if (currentScan.isActive) {
      const owner = getOwnerSocket();
      const isStaleFailover = currentScan.waitingForFailover && Date.now() - currentScan.failoverSince > 15000;
      if (!owner || isStaleFailover) {
        resetScanState();
      } else {
        socket.emit('scan_error', {
          message: 'Pemindaian lain sedang berlangsung. Tunggu atau batalkan terlebih dahulu.',
          type: currentScan.type,
        });
        return;
      }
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

    runScanStep().catch((err) => {
      console.error('Gagal memulai pemindaian instan:', err);
      socket.emit('scan_error', { message: err.message, type: 'instant' });
      resetScanState();
    });
  });

  socket.on('search_whatsapp_profile', async (payload = {}) => {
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

  socket.on('cancel_bulk_send', () => {
    if (!currentSend.isActive || currentSend.ownerSocketId !== socket.id) return;
    currentSend.cancelRequested = true;
    socket.emit('bulk_send_cancelled', {
      message: 'Pengiriman pesan dihentikan oleh pengguna.',
    });
  });

  socket.on('start_bulk_send', async (payload = {}) => {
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

    if (sanitizedNumbers.length === 0) {
      socket.emit('bulk_send_error', {
        message: 'Masukkan minimal 1 nomor tujuan.',
      });
      return;
    }
    if (sanitizedNumbers.length > 10) {
      socket.emit('bulk_send_error', {
        message: 'Maksimal 10 nomor tujuan per sekali kirim.',
      });
      return;
    }
    if (!messageText) {
      socket.emit('bulk_send_error', {
        message: 'Isi pesan tidak boleh kosong.',
      });
      return;
    }

    const rawDelay = Number(payload.delaySeconds);
    const delaySeconds = Number.isFinite(rawDelay)
      ? Math.max(0, Math.min(300, Math.round(rawDelay)))
      : 1;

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
      message: `Memulai pengiriman pesan berurutan ke ${total} nomor (jeda ${delaySeconds} detik)...`,
    });

    try {
      for (let i = 0; i < total; i += 1) {
        const owner = getSendOwnerSocket();
        if (!owner) {
          break;
        }
        if (currentSend.cancelRequested) {
          break;
        }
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
            if (resolved.errorMessage) throw new Error(resolved.errorMessage);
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
          } catch (sendErr) {
            failedCount += 1;
            const errMsg = sendErr && sendErr.message ? sendErr.message : String(sendErr);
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
          if (delaySeconds > 0) {
            const delayMs = delaySeconds * 1000;
            const waitEnd = Date.now() + delayMs;
            let lastRemainSec = -1;
            while (!currentSend.cancelRequested) {
              const remainMs = waitEnd - Date.now();
              if (remainMs <= 0) break;
              const remainSec = Math.max(1, Math.ceil(remainMs / 1000));
              if (remainSec !== lastRemainSec) {
                lastRemainSec = remainSec;
                const wOwner = getSendOwnerSocket();
                if (wOwner) {
                  wOwner.emit('bulk_send_progress', {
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
  });

  function isWWebJSNotReadyError(err) {
    const msg = err && err.message ? err.message : String(err || '');
    return /Cannot read properties of undefined \(reading '(getChats|getChat|getChatModel|getMessageModel|getMessages|serializeChat)'\)|WWebJS is not defined|Store is not defined|Cannot read properties of null \(reading '(getChats|getChat)'\)/i.test(
      msg,
    );
  }

  async function waitForWWebJSHydration(maxWaitMs = 8000) {
    const activeClient = client;
    if (!activeClient || !activeClient.pupPage) return false;
    const deadline = Date.now() + maxWaitMs;
    while (Date.now() < deadline) {
      try {
        const ok = await activeClient.pupPage.evaluate(() =>
          Boolean(window.WWebJS && typeof window.WWebJS.getChats === 'function'),
        );
        if (ok) return true;
      } catch {
        return false;
      }
      await new Promise((r) => setTimeout(r, 500));
    }
    return false;
  }

  async function fetchChatsFromStoreFallback() {
    const activeClient = client;
    if (!activeClient || !activeClient.pupPage) return [];
    try {
      const rawList = await activeClient.pupPage.evaluate(() => {
        const safeReq = (name) => {
          try {
            return typeof window.require === 'function' ? window.require(name) : null;
          } catch {
            return null;
          }
        };
        const chatCollMod = safeReq('WAWebChatCollection');
        const chatColl = (window.Store && window.Store.Chat) || (chatCollMod && chatCollMod.ChatCollection) || null;
        const models =
          chatColl && typeof chatColl.getModelsArray === 'function'
            ? chatColl.getModelsArray()
            : chatColl && Array.isArray(chatColl.models)
              ? chatColl.models
              : [];
        const out = [];
        for (const c of models) {
          const id = (c && c.id && c.id._serialized) || '';
          if (!id || id.endsWith('@broadcast') || id === 'status@broadcast' || id.endsWith('@newsletter')) continue;
          const lastList = c && c.msgs && Array.isArray(c.msgs.models) ? c.msgs.models : [];
          const lastMsg = lastList.length > 0 ? lastList[lastList.length - 1] : null;
          const ts = Number((lastMsg && lastMsg.t) || (c && c.t) || 0);
          const name =
            (c && typeof c.name === 'string' && c.name.trim()) ||
            (c && typeof c.formattedTitle === 'string' && c.formattedTitle.trim()) ||
            (c && c.contact && (c.contact.name || c.contact.pushname || c.contact.formattedName)) ||
            '';
          out.push({
            id,
            name: String(name || ''),
            isGroup: Boolean((c && c.isGroup) || id.endsWith('@g.us')),
            unreadCount: Number((c && c.unreadCount) || 0),
            timestamp: ts,
            lastMsgBody: String((lastMsg && (lastMsg.body || lastMsg.caption)) || ''),
            lastMsgType: String((lastMsg && lastMsg.type) || 'chat'),
            lastMsgFromMe: Boolean(lastMsg && lastMsg.fromMe),
            lastMsgAck: lastMsg && typeof lastMsg.ack === 'number' ? lastMsg.ack : lastMsg && lastMsg.fromMe ? 1 : 0,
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
        lastMessage:
          item.lastMsgId || item.lastMsgBody || item.lastMsgTs
            ? {
                id: { _serialized: item.lastMsgId },
                body: item.lastMsgBody,
                type: item.lastMsgType,
                fromMe: item.lastMsgFromMe,
                ack: item.lastMsgAck,
                timestamp: item.lastMsgTs,
              }
            : undefined,
      }));
    } catch {
      return [];
    }
  }

  async function fetchChatsSafely(timeoutMs = 18000, label = 'getChats', onProgress) {
    const activeClient = client;
    if (!activeClient || typeof activeClient.getChats !== 'function') {
      throw new Error('Klien WhatsApp belum siap.');
    }
    await waitForWWebJSHydration(6000);
    try {
      return await withTimeout(activeClient.getChats(), timeoutMs, label);
    } catch (firstErr) {
      const firstMsg = firstErr && firstErr.message ? firstErr.message : String(firstErr);
      console.warn(`[INBOX] ${label} gagal (${firstMsg}). Memulai perbaikan otomatis & fallback...`);

      if (isPupPageDetached(activeClient) || isTransientPuppeteerError(firstErr)) {
        throw firstErr;
      }

      if (typeof onProgress === 'function') {
        onProgress('repairing', 16, 'Terjadi gangguan memuat chat. Memperbaiki & membaca cadangan langsung...');
      }
      const fastFallback = await fetchChatsFromStoreFallback();
      if (fastFallback.length > 0) {
        console.log(`[INBOX] Berhasil memulihkan ${fastFallback.length} chat langsung dari Store.Chat.`);
        return fastFallback;
      }

      if (typeof onProgress === 'function') {
        onProgress('repairing', 20, 'Menjalankan perbaikan otomatis bridge WhatsApp Web...');
      }
      await inspectAndRepairPage(activeClient, 5000).catch(() => null);
      await waitForWWebJSHydration(4500);
      await new Promise((r) => setTimeout(r, 1200));

      if (isPupPageDetached(activeClient)) {
        throw new Error('Attempted to use detached Frame (inbox auto-repair)');
      }

      if (typeof onProgress === 'function') {
        onProgress('retrying', 22, 'Memuat ulang daftar chat setelah perbaikan otomatis...');
      }
      try {
        return await withTimeout(activeClient.getChats(), Math.max(timeoutMs, 20000), `${label}Retry`);
      } catch (secondErr) {
        const secondMsg = secondErr && secondErr.message ? secondErr.message : String(secondErr);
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
      try {
        const cachedGroups = allChats
          .filter((c) => Boolean(c.isGroup || (c.id && String(c.id._serialized || '').endsWith('@g.us'))))
          .map((c) => {
            const pList = (c.groupMetadata && Array.isArray(c.groupMetadata.participants))
              ? c.groupMetadata.participants
              : (Array.isArray(c.participants) ? c.participants : []);
            return {
              id: String((c.id && c.id._serialized) || ''),
              name: String(c.name || 'Grup Tanpa Nama').trim() || 'Grup Tanpa Nama',
              participantCount: pList.length,
            };
          })
          .filter((g) => g.id.endsWith('@g.us'))
          .sort((a, b) => a.name.localeCompare(b.name, 'id', { sensitivity: 'base' }));
        if (cachedGroups.length > 0) {
          sessionGroupsCache.set(activeSessionId, { list: cachedGroups, expiresAt: Date.now() + GROUPS_CACHE_TTL_MS });
        }
      } catch {}
      const filtered = allChats
        .filter((c) => hasRealChatActivity(c))
        .sort((a, b) => {
          const ta = Number((a.lastMessage && a.lastMessage.timestamp) || a.timestamp || 0);
          const tb = Number((b.lastMessage && b.lastMessage.timestamp) || b.timestamp || 0);
          return tb - ta;
        })
        .slice(0, 60);

      const total = filtered.length;
      socket.emit('inbox_loading_progress', {
        stage: 'processing',
        current: 0,
        total,
        percent: total > 0 ? 25 : 100,
        message: total > 0 ? `Memproses ${total} percakapan & foto profil...` : 'Tidak ada percakapan untuk dimuat.',
      });

      await resolveLidPhonesBatch(filtered.map((c) => String((c.id && c.id._serialized) || ''))).catch(() => new Map());

      const serialized = [];
      const batchSize = 5;
      for (let i = 0; i < filtered.length; i += batchSize) {
        const batch = filtered.slice(i, i + batchSize);
        const chunk = await Promise.all(
          batch.map((chat, offset) =>
            withTimeout(serializeChat(chat, i + offset < 30), 8000, 'serializeChat').catch(() => {
              const cid = String((chat.id && chat.id._serialized) || '');
              const isGrp = Boolean(chat.isGroup || cid.endsWith('@g.us'));
              const cachedDigits =
                extractPhoneDigitsFromChatId(cid, isGrp) ||
                (cid.endsWith('@lid') ? (lidPhoneCache.get(cid) && lidPhoneCache.get(cid).digits) || '' : '');
              const rawName = typeof chat.name === 'string' ? chat.name.trim() : '';
              const lidUser = cid.endsWith('@lid') ? String(cid.split('@')[0] || '').replace(/[^0-9]/g, '') : '';
              const safeName =
                rawName && (!lidUser || rawName.replace(/[^0-9]/g, '') !== lidUser)
                  ? rawName
                  : formatFallbackChatTitle(cid, cachedDigits);
              return {
                id: cid,
                name: safeName,
                phoneDigits: cachedDigits,
                isGroup: isGrp,
                profilePicUrl: null,
                unreadCount: Number(chat.unreadCount || 0),
                timestamp: Number((chat.lastMessage && chat.lastMessage.timestamp) || chat.timestamp || 0),
                lastMessagePreview: getMessagePreviewText(chat.lastMessage || null),
                lastMessageFromMe: Boolean(chat.lastMessage && chat.lastMessage.fromMe),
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
    } catch (err) {
      const rawMsg = err && err.message ? err.message : String(err);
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

  socket.on('inbox_open_chat_by_phone', async (payload = {}) => {
    if (!client || !isClientReady) {
      socket.emit('inbox_messages', { chatId: '', messages: [], limit: 40, hasMore: false, error: 'Klien WhatsApp belum siap.' });
      return;
    }
    const formattedDigits = cleanAndFormatNumber(typeof payload.phoneNumber === 'string' ? payload.phoneNumber.trim() : '');
    if (!formattedDigits || formattedDigits.length < 5 || !/^[0-9]+$/.test(formattedDigits)) {
      socket.emit('inbox_messages', { chatId: '', messages: [], limit: 40, hasMore: false, error: 'Format nomor HP tidak valid.' });
      return;
    }
    try {
      const resolved = await resolveWhatsAppJid(formattedDigits);
      if (resolved.errorMessage) throw new Error(resolved.errorMessage);
      const resolvedJid = resolved.resolvedJid;
      const isRegistered = resolved.isRegistered;
      if (!isRegistered) {
        socket.emit('inbox_messages', { chatId: '', messages: [], limit: 40, hasMore: false, error: `Nomor +${formattedDigits} tidak terdaftar di WhatsApp.` });
        return;
      }
      let chatObj = null;
      if (typeof client.getChatById === 'function') {
        try { chatObj = await client.getChatById(resolvedJid); } catch { chatObj = null; }
      }
      const profilePicUrl = await getCachedProfilePicUrl(resolvedJid, formattedDigits);
      const chatSummary = chatObj
        ? await serializeChat(chatObj, true)
        : {
            id: resolvedJid,
            name: `+${formattedDigits}`,
            phoneDigits: formattedDigits,
            isGroup: false,
            participantCount: null,
            profilePicUrl,
            unreadCount: 0,
            timestamp: Math.floor(Date.now() / 1000),
            lastMessageId: null,
            lastMessagePreview: '',
            lastMessageFromMe: false,
            lastMessageAck: null,
          };
      if (!chatSummary.phoneDigits) chatSummary.phoneDigits = formattedDigits;
      if (!chatSummary.profilePicUrl && profilePicUrl) chatSummary.profilePicUrl = profilePicUrl;
      const limit = 40;
      let rawMessages = [];
      if (chatObj && typeof chatObj.fetchMessages === 'function') {
        try { rawMessages = await chatObj.fetchMessages({ limit }); } catch { rawMessages = []; }
      }
      rawMessages.sort((a, b) => Number(a.timestamp || 0) - Number(b.timestamp || 0));
      const [messages, presence] = await Promise.all([
        Promise.all(rawMessages.map((m) => serializeMessage(m, resolvedJid))),
        fetchContactPresence(resolvedJid),
      ]);
      await enrichVideoThumbnails(messages);
      const newestOutgoingRaw = [...rawMessages].reverse().find((m) => m.fromMe);
      if (newestOutgoingRaw) {
        const infoRes = await extractMetaFromMsgInfo(newestOutgoingRaw);
        if (infoRes) {
          const newestId = newestOutgoingRaw.id && newestOutgoingRaw.id._serialized;
          const target = messages.find((m) => m.id === newestId);
          if (target) {
            target.ackMeta = infoRes.ackMeta;
            target.ack = Math.max(target.ack, infoRes.ackMeta.ack);
          }
        }
      }
      socket.emit('inbox_messages', { chatId: resolvedJid, chat: chatSummary, messages, presence, limit, hasMore: rawMessages.length >= limit });
    } catch (err) {
      socket.emit('inbox_messages', { chatId: '', messages: [], limit: 40, hasMore: false, error: `Gagal membuka chat: ${err.message}` });
    }
  });

  socket.on('inbox_get_messages', async (payload = {}) => {
    if (!client || !isClientReady || typeof client.getChatById !== 'function') {
      socket.emit('inbox_messages', { chatId: String(payload.chatId || ''), messages: [], limit: 40, hasMore: false, error: 'Klien WhatsApp belum siap.' });
      return;
    }
    const chatId = payload.chatId;
    if (!isValidChatId(chatId)) {
      socket.emit('inbox_messages', { chatId: '', messages: [], limit: 40, hasMore: false, error: 'ID chat tidak valid.' });
      return;
    }
    const reqLimit = Number(payload.limit);
    const limit = Number.isFinite(reqLimit) ? Math.min(500, Math.max(20, Math.floor(reqLimit))) : 40;
    try {
      let chatObj = null;
      try {
        chatObj = await client.getChatById(chatId);
      } catch (chatErr) {
        if (isWWebJSNotReadyError(chatErr)) {
          await waitForWWebJSHydration(5000);
          await new Promise((r) => setTimeout(r, 1200));
          chatObj = await client.getChatById(chatId);
        } else {
          throw chatErr;
        }
      }
      if (!chatObj || typeof chatObj.fetchMessages !== 'function') {
        socket.emit('inbox_messages', { chatId, messages: [], limit, hasMore: false, error: 'Chat belum siap dimuat. Coba klik Segarkan beberapa detik lagi.' });
        return;
      }
      if (typeof chatObj.sendSeen === 'function') chatObj.sendSeen().catch(() => {});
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
          (newestSerialized && newestSerialized.linkPreview && newestSerialized.linkPreview.url) ||
          (newestSerialized && newestSerialized.body) ||
          '';
        chatSummary.lastMessageId = (newestSerialized && newestSerialized.id) || chatSummary.lastMessageId;
        chatSummary.timestamp = Math.max(chatSummary.timestamp || 0, (newestSerialized && newestSerialized.timestamp) || 0);
      }
      const newestOutgoingRaw = [...rawMessages].reverse().find((m) => m.fromMe);
      if (newestOutgoingRaw) {
        const infoRes = await extractMetaFromMsgInfo(newestOutgoingRaw);
        if (infoRes) {
          const newestId = newestOutgoingRaw.id && newestOutgoingRaw.id._serialized;
          const target = messages.find((m) => m.id === newestId);
          if (target) {
            target.ackMeta = infoRes.ackMeta;
            target.ack = Math.max(target.ack, infoRes.ackMeta.ack);
          }
        }
      }
      socket.emit('inbox_messages', { chatId, chat: chatSummary, messages, presence, limit, hasMore: rawMessages.length >= limit });
    } catch (err) {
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
      socket.emit('inbox_messages', { chatId, messages: [], limit, hasMore: false, error: `Gagal memuat riwayat pesan: ${err.message}` });
    }
  });

  socket.on('inbox_get_presence', async (payload = {}) => {
    const chatId = typeof payload.chatId === 'string' ? payload.chatId : '';
    if (!client || !isClientReady || !isValidChatId(chatId)) return;
    const presence = await fetchContactPresence(chatId);
    if (presence) {
      socket.emit('inbox_presence_update', { chatId, presence });
    }
  });

  socket.on('inbox_get_message_info', async (payload = {}) => {
    const chatId = typeof payload.chatId === 'string' ? payload.chatId : '';
    const messageId = typeof payload.messageId === 'string' ? payload.messageId : '';
    if (!client || !isClientReady) {
      socket.emit('inbox_message_info', { chatId, messageId, error: 'Klien WhatsApp belum siap.' });
      return;
    }
    if (!isValidChatId(chatId) || !messageId) {
      socket.emit('inbox_message_info', { chatId, messageId, error: 'Parameter pesan tidak valid.' });
      return;
    }
    try {
      let targetMsg = null;
      if (typeof client.getChatById === 'function') {
        const chatObj = await client.getChatById(chatId);
        if (chatObj && typeof chatObj.fetchMessages === 'function') {
          const recent = await chatObj.fetchMessages({ limit: 200 });
          targetMsg = recent.find((m) => m.id && m.id._serialized === messageId) || null;
        }
      }
      if (!targetMsg && typeof client.getMessageById === 'function') {
        try { targetMsg = (await client.getMessageById(messageId)) || null; } catch { targetMsg = null; }
      }
      if (!targetMsg) {
        socket.emit('inbox_message_info', {
          chatId,
          messageId,
          ackMeta: messageAckMetaMap.get(messageId) || null,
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
      const fallbackMeta = (infoRes && infoRes.ackMeta) || recordMessageAckMeta(messageId, ack, null, targetMsg.timestamp != null ? targetMsg.timestamp : null);
      socket.emit('inbox_message_info', {
        chatId,
        messageId,
        ackMeta: fallbackMeta,
        delivery: infoRes ? infoRes.delivery : [],
        read: infoRes ? infoRes.read : [],
        played: infoRes ? infoRes.played : [],
        deliveryRemaining: infoRes ? infoRes.deliveryRemaining : 0,
        readRemaining: infoRes ? infoRes.readRemaining : 0,
      });
    } catch (err) {
      socket.emit('inbox_message_info', { chatId, messageId, error: `Gagal mengambil info pesan: ${err.message}` });
    }
  });

  socket.on('inbox_get_calls', async () => {
    if (!client || !isClientReady || typeof client.getChats !== 'function') {
      socket.emit('inbox_calls', { calls: [], error: 'Klien WhatsApp belum siap. Pindai QR Code terlebih dahulu.' });
      return;
    }
    try {
      const collected = new Map();
      const mergeEntry = (entry) => {
        if (!entry || !entry.chatId) return;
        const dupKey = `${entry.chatId}|${Math.floor(entry.timestamp / 5)}|${entry.isVideo ? 'v' : 'a'}`;
        const existing = collected.get(entry.id) || collected.get(dupKey);
        if (existing) {
          collected.set(entry.id, {
            ...existing,
            ...entry,
            name: entry.name && !entry.name.startsWith('+') ? entry.name : existing.name || entry.name,
            profilePicUrl: entry.profilePicUrl || existing.profilePicUrl,
            durationSec: Math.max(existing.durationSec || 0, entry.durationSec || 0),
            isMissed: existing.isMissed || entry.isMissed,
          });
        } else {
          collected.set(dupKey, entry);
        }
      };

      recentCallLogs.forEach((c) => mergeEntry(c));

      const allChats = await fetchChatsSafely(20000, 'getChatsCalls');
      const activeChats = allChats
        .filter((c) => hasRealChatActivity(c))
        .sort((a, b) => Number((b.lastMessage && b.lastMessage.timestamp) || b.timestamp || 0) - Number((a.lastMessage && a.lastMessage.timestamp) || a.timestamp || 0))
        .slice(0, 30);

      await resolveLidPhonesBatch(activeChats.map((c) => String((c.id && c.id._serialized) || ''))).catch(() => new Map());

      const chatMetaMap = new Map();
      const batchSize = 5;
      for (let i = 0; i < activeChats.length; i += batchSize) {
        const batch = activeChats.slice(i, i + batchSize);
        await Promise.all(
          batch.map(async (chat) => {
            const cid = String((chat.id && chat.id._serialized) || '');
            if (!cid || !isInboxChatId(cid)) return;
            const isGroup = Boolean(chat.isGroup || cid.endsWith('@g.us'));
            const phoneDigits =
              extractPhoneDigitsFromChatId(cid, isGroup) ||
              (cid.endsWith('@lid') ? (lidPhoneCache.get(cid) && lidPhoneCache.get(cid).digits) || '' : '');
            const rawName = typeof chat.name === 'string' ? chat.name.trim() : '';
            const lidUser = cid.endsWith('@lid') ? String(cid.split('@')[0] || '').replace(/[^0-9]/g, '') : '';
            const name =
              (rawName && (!lidUser || rawName.replace(/[^0-9]/g, '') !== lidUser) ? rawName : '') ||
              formatFallbackChatTitle(cid, phoneDigits);
            const cachedPic = profilePicCache.get(cid);
            const profilePicUrl = cachedPic ? cachedPic.url : null;
            chatMetaMap.set(cid, { name, phoneDigits, profilePicUrl });

            if (chat.lastMessage && String(chat.lastMessage.type || '') === 'call_log') {
              const info = extractCallInfo(chat.lastMessage);
              if (info) {
                mergeEntry({
                  id: String((chat.lastMessage.id && chat.lastMessage.id._serialized) || `call-${cid}-${chat.lastMessage.timestamp || 0}`),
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
                    id: String((m.id && m.id._serialized) || `call-${cid}-${m.timestamp || 0}`),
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
                // Abaikan
              }
            }
          }),
        );
      }

      if (client.pupPage) {
        try {
          const storeCalls = await withTimeout(
            client.pupPage.evaluate(() => {
              const safeReq = (m) => {
                try {
                  return typeof window.require === 'function' ? window.require(m) : null;
                } catch {
                  return null;
                }
              };
              const callColl =
                (window.Store && window.Store.Call) ||
                (safeReq('WAWebCallCollection') && safeReq('WAWebCallCollection').CallCollection) ||
                null;
              const models =
                callColl && typeof callColl.getModelsArray === 'function'
                  ? callColl.getModelsArray()
                  : Array.isArray(callColl && callColl.models)
                    ? callColl.models
                    : [];
              return models.slice(-60).map((item) => {
                const peer = item.peerJid;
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
            const digits =
              (meta && meta.phoneDigits) ||
              extractPhoneDigitsFromChatId(sc.chatId, sc.chatId.endsWith('@g.us')) ||
              (sc.chatId.endsWith('@lid') ? (lidPhoneCache.get(sc.chatId) && lidPhoneCache.get(sc.chatId).digits) || '' : '');
            mergeEntry({
              id: sc.id || `store-call-${sc.chatId}-${sc.timestamp}`,
              chatId: sc.chatId,
              name: (meta && meta.name) || formatFallbackChatTitle(sc.chatId, digits),
              phoneDigits: digits,
              profilePicUrl: meta ? meta.profilePicUrl : null,
              timestamp: sc.timestamp > 1e12 ? Math.floor(sc.timestamp / 1000) : sc.timestamp,
              isVideo: sc.isVideo,
              isMissed: sc.isMissed,
              isOutgoing: sc.isOutgoing,
              durationSec: sc.durationSec,
            });
          }
        } catch {
          // Abaikan
        }
      }

      const uniqueMap = new Map();
      for (const item of collected.values()) {
        const sig = `${item.chatId}|${Math.floor(item.timestamp / 5)}|${item.isVideo ? 'v' : 'a'}`;
        if (!uniqueMap.has(sig)) uniqueMap.set(sig, item);
      }
      const finalList = Array.from(uniqueMap.values())
        .sort((a, b) => b.timestamp - a.timestamp)
        .slice(0, 80);

      for (const item of finalList.slice(0, 20)) {
        if (!item.profilePicUrl) {
          item.profilePicUrl = await getCachedProfilePicUrl(item.chatId, item.phoneDigits).catch(() => null);
        }
        upsertRecentCallLog(item);
      }
      socket.emit('inbox_calls', { calls: finalList });
    } catch (err) {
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
      socket.emit('inbox_calls', { calls: recentCallLogs, error: `Gagal memuat log panggilan: ${err.message}` });
    }
  });

  // --- Contacts, Save Contact, Create Group, & Stories / Status ---
  const customContactsFilePath = path.join(__dirname, 'data', 'custom-contacts.json');
  const readCustomContactsStore = () => {
    try {
      if (!fs.existsSync(customContactsFilePath)) return {};
      const parsed = JSON.parse(fs.readFileSync(customContactsFilePath, 'utf-8'));
      return parsed && typeof parsed === 'object' ? parsed : {};
    } catch {
      return {};
    }
  };
  const writeCustomContactsStore = (store) => {
    try {
      fs.mkdirSync(path.dirname(customContactsFilePath), { recursive: true });
      fs.writeFileSync(customContactsFilePath, JSON.stringify(store, null, 2), 'utf-8');
    } catch (err) {
      console.warn('[CONTACTS] Gagal menyimpan custom-contacts.json:', err);
    }
  };

  socket.on('inbox_get_contacts', async (payload = {}) => {
    if (!client || !isClientReady) {
      socket.emit('inbox_contacts', { contacts: [], error: 'Klien WhatsApp belum siap.' });
      return;
    }
    const targetSid = activeSessionId;
    const rtSnap = sessionRuntimes.get(targetSid);
    const forceRefresh = Boolean(payload && payload.force);
    const cached = sessionContactsCache.get(targetSid);
    if (!forceRefresh && cached && cached.expiresAt > Date.now() && cached.list.length > 0) {
      const hydrated = cached.list.map((item) => {
        const hit = rtSnap && rtSnap.profilePicCache && (rtSnap.profilePicCache.get(item.jid) || (item.phoneDigits ? rtSnap.profilePicCache.get(`${item.phoneDigits}@c.us`) : null));
        return hit && hit.url ? { ...item, profilePicUrl: hit.url } : item;
      });
      socket.emit('inbox_contacts', { contacts: hydrated, cached: true });
      return;
    }
    try {
      const savedRes = await fetchSavedPhoneContacts(targetSid);
      const store = readCustomContactsStore();
      const customList = Array.isArray(store[targetSid]) ? store[targetSid] : [];
      const byDigits = new Map();

      for (const c of customList) {
        const digits = String(c.number || '').replace(/[^0-9]/g, '');
        if (digits.length < 8) continue;
        const jid = c.jid || `${digits}@c.us`;
        const picHit = rtSnap && rtSnap.profilePicCache && (rtSnap.profilePicCache.get(jid) || rtSnap.profilePicCache.get(`${digits}@c.us`));
        byDigits.set(digits, {
          id: jid,
          jid,
          name: String(c.name || `+${digits}`).trim(),
          phoneDigits: digits,
          profilePicUrl: (picHit && picHit.url) || null,
          isCustom: true,
        });
      }
      for (const c of savedRes.contacts || []) {
        const digits = String(c.number || '').replace(/[^0-9]/g, '');
        if (digits.length < 8) continue;
        const jid = `${digits}@c.us`;
        const picHit = rtSnap && rtSnap.profilePicCache && rtSnap.profilePicCache.get(jid);
        if (!byDigits.has(digits)) {
          byDigits.set(digits, {
            id: jid,
            jid,
            name: String(c.name || `+${digits}`).trim(),
            phoneDigits: digits,
            profilePicUrl: (picHit && picHit.url) || null,
          });
        } else if (!byDigits.get(digits).name && c.name) {
          byDigits.get(digits).name = c.name;
        }
      }

      const list = Array.from(byDigits.values()).sort((a, b) =>
        (a.name || a.phoneDigits).localeCompare(b.name || b.phoneDigits, 'id', { sensitivity: 'base' }),
      );
      sessionContactsCache.set(targetSid, { list, expiresAt: Date.now() + 90 * 1000 });
      socket.emit('inbox_contacts', { contacts: list });

      const missingPics = list.filter((it) => !it.profilePicUrl).slice(0, 35);
      if (missingPics.length > 0) {
        (async () => {
          const updates = [];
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
          if (updates.length > 0) socket.emit('inbox_contacts_pics', { updates });
        })();
      }
    } catch (err) {
      socket.emit('inbox_contacts', { contacts: [], error: `Gagal memuat daftar kontak: ${err && err.message ? err.message : err}` });
    }
  });

  socket.on('inbox_save_contact', async (payload = {}) => {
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
        // ignore
      }
      try {
        if (typeof client.saveOrEditAddressbookContact === 'function') {
          const parts = rawName.split(/\s+/);
          await withTimeout(
            client.saveOrEditAddressbookContact(digits, parts[0] || rawName, parts.slice(1).join(' '), true),
            8000,
            'saveOrEditAddressbookContact',
          );
          syncedToPhone = true;
        }
      } catch (err) {
        console.warn('[CONTACTS] Sinkronisasi buku alamat dilewati:', err && err.message ? err.message : err);
      }
    }
    const store = readCustomContactsStore();
    const current = Array.isArray(store[activeSessionId]) ? store[activeSessionId] : [];
    store[activeSessionId] = [
      { id: jid, jid, number: digits, name: rawName, createdAt: Date.now() },
      ...current.filter((c) => c.number !== digits),
    ];
    writeCustomContactsStore(store);
    sessionContactsCache.delete(activeSessionId);
    socket.emit('inbox_save_contact_result', {
      ok: true,
      syncedToPhone,
      contact: { id: jid, jid, name: rawName, phoneDigits: digits, profilePicUrl: null, isCustom: true },
    });
  });

  socket.on('inbox_create_group', async (payload = {}) => {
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
    const uniqueDigits = new Set();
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
    const participantJids = [];
    for (const d of uniqueDigits) {
      let jid = `${d}@c.us`;
      if (typeof client.getNumberId === 'function') {
        try {
          const wid = await withTimeout(client.getNumberId(d), 4000, 'createGroup.getNumberId');
          if (wid && wid._serialized) jid = wid._serialized;
        } catch {
          // ignore
        }
      }
      participantJids.push(jid);
    }
    try {
      if (typeof client.createGroup !== 'function') {
        socket.emit('inbox_create_group_result', { ok: false, error: 'Versi whatsapp-web.js ini belum mendukung pembuatan grup otomatis.' });
        return;
      }
      const created = await withTimeout(client.createGroup(title, participantJids), 20000, 'createGroup');
      const groupId =
        typeof created === 'string'
          ? created
          : created && created.gid
            ? typeof created.gid === 'string'
              ? created.gid
              : String(created.gid._serialized || '')
            : '';
      socket.emit('inbox_create_group_result', {
        ok: true,
        groupId,
        title: (created && typeof created === 'object' && created.title) || title,
        participantCount: participantJids.length,
      });
    } catch (err) {
      socket.emit('inbox_create_group_result', { ok: false, error: `Gagal membuat grup: ${err && err.message ? err.message : err}` });
    }
  });

  const normalizeWizardDigits = (raw) => {
    let d = String(raw || '').replace(/[^0-9]/g, '');
    if (!d) return '';
    if (d.startsWith('00')) d = d.slice(2);
    if (d.startsWith('0') && d.length >= 9) d = `62${d.slice(1)}`;
    return d.length >= 7 && d.length <= 16 ? d : '';
  };

  socket.on('wizard_get_groups', async (payload = {}) => {
    const targetSid = activeSessionId;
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
      let groups = [];
      if (client.pupPage && !isPupPageDetached(client) && typeof client.pupPage.evaluate === 'function') {
        const fast = await withTimeout(
          client.pupPage.evaluate(() => {
            const safeReq = (m) => {
              try { return typeof window.require === 'function' ? (window.require(m) || null) : null; } catch { return null; }
            };
            const toArr = (col) => {
              if (!col || typeof col !== 'object') return [];
              if (Array.isArray(col)) return col;
              if (typeof col.getModelsArray === 'function') {
                try { const r = col.getModelsArray(); return Array.isArray(r) ? r : []; } catch { return []; }
              }
              if (Array.isArray(col.models)) return col.models;
              if (Array.isArray(col._models)) return col._models;
              return [];
            };
            const getIdStr = (val) => {
              if (!val) return '';
              if (typeof val === 'string') return val;
              if (typeof val === 'object') {
                if (typeof val._serialized === 'string' && val._serialized) return val._serialized;
                if (typeof val.user === 'string' && typeof val.server === 'string') return `${val.user}@${val.server}`;
              }
              return '';
            };
            const waChatMod = safeReq('WAWebChatCollection');
            const waCols = safeReq('WAWebCollections');
            let chatColl = (waChatMod && waChatMod.ChatCollection) || (waCols && waCols.Chat) || (window.Store && window.Store.Chat) || null;
            let models = toArr(chatColl);
            if (models.length === 0 && Array.isArray(window.webpackChunkwhatsapp_web_client)) {
              try {
                window.webpackChunkwhatsapp_web_client.push([
                  [`__wantap_grp_scan_${Date.now()}`],
                  {},
                  (wpReq) => {
                    if (!wpReq || !wpReq.c) return;
                    for (const mod of Object.values(wpReq.c)) {
                      const exp = mod && mod.exports;
                      if (!exp || typeof exp !== 'object') continue;
                      const candidate = exp.ChatCollection || exp.Chat;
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
              } catch {}
            }
            const out = [];
            const seen = new Set();
            for (const ch of models) {
              const id = getIdStr(ch.id || ch.__x_id);
              if (!id || seen.has(id)) continue;
              const isGroup = Boolean(ch.isGroup || ch.__x_isGroup || id.endsWith('@g.us'));
              if (!isGroup || !id.endsWith('@g.us')) continue;
              seen.add(id);
              const contact = ch.contact || null;
              const rawName = String(
                ch.name || ch.formattedTitle || ch.__x_name || (contact && (contact.name || contact.formattedName)) || 'Grup Tanpa Nama',
              ).trim();
              const gm = ch.groupMetadata || ch.__x_groupMetadata || null;
              const parts = (gm && gm.participants) || ch.participants;
              const partArr = Array.isArray(parts) ? parts : toArr(parts);
              out.push({ id, name: rawName || 'Grup Tanpa Nama', participantCount: partArr.length });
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
      if (groups.length === 0) {
        const chats = await fetchChatsSafely(12000, 'wizard.getChats');
        groups = chats
          .filter((c) => Boolean(c.isGroup || (c.id && String(c.id._serialized || '').endsWith('@g.us'))))
          .map((c) => {
            const pList = (c.groupMetadata && Array.isArray(c.groupMetadata.participants))
              ? c.groupMetadata.participants
              : (Array.isArray(c.participants) ? c.participants : []);
            return {
              id: String((c.id && c.id._serialized) || ''),
              name: String(c.name || 'Grup Tanpa Nama').trim() || 'Grup Tanpa Nama',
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
    } catch (err) {
      if (cachedGroups && cachedGroups.list.length > 0) {
        socket.emit('wizard_groups', { sessionId: targetSid, groups: cachedGroups.list, stale: true });
        return;
      }
      socket.emit('wizard_groups', { sessionId: targetSid, groups: [], error: `Gagal memuat daftar grup: ${err && err.message ? err.message : err}` });
    }
  });

  socket.on('wizard_add_to_group', async (payload = {}) => {
    const targetSid = activeSessionId;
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
      const groupChat = await withTimeout(client.getChatById(groupId), 12000, 'wizard.getGroup');
      if (!groupChat || typeof groupChat.addParticipants !== 'function') {
        socket.emit('wizard_group_result', { sessionId: targetSid, ok: false, mode: 'add', groupId, error: 'Grup tidak ditemukan atau fitur tambah anggota tidak didukung.', results: [] });
        return;
      }
      const groupName = String(groupChat.name || groupId);
      const existingMemberJids = new Set();
      const existingMemberDigits = new Set();
      const registerExisting = (idVal) => {
        const s = typeof idVal === 'string' ? idVal : (idVal && idVal._serialized) || '';
        if (!s) return;
        existingMemberJids.add(s);
        if (s.endsWith('@c.us') || s.endsWith('@s.whatsapp.net')) {
          const d = s.split('@')[0].replace(/[^0-9]/g, '');
          if (d.length >= 7) existingMemberDigits.add(d);
        } else if (s.endsWith('@lid')) {
          const lidHit = lidPhoneCache.get(s) && lidPhoneCache.get(s).digits;
          if (lidHit && lidHit.length >= 7) existingMemberDigits.add(lidHit);
        }
      };
      const rawParts = Array.isArray(groupChat.participants)
        ? groupChat.participants
        : (groupChat.groupMetadata && Array.isArray(groupChat.groupMetadata.participants) ? groupChat.groupMetadata.participants : []);
      for (const p of rawParts) {
        if (p) {
          registerExisting(p.id);
          registerExisting(p.phoneNumber);
        }
      }
      if (client.pupPage && !isPupPageDetached(client)) {
        const domParts = await withTimeout(
          client.pupPage.evaluate((gid) => {
            const safeReq = (m) => { try { return typeof window.require === 'function' ? (window.require(m) || null) : null; } catch { return null; } };
            const getId = (v) => {
              if (!v) return '';
              if (typeof v === 'string') return v;
              if (typeof v._serialized === 'string' && v._serialized) return v._serialized;
              if (typeof v.user === 'string' && typeof v.server === 'string') return `${v.user}@${v.server}`;
              return '';
            };
            const chatColl = (safeReq('WAWebChatCollection') && safeReq('WAWebChatCollection').ChatCollection) || (safeReq('WAWebCollections') && safeReq('WAWebCollections').Chat) || (window.Store && window.Store.Chat) || null;
            const contactColl = (safeReq('WAWebContactCollection') && safeReq('WAWebContactCollection').ContactCollection) || (safeReq('WAWebCollections') && safeReq('WAWebCollections').Contact) || (window.Store && window.Store.Contact) || null;
            if (!chatColl || typeof chatColl.get !== 'function') return [];
            const ch = chatColl.get(gid);
            const gm = ch && ch.groupMetadata;
            const pCol = gm && gm.participants;
            const arr = Array.isArray(pCol) ? pCol : (pCol && typeof pCol.getModelsArray === 'function' ? pCol.getModelsArray() : []);
            const ids = [];
            for (const item of arr) {
              if (!item || typeof item !== 'object') continue;
              const idStr = getId(item.id);
              if (idStr) ids.push(idStr);
              const pnStr = getId(item.phoneNumber || item.__x_phoneNumber);
              if (pnStr) ids.push(pnStr);
              if (idStr.endsWith('@lid') && contactColl && typeof contactColl.get === 'function') {
                try {
                  const c = contactColl.get(idStr);
                  const cPn = getId(c && (c.phoneNumber || c.__x_phoneNumber));
                  if (cPn) ids.push(cPn);
                } catch {}
              }
            }
            return ids;
          }, groupId),
          4000,
          'wizard.groupMembers',
        ).catch(() => []);
        for (const idStr of domParts) registerExisting(idStr);
      }

      const results = [];
      for (let i = 0; i < rawNumbers.length; i += 1) {
        const raw = rawNumbers[i];
        const digits = normalizeWizardDigits(raw);
        if (!digits) {
          const entry = { number: raw, status: 'error', message: 'Format nomor tidak valid.' };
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
              const entry = { number: `+${digits}`, status: 'error', message: 'Nomor tidak terdaftar di WhatsApp.' };
              results.push(entry);
              socket.emit('wizard_group_progress', { sessionId: targetSid, mode: 'add', current: i + 1, total: rawNumbers.length, entry });
              continue;
            }
          } catch (numErr) {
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
          const entry = { number: `+${digits}`, status: 'exists', message: 'Nomor ini sudah ada di grup.' };
          results.push(entry);
          socket.emit('wizard_group_progress', { sessionId: targetSid, mode: 'add', current: i + 1, total: rawNumbers.length, entry });
          continue;
        }
        try {
          const addRes = await withTimeout(groupChat.addParticipants([jid]), 15000, 'wizard.addParticipant');
          const resObj = addRes && typeof addRes === 'object' ? (addRes[jid] || addRes[`${digits}@c.us`] || Object.values(addRes)[0]) : null;
          const codeNum = resObj && resObj.code !== undefined ? Number(resObj.code) : NaN;
          const resMsg = (resObj && typeof resObj.message === 'string') ? resObj.message : (typeof addRes === 'string' ? addRes : '');
          const isAlready = codeNum === 409 || /already|sudah|exist|participant.*present/i.test(resMsg);
          if (isAlready) {
            existingMemberJids.add(jid);
            existingMemberDigits.add(digits);
            const entry = { number: `+${digits}`, status: 'exists', message: 'Nomor ini sudah ada di grup.' };
            results.push(entry);
            socket.emit('wizard_group_progress', { sessionId: targetSid, mode: 'add', current: i + 1, total: rawNumbers.length, entry });
          } else if (Number.isFinite(codeNum) && codeNum !== 200) {
            const reason =
              codeNum === 403
                ? 'Privasi nomor menolak undangan grup.'
                : codeNum === 404
                  ? 'Nomor tidak ditemukan.'
                  : (codeNum === 408 || /invite/i.test(resMsg))
                    ? 'Nomor memerlukan tautan undangan grup.'
                    : resMsg || `Gagal (kode ${codeNum}).`;
            const entry = { number: `+${digits}`, status: 'error', message: reason };
            results.push(entry);
            socket.emit('wizard_group_progress', { sessionId: targetSid, mode: 'add', current: i + 1, total: rawNumbers.length, entry });
          } else {
            existingMemberJids.add(jid);
            existingMemberDigits.add(digits);
            const entry = { number: `+${digits}`, status: 'success', message: 'Berhasil ditambahkan ke grup.' };
            results.push(entry);
            socket.emit('wizard_group_progress', { sessionId: targetSid, mode: 'add', current: i + 1, total: rawNumbers.length, entry });
          }
        } catch (err) {
          const msg = String((err && err.message) || err || '');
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
            const entry = { number: `+${digits}`, status: 'exists', message: 'Nomor ini sudah ada di grup.' };
            results.push(entry);
            socket.emit('wizard_group_progress', { sessionId: targetSid, mode: 'add', current: i + 1, total: rawNumbers.length, entry });
          } else {
            const entry = { number: `+${digits}`, status: 'error', message: `Gagal: ${msg.slice(0, 120)}` };
            results.push(entry);
            socket.emit('wizard_group_progress', { sessionId: targetSid, mode: 'add', current: i + 1, total: rawNumbers.length, entry });
          }
        }
        if (i < rawNumbers.length - 1) await new Promise((r) => setTimeout(r, 1200));
      }
      sessionGroupsCache.delete(targetSid);
      socket.emit('wizard_group_result', {
        sessionId: targetSid,
        ok: results.some((r) => r.status === 'success' || r.status === 'exists'),
        mode: 'add',
        groupId,
        groupName,
        results,
      });
    } catch (err) {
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
      socket.emit('wizard_group_result', { sessionId: targetSid, ok: false, mode: 'add', groupId, error: `Gagal memproses grup: ${err && err.message ? err.message : err}`, results: [] });
    }
  });

  socket.on('wizard_create_group_bulk', async (payload = {}) => {
    const targetSid = activeSessionId;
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
    const results = [];
    const jidToLabel = new Map();
    const validJids = [];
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
          // fallback @c.us
        }
      }
      if (valid && !jidToLabel.has(jid)) {
        jidToLabel.set(jid, `+${digits}`);
        validJids.push(jid);
      }
      socket.emit('wizard_group_progress', { sessionId: targetSid, mode: 'create', current: i + 1, total: rawNumbers.length });
    }
    if (validJids.length === 0) {
      socket.emit('wizard_group_result', { sessionId: targetSid, ok: false, mode: 'create', groupName: title, error: 'Tidak ada nomor valid untuk membuat grup.', results });
      return;
    }
    try {
      const created = await withTimeout(client.createGroup(title, validJids), 25000, 'wizard.createGroup');
      const groupId =
        typeof created === 'string'
          ? created
          : (created && created.gid)
            ? (typeof created.gid === 'string' ? created.gid : String(created.gid._serialized || ''))
            : '';
      const groupName = (created && typeof created === 'object' && created.title) || title;
      const missing = (created && typeof created === 'object' && created.missingParticipants) ? created.missingParticipants : {};
      for (const jid of validJids) {
        const label = jidToLabel.get(jid) || jid;
        const miss = missing[jid];
        if (miss !== undefined) {
          const code = (miss && typeof miss === 'object') ? miss.code : (typeof miss === 'number' ? miss : undefined);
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
    } catch (err) {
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
      socket.emit('wizard_group_result', { sessionId: targetSid, ok: false, mode: 'create', groupName: title, error: `Gagal membuat grup: ${err && err.message ? err.message : err}`, results });
    }
  });

  socket.on('inbox_get_stories', async (payload = {}) => {
    const targetSid = activeSessionId;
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
    const existingJob = storiesFetchInFlight.get(targetSid);
    if (existingJob) {
      const res = await existingJob;
      socket.emit('inbox_stories', { sessionId: targetSid, ...res });
      return;
    }
    const job = (async () => {
      try {
        const rawGroups = [];
        let evaluatedTimedOut = false;
        const localNameByDigits = new Map();
        const localNameByJid = new Map();
        const isReadableName = (v) => {
          if (typeof v !== 'string') return false;
          const s = v.trim();
          return Boolean(s && s !== 'Kontak' && !/^[+0-9\s\-()]+$/.test(s));
        };
        const registerLocalName = (jid, digits, nm) => {
          if (!isReadableName(nm)) return;
          const clean = nm.trim();
          if (jid && !localNameByJid.has(jid)) localNameByJid.set(jid, clean);
          if (digits && digits.length >= 7 && !localNameByDigits.has(digits)) localNameByDigits.set(digits, clean);
        };
        try {
          const cStore = readCustomContactsStore();
          const customArr = Array.isArray(cStore[targetSid]) ? cStore[targetSid] : [];
          for (const c of customArr) registerLocalName(String(c.jid || ''), String(c.number || '').replace(/[^0-9]/g, ''), String(c.name || ''));
        } catch {
          // ignore
        }
        const cachedContacts = sessionContactsCache.get(targetSid);
        if (cachedContacts && Array.isArray(cachedContacts.list)) {
          for (const c of cachedContacts.list) registerLocalName(String(c.jid || ''), String(c.phoneDigits || '').replace(/[^0-9]/g, ''), String(c.name || ''));
        }
        const pickBestStoryName = (authorId, phoneDigits, candidateName) => {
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
              const safeReq = (mod) => {
                try {
                  return typeof window.require === 'function' ? window.require(mod) : null;
                } catch {
                  return null;
                }
              };
              const toArr = (col) => {
                if (!col || typeof col !== 'object') return [];
                if (Array.isArray(col)) return col;
                if (typeof col.getModelsArray === 'function') {
                  try {
                    const r = col.getModelsArray();
                    return Array.isArray(r) ? r : [];
                  } catch {
                    return [];
                  }
                }
                if (Array.isArray(col.models)) return col.models;
                if (Array.isArray(col._models)) return col._models;
                if (col.byId && typeof col.byId === 'object') {
                  return Object.values(col.byId).filter((v) => Boolean(v && typeof v === 'object'));
                }
                return [];
              };
              const getIdStr = (val) => {
                if (!val) return '';
                if (typeof val === 'string') return val;
                if (typeof val === 'object') {
                  if (typeof val._serialized === 'string' && val._serialized) return val._serialized;
                  if (typeof val.user === 'string' && typeof val.server === 'string') return `${val.user}@${val.server}`;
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
                (waContactMod && waContactMod.ContactCollection) ||
                (waCollections && waCollections.Contact) ||
                (window.Store && window.Store.Contact) ||
                null;
              const chatCollEarly =
                (waChatMod && waChatMod.ChatCollection) ||
                (waCollections && waCollections.Chat) ||
                (window.Store && window.Store.Chat) ||
                null;
              const lidUtils = (window.Store && window.Store.LidUtils) || waLidUtilsMod || null;
              const apiContact = (window.Store && window.Store.ApiContact) || waApiContactMod || null;
              const widFactory = (window.Store && window.Store.WidFactory) || waWidFactoryMod || null;
              const isRealName = (v) => {
                if (typeof v !== 'string') return '';
                const s = v.trim();
                return s && s !== 'Kontak' && !/^[+0-9\s\-()]+$/.test(s) ? s : '';
              };
              const lidDigitsMap = new Map();
              const resolveAuthorPhoneDigits = async (authorId, contactObj) => {
                if (authorId.endsWith('@c.us') || authorId.endsWith('@s.whatsapp.net')) return authorId.split('@')[0].replace(/[^0-9]/g, '');
                if (!authorId.endsWith('@lid')) return '';
                if (lidDigitsMap.has(authorId)) return lidDigitsMap.get(authorId) || '';
                let digits = '';
                const checkObj = (c) => {
                  if (!c || digits) return;
                  const pnStr = getIdStr(c.phoneNumber || c.__x_phoneNumber || c.pn);
                  if (pnStr && (pnStr.endsWith('@c.us') || pnStr.endsWith('@s.whatsapp.net'))) digits = pnStr.split('@')[0].replace(/[^0-9]/g, '');
                };
                checkObj(contactObj);
                if (!digits && contactColl && typeof contactColl.get === 'function') {
                  try { checkObj(contactColl.get(authorId)); } catch {}
                }
                if (!digits && (lidUtils || apiContact)) {
                  let wid = authorId;
                  if (widFactory && typeof widFactory.createWid === 'function') {
                    try { wid = widFactory.createWid(authorId); } catch { wid = authorId; }
                  }
                  if (!digits && lidUtils && typeof lidUtils.getPhoneNumber === 'function') {
                    try {
                      const pnStr = getIdStr(await lidUtils.getPhoneNumber(wid));
                      if (pnStr && !pnStr.endsWith('@lid')) digits = pnStr.split('@')[0].replace(/[^0-9]/g, '');
                    } catch {}
                  }
                  if (!digits && apiContact && typeof apiContact.getPhoneNumber === 'function') {
                    try {
                      const pnStr = getIdStr(await apiContact.getPhoneNumber(wid));
                      if (pnStr && !pnStr.endsWith('@lid')) digits = pnStr.split('@')[0].replace(/[^0-9]/g, '');
                    } catch {}
                  }
                }
                lidDigitsMap.set(authorId, digits);
                return digits;
              };
              const resolveName = (authorId, fallbackObj, resolvedDigits) => {
                const pick = (c) =>
                  c
                    ? isRealName(c.name) ||
                      isRealName(c.shortName) ||
                      isRealName(c.pushname) ||
                      isRealName(c.formattedName) ||
                      isRealName(c.verifiedName) ||
                      isRealName(c.formattedTitle) ||
                      ''
                    : '';
                const direct = pick(fallbackObj);
                if (direct) return direct;
                const ids = [authorId];
                if (resolvedDigits) ids.push(`${resolvedDigits}@c.us`, `${resolvedDigits}@s.whatsapp.net`);
                for (const id of ids) {
                  if (contactColl && typeof contactColl.get === 'function') {
                    try { const r = pick(contactColl.get(id)); if (r) return r; } catch {}
                  }
                  if (chatCollEarly && typeof chatCollEarly.get === 'function') {
                    try {
                      const ch = chatCollEarly.get(id);
                      const r = pick(ch) || pick(ch && ch.contact);
                      if (r) return r;
                    } catch {}
                  }
                }
                return '';
              };
              const grouped = new Map();
              const upsertStoryMsg = (authorRaw, m, contactObj, parentUnread) => {
                if (!authorRaw || authorRaw === 'status@broadcast' || authorRaw.endsWith('@newsletter')) return;
                const idRaw = getIdStr(m.id || m.__x_id);
                if (!idRaw) return;
                const idObj = m.id && typeof m.id === 'object' ? m.id : {};
                const type = String(m.type || m.__x_type || 'chat');
                if (type === 'revoked' || type === 'gp2' || type === 'e2e_notification' || type === 'protocol') return;
                const rawBg = m.backgroundColor !== undefined ? m.backgroundColor : m.__x_backgroundColor;
                const bgHex =
                  typeof rawBg === 'number'
                    ? `#${(rawBg & 0xffffff).toString(16).padStart(6, '0')}`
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
                let inlineThumb = null;
                if (hasMedia) {
                  const prevB64 = m.mediaData && m.mediaData.preview && typeof m.mediaData.preview._b64 === 'string' ? m.mediaData.preview._b64 : '';
                  const bodyB64 = !prevB64 && rawBody.length > 80 && rawBody.length < 48000 && !rawBody.includes(' ') ? rawBody : '';
                  const chosenB64 = prevB64 && prevB64.length < 48000 ? prevB64 : bodyB64;
                  if (chosenB64) inlineThumb = `data:image/jpeg;base64,${chosenB64}`;
                }

                let g = grouped.get(authorRaw);
                if (!g) {
                  const phoneDigits = authorRaw.endsWith('@c.us') ? authorRaw.split('@')[0].replace(/[^0-9]/g, '') : '';
                  const resolvedName = resolveName(authorRaw, contactObj);
                  g = {
                    authorId: authorRaw,
                    name: resolvedName || (phoneDigits ? `+${phoneDigits}` : 'Kontak'),
                    phoneDigits,
                    unreadHint: Boolean(parentUnread),
                    itemsMap: new Map(),
                  };
                  grouped.set(authorRaw, g);
                } else if (g.name === 'Kontak' || g.name.startsWith('+')) {
                  const better = resolveName(authorRaw, contactObj);
                  if (better) g.name = better;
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

              const statusCollections = [];
              const maybePush = (c) => {
                if (c && typeof c === 'object' && !statusCollections.includes(c)) statusCollections.push(c);
              };
              const waStatusV3Mod = safeReq('WAWebStatusV3Collection');
              const waStatusUtilsMod = safeReq('WAWebStatusUtils');
              maybePush(window.Store && window.Store.StatusV3);
              maybePush(window.Store && window.Store.Status);
              maybePush(waStatusMod && waStatusMod.StatusV3Collection);
              maybePush(waStatusMod && waStatusMod.StatusCollection);
              maybePush(waStatusV3Mod && waStatusV3Mod.StatusV3Collection);
              maybePush(waStatusV3Mod && waStatusV3Mod.StatusCollection);
              maybePush(waStatusUtilsMod && waStatusUtilsMod.StatusV3Collection);
              maybePush(waCollections && waCollections.StatusV3);
              maybePush(waCollections && waCollections.Status);

              const scanStatusCollections = (scList) => {
                for (const sc of scList) {
                  const entries = toArr(sc);
                  if (typeof sc.getMyStatus === 'function') {
                    try {
                      const mine = sc.getMyStatus();
                      if (mine && !entries.includes(mine)) entries.unshift(mine);
                    } catch {}
                  }
                  if (entries.length === 0) {
                    for (const fnName of ['load', 'fetch', 'sync', 'getStatus', 'fetchStatus']) {
                      if (typeof sc[fnName] === 'function') {
                        try {
                          const res = sc[fnName]();
                          if (Array.isArray(res)) entries.push(...res);
                          else entries.push(...toArr(sc));
                          if (entries.length > 0) break;
                        } catch {}
                      }
                    }
                  }
                  for (const entry of entries) {
                    const authorRaw = getIdStr(entry.id || entry.__x_id || entry.author || entry.contact);
                    if (!authorRaw || authorRaw === 'status@broadcast') continue;
                    const parentUnread =
                      typeof entry.unreadCount === 'number' ? entry.unreadCount > 0 : typeof entry.hasUnread === 'boolean' ? entry.hasUnread : undefined;
                    const msgList = toArr(entry.msgs || entry.messages || entry.statusMessages || entry.__x_msgs);
                    for (const m of msgList.slice(-25)) {
                      upsertStoryMsg(authorRaw, m, entry.contact || entry.senderObj || null, parentUnread);
                    }
                    for (const sk of ['msg', 'latestStatus', '__x_latestStatus', 'lastMessage', 'lastReceivedKey']) {
                      if (entry[sk] && typeof entry[sk] === 'object') {
                        upsertStoryMsg(authorRaw, entry[sk], entry.contact || entry.senderObj || null, parentUnread);
                      }
                    }
                  }
                }
              };

              scanStatusCollections(statusCollections);

              if (grouped.size === 0) {
                const extraColls = [];
                const maybePushExtra = (c) => {
                  if (c && typeof c === 'object' && !statusCollections.includes(c) && !extraColls.includes(c)) extraColls.push(c);
                };
                try {
                  const wpChunk = window.webpackChunkwhatsapp_web_client;
                  if (Array.isArray(wpChunk)) {
                    wpChunk.push([
                      [`__wantap_status_scan_${Date.now()}`],
                      {},
                      (wpReq) => {
                        if (!wpReq || !wpReq.c) return;
                        for (const mod of Object.values(wpReq.c)) {
                          const exp = mod && mod.exports;
                          if (!exp || typeof exp !== 'object') continue;
                          if (exp.StatusV3Collection) maybePushExtra(exp.StatusV3Collection);
                          if (exp.StatusCollection) maybePushExtra(exp.StatusCollection);
                          if (exp.StatusV4Collection) maybePushExtra(exp.StatusV4Collection);
                          for (const [k, val] of Object.entries(exp)) {
                            if (val && typeof val === 'object') {
                              if (
                                (typeof val.getMyStatus === 'function' && typeof val.getModelsArray === 'function') ||
                                (/status.*collection/i.test(k) && typeof val.getModelsArray === 'function')
                              ) {
                                maybePushExtra(val);
                              }
                            }
                          }
                        }
                      },
                    ]);
                  }
                } catch {}
                if (extraColls.length > 0) {
                  statusCollections.push(...extraColls);
                  scanStatusCollections(extraColls);
                }
              }

              if (grouped.size === 0 && statusCollections.length > 0) {
                for (const sc of statusCollections.slice(0, 4)) {
                  for (const fnName of ['load', 'fetch', 'sync']) {
                    if (typeof sc[fnName] === 'function') {
                      try {
                        await Promise.race([Promise.resolve(sc[fnName]()), new Promise((r) => setTimeout(r, 1500))]);
                        scanStatusCollections([sc]);
                        if (grouped.size > 0) break;
                      } catch {}
                    }
                  }
                  if (grouped.size > 0) break;
                }
              }
              const layerACount = grouped.size;

              const chatColl =
                (waChatMod && waChatMod.ChatCollection) ||
                (waCollections && waCollections.Chat) ||
                (window.Store && window.Store.Chat) ||
                null;
              const statusChats = [];
              if (chatColl && typeof chatColl.get === 'function') {
                try {
                  const direct = chatColl.get('status@broadcast');
                  if (direct) statusChats.push(direct);
                } catch {}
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
                      await Promise.race([Promise.resolve(statusChat.loadEarlierMsgs()), new Promise((r) => setTimeout(r, 1600))]);
                      msgList = toArr(statusChat.msgs || statusChat.messages);
                    } catch {}
                  }
                  for (const m of msgList.slice(-150)) {
                    const authorRaw = getIdStr(m.author || m.__x_author || m.from || (m.senderObj && m.senderObj.id));
                    upsertStoryMsg(authorRaw, m, m.senderObj || null);
                  }
                } catch {}
              }
              const layerBCount = grouped.size - layerACount;

              const msgColl =
                (waMsgMod && waMsgMod.MsgCollection) ||
                (waCollections && waCollections.Msg) ||
                (window.Store && window.Store.Msg) ||
                null;
              const allMsgs = toArr(msgColl);
              for (const m of allMsgs) {
                const idRaw = getIdStr(m.id || m.__x_id);
                const remoteStr = getIdStr((m.id && typeof m.id === 'object' ? m.id.remote : null) || m.to);
                const fromStr = getIdStr(m.from);
                const isStatusMsg = Boolean(
                  m.isStatus || m.isStatusV3 || remoteStr === 'status@broadcast' || fromStr === 'status@broadcast' || idRaw.includes('status@broadcast'),
                );
                if (!isStatusMsg) continue;
                const authorRaw = getIdStr(m.author || m.__x_author || (m.senderObj && m.senderObj.id) || (fromStr !== 'status@broadcast' ? fromStr : ''));
                upsertStoryMsg(authorRaw, m, m.senderObj || null);
              }
              const layerCCount = grouped.size - layerACount - layerBCount;

              let layerDCount = 0;
              if (grouped.size === 0 && typeof indexedDB !== 'undefined' && typeof indexedDB.open === 'function') {
                try {
                  const beforeD = grouped.size;
                  await Promise.race([
                    new Promise((resolve) => {
                      let settled = false;
                      const done = () => { if (!settled) { settled = true; resolve(); } };
                      const req = indexedDB.open('model-storage');
                      req.onerror = done;
                      req.onblocked = done;
                      req.onsuccess = () => {
                        try {
                          const db = req.result;
                          const storeNames = Array.from(db.objectStoreNames || []).filter((n) => /(msg|message|status)/i.test(n)).slice(0, 3);
                          if (!storeNames.length) { db.close(); done(); return; }
                          const cutoffSec = Math.floor(Date.now() / 1000) - 48 * 3600;
                          let remaining = storeNames.length;
                          const finishOne = () => {
                            remaining -= 1;
                            if (remaining <= 0) { try { db.close(); } catch {} done(); }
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
                                if (!cursor || scanned >= 800) { finishOne(); return; }
                                scanned += 1;
                                const val = cursor.value;
                                if (val && typeof val === 'object') {
                                  const idStr = getIdStr(val.id);
                                  const fromStr = getIdStr(val.from);
                                  const toStr = getIdStr(val.to);
                                  const rawT = Number(val.t || val.timestamp || 0);
                                  const tSec = rawT > 1e12 ? Math.floor(rawT / 1000) : rawT;
                                  const isSt = Boolean(
                                    sn.toLowerCase().includes('status') ||
                                      val.isStatus || val.isStatusV3 ||
                                      idStr.includes('status@broadcast') ||
                                      fromStr === 'status@broadcast' ||
                                      toStr === 'status@broadcast',
                                  );
                                  if (isSt && (!tSec || tSec >= cutoffSec)) {
                                    const authorRaw = getIdStr(val.author || (fromStr !== 'status@broadcast' ? fromStr : '') || val.sender);
                                    if (authorRaw && authorRaw !== 'status@broadcast') upsertStoryMsg(authorRaw, val, null);
                                  }
                                }
                                cursor.continue();
                              };
                            } catch { finishOne(); }
                          }
                        } catch { done(); }
                      };
                    }),
                    new Promise((resolve) => setTimeout(resolve, 2600)),
                  ]);
                  layerDCount = grouped.size - beforeD;
                } catch {}
              }

              const out = [];
              for (const g of grouped.values()) {
                const items = Array.from(g.itemsMap.values()).sort((a, b) => a.timestamp - b.timestamp).slice(-15);
                if (!items.length) continue;
                const resolvedDigits = g.phoneDigits || (await resolveAuthorPhoneDigits(g.authorId));
                const betterName = isRealName(g.name) || resolveName(g.authorId, null, resolvedDigits);
                out.push({
                  authorId: g.authorId,
                  name: betterName || (resolvedDigits ? `+${resolvedDigits}` : 'Kontak'),
                  phoneDigits: resolvedDigits,
                  hasUnviewed: items.some((it) => !it.viewed && !it.isFromMe) || g.unreadHint,
                  latestTimestamp: items[items.length - 1].timestamp || 0,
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
            const diag = evaluated.diag || {};
            console.log(
              `[STORIES][${targetSid}] colls=${diag.colls} A=${diag.layerA} B=${diag.layerB} C=${diag.layerC} D=${diag.layerD} msgs=${diag.msgCollSize} total=${(evaluated.groups || []).length}`,
            );
            for (const g of evaluated.groups || []) {
              const picHit = rtSnap && rtSnap.profilePicCache && (rtSnap.profilePicCache.get(g.authorId) || (g.phoneDigits ? rtSnap.profilePicCache.get(`${g.phoneDigits}@c.us`) : null));
              const lidHit = !g.phoneDigits && g.authorId.endsWith('@lid') && lidPhoneCache.get(g.authorId) ? lidPhoneCache.get(g.authorId).digits : '';
              const resolvedDigits = g.phoneDigits || lidHit || '';
              rawGroups.push({
                ...g,
                phoneDigits: resolvedDigits,
                name: pickBestStoryName(g.authorId, resolvedDigits, g.name),
                profilePicUrl: (picHit && picHit.url) || null,
              });
            }
          }
        }
        if (evaluatedTimedOut && cached && cached.list.length > 0) {
          return { stories: cached.list, stale: true };
        }
        const liveMap = sessionLiveStoriesMap.get(targetSid);
        let layerECount = 0;
        if (liveMap && liveMap.size > 0) {
          const cutoffSec = Math.floor((Date.now() - LIVE_STORY_TTL_MS) / 1000);
          for (const [k, entry] of liveMap.entries()) {
            if (entry.item.timestamp > 0 && entry.item.timestamp < cutoffSec) { liveMap.delete(k); continue; }
            layerECount += 1;
            const resolvedDigits = entry.phoneDigits || (entry.authorId.endsWith('@lid') && lidPhoneCache.get(entry.authorId) ? lidPhoneCache.get(entry.authorId).digits : '');
            const picHit = rtSnap && rtSnap.profilePicCache && (rtSnap.profilePicCache.get(entry.authorId) || (resolvedDigits ? rtSnap.profilePicCache.get(`${resolvedDigits}@c.us`) : null));
            rawGroups.push({
              authorId: entry.authorId,
              name: pickBestStoryName(entry.authorId, resolvedDigits, entry.name),
              phoneDigits: resolvedDigits,
              profilePicUrl: (picHit && picHit.url) || null,
              hasUnviewed: !entry.item.viewed && !entry.item.isFromMe,
              latestTimestamp: entry.item.timestamp,
              items: [entry.item],
            });
          }
          if (layerECount > 0) console.log(`[STORIES][${targetSid}] LayerE(live)=${layerECount}`);
        }
        // Layer F: Buka sementara tab Status di DOM WhatsApp Web untuk memaksa hidrasi & scrape daftar Terbaru + Telah dilihat
        if (rawGroups.length === 0 && !currentScan.isActive && !currentSend.isActive && client && client.pupPage && !isPupPageDetached(client)) {
          const hydrated = await withTimeout(
            client.pupPage.evaluate(async () => {
              const findNavBtn = (patterns, testIds, iconMatches) => {
                for (const tid of testIds) {
                  const el = document.querySelector(`[data-testid="${tid}"]`);
                  if (el) return el.closest('button, [role="button"]') || el;
                }
                const buttons = Array.from(document.querySelectorAll('button, [role="button"], [role="tab"]'));
                for (const btn of buttons) {
                  const lbl = `${btn.getAttribute('aria-label') || ''} ${btn.getAttribute('title') || ''}`.trim();
                  if (lbl && patterns.some((re) => re.test(lbl))) return btn;
                }
                for (const ic of iconMatches) {
                  const iconEl = document.querySelector(`[data-icon*="${ic}"]`);
                  if (iconEl) return iconEl.closest('button, [role="button"], [role="tab"]') || iconEl;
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
              const toArr = (col) => {
                if (!col || typeof col !== 'object') return [];
                if (Array.isArray(col)) return col;
                if (typeof col.getModelsArray === 'function') {
                  try { const r = col.getModelsArray(); return Array.isArray(r) ? r : []; } catch { return []; }
                }
                if (Array.isArray(col.models)) return col.models;
                if (Array.isArray(col._models)) return col._models;
                return [];
              };
              const getIdStr = (val) => {
                if (!val) return '';
                if (typeof val === 'string') return val;
                if (typeof val._serialized === 'string' && val._serialized) return val._serialized;
                if (typeof val.user === 'string' && typeof val.server === 'string') return `${val.user}@${val.server}`;
                return '';
              };
              const readStoreStatuses = () => {
                const safeReq = (n) => { try { return typeof window.require === 'function' ? window.require(n) : null; } catch { return null; } };
                const colls = [
                  window.Store && window.Store.StatusV3,
                  window.Store && window.Store.Status,
                  safeReq('WAWebStatusCollection') && safeReq('WAWebStatusCollection').StatusV3Collection,
                  safeReq('WAWebStatusCollection') && safeReq('WAWebStatusCollection').StatusCollection,
                  safeReq('WAWebStatusV3Collection') && safeReq('WAWebStatusV3Collection').StatusV3Collection,
                  safeReq('WAWebCollections') && safeReq('WAWebCollections').StatusV3,
                ].filter(Boolean);
                const found = [];
                for (const sc of colls) {
                  for (const entry of toArr(sc)) {
                    const authorId = getIdStr(entry.id || entry.__x_id || entry.author);
                    if (!authorId || authorId === 'status@broadcast') continue;
                    const msgs = toArr(entry.msgs || entry.messages || entry.__x_msgs);
                    if (!msgs.length) continue;
                    const contact = entry.contact || entry.senderObj || {};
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

                const domGroups = [];
                const panel = document.querySelector('#pane-side, [data-testid="status-list"], [role="region"], aside') || document.body;
                const nodes = Array.from(panel.querySelectorAll('div, span, h2, h3, [role="listitem"], [role="button"]'));
                let currentViewed = false;
                let sawSection = false;
                const seenNames = new Set();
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
                if (chatsBtn) { try { chatsBtn.click(); } catch {} }
              }
            }),
            7000,
            'hydrateStatusTab',
          ).catch(() => null);
          if (hydrated && Array.isArray(hydrated.groups) && hydrated.groups.length > 0) {
            console.log(`[STORIES][${targetSid}] LayerF(${hydrated.mode})=${hydrated.groups.length}`);
            for (const g of hydrated.groups) {
              const picHit = rtSnap && rtSnap.profilePicCache && (rtSnap.profilePicCache.get(g.authorId) || (g.phoneDigits ? rtSnap.profilePicCache.get(`${g.phoneDigits}@c.us`) : null));
              rawGroups.push({
                ...g,
                name: pickBestStoryName(g.authorId, g.phoneDigits, g.name),
                profilePicUrl: g.profilePicUrl || (picHit && picHit.url) || null,
              });
            }
          }
        }
        if (rawGroups.length === 0 && client && typeof client.getChatById === 'function') {
          try {
            const statusChat = await withTimeout(client.getChatById('status@broadcast'), 5000, 'statusChat');
            if (statusChat && typeof statusChat.fetchMessages === 'function') {
              const msgs = await withTimeout(statusChat.fetchMessages({ limit: 80 }), 6500, 'statusMessages');
              const map = new Map();
              for (const m of msgs) {
                const authorId = String(m.author || m.from || '');
                if (!authorId || authorId === 'status@broadcast') continue;
                const phoneDigits = authorId.endsWith('@c.us') ? authorId.split('@')[0].replace(/[^0-9]/g, '') : '';
                let g = map.get(authorId);
                if (!g) {
                  const resolvedDigits = phoneDigits || (authorId.endsWith('@lid') && lidPhoneCache.get(authorId) ? lidPhoneCache.get(authorId).digits : '');
                  const picHit = rtSnap && rtSnap.profilePicCache && (rtSnap.profilePicCache.get(authorId) || (resolvedDigits ? rtSnap.profilePicCache.get(`${resolvedDigits}@c.us`) : null));
                  g = {
                    authorId,
                    name: pickBestStoryName(authorId, resolvedDigits, ''),
                    phoneDigits: resolvedDigits,
                    profilePicUrl: (picHit && picHit.url) || null,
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
                  id: String((m.id && m.id._serialized) || ''),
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
            // ignore
          }
        }
        const mergedByKey = new Map();
        for (const g of rawGroups) {
          const mergeKey = g.phoneDigits && g.phoneDigits.length >= 7 ? `pn:${g.phoneDigits}` : `id:${g.authorId}`;
          const existing = mergedByKey.get(mergeKey);
          if (!existing) {
            mergedByKey.set(mergeKey, { ...g, name: pickBestStoryName(g.authorId, g.phoneDigits, g.name) });
          } else {
            const seenIds = new Set(existing.items.map((it) => it.id));
            for (const it of g.items) { if (!seenIds.has(it.id)) existing.items.push(it); }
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
          sessionStoriesCache.set(targetSid, { list: [], expiresAt: Date.now() + STORY_EMPTY_CACHE_TTL_MS });
        }
        if (rawGroups.length > 0) {
          (async () => {
            try {
              const updates = [];
              const lidAuthors = rawGroups.filter((g) => !g.phoneDigits && g.authorId.endsWith('@lid')).map((g) => g.authorId);
              if (lidAuthors.length > 0) {
                await resolveLidPhonesBatch(lidAuthors).catch(() => new Map());
                for (const g of rawGroups) {
                  if (!g.phoneDigits && g.authorId.endsWith('@lid')) {
                    const cachedLid = lidPhoneCache.get(g.authorId);
                    if (cachedLid && cachedLid.digits) {
                      g.phoneDigits = cachedLid.digits;
                      g.name = pickBestStoryName(g.authorId, cachedLid.digits, g.name);
                      updates.push({ authorId: g.authorId, name: g.name, phoneDigits: g.phoneDigits });
                    }
                  }
                }
              }
              const needNames = rawGroups.filter((g) => !isReadableName(g.name) && (g.phoneDigits || g.authorId)).slice(0, 15);
              if (needNames.length > 0 && client && typeof client.getContactById === 'function') {
                for (const g of needNames) {
                  if (targetSid !== activeSessionId) break;
                  try {
                    const lookupId = g.phoneDigits ? `${g.phoneDigits}@c.us` : g.authorId;
                    const cObj = await withTimeout(client.getContactById(lookupId), 2000, 'storyContactName');
                    const realName = String((cObj && (cObj.name || cObj.shortName || cObj.pushname)) || '').trim();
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
              // ignore
            }
          })();
        }
        return { stories: rawGroups };
      } catch (err) {
        if (cached && cached.list.length > 0) return { stories: cached.list, stale: true };
        return { stories: [], error: `Gagal memuat status/story: ${err && err.message ? err.message : err}` };
      }
    })();
    storiesFetchInFlight.set(targetSid, job);
    try {
      const result = await job;
      socket.emit('inbox_stories', { sessionId: targetSid, ...result });
    } finally {
      if (storiesFetchInFlight.get(targetSid) === job) storiesFetchInFlight.delete(targetSid);
    }
  });

  socket.on('inbox_get_story_media', async (payload = {}) => {
    const targetSid = activeSessionId;
    const storyId = typeof payload.storyId === 'string' ? payload.storyId : '';
    if (!client || !isClientReady || !storyId) {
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
      socket.emit('inbox_story_media', { sessionId: targetSid, storyId, mimetype: hit.mimetype, dataUrl: hit.dataUrl, cached: true });
      return;
    }
    const existingMediaJob = storyMediaInFlight.get(cacheKey);
    if (existingMediaJob) {
      const res = await existingMediaJob;
      socket.emit('inbox_story_media', { sessionId: targetSid, ...res });
      return;
    }
    const mediaJob = (async () => {
      try {
        let targetMsg = null;
        if (client && typeof client.getMessageById === 'function') {
          targetMsg = (await withTimeout(client.getMessageById(storyId), 4500, 'story.getMessageById').catch(() => null)) || null;
        }
        if (!targetMsg && client && typeof client.getChatById === 'function') {
          const statusChat = await withTimeout(client.getChatById('status@broadcast'), 5000, 'story.statusChat').catch(() => null);
          if (statusChat && typeof statusChat.fetchMessages === 'function') {
            const list = await withTimeout(statusChat.fetchMessages({ limit: 60 }), 6000, 'story.fetchMessages').catch(() => []);
            targetMsg = list.find((m) => m.id && m.id._serialized === storyId) || null;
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
        if (client && client.pupPage && !isPupPageDetached(client)) {
          const evalMedia = await withTimeout(
            client.pupPage.evaluate(async (idStr) => {
              const safeReq = (mod) => {
                try {
                  return typeof window.require === 'function' ? window.require(mod) : null;
                } catch {
                  return null;
                }
              };
              const waCollections = safeReq('WAWebCollections');
              const waMsgMod = safeReq('WAWebMsgCollection');
              const waStatusMod = safeReq('WAWebStatusCollection');
              const msgColl =
                (waMsgMod && waMsgMod.MsgCollection) ||
                (waCollections && waCollections.Msg) ||
                (window.Store && window.Store.Msg) ||
                null;
              let msg = null;
              if (msgColl && typeof msgColl.get === 'function') {
                try {
                  msg = msgColl.get(idStr) || null;
                } catch {
                  msg = null;
                }
              }
              if (!msg) {
                const sc =
                  (window.Store && (window.Store.StatusV3 || window.Store.Status)) ||
                  (waStatusMod && (waStatusMod.StatusV3Collection || waStatusMod.StatusCollection)) ||
                  null;
                const models = sc && typeof sc.getModelsArray === 'function' ? sc.getModelsArray() : [];
                for (const entry of models) {
                  const arr = entry.msgs && typeof entry.msgs.getModelsArray === 'function' ? entry.msgs.getModelsArray() : [];
                  const found = arr.find((m) => String((m.id && m.id._serialized) || m.id || '') === idStr);
                  if (found) {
                    msg = found;
                    break;
                  }
                }
              }
              if (!msg) return null;
              if (typeof msg.downloadMedia === 'function') {
                try {
                  await msg.downloadMedia({ rmrReason: 1 });
                } catch {
                  // ignore
                }
              }
              const mediaData = msg.mediaData || {};
              const thumb = typeof msg.body === 'string' && msg.body.length > 64 && !msg.body.includes(' ') ? msg.body : '';
              const b64 = (mediaData.preview && mediaData.preview._b64) || thumb;
              if (!b64) return null;
              const rawMime = String(msg.mimetype || mediaData.mimetype || 'image/jpeg').split(';')[0].trim().toLowerCase();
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
      } catch (err) {
        return { storyId, error: `Gagal mengunduh media status: ${err && err.message ? err.message : err}` };
      }
    })();
    storyMediaInFlight.set(cacheKey, mediaJob);
    try {
      const res = await mediaJob;
      socket.emit('inbox_story_media', { sessionId: targetSid, ...res });
    } finally {
      if (storyMediaInFlight.get(cacheKey) === mediaJob) storyMediaInFlight.delete(cacheKey);
    }
  });

  socket.on('inbox_get_media', async (payload = {}) => {
    const targetSid = activeSessionId;
    const chatId = typeof payload.chatId === 'string' ? payload.chatId : '';
    const messageId = typeof payload.messageId === 'string' ? payload.messageId : '';
    if (!client || !isClientReady || typeof client.getChatById !== 'function') {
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
      socket.emit('inbox_media', await existingJob);
      return;
    }
    const mediaJob = (async () => {
      try {
        let media = null;
        let fallbackFilename = null;
        if (client && client.pupPage && !isPupPageDetached(client)) {
          const fastHit = await withTimeout(
            client.pupPage.evaluate(async (mId) => {
              const safeReq = (mod) => {
                try { return typeof window.require === 'function' ? window.require(mod) : null; } catch { return null; }
              };
              const blobToBase64 = (blob) =>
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
              const msgCollMod = safeReq('WAWebMsgCollection');
              const msgStore = (window.Store && window.Store.Msg) || (msgCollMod && msgCollMod.MsgCollection) || null;
              const msgModel = msgStore && typeof msgStore.get === 'function' ? msgStore.get(mId) : null;
              if (!msgModel) return null;
              const mime = String(msgModel.mimetype || 'application/octet-stream');
              const filename = typeof msgModel.filename === 'string' ? msgModel.filename : null;
              const md = msgModel.mediaData;
              const blobUrl =
                (md && typeof md.renderableUrl === 'string' && md.renderableUrl.startsWith('blob:') ? md.renderableUrl : null) ||
                (typeof msgModel.clientUrl === 'string' && msgModel.clientUrl.startsWith('blob:') ? msgModel.clientUrl : null);
              if (blobUrl) {
                try {
                  const resp = await fetch(blobUrl);
                  if (resp.ok) {
                    const b64 = await blobToBase64(await resp.blob());
                    if (b64) return { mimetype: mime, data: b64, filename };
                  }
                } catch {}
              }
              const mediaBlob = md && md.mediaBlob;
              if (mediaBlob instanceof Blob) {
                const b64 = await blobToBase64(mediaBlob);
                if (b64) return { mimetype: mime, data: b64, filename };
              }
              if (mediaBlob && typeof mediaBlob === 'object' && mediaBlob._blob instanceof Blob) {
                const b64 = await blobToBase64(mediaBlob._blob);
                if (b64) return { mimetype: mime, data: b64, filename };
              }
              return null;
            }, messageId),
            4500,
            'fastMediaBlob',
          ).catch(() => null);
          if (fastHit && fastHit.data) {
            media = { mimetype: fastHit.mimetype, data: fastHit.data, filename: fastHit.filename || null };
            fallbackFilename = fastHit.filename || null;
          }
        }

        let targetMsg = null;
        if (!media || !media.data) {
          if (typeof client.getMessageById === 'function') {
            try {
              targetMsg = (await withTimeout(client.getMessageById(messageId), 6500, 'getMessageById')) || null;
            } catch {
              targetMsg = null;
            }
          }
          if (!targetMsg) {
            const chatObj = await client.getChatById(chatId);
            if (chatObj && typeof chatObj.fetchMessages === 'function') {
              const recent = await chatObj.fetchMessages({ limit: 120 });
              targetMsg = recent.find((m) => m.id && m.id._serialized === messageId) || null;
            }
          }
          if (!targetMsg) {
            return { sessionId: targetSid, chatId, messageId, error: 'Media tidak ditemukan di riwayat chat.' };
          }
          fallbackFilename = (targetMsg._data && targetMsg._data.filename) || null;
        }

        if (targetMsg && (!media || !media.data) && typeof targetMsg.downloadMedia === 'function') {
          for (let attempt = 0; attempt < 2; attempt += 1) {
            try {
              media = await withTimeout(targetMsg.downloadMedia(), 60000, 'downloadMedia');
              if (media && media.data) break;
            } catch {
              media = null;
            }
            if (attempt === 0) await new Promise((r) => setTimeout(r, 600));
          }
        }

      if ((!media || !media.data) && client.pupPage) {
        try {
          const recovered = await withTimeout(
            client.pupPage.evaluate(async (mId) => {
              const safeReq = (mod) => {
                try {
                  return typeof window.require === 'function' ? window.require(mod) : null;
                } catch {
                  return null;
                }
              };
              const blobToBase64 = (blob) =>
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
              const bufferToBase64 = (buf, mime) =>
                blobToBase64(new Blob([buf instanceof Uint8Array ? buf : new Uint8Array(buf)], { type: mime }));

              const msgCollMod = safeReq('WAWebMsgCollection');
              const msgStore = (window.Store && window.Store.Msg) || (msgCollMod && msgCollMod.MsgCollection) || null;
              const msgModel = msgStore && typeof msgStore.get === 'function' ? msgStore.get(mId) : null;
              if (!msgModel) return null;

              const mime = String(msgModel.mimetype || 'video/mp4');
              const filename = typeof msgModel.filename === 'string' ? msgModel.filename : null;
              const readCurrentBlob = async () => {
                const md = msgModel.mediaData;
                const blobUrl =
                  (md && typeof md.renderableUrl === 'string' && md.renderableUrl.startsWith('blob:') ? md.renderableUrl : null) ||
                  (typeof msgModel.clientUrl === 'string' && msgModel.clientUrl.startsWith('blob:') ? msgModel.clientUrl : null);
                if (blobUrl) {
                  try {
                    const resp = await fetch(blobUrl);
                    if (resp.ok) {
                      const b64 = await blobToBase64(await resp.blob());
                      if (b64) return b64;
                    }
                  } catch {
                    // Lanjut
                  }
                }
                const mediaBlob = md && md.mediaBlob;
                if (mediaBlob instanceof Blob) return await blobToBase64(mediaBlob);
                if (mediaBlob && typeof mediaBlob === 'object' && mediaBlob._blob instanceof Blob) {
                  return await blobToBase64(mediaBlob._blob);
                }
                return null;
              };

              const existing = await readCurrentBlob();
              if (existing) return { mimetype: mime, data: existing, filename };

              if (typeof msgModel.downloadMedia === 'function') {
                try {
                  await msgModel.downloadMedia({ downloadEvenIfExpensive: true, rmrReason: 1 });
                  const afterDl = await readCurrentBlob();
                  if (afterDl) return { mimetype: mime, data: afterDl, filename };
                } catch {
                  // Lanjut
                }
              }

              const dmMod = safeReq('WAWebDownloadManager');
              const dlManager = (window.Store && window.Store.DownloadManager) || (dmMod && dmMod.downloadManager) || null;
              const fnDecrypt = dlManager && typeof dlManager.downloadAndMaybeCallDecrypt === 'function'
                ? dlManager.downloadAndMaybeCallDecrypt
                : null;
              if (fnDecrypt && msgModel.mediaKey && (msgModel.directPath || msgModel.deprecatedMms3Url)) {
                try {
                  const mediaType = typeof msgModel.getMediaType === 'function'
                    ? msgModel.getMediaType()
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
                  // Abaikan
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
              filename: recovered.filename || fallbackFilename || null,
            };
          }
        } catch {
          // Abaikan
        }
      }

      if (targetMsg && (!media || !media.data) && (targetMsg.type === 'sticker' || targetMsg.type === 'image')) {
        const thumbBody = targetMsg._data && typeof targetMsg._data.body === 'string' ? targetMsg._data.body.replace(/\s+/g, '') : '';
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
        return { sessionId: targetSid, chatId, messageId, error: `Tipe media tidak didukung (${media.mimetype}).` };
      }
      const cleanMime = media.mimetype.split(';')[0].trim().toLowerCase();
      if (media.data.length > 40000000) {
        return { sessionId: targetSid, chatId, messageId, error: 'Ukuran media terlalu besar (>30 MB) untuk pratinjau langsung.' };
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
    } catch (err) {
      return { sessionId: targetSid, chatId, messageId, error: `Gagal mengunduh media: ${err.message}` };
    }
    })();
    chatMediaInFlight.set(cacheKey, mediaJob);
    try {
      socket.emit('inbox_media', await mediaJob);
    } finally {
      if (chatMediaInFlight.get(cacheKey) === mediaJob) chatMediaInFlight.delete(cacheKey);
    }
  });

  socket.on('inbox_send_message', async (payload = {}) => {
    const chatId = typeof payload.chatId === 'string' ? payload.chatId : '';
    const text = typeof payload.text === 'string' ? payload.text.trim() : '';
    const quotedMessageId = typeof payload.quotedMessageId === 'string' && payload.quotedMessageId.trim() ? payload.quotedMessageId.trim() : undefined;
    if (!client || !isClientReady) {
      socket.emit('inbox_send_error', { chatId, message: 'Klien WhatsApp belum siap.' });
      return;
    }
    if (!isValidChatId(chatId) || !text) {
      socket.emit('inbox_send_error', { chatId, message: 'Chat atau isi balasan tidak valid.' });
      return;
    }
    try {
      const options = quotedMessageId ? { quotedMessageId } : undefined;
      const sentRaw = await client.sendMessage(chatId, text, options);
      const sentMsg = sentRaw && typeof sentRaw === 'object'
        ? await serializeMessage(sentRaw, chatId)
        : { id: `local-${Date.now()}`, chatId, body: text, fromMe: true, timestamp: Math.floor(Date.now() / 1000), type: 'chat', ack: 1, hasMedia: false, senderName: '', senderPhone: '', quotedBody: null, quotedId: quotedMessageId || null, filename: null, callInfo: null, linkPreview: extractMessageLinkPreview({ body: text }) };
      socket.emit('inbox_message_sent', { chatId, message: sentMsg });
    } catch (err) {
      socket.emit('inbox_send_error', { chatId, message: `Gagal mengirim balasan: ${err.message}` });
    }
  });

  socket.on('inbox_send_media', async (payload = {}) => {
    const chatId = typeof payload.chatId === 'string' ? payload.chatId : '';
    if (!client || !isClientReady) {
      socket.emit('inbox_send_error', { chatId, message: 'Klien WhatsApp belum siap.' });
      return;
    }
    if (!isValidChatId(chatId)) {
      socket.emit('inbox_send_error', { chatId, message: 'ID chat tujuan tidak valid.' });
      return;
    }
    const cleanMime = typeof payload.mimetype === 'string' ? payload.mimetype.split(';')[0].trim().toLowerCase() : '';
    if (!cleanMime || !isSafeMediaMime(cleanMime)) {
      socket.emit('inbox_send_error', { chatId, message: 'Tipe file/media tidak didukung atau tidak aman.' });
      return;
    }
    const rawInputData = typeof payload.data === 'string' ? payload.data : (typeof payload.dataUrl === 'string' ? payload.dataUrl : '');
    let rawData = rawInputData.trim();
    const dataUrlMatch = /^data:[^;]+;base64,(.+)$/i.exec(rawData);
    if (dataUrlMatch) rawData = dataUrlMatch[1];
    const cleanBase64 = rawData.replace(/\s+/g, '');
    if (!cleanBase64 || !/^[A-Za-z0-9+/=]+$/.test(cleanBase64)) {
      socket.emit('inbox_send_error', { chatId, message: 'Data base64 lampiran tidak valid.' });
      return;
    }
    if (cleanBase64.length > 28000000) {
      socket.emit('inbox_send_error', { chatId, message: 'Ukuran file maksimal adalah 20 MB.' });
      return;
    }
    const rawFilename = typeof payload.filename === 'string' ? payload.filename : 'attachment';
    const safeFilename = rawFilename.replace(/[\\/:*?"<>|\r\n]+/g, '_').trim().slice(0, 120) || 'attachment';
    const caption = typeof payload.caption === 'string' ? payload.caption.trim() : '';
    const quotedMessageId = typeof payload.quotedMessageId === 'string' && payload.quotedMessageId.trim() ? payload.quotedMessageId.trim() : undefined;
    const sendAs = typeof payload.sendAs === 'string'
      ? payload.sendAs
      : payload.sendAsDocument
        ? 'document'
        : payload.sendAsVoice
          ? 'voice'
          : '';

    try {
      const mediaObj = new MessageMedia(cleanMime, cleanBase64, safeFilename);
      const options = {};
      if (caption && sendAs !== 'voice') options.caption = caption;
      if (quotedMessageId) options.quotedMessageId = quotedMessageId;
      if (sendAs === 'document') options.sendMediaAsDocument = true;
      else if (sendAs === 'voice') options.sendAudioAsVoice = true;

      let sentRaw;
      try {
        sentRaw = await client.sendMessage(chatId, mediaObj, options);
      } catch (firstErr) {
        const firstMsg = firstErr && firstErr.message ? firstErr.message : String(firstErr);
        if (options.sendAudioAsVoice && /ffmpeg|voice|opus|evaluation failed|convert/i.test(firstMsg)) {
          const fallbackOpts = {};
          if (quotedMessageId) fallbackOpts.quotedMessageId = quotedMessageId;
          sentRaw = await client.sendMessage(chatId, mediaObj, fallbackOpts);
        } else {
          throw firstErr;
        }
      }

      const fallbackType =
        sendAs === 'voice' ? 'ptt' : sendAs === 'document' ? 'document' : cleanMime.startsWith('video/') ? 'video' : cleanMime.startsWith('audio/') ? 'audio' : cleanMime.startsWith('image/') ? 'image' : 'document';

      const sentMsg = sentRaw && typeof sentRaw === 'object'
        ? await serializeMessage(sentRaw, chatId)
        : { id: `local-media-${Date.now()}`, chatId, body: caption, fromMe: true, timestamp: Math.floor(Date.now() / 1000), type: fallbackType, ack: 1, ackMeta: null, hasMedia: true, senderName: '', senderPhone: '', quotedBody: null, quotedId: quotedMessageId || null, filename: safeFilename, callInfo: null };
      socket.emit('inbox_message_sent', { chatId, message: sentMsg });
    } catch (err) {
      socket.emit('inbox_send_error', { chatId, message: `Gagal mengirim media: ${err.message}` });
    }
  });

  async function performSessionLogout(sessionId, targetSocket) {
    if (!isValidSessionId(sessionId)) return;
    const rt = sessionRuntimes.get(sessionId);
    const meta = sessionMetaMap.get(sessionId);
    if (!rt || !meta) return;
    clearSessionReconnectTimer(sessionId);
    rt.intentionalLogout = true;
    if (sessionId === activeSessionId) {
      cancelActiveScan('Dihentikan karena logout WhatsApp.');
      cancelActiveSend('Dihentikan karena logout WhatsApp.');
    }
    if (rt.instance && rt.isReady) {
      try {
        await withTimeout(rt.instance.logout(), 8000, 'client.logout');
      } catch (logoutErr) {
        if (!isTransientPuppeteerError(logoutErr)) {
          throw logoutErr;
        }
      }
      const oldInst = rt.instance;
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
      meta.lastDisconnectReason = 'Logout manual';
      saveSessionsMetadata();
      if (sessionId === activeSessionId) {
        syncActiveSessionPointers();
        io.emit('whatsapp_disconnected', { reason: 'Logout berhasil oleh pengguna.' });
      }
      broadcastSessionsUpdate();
      await safeDestroyInstance(oldInst);
      await new Promise((r) => setTimeout(r, 900));
      await removeDirSafely(getSessionAuthDir(sessionId));
      rt.intentionalLogout = false;
      if (sessionId === activeSessionId) {
        scheduleSessionReconnect(sessionId, 2000);
      }
    } else if (sessionId === activeSessionId) {
      targetSocket.emit('whatsapp_disconnected', {
        reason: 'Klien belum terhubung atau sudah logout.',
      });
    }
  }

  async function performSessionDelete(sessionId, targetSocket) {
    if (!isValidSessionId(sessionId)) return;
    const rt = sessionRuntimes.get(sessionId);
    const meta = sessionMetaMap.get(sessionId);
    if (!rt || !meta) return;
    clearSessionReconnectTimer(sessionId);
    rt.intentionalLogout = true;
    if (sessionId === activeSessionId) {
      cancelActiveScan('Dihentikan karena sesi dihapus.');
      cancelActiveSend('Dihentikan karena sesi dihapus.');
    }
    const oldInst = rt.instance;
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
    rt.status = 'idle';
    rt.consecutiveInitFailures = 0;
    meta.phoneDigits = null;
    meta.pushname = null;
    meta.everConnected = false;
    meta.lastConnectedAt = null;
    meta.lastDisconnectedAt = Date.now();
    meta.lastDisconnectReason = 'Dihapus oleh pengguna';
    meta.proxyConfig = { protocol: 'direct', host: '', port: null, username: '', password: '' };
    rt.ipInfo = null;
    rt.rxBytes = 0;
    rt.txBytes = 0;
    rt.rxBps = 0;
    rt.txBps = 0;
    saveSessionsMetadata();
    if (sessionId === activeSessionId) {
      syncActiveSessionPointers();
      io.emit('whatsapp_disconnected', {
        reason: 'Sesi dan cache berhasil dihapus. Menyiapkan QR baru...',
      });
    }
    broadcastSessionsUpdate();
    await safeDestroyInstance(oldInst);
    await new Promise((r) => setTimeout(r, 800));
    await removeDirSafely(getSessionAuthDir(sessionId));
    await removeDirSafely(CACHE_DIR);
    rt.intentionalLogout = false;
    io.to(targetSocket.id).emit('scan_status', {
      status: 'cache_cleared',
      message: `${meta.label} berhasil direset dan dihapus.`,
    });
    if (sessionId === activeSessionId) {
      scheduleSessionReconnect(sessionId, 1500);
    }
  }

  socket.on('logout_session', async (payload = {}) => {
    try {
      await performSessionLogout(payload.sessionId, socket);
    } catch (error) {
      socket.emit('scan_status', { status: 'error', message: `Logout gagal: ${error.message}` });
    }
  });

  socket.on('delete_session', async (payload = {}) => {
    try {
      await performSessionDelete(payload.sessionId, socket);
    } catch (error) {
      socket.emit('scan_status', { status: 'error', message: `Gagal menghapus sesi: ${error.message}` });
    }
  });

  socket.on('logout_whatsapp', async () => {
    try {
      await performSessionLogout(activeSessionId, socket);
    } catch (error) {
      socket.emit('scan_status', {
        status: 'error',
        message: `Logout gagal: ${error.message}`,
      });
    }
  });

  socket.on('destroy_session_and_clear_cache', async () => {
    try {
      await performSessionDelete(activeSessionId, socket);
    } catch (error) {
      socket.emit('scan_status', {
        status: 'error',
        message: `Gagal menghancurkan sesi: ${error.message}`,
      });
    }
  });

  socket.on('clear_cache', async () => {
    try {
      // Aman: hanya hapus folder cache web non-sesi agar .wwebjs_auth tidak korup saat browser berjalan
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
    } catch (error) {
      socket.emit('scan_status', {
        status: 'error',
        message: `Gagal membersihkan cache: ${error.message}`,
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

// Fallback ke index.html (aman untuk Express 5)
app.get('/', (_req, res) => {
  res.sendFile(path.join(__dirname, 'index.html'));
});

void collectSystemMetricsSnapshot();
const systemMetricsInterval = setInterval(() => {
  if (io.engine.clientsCount > 0) {
    collectSystemMetricsSnapshot()
      .then((payload) => {
        if (payload) io.emit('system_metrics', payload);
      })
      .catch(() => {});
  }
}, 2000);
if (typeof systemMetricsInterval.unref === 'function') systemMetricsInterval.unref();

// Pengukuran ping/latency per sesi engine tiap 15 detik
const pingInterval = setInterval(() => {
  measureAllSessionsLatency(false).catch(() => {});
}, 15000);
if (typeof pingInterval.unref === 'function') pingInterval.unref();

// Watchdog self-healing berkala agar server & sesi WhatsApp otomatis pulih jika macet/putus diam-diam
let lastWatchdogTick = Date.now();
const watchdogInterval = setInterval(() => {
  try {
    const now = Date.now();
    const tickGapMs = now - lastWatchdogTick;
    lastWatchdogTick = now;

    // 0. Deteksi PC baru bangun dari sleep / hibernate (jeda > 25 detik)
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
          releaseInitSlot(sid);
          wRt.isInitializing = false;
          wRt.hasAuthenticated = false;
          wRt.initStartedAt = 0;
          wRt.status = 'disconnected';
          const staleInst = wRt.instance;
          wRt.instance = null;
          safeDestroyInstance(staleInst)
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
            safeDestroyInstance(staleInst)
              .then(() => releaseBrowserProfileLock(sid, true))
              .finally(() => {
                if (sid === activeSessionId) {
                  syncActiveSessionPointers();
                  if (currentScan.isActive && !currentScan.cancelRequested) {
                    const lbl = (sessionMetaMap.get(sid) && sessionMetaMap.get(sid).label) || sid;
                    pauseScanForFailover(`Sesi ${lbl} terputus saat PC sleep. Mencari sesi cadangan...`);
                  }
                  const didFail = attemptAutoFailover(sid, 'Sesi terputus saat PC sleep');
                  if (!didFail) scheduleSessionReconnect(sid, 1800);
                } else {
                  scheduleSessionReconnect(sid, 2500);
                }
              });
          } else if (wRt.instance.pupPage) {
            setTimeout(() => {
              if (!wRt.isReady || !wRt.instance || !wRt.instance.pupPage) return;
              Promise.resolve(inspectAndRepairPage(wRt.instance, 6000))
                .then((res) => {
                  if (!wRt.isReady) return;
                  if (!res.pageAlive || (!res.hasAppShell && !res.hasBridge)) {
                    wRt.isReady = false;
                    wRt.qrCodeUrl = null;
                    wRt.status = 'disconnected';
                    wRt.lastFailedAt = Date.now();
                    const staleInst = wRt.instance;
                    wRt.instance = null;
                    safeDestroyInstance(staleInst)
                      .then(() => releaseBrowserProfileLock(sid, true))
                      .finally(() => {
                        if (sid === activeSessionId) {
                          syncActiveSessionPointers();
                          if (currentScan.isActive && !currentScan.cancelRequested) {
                            const lbl = (sessionMetaMap.get(sid) && sessionMetaMap.get(sid).label) || sid;
                            pauseScanForFailover(`Sesi ${lbl} tidak merespons pasca-sleep. Beralih ke sesi cadangan...`);
                          }
                          const didFail = attemptAutoFailover(sid, 'Tidak merespons pasca-sleep');
                          if (!didFail) scheduleSessionReconnect(sid, 1800);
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

    // 1. Jika pemindaian menunggu failover dan ada sesi cadangan yang siap (misal Sesi 2), lanjut otomatis!
    if (currentScan.isActive && currentScan.waitingForFailover && !currentScan.cancelRequested) {
      const curActiveRt = sessionRuntimes.get(activeSessionId);
      const curActiveHealthy = Boolean(curActiveRt && curActiveRt.isReady && curActiveRt.instance && !isPupPageDetached(curActiveRt.instance));
      if (curActiveHealthy) {
        const lbl = (sessionMetaMap.get(activeSessionId) && sessionMetaMap.get(activeSessionId).label) || activeSessionId;
        resumeScanAfterFailover(800, `${lbl} aktif kembali! Melanjutkan pemeriksaan...`);
      } else {
        const backupId = findHealthyReadyBackupSession(activeSessionId);
        if (backupId) {
          attemptAutoFailover(activeSessionId, 'Melanjutkan otomatis ke sesi cadangan', { force: true });
        } else if (currentScan.failoverSince > 0 && now - currentScan.failoverSince > 600000) {
          const owner = getOwnerSocket();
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

    for (const sid of SESSION_IDS) {
      const sRt = sessionRuntimes.get(sid);
      const sMeta = sessionMetaMap.get(sid);
      if (!sRt || !sMeta || sRt.intentionalLogout) continue;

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
      if (rt.readyAt > 0 && now - rt.readyAt < 25000) {
        return;
      }
      if (rt.instance.pupPage) {
        const watchedId = activeSessionId;
        Promise.resolve(inspectAndRepairPage(rt.instance, 4500))
          .then((res) => {
            if (!rt.isReady || activeSessionId !== watchedId || isRecoveringFromCrash) return;
            if (res.repairedNow) {
              console.log(`[SELF-HEAL][${rt.id}] Modul Store.WidFactory dipulihkan otomatis oleh watchdog tanpa memutus sesi.`);
            }
            if (res.pageAlive && (res.hasAppShell || res.hasBridge)) {
              rt.consecutiveWatchdogMisses = 0;
              return;
            }
            rt.consecutiveWatchdogMisses = (rt.consecutiveWatchdogMisses || 0) + 1;
            if (rt.consecutiveWatchdogMisses >= 2) {
              rt.consecutiveWatchdogMisses = 0;
              serverStats.watchdogRepairs += 1;
              console.warn(`[WATCHDOG] Halaman WhatsApp Web ${watchedId} tidak merespons / keluar sesi. Memulihkan otomatis...`);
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
    console.warn('[WATCHDOG] Peringatan pemeriksaan kesehatan:', watchErr && watchErr.message ? watchErr.message : watchErr);
  }
}, 10000);
if (typeof watchdogInterval.unref === 'function') {
  watchdogInterval.unref();
}

const PORT = Number(process.env.PORT) || 3000;
const MAX_PORT_RECOVERY_ATTEMPTS = 3;
let portRecoveryAttempts = 0;
let isRecoveringPort = false;
let listeningHandled = false;

function findPidsListeningOnPort(port) {
  if (!Number.isInteger(port) || port <= 0 || port > 65535) return [];
  const pids = new Set();
  const addPid = (raw) => {
    const str = String(raw == null ? '' : raw).trim();
    if (!/^\d+$/.test(str)) return;
    const pid = Number(str);
    if (Number.isInteger(pid) && pid > 0 && pid !== process.pid) pids.add(pid);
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
        if (parts[1].endsWith(portToken)) addPid(parts[parts.length - 1]);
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
        for (const line of out.split(/\r?\n/)) addPid(line);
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
      for (const line of out.split(/\r?\n/)) addPid(line);
    } catch {
      // Fallback ke ss
    }
    if (pids.size === 0 && process.platform === 'linux') {
      try {
        const out = execFileSync('ss', ['-lptnH', `sport = :${port}`], {
          encoding: 'utf8',
          timeout: 5000,
        });
        const matches = out.matchAll(/pid=(\d+)/g);
        for (const m of matches) addPid(m[1]);
      } catch {
        // ignore
      }
    }
  }
  return Array.from(pids);
}

function killPidsOnPort(port) {
  const pids = findPidsListeningOnPort(port);
  const killed = [];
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
      // ignore
    }
  }
  if (killed.length === 0 && process.platform === 'linux') {
    try {
      execFileSync('fuser', ['-k', `${port}/tcp`], { stdio: 'ignore', timeout: 5000 });
    } catch {
      // ignore
    }
  }
  return killed;
}

async function waitForPortAvailable(port, timeoutMs = 5000) {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    const isFree = await new Promise((resolve) => {
      const probe = net.createServer();
      probe.once('error', () => {
        try { probe.close(); } catch {}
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

function handlePortInUseAndRestart(targetPort) {
  if (isRecoveringPort) return;
  isRecoveringPort = true;
  portRecoveryAttempts += 1;
  if (portRecoveryAttempts > MAX_PORT_RECOVERY_ATTEMPTS) {
    console.error(`[FATAL] Port ${targetPort} masih dipakai proses lain setelah ${MAX_PORT_RECOVERY_ATTEMPTS} percobaan. Tutup aplikasi lain di port ${targetPort} atau jalankan sebagai Administrator.`);
    process.exit(1);
  }
  console.warn(`[PORT] Port ${targetPort} sedang dipakai proses lain (EADDRINUSE). Menutup port & memulai ulang otomatis (percobaan ${portRecoveryAttempts}/${MAX_PORT_RECOVERY_ATTEMPTS})...`);
  (async () => {
    try {
      const killedPids = killPidsOnPort(targetPort);
      if (killedPids.length > 0) {
        console.log(`[PORT] Proses di port ${targetPort} dihentikan: PID ${killedPids.join(', ')}`);
      } else {
        console.log(`[PORT] Menunggu pelepasan port ${targetPort} oleh sistem operasi...`);
      }
      const freed = await waitForPortAvailable(targetPort, 5000);
      if (freed) console.log(`[PORT] Port ${targetPort} berhasil dibebaskan! Memulai ulang server...`);
      else console.warn(`[PORT] Port ${targetPort} belum sepenuhnya bebas, mencoba mengikat ulang...`);
    } catch (err) {
      console.warn('[PORT] Peringatan saat membebaskan port:', err && err.message ? err.message : err);
    } finally {
      isRecoveringPort = false;
      try { server.close(() => {}); } catch {}
      setTimeout(() => {
        server.listen(targetPort, '0.0.0.0');
      }, 350);
    }
  })();
}

function onServerListening() {
  if (listeningHandled) return;
  listeningHandled = true;
  console.log(`Server berjalan di http://localhost:${PORT}`);
  console.log('Menginisialisasi sesi aktif & perangkat yang pernah tertaut...');
  initializeSessionClient(activeSessionId, { priority: true }).catch((err) => {
    console.error('Error inisialisasi awal:', err.message);
    scheduleSessionReconnect(activeSessionId, 3000);
  });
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
          initializeSessionClient(sid, { priority: false }).catch((err) => {
            console.warn(`[BOOT][${sid}] Gagal memulihkan sesi tertaut:`, err.message);
          });
        }
      }
    }, 2500);
    if (typeof secondaryTimer.unref === 'function') secondaryTimer.unref();
  }
}

server.on('error', (srvErr) => {
  if (srvErr && srvErr.code === 'EADDRINUSE') {
    handlePortInUseAndRestart(PORT);
    return;
  }
  serverStats.recoveredErrors += 1;
  console.error('[ERROR] Server HTTP error:', srvErr && srvErr.message ? srvErr.message : srvErr);
});

server.on('listening', onServerListening);
server.listen(PORT, '0.0.0.0');
