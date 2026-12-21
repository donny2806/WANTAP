import express from 'express';
import http from 'http';
import cors from 'cors';
import fs from 'fs';
import os from 'os';
import path from 'path';
import { execFileSync } from 'child_process';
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

const ALLOWED_FILES: Record<string, { filename: string; contentType: string }> = {
  'server.js': { filename: 'server.js', contentType: 'application/javascript; charset=utf-8' },
  'index.html': { filename: 'index.html', contentType: 'text/html; charset=utf-8' },
  'package.json': { filename: 'package.json', contentType: 'application/json; charset=utf-8' },
};

const ENGINE_UNAVAILABLE_MSG =
  'Paket whatsapp-web.js belum terpasang di server ini. Jalankan `npm run setup && npm start` di komputer Anda (Windows / Linux / macOS) untuk pemasangan & deteksi browser otomatis, ATAU jalankan `cd fixed-standalone && npm install && npm start` lalu buka http://localhost:3000.';

interface WhatsAppContact {
  getProfilePicUrl?: () => Promise<string | undefined>;
}

interface WhatsAppNumberId {
  _serialized?: string;
}

interface WhatsAppClientInstance {
  on: (event: string, listener: (...args: unknown[]) => void) => void;
  initialize: () => Promise<void>;
  destroy: () => Promise<void>;
  logout: () => Promise<void>;
  getNumberId?: (number: string) => Promise<WhatsAppNumberId | null>;
  isRegisteredUser: (jid: string) => Promise<boolean>;
  getContactById: (jid: string) => Promise<WhatsAppContact | null>;
  sendMessage: (jid: string, content: string) => Promise<unknown>;
}

interface WhatsAppEngineModules {
  Client: new (options: Record<string, unknown>) => WhatsAppClientInstance;
  LocalAuth: new (options: Record<string, unknown>) => unknown;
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
    cors: {
      origin: allowedOrigins,
      methods: ['GET', 'POST'],
    },
  });

  const onlineClients = new Set<string>();
  const waEngine = tryLoadWhatsAppEngine();
  const engineAvailable = waEngine !== null;

  let client: WhatsAppClientInstance | null = null;
  let connectionState: 'initializing' | 'qr' | 'ready' | 'disconnected' | 'engine_unavailable' =
    engineAvailable ? 'initializing' : 'engine_unavailable';
  let isClientReady = false;
  let isInitializingClient = false;
  let latestQrDataUrl: string | null = null;
  let reconnectTimer: ReturnType<typeof setTimeout> | null = null;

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

  function clearReconnectTimer() {
    if (reconnectTimer) {
      clearTimeout(reconnectTimer);
      reconnectTimer = null;
    }
  }

  function scheduleReconnect(delayMs = 5000) {
    if (!engineAvailable) return;
    clearReconnectTimer();
    reconnectTimer = setTimeout(() => {
      reconnectTimer = null;
      initializeWhatsAppClient().catch((err: unknown) => {
        const msg = err instanceof Error ? err.message : String(err);
        console.error('Gagal melakukan inisialisasi ulang WhatsApp:', msg);
      });
    }, delayMs);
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

  function cancelActiveScan(reasonMessage = 'Pemindaian dibatalkan.') {
    if (!currentScan.isActive) return;
    currentScan.cancelRequested = true;
    if (currentScan.nextTimer) {
      clearTimeout(currentScan.nextTimer);
      currentScan.nextTimer = null;
      const owner = getScanOwnerSocket();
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

  function cancelActiveSend(reasonMessage = 'Pengiriman pesan dibatalkan.') {
    if (!currentSend.isActive) return;
    currentSend.cancelRequested = true;
    const owner = getSendOwnerSocket();
    if (owner) {
      owner.emit('bulk_send_cancelled', { message: reasonMessage });
    }
  }

  async function safeDestroyClient() {
    if (!client) return;
    const instance = client;
    client = null;
    try {
      await instance.destroy();
    } catch (err: unknown) {
      const msg = err instanceof Error ? err.message : String(err);
      console.warn('Peringatan saat menghancurkan klien WhatsApp:', msg);
    }
  }

  async function initializeWhatsAppClient({ forceRestart = false } = {}) {
    if (!waEngine) return;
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

    io.emit('engine_status', {
      engineAvailable: true,
      status: 'initializing',
      message: 'Sedang menyiapkan koneksi WhatsApp dan menunggu QR Code...',
    });

    if (client) {
      await safeDestroyClient();
    }

    const findLocalBrowserExecutable = (): string | undefined => {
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
          // Binary tidak ada di PATH
        }
      }

      return undefined;
    };

    const launchArgs = ['--no-sandbox', '--disable-setuid-sandbox', '--disable-dev-shm-usage'];
    if (process.platform === 'linux') {
      launchArgs.push('--disable-gpu');
    }

    const executablePath = findLocalBrowserExecutable();
    const puppeteerOptions: Record<string, unknown> = {
      headless: true,
      args: launchArgs,
    };
    if (executablePath) {
      puppeteerOptions.executablePath = executablePath;
      console.log(`[OK] Sistem: ${process.platform}/${process.arch} | Browser lokal: ${executablePath}`);
    } else {
      console.log(
        `[INFO] Sistem: ${process.platform}/${process.arch} | Browser sistem tidak ditemukan, menggunakan browser bawaan Puppeteer...`,
      );
    }

    const instance = new waEngine.Client({
      authStrategy: new waEngine.LocalAuth({
        clientId: 'whatsapp-checker',
        dataPath: SESSION_DIR,
      }),
      puppeteer: puppeteerOptions,
    });

    client = instance;

    instance.on('qr', async (rawQr: unknown) => {
      if (client !== instance) return;
      const qr = typeof rawQr === 'string' ? rawQr : String(rawQr ?? '');
      isInitializingClient = false;
      isClientReady = false;
      connectionState = 'qr';
      if (waEngine.qrcodeTerminal) {
        waEngine.qrcodeTerminal.generate(qr, { small: true });
      }
      try {
        latestQrDataUrl = await QRCode.toDataURL(qr, { width: 240, margin: 2 });
        io.emit('qr_code', { qrCodeUrl: latestQrDataUrl });
      } catch (qrErr: unknown) {
        const msg = qrErr instanceof Error ? qrErr.message : String(qrErr);
        console.error('Gagal membuat gambar QR lokal:', msg);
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

    instance.on('auth_failure', async (rawMsg: unknown) => {
      if (client !== instance) return;
      const msg = String(rawMsg || 'Autentikasi gagal');
      console.error('Autentikasi WhatsApp gagal:', msg);
      cancelActiveScan('Autentikasi WhatsApp gagal.');
      cancelActiveSend('Autentikasi WhatsApp gagal.');
      isClientReady = false;
      isInitializingClient = false;
      latestQrDataUrl = null;
      connectionState = 'disconnected';
      io.emit('auth_failure', { message: msg });
      await safeDestroyClient();
      scheduleReconnect(5000);
    });

    instance.on('disconnected', async (rawReason: unknown) => {
      if (client !== instance) return;
      const reason = String(rawReason || 'Terputus');
      console.log('Klien WhatsApp terputus:', reason);
      cancelActiveScan('Koneksi WhatsApp terputus.');
      cancelActiveSend('Koneksi WhatsApp terputus.');
      isClientReady = false;
      isInitializingClient = false;
      latestQrDataUrl = null;
      connectionState = 'disconnected';
      io.emit('whatsapp_disconnected', { reason });
      await safeDestroyClient();
      scheduleReconnect(5000);
    });

    try {
      await instance.initialize();
    } catch (initError: unknown) {
      if (client !== instance) return;
      const msg = initError instanceof Error ? initError.message : String(initError);
      console.error('Gagal menginisialisasi klien WhatsApp:', msg);
      isClientReady = false;
      isInitializingClient = false;
      latestQrDataUrl = null;
      connectionState = 'disconnected';
      io.emit('whatsapp_disconnected', { reason: `Inisialisasi gagal: ${msg}` });
      await safeDestroyClient();
      scheduleReconnect(5000);
    }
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

    try {
      if (typeof client.getNumberId === 'function') {
        const numberId = await client.getNumberId(formattedNumber);
        if (numberId && numberId._serialized) {
          isRegistered = true;
          resolvedJid = numberId._serialized;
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
        } catch {
          debugInfo = 'Terdaftar (foto profil disembunyikan/gagal dimuat)';
        }
      }
    } catch (error: unknown) {
      isRegistered = false;
      isError = true;
      const msg = error instanceof Error ? error.message : String(error);
      debugInfo = msg.includes('Invalid number format')
        ? 'Error: Format nomor tidak valid untuk WhatsApp.'
        : `Error API: ${msg.slice(0, 80)}`;
    }

    return {
      formattedNumber,
      waLinkNumber: formattedNumber,
      isRegistered,
      profilePicUrl,
      debugInfo,
      isError,
    };
  }

  async function runScanStep() {
    if (!currentScan.isActive) return;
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
    const lookup = await lookupWhatsAppNumber(originalNumber);
    const activeOwner = getScanOwnerSocket();
    const total = currentScan.numbers.length;
    const percentage = ((currentScan.index + 1) / total) * 100;

    if (!activeOwner) {
      resetScanState();
      return;
    }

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

    currentScan.index += 1;
    currentScan.nextTimer = setTimeout(() => {
      currentScan.nextTimer = null;
      runScanStep().catch((err: unknown) => {
        const msg = err instanceof Error ? err.message : String(err);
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
    }, 150);
  }

  function emitCurrentStateToSocket(targetSocket: Socket) {
    if (!engineAvailable) {
      targetSocket.emit('engine_status', {
        engineAvailable: false,
        status: 'engine_unavailable',
        message: ENGINE_UNAVAILABLE_MSG,
      });
      return;
    }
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

  app.get('/api/health', (_req, res) => {
    res.json({
      ok: true,
      engineAvailable,
      whatsappReady: isClientReady,
      connectionState,
      onlineClients: onlineClients.size,
      message: engineAvailable ? 'Engine WhatsApp siap dijalankan.' : ENGINE_UNAVAILABLE_MSG,
    });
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

  io.on('connection', (socket) => {
    onlineClients.add(socket.id);
    io.emit('client_count_update', { count: onlineClients.size });

    emitCurrentStateToSocket(socket);

    socket.on('request_new_qr', async () => {
      if (!engineAvailable) {
        emitCurrentStateToSocket(socket);
        return;
      }
      if (isClientReady) {
        socket.emit('whatsapp_ready', { message: 'Klien WhatsApp terhubung dan siap!' });
        return;
      }
      if (connectionState === 'qr' && latestQrDataUrl) {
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

    socket.on('start_bulk_send', async (payload: { numbers?: unknown[]; message?: unknown } = {}) => {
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
        message: `Memulai pengiriman pesan berurutan ke ${total} nomor...`,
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
      const lookup = await lookupWhatsAppNumber(phoneNumber);
      socket.emit('whatsapp_profile_result', {
        isRegistered: lookup.isRegistered,
        profilePicUrl: lookup.profilePicUrl,
        formattedNumber: lookup.waLinkNumber,
        error: lookup.isError ? lookup.debugInfo : null,
      });
    });

    socket.on('logout_whatsapp', async () => {
      if (!engineAvailable) {
        socket.emit('scan_status', { status: 'error', message: ENGINE_UNAVAILABLE_MSG });
        return;
      }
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
      } catch (error: unknown) {
        const msg = error instanceof Error ? error.message : String(error);
        socket.emit('scan_status', { status: 'error', message: `Logout gagal: ${msg}` });
      }
    });

    socket.on('destroy_session_and_clear_cache', async () => {
      if (!engineAvailable) {
        socket.emit('scan_status', { status: 'error', message: ENGINE_UNAVAILABLE_MSG });
        return;
      }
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
      } catch (error: unknown) {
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

  const PORT = Number(process.env.PORT) || 3000;
  server.listen(PORT, '0.0.0.0', () => {
    console.log(`Server berjalan di http://localhost:${PORT}`);
    if (engineAvailable) {
      console.log('Engine whatsapp-web.js terdeteksi! Menginisialisasi WhatsApp Web...');
      initializeWhatsAppClient().catch((err: unknown) => {
        const msg = err instanceof Error ? err.message : String(err);
        console.error('Error inisialisasi awal WhatsApp:', msg);
      });
    } else {
      console.log(
        '[INFO] whatsapp-web.js belum terpasang di folder ini. Untuk mengaktifkan QR & kirim pesan:',
      );
      console.log('  Opsi 1: npm install whatsapp-web.js qrcode-terminal  (lalu npm start)');
      console.log('  Opsi 2: cd fixed-standalone && npm install && npm start');
    }
  });
}

startServer().catch((err) => {
  console.error('Gagal menjalankan server:', err);
  process.exit(1);
});
