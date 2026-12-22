// server.ts
import express from "express";
import http from "http";
import cors from "cors";
import fs from "fs";
import os from "os";
import path from "path";
import { execFileSync } from "child_process";
import { createRequire } from "module";
import { fileURLToPath } from "url";
import { Server } from "socket.io";
import QRCode from "qrcode";
import { createServer as createViteServer } from "vite";

// src/data/phoneData.ts
function cleanAndFormatNumber(rawNumber) {
  const input = typeof rawNumber === "string" ? rawNumber : String(rawNumber ?? "");
  const cleaned = input.replace(/[^0-9+]/g, "");
  if (!cleaned) return "";
  if (cleaned.startsWith("+")) {
    const plusDigits = cleaned.slice(1).replace(/\+/g, "");
    if (/^620+/.test(plusDigits) && plusDigits.length >= 10) {
      return `62${plusDigits.slice(2).replace(/^0+/, "")}`;
    }
    return plusDigits;
  }
  const digitsOnly = cleaned.replace(/\+/g, "");
  if (digitsOnly.startsWith("00") && digitsOnly.length > 4) {
    const intl = digitsOnly.slice(2);
    if (/^620+/.test(intl) && intl.length >= 10) {
      return `62${intl.slice(2).replace(/^0+/, "")}`;
    }
    return intl;
  }
  if (/^620+/.test(digitsOnly) && digitsOnly.length >= 10) {
    return `62${digitsOnly.slice(2).replace(/^0+/, "")}`;
  }
  if (digitsOnly.startsWith("0") && digitsOnly.length >= 8) {
    return `62${digitsOnly.slice(1)}`;
  }
  if (digitsOnly.startsWith("8") && digitsOnly.length >= 8) {
    return `62${digitsOnly}`;
  }
  return digitsOnly;
}

// server.ts
var __filename = fileURLToPath(import.meta.url);
var __dirname = path.dirname(__filename);
var requireFromHere = createRequire(import.meta.url);
var STANDALONE_DIR = path.resolve(__dirname, "fixed-standalone");
var SESSION_DIR = path.resolve(__dirname, ".wwebjs_auth");
var CACHE_DIR = path.resolve(__dirname, ".wwebjs_cache");
var ALLOWED_FILES = {
  "server.js": { filename: "server.js", contentType: "application/javascript; charset=utf-8" },
  "index.html": { filename: "index.html", contentType: "text/html; charset=utf-8" },
  "package.json": { filename: "package.json", contentType: "application/json; charset=utf-8" }
};
var ENGINE_UNAVAILABLE_MSG = "Paket whatsapp-web.js belum terpasang di server ini. Jalankan `npm run setup && npm start` di komputer Anda (Windows / Linux / macOS) untuk pemasangan & deteksi browser otomatis, ATAU jalankan `cd fixed-standalone && npm install && npm start` lalu buka http://localhost:3000.";
function tryLoadWhatsAppEngine() {
  const candidateRequireRoots = Array.from(
    /* @__PURE__ */ new Set([
      path.join(__dirname, "package.json"),
      path.join(process.cwd(), "package.json"),
      path.join(STANDALONE_DIR, "package.json")
    ])
  );
  const tryFromLoader = (label, loader) => {
    try {
      const wweb = loader("whatsapp-web.js");
      if (wweb?.Client && wweb?.LocalAuth) {
        let qrcodeTerminal = null;
        try {
          qrcodeTerminal = loader("qrcode-terminal");
        } catch {
          qrcodeTerminal = null;
        }
        console.log(`[OK] whatsapp-web.js berhasil dimuat dari: ${label}`);
        return {
          Client: wweb.Client,
          LocalAuth: wweb.LocalAuth,
          MessageMedia: wweb.MessageMedia || null,
          qrcodeTerminal
        };
      }
      console.warn(`[WARN] Modul whatsapp-web.js di ${label} tidak mengekspor Client/LocalAuth.`);
    } catch (err) {
      const code = err && typeof err === "object" && "code" in err ? String(err.code ?? "") : "";
      if (code !== "MODULE_NOT_FOUND") {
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
  return tryFromLoader("module resolution default", requireFromHere);
}
async function startServer() {
  const app = express();
  const server = http.createServer(app);
  const allowedOrigins = process.env.ALLOWED_ORIGINS ? process.env.ALLOWED_ORIGINS.split(",").map((o) => o.trim()).filter(Boolean) : true;
  app.use(
    cors({
      origin: allowedOrigins,
      methods: ["GET", "POST"]
    })
  );
  app.use(express.json({ limit: "50mb" }));
  app.use(express.urlencoded({ limit: "50mb", extended: true }));
  const io = new Server(server, {
    maxHttpBufferSize: 64 * 1024 * 1024,
    cors: {
      origin: allowedOrigins,
      methods: ["GET", "POST"]
    }
  });
  const onlineClients = /* @__PURE__ */ new Set();
  const waEngine = tryLoadWhatsAppEngine();
  const engineAvailable = waEngine !== null;
  let client = null;
  let connectionState = engineAvailable ? "initializing" : "engine_unavailable";
  let isClientReady = false;
  let isInitializingClient = false;
  let latestQrDataUrl = null;
  let reconnectTimer = null;
  const currentScan = {
    isActive: false,
    type: null,
    numbers: [],
    index: 0,
    ownerSocketId: null,
    isPaused: false,
    resumePromiseResolve: null,
    cancelRequested: false,
    nextTimer: null
  };
  const currentSend = {
    isActive: false,
    ownerSocketId: null,
    cancelRequested: false
  };
  let consecutiveInitFailures = 0;
  function isTransientPuppeteerError(err) {
    const msg = err instanceof Error ? err.message : String(err ?? "");
    return /detached Frame|Execution context was destroyed|Target closed|Session closed|Protocol error|browser has disconnected|page has been closed|frame was detached/i.test(
      msg
    );
  }
  function isWaitingTimeoutError(err) {
    const msg = err instanceof Error ? err.message : String(err ?? "");
    return /Waiting failed|timeout.*exceeded|Navigation timeout|auth timeout|ERR_TIMED_OUT/i.test(msg);
  }
  async function removeDirSafely(targetDir, retries = 4) {
    for (let attempt = 1; attempt <= retries; attempt++) {
      try {
        if (fs.existsSync(targetDir)) {
          fs.rmSync(targetDir, { recursive: true, force: true });
        }
        return true;
      } catch (err) {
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
  function cleanStaleBrowserLocks() {
    const profileDir = path.join(SESSION_DIR, "session-whatsapp-checker");
    const lockNames = ["SingletonLock", "SingletonSocket", "SingletonCookie", "lockfile"];
    for (const name of lockNames) {
      const lockPath = path.join(profileDir, name);
      try {
        if (fs.existsSync(lockPath)) {
          fs.rmSync(lockPath, { force: true });
        }
      } catch {
      }
    }
  }
  let isRecoveringFromCrash = false;
  function handleTransientPuppeteerCrash(source, err) {
    const msg = err instanceof Error ? err.message : String(err ?? "");
    console.warn(`[WARN] Gangguan frame Puppeteer (${source}) ditangani tanpa mematikan server: ${msg}`);
    if (isRecoveringFromCrash || !engineAvailable) return;
    isRecoveringFromCrash = true;
    const crashedBeforeReady = !isClientReady;
    cancelActiveScan("Koneksi browser WhatsApp terputus sementara.");
    cancelActiveSend("Koneksi browser WhatsApp terputus sementara.");
    profilePicCache.clear();
    isClientReady = false;
    isInitializingClient = false;
    latestQrDataUrl = null;
    if (crashedBeforeReady) {
      consecutiveInitFailures += 1;
    }
    const shouldResetSession = crashedBeforeReady && consecutiveInitFailures >= 2;
    if (connectionState !== "disconnected") {
      connectionState = "disconnected";
      io.emit("whatsapp_disconnected", {
        reason: shouldResetSession ? "Sesi browser bermasalah berulang kali. Membersihkan sesi lama & menyiapkan QR Code baru..." : "Sesi browser WhatsApp terputus. Menyiapkan koneksi ulang..."
      });
    }
    safeDestroyClient().then(async () => {
      if (crashedBeforeReady) {
        await new Promise((r) => setTimeout(r, 900));
        await removeDirSafely(CACHE_DIR);
        if (shouldResetSession) {
          console.log("[INFO] Membersihkan sesi (.wwebjs_auth) & cache (.wwebjs_cache) setelah gangguan berulang...");
          await removeDirSafely(SESSION_DIR);
          consecutiveInitFailures = 0;
        }
      }
    }).catch(() => {
    }).finally(() => {
      isRecoveringFromCrash = false;
      scheduleReconnect(shouldResetSession ? 2e3 : 3e3);
    });
  }
  process.on("unhandledRejection", (reason) => {
    if (isTransientPuppeteerError(reason)) {
      handleTransientPuppeteerCrash("unhandledRejection", reason);
      return;
    }
    const msg = reason instanceof Error ? reason.message : String(reason);
    console.error("[ERROR] Unhandled promise rejection:", msg);
  });
  process.on("uncaughtException", (err) => {
    if (isTransientPuppeteerError(err)) {
      handleTransientPuppeteerCrash("uncaughtException", err);
      return;
    }
    console.error("[FATAL] Uncaught exception:", err);
    process.exit(1);
  });
  function clearReconnectTimer() {
    if (reconnectTimer) {
      clearTimeout(reconnectTimer);
      reconnectTimer = null;
    }
  }
  function scheduleReconnect(delayMs = 5e3) {
    if (!engineAvailable) return;
    clearReconnectTimer();
    reconnectTimer = setTimeout(() => {
      reconnectTimer = null;
      initializeWhatsAppClient().catch((err) => {
        const msg = err instanceof Error ? err.message : String(err);
        console.error("Gagal melakukan inisialisasi ulang WhatsApp:", msg);
      });
    }, delayMs);
  }
  function getScanOwnerSocket() {
    if (!currentScan.ownerSocketId) return null;
    const sock = io.sockets.sockets.get(currentScan.ownerSocketId);
    return sock && sock.connected ? sock : null;
  }
  function getSendOwnerSocket() {
    if (!currentSend.ownerSocketId) return null;
    const sock = io.sockets.sockets.get(currentSend.ownerSocketId);
    return sock && sock.connected ? sock : null;
  }
  function resetScanState() {
    if (currentScan.nextTimer) {
      clearTimeout(currentScan.nextTimer);
      currentScan.nextTimer = null;
    }
    currentScan.isActive = false;
    currentScan.type = null;
    currentScan.numbers = [];
    currentScan.index = 0;
    currentScan.ownerSocketId = null;
    currentScan.isPaused = false;
    currentScan.resumePromiseResolve = null;
    currentScan.cancelRequested = false;
  }
  function resetSendState() {
    currentSend.isActive = false;
    currentSend.ownerSocketId = null;
    currentSend.cancelRequested = false;
  }
  function cancelActiveScan(reasonMessage = "Pemindaian dibatalkan.") {
    if (!currentScan.isActive) return;
    currentScan.cancelRequested = true;
    if (currentScan.nextTimer) {
      clearTimeout(currentScan.nextTimer);
      currentScan.nextTimer = null;
      const owner = getScanOwnerSocket();
      if (owner) {
        owner.emit("scan_status", {
          status: "cancelled",
          message: reasonMessage,
          type: currentScan.type
        });
      }
      resetScanState();
      return;
    }
    if (currentScan.isPaused && currentScan.resumePromiseResolve) {
      currentScan.resumePromiseResolve();
    }
  }
  const profilePicCache = /* @__PURE__ */ new Map();
  const PROFILE_PIC_TTL_MS = 10 * 60 * 1e3;
  const PROFILE_PIC_MISS_TTL_MS = 30 * 1e3;
  const MAX_CACHE_ENTRIES = 300;
  const messageAckMetaMap = /* @__PURE__ */ new Map();
  const MAX_ACK_META_ENTRIES = 5e3;
  const recentCallLogs = [];
  const MAX_CALL_LOG_ENTRIES = 150;
  const IGNORED_INBOX_MSG_TYPES = /* @__PURE__ */ new Set([
    "e2e_notification",
    "notification_template",
    "protocol",
    "gp2",
    "broadcast_notification"
  ]);
  function normalizeUnixSec(raw) {
    const n = Number(raw);
    if (!Number.isFinite(n) || n <= 0) return null;
    return n > 1e12 ? Math.floor(n / 1e3) : Math.floor(n);
  }
  function recordMessageAckMeta(messageId, ack, eventTimestamp, msgSentTimestamp) {
    const existing = messageAckMetaMap.get(messageId) || {
      ack: 0,
      sentAt: null,
      deliveredAt: null,
      readAt: null
    };
    const evTs = normalizeUnixSec(eventTimestamp);
    const msgTs = normalizeUnixSec(msgSentTimestamp);
    const next = {
      ack: Math.max(existing.ack, ack),
      sentAt: existing.sentAt ?? (ack >= 1 ? msgTs ?? evTs : null),
      deliveredAt: existing.deliveredAt ?? (ack >= 2 ? evTs : null),
      readAt: existing.readAt ?? (ack >= 3 ? evTs : null)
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
  function mapReceiptList(rawList) {
    if (!Array.isArray(rawList)) return [];
    return rawList.map((item) => {
      const rawId = typeof item?.id === "string" ? item.id : item?.id && typeof item.id._serialized === "string" ? item.id._serialized : item?.id && typeof item.id.user === "string" ? `${item.id.user}@c.us` : "";
      const t = normalizeUnixSec(item?.t) || 0;
      return { id: rawId, t };
    }).filter((r) => Boolean(r.id) || r.t > 0).sort((a, b) => a.t - b.t);
  }
  async function extractMetaFromMsgInfo(msg) {
    const id = String(msg.id?._serialized || "");
    if (!id || !msg.fromMe || typeof msg.getInfo !== "function") return null;
    try {
      const info = await withTimeout(msg.getInfo(), 1800, "msg.getInfo");
      if (!info) return null;
      const delivery = mapReceiptList(info.delivery);
      const read = mapReceiptList(info.read);
      const played = mapReceiptList(info.played);
      const earliestDelivery = delivery.find((r) => r.t > 0)?.t ?? null;
      const earliestRead = read.find((r) => r.t > 0)?.t ?? played.find((r) => r.t > 0)?.t ?? null;
      const ack = typeof msg.ack === "number" ? msg.ack : 1;
      const base = recordMessageAckMeta(id, ack, null, msg.timestamp ?? null);
      const merged = {
        ack: Math.max(base.ack, earliestRead ? 3 : earliestDelivery ? 2 : ack),
        sentAt: base.sentAt ?? normalizeUnixSec(msg.timestamp),
        deliveredAt: earliestDelivery ?? base.deliveredAt ?? earliestRead,
        readAt: earliestRead ?? base.readAt
      };
      messageAckMetaMap.set(id, merged);
      return {
        ackMeta: merged,
        delivery,
        read,
        played,
        deliveryRemaining: Number(info.deliveryRemaining || 0),
        readRemaining: Number(info.readRemaining || 0)
      };
    } catch {
      return null;
    }
  }
  function upsertRecentCallLog(entry) {
    if (!entry.chatId) return;
    const idx = recentCallLogs.findIndex(
      (c) => c.id === entry.id || c.chatId === entry.chatId && Math.abs(c.timestamp - entry.timestamp) <= 4 && c.isVideo === entry.isVideo
    );
    if (idx >= 0) {
      const prev = recentCallLogs[idx];
      recentCallLogs[idx] = {
        ...prev,
        ...entry,
        name: entry.name && !entry.name.startsWith("+") ? entry.name : prev.name || entry.name,
        profilePicUrl: entry.profilePicUrl || prev.profilePicUrl,
        durationSec: Math.max(prev.durationSec || 0, entry.durationSec || 0)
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
    return typeof chatId === "string" && chatId.length >= 6 && chatId.length <= 128 && /^[0-9a-zA-Z._-]+@(c\.us|g\.us|lid|s\.whatsapp\.net|newsletter)$/.test(chatId);
  }
  function isInboxChatId(chatId) {
    if (!isValidChatId(chatId)) return false;
    return chatId !== "status@broadcast" && !chatId.endsWith("@broadcast") && !chatId.endsWith("@newsletter");
  }
  function hasRealChatActivity(chat) {
    const cid = String(chat.id?._serialized || "");
    if (!isInboxChatId(cid)) return false;
    if (Number(chat.unreadCount || 0) > 0) return true;
    const lastMsg = chat.lastMessage;
    if (!lastMsg) return false;
    const lastTs = Number(lastMsg.timestamp || 0);
    if (lastTs <= 0) return false;
    const lastType = String(lastMsg.type || "");
    if (IGNORED_INBOX_MSG_TYPES.has(lastType)) return false;
    return true;
  }
  function extractPhoneDigitsFromChatId(chatId, isGroup) {
    if (isGroup) return "";
    if (chatId.endsWith("@c.us") || chatId.endsWith("@s.whatsapp.net")) {
      const userPart = chatId.split("@")[0] || "";
      const digits = userPart.replace(/[^0-9]/g, "");
      return digits.length >= 5 ? digits : "";
    }
    return "";
  }
  function withTimeout(promise, ms, label = "operasi") {
    let timer = null;
    const timeoutPromise = new Promise((_, reject) => {
      timer = setTimeout(() => {
        reject(new Error(`Timeout setelah ${Math.round(ms / 1e3)}d saat ${label}`));
      }, ms);
    });
    return Promise.race([promise, timeoutPromise]).finally(() => {
      if (timer) clearTimeout(timer);
    });
  }
  function extractJidFromResult(raw) {
    if (!raw) return null;
    if (typeof raw === "string" && raw.includes("@")) return raw;
    if (typeof raw !== "object") return null;
    const obj = raw;
    if (typeof obj._serialized === "string" && obj._serialized.includes("@")) return obj._serialized;
    const wid = obj.wid;
    if (wid && typeof wid._serialized === "string" && wid._serialized.includes("@")) return wid._serialized;
    const jid = obj.jid;
    if (jid && typeof jid._serialized === "string" && jid._serialized.includes("@")) return jid._serialized;
    const lid = obj.lid;
    if (lid && typeof lid._serialized === "string" && lid._serialized.includes("@")) return lid._serialized;
    if (typeof obj.user === "string" && typeof obj.server === "string" && obj.user && obj.server) {
      return `${obj.user}@${obj.server}`;
    }
    return null;
  }
  async function probeWhatsAppRegistrationViaPage(digits) {
    if (!client?.pupPage || !/^[0-9]{5,18}$/.test(digits)) {
      return { found: false, jid: null, method: "none", diag: "pupPage:unavailable", error: null };
    }
    try {
      const result = await withTimeout(
        client.pupPage.evaluate(async (cleanDigits) => {
          const w = window;
          const notes = [];
          const pickJid = (val) => {
            if (!val) return null;
            if (typeof val === "string" && val.includes("@")) return val;
            if (typeof val !== "object") return null;
            const o = val;
            if (typeof o._serialized === "string" && o._serialized.includes("@")) return o._serialized;
            if (o.wid && typeof o.wid === "object") {
              const ws = o.wid._serialized;
              if (typeof ws === "string" && ws.includes("@")) return ws;
            }
            if (o.jid && typeof o.jid === "object") {
              const js = o.jid._serialized;
              if (typeof js === "string" && js.includes("@")) return js;
            }
            if (o.lid && typeof o.lid === "object") {
              const ls = o.lid._serialized;
              if (typeof ls === "string" && ls.includes("@")) return ls;
            }
            if (typeof o.user === "string" && typeof o.server === "string" && o.user && o.server) {
              return `${o.user}@${o.server}`;
            }
            return null;
          };
          const safeRequire = (modName) => {
            try {
              const reqFn = w.require;
              if (typeof reqFn === "function") return reqFn(modName) || null;
            } catch {
              return null;
            }
            return null;
          };
          const jidStr = `${cleanDigits}@c.us`;
          const store = w.Store || null;
          let wid = null;
          const widFactory = store?.WidFactory || safeRequire("WAWebWidFactory");
          if (widFactory && typeof widFactory.createWid === "function") {
            try {
              wid = widFactory.createWid(jidStr);
            } catch {
              notes.push("wid:err");
            }
          }
          const parseExistsResult = (raw) => {
            if (raw === true) return jidStr;
            if (!raw) return null;
            const res = Array.isArray(raw) ? raw[0] : raw;
            if (res === true) return jidStr;
            if (typeof res === "string" && res.includes("@")) return res;
            if (typeof res === "object" && res !== null) {
              const r = res;
              if (r.status === 404 || r.exists === false || r.isRegistered === false) return null;
              const jid = pickJid(r) || pickJid(r.wid) || pickJid(r.jid) || pickJid(r.lid);
              if (jid) return jid;
              if (r.status === 200 || r.exists === true || r.isRegistered === true || r.biz === true || r.isBusiness === true) {
                return jidStr;
              }
            }
            return null;
          };
          const existsJob = safeRequire("WAWebQueryExistsJob");
          if (existsJob) {
            for (const fnName of ["queryWidExists", "queryExist", "queryPhoneExists"]) {
              const fn = existsJob[fnName];
              if (typeof fn !== "function") continue;
              const candidates = fnName === "queryPhoneExists" ? [`+${cleanDigits}`, cleanDigits, { phone: `+${cleanDigits}` }] : [wid || jidStr, jidStr];
              for (const arg of candidates) {
                try {
                  const res = await fn(arg);
                  const foundJid = parseExistsResult(res);
                  if (foundJid) {
                    return { found: true, jid: foundJid, method: `WAWebQueryExistsJob.${fnName}`, diag: "ok" };
                  }
                  notes.push(`${fnName}:null`);
                } catch {
                  notes.push(`${fnName}:err`);
                }
              }
            }
          } else {
            notes.push("WAWebQueryExistsJob:missing");
          }
          try {
            const usyncMod = safeRequire("WAWebUSync");
            const usyncQMod = safeRequire("WAWebUSyncQuery");
            const usyncUMod = safeRequire("WAWebUSyncUser");
            const USyncQuery = store?.USyncQuery || usyncMod?.USyncQuery || usyncQMod?.USyncQuery || usyncQMod?.default;
            const USyncUser = store?.USyncUser || usyncMod?.USyncUser || usyncUMod?.USyncUser || usyncUMod?.default;
            if (typeof USyncQuery === "function" && typeof USyncUser === "function") {
              const user = new USyncUser();
              if (typeof user.withPhone === "function") user.withPhone(`+${cleanDigits}`);
              if (wid && typeof user.withId === "function") user.withId(wid);
              const q = new USyncQuery();
              if (typeof q.withContactProtocol === "function") q.withContactProtocol();
              if (typeof q.withLidProtocol === "function") q.withLidProtocol();
              if (typeof q.withUser === "function") q.withUser(user);
              if (typeof q.execute === "function") {
                const uRes = await q.execute() || null;
                const list = Array.isArray(uRes?.list) ? uRes?.list : [];
                const item = list[0];
                if (item) {
                  const contact = item.contact || null;
                  const cType = String(contact?.type || "").toLowerCase();
                  const hasLid = Boolean(pickJid(item.lid));
                  if (cType === "in" || item.exists === true || hasLid && cType !== "out") {
                    const foundJid = pickJid(item.id) || pickJid(item.lid) || jidStr;
                    return { found: true, jid: foundJid, method: "USyncQuery", diag: cType || "lid" };
                  }
                  notes.push(`USync:${cType || "empty"}`);
                } else {
                  notes.push("USync:empty");
                }
              }
            }
          } catch {
            notes.push("USync:err");
          }
          if (store && typeof store.QueryExist === "function") {
            for (const arg of [wid || jidStr, { type: "phone", phone: `+${cleanDigits}` }]) {
              try {
                const res = await store.QueryExist(arg);
                const foundJid = parseExistsResult(res);
                if (foundJid) {
                  return { found: true, jid: foundJid, method: "Store.QueryExist", diag: "ok" };
                }
                notes.push("Store.QueryExist:null");
              } catch {
                notes.push("Store.QueryExist:err");
              }
            }
          }
          const wapQuery = store?.WapQuery;
          if (wapQuery && typeof wapQuery.queryExist === "function") {
            for (const arg of [jidStr, `+${cleanDigits}`]) {
              try {
                const res = await wapQuery.queryExist(arg);
                const foundJid = parseExistsResult(res);
                if (foundJid) {
                  return { found: true, jid: foundJid, method: "Store.WapQuery.queryExist", diag: "ok" };
                }
                notes.push("WapQuery:null");
              } catch {
                notes.push("WapQuery:err");
              }
            }
          }
          const apiContact = safeRequire("WAWebApiContact");
          if (apiContact && wid && typeof apiContact.getCurrentLid === "function") {
            try {
              const lid = await apiContact.getCurrentLid(wid);
              if (pickJid(lid)) {
                return { found: true, jid: jidStr, method: "WAWebApiContact.getCurrentLid", diag: "lid" };
              }
              notes.push("ApiContact:null");
            } catch {
              notes.push("ApiContact:err");
            }
          }
          const lidUtils = store?.LidUtils || safeRequire("WAWebLidUtils");
          if (lidUtils && wid && typeof lidUtils.getCurrentLid === "function") {
            try {
              const lid = await lidUtils.getCurrentLid(wid);
              if (pickJid(lid)) {
                return { found: true, jid: jidStr, method: "LidUtils.getCurrentLid", diag: "lid" };
              }
            } catch {
              notes.push("LidUtils:err");
            }
          }
          const chatStore = store?.Chat || safeRequire("WAWebChatCollection")?.ChatCollection;
          if (chatStore && typeof chatStore.get === "function") {
            try {
              const existingChat = chatStore.get(wid || jidStr) || chatStore.get(jidStr);
              if (existingChat) {
                return { found: true, jid: jidStr, method: "ChatCache", diag: "chat" };
              }
            } catch {
            }
          }
          const contactStore = store?.Contact || safeRequire("WAWebContactCollection")?.ContactCollection;
          if (contactStore && typeof contactStore.get === "function") {
            try {
              const contact = contactStore.get(jidStr);
              if (contact && contact.isWAContact === true) {
                return { found: true, jid: jidStr, method: "ContactCache", diag: "cached" };
              }
            } catch {
            }
          }
          try {
            const thumbBridge = safeRequire("WAWebContactProfilePicThumbBridge");
            if (thumbBridge && typeof thumbBridge.requestProfilePicFromServer === "function") {
              const res = await thumbBridge.requestProfilePicFromServer(wid || jidStr);
              const u = res && (res.eurl || res.imgFull || res.img);
              if (typeof u === "string" && /^https?:\/\//i.test(u)) {
                return { found: true, jid: jidStr, method: "ProfilePicServer", diag: "pic" };
              }
            }
          } catch {
            notes.push("PicServer:err");
          }
          return { found: false, jid: null, method: "pageProbe", diag: notes.join(",") || "none" };
        }, digits),
        14e3,
        "pageProbe"
      );
      return { ...result, error: null };
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      return { found: false, jid: null, method: "pageProbe", diag: "page:err", error: msg };
    }
  }
  async function resolveWhatsAppJid(formattedNumber) {
    const fallbackJid = `${formattedNumber}@c.us`;
    if (!client || !isClientReady) {
      return {
        isRegistered: false,
        resolvedJid: fallbackJid,
        errorMessage: "Klien WhatsApp belum siap.",
        method: "none",
        diag: "client-not-ready"
      };
    }
    const diagParts = [];
    let firstError = null;
    if (typeof client.getNumberId === "function") {
      for (const candidate of [formattedNumber, fallbackJid]) {
        try {
          const numberId = await withTimeout(client.getNumberId(candidate), 1e4, "getNumberId");
          const extracted = extractJidFromResult(numberId);
          if (extracted) {
            return {
              isRegistered: true,
              resolvedJid: extracted,
              errorMessage: null,
              method: "getNumberId",
              diag: "ok"
            };
          }
          diagParts.push("getNumberId:null");
        } catch (err) {
          firstError = err instanceof Error ? err.message : String(err);
          diagParts.push(`getNumberId:err(${firstError.slice(0, 40)})`);
          break;
        }
      }
    } else {
      diagParts.push("getNumberId:missing");
    }
    const isTransient = Boolean(
      firstError && /evaluation failed|timeout|protocol error|execution context|no lid/i.test(firstError)
    );
    if (isTransient) {
      await new Promise((resolve) => setTimeout(resolve, 450));
    }
    let isRegError = null;
    try {
      const registered = await withTimeout(
        client.isRegisteredUser(fallbackJid),
        1e4,
        "isRegisteredUser"
      );
      if (registered) {
        return {
          isRegistered: true,
          resolvedJid: fallbackJid,
          errorMessage: null,
          method: "isRegisteredUser",
          diag: "ok"
        };
      }
      diagParts.push("isReg:false");
    } catch (fallbackErr) {
      isRegError = fallbackErr instanceof Error ? fallbackErr.message : String(fallbackErr);
      diagParts.push(`isReg:err(${isRegError.slice(0, 40)})`);
    }
    const probe = await probeWhatsAppRegistrationViaPage(formattedNumber);
    if (probe.found && probe.jid) {
      return {
        isRegistered: true,
        resolvedJid: probe.jid,
        errorMessage: null,
        method: probe.method,
        diag: probe.diag
      };
    }
    diagParts.push(`page:${probe.diag}`);
    if (typeof client.getProfilePicUrl === "function") {
      try {
        const pic = await withTimeout(client.getProfilePicUrl(fallbackJid), 5e3, "verifyPicUrl");
        if (typeof pic === "string" && /^https?:\/\//i.test(pic)) {
          return {
            isRegistered: true,
            resolvedJid: fallbackJid,
            errorMessage: null,
            method: "getProfilePicUrl",
            diag: "pic-verified"
          };
        }
      } catch {
      }
    }
    const fatalErr = probe.error || isRegError || firstError;
    if (fatalErr && diagParts.every((p) => p.includes(":err") || p.includes(":missing"))) {
      return {
        isRegistered: false,
        resolvedJid: fallbackJid,
        errorMessage: fatalErr,
        method: "failed",
        diag: diagParts.join(" | ")
      };
    }
    return {
      isRegistered: false,
      resolvedJid: fallbackJid,
      errorMessage: null,
      method: "not_found",
      diag: diagParts.join(" | ")
    };
  }
  async function getCachedProfilePicUrl(targetJid, fallbackDigits) {
    if (!client || !isClientReady || !targetJid) return null;
    const now = Date.now();
    const cached = profilePicCache.get(targetJid);
    if (cached && cached.expiresAt > now) {
      return cached.url;
    }
    const cleanFallback = fallbackDigits ? fallbackDigits.replace(/[^0-9]/g, "") : "";
    const candidateJids = Array.from(
      new Set([
        targetJid,
        ...cleanFallback.length >= 5 ? [`${cleanFallback}@c.us`] : []
      ].filter(Boolean))
    );
    const setCacheEntry = (key, url) => {
      if (profilePicCache.size >= MAX_CACHE_ENTRIES) {
        const firstKey = profilePicCache.keys().next().value;
        if (firstKey) profilePicCache.delete(firstKey);
      }
      profilePicCache.set(key, {
        url,
        expiresAt: now + (url ? PROFILE_PIC_TTL_MS : PROFILE_PIC_MISS_TTL_MS)
      });
    };
    let resolvedUrl = null;
    if (typeof client.getProfilePicUrl === "function") {
      for (const jid of candidateJids) {
        try {
          const pic = await withTimeout(client.getProfilePicUrl(jid), 5e3, "getProfilePicUrl");
          if (typeof pic === "string" && /^https?:\/\//i.test(pic)) {
            resolvedUrl = pic;
            break;
          }
        } catch {
        }
      }
    }
    if (!resolvedUrl && typeof client.getContactById === "function") {
      for (const jid of candidateJids) {
        try {
          const contact = await withTimeout(client.getContactById(jid), 5e3, "getContactById");
          if (contact && typeof contact.getProfilePicUrl === "function") {
            const pic = await withTimeout(contact.getProfilePicUrl(), 5e3, "contact.getProfilePicUrl");
            if (typeof pic === "string" && /^https?:\/\//i.test(pic)) {
              resolvedUrl = pic;
              break;
            }
          }
        } catch {
        }
      }
    }
    if (!resolvedUrl && client.pupPage) {
      try {
        const thumbUrl = await withTimeout(
          client.pupPage.evaluate(async (jids) => {
            const win = window;
            const safeReq = (mod) => {
              try {
                if (typeof win.require === "function") {
                  return win.require(mod) || null;
                }
              } catch {
                return null;
              }
              return null;
            };
            const widFactory = safeReq("WAWebWidFactory") || win.Store?.WidFactory || null;
            const thumbBridge = safeReq("WAWebContactProfilePicThumbBridge") || null;
            const thumbStore = win.Store?.ProfilePicThumb || safeReq("WAWebProfilePicThumbCollection")?.ProfilePicThumbCollection || null;
            for (const jid of jids) {
              try {
                let wid = jid;
                if (widFactory && typeof widFactory.createWid === "function") {
                  wid = widFactory.createWid(jid);
                }
                if (thumbBridge && typeof thumbBridge.requestProfilePicFromServer === "function") {
                  const res = await thumbBridge.requestProfilePicFromServer(wid);
                  const u = res && (res.eurl || res.imgFull || res.img);
                  if (typeof u === "string" && /^https?:\/\//i.test(u)) return u;
                }
                const storeObj = thumbStore;
                if (storeObj) {
                  let entry = null;
                  if (typeof storeObj.find === "function") {
                    entry = await storeObj.find(wid) || null;
                  } else if (typeof storeObj.get === "function") {
                    entry = storeObj.get(wid) || null;
                  }
                  if (entry) {
                    const u = entry.eurl || entry.imgFull || entry.img;
                    if (typeof u === "string" && /^https?:\/\//i.test(u)) return u;
                  }
                }
              } catch {
              }
            }
            return null;
          }, candidateJids),
          5e3,
          "pupPage.profilePicThumb"
        );
        if (typeof thumbUrl === "string" && /^https?:\/\//i.test(thumbUrl)) {
          resolvedUrl = thumbUrl;
        }
      } catch {
      }
    }
    setCacheEntry(targetJid, resolvedUrl);
    if (resolvedUrl && cleanFallback.length >= 5) {
      setCacheEntry(`${cleanFallback}@c.us`, resolvedUrl);
    }
    return resolvedUrl;
  }
  async function fetchContactPresence(targetJid) {
    if (!client || !isClientReady || !client.pupPage || !targetJid || targetJid.endsWith("@g.us")) {
      return null;
    }
    try {
      const presence = await withTimeout(
        client.pupPage.evaluate(async (jid) => {
          const win = window;
          const safeReq = (mod) => {
            try {
              if (typeof win.require === "function") {
                return win.require(mod) || null;
              }
            } catch {
              return null;
            }
            return null;
          };
          const widFactory = safeReq("WAWebWidFactory") || win.Store?.WidFactory || null;
          const presenceStore = win.Store?.Presence || safeReq("WAWebPresenceCollection")?.PresenceCollection || null;
          const chatStore = win.Store?.Chat || safeReq("WAWebChatCollection")?.ChatCollection || null;
          const presenceBridge = safeReq("WAWebPresenceBridge") || null;
          const chatPresenceBridge = safeReq("WAWebChatPresenceBridge") || null;
          const apiContact = safeReq("WAWebApiContact") || null;
          const lidUtils = win.Store?.LidUtils || safeReq("WAWebLidUtils") || null;
          if (!presenceStore && !chatStore) return null;
          const makeWid = (id) => {
            if (widFactory && typeof widFactory.createWid === "function") {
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
            if (jid.endsWith("@lid") && lidUtils && typeof lidUtils.getPhoneNumber === "function") {
              const pn = await lidUtils.getPhoneNumber(primaryWid);
              if (pn && typeof pn._serialized === "string") candidateStrs.push(pn._serialized);
            } else if (!jid.endsWith("@lid") && apiContact && typeof apiContact.getCurrentLid === "function") {
              const lid = await apiContact.getCurrentLid(primaryWid);
              if (lid && typeof lid._serialized === "string") candidateStrs.push(lid._serialized);
            }
          } catch {
          }
          const uniqueStrs = Array.from(new Set(candidateStrs));
          const candidateWids = uniqueStrs.map((s) => makeWid(s));
          const readEntry = () => {
            for (let i = 0; i < uniqueStrs.length; i += 1) {
              const s = uniqueStrs[i];
              const wObj = candidateWids[i];
              if (presenceStore && typeof presenceStore.get === "function") {
                try {
                  const byWid = presenceStore.get(wObj);
                  if (byWid) return byWid;
                  const byStr = presenceStore.get(s);
                  if (byStr) return byStr;
                } catch {
                }
              }
              if (chatStore && typeof chatStore.get === "function") {
                try {
                  const ch = chatStore.get(wObj) || chatStore.get(s);
                  if (ch && ch.presence && typeof ch.presence === "object") {
                    return ch.presence;
                  }
                } catch {
                }
              }
            }
            return null;
          };
          let entry = readEntry();
          if (!entry || !entry.hasData) {
            for (const wObj of candidateWids) {
              try {
                if (presenceBridge && typeof presenceBridge.subscribePresence === "function") {
                  await Promise.race([
                    presenceBridge.subscribePresence(wObj),
                    new Promise((r) => setTimeout(r, 700))
                  ]);
                } else if (chatPresenceBridge && typeof chatPresenceBridge.subscribePresence === "function") {
                  await Promise.race([
                    chatPresenceBridge.subscribePresence(wObj),
                    new Promise((r) => setTimeout(r, 700))
                  ]);
                } else if (presenceStore && typeof presenceStore.find === "function") {
                  entry = await Promise.race([
                    presenceStore.find(wObj),
                    new Promise((r) => setTimeout(() => r(null), 700))
                  ]) || entry;
                }
              } catch {
              }
            }
            for (let retry = 0; retry < 3; retry += 1) {
              entry = readEntry() || entry;
              if (entry && (entry.hasData || entry.isOnline || entry.chatstate)) break;
              await new Promise((r) => setTimeout(r, 260));
            }
            entry = readEntry() || entry;
          }
          if (!entry) {
            return { isOnline: false, state: "unavailable", lastSeen: null };
          }
          const chatstate = entry.chatstate || null;
          const rawType = String(
            chatstate?.type || entry.type || (entry.isOnline ? "available" : "unavailable")
          ).toLowerCase();
          const rawLastSeen = Number(
            chatstate?.t ?? chatstate?.lastSeen ?? entry.t ?? entry.lastSeen ?? 0
          );
          const isOnline = Boolean(
            entry.isOnline || rawType === "available" || rawType === "composing" || rawType === "recording"
          );
          const state = rawType === "composing" ? "composing" : rawType === "recording" ? "recording" : isOnline ? "available" : "unavailable";
          const lastSeen = Number.isFinite(rawLastSeen) && rawLastSeen > 0 ? rawLastSeen > 1e12 ? Math.floor(rawLastSeen / 1e3) : Math.floor(rawLastSeen) : null;
          return {
            isOnline,
            state,
            lastSeen
          };
        }, targetJid),
        3500,
        "pupPage.presence"
      );
      return presence;
    } catch {
      return null;
    }
  }
  function extractCallInfo(msg) {
    if (!msg || String(msg.type || "") !== "call_log") return null;
    const subtype = String(msg._data?.subtype || "").toLowerCase();
    const isVideo = Boolean(msg._data?.isVideo || subtype.includes("video"));
    const isMissed = Boolean(
      subtype.includes("miss") || subtype.includes("declined") || subtype.includes("reject") || subtype.includes("silence") || subtype.includes("no_answer")
    );
    const isOutgoing = Boolean(msg.fromMe || subtype.includes("outgoing"));
    const durationSec = Number(msg._data?.duration ?? msg.duration ?? 0) || 0;
    return {
      isVideo,
      isMissed,
      isOutgoing,
      durationSec,
      subtype
    };
  }
  function getMessagePreviewText(msg) {
    if (!msg) return "";
    const body = typeof msg.body === "string" ? msg.body.trim() : "";
    const type = String(msg.type || "chat");
    if (type === "call_log") {
      const info = extractCallInfo(msg);
      if (info) {
        if (info.isMissed) {
          return info.isVideo ? "[Panggilan video tak terjawab]" : "[Panggilan suara tak terjawab]";
        }
        if (info.isOutgoing) {
          return info.isVideo ? "[Panggilan video keluar]" : "[Panggilan suara keluar]";
        }
        return info.isVideo ? "[Panggilan video masuk]" : "[Panggilan suara masuk]";
      }
      return "[Log Panggilan]";
    }
    if (type === "image") return body ? `[Foto] ${body}` : "[Foto]";
    if (type === "video") return body ? `[Video] ${body}` : "[Video]";
    if (type === "audio" || type === "ptt") return "[Pesan Suara]";
    if (type === "sticker") return "[Stiker]";
    if (type === "document") {
      const fname = msg._data?.filename || body;
      return fname ? `[Dokumen] ${fname}` : "[Dokumen]";
    }
    if (type === "location") return "[Lokasi]";
    if (type === "vcard" || type === "multi_vcard") return "[Kontak]";
    if (type === "revoked") return "Pesan telah dihapus";
    if (body) return body;
    if (msg.hasMedia) return "[Media]";
    return "";
  }
  async function serializeChat(chat, fetchAvatar = true) {
    const id = String(chat.id?._serialized || "");
    const isGroup = Boolean(chat.isGroup || id.endsWith("@g.us"));
    let phoneDigits = extractPhoneDigitsFromChatId(id, isGroup);
    let displayName = typeof chat.name === "string" ? chat.name.trim() : "";
    if (!isGroup && (!phoneDigits || !displayName)) {
      try {
        if (typeof chat.getContact === "function") {
          const contact = await chat.getContact();
          if (contact) {
            if (!phoneDigits && typeof contact.number === "string") {
              const numDigits = contact.number.replace(/[^0-9]/g, "");
              if (numDigits.length >= 5) phoneDigits = numDigits;
            }
            if (!displayName) {
              displayName = (contact.name || contact.pushname || "").trim();
            }
          }
        }
      } catch {
      }
    }
    if (!displayName) {
      displayName = phoneDigits ? `+${phoneDigits}` : id.split("@")[0] || "Kontak WhatsApp";
    }
    const profilePicUrl = fetchAvatar && id ? await getCachedProfilePicUrl(id, phoneDigits) : null;
    const lastMsg = chat.lastMessage || null;
    const timestamp = Number(lastMsg?.timestamp || chat.timestamp || 0);
    const lastMessageId = lastMsg?.id?._serialized ? String(lastMsg.id._serialized) : null;
    const lastMessageAck = lastMsg && lastMsg.fromMe ? typeof lastMsg.ack === "number" ? lastMsg.ack : 1 : null;
    const participantCount = isGroup && Array.isArray(chat.participants) ? chat.participants.length : null;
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
      lastMessageAck
    };
  }
  async function serializeMessage(msg, chatId) {
    const id = String(msg.id?._serialized || `${msg.timestamp || Date.now()}-${Math.random().toString(36).slice(2, 8)}`);
    const type = String(msg.type || "chat");
    const fromMe = Boolean(msg.fromMe);
    let senderName = "";
    let senderPhone = "";
    if (!fromMe) {
      const authorJid = String(msg.author || msg.from || "");
      if (authorJid.endsWith("@c.us") || authorJid.endsWith("@s.whatsapp.net")) {
        senderPhone = (authorJid.split("@")[0] || "").replace(/[^0-9]/g, "");
      }
      if (chatId.endsWith("@g.us") && typeof msg.getContact === "function") {
        try {
          const contact = await msg.getContact();
          if (contact) {
            senderName = (contact.name || contact.pushname || "").trim();
            if (!senderPhone && typeof contact.number === "string") {
              senderPhone = contact.number.replace(/[^0-9]/g, "");
            }
          }
        } catch {
        }
      }
    }
    let quotedBody = null;
    let quotedId = null;
    if (msg.hasQuotedMsg && typeof msg.getQuotedMessage === "function") {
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
    const ack = typeof msg.ack === "number" ? msg.ack : fromMe ? 1 : 0;
    const msgTs = Number(msg.timestamp || Math.floor(Date.now() / 1e3));
    const ackMeta = fromMe ? recordMessageAckMeta(id, ack, null, msgTs) : null;
    let thumbnailUrl = null;
    if (type === "video" || type === "image") {
      const rawThumb = typeof msg._data?.body === "string" ? msg._data.body.replace(/\s+/g, "") : "";
      if (rawThumb.length > 64 && /^[A-Za-z0-9+/=]+$/.test(rawThumb)) {
        thumbnailUrl = `data:image/jpeg;base64,${rawThumb}`;
      }
    }
    return {
      id,
      chatId,
      body: typeof msg.body === "string" ? msg.body : "",
      fromMe,
      timestamp: msgTs,
      type,
      ack,
      ackMeta,
      hasMedia: Boolean(msg.hasMedia || ["image", "video", "audio", "ptt", "sticker", "document"].includes(type)),
      senderName,
      senderPhone,
      quotedBody,
      quotedId,
      filename: typeof msg._data?.filename === "string" ? msg._data.filename : null,
      thumbnailUrl,
      callInfo
    };
  }
  async function enrichVideoThumbnails(serializedList) {
    if (!client?.pupPage) return;
    const missingIds = serializedList.filter((m) => m.type === "video" && !m.thumbnailUrl && m.id).slice(-20).map((m) => m.id);
    if (missingIds.length === 0) return;
    try {
      const thumbMap = await withTimeout(
        client.pupPage.evaluate((ids) => {
          const w = window;
          const safeReq = (mod) => {
            try {
              return typeof w.require === "function" ? w.require(mod) || null : null;
            } catch {
              return null;
            }
          };
          const msgStore = w.Store?.Msg || safeReq("WAWebMsgCollection")?.MsgCollection || null;
          const out = {};
          if (!msgStore || typeof msgStore.get !== "function") return out;
          for (const id of ids) {
            try {
              const m = msgStore.get(id);
              if (!m) continue;
              const rawBody = typeof m.body === "string" ? m.body.replace(/\s+/g, "") : "";
              if (rawBody.length > 64 && /^[A-Za-z0-9+/=]+$/.test(rawBody)) {
                out[id] = `data:image/jpeg;base64,${rawBody}`;
              }
            } catch {
            }
          }
          return out;
        }, missingIds),
        3e3,
        "pupPage.videoThumbs"
      );
      if (thumbMap && typeof thumbMap === "object") {
        for (const item of serializedList) {
          if (!item.thumbnailUrl && typeof thumbMap[item.id] === "string") {
            item.thumbnailUrl = thumbMap[item.id];
          }
        }
      }
    } catch {
    }
  }
  function isSafeMediaMime(mime) {
    const clean = mime.split(";")[0].trim().toLowerCase();
    if (!/^[a-z0-9.+-]+\/[a-z0-9.+-]+$/.test(clean)) return false;
    if (clean === "image/svg+xml" || clean === "text/html") return false;
    return clean.startsWith("image/") || clean.startsWith("video/") || clean.startsWith("audio/") || clean.startsWith("application/") || clean.startsWith("text/");
  }
  function cancelActiveSend(reasonMessage = "Pengiriman pesan dibatalkan.") {
    if (!currentSend.isActive) return;
    currentSend.cancelRequested = true;
    const owner = getSendOwnerSocket();
    if (owner) {
      owner.emit("bulk_send_cancelled", { message: reasonMessage });
    }
  }
  async function safeDestroyClient() {
    if (!client) return;
    const instance = client;
    client = null;
    const browser = instance.pupBrowser;
    const destroyTask = Promise.resolve().then(() => instance.destroy()).catch((err) => {
      const msg = err instanceof Error ? err.message : String(err);
      if (!isTransientPuppeteerError(err)) {
        console.warn("Peringatan saat menghancurkan klien WhatsApp:", msg);
      }
    });
    await Promise.race([destroyTask, new Promise((resolve) => setTimeout(resolve, 6e3))]);
    try {
      if (browser && typeof browser.close === "function") {
        await Promise.race([
          browser.close().catch(() => {
          }),
          new Promise((resolve) => setTimeout(resolve, 2500))
        ]);
      }
    } catch {
    }
    try {
      const proc = browser && typeof browser.process === "function" ? browser.process() : null;
      if (proc && !proc.killed && typeof proc.kill === "function") {
        proc.kill("SIGKILL");
      }
    } catch {
    }
  }
  async function initializeWhatsAppClient({ forceRestart = false } = {}) {
    if (!waEngine) return;
    clearReconnectTimer();
    if (isInitializingClient && !forceRestart) {
      console.log("Inisialisasi klien sudah berjalan, mengabaikan permintaan duplikat.");
      return;
    }
    if (isClientReady && !forceRestart) {
      return;
    }
    isInitializingClient = true;
    isClientReady = false;
    latestQrDataUrl = null;
    connectionState = "initializing";
    console.log("Menginisialisasi klien WhatsApp...");
    io.emit("engine_status", {
      engineAvailable: true,
      status: "initializing",
      message: "Sedang menyiapkan koneksi WhatsApp dan menunggu QR Code..."
    });
    if (client) {
      await safeDestroyClient();
    }
    const findLocalBrowserExecutable = () => {
      const envCandidates = [
        process.env.PUPPETEER_EXECUTABLE_PATH,
        process.env.CHROME_PATH,
        process.env.BROWSER_PATH
      ];
      for (const candidate of envCandidates) {
        if (candidate && fs.existsSync(candidate)) return candidate;
      }
      const home = os.homedir();
      const localAppData = process.env.LOCALAPPDATA || "";
      const programFiles = process.env.PROGRAMFILES || "C:\\Program Files";
      const programFilesX86 = process.env["PROGRAMFILES(X86)"] || "C:\\Program Files (x86)";
      const candidates = process.platform === "win32" ? [
        path.join(programFiles, "Google", "Chrome", "Application", "chrome.exe"),
        path.join(programFilesX86, "Google", "Chrome", "Application", "chrome.exe"),
        localAppData ? path.join(localAppData, "Google", "Chrome", "Application", "chrome.exe") : "",
        path.join(programFiles, "Microsoft", "Edge", "Application", "msedge.exe"),
        path.join(programFilesX86, "Microsoft", "Edge", "Application", "msedge.exe"),
        localAppData ? path.join(localAppData, "Microsoft", "Edge", "Application", "msedge.exe") : "",
        path.join(programFiles, "BraveSoftware", "Brave-Browser", "Application", "brave.exe"),
        path.join(programFilesX86, "BraveSoftware", "Brave-Browser", "Application", "brave.exe"),
        localAppData ? path.join(localAppData, "BraveSoftware", "Brave-Browser", "Application", "brave.exe") : "",
        localAppData ? path.join(localAppData, "Chromium", "Application", "chrome.exe") : ""
      ] : process.platform === "darwin" ? [
        "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome",
        path.join(home, "Applications", "Google Chrome.app", "Contents", "MacOS", "Google Chrome"),
        "/Applications/Microsoft Edge.app/Contents/MacOS/Microsoft Edge",
        path.join(home, "Applications", "Microsoft Edge.app", "Contents", "MacOS", "Microsoft Edge"),
        "/Applications/Brave Browser.app/Contents/MacOS/Brave Browser",
        path.join(home, "Applications", "Brave Browser.app", "Contents", "MacOS", "Brave Browser"),
        "/Applications/Chromium.app/Contents/MacOS/Chromium",
        path.join(home, "Applications", "Chromium.app", "Contents", "MacOS", "Chromium"),
        "/Applications/Arc.app/Contents/MacOS/Arc",
        "/Applications/Vivaldi.app/Contents/MacOS/Vivaldi"
      ] : [
        "/usr/bin/google-chrome",
        "/usr/bin/google-chrome-stable",
        "/usr/bin/chromium",
        "/usr/bin/chromium-browser",
        "/usr/lib/chromium/chromium",
        "/usr/lib/chromium-browser/chromium-browser",
        "/snap/bin/chromium",
        "/usr/bin/microsoft-edge",
        "/usr/bin/microsoft-edge-stable",
        "/usr/bin/brave-browser",
        "/usr/bin/brave-browser-stable",
        "/var/lib/flatpak/exports/bin/com.google.Chrome",
        "/var/lib/flatpak/exports/bin/org.chromium.Chromium",
        path.join(home, ".local/share/flatpak/exports/bin/com.google.Chrome"),
        path.join(home, ".local/share/flatpak/exports/bin/org.chromium.Chromium")
      ];
      const foundPath = candidates.find((p) => Boolean(p) && fs.existsSync(p));
      if (foundPath) return foundPath;
      const lookupCmd = process.platform === "win32" ? "where" : "which";
      const binaries = process.platform === "win32" ? ["chrome.exe", "msedge.exe", "brave.exe"] : [
        "google-chrome",
        "google-chrome-stable",
        "chromium",
        "chromium-browser",
        "microsoft-edge",
        "brave-browser"
      ];
      for (const bin of binaries) {
        try {
          const out = execFileSync(lookupCmd, [bin], {
            encoding: "utf8",
            stdio: ["ignore", "pipe", "ignore"],
            timeout: 3e3
          }).trim();
          const firstLine = out.split(/\r?\n/).map((l) => l.trim()).find(Boolean);
          if (firstLine && fs.existsSync(firstLine)) {
            return firstLine;
          }
        } catch {
        }
      }
      return void 0;
    };
    cleanStaleBrowserLocks();
    const launchArgs = [
      "--no-sandbox",
      "--disable-setuid-sandbox",
      "--disable-dev-shm-usage",
      "--disable-extensions",
      "--disable-background-timer-throttling",
      "--disable-backgrounding-occluded-windows",
      "--disable-renderer-backgrounding"
    ];
    if (process.platform === "linux") {
      launchArgs.push("--disable-gpu");
    }
    const executablePath = findLocalBrowserExecutable();
    const puppeteerOptions = {
      headless: true,
      timeout: 6e4,
      protocolTimeout: 12e4,
      args: launchArgs
    };
    if (executablePath) {
      puppeteerOptions.executablePath = executablePath;
      console.log(`[OK] Sistem: ${process.platform}/${process.arch} | Browser lokal: ${executablePath}`);
    } else {
      console.log(
        `[INFO] Sistem: ${process.platform}/${process.arch} | Browser sistem tidak ditemukan, menggunakan browser bawaan Puppeteer...`
      );
    }
    const instance = new waEngine.Client({
      authStrategy: new waEngine.LocalAuth({
        clientId: "whatsapp-checker",
        dataPath: SESSION_DIR
      }),
      authTimeoutMs: 6e4,
      webVersionCache: {
        type: "none"
      },
      puppeteer: puppeteerOptions
    });
    client = instance;
    instance.on("qr", async (rawQr) => {
      if (client !== instance) return;
      const qr = typeof rawQr === "string" ? rawQr : String(rawQr ?? "");
      consecutiveInitFailures = 0;
      isInitializingClient = false;
      isClientReady = false;
      connectionState = "qr";
      if (waEngine.qrcodeTerminal) {
        waEngine.qrcodeTerminal.generate(qr, { small: true });
      }
      try {
        latestQrDataUrl = await QRCode.toDataURL(qr, { width: 240, margin: 2 });
        io.emit("qr_code", { qrCodeUrl: latestQrDataUrl });
      } catch (qrErr) {
        const msg = qrErr instanceof Error ? qrErr.message : String(qrErr);
        console.error("Gagal membuat gambar QR lokal:", msg);
      }
    });
    instance.on("authenticated", () => {
      if (client !== instance) return;
      console.log("Sesi WhatsApp berhasil diautentikasi.");
      latestQrDataUrl = null;
    });
    instance.on("ready", () => {
      if (client !== instance) return;
      console.log("Klien WhatsApp siap digunakan.");
      consecutiveInitFailures = 0;
      isClientReady = true;
      isInitializingClient = false;
      latestQrDataUrl = null;
      connectionState = "ready";
      io.emit("whatsapp_ready", { message: "WhatsApp client terhubung dan siap!" });
    });
    instance.on("auth_failure", async (rawMsg) => {
      if (client !== instance) return;
      const msg = String(rawMsg || "Autentikasi gagal");
      console.error("Autentikasi WhatsApp gagal:", msg);
      cancelActiveScan("Autentikasi WhatsApp gagal.");
      cancelActiveSend("Autentikasi WhatsApp gagal.");
      isClientReady = false;
      isInitializingClient = false;
      latestQrDataUrl = null;
      connectionState = "disconnected";
      io.emit("auth_failure", { message: msg });
      await safeDestroyClient();
      scheduleReconnect(5e3);
    });
    instance.on("disconnected", async (rawReason) => {
      if (client !== instance) return;
      const reason = String(rawReason || "Terputus");
      const isLogout = /LOGOUT/i.test(reason);
      console.log("Klien WhatsApp terputus:", reason);
      cancelActiveScan("Koneksi WhatsApp terputus.");
      cancelActiveSend("Koneksi WhatsApp terputus.");
      profilePicCache.clear();
      if (isLogout) {
        messageAckMetaMap.clear();
      }
      isClientReady = false;
      isInitializingClient = false;
      latestQrDataUrl = null;
      connectionState = "disconnected";
      io.emit("whatsapp_disconnected", {
        reason: isLogout ? "LOGOUT \u2014 Sesi berakhir. Menyiapkan QR Code baru..." : reason
      });
      await safeDestroyClient();
      if (isLogout) {
        await new Promise((r) => setTimeout(r, 900));
        await removeDirSafely(SESSION_DIR);
      }
      scheduleReconnect(isLogout ? 2e3 : 5e3);
    });
    instance.on("message_create", async (rawMsg) => {
      if (client !== instance || !isClientReady) return;
      const msg = rawMsg;
      try {
        const chatId = msg.fromMe ? String(msg.to || msg.id?.remote || "") : String(msg.from || msg.id?.remote || "");
        const msgType = String(msg.type || "chat");
        if (!chatId || !isInboxChatId(chatId) || IGNORED_INBOX_MSG_TYPES.has(msgType)) return;
        if (currentScan.isActive || currentSend.isActive) {
          const isGroup = chatId.endsWith("@g.us");
          const phoneDigits = extractPhoneDigitsFromChatId(chatId, isGroup);
          const timestamp = Number(msg.timestamp || Math.floor(Date.now() / 1e3));
          const type = String(msg.type || "chat");
          const preview = getMessagePreviewText(msg);
          const callInfo = extractCallInfo(msg);
          const ack = typeof msg.ack === "number" ? msg.ack : msg.fromMe ? 1 : 0;
          const msgId = String(msg.id?._serialized || `${timestamp}-${Math.random().toString(36).slice(2, 8)}`);
          const ackMeta = msg.fromMe ? recordMessageAckMeta(msgId, ack, null, timestamp) : null;
          io.emit("inbox_incoming_message", {
            chat: {
              id: chatId,
              name: phoneDigits ? `+${phoneDigits}` : chatId.split("@")[0] || "Kontak WhatsApp",
              phoneDigits,
              isGroup,
              participantCount: null,
              profilePicUrl: profilePicCache.get(chatId)?.url || null,
              unreadCount: msg.fromMe ? 0 : 1,
              timestamp,
              lastMessageId: msgId,
              lastMessagePreview: preview,
              lastMessageFromMe: Boolean(msg.fromMe),
              lastMessageAck: msg.fromMe ? ack : null
            },
            message: {
              id: msgId,
              chatId,
              body: typeof msg.body === "string" ? msg.body : "",
              fromMe: Boolean(msg.fromMe),
              timestamp,
              type,
              ack,
              ackMeta,
              hasMedia: Boolean(msg.hasMedia || ["image", "video", "audio", "ptt", "sticker", "document"].includes(type)),
              senderName: "",
              senderPhone: phoneDigits,
              quotedBody: null,
              quotedId: null,
              filename: typeof msg._data?.filename === "string" ? msg._data.filename : null,
              callInfo
            }
          });
          return;
        }
        let chatObj = null;
        if (typeof msg.getChat === "function") {
          try {
            chatObj = await withTimeout(msg.getChat(), 5e3, "msg.getChat");
          } catch {
            chatObj = null;
          }
        }
        const resolvedChatId = chatObj?.id?._serialized || chatId;
        if (!isInboxChatId(resolvedChatId)) return;
        const serializedMsg = await serializeMessage(msg, resolvedChatId);
        const serializedChat = chatObj ? await serializeChat(chatObj, true) : {
          id: resolvedChatId,
          name: extractPhoneDigitsFromChatId(resolvedChatId, resolvedChatId.endsWith("@g.us")) ? `+${extractPhoneDigitsFromChatId(resolvedChatId, false)}` : resolvedChatId.split("@")[0] || "Kontak WhatsApp",
          phoneDigits: extractPhoneDigitsFromChatId(resolvedChatId, resolvedChatId.endsWith("@g.us")),
          isGroup: resolvedChatId.endsWith("@g.us"),
          participantCount: null,
          profilePicUrl: await getCachedProfilePicUrl(resolvedChatId),
          unreadCount: msg.fromMe ? 0 : 1,
          timestamp: serializedMsg.timestamp,
          lastMessageId: serializedMsg.id,
          lastMessagePreview: getMessagePreviewText(msg),
          lastMessageFromMe: Boolean(msg.fromMe),
          lastMessageAck: msg.fromMe ? serializedMsg.ack : null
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
            durationSec: serializedMsg.callInfo.durationSec
          };
          upsertRecentCallLog(callEntry);
          io.emit("inbox_call_log", { call: callEntry });
        }
        io.emit("inbox_incoming_message", {
          chat: serializedChat,
          message: serializedMsg
        });
      } catch (err) {
        const errMsg = err instanceof Error ? err.message : String(err);
        console.warn("Peringatan saat memproses pesan masuk:", errMsg);
      }
    });
    instance.on("message_ack", (rawMsg, rawAck) => {
      if (client !== instance || !isClientReady) return;
      const msg = rawMsg;
      const chatId = msg.fromMe ? String(msg.to || msg.id?.remote || "") : String(msg.from || msg.id?.remote || "");
      const messageId = String(msg.id?._serialized || "");
      const ack = typeof rawAck === "number" ? rawAck : Number(rawAck ?? msg.ack ?? 0);
      if (!chatId || !messageId || !Number.isFinite(ack)) return;
      const ackMeta = recordMessageAckMeta(
        messageId,
        ack,
        Math.floor(Date.now() / 1e3),
        msg.timestamp ?? null
      );
      io.emit("inbox_message_ack", {
        chatId,
        messageId,
        ack,
        sentAt: ackMeta.sentAt,
        deliveredAt: ackMeta.deliveredAt,
        readAt: ackMeta.readAt
      });
    });
    instance.on("call", async (rawCall) => {
      if (client !== instance || !isClientReady || !rawCall || typeof rawCall !== "object") return;
      try {
        const c = rawCall;
        const rawFrom = String(c.from || "");
        if (!isInboxChatId(rawFrom)) return;
        const isGroup = Boolean(c.isGroup || rawFrom.endsWith("@g.us"));
        const phoneDigits = extractPhoneDigitsFromChatId(rawFrom, isGroup);
        const timestamp = Number(c.timestamp || Math.floor(Date.now() / 1e3));
        const isVideo = Boolean(c.isVideo);
        const isOutgoing = Boolean(c.fromMe);
        const callId = String(c.id || `call-${rawFrom}-${timestamp}`);
        let displayName = phoneDigits ? `+${phoneDigits}` : rawFrom.split("@")[0] || "Kontak WhatsApp";
        let profilePicUrl = profilePicCache.get(rawFrom)?.url || null;
        if (!currentScan.isActive && !currentSend.isActive) {
          try {
            if (typeof instance.getContactById === "function") {
              const contact = await withTimeout(instance.getContactById(rawFrom), 4e3, "call.contact");
              if (contact) {
                const candidate = (contact.name || contact.pushname || "").trim();
                if (candidate) displayName = candidate;
              }
            }
            if (!profilePicUrl) {
              profilePicUrl = await getCachedProfilePicUrl(rawFrom, phoneDigits);
            }
          } catch {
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
          durationSec: 0
        };
        upsertRecentCallLog(entry);
        io.emit("inbox_call_log", { call: entry });
      } catch (callErr) {
        const msg = callErr instanceof Error ? callErr.message : String(callErr);
        console.warn("Peringatan saat memproses event call:", msg);
      }
    });
    try {
      await instance.initialize();
    } catch (initError) {
      if (client !== instance) return;
      const msg = initError instanceof Error ? initError.message : String(initError);
      consecutiveInitFailures += 1;
      console.error(`Gagal menginisialisasi klien WhatsApp (percobaan #${consecutiveInitFailures}):`, msg);
      isClientReady = false;
      isInitializingClient = false;
      latestQrDataUrl = null;
      connectionState = "disconnected";
      await safeDestroyClient();
      const shouldAutoCleanCache = isWaitingTimeoutError(initError) || isTransientPuppeteerError(initError);
      const shouldAutoResetSession = shouldAutoCleanCache && consecutiveInitFailures >= 2;
      if (shouldAutoCleanCache) {
        await new Promise((r) => setTimeout(r, 900));
        await removeDirSafely(CACHE_DIR);
      }
      if (shouldAutoResetSession) {
        console.log(
          "[INFO] Timeout/gangguan berulang terdeteksi. Membersihkan sesi lama (.wwebjs_auth) & cache (.wwebjs_cache) agar QR Code baru bisa tampil..."
        );
        await removeDirSafely(SESSION_DIR);
        consecutiveInitFailures = 0;
        io.emit("whatsapp_disconnected", {
          reason: "Sesi lama tidak merespons. Sesi & cache sudah dibersihkan otomatis \u2014 menyiapkan QR Code baru..."
        });
        scheduleReconnect(2e3);
        return;
      }
      io.emit("whatsapp_disconnected", {
        reason: shouldAutoCleanCache ? `Inisialisasi gagal (${msg}). Cache dibersihkan, mencoba ulang otomatis...` : `Inisialisasi gagal: ${msg}`
      });
      scheduleReconnect(3500);
    }
  }
  async function lookupWhatsAppNumber(rawNumber) {
    const formattedNumber = cleanAndFormatNumber(rawNumber);
    if (!formattedNumber || formattedNumber.length < 5 || !/^[0-9]+$/.test(formattedNumber)) {
      return {
        formattedNumber,
        waLinkNumber: "",
        isRegistered: false,
        profilePicUrl: null,
        debugInfo: `Nomor '${rawNumber}' tidak valid setelah diformat ('${formattedNumber}').`,
        isError: true
      };
    }
    if (!client || !isClientReady) {
      return {
        formattedNumber,
        waLinkNumber: formattedNumber,
        isRegistered: false,
        profilePicUrl: null,
        debugInfo: "Klien WhatsApp belum siap.",
        isError: true
      };
    }
    let isRegistered = false;
    let resolvedJid = `${formattedNumber}@c.us`;
    let profilePicUrl = null;
    let debugInfo = "OK";
    let isError = false;
    const resolved = await resolveWhatsAppJid(formattedNumber);
    if (resolved.errorMessage) {
      isRegistered = false;
      isError = true;
      debugInfo = resolved.errorMessage.includes("Invalid number format") ? "Error: Format nomor tidak valid untuk WhatsApp." : `Error API: ${resolved.errorMessage.slice(0, 100)}`;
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
        debugInfo = `Tidak terdaftar (${resolved.diag})`;
        console.log(`[SCAN] ${formattedNumber} -> Tidak Ada | ${resolved.diag}`);
      }
    }
    return {
      formattedNumber,
      waLinkNumber: formattedNumber,
      isRegistered,
      profilePicUrl,
      debugInfo,
      isError
    };
  }
  async function runScanStep() {
    if (!currentScan.isActive) return;
    const owner = getScanOwnerSocket();
    if (currentScan.cancelRequested) {
      if (owner) {
        owner.emit("scan_status", {
          status: "cancelled",
          message: "Pemindaian dibatalkan oleh pengguna.",
          type: currentScan.type
        });
      }
      resetScanState();
      return;
    }
    if (!client || !isClientReady) {
      if (owner) {
        owner.emit("scan_error", {
          message: "Klien WhatsApp terputus saat pemindaian berlangsung.",
          type: currentScan.type
        });
      }
      resetScanState();
      return;
    }
    if (currentScan.isPaused) {
      if (owner) {
        owner.emit("scan_status", {
          status: "paused",
          message: `Dijeda di nomor ${currentScan.numbers[currentScan.index] || "-"}.`,
          type: currentScan.type
        });
      }
      await new Promise((resolve) => {
        currentScan.resumePromiseResolve = resolve;
      });
      currentScan.resumePromiseResolve = null;
      if (currentScan.cancelRequested) {
        const currentOwner2 = getScanOwnerSocket();
        if (currentOwner2) {
          currentOwner2.emit("scan_status", {
            status: "cancelled",
            message: "Pemindaian dibatalkan oleh pengguna.",
            type: currentScan.type
          });
        }
        resetScanState();
        return;
      }
      const currentOwner = getScanOwnerSocket();
      if (currentOwner) {
        currentOwner.emit("scan_status", {
          status: "resumed",
          message: `Dilanjutkan dari nomor ${currentScan.numbers[currentScan.index] || "-"}.`,
          type: currentScan.type
        });
      }
    }
    if (currentScan.index >= currentScan.numbers.length) {
      const doneOwner = getScanOwnerSocket();
      if (doneOwner) {
        doneOwner.emit("scan_complete", {
          message: "Semua nomor telah selesai diperiksa.",
          results: "done",
          type: currentScan.type
        });
      }
      resetScanState();
      return;
    }
    const originalNumber = String(currentScan.numbers[currentScan.index] ?? "").trim();
    const lookup = await lookupWhatsAppNumber(originalNumber);
    const activeOwner = getScanOwnerSocket();
    const total = currentScan.numbers.length;
    const percentage = (currentScan.index + 1) / total * 100;
    if (!activeOwner) {
      resetScanState();
      return;
    }
    if (currentScan.type === "mass") {
      activeOwner.emit("scan_progress", {
        currentNumber: originalNumber,
        formattedNumber: lookup.waLinkNumber,
        isRegistered: lookup.isRegistered,
        profilePicUrl: lookup.profilePicUrl,
        percentage,
        statusText: `Memeriksa ${currentScan.index + 1}/${total}: ${originalNumber}`,
        debug_info: lookup.debugInfo
      });
    } else if (currentScan.type === "instant") {
      activeOwner.emit("single_whatsapp_number_result", {
        originalNumber,
        isRegistered: lookup.isRegistered,
        profilePicUrl: lookup.profilePicUrl,
        formattedNumberForLink: lookup.waLinkNumber,
        debug_info: lookup.debugInfo,
        error: lookup.isError ? lookup.debugInfo : null
      });
    }
    currentScan.index += 1;
    currentScan.nextTimer = setTimeout(() => {
      currentScan.nextTimer = null;
      runScanStep().catch((err) => {
        const msg = err instanceof Error ? err.message : String(err);
        console.error("Kesalahan tak terduga pada loop pemindaian:", msg);
        const errOwner = getScanOwnerSocket();
        if (errOwner) {
          errOwner.emit("scan_error", {
            message: `Kesalahan internal pemindaian: ${msg}`,
            type: currentScan.type
          });
        }
        resetScanState();
      });
    }, 350);
  }
  function emitCurrentStateToSocket(targetSocket) {
    if (!engineAvailable) {
      targetSocket.emit("engine_status", {
        engineAvailable: false,
        status: "engine_unavailable",
        message: ENGINE_UNAVAILABLE_MSG
      });
      return;
    }
    if (isClientReady) {
      targetSocket.emit("whatsapp_ready", {
        message: "Klien WhatsApp terhubung dan siap!"
      });
    } else if (connectionState === "qr" && latestQrDataUrl) {
      targetSocket.emit("qr_code", {
        qrCodeUrl: latestQrDataUrl
      });
    } else {
      targetSocket.emit("engine_status", {
        engineAvailable: true,
        status: connectionState,
        message: connectionState === "initializing" ? "Sedang menyiapkan koneksi WhatsApp dan menunggu QR Code..." : "Koneksi WhatsApp terputus. Menunggu inisialisasi ulang..."
      });
    }
  }
  app.get("/api/health", (_req, res) => {
    res.json({
      ok: true,
      engineAvailable,
      whatsappReady: isClientReady,
      connectionState,
      onlineClients: onlineClients.size,
      message: engineAvailable ? "Engine WhatsApp siap dijalankan." : ENGINE_UNAVAILABLE_MSG
    });
  });
  app.get("/get-qr", (_req, res) => {
    if (!engineAvailable) {
      res.json({
        status: "engine_unavailable",
        engineAvailable: false,
        qrCodeUrl: null,
        message: ENGINE_UNAVAILABLE_MSG
      });
      return;
    }
    if (isClientReady) {
      res.json({
        status: "ready",
        engineAvailable: true,
        qrCodeUrl: null,
        message: "WhatsApp client terhubung dan siap."
      });
      return;
    }
    if (connectionState === "qr" && latestQrDataUrl) {
      res.json({
        status: "qr",
        engineAvailable: true,
        qrCodeUrl: latestQrDataUrl,
        message: "Silakan pindai QR Code menggunakan aplikasi WhatsApp."
      });
      return;
    }
    res.json({
      status: connectionState,
      engineAvailable: true,
      qrCodeUrl: null,
      message: connectionState === "initializing" ? "Sedang menyiapkan klien WhatsApp..." : "Koneksi terputus, menunggu inisialisasi ulang."
    });
  });
  app.post("/api/format-numbers", (req, res) => {
    const rawNumbers = req.body?.numbers;
    if (!Array.isArray(rawNumbers)) {
      res.status(400).json({ error: "Daftar nomor harus berupa array." });
      return;
    }
    const items = rawNumbers.slice(0, 5e4).map((raw) => {
      const original = typeof raw === "string" ? raw.trim() : String(raw ?? "").trim();
      const formatted = cleanAndFormatNumber(original);
      const valid = /^[0-9]{5,18}$/.test(formatted);
      return {
        original,
        formatted,
        waLink: valid ? `https://wa.me/${formatted}` : null,
        valid
      };
    });
    res.json({
      total: items.length,
      validCount: items.filter((item) => item.valid).length,
      invalidCount: items.filter((item) => !item.valid).length,
      items
    });
  });
  app.post("/check-whatsapp-numbers", (req, res) => {
    const socketId = req.body?.socketId;
    const numbers = req.body?.numbers;
    if (!engineAvailable) {
      if (typeof socketId === "string") {
        const clientSocket2 = io.sockets.sockets.get(socketId);
        if (clientSocket2) {
          clientSocket2.emit("scan_error", {
            type: "mass",
            message: ENGINE_UNAVAILABLE_MSG
          });
        }
      }
      res.status(503).json({
        error: ENGINE_UNAVAILABLE_MSG,
        engineAvailable: false
      });
      return;
    }
    const clientSocket = typeof socketId === "string" ? io.sockets.sockets.get(socketId) : null;
    if (!clientSocket || !clientSocket.connected) {
      res.status(400).json({ error: "ID Soket tidak valid atau koneksi terputus." });
      return;
    }
    if (!client || !isClientReady) {
      clientSocket.emit("scan_error", {
        message: "Klien WhatsApp belum siap. Pindai QR Code terlebih dahulu.",
        type: "mass"
      });
      res.status(503).json({ error: "Klien WhatsApp belum siap." });
      return;
    }
    if (!Array.isArray(numbers) || numbers.length === 0) {
      clientSocket.emit("scan_error", {
        message: "Daftar nomor telepon kosong atau tidak valid.",
        type: "mass"
      });
      res.status(400).json({ error: "Daftar nomor tidak valid." });
      return;
    }
    if (currentScan.isActive) {
      clientSocket.emit("scan_error", {
        message: "Pemindaian lain sedang berjalan. Harap tunggu atau batalkan terlebih dahulu.",
        type: currentScan.type
      });
      res.status(409).json({ error: "Pemindaian sedang berlangsung." });
      return;
    }
    const sanitizedList = numbers.map((n) => typeof n === "string" ? n.trim() : String(n ?? "").trim()).filter(Boolean);
    if (sanitizedList.length === 0) {
      res.status(400).json({ error: "Tidak ada nomor valid di dalam file." });
      return;
    }
    currentScan.isActive = true;
    currentScan.type = "mass";
    currentScan.numbers = sanitizedList;
    currentScan.index = 0;
    currentScan.ownerSocketId = clientSocket.id;
    currentScan.isPaused = false;
    currentScan.cancelRequested = false;
    clientSocket.emit("mass_scan_started", {
      message: `Pemindaian massal dimulai (${sanitizedList.length} nomor).`,
      total: sanitizedList.length,
      type: "mass"
    });
    runScanStep().catch((err) => {
      const msg = err instanceof Error ? err.message : String(err);
      console.error("Gagal memulai pemindaian massal:", msg);
      clientSocket.emit("scan_error", { message: msg, type: "mass" });
      resetScanState();
    });
    res.json({ message: "Pemindaian nomor WhatsApp dimulai.", total: sanitizedList.length });
  });
  app.get("/api/fixed-files", (_req, res) => {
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
  app.get("/api/fixed-files/:name", (req, res) => {
    const requested = req.params.name;
    const entry = Object.prototype.hasOwnProperty.call(ALLOWED_FILES, requested) ? ALLOWED_FILES[requested] : null;
    if (!entry) {
      res.status(404).json({ error: "File tidak ditemukan." });
      return;
    }
    const resolved = path.resolve(STANDALONE_DIR, entry.filename);
    if (!resolved.startsWith(STANDALONE_DIR + path.sep) || !fs.existsSync(resolved)) {
      res.status(404).json({ error: "File belum tersedia." });
      return;
    }
    res.setHeader("Content-Type", entry.contentType);
    res.setHeader("X-Content-Type-Options", "nosniff");
    if (req.query.download === "1") {
      res.setHeader("Content-Disposition", `attachment; filename="${entry.filename}"`);
    }
    res.sendFile(resolved);
  });
  io.on("connection", (socket) => {
    onlineClients.add(socket.id);
    io.emit("client_count_update", { count: onlineClients.size });
    emitCurrentStateToSocket(socket);
    socket.on("request_new_qr", async () => {
      if (!engineAvailable) {
        emitCurrentStateToSocket(socket);
        return;
      }
      if (isClientReady) {
        socket.emit("whatsapp_ready", { message: "Klien WhatsApp terhubung dan siap!" });
        return;
      }
      if (connectionState === "qr" && latestQrDataUrl) {
        socket.emit("qr_code", { qrCodeUrl: latestQrDataUrl });
        return;
      }
      if (!isInitializingClient) {
        await initializeWhatsAppClient();
      }
    });
    socket.on("pause_scan", () => {
      if (!currentScan.isActive || currentScan.ownerSocketId !== socket.id) return;
      if (!currentScan.isPaused) {
        currentScan.isPaused = true;
        socket.emit("scan_status", {
          status: "paused",
          message: "Pemindaian dijeda...",
          type: currentScan.type
        });
      }
    });
    socket.on("resume_scan", () => {
      if (!currentScan.isActive || currentScan.ownerSocketId !== socket.id) return;
      if (currentScan.isPaused) {
        currentScan.isPaused = false;
        if (currentScan.resumePromiseResolve) {
          currentScan.resumePromiseResolve();
        }
      }
    });
    socket.on("cancel_scan", () => {
      if (!currentScan.isActive || currentScan.ownerSocketId !== socket.id) return;
      cancelActiveScan("Pemindaian dibatalkan oleh pengguna.");
    });
    socket.on("start_instant_scan", async (payload = {}) => {
      if (!engineAvailable) {
        socket.emit("scan_error", { type: "instant", message: ENGINE_UNAVAILABLE_MSG });
        return;
      }
      const { numbers } = payload;
      if (!client || !isClientReady) {
        socket.emit("scan_error", {
          message: "Klien WhatsApp belum siap. Pindai QR Code terlebih dahulu.",
          type: "instant"
        });
        return;
      }
      if (!Array.isArray(numbers) || numbers.length === 0) {
        socket.emit("scan_error", {
          message: "Daftar nomor instan kosong atau tidak valid.",
          type: "instant"
        });
        return;
      }
      if (currentScan.isActive) {
        socket.emit("scan_error", {
          message: "Pemindaian lain sedang berlangsung. Tunggu atau batalkan terlebih dahulu.",
          type: currentScan.type
        });
        return;
      }
      const sanitizedList = numbers.map((n) => typeof n === "string" ? n.trim() : String(n ?? "").trim()).filter(Boolean);
      if (sanitizedList.length === 0) {
        socket.emit("scan_error", {
          message: "Tidak ada nomor telepon valid untuk diperiksa.",
          type: "instant"
        });
        return;
      }
      currentScan.isActive = true;
      currentScan.type = "instant";
      currentScan.numbers = sanitizedList;
      currentScan.index = 0;
      currentScan.ownerSocketId = socket.id;
      currentScan.isPaused = false;
      currentScan.cancelRequested = false;
      socket.emit("instant_scan_started", {
        message: `Pemeriksaan instan dimulai (${sanitizedList.length} nomor).`,
        total: sanitizedList.length
      });
      runScanStep().catch((err) => {
        const msg = err instanceof Error ? err.message : String(err);
        console.error("Gagal memulai pemindaian instan:", msg);
        socket.emit("scan_error", { message: msg, type: "instant" });
        resetScanState();
      });
    });
    socket.on("start_bulk_send", async (payload = {}) => {
      if (!engineAvailable) {
        socket.emit("bulk_send_error", { message: ENGINE_UNAVAILABLE_MSG });
        return;
      }
      if (!client || !isClientReady) {
        socket.emit("bulk_send_error", {
          message: "Klien WhatsApp belum siap. Pindai QR Code terlebih dahulu."
        });
        return;
      }
      if (currentSend.isActive) {
        socket.emit("bulk_send_error", {
          message: "Pengiriman pesan lain sedang berlangsung. Tunggu atau hentikan terlebih dahulu."
        });
        return;
      }
      const rawNumbers = Array.isArray(payload.numbers) ? payload.numbers : [];
      const sanitizedNumbers = rawNumbers.map((n) => typeof n === "string" ? n.trim() : String(n ?? "").trim()).filter(Boolean);
      const messageText = typeof payload.message === "string" ? payload.message.trim() : "";
      if (sanitizedNumbers.length === 0) {
        socket.emit("bulk_send_error", { message: "Masukkan minimal 1 nomor tujuan." });
        return;
      }
      if (sanitizedNumbers.length > 10) {
        socket.emit("bulk_send_error", { message: "Maksimal 10 nomor tujuan per sekali kirim." });
        return;
      }
      if (!messageText) {
        socket.emit("bulk_send_error", { message: "Isi pesan tidak boleh kosong." });
        return;
      }
      currentSend.isActive = true;
      currentSend.ownerSocketId = socket.id;
      currentSend.cancelRequested = false;
      const total = sanitizedNumbers.length;
      let sentCount = 0;
      let failedCount = 0;
      socket.emit("bulk_send_started", {
        total,
        numbers: sanitizedNumbers,
        message: `Memulai pengiriman pesan berurutan ke ${total} nomor...`
      });
      try {
        for (let i = 0; i < total; i += 1) {
          const owner = getSendOwnerSocket();
          if (!owner || currentSend.cancelRequested) break;
          if (!client || !isClientReady) {
            owner.emit("bulk_send_error", {
              message: "Klien WhatsApp terputus saat pengiriman pesan berlangsung."
            });
            break;
          }
          const originalNumber = sanitizedNumbers[i];
          const formattedNumber = cleanAndFormatNumber(originalNumber);
          const seqIndex = i + 1;
          owner.emit("bulk_send_progress", {
            index: seqIndex,
            total,
            originalNumber,
            formattedNumber,
            status: "sending",
            detail: `Mengirim pesan (${seqIndex}/${total})...`
          });
          if (!formattedNumber || formattedNumber.length < 5 || !/^[0-9]+$/.test(formattedNumber)) {
            failedCount += 1;
            owner.emit("bulk_send_progress", {
              index: seqIndex,
              total,
              originalNumber,
              formattedNumber: "",
              status: "failed",
              detail: "Format nomor tidak valid."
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
                owner.emit("bulk_send_progress", {
                  index: seqIndex,
                  total,
                  originalNumber,
                  formattedNumber,
                  status: "failed",
                  detail: "Nomor tidak terdaftar di WhatsApp."
                });
              } else {
                await client.sendMessage(resolvedJid, messageText);
                sentCount += 1;
                owner.emit("bulk_send_progress", {
                  index: seqIndex,
                  total,
                  originalNumber,
                  formattedNumber,
                  status: "sent",
                  detail: "Pesan berhasil dikirim."
                });
              }
            } catch (sendErr) {
              failedCount += 1;
              const errMsg = sendErr instanceof Error ? sendErr.message : String(sendErr);
              owner.emit("bulk_send_progress", {
                index: seqIndex,
                total,
                originalNumber,
                formattedNumber,
                status: "failed",
                detail: `Gagal mengirim: ${errMsg.slice(0, 100)}`
              });
            }
          }
          if (i < total - 1 && !currentSend.cancelRequested) {
            await new Promise((resolve) => setTimeout(resolve, 800));
          }
        }
        const finalOwner = getSendOwnerSocket();
        if (finalOwner && !currentSend.cancelRequested && client && isClientReady) {
          finalOwner.emit("bulk_send_complete", {
            total,
            sentCount,
            failedCount,
            message: `Selesai: ${sentCount} terkirim, ${failedCount} gagal dari ${total} nomor.`
          });
        }
      } finally {
        resetSendState();
      }
    });
    socket.on("cancel_bulk_send", () => {
      if (!engineAvailable) {
        socket.emit("bulk_send_cancelled", {
          message: "Tidak ada proses kirim pesan aktif."
        });
        return;
      }
      if (!currentSend.isActive || currentSend.ownerSocketId !== socket.id) return;
      currentSend.cancelRequested = true;
      socket.emit("bulk_send_cancelled", {
        message: "Pengiriman pesan dihentikan oleh pengguna."
      });
    });
    socket.on("search_whatsapp_profile", async (payload = {}) => {
      if (!engineAvailable) {
        socket.emit("whatsapp_profile_result", {
          isRegistered: false,
          profilePicUrl: null,
          error: ENGINE_UNAVAILABLE_MSG
        });
        return;
      }
      const phoneNumber = typeof payload.phoneNumber === "string" ? payload.phoneNumber.trim() : "";
      if (!client || !isClientReady) {
        socket.emit("whatsapp_profile_result", {
          isRegistered: false,
          profilePicUrl: null,
          error: "Klien WhatsApp belum siap. Pindai QR Code terlebih dahulu."
        });
        return;
      }
      const lookup = await lookupWhatsAppNumber(phoneNumber);
      socket.emit("whatsapp_profile_result", {
        isRegistered: lookup.isRegistered,
        profilePicUrl: lookup.profilePicUrl,
        formattedNumber: lookup.waLinkNumber,
        error: lookup.isError ? lookup.debugInfo : null
      });
    });
    socket.on("inbox_get_chats", async () => {
      if (!engineAvailable) {
        socket.emit("inbox_chats", { chats: [], error: ENGINE_UNAVAILABLE_MSG });
        return;
      }
      if (!client || !isClientReady || typeof client.getChats !== "function") {
        socket.emit("inbox_chats", {
          chats: [],
          error: "Klien WhatsApp belum siap. Pindai QR Code terlebih dahulu."
        });
        return;
      }
      try {
        socket.emit("inbox_loading_progress", {
          stage: "fetching",
          current: 0,
          total: 0,
          percent: 12,
          message: "Menghubungkan & mengambil daftar percakapan dari WhatsApp..."
        });
        const allChats = await withTimeout(client.getChats(), 25e3, "getChats");
        const filtered = allChats.filter((c) => hasRealChatActivity(c)).sort((a, b) => {
          const ta = Number(a.lastMessage?.timestamp || a.timestamp || 0);
          const tb = Number(b.lastMessage?.timestamp || b.timestamp || 0);
          return tb - ta;
        }).slice(0, 60);
        const total = filtered.length;
        socket.emit("inbox_loading_progress", {
          stage: "processing",
          current: 0,
          total,
          percent: total > 0 ? 25 : 100,
          message: total > 0 ? `Memproses ${total} percakapan & foto profil...` : "Tidak ada percakapan untuk dimuat."
        });
        const serialized = [];
        const batchSize = 5;
        for (let i = 0; i < filtered.length; i += batchSize) {
          const batch = filtered.slice(i, i + batchSize);
          const chunk = await Promise.all(
            batch.map(
              (chat, offset) => withTimeout(serializeChat(chat, i + offset < 30), 8e3, "serializeChat").catch(() => ({
                id: String(chat.id?._serialized || ""),
                name: String(chat.name || chat.id?._serialized?.split("@")[0] || "Kontak WhatsApp"),
                phoneDigits: extractPhoneDigitsFromChatId(
                  String(chat.id?._serialized || ""),
                  Boolean(chat.isGroup || String(chat.id?._serialized || "").endsWith("@g.us"))
                ),
                isGroup: Boolean(chat.isGroup || String(chat.id?._serialized || "").endsWith("@g.us")),
                participantCount: null,
                profilePicUrl: null,
                unreadCount: Number(chat.unreadCount || 0),
                timestamp: Number(chat.lastMessage?.timestamp || chat.timestamp || 0),
                lastMessageId: chat.lastMessage?.id?._serialized || null,
                lastMessagePreview: getMessagePreviewText(chat.lastMessage || null),
                lastMessageFromMe: Boolean(chat.lastMessage?.fromMe),
                lastMessageAck: chat.lastMessage && chat.lastMessage.fromMe ? typeof chat.lastMessage.ack === "number" ? chat.lastMessage.ack : 1 : null
              }))
            )
          );
          serialized.push(...chunk.filter((item) => Boolean(item.id)));
          const processed = Math.min(total, i + batch.length);
          const percent = total > 0 ? Math.min(99, 25 + Math.round(processed / total * 74)) : 100;
          socket.emit("inbox_loading_progress", {
            stage: "processing",
            current: processed,
            total,
            percent,
            message: `Memproses percakapan & foto profil (${processed}/${total})...`
          });
        }
        socket.emit("inbox_loading_progress", {
          stage: "done",
          current: total,
          total,
          percent: 100,
          message: "Selesai memuat percakapan."
        });
        socket.emit("inbox_chats", { chats: serialized });
      } catch (err) {
        const msg = err instanceof Error ? err.message : String(err);
        console.warn("[INBOX] Gagal memuat daftar chat:", msg);
        socket.emit("inbox_chats", {
          chats: [],
          error: `Gagal memuat daftar chat: ${msg}`
        });
      }
    });
    socket.on("inbox_open_chat_by_phone", async (payload = {}) => {
      if (!engineAvailable) {
        socket.emit("inbox_messages", { chatId: "", messages: [], limit: 40, hasMore: false, error: ENGINE_UNAVAILABLE_MSG });
        return;
      }
      if (!client || !isClientReady) {
        socket.emit("inbox_messages", {
          chatId: "",
          messages: [],
          limit: 40,
          hasMore: false,
          error: "Klien WhatsApp belum siap. Pindai QR Code terlebih dahulu."
        });
        return;
      }
      const rawPhone = typeof payload.phoneNumber === "string" ? payload.phoneNumber.trim() : "";
      const formattedDigits = cleanAndFormatNumber(rawPhone);
      if (!formattedDigits || formattedDigits.length < 5 || !/^[0-9]+$/.test(formattedDigits)) {
        socket.emit("inbox_messages", {
          chatId: "",
          messages: [],
          limit: 40,
          hasMore: false,
          error: "Format nomor HP tidak valid. Contoh: +6281234567890 atau 081234567890."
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
          socket.emit("inbox_messages", {
            chatId: "",
            messages: [],
            limit: 40,
            hasMore: false,
            error: `Nomor +${formattedDigits} tidak terdaftar di WhatsApp.`
          });
          return;
        }
        let chatObj = null;
        if (typeof client.getChatById === "function") {
          try {
            chatObj = await client.getChatById(resolvedJid);
          } catch {
            chatObj = null;
          }
        }
        const profilePicUrl = await getCachedProfilePicUrl(resolvedJid, formattedDigits);
        const chatSummary = chatObj ? await serializeChat(chatObj, true) : {
          id: resolvedJid,
          name: `+${formattedDigits}`,
          phoneDigits: formattedDigits,
          isGroup: false,
          profilePicUrl,
          unreadCount: 0,
          timestamp: Math.floor(Date.now() / 1e3),
          lastMessagePreview: "",
          lastMessageFromMe: false,
          lastMessageAck: null
        };
        if (!chatSummary.phoneDigits) chatSummary.phoneDigits = formattedDigits;
        if (!chatSummary.profilePicUrl && profilePicUrl) chatSummary.profilePicUrl = profilePicUrl;
        const limit = 40;
        let rawMessages = [];
        if (chatObj && typeof chatObj.fetchMessages === "function") {
          try {
            rawMessages = await chatObj.fetchMessages({ limit });
          } catch {
            rawMessages = [];
          }
        }
        rawMessages.sort((a, b) => Number(a.timestamp || 0) - Number(b.timestamp || 0));
        const [messages, presence] = await Promise.all([
          Promise.all(rawMessages.map((m) => serializeMessage(m, resolvedJid))),
          fetchContactPresence(resolvedJid)
        ]);
        await enrichVideoThumbnails(messages);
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
        socket.emit("inbox_messages", {
          chatId: resolvedJid,
          chat: chatSummary,
          messages,
          presence,
          limit,
          hasMore: rawMessages.length >= limit
        });
      } catch (err) {
        const msg = err instanceof Error ? err.message : String(err);
        socket.emit("inbox_messages", {
          chatId: "",
          messages: [],
          limit: 40,
          hasMore: false,
          error: `Gagal membuka chat: ${msg}`
        });
      }
    });
    socket.on("inbox_get_messages", async (payload = {}) => {
      if (!engineAvailable) {
        socket.emit("inbox_messages", { chatId: "", messages: [], limit: 40, hasMore: false, error: ENGINE_UNAVAILABLE_MSG });
        return;
      }
      if (!client || !isClientReady || typeof client.getChatById !== "function") {
        socket.emit("inbox_messages", {
          chatId: String(payload.chatId || ""),
          messages: [],
          limit: 40,
          hasMore: false,
          error: "Klien WhatsApp belum siap. Pindai QR Code terlebih dahulu."
        });
        return;
      }
      const chatId = payload.chatId;
      if (!isValidChatId(chatId)) {
        socket.emit("inbox_messages", {
          chatId: "",
          messages: [],
          limit: 40,
          hasMore: false,
          error: "ID chat tidak valid."
        });
        return;
      }
      const requestedLimit = Number(payload.limit);
      const limit = Number.isFinite(requestedLimit) ? Math.min(500, Math.max(20, Math.floor(requestedLimit))) : 40;
      try {
        const chatObj = await client.getChatById(chatId);
        if (!chatObj || typeof chatObj.fetchMessages !== "function") {
          socket.emit("inbox_messages", {
            chatId,
            messages: [],
            limit,
            hasMore: false,
            error: "Chat tidak ditemukan."
          });
          return;
        }
        if (typeof chatObj.sendSeen === "function") {
          chatObj.sendSeen().catch(() => {
          });
        }
        const [chatSummary, rawMessages, presence] = await Promise.all([
          serializeChat(chatObj, true),
          chatObj.fetchMessages({ limit }),
          fetchContactPresence(chatId)
        ]);
        rawMessages.sort((a, b) => Number(a.timestamp || 0) - Number(b.timestamp || 0));
        const messages = await Promise.all(rawMessages.map((m) => serializeMessage(m, chatId)));
        await enrichVideoThumbnails(messages);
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
        socket.emit("inbox_messages", {
          chatId,
          chat: chatSummary,
          messages,
          presence,
          limit,
          hasMore: rawMessages.length >= limit
        });
      } catch (err) {
        const msg = err instanceof Error ? err.message : String(err);
        socket.emit("inbox_messages", {
          chatId,
          messages: [],
          limit,
          hasMore: false,
          error: `Gagal memuat riwayat pesan: ${msg}`
        });
      }
    });
    socket.on("inbox_get_presence", async (payload = {}) => {
      const chatId = typeof payload.chatId === "string" ? payload.chatId : "";
      if (!engineAvailable || !client || !isClientReady || !isValidChatId(chatId)) return;
      const presence = await fetchContactPresence(chatId);
      if (presence) {
        socket.emit("inbox_presence_update", { chatId, presence });
      }
    });
    socket.on("inbox_get_message_info", async (payload = {}) => {
      const chatId = typeof payload.chatId === "string" ? payload.chatId : "";
      const messageId = typeof payload.messageId === "string" ? payload.messageId : "";
      if (!engineAvailable || !client || !isClientReady) {
        socket.emit("inbox_message_info", {
          chatId,
          messageId,
          error: ENGINE_UNAVAILABLE_MSG
        });
        return;
      }
      if (!isValidChatId(chatId) || !messageId) {
        socket.emit("inbox_message_info", {
          chatId,
          messageId,
          error: "Parameter pesan tidak valid."
        });
        return;
      }
      try {
        let targetMsg = null;
        if (typeof client.getChatById === "function") {
          const chatObj = await client.getChatById(chatId);
          if (chatObj && typeof chatObj.fetchMessages === "function") {
            const recent = await chatObj.fetchMessages({ limit: 200 });
            targetMsg = recent.find((m) => m.id?._serialized === messageId) || null;
          }
        }
        if (!targetMsg && typeof client.getMessageById === "function") {
          try {
            targetMsg = await client.getMessageById(messageId) || null;
          } catch {
            targetMsg = null;
          }
        }
        if (!targetMsg) {
          const cached = messageAckMetaMap.get(messageId) || null;
          socket.emit("inbox_message_info", {
            chatId,
            messageId,
            ackMeta: cached,
            delivery: [],
            read: [],
            played: [],
            deliveryRemaining: 0,
            readRemaining: 0
          });
          return;
        }
        const infoRes = await extractMetaFromMsgInfo(targetMsg);
        const ack = typeof targetMsg.ack === "number" ? targetMsg.ack : 1;
        const fallbackMeta = infoRes?.ackMeta || recordMessageAckMeta(messageId, ack, null, targetMsg.timestamp ?? null);
        socket.emit("inbox_message_info", {
          chatId,
          messageId,
          ackMeta: fallbackMeta,
          delivery: infoRes?.delivery || [],
          read: infoRes?.read || [],
          played: infoRes?.played || [],
          deliveryRemaining: infoRes?.deliveryRemaining || 0,
          readRemaining: infoRes?.readRemaining || 0
        });
      } catch (err) {
        const msg = err instanceof Error ? err.message : String(err);
        socket.emit("inbox_message_info", {
          chatId,
          messageId,
          error: `Gagal mengambil info pesan: ${msg}`
        });
      }
    });
    socket.on("inbox_get_calls", async () => {
      if (!engineAvailable) {
        socket.emit("inbox_calls", { calls: [], error: ENGINE_UNAVAILABLE_MSG });
        return;
      }
      if (!client || !isClientReady || typeof client.getChats !== "function") {
        socket.emit("inbox_calls", {
          calls: [],
          error: "Klien WhatsApp belum siap. Pindai QR Code terlebih dahulu."
        });
        return;
      }
      try {
        const collected = /* @__PURE__ */ new Map();
        const mergeEntry = (entry) => {
          if (!entry.chatId) return;
          const dupKey = `${entry.chatId}|${Math.floor(entry.timestamp / 5)}|${entry.isVideo ? "v" : "a"}`;
          const existing = collected.get(entry.id) || collected.get(dupKey);
          if (existing) {
            const merged = {
              ...existing,
              ...entry,
              name: entry.name && !entry.name.startsWith("+") ? entry.name : existing.name || entry.name,
              profilePicUrl: entry.profilePicUrl || existing.profilePicUrl,
              durationSec: Math.max(existing.durationSec || 0, entry.durationSec || 0),
              isMissed: existing.isMissed || entry.isMissed
            };
            collected.set(entry.id, merged);
          } else {
            collected.set(dupKey, entry);
          }
        };
        recentCallLogs.forEach((c) => mergeEntry(c));
        const allChats = await withTimeout(client.getChats(), 2e4, "getChatsCalls");
        const activeChats = allChats.filter((c) => hasRealChatActivity(c)).sort((a, b) => Number(b.lastMessage?.timestamp || b.timestamp || 0) - Number(a.lastMessage?.timestamp || a.timestamp || 0)).slice(0, 30);
        const chatMetaMap = /* @__PURE__ */ new Map();
        const batchSize = 5;
        for (let i = 0; i < activeChats.length; i += batchSize) {
          const batch = activeChats.slice(i, i + batchSize);
          await Promise.all(
            batch.map(async (chat) => {
              const cid = String(chat.id?._serialized || "");
              if (!cid || !isInboxChatId(cid)) return;
              const isGroup = Boolean(chat.isGroup || cid.endsWith("@g.us"));
              const phoneDigits = extractPhoneDigitsFromChatId(cid, isGroup);
              const name = (typeof chat.name === "string" ? chat.name.trim() : "") || (phoneDigits ? `+${phoneDigits}` : cid.split("@")[0] || "Kontak WhatsApp");
              const profilePicUrl = profilePicCache.get(cid)?.url ?? null;
              chatMetaMap.set(cid, { name, phoneDigits, profilePicUrl });
              if (chat.lastMessage && String(chat.lastMessage.type || "") === "call_log") {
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
                    durationSec: info.durationSec
                  });
                }
              }
              if (typeof chat.fetchMessages === "function") {
                try {
                  const msgs = await withTimeout(chat.fetchMessages({ limit: 25 }), 5e3, "fetchMessagesCalls");
                  for (const m of msgs) {
                    if (String(m.type || "") !== "call_log") continue;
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
                      durationSec: info.durationSec
                    });
                  }
                } catch {
                }
              }
            })
          );
        }
        if (client.pupPage) {
          try {
            const storeCalls = await withTimeout(
              client.pupPage.evaluate(() => {
                const win = window;
                const safeReq = (m) => {
                  try {
                    return typeof win.require === "function" ? win.require(m) : null;
                  } catch {
                    return null;
                  }
                };
                const callColl = win.Store?.Call || safeReq("WAWebCallCollection")?.CallCollection || null;
                const models = callColl && typeof callColl.getModelsArray === "function" ? callColl.getModelsArray() : Array.isArray(callColl?.models) ? callColl.models : [];
                return models.slice(-60).map((item) => {
                  const peer = item.peerJid;
                  const peerStr = typeof peer === "string" ? peer : peer && typeof peer._serialized === "string" ? peer._serialized : "";
                  return {
                    id: String(item.id || ""),
                    chatId: peerStr,
                    timestamp: Number(item.offerTime || item.t || 0),
                    isVideo: Boolean(item.isVideo),
                    isOutgoing: Boolean(item.outgoing),
                    isMissed: Boolean(item.isMissed || item.missed),
                    durationSec: Number(item.duration || 0)
                  };
                });
              }),
              5e3,
              "pupPage.Store.Call"
            );
            for (const sc of storeCalls) {
              if (!sc.chatId || !isInboxChatId(sc.chatId)) continue;
              const meta = chatMetaMap.get(sc.chatId);
              const digits = meta?.phoneDigits || extractPhoneDigitsFromChatId(sc.chatId, sc.chatId.endsWith("@g.us"));
              mergeEntry({
                id: sc.id || `store-call-${sc.chatId}-${sc.timestamp}`,
                chatId: sc.chatId,
                name: meta?.name || (digits ? `+${digits}` : sc.chatId.split("@")[0] || "Kontak WhatsApp"),
                phoneDigits: digits,
                profilePicUrl: meta?.profilePicUrl ?? null,
                timestamp: sc.timestamp > 1e12 ? Math.floor(sc.timestamp / 1e3) : sc.timestamp,
                isVideo: sc.isVideo,
                isMissed: sc.isMissed,
                isOutgoing: sc.isOutgoing,
                durationSec: sc.durationSec
              });
            }
          } catch {
          }
        }
        const uniqueMap = /* @__PURE__ */ new Map();
        for (const item of collected.values()) {
          const sig = `${item.chatId}|${Math.floor(item.timestamp / 5)}|${item.isVideo ? "v" : "a"}`;
          if (!uniqueMap.has(sig)) {
            uniqueMap.set(sig, item);
          }
        }
        const finalList = Array.from(uniqueMap.values()).sort((a, b) => b.timestamp - a.timestamp).slice(0, 80);
        for (const item of finalList.slice(0, 20)) {
          if (!item.profilePicUrl) {
            item.profilePicUrl = await getCachedProfilePicUrl(item.chatId, item.phoneDigits).catch(() => null);
          }
          upsertRecentCallLog(item);
        }
        socket.emit("inbox_calls", { calls: finalList });
      } catch (err) {
        const msg = err instanceof Error ? err.message : String(err);
        socket.emit("inbox_calls", {
          calls: recentCallLogs,
          error: `Gagal memuat log panggilan: ${msg}`
        });
      }
    });
    socket.on("inbox_get_media", async (payload = {}) => {
      const chatId = typeof payload.chatId === "string" ? payload.chatId : "";
      const messageId = typeof payload.messageId === "string" ? payload.messageId : "";
      if (!engineAvailable || !client || !isClientReady || typeof client.getChatById !== "function") {
        socket.emit("inbox_media", { chatId, messageId, error: "Klien WhatsApp belum siap." });
        return;
      }
      if (!isValidChatId(chatId) || !messageId) {
        socket.emit("inbox_media", { chatId, messageId, error: "Parameter media tidak valid." });
        return;
      }
      try {
        let targetMsg = null;
        if (typeof client.getMessageById === "function") {
          try {
            targetMsg = await withTimeout(client.getMessageById(messageId), 8e3, "getMessageById") || null;
          } catch {
            targetMsg = null;
          }
        }
        if (!targetMsg) {
          const chatObj = await client.getChatById(chatId);
          if (chatObj && typeof chatObj.fetchMessages === "function") {
            const recent = await chatObj.fetchMessages({ limit: 500 });
            targetMsg = recent.find((m) => m.id?._serialized === messageId) || null;
          }
        }
        if (!targetMsg) {
          socket.emit("inbox_media", {
            chatId,
            messageId,
            error: "Media tidak ditemukan di riwayat chat."
          });
          return;
        }
        let media;
        if (typeof targetMsg.downloadMedia === "function") {
          for (let attempt = 0; attempt < 2; attempt += 1) {
            try {
              media = await withTimeout(targetMsg.downloadMedia(), 6e4, "downloadMedia");
              if (media && media.data) break;
            } catch {
              media = void 0;
            }
            if (attempt === 0) {
              await new Promise((r) => setTimeout(r, 600));
            }
          }
        }
        if ((!media || !media.data) && client.pupPage) {
          try {
            const recovered = await withTimeout(
              client.pupPage.evaluate(async (mId) => {
                const w = window;
                const safeReq = (mod) => {
                  try {
                    return typeof w.require === "function" ? w.require(mod) || null : null;
                  } catch {
                    return null;
                  }
                };
                const blobToBase64 = (blob) => new Promise((resolve, reject) => {
                  const reader = new FileReader();
                  reader.onloadend = () => {
                    const res = String(reader.result || "");
                    const idx = res.indexOf("base64,");
                    resolve(idx >= 0 ? res.slice(idx + 7) : "");
                  };
                  reader.onerror = () => reject(new Error("FileReader gagal"));
                  reader.readAsDataURL(blob);
                });
                const bufferToBase64 = (buf, mime2) => blobToBase64(new Blob([buf instanceof Uint8Array ? buf : new Uint8Array(buf)], { type: mime2 }));
                const msgStore = w.Store?.Msg || safeReq("WAWebMsgCollection")?.MsgCollection || null;
                const msgModel = msgStore && typeof msgStore.get === "function" ? msgStore.get(mId) : null;
                if (!msgModel) return null;
                const mime = String(msgModel.mimetype || "video/mp4");
                const filename = typeof msgModel.filename === "string" ? msgModel.filename : null;
                const readCurrentBlob = async () => {
                  const md = msgModel.mediaData;
                  const blobUrl = (typeof md?.renderableUrl === "string" && md.renderableUrl.startsWith("blob:") ? md.renderableUrl : null) || (typeof msgModel.clientUrl === "string" && String(msgModel.clientUrl).startsWith("blob:") ? String(msgModel.clientUrl) : null);
                  if (blobUrl) {
                    try {
                      const resp = await fetch(blobUrl);
                      if (resp.ok) {
                        const b = await resp.blob();
                        const b64 = await blobToBase64(b);
                        if (b64) return b64;
                      }
                    } catch {
                    }
                  }
                  const mediaBlob = md?.mediaBlob;
                  if (mediaBlob instanceof Blob) {
                    return await blobToBase64(mediaBlob);
                  }
                  if (mediaBlob && typeof mediaBlob === "object" && mediaBlob._blob instanceof Blob) {
                    return await blobToBase64(mediaBlob._blob);
                  }
                  return null;
                };
                const existing = await readCurrentBlob();
                if (existing) return { mimetype: mime, data: existing, filename };
                if (typeof msgModel.downloadMedia === "function") {
                  try {
                    await msgModel.downloadMedia({
                      downloadEvenIfExpensive: true,
                      rmrReason: 1
                    });
                    const afterDl = await readCurrentBlob();
                    if (afterDl) return { mimetype: mime, data: afterDl, filename };
                  } catch {
                  }
                }
                const dmMod = safeReq("WAWebDownloadManager");
                const dlManager = w.Store?.DownloadManager || dmMod?.downloadManager || null;
                const fnDecrypt = dlManager && typeof dlManager.downloadAndMaybeCallDecrypt === "function" ? dlManager.downloadAndMaybeCallDecrypt : null;
                if (fnDecrypt && msgModel.mediaKey && (msgModel.directPath || msgModel.deprecatedMms3Url)) {
                  try {
                    const mediaType = typeof msgModel.getMediaType === "function" ? msgModel.getMediaType() : String(msgModel.type || "video");
                    const decrypted = await fnDecrypt({
                      directPath: msgModel.directPath,
                      encFilehash: msgModel.encFilehash,
                      filehash: msgModel.filehash,
                      mediaKey: msgModel.mediaKey,
                      mediaKeyTimestamp: msgModel.mediaKeyTimestamp,
                      mimetype: mime,
                      type: mediaType,
                      signal: new AbortController().signal,
                      isViewOnce: Boolean(msgModel.isViewOnce)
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
                  }
                }
                return null;
              }, messageId),
              55e3,
              "pupPage.recoverMedia"
            );
            if (recovered && recovered.data) {
              media = {
                mimetype: recovered.mimetype || "video/mp4",
                data: recovered.data,
                filename: recovered.filename || targetMsg._data?.filename || void 0
              };
            }
          } catch {
          }
        }
        if ((!media || !media.data) && (targetMsg.type === "sticker" || targetMsg.type === "image")) {
          const thumbBody = typeof targetMsg._data?.body === "string" ? targetMsg._data.body.replace(/\s+/g, "") : "";
          if (thumbBody.length > 64 && /^[A-Za-z0-9+/=]+$/.test(thumbBody)) {
            media = {
              mimetype: targetMsg.type === "sticker" ? "image/webp" : "image/jpeg",
              data: thumbBody,
              filename: targetMsg._data?.filename || (targetMsg.type === "sticker" ? "sticker.webp" : "image.jpg")
            };
          }
        }
        if (!media || !media.data || !media.mimetype) {
          socket.emit("inbox_media", {
            chatId,
            messageId,
            error: "Video/media sudah tidak tersedia di server WhatsApp (kedaluwarsa atau belum sinkron di ponsel)."
          });
          return;
        }
        if (!isSafeMediaMime(media.mimetype)) {
          socket.emit("inbox_media", {
            chatId,
            messageId,
            error: `Tipe media tidak didukung untuk pratinjau (${media.mimetype}).`
          });
          return;
        }
        const cleanMime = media.mimetype.split(";")[0].trim().toLowerCase();
        const maxBase64Chars = 4e7;
        if (media.data.length > maxBase64Chars) {
          socket.emit("inbox_media", {
            chatId,
            messageId,
            error: "Ukuran media terlalu besar (>30 MB) untuk pratinjau langsung di browser."
          });
          return;
        }
        socket.emit("inbox_media", {
          chatId,
          messageId,
          mimetype: cleanMime,
          dataUrl: `data:${cleanMime};base64,${media.data}`,
          filename: media.filename || targetMsg._data?.filename || null
        });
      } catch (err) {
        const msg = err instanceof Error ? err.message : String(err);
        socket.emit("inbox_media", {
          chatId,
          messageId,
          error: `Gagal mengunduh media: ${msg}`
        });
      }
    });
    socket.on(
      "inbox_send_message",
      async (payload = {}) => {
        const chatId = typeof payload.chatId === "string" ? payload.chatId : "";
        const text = typeof payload.text === "string" ? payload.text.trim() : "";
        const quotedMessageId = typeof payload.quotedMessageId === "string" && payload.quotedMessageId.trim() ? payload.quotedMessageId.trim() : void 0;
        if (!engineAvailable) {
          socket.emit("inbox_send_error", { chatId, message: ENGINE_UNAVAILABLE_MSG });
          return;
        }
        if (!client || !isClientReady) {
          socket.emit("inbox_send_error", {
            chatId,
            message: "Klien WhatsApp belum siap. Pindai QR Code terlebih dahulu."
          });
          return;
        }
        if (!isValidChatId(chatId)) {
          socket.emit("inbox_send_error", { chatId, message: "ID chat tujuan tidak valid." });
          return;
        }
        if (!text) {
          socket.emit("inbox_send_error", { chatId, message: "Isi balasan tidak boleh kosong." });
          return;
        }
        try {
          const options = {};
          if (quotedMessageId) {
            options.quotedMessageId = quotedMessageId;
          }
          const sentRaw = await client.sendMessage(
            chatId,
            text,
            Object.keys(options).length > 0 ? options : void 0
          );
          const sentMsg = sentRaw && typeof sentRaw === "object" ? await serializeMessage(sentRaw, chatId) : {
            id: `local-${Date.now()}`,
            chatId,
            body: text,
            fromMe: true,
            timestamp: Math.floor(Date.now() / 1e3),
            type: "chat",
            ack: 1,
            hasMedia: false,
            senderName: "",
            senderPhone: "",
            quotedBody: null,
            quotedId: quotedMessageId || null,
            filename: null,
            callInfo: null
          };
          socket.emit("inbox_message_sent", { chatId, message: sentMsg });
        } catch (err) {
          const msg = err instanceof Error ? err.message : String(err);
          socket.emit("inbox_send_error", {
            chatId,
            message: `Gagal mengirim balasan: ${msg}`
          });
        }
      }
    );
    socket.on(
      "inbox_send_media",
      async (payload = {}) => {
        const chatId = typeof payload.chatId === "string" ? payload.chatId : "";
        if (!engineAvailable || !waEngine?.MessageMedia) {
          socket.emit("inbox_send_error", { chatId, message: ENGINE_UNAVAILABLE_MSG });
          return;
        }
        if (!client || !isClientReady) {
          socket.emit("inbox_send_error", {
            chatId,
            message: "Klien WhatsApp belum siap. Pindai QR Code terlebih dahulu."
          });
          return;
        }
        if (!isValidChatId(chatId)) {
          socket.emit("inbox_send_error", { chatId, message: "ID chat tujuan tidak valid." });
          return;
        }
        const rawMime = typeof payload.mimetype === "string" ? payload.mimetype : "";
        const cleanMime = rawMime.split(";")[0].trim().toLowerCase();
        if (!cleanMime || !isSafeMediaMime(cleanMime)) {
          socket.emit("inbox_send_error", { chatId, message: "Tipe file/media tidak didukung atau tidak aman." });
          return;
        }
        let rawData = typeof payload.data === "string" ? payload.data.trim() : "";
        const dataUrlMatch = /^data:[^;]+;base64,(.+)$/i.exec(rawData);
        if (dataUrlMatch) {
          rawData = dataUrlMatch[1];
        }
        const cleanBase64 = rawData.replace(/\s+/g, "");
        if (!cleanBase64 || !/^[A-Za-z0-9+/=]+$/.test(cleanBase64)) {
          socket.emit("inbox_send_error", { chatId, message: "Data base64 lampiran tidak valid." });
          return;
        }
        if (cleanBase64.length > 28e6) {
          socket.emit("inbox_send_error", { chatId, message: "Ukuran file maksimal adalah 20 MB." });
          return;
        }
        const rawFilename = typeof payload.filename === "string" ? payload.filename : "attachment";
        const safeFilename = rawFilename.replace(/[\\/:*?"<>|\r\n]+/g, "_").trim().slice(0, 120) || "attachment";
        const caption = typeof payload.caption === "string" ? payload.caption.trim() : "";
        const quotedMessageId = typeof payload.quotedMessageId === "string" && payload.quotedMessageId.trim() ? payload.quotedMessageId.trim() : void 0;
        const sendAs = typeof payload.sendAs === "string" ? payload.sendAs : "";
        try {
          const mediaObj = new waEngine.MessageMedia(cleanMime, cleanBase64, safeFilename);
          const options = {};
          if (caption && sendAs !== "voice") {
            options.caption = caption;
          }
          if (quotedMessageId) {
            options.quotedMessageId = quotedMessageId;
          }
          if (sendAs === "document") {
            options.sendMediaAsDocument = true;
          } else if (sendAs === "voice") {
            options.sendAudioAsVoice = true;
          }
          let sentRaw;
          try {
            sentRaw = await client.sendMessage(chatId, mediaObj, options);
          } catch (firstErr) {
            const firstMsg = firstErr instanceof Error ? firstErr.message : String(firstErr);
            if (options.sendAudioAsVoice && /ffmpeg|voice|opus|evaluation failed|convert/i.test(firstMsg)) {
              const fallbackOpts = {};
              if (quotedMessageId) fallbackOpts.quotedMessageId = quotedMessageId;
              sentRaw = await client.sendMessage(chatId, mediaObj, fallbackOpts);
            } else {
              throw firstErr;
            }
          }
          const fallbackType = sendAs === "voice" ? "ptt" : sendAs === "document" ? "document" : cleanMime.startsWith("video/") ? "video" : cleanMime.startsWith("audio/") ? "audio" : cleanMime.startsWith("image/") ? "image" : "document";
          const sentMsg = sentRaw && typeof sentRaw === "object" ? await serializeMessage(sentRaw, chatId) : {
            id: `local-media-${Date.now()}`,
            chatId,
            body: caption,
            fromMe: true,
            timestamp: Math.floor(Date.now() / 1e3),
            type: fallbackType,
            ack: 1,
            hasMedia: true,
            senderName: "",
            senderPhone: "",
            quotedBody: null,
            quotedId: quotedMessageId || null,
            filename: safeFilename,
            callInfo: null
          };
          socket.emit("inbox_message_sent", { chatId, message: sentMsg });
        } catch (err) {
          const msg = err instanceof Error ? err.message : String(err);
          socket.emit("inbox_send_error", {
            chatId,
            message: `Gagal mengirim media: ${msg}`
          });
        }
      }
    );
    socket.on("logout_whatsapp", async () => {
      if (!engineAvailable) {
        socket.emit("scan_status", { status: "error", message: ENGINE_UNAVAILABLE_MSG });
        return;
      }
      try {
        cancelActiveScan("Dihentikan karena logout WhatsApp.");
        cancelActiveSend("Dihentikan karena logout WhatsApp.");
        if (client && isClientReady) {
          try {
            await withTimeout(client.logout(), 8e3, "client.logout");
          } catch (logoutErr) {
            if (!isTransientPuppeteerError(logoutErr)) {
              throw logoutErr;
            }
          }
          recentCallLogs.length = 0;
          messageAckMetaMap.clear();
          isClientReady = false;
          isInitializingClient = false;
          latestQrDataUrl = null;
          connectionState = "disconnected";
          io.emit("whatsapp_disconnected", { reason: "Logout berhasil oleh pengguna." });
          await safeDestroyClient();
          await new Promise((r) => setTimeout(r, 900));
          await removeDirSafely(SESSION_DIR);
          scheduleReconnect(2e3);
        } else {
          socket.emit("whatsapp_disconnected", {
            reason: "Klien belum terhubung atau sudah logout."
          });
        }
      } catch (error) {
        const msg = error instanceof Error ? error.message : String(error);
        socket.emit("scan_status", { status: "error", message: `Logout gagal: ${msg}` });
      }
    });
    socket.on("destroy_session_and_clear_cache", async () => {
      if (!engineAvailable) {
        socket.emit("scan_status", { status: "error", message: ENGINE_UNAVAILABLE_MSG });
        return;
      }
      try {
        clearReconnectTimer();
        cancelActiveScan("Dihentikan karena sesi dihancurkan.");
        cancelActiveSend("Dihentikan karena sesi dihancurkan.");
        recentCallLogs.length = 0;
        messageAckMetaMap.clear();
        isClientReady = false;
        isInitializingClient = false;
        latestQrDataUrl = null;
        connectionState = "disconnected";
        await safeDestroyClient();
        await new Promise((r) => setTimeout(r, 800));
        await removeDirSafely(SESSION_DIR);
        await removeDirSafely(CACHE_DIR);
        consecutiveInitFailures = 0;
        io.emit("whatsapp_disconnected", {
          reason: "Sesi dan cache berhasil dihapus. Menyiapkan QR baru..."
        });
        io.to(socket.id).emit("scan_status", {
          status: "cache_cleared",
          message: "Sesi WhatsApp dan cache berhasil dihapus."
        });
        scheduleReconnect(1500);
      } catch (error) {
        const msg = error instanceof Error ? error.message : String(error);
        socket.emit("scan_status", {
          status: "error",
          message: `Gagal menghancurkan sesi: ${msg}`
        });
      }
    });
    socket.on("clear_cache", () => {
      if (!engineAvailable) {
        socket.emit("scan_status", { status: "error", message: ENGINE_UNAVAILABLE_MSG });
        return;
      }
      try {
        if (fs.existsSync(CACHE_DIR)) {
          fs.rmSync(CACHE_DIR, { recursive: true, force: true });
          socket.emit("scan_status", {
            status: "cache_cleared",
            message: "Cache web (.wwebjs_cache) berhasil dibersihkan tanpa mengakhiri sesi."
          });
        } else {
          socket.emit("scan_status", {
            status: "cache_cleared",
            message: "Tidak ada file cache web tambahan yang perlu dihapus."
          });
        }
      } catch (error) {
        const msg = error instanceof Error ? error.message : String(error);
        socket.emit("scan_status", {
          status: "error",
          message: `Gagal membersihkan cache: ${msg}`
        });
      }
    });
    socket.on("disconnect", () => {
      onlineClients.delete(socket.id);
      io.emit("client_count_update", { count: onlineClients.size });
      if (currentScan.isActive && currentScan.ownerSocketId === socket.id) {
        cancelActiveScan("Klien pemilik pemindaian terputus.");
      }
      if (currentSend.isActive && currentSend.ownerSocketId === socket.id) {
        cancelActiveSend("Klien pemilik pengiriman terputus.");
      }
    });
  });
  if (process.env.NODE_ENV !== "production") {
    const vite = await createViteServer({
      server: {
        middlewareMode: true,
        hmr: false,
        ws: false,
        watch: null
      },
      appType: "spa"
    });
    app.get("/@vite/client", async (_req, res, next) => {
      try {
        const result = await vite.transformRequest("/@vite/client");
        if (!result?.code) {
          next();
          return;
        }
        const patched = result.code.replace(
          "transport.connect(createHMRHandler(handleMessage));",
          "/* WebSocket HMR dinonaktifkan pada server middleware */"
        );
        res.type("application/javascript; charset=utf-8").send(patched);
      } catch (err) {
        next(err);
      }
    });
    app.use(vite.middlewares);
  } else {
    const distDir = path.resolve(__dirname, "dist");
    app.use(express.static(distDir));
    app.get("*", (_req, res) => {
      res.sendFile(path.join(distDir, "index.html"));
    });
  }
  const PORT = Number(process.env.PORT) || 3e3;
  server.listen(PORT, "0.0.0.0", () => {
    console.log(`Server berjalan di http://localhost:${PORT}`);
    if (engineAvailable) {
      console.log("Engine whatsapp-web.js terdeteksi! Menginisialisasi WhatsApp Web...");
      initializeWhatsAppClient().catch((err) => {
        const msg = err instanceof Error ? err.message : String(err);
        console.error("Error inisialisasi awal WhatsApp:", msg);
      });
    } else {
      console.log(
        "[INFO] whatsapp-web.js belum terpasang di folder ini. Untuk mengaktifkan QR & kirim pesan:"
      );
      console.log("  Opsi 1: npm install whatsapp-web.js qrcode-terminal  (lalu npm start)");
      console.log("  Opsi 2: cd fixed-standalone && npm install && npm start");
    }
  });
}
startServer().catch((err) => {
  console.error("Gagal menjalankan server:", err);
  process.exit(1);
});
