#!/usr/bin/env node
import { spawn } from 'node:child_process';

const targetUrl = process.argv[2] || 'http://localhost:3000';
const mode = process.argv[3] || 'wait';

async function isServerReady(url) {
  let healthUrl = url;
  try {
    const parsed = new URL(url);
    healthUrl = `${parsed.origin}/api/health`;
  } catch {
    healthUrl = url;
  }

  for (const probeUrl of [healthUrl, url]) {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 1200);
    try {
      const res = await fetch(probeUrl, { method: 'GET', signal: controller.signal });
      clearTimeout(timer);
      if (res.status >= 200 && res.status < 500) {
        return true;
      }
    } catch {
      clearTimeout(timer);
    }
  }
  return false;
}

function openInDefaultBrowser(url) {
  const platform = process.platform;
  try {
    if (platform === 'win32') {
      const child = spawn('cmd', ['/c', 'start', '', url], {
        detached: true,
        stdio: 'ignore',
        windowsHide: true,
      });
      child.unref();
      return true;
    }
    if (platform === 'darwin') {
      const child = spawn('open', [url], {
        detached: true,
        stdio: 'ignore',
      });
      child.unref();
      return true;
    }
    const child = spawn('xdg-open', [url], {
      detached: true,
      stdio: 'ignore',
    });
    child.unref();
    return true;
  } catch {
    return false;
  }
}

async function main() {
  if (mode === '--check-only') {
    const ready = await isServerReady(targetUrl);
    if (ready) {
      openInDefaultBrowser(targetUrl);
      process.exit(0);
    }
    process.exit(1);
  }

  const maxWaitMs = 90000;
  const startedAt = Date.now();
  while (Date.now() - startedAt < maxWaitMs) {
    if (await isServerReady(targetUrl)) {
      openInDefaultBrowser(targetUrl);
      process.exit(0);
    }
    await new Promise((resolve) => setTimeout(resolve, 600));
  }
  process.exit(0);
}

main();
