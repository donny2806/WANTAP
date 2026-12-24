#!/usr/bin/env node
import fs from 'fs';
import os from 'os';
import path from 'path';
import { execFileSync, spawnSync } from 'child_process';
import { createRequire } from 'module';
import { fileURLToPath } from 'url';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const ROOT_DIR = path.resolve(__dirname, '..');
const STANDALONE_DIR = path.resolve(ROOT_DIR, 'fixed-standalone');
const isWindows = process.platform === 'win32';
const npmCmd = isWindows ? 'npm.cmd' : 'npm';
const npxCmd = isWindows ? 'npx.cmd' : 'npx';

function findSystemBrowser() {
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

  const found = candidates.find((p) => Boolean(p) && fs.existsSync(p));
  if (found) return found;

  const lookupCmd = isWindows ? 'where' : 'which';
  const binaries = isWindows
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
      if (firstLine && fs.existsSync(firstLine)) return firstLine;
    } catch {
      // Binary tidak tersedia di PATH
    }
  }

  return null;
}

function canResolveModule(moduleName) {
  const roots = [path.join(ROOT_DIR, 'package.json'), path.join(STANDALONE_DIR, 'package.json')];
  for (const pkgPath of roots) {
    if (!fs.existsSync(pkgPath)) continue;
    try {
      const req = createRequire(pkgPath);
      req.resolve(moduleName);
      return true;
    } catch {
      // Lanjut cek root berikutnya
    }
  }
  return false;
}

function runCommand(cmd, args, label) {
  console.log(`\n> ${label}`);
  const result = spawnSync(cmd, args, {
    cwd: ROOT_DIR,
    stdio: 'inherit',
    shell: isWindows,
  });
  if (result.status !== 0) {
    console.error(`[ERROR] Gagal menjalankan: ${label} (exit code ${result.status ?? 'unknown'})`);
    process.exit(result.status || 1);
  }
}

function main() {
  const osLabel =
    process.platform === 'win32'
      ? 'Windows'
      : process.platform === 'darwin'
        ? 'macOS'
        : process.platform === 'linux'
          ? 'Linux'
          : process.platform;

  console.log('=== Setup Otomatis Lintas-OS (Alat WhatsApp) ===');
  console.log(`Sistem terdeteksi : ${osLabel} (${process.platform}/${process.arch})`);
  console.log(`Node.js           : ${process.version}`);

  if (!fs.existsSync(path.join(ROOT_DIR, 'node_modules'))) {
    console.log('\n> Memasang dependensi proyek utama (npm install)');
    const baseInstall = spawnSync(npmCmd, ['install'], {
      cwd: ROOT_DIR,
      stdio: 'inherit',
      shell: isWindows,
    });
    if (baseInstall.status !== 0) {
      console.log('[AUTO-FIX] Mencoba ulang dengan --legacy-peer-deps...');
      runCommand(npmCmd, ['install', '--legacy-peer-deps'], 'Memasang dependensi proyek utama (npm install --legacy-peer-deps)');
    }
  }

  const browserPath = findSystemBrowser();
  if (browserPath) {
    console.log(`[OK] Browser sistem terdeteksi: ${browserPath}`);
  } else {
    console.log('[INFO] Chrome/Edge/Brave/Chromium sistem belum ditemukan.');
  }

  const missingEnginePackages = [];
  if (!canResolveModule('whatsapp-web.js')) missingEnginePackages.push('whatsapp-web.js');
  if (!canResolveModule('qrcode-terminal')) missingEnginePackages.push('qrcode-terminal');

  if (missingEnginePackages.length > 0) {
    const env = { ...process.env };
    if (browserPath) {
      env.PUPPETEER_SKIP_DOWNLOAD = 'true';
    }
    console.log(`\n> Memasang modul WhatsApp lokal ke optionalDependencies (agar tidak terhapus saat npm update): ${missingEnginePackages.join(', ')}`);
    let installResult = spawnSync(
      npmCmd,
      ['install', '--save-optional', ...missingEnginePackages],
      {
        cwd: ROOT_DIR,
        stdio: 'inherit',
        shell: isWindows,
        env,
      },
    );
    if (installResult.status !== 0) {
      console.log('[AUTO-FIX] Terjadi konflik peer dependency. Mencoba ulang dengan --legacy-peer-deps...');
      installResult = spawnSync(
        npmCmd,
        ['install', '--save-optional', '--legacy-peer-deps', ...missingEnginePackages],
        {
          cwd: ROOT_DIR,
          stdio: 'inherit',
          shell: isWindows,
          env,
        },
      );
    }
    if (installResult.status !== 0) {
      console.error('[ERROR] Gagal memasang modul WhatsApp lokal.');
      process.exit(installResult.status || 1);
    }
  } else {
    try {
      const rootPkgPath = path.join(ROOT_DIR, 'package.json');
      const rootPkg = JSON.parse(fs.readFileSync(rootPkgPath, 'utf8'));
      const optDeps = { ...(rootPkg.optionalDependencies || {}) };
      const deps = rootPkg.dependencies || {};
      const devDeps = rootPkg.devDependencies || {};
      let changed = false;
      for (const pkgName of ['whatsapp-web.js', 'qrcode-terminal']) {
        if (deps[pkgName] || devDeps[pkgName] || optDeps[pkgName]) continue;
        const pJson = path.join(ROOT_DIR, 'node_modules', pkgName, 'package.json');
        if (!fs.existsSync(pJson)) continue;
        const info = JSON.parse(fs.readFileSync(pJson, 'utf8'));
        if (info && typeof info.version === 'string' && /^[0-9]+\.[0-9]+\.[0-9]+/.test(info.version)) {
          optDeps[pkgName] = `^${info.version}`;
          changed = true;
        }
      }
      if (changed) {
        rootPkg.optionalDependencies = optDeps;
        fs.writeFileSync(rootPkgPath, `${JSON.stringify(rootPkg, null, 2)}\n`, 'utf8');
        console.log('[PROTEKSI] Modul whatsapp-web.js & qrcode-terminal dikunci di optionalDependencies agar aman saat npm update.');
      }
    } catch {
      // ignore
    }
    console.log('[OK] Modul whatsapp-web.js dan qrcode-terminal sudah tersedia.');
  }

  if (!browserPath) {
    runCommand(
      npxCmd,
      ['puppeteer', 'browsers', 'install', 'chrome'],
      'Mengunduh browser Chrome bawaan Puppeteer (karena browser sistem tidak ditemukan)',
    );
  }

  runCommand(npmCmd, ['run', 'build'], 'Mengompilasi frontend & server.js untuk OS ini (npm run build)');

  console.log('\n=== Setup Selesai ===');
  console.log('Jalankan perintah berikut untuk memulai server:');
  console.log('  npm start');
  console.log('Lalu buka http://localhost:3000 di browser Anda.');
  if (process.platform === 'linux') {
    console.log(
      'Catatan Linux: Jika Chromium gagal dibuka karena library sistem kurang, pasang dependensi GTK/NSS distro Anda (misalnya libnss3 libgbm1 libasound2t64 atau libasound2).',
    );
  }
}

main();
