// Loads server/.env into process.env (no dependency). Real environment variables win.
import { readFileSync } from 'node:fs'
try {
  for (const l of readFileSync(new URL('./.env', import.meta.url), 'utf8').split('\n')) {
    const m = l.match(/^\s*([A-Z_]+)\s*=\s*(.*?)\s*$/)
    if (m && !(m[1] in process.env)) process.env[m[1]] = m[2].replace(/^["']|["']$/g, '')
  }
} catch {}
