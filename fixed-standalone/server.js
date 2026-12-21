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
    isClientReady = false;
    isInitializingClient = false;
    latestQrDataUrl = null;
    connectionState = 'disconnected';
    io.emit('whatsapp_disconnected', { reason: String(reason || 'Terputus') });
    await safeDestroyClient();
    scheduleReconnect(5000);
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
    return cleaned.slice(1).replace(/\+/g, '');
  }
  const digitsOnly = cleaned.replace(/\+/g, '');
  if (digitsOnly.startsWith('00') && digitsOnly.length > 4) {
    return digitsOnly.slice(2);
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

  try {
    // getNumberId lebih akurat untuk nomor internasional (mis. AR/BR/MX) dibanding hanya @c.us
    if (typeof client.getNumberId === 'function') {
      const numberId = await client.getNumberId(formattedNumber);
      if (numberId && numberId._serialized) {
        isRegistered = true;
        resolvedJid = numberId._serialized;
      } else {
        isRegistered = false;
      }
    } else {
      isRegistered = await client.isRegisteredUser(resolvedJid);
    }

    if (isRegistered) {
      try {
        const contact = await client.getContactById(resolvedJid);
        if (contact && typeof contact.getProfilePicUrl === 'function') {
          profilePicUrl = (await contact.getProfilePicUrl()) || null;
        }
      } catch (contactError) {
        debugInfo = `Terdaftar (foto profil disembunyikan/gagal dimuat)`;
      }
    }
  } catch (error) {
    isRegistered = false;
    isError = true;
    const msg = error && error.message ? error.message : String(error);
    debugInfo = msg.includes('Invalid number format')
      ? 'Error: Format nomor tidak valid untuk WhatsApp.'
      : `Error API: ${msg.slice(0, 80)}`;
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
  }, 150);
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
            let resolvedJid = `${formattedNumber}@c.us`;
            let isRegistered = false;
            if (typeof client.getNumberId === 'function') {
              const numberId = await client.getNumberId(formattedNumber);
              if (numberId && numberId._serialized) {
                isRegistered = true;
                resolvedJid = numberId._serialized;
              }
            } else {
              isRegistered = await client.isRegisteredUser(resolvedJid);
            }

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
