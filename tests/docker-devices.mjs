import assert from 'node:assert/strict';
import { test } from 'node:test';
import { buildPlan } from '../scripts/docker-up.mjs';

test('explicit CPU mode ignores CUDA environment settings and disables optional profiles', () => {
  const plan = buildPlan({ ASR_DEVICE: 'cuda', KOKORO_DEVICE: 'cuda' }, { mode: 'cpu' });
  assert.deepEqual(plan.files, ['docker-compose.yml']);
  assert.deepEqual(plan.gpuServices, []);
  assert.equal(plan.ttsDevice, 'cpu');
  assert.deepEqual(plan.up, ['compose', '-f', 'docker-compose.yml', 'up', '-d', '--build']);
});

test('full mode combines ASR, AI, domain ingress and optional tunnel', () => {
  const plan = buildPlan({ KOKORO_DEVICE: 'cuda' }, { mode: 'full', tunnel: true });
  assert.deepEqual(plan.files, ['docker-compose.yml', 'compose.edge.yml']);
  assert.deepEqual(plan.profiles, ['asr', 'ai', 'tunnel']);
  assert.deepEqual(plan.gpuServices, ['tts-service']);
  assert.equal(plan.ttsDevice, 'cuda');
  assert.throws(() => buildPlan({}, { mode: 'cpu', services: ['asr-service'] }), /ASR and local AI disabled/);
});

test('preserves the selected installation file when adding a GPU override', () => {
  const plan = buildPlan({ ASR_DEVICE: 'cuda' }, { composeFile: 'existing/compose.yml' });
  assert.deepEqual(plan.files, ['existing/compose.yml', 'compose.asr-cuda.yml']);
  assert.deepEqual(buildPlan({ KOKORO_DEVICE: 'cuda' }, { composeFile: 'existing/compose.yml' }).files,
    ['existing/compose.yml', 'compose.tts-cuda.yml']);
});

test('opts only ASR into CUDA and preserves an explicit service selection', () => {
  const plan = buildPlan({ ASR_DEVICE: 'cuda', KOKORO_DEVICE: 'cpu' }, { services: ['asr-service'] });
  assert.deepEqual(plan.files, ['docker-compose.yml', 'compose.asr-cuda.yml']);
  assert.deepEqual(plan.gpuServices, ['asr-service']);
  assert.equal(plan.up.at(-1), 'asr-service');
});

test('opts only TTS into CUDA for the local infra stack', () => {
  const plan = buildPlan({ KOKORO_DEVICE: ' CUDA ' }, { infra: true, cuda: true });
  assert.deepEqual(plan.files, ['compose.infra.yml']);
  assert.deepEqual(plan.gpuServices, ['tts-service']);
  assert.equal(plan.ttsDevice, 'cuda');
});

test('can enable both GPU services and skips the GPU probe for unrelated targets', () => {
  const env = { ASR_DEVICE: 'cuda', KOKORO_DEVICE: 'cuda' };
  assert.deepEqual(buildPlan(env).gpuServices, ['asr-service', 'tts-service']);
  assert.deepEqual(buildPlan(env, { services: ['postgres'] }).gpuServices, []);
  assert.deepEqual(buildPlan(env, { services: ['asr-job-runner'] }).gpuServices, ['asr-service']);
});

test('rejects mistyped device and CPU wheels in a CUDA TTS build', () => {
  assert.throws(() => buildPlan({ ASR_DEVICE: 'cdua' }), /ASR_DEVICE/);
  assert.throws(() => buildPlan({}, { cuda: true }), /root .env/);
  assert.throws(() => buildPlan({ KOKORO_DEVICE: 'cuda', TORCH_CUDA_VARIANT: 'cpu' }), /TORCH_CUDA_VARIANT/);
});
