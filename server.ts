import express from 'express';
import http from 'http';
import cors from 'cors';
import fs from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';
import { Server } from 'socket.io';
import { createServer as createViteServer } from 'vite';
import { cleanAndFormatNumber } from './src/data/phoneData';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const STANDALONE_DIR = path.resolve(__dirname, 'fixed-standalone');
const ALLOWED_FILES: Record<string, { filename: string; contentType: string }> = {
  'server.js': { filename: 'server.js', contentType: 'application/javascript; charset=utf-8' },
  'index.html': { filename: 'index.html', contentType: 'text/html; charset=utf-8' },
  'package.json': { filename: 'package.json', contentType: 'application/json; charset=utf-8' },
};

const ENGINE_UNAVAILABLE_MSG =
  'Engine whatsapp-web.js (Chromium) tidak terpasang di lingkungan pratinjau cloud ini. Unduh paket file perbaikan di menu "Kode & Perbaikan Bug", jalankan `npm install && npm start` di komputer Anda, lalu arahkan URL Server ke server lokal tersebut.';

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

  app.get('/api/health', (_req, res) => {
    res.json({
      ok: true,
      engineAvailable: false,
      whatsappReady: false,
      onlineClients: onlineClients.size,
      message: ENGINE_UNAVAILABLE_MSG,
    });
  });

  app.get('/get-qr', (_req, res) => {
    res.json({
      status: 'engine_unavailable',
      engineAvailable: false,
      qrCodeUrl: null,
      message: ENGINE_UNAVAILABLE_MSG,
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
    const entry = ALLOWED_FILES[req.params.name];
    if (!entry) {
      res.status(404).json({ error: 'File tidak ditemukan.' });
      return;
    }
    const resolved = path.resolve(STANDALONE_DIR, entry.filename);
    if (!resolved.startsWith(STANDALONE_DIR + path.sep) || !fs.existsSync(resolved)) {
      res.status(404).json({ error: 'File perbaikan belum tersedia di server.' });
      return;
    }
    const asDownload = req.query.download === '1';
    if (asDownload) {
      res.setHeader('Content-Disposition', `attachment; filename="${entry.filename}"`);
    }
    res.setHeader('Content-Type', entry.contentType);
    res.sendFile(resolved);
  });

  io.on('connection', (socket) => {
    onlineClients.add(socket.id);
    io.emit('client_count_update', { count: onlineClients.size });

    socket.emit('engine_status', {
      engineAvailable: false,
      status: 'engine_unavailable',
      message: ENGINE_UNAVAILABLE_MSG,
    });

    socket.on('request_new_qr', () => {
      socket.emit('engine_status', {
        engineAvailable: false,
        status: 'engine_unavailable',
        message: ENGINE_UNAVAILABLE_MSG,
      });
    });

    socket.on('start_instant_scan', () => {
      socket.emit('scan_error', {
        type: 'instant',
        message: ENGINE_UNAVAILABLE_MSG,
      });
    });

    socket.on('start_bulk_send', () => {
      socket.emit('bulk_send_error', {
        message: ENGINE_UNAVAILABLE_MSG,
      });
    });

    socket.on('cancel_bulk_send', () => {
      socket.emit('bulk_send_cancelled', {
        message: 'Tidak ada proses kirim pesan aktif.',
      });
    });

    socket.on('search_whatsapp_profile', () => {
      socket.emit('whatsapp_profile_result', {
        isRegistered: false,
        profilePicUrl: null,
        error: ENGINE_UNAVAILABLE_MSG,
      });
    });

    socket.on('logout_whatsapp', () => {
      socket.emit('scan_status', {
        status: 'error',
        message: ENGINE_UNAVAILABLE_MSG,
      });
    });

    socket.on('destroy_session_and_clear_cache', () => {
      socket.emit('scan_status', {
        status: 'error',
        message: ENGINE_UNAVAILABLE_MSG,
      });
    });

    socket.on('clear_cache', () => {
      socket.emit('scan_status', {
        status: 'error',
        message: ENGINE_UNAVAILABLE_MSG,
      });
    });

    socket.on('disconnect', () => {
      onlineClients.delete(socket.id);
      io.emit('client_count_update', { count: onlineClients.size });
    });
  });

  if (process.env.NODE_ENV !== 'production') {
    const vite = await createViteServer({
      server: {
        middlewareMode: true,
        hmr: false,
        ws: false,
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
  });
}

startServer().catch((err) => {
  console.error('Gagal menjalankan server:', err);
  process.exit(1);
});
