import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { resolve } from 'node:path';
import { test } from 'node:test';
import { detectCompose } from '../scripts/docker-compat.mjs';
import { buildPlan } from '../scripts/docker-up.mjs';

const root = resolve(import.meta.dirname, '..');
const compose = detectCompose();
for (const base of ['docker-compose.yml', 'compose.infra.yml']) {
  for (const [name, overrides, cudaServices] of [
    ['CPU devices', [], []],
    ['ASR CUDA', ['compose.asr-cuda.yml'], ['asr-service']],
    ['TTS CUDA from the environment', [], ['tts-service']],
    ['both CUDA', ['compose.asr-cuda.yml'], ['asr-service', 'tts-service']],
  ]) {
    test(`${base}: ${name}`, () => {
      const result = spawnSync(compose.command, [...compose.prefix, '--profile', 'asr', ...[base, ...overrides].flatMap(file => ['-f', file]), 'config', '--format', 'json'], {
        cwd: root,
        env: { ...process.env, COMPOSE_PROFILES: '', ASR_DEVICE: 'cuda', KOKORO_DEVICE: cudaServices.includes('tts-service') ? 'cuda' : 'cpu', ASR_COMPUTE_TYPE: 'float16', TORCH_CUDA_VARIANT: 'cu126' },
        encoding: 'utf8',
      });
      // Do not print the resolved Compose document: it contains application secrets.
      assert.equal(result.status, 0, result.stderr);
      const { services } = JSON.parse(result.stdout);
      if (base === 'docker-compose.yml') {
        assert.equal((services.postgres.ports || []).length, 0, 'Full Docker mode must not collide with a host PostgreSQL on 5432');
      }
      for (const [service, variable] of [['asr-service', 'ASR_DEVICE'], ['tts-service', 'KOKORO_DEVICE']]) {
        const cuda = cudaServices.includes(service);
        assert.equal(services[service].environment[variable], cuda ? 'cuda' : 'cpu');
        const devices = services[service].deploy?.resources?.reservations?.devices || [];
        assert.equal(devices.length, cuda ? 1 : 0);
        assert.match(services[service].image, cuda ? /:cuda(?:-|$)/ : /:cpu$/);
        if (cuda) assert.deepEqual(devices[0].capabilities, ['gpu']);
      }
      assert.equal(services['asr-service'].build.dockerfile, cudaServices.includes('asr-service') ? 'services/asr-service/Dockerfile.gpu' : 'services/asr-service/Dockerfile');
      assert.equal(services['asr-service'].environment.ASR_COMPUTE_TYPE, cudaServices.includes('asr-service') ? 'float16' : 'int8');
      assert.equal(services['tts-service'].build.args.TORCH_VARIANT, cudaServices.includes('tts-service') ? 'cu126' : 'cpu');
    });
  }
}

for (const mode of ['cpu', 'full']) {
  test(`${mode} mode supports domain ingress and keeps Redis and RabbitMQ`, () => {
    const plan = buildPlan({ KOKORO_DEVICE: 'cuda', ASR_DEVICE: 'cuda' }, { mode, domain: true });
    const result = spawnSync(compose.command, [...compose.prefix, ...plan.compose.slice(1), 'config', '--format', 'json'], {
      cwd: root, env: { ...process.env, COMPOSE_PROFILES: '', KOKORO_DEVICE: plan.ttsDevice, TORCH_CUDA_VARIANT: 'cu126' }, encoding: 'utf8',
    });
    assert.equal(result.status, 0, result.stderr);
    const { services } = JSON.parse(result.stdout);
    for (const service of ['redis', 'rabbitmq', 'edge', 'gateway', 'web', 'admin-web', 'tts-service']) {
      assert.ok(services[service], `${service} must be enabled`);
    }
    for (const service of ['asr-service', 'asr-job-api', 'asr-job-runner', 'ollama', 'pdf-ai', 'pdf-ai-worker']) {
      assert.equal(Boolean(services[service]), mode === 'full', service);
    }
    assert.equal(services['tts-service'].environment.KOKORO_DEVICE, mode === 'cpu' ? 'cpu' : 'cuda');
    assert.equal(Boolean(services.cloudflared), false);
  });
}
