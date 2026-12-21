// server.js (Versi Perbaikan Bug)
const express = require('express');
const http = require('http');
const path = require('path');
const fs = require('fs');
const os = require('os');
const { execFileSync } = require('child_process');
const cors = require('cors');
const { Server } = require('socket.io');
const qrcodeTerminal = require('qrcode-terminal');
const QRCode = require('qrcode');
const { Client, LocalAuth } = require('whatsapp-web.js');

const app = express();
const server = http.createServer(app);

// Izinkan origin dari env ALLOWED_ORIGINS (dipisahkan koma), atau otomatis izinkan request lokal/LAN
const allowedOriginsEnv = process.env.ALLOWED_ORIGINS
  ? process.env.ALLOWED_ORIGINS.split(',').map((item) => item.trim()).filter(Boolean)
  : null;

const corsOrigin = allowedOriginsEnv && allowedOriginsEnv.length > 0 ? allowedOriginsEnv : true;

const io = new Server(server, {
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

let client = null;
let connectionState = 'initializing'; // 'initializing' | 'qr' | 'ready' | 'disconnected'
let isClientReady = false;
let isInitializingClient = false;
let latestQrDataUrl = null;
let reconnectTimer = null;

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
};

const currentSend = {
  isActive: false,
  ownerSocketId: null,
  cancelRequested: false,
};

const onlineClients = new Set();

function clearReconnectTimer() {
  if (reconnectTimer) {
    clearTimeout(reconnectTimer);
    reconnectTimer = null;
  }
}

function scheduleReconnect(delayMs = 5000) {
  clearReconnectTimer();
  reconnectTimer = setTimeout(() => {
    reconnectTimer = null;
    initializeWhatsAppClient().catch((err) => {
      console.error('Gagal melakukan inisialisasi ulang:', err.message);
    });
  }, delayMs);
}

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
  currentScan.isActive = false;
  currentScan.type = null;
  currentScan.numbers = [];
  currentScan.index = 0;
  currentScan.ownerSocketId = null;
  currentScan.isPaused = false;
  currentScan.resumePromiseResolve = null;
  currentScan.cancelRequested = false;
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

const profilePicCache = new Map();
const PROFILE_PIC_TTL_MS = 10 * 60 * 1000;
const MAX_CACHE_ENTRIES = 300;

function isValidChatId(chatId) {
  return (
    typeof chatId === 'string' &&
    chatId.length >= 6 &&
    chatId.length <= 128 &&
    /^[0-9a-zA-Z._-]+@(c\.us|g\.us|lid|s\.whatsapp\.net|newsletter)$/.test(chatId)
  );
}

function extractPhoneDigitsFromChatId(chatId, isGroup) {
  if (isGroup) return '';
  if (chatId.endsWith('@c.us') || chatId.endsWith('@s.whatsapp.net')) {
    const digits = String(chatId.split('@')[0] || '').replace(/[^0-9]/g, '');
    return digits.length >= 5 ? digits : '';
  }
  return '';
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

async function resolveWhatsAppJid(formattedNumber) {
  const fallbackJid = `${formattedNumber}@c.us`;
  if (!client || !isClientReady) {
    return { isRegistered: false, resolvedJid: fallbackJid, errorMessage: 'Klien WhatsApp belum siap.' };
  }

  let firstError = null;
  if (typeof client.getNumberId === 'function') {
    try {
      const numberId = await withTimeout(client.getNumberId(formattedNumber), 10000, 'getNumberId');
      if (numberId && numberId._serialized) {
        return { isRegistered: true, resolvedJid: numberId._serialized, errorMessage: null };
      }
    } catch (err) {
      firstError = err && err.message ? err.message : String(err);
    }
  }

  const isTransient = Boolean(
    firstError && /evaluation failed|timeout|protocol error|execution context|no lid/i.test(firstError),
  );
  if (isTransient) {
    await new Promise((resolve) => setTimeout(resolve, 500));
  }

  try {
    const registered = await withTimeout(client.isRegisteredUser(fallbackJid), 10000, 'isRegisteredUser');
    return { isRegistered: Boolean(registered), resolvedJid: fallbackJid, errorMessage: null };
  } catch (fallbackErr) {
    const fallbackMsg = fallbackErr && fallbackErr.message ? fallbackErr.message : String(fallbackErr);
    if (isTransient || /evaluation failed|timeout|protocol error|execution context/i.test(fallbackMsg)) {
      await new Promise((resolve) => setTimeout(resolve, 500));
      try {
        const retryRegistered = await withTimeout(
          client.isRegisteredUser(fallbackJid),
          10000,
          'retry isRegisteredUser',
        );
        return { isRegistered: Boolean(retryRegistered), resolvedJid: fallbackJid, errorMessage: null };
      } catch (retryErr) {
        const retryMsg = retryErr && retryErr.message ? retryErr.message : String(retryErr);
        return { isRegistered: false, resolvedJid: fallbackJid, errorMessage: retryMsg || fallbackMsg || firstError };
      }
    }
    return { isRegistered: false, resolvedJid: fallbackJid, errorMessage: firstError || fallbackMsg };
  }
}

async function getCachedProfilePicUrl(targetJid) {
  if (!client || !isClientReady || !targetJid) return null;
  const now = Date.now();
  const cached = profilePicCache.get(targetJid);
  if (cached && cached.expiresAt > now) return cached.url;

  let resolvedUrl = null;
  try {
    if (typeof client.getProfilePicUrl === 'function') {
      const pic = await withTimeout(client.getProfilePicUrl(targetJid), 5000, 'getProfilePicUrl');
      if (typeof pic === 'string' && /^https?:\/\//i.test(pic)) resolvedUrl = pic;
    }
  } catch {
    resolvedUrl = null;
  }

  if (!resolvedUrl && typeof client.getContactById === 'function') {
    try {
      const contact = await withTimeout(client.getContactById(targetJid), 5000, 'getContactById');
      if (contact && typeof contact.getProfilePicUrl === 'function') {
        const pic = await withTimeout(contact.getProfilePicUrl(), 5000, 'contact.getProfilePicUrl');
        if (typeof pic === 'string' && /^https?:\/\//i.test(pic)) resolvedUrl = pic;
      }
    } catch {
      resolvedUrl = null;
    }
  }

  if (profilePicCache.size >= MAX_CACHE_ENTRIES) {
    const firstKey = profilePicCache.keys().next().value;
    if (firstKey) profilePicCache.delete(firstKey);
  }
  profilePicCache.set(targetJid, { url: resolvedUrl, expiresAt: now + PROFILE_PIC_TTL_MS });
  return resolvedUrl;
}

function getMessagePreviewText(msg) {
  if (!msg) return '';
  const body = typeof msg.body === 'string' ? msg.body.trim() : '';
  const type = String(msg.type || 'chat');
  if (type === 'image') return body ? `[Foto] ${body}` : '[Foto]';
  if (type === 'video') return body ? `[Video] ${body}` : '[Video]';
  if (type === 'audio' || type === 'ptt') return '[Pesan Suara]';
  if (type === 'sticker') return '[Stiker]';
  if (type === 'document') {
    const fname = (msg._data && msg._data.filename) || body;
    return fname ? `[Dokumen] ${fname}` : '[Dokumen]';
  }
  if (type === 'location') return '[Lokasi]';
  if (type === 'vcard' || type === 'multi_vcard') return '[Kontak]';
  if (type === 'revoked') return 'Pesan telah dihapus';
  if (body) return body;
  if (msg.hasMedia) return '[Media]';
  return '';
}

async function serializeChat(chat, fetchAvatar = true) {
  const id = String((chat.id && chat.id._serialized) || '');
  const isGroup = Boolean(chat.isGroup || id.endsWith('@g.us'));
  let phoneDigits = extractPhoneDigitsFromChatId(id, isGroup);
  let displayName = typeof chat.name === 'string' ? chat.name.trim() : '';

  if (!isGroup && (!phoneDigits || !displayName)) {
    try {
      if (typeof chat.getContact === 'function') {
        const contact = await chat.getContact();
        if (contact) {
          if (!phoneDigits && typeof contact.number === 'string') {
            const d = contact.number.replace(/[^0-9]/g, '');
            if (d.length >= 5) phoneDigits = d;
          }
          if (!displayName) {
            displayName = String(contact.name || contact.pushname || '').trim();
          }
        }
      }
    } catch {
      // Gunakan fallback
    }
  }
  if (!displayName) {
    displayName = phoneDigits ? `+${phoneDigits}` : id.split('@')[0] || 'Kontak WhatsApp';
  }

  const profilePicUrl = fetchAvatar && id ? await getCachedProfilePicUrl(id) : null;
  const lastMsg = chat.lastMessage || null;
  const timestamp = Number((lastMsg && lastMsg.timestamp) || chat.timestamp || 0);

  return {
    id,
    name: displayName,
    phoneDigits,
    isGroup,
    profilePicUrl,
    unreadCount: Number(chat.unreadCount || 0),
    timestamp,
    lastMessagePreview: getMessagePreviewText(lastMsg),
    lastMessageFromMe: Boolean(lastMsg && lastMsg.fromMe),
  };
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
    }
    if (chatId.endsWith('@g.us') && typeof msg.getContact === 'function') {
      try {
        const contact = await msg.getContact();
        if (contact) {
          senderName = String(contact.name || contact.pushname || '').trim();
          if (!senderPhone && typeof contact.number === 'string') {
            senderPhone = contact.number.replace(/[^0-9]/g, '');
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

  return {
    id,
    chatId,
    body: typeof msg.body === 'string' ? msg.body : '',
    fromMe,
    timestamp: Number(msg.timestamp || Math.floor(Date.now() / 1000)),
    type,
    hasMedia: Boolean(msg.hasMedia || ['image', 'video', 'audio', 'ptt', 'sticker', 'document'].includes(type)),
    senderName,
    senderPhone,
    quotedBody,
    quotedId,
    filename: msg._data && typeof msg._data.filename === 'string' ? msg._data.filename : null,
  };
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
  if (isClientReady) {
    targetSocket.emit('whatsapp_ready', {
      message: 'Klien WhatsApp terhubung dan siap!',
    });
  } else if (connectionState === 'qr' && latestQrDataUrl) {
    targetSocket.emit('qr_code', {
      qrCodeUrl: latestQrDataUrl,
    });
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

async function safeDestroyClient() {
  if (!client) return;
  const instance = client;
  client = null;
  try {
    await instance.destroy();
  } catch (err) {
    console.warn('Peringatan saat menghancurkan klien WhatsApp:', err.message);
  }
}

async function initializeWhatsAppClient({ forceRestart = false } = {}) {
  clearReconnectTimer();

  if (isInitializingClient && !forceRestart) {
    console.log('Inisialisasi klien sudah berjalan, mengabaikan permintaan duplikat.');
    return;
  }
  if (isClientReady && !forceRestart) {
    return;
  }

  isInitializingClient = true;
  isClientReady = false;
  latestQrDataUrl = null;
  connectionState = 'initializing';
  console.log('Menginisialisasi klien WhatsApp...');

  if (client) {
    await safeDestroyClient();
  }

  function findLocalBrowserExecutable() {
    const envCandidates = [
      process.env.PUPPETEER_EXECUTABLE_PATH,
      process.env.CHROME_PATH,
      process.env.BROWSER_PATH,
    ];
    for (const candidate of envCandidates) {
      if (candidate && fs.existsSync(candidate)) return candidate;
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
    if (foundPath) return foundPath;

    // Fallback dinamis menggunakan PATH sistem (aman tanpa shell interpolation)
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
          return firstLine;
        }
      } catch {
        // Binary tidak ditemukan di PATH
      }
    }

    return undefined;
  }

  const launchArgs = [
    '--no-sandbox',
    '--disable-setuid-sandbox',
    '--disable-dev-shm-usage',
  ];
  if (process.platform === 'linux') {
    launchArgs.push('--disable-gpu');
  }

  const executablePath = findLocalBrowserExecutable();
  const puppeteerOptions = {
    headless: true,
    args: launchArgs,
  };
  if (executablePath) {
    puppeteerOptions.executablePath = executablePath;
    console.log(`[OK] Sistem: ${process.platform}/${process.arch} | Browser lokal: ${executablePath}`);
  } else {
    console.log(`[INFO] Sistem: ${process.platform}/${process.arch} | Browser sistem tidak ditemukan, menggunakan browser bawaan Puppeteer...`);
  }

  const instance = new Client({
    authStrategy: new LocalAuth({
      clientId: 'whatsapp-checker',
      dataPath: SESSION_DIR,
    }),
    puppeteer: puppeteerOptions,
  });

  client = instance;

  instance.on('qr', async (qr) => {
    if (client !== instance) return;
    isInitializingClient = false;
    isClientReady = false;
    connectionState = 'qr';
    qrcodeTerminal.generate(qr, { small: true });

    try {
      // Buat gambar QR secara lokal agar token pairing tidak dikirim ke pihak ketiga
      latestQrDataUrl = await QRCode.toDataURL(qr, {
        width: 240,
        margin: 2,
      });
      io.emit('qr_code', { qrCodeUrl: latestQrDataUrl });
    } catch (qrErr) {
      console.error('Gagal membuat gambar QR lokal:', qrErr.message);
    }
  });

  instance.on('authenticated', () => {
    if (client !== instance) return;
    console.log('Sesi WhatsApp berhasil diautentikasi.');
    latestQrDataUrl = null;
  });

  instance.on('ready', () => {
    if (client !== instance) return;
    console.log('Klien WhatsApp siap digunakan.');
    isClientReady = true;
    isInitializingClient = false;
    latestQrDataUrl = null;
    connectionState = 'ready';
    io.emit('whatsapp_ready', { message: 'WhatsApp client terhubung dan siap!' });
  });

  instance.on('auth_failure', async (msg) => {
    if (client !== instance) return;
    console.error('Autentikasi WhatsApp gagal:', msg);
    cancelActiveScan('Autentikasi WhatsApp gagal.');
    cancelActiveSend('Autentikasi WhatsApp gagal.');
    isClientReady = false;
    isInitializingClient = false;
    latestQrDataUrl = null;
    connectionState = 'disconnected';
    io.emit('auth_failure', { message: String(msg || 'Autentikasi gagal') });
    await safeDestroyClient();
    scheduleReconnect(5000);
  });

  instance.on('disconnected', async (reason) => {
    if (client !== instance) return;
    console.log('Klien WhatsApp terputus:', reason);
    cancelActiveScan('Koneksi WhatsApp terputus.');
    cancelActiveSend('Koneksi WhatsApp terputus.');
    profilePicCache.clear();
    isClientReady = false;
    isInitializingClient = false;
    latestQrDataUrl = null;
    connectionState = 'disconnected';
    io.emit('whatsapp_disconnected', { reason: String(reason || 'Terputus') });
    await safeDestroyClient();
    scheduleReconnect(5000);
  });

  instance.on('message_create', async (msg) => {
    if (client !== instance || !isClientReady || !msg) return;
    try {
      const chatId = msg.fromMe
        ? String(msg.to || (msg.id && msg.id.remote) || '')
        : String(msg.from || (msg.id && msg.id.remote) || '');
      if (!chatId || chatId === 'status@broadcast' || !isValidChatId(chatId)) return;

      // Hindari membanjiri thread Puppeteer saat pemindaian nomor atau kirim massal aktif
      if (currentScan.isActive || currentSend.isActive) {
        const isGroup = chatId.endsWith('@g.us');
        const phoneDigits = extractPhoneDigitsFromChatId(chatId, isGroup);
        const timestamp = Number(msg.timestamp || Math.floor(Date.now() / 1000));
        const type = String(msg.type || 'chat');
        const cachedEntry = profilePicCache.get(chatId);
        io.emit('inbox_incoming_message', {
          chat: {
            id: chatId,
            name: phoneDigits ? `+${phoneDigits}` : chatId.split('@')[0] || 'Kontak WhatsApp',
            phoneDigits,
            isGroup,
            profilePicUrl: cachedEntry ? cachedEntry.url : null,
            unreadCount: msg.fromMe ? 0 : 1,
            timestamp,
            lastMessagePreview: getMessagePreviewText(msg),
            lastMessageFromMe: Boolean(msg.fromMe),
          },
          message: {
            id: String((msg.id && msg.id._serialized) || `${timestamp}-${Math.random().toString(36).slice(2, 8)}`),
            chatId,
            body: typeof msg.body === 'string' ? msg.body : '',
            fromMe: Boolean(msg.fromMe),
            timestamp,
            type,
            hasMedia: Boolean(msg.hasMedia || ['image', 'video', 'audio', 'ptt', 'sticker', 'document'].includes(type)),
            senderName: '',
            senderPhone: phoneDigits,
            quotedBody: null,
            quotedId: null,
            filename: msg._data && typeof msg._data.filename === 'string' ? msg._data.filename : null,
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
      if (!isValidChatId(resolvedChatId)) return;

      const serializedMsg = await serializeMessage(msg, resolvedChatId);
      const serializedChat = chatObj
        ? await serializeChat(chatObj, true)
        : {
            id: resolvedChatId,
            name: extractPhoneDigitsFromChatId(resolvedChatId, resolvedChatId.endsWith('@g.us'))
              ? `+${extractPhoneDigitsFromChatId(resolvedChatId, false)}`
              : resolvedChatId.split('@')[0] || 'Kontak WhatsApp',
            phoneDigits: extractPhoneDigitsFromChatId(resolvedChatId, resolvedChatId.endsWith('@g.us')),
            isGroup: resolvedChatId.endsWith('@g.us'),
            profilePicUrl: await getCachedProfilePicUrl(resolvedChatId),
            unreadCount: msg.fromMe ? 0 : 1,
            timestamp: serializedMsg.timestamp,
            lastMessagePreview: getMessagePreviewText(msg),
            lastMessageFromMe: Boolean(msg.fromMe),
          };
      if (!serializedChat.lastMessagePreview) {
        serializedChat.lastMessagePreview = getMessagePreviewText(msg);
        serializedChat.lastMessageFromMe = Boolean(msg.fromMe);
      }
      if (serializedMsg.timestamp >= serializedChat.timestamp) {
        serializedChat.timestamp = serializedMsg.timestamp;
      }
      io.emit('inbox_incoming_message', { chat: serializedChat, message: serializedMsg });
    } catch (err) {
      console.warn('Peringatan pesan masuk:', err && err.message ? err.message : String(err));
    }
  });

  try {
    await instance.initialize();
  } catch (initError) {
    if (client !== instance) return;
    console.error('Gagal menginisialisasi klien WhatsApp:', initError.message);
    isClientReady = false;
    isInitializingClient = false;
    latestQrDataUrl = null;
    connectionState = 'disconnected';
    io.emit('whatsapp_disconnected', {
      reason: `Inisialisasi gagal: ${initError.message}`,
    });
    await safeDestroyClient();
    scheduleReconnect(5000);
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

  let isRegistered = false;
  let resolvedJid = `${formattedNumber}@c.us`;
  let profilePicUrl = null;
  let debugInfo = 'OK';
  let isError = false;

  const resolved = await resolveWhatsAppJid(formattedNumber);
  if (resolved.errorMessage) {
    isRegistered = false;
    isError = true;
    debugInfo = resolved.errorMessage.includes('Invalid number format')
      ? 'Error: Format nomor tidak valid untuk WhatsApp.'
      : `Error API: ${resolved.errorMessage.slice(0, 100)}`;
    console.warn(`[SCAN] ${formattedNumber}: ${resolved.errorMessage}`);
  } else {
    isRegistered = resolved.isRegistered;
    resolvedJid = resolved.resolvedJid;
    if (isRegistered) {
      try {
        profilePicUrl = await getCachedProfilePicUrl(resolvedJid);
        if (!profilePicUrl) {
          debugInfo = 'Terdaftar (foto profil tidak tersedia/disembunyikan)';
        }
      } catch {
        debugInfo = 'Terdaftar (foto profil disembunyikan/gagal dimuat)';
      }
    }
  }

  return {
    formattedNumber,
    waLinkNumber: formattedNumber, // Hanya digit E.164 tanpa '+' atau '0' agar tautan wa.me valid
    isRegistered,
    profilePicUrl,
    debugInfo,
    isError,
  };
}

async function runScanStep() {
  if (!currentScan.isActive) return;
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
    if (owner) {
      owner.emit('scan_error', {
        message: 'Klien WhatsApp terputus saat pemindaian berlangsung.',
        type: currentScan.type,
      });
    }
    resetScanState();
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
  const lookup = await lookupWhatsAppNumber(originalNumber);
  const activeOwner = getOwnerSocket();
  const total = currentScan.numbers.length;
  const percentage = ((currentScan.index + 1) / total) * 100;

  if (activeOwner) {
    if (currentScan.type === 'mass') {
      activeOwner.emit('scan_progress', {
        currentNumber: originalNumber,
        formattedNumber: lookup.waLinkNumber,
        isRegistered: lookup.isRegistered,
        profilePicUrl: lookup.profilePicUrl,
        percentage,
        statusText: `Memeriksa ${currentScan.index + 1}/${total}: ${originalNumber}`,
        debug_info: lookup.debugInfo,
      });
    } else if (currentScan.type === 'instant') {
      activeOwner.emit('single_whatsapp_number_result', {
        originalNumber,
        isRegistered: lookup.isRegistered,
        profilePicUrl: lookup.profilePicUrl,
        formattedNumberForLink: lookup.waLinkNumber,
        error: lookup.isError ? lookup.debugInfo : null,
      });
    }
  } else {
    // Pemilik socket sudah terputus di tengah proses
    resetScanState();
    return;
  }

  currentScan.index += 1;
  currentScan.nextTimer = setTimeout(() => {
    currentScan.nextTimer = null;
    runScanStep().catch((err) => {
      console.error('Kesalahan tak terduga pada loop pemindaian:', err);
      const errOwner = getOwnerSocket();
      if (errOwner) {
        errOwner.emit('scan_error', {
          message: `Kesalahan internal pemindaian: ${err.message}`,
          type: currentScan.type,
        });
      }
      resetScanState();
    });
  }, 350);
}

// Endpoint status / QR
app.get('/api/health', (_req, res) => {
  res.json({
    ok: true,
    engineAvailable: true,
    whatsappReady: isClientReady,
    connectionState,
    onlineClients: onlineClients.size,
  });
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

// Socket.IO handlers
io.on('connection', (socket) => {
  onlineClients.add(socket.id);
  io.emit('client_count_update', { count: onlineClients.size });

  emitCurrentStateToSocket(socket);

  socket.on('request_new_qr', async () => {
    if (isClientReady) {
      socket.emit('whatsapp_ready', { message: 'Klien WhatsApp terhubung dan siap!' });
      return;
    }
    if (connectionState === 'qr' && latestQrDataUrl) {
      // Kirim QR yang sedang aktif tanpa menghancurkan browser Puppeteer
      socket.emit('qr_code', { qrCodeUrl: latestQrDataUrl });
      return;
    }
    if (!isInitializingClient) {
      await initializeWhatsAppClient();
    }
  });

  socket.on('pause_scan', () => {
    if (!currentScan.isActive || currentScan.ownerSocketId !== socket.id) return;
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
    if (!currentScan.isActive || currentScan.ownerSocketId !== socket.id) return;
    if (currentScan.isPaused) {
      currentScan.isPaused = false;
      if (currentScan.resumePromiseResolve) {
        currentScan.resumePromiseResolve();
      }
    }
  });

  socket.on('cancel_scan', () => {
    if (!currentScan.isActive || currentScan.ownerSocketId !== socket.id) return;
    cancelActiveScan('Pemindaian dibatalkan oleh pengguna.');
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
    const lookup = await lookupWhatsAppNumber(phoneNumber);
    socket.emit('whatsapp_profile_result', {
      isRegistered: lookup.isRegistered,
      profilePicUrl: lookup.profilePicUrl,
      formattedNumber: lookup.waLinkNumber,
      error: lookup.isError ? lookup.debugInfo : null,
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

    currentSend.isActive = true;
    currentSend.ownerSocketId = socket.id;
    currentSend.cancelRequested = false;

    const total = sanitizedNumbers.length;
    let sentCount = 0;
    let failedCount = 0;

    socket.emit('bulk_send_started', {
      total,
      numbers: sanitizedNumbers,
      message: `Memulai pengiriman pesan berurutan ke ${total} nomor...`,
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
          await new Promise((resolve) => setTimeout(resolve, 800));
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

  socket.on('inbox_get_chats', async () => {
    if (!client || !isClientReady || typeof client.getChats !== 'function') {
      socket.emit('inbox_chats', { chats: [], error: 'Klien WhatsApp belum siap. Pindai QR Code terlebih dahulu.' });
      return;
    }
    try {
      const allChats = await withTimeout(client.getChats(), 20000, 'getChats');
      const filtered = allChats
        .filter((c) => {
          const cid = String((c.id && c.id._serialized) || '');
          return cid && cid !== 'status@broadcast' && isValidChatId(cid);
        })
        .sort((a, b) => {
          const ta = Number((a.lastMessage && a.lastMessage.timestamp) || a.timestamp || 0);
          const tb = Number((b.lastMessage && b.lastMessage.timestamp) || b.timestamp || 0);
          return tb - ta;
        })
        .slice(0, 60);

      const serialized = [];
      const batchSize = 5;
      for (let i = 0; i < filtered.length; i += batchSize) {
        const batch = filtered.slice(i, i + batchSize);
        const chunk = await Promise.all(
          batch.map((chat, offset) =>
            withTimeout(serializeChat(chat, i + offset < 30), 8000, 'serializeChat').catch(() => ({
              id: String((chat.id && chat.id._serialized) || ''),
              name: String(chat.name || ((chat.id && chat.id._serialized) || '').split('@')[0] || 'Kontak WhatsApp'),
              phoneDigits: extractPhoneDigitsFromChatId(
                String((chat.id && chat.id._serialized) || ''),
                Boolean(chat.isGroup || String((chat.id && chat.id._serialized) || '').endsWith('@g.us')),
              ),
              isGroup: Boolean(chat.isGroup || String((chat.id && chat.id._serialized) || '').endsWith('@g.us')),
              profilePicUrl: null,
              unreadCount: Number(chat.unreadCount || 0),
              timestamp: Number((chat.lastMessage && chat.lastMessage.timestamp) || chat.timestamp || 0),
              lastMessagePreview: getMessagePreviewText(chat.lastMessage || null),
              lastMessageFromMe: Boolean(chat.lastMessage && chat.lastMessage.fromMe),
            })),
          ),
        );
        serialized.push(...chunk.filter((item) => Boolean(item.id)));
      }
      socket.emit('inbox_chats', { chats: serialized });
    } catch (err) {
      console.warn('[INBOX] Gagal memuat daftar chat:', err && err.message ? err.message : String(err));
      socket.emit('inbox_chats', { chats: [], error: `Gagal memuat daftar chat: ${err.message}` });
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
      const profilePicUrl = await getCachedProfilePicUrl(resolvedJid);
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
          };
      if (!chatSummary.phoneDigits) chatSummary.phoneDigits = formattedDigits;
      if (!chatSummary.profilePicUrl && profilePicUrl) chatSummary.profilePicUrl = profilePicUrl;
      const limit = 40;
      let rawMessages = [];
      if (chatObj && typeof chatObj.fetchMessages === 'function') {
        try { rawMessages = await chatObj.fetchMessages({ limit }); } catch { rawMessages = []; }
      }
      rawMessages.sort((a, b) => Number(a.timestamp || 0) - Number(b.timestamp || 0));
      const messages = await Promise.all(rawMessages.map((m) => serializeMessage(m, resolvedJid)));
      socket.emit('inbox_messages', { chatId: resolvedJid, chat: chatSummary, messages, limit, hasMore: rawMessages.length >= limit });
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
      const chatObj = await client.getChatById(chatId);
      if (!chatObj || typeof chatObj.fetchMessages !== 'function') {
        socket.emit('inbox_messages', { chatId, messages: [], limit, hasMore: false, error: 'Chat tidak ditemukan.' });
        return;
      }
      if (typeof chatObj.sendSeen === 'function') chatObj.sendSeen().catch(() => {});
      const [chatSummary, rawMessages] = await Promise.all([serializeChat(chatObj, true), chatObj.fetchMessages({ limit })]);
      rawMessages.sort((a, b) => Number(a.timestamp || 0) - Number(b.timestamp || 0));
      const messages = await Promise.all(rawMessages.map((m) => serializeMessage(m, chatId)));
      socket.emit('inbox_messages', { chatId, chat: chatSummary, messages, limit, hasMore: rawMessages.length >= limit });
    } catch (err) {
      socket.emit('inbox_messages', { chatId, messages: [], limit, hasMore: false, error: `Gagal memuat riwayat pesan: ${err.message}` });
    }
  });

  socket.on('inbox_get_media', async (payload = {}) => {
    const chatId = typeof payload.chatId === 'string' ? payload.chatId : '';
    const messageId = typeof payload.messageId === 'string' ? payload.messageId : '';
    if (!client || !isClientReady || typeof client.getChatById !== 'function') {
      socket.emit('inbox_media', { chatId, messageId, error: 'Klien WhatsApp belum siap.' });
      return;
    }
    if (!isValidChatId(chatId) || !messageId) {
      socket.emit('inbox_media', { chatId, messageId, error: 'Parameter media tidak valid.' });
      return;
    }
    try {
      const chatObj = await client.getChatById(chatId);
      const recent = await chatObj.fetchMessages({ limit: 150 });
      const targetMsg = recent.find((m) => m.id && m.id._serialized === messageId);
      if (!targetMsg || typeof targetMsg.downloadMedia !== 'function') {
        socket.emit('inbox_media', { chatId, messageId, error: 'Media tidak ditemukan.' });
        return;
      }
      const media = await targetMsg.downloadMedia();
      if (!media || !media.data || !media.mimetype) {
        socket.emit('inbox_media', { chatId, messageId, error: 'Media kedaluwarsa atau gagal diunduh.' });
        return;
      }
      if (!isSafeMediaMime(media.mimetype)) {
        socket.emit('inbox_media', { chatId, messageId, error: `Tipe media tidak didukung (${media.mimetype}).` });
        return;
      }
      const cleanMime = media.mimetype.split(';')[0].trim().toLowerCase();
      const maxBase64Chars = cleanMime.startsWith('video/') ? 20000000 : 12000000;
      if (media.data.length > maxBase64Chars) {
        socket.emit('inbox_media', { chatId, messageId, error: 'Ukuran media terlalu besar untuk pratinjau langsung.' });
        return;
      }
      socket.emit('inbox_media', {
        chatId,
        messageId,
        mimetype: cleanMime,
        dataUrl: `data:${cleanMime};base64,${media.data}`,
        filename: media.filename || (targetMsg._data && targetMsg._data.filename) || null,
      });
    } catch (err) {
      socket.emit('inbox_media', { chatId, messageId, error: `Gagal mengunduh media: ${err.message}` });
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
        : { id: `local-${Date.now()}`, chatId, body: text, fromMe: true, timestamp: Math.floor(Date.now() / 1000), type: 'chat', hasMedia: false, senderName: '', senderPhone: '', quotedBody: null, quotedId: quotedMessageId || null, filename: null };
      socket.emit('inbox_message_sent', { chatId, message: sentMsg });
    } catch (err) {
      socket.emit('inbox_send_error', { chatId, message: `Gagal mengirim balasan: ${err.message}` });
    }
  });

  socket.on('logout_whatsapp', async () => {
    try {
      cancelActiveScan('Dihentikan karena logout WhatsApp.');
      cancelActiveSend('Dihentikan karena logout WhatsApp.');
      if (client && isClientReady) {
        await client.logout();
        isClientReady = false;
        latestQrDataUrl = null;
        connectionState = 'disconnected';
        io.emit('whatsapp_disconnected', { reason: 'Logout berhasil oleh pengguna.' });
      } else {
        socket.emit('whatsapp_disconnected', {
          reason: 'Klien belum terhubung atau sudah logout.',
        });
      }
    } catch (error) {
      socket.emit('scan_status', {
        status: 'error',
        message: `Logout gagal: ${error.message}`,
      });
    }
  });

  socket.on('destroy_session_and_clear_cache', async () => {
    try {
      clearReconnectTimer();
      cancelActiveScan('Dihentikan karena sesi dihancurkan.');
      cancelActiveSend('Dihentikan karena sesi dihancurkan.');
      isClientReady = false;
      isInitializingClient = false;
      latestQrDataUrl = null;
      connectionState = 'disconnected';

      await safeDestroyClient();

      if (fs.existsSync(SESSION_DIR)) {
        fs.rmSync(SESSION_DIR, { recursive: true, force: true });
      }
      if (fs.existsSync(CACHE_DIR)) {
        fs.rmSync(CACHE_DIR, { recursive: true, force: true });
      }

      io.emit('whatsapp_disconnected', {
        reason: 'Sesi dan cache berhasil dihapus. Menyiapkan QR baru...',
      });
      io.to(socket.id).emit('scan_status', {
        status: 'cache_cleared',
        message: 'Sesi WhatsApp dan cache berhasil dihapus.',
      });

      scheduleReconnect(1500);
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

const PORT = Number(process.env.PORT) || 3000;
server.listen(PORT, '0.0.0.0', () => {
  console.log(`Server berjalan di http://localhost:${PORT}`);
  console.log('Menunggu inisialisasi WhatsApp...');
  initializeWhatsAppClient().catch((err) => {
    console.error('Error inisialisasi awal:', err.message);
  });
});
