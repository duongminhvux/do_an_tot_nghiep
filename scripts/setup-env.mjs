import { randomBytes } from 'node:crypto';
import { readFileSync, writeFileSync, existsSync } from 'node:fs';
import { resolve } from 'node:path';
import { pathToFileURL } from 'node:url';

export function createEnvironment(template) {
  return template.replace(/^(\w+)=(CHANGE[^\r\n]*)$/gm, (_, key) =>
    `${key}=${randomBytes(key === 'S3_ACCESS_KEY' ? 12 : 24).toString('hex')}`);
}

export function setupEnvironment(file, templateFile) {
  if (existsSync(file)) return false;
  writeFileSync(file, createEnvironment(readFileSync(templateFile, 'utf8')), { flag: 'wx', mode: 0o600 });
  return true;
}

if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) {
  const root = resolve(import.meta.dirname, '..');
  try {
    const created = setupEnvironment(resolve(root, '.env'), resolve(root, '.env.example'));
    console.log(created ? '[setup] Created .env with unique random secrets. Admin password: DEFAULT_ADMIN_PASSWORD in .env.' : '[setup] Existing .env preserved.');
  } catch (error) { console.error('[setup]', error.message); process.exitCode = 1; }
}
