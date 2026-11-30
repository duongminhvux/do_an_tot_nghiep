import assert from 'node:assert/strict';
import { test } from 'node:test';
import { mkdtempSync, readFileSync, writeFileSync, rmSync, mkdirSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { resolve, join, dirname, basename } from 'node:path';
import { createEnvironment, setupEnvironment } from '../scripts/setup-env.mjs';
import { detectCompose, legacyDockerfile, compatibilityOverride } from '../scripts/docker-compat.mjs';
function cleanup(dir) {
  assert.equal(dirname(resolve(dir)), resolve(tmpdir()));
  assert.ok(basename(dir).startsWith('vocalearn-'));
  rmSync(dir, { recursive: true });
}

test('supports Compose plugin and standalone v2, rejects legacy v1', () => {
  assert.deepEqual(detectCompose(() => ({ status: 0, stdout: '2.29.2\n' })), { command: 'docker', prefix: ['compose'] });
  assert.equal(detectCompose(() => ({ status: 0, stdout: 'v5.0.0' })).command, 'docker');
  assert.equal(detectCompose((cmd) => cmd === 'docker' ? { status: 1 } : { status: 0, stdout: 'v2.29.2' }).command, 'docker-compose');
  assert.throws(() => detectCompose(() => ({ status: 0, stdout: '1.29.2' })), /Compose v2/);
});

test('generates distinct secrets without changing non-secret settings', () => {
  const template = 'JWT_ACCESS_SECRET=CHANGE_ME\r\nKOKORO_DEVICE=cpu\r\nMAIL_PASSWORD=\r\n';
  const first = createEnvironment(template), second = createEnvironment(template);
  assert.match(first, /JWT_ACCESS_SECRET=[a-f0-9]{48}/);
  assert.ok(first.includes('KOKORO_DEVICE=cpu'));
  assert.ok(first.includes('MAIL_PASSWORD=\r\n'));
  assert.notEqual(first, second);
  assert.ok(!first.includes('CHANGE_ME'));
});

test('initialization never overwrites credentials or an existing env file', () => {
  const dir = mkdtempSync(join(tmpdir(), 'vocalearn-env-'));
  try {
    const template = join(dir, 'example'), file = join(dir, '.env');
    writeFileSync(template, 'TOKEN=CHANGE_ME\n');
    assert.equal(setupEnvironment(file, template), true);
    const original = readFileSync(file, 'utf8');
    assert.equal(setupEnvironment(file, template), false);
    assert.equal(readFileSync(file, 'utf8'), original);
  } finally { cleanup(dir); }
});

test('classic builder keeps install commands and Torch verification intact', () => {
  const source = 'RUN --mount=type=cache,id=x,target=/root/.cache/pip,sharing=locked \\\n    pip install -r requirements.txt && python verify.py\n';
  const result = legacyDockerfile(source);
  assert.ok(!result.includes('--mount'));
  assert.match(result, /RUN pip install -r requirements.txt && python verify.py/);
});

test('project isolation changes all shared local image references and preserves external images', () => {
  const dir = mkdtempSync(join(tmpdir(), 'vocalearn-build-'));
  try {
    mkdirSync(join(dir, 'app')); writeFileSync(join(dir, 'app/Dockerfile'), 'FROM node:24\nRUN --mount=type=cache,target=/x echo install\n');
    const file = compatibilityOverride(dir, { services: {
      api: { image: 'api:local', build: { context: dir, dockerfile: 'app/Dockerfile' } },
      worker: { image: 'api:local' }, postgres: { image: 'postgres:17-alpine' },
    } }, { legacy: true, projectName: 'test-project' });
    const { services } = JSON.parse(readFileSync(file, 'utf8'));
    assert.equal(services.api.image, 'test-project-api:local');
    assert.equal(services.worker.image, services.api.image);
    assert.equal(services.postgres, undefined);
    assert.ok(!readFileSync(resolve(dir, services.api.build.dockerfile), 'utf8').includes('--mount'));
    assert.ok(readFileSync(join(dir, 'app/Dockerfile'), 'utf8').includes('--mount'));
  } finally { cleanup(dir); }
});
