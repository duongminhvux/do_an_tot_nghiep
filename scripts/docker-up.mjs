import { spawnSync } from 'node:child_process';
import { existsSync, readFileSync, mkdirSync, writeFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { parseEnv } from 'node:util';
import { pathToFileURL } from 'node:url';
import { setupEnvironment } from './setup-env.mjs';
import { detectCompose, compatibilityOverride } from './docker-compat.mjs';

const root = resolve(import.meta.dirname, '..');
const optionalServices = ['asr-service', 'asr-job-api', 'asr-job-runner', 'ollama', 'pdf-ai', 'pdf-ai-worker'];

export function buildPlan(env, { infra = false, cuda = false, ai = false, mode, domain = false, tunnel = false, services = [], composeFile } = {}) {
  if (mode !== undefined && !['cpu', 'full'].includes(mode)) throw new Error('--mode must be cpu or full');
  if (infra && (mode || domain || tunnel)) throw new Error('--mode, --domain and --tunnel require the application stack');
  if (mode === 'cpu' && (cuda || ai || services.some(service => optionalServices.includes(service)))) {
    throw new Error('CPU mode starts TTS on CPU with ASR and local AI disabled. Use --mode full for those services.');
  }
  const files = [composeFile || (infra ? 'compose.infra.yml' : 'docker-compose.yml')];
  const nativeTts = ['docker-compose.yml', 'compose.infra.yml']
    .some(file => resolve(root, file) === resolve(root, files[0]));
  const profiles = [];
  if (!infra && mode !== 'cpu') profiles.push('asr');
  if (mode === 'full' || ai) profiles.push('ai');
  if (domain || tunnel) files.push('compose.edge.yml');
  if (tunnel) profiles.push('tunnel');
  const gpuServices = [];
  let hasCudaDevice = false;
  let ttsDevice = 'cpu';
  for (const [service, key, override] of [
    ['asr-service', 'ASR_DEVICE', 'compose.asr-cuda.yml'],
    ['tts-service', 'KOKORO_DEVICE', 'compose.tts-cuda.yml'],
  ]) {
    const device = mode === 'cpu' ? 'cpu' : (env[key] || 'cpu').trim().toLowerCase();
    if (!['cpu', 'cuda'].includes(device)) throw new Error(`${key} must be cpu or cuda`);
    if (key === 'KOKORO_DEVICE') ttsDevice = device;
    if (device === 'cuda') {
      hasCudaDevice = true;
      if (key !== 'KOKORO_DEVICE' || !nativeTts) files.push(override);
      if (!services.length || services.includes(service) || (service === 'asr-service' && services.includes('asr-job-runner'))) {
        gpuServices.push(service);
      }
    }
  }
  if (cuda && !hasCudaDevice) {
    throw new Error('Set ASR_DEVICE=cuda and/or KOKORO_DEVICE=cuda in root .env first');
  }
  if (gpuServices.includes('tts-service') && !/^cu\d{3}$/.test(env.TORCH_CUDA_VARIANT || 'cu126')) {
    throw new Error('TORCH_CUDA_VARIANT must use a CUDA wheel variant, for example cu126');
  }
  const compose = ['compose', ...profiles.flatMap(profile => ['--profile', profile]), ...files.flatMap(file => ['-f', file])];
  return { files, profiles, gpuServices, ttsDevice, compose, up: [...compose, 'up', '-d', '--build', ...services] };
}

export function main(args = process.argv.slice(2)) {
  if (args.includes('--help')) {
    console.log(`Usage: node scripts/docker-up.mjs [options] [service...]
  --init             Create a private env file with random secrets if missing
  --check            Validate Docker/Compose without building or starting
  --bootstrap-admin  Explicitly create/reuse the configured admin and grant the first SUPER_ADMIN
  --mode cpu|full    CPU with TTS only, or full application with ASR and local AI
  --domain           Enable the Nginx host-based ingress in either application mode
  --tunnel           Enable domain ingress and Cloudflare Tunnel
  --pull-models      Pull configured Ollama models after starting the full stack
  --env-file PATH    Use a separate env file (default: .env)
  --project-name ID  Isolate containers, volumes and shared local images
  --compose-file PATH Use an existing installation's Compose configuration
  --no-build         Start using existing images without rebuilding
  --ai               Include local Ollama/PDF services (model download is separate)
  --cuda             Require CUDA configuration from the env file
  --infra            Infrastructure only, for running Node on the host
  --legacy-builder   Use generated Dockerfiles without BuildKit cache mounts
  --dry-run          Print the plan only`);
    return;
  }
  const values = {};
  const valueFlags = ['--env-file', '--project-name', '--compose-file', '--mode'];
  args = args.filter((arg, index) => {
    if (valueFlags.includes(args[index - 1])) return false;
    if (valueFlags.includes(arg)) {
      const value = args[index + 1];
      if (!value || value.startsWith('--')) throw new Error(`Missing value for ${arg}`);
      values[arg] = value;
      return false;
    }
    return true;
  });
  const flags = new Set(args.filter(arg => arg.startsWith('--')));
  for (const flag of flags) {
    if (!['--infra', '--cuda', '--dry-run', '--check', '--init', '--bootstrap-admin', '--ai', '--legacy-builder', '--no-build', '--domain', '--tunnel', '--pull-models'].includes(flag)) throw new Error(`Unknown option ${flag}`);
  }
  const services = args.filter(arg => !arg.startsWith('--'));
  if (services.some(service => !/^[a-z][a-z0-9-]*$/.test(service))) throw new Error('Invalid service name');
  const projectName = values['--project-name'];
  if (projectName && !/^[a-z0-9][a-z0-9_-]*$/.test(projectName)) throw new Error('Invalid project name');
  if (flags.has('--infra') && flags.has('--bootstrap-admin')) throw new Error('--bootstrap-admin requires the full application');
  if (services.length && flags.has('--bootstrap-admin')) throw new Error('--bootstrap-admin requires starting the full application, without a service selection');
  const envFile = resolve(root, values['--env-file'] || '.env');
  if (flags.has('--init') && setupEnvironment(envFile, resolve(root, '.env.example'))) console.log(`[docker-up] Created ${envFile} with random secrets; keep this file private.`);
  if (!existsSync(envFile)) throw new Error('Missing env file. Run with --init to generate unique local secrets. Existing env files are never overwritten.');
  // Shell values override .env, matching Docker Compose. Never log secrets from either source.
  const settings = { ...parseEnv(readFileSync(envFile, 'utf8')), ...process.env };
  const installationFile = resolve(root, '.local/docker-installation.json');
  const rememberInstallation = !projectName && !values['--env-file'] && !flags.has('--infra');
  let composeFile = values['--compose-file'];
  if (!composeFile && rememberInstallation && existsSync(installationFile)) {
    composeFile = JSON.parse(readFileSync(installationFile, 'utf8')).composeFile;
    if (typeof composeFile !== 'string' || !existsSync(resolve(root, composeFile)))
      throw new Error('Saved installation configuration is missing. Select the correct --compose-file explicitly.');
    console.log(`[docker-up] Reusing installation configuration: ${composeFile}`);
  }
  const mode = values['--mode'];
  const plan = buildPlan(settings, {
    infra: flags.has('--infra'), cuda: flags.has('--cuda'), ai: flags.has('--ai'),
    mode, domain: flags.has('--domain'), tunnel: flags.has('--tunnel'), services, composeFile,
  });
  if (flags.has('--pull-models') && (!plan.profiles.includes('ai') || services.length)) {
    throw new Error('--pull-models requires the full stack with AI enabled and no service selection');
  }
  const required = new Set(plan.files.flatMap(file => [...readFileSync(resolve(root, file), 'utf8')
    .matchAll(/\$\{([A-Z0-9_]+):\?/g)].map(match => match[1])));
  if (flags.has('--bootstrap-admin')) required.add('DEFAULT_ADMIN_PASSWORD');
  if (flags.has('--tunnel')) required.add('CLOUDFLARE_TUNNEL_TOKEN');
  const invalid = [...required].filter(key => !settings[key] || settings[key].startsWith('CHANGE_'));
  if (invalid.length) throw new Error(`Configure real values for: ${invalid.join(', ')}. --init generates secrets only for a missing env file; it never overwrites an existing file.`);
  console.log(`[docker-up] CUDA services: ${plan.gpuServices.join(', ') || 'none (CPU)'}`);
  const displayedPlan = flags.has('--no-build') ? plan.up.map(arg => arg === '--build' ? '--no-build' : arg) : plan.up;
  console.log(`[docker-up] Plan: ${displayedPlan.join(' ')}`);
  if (flags.has('--dry-run')) return;
  const composeTool = detectCompose();
  const dockerEnv = { ...process.env, KOKORO_DEVICE: plan.ttsDevice };
  // Explicit modes must not inherit unrelated profiles from the shell or .env.
  if (mode) dockerEnv.COMPOSE_PROFILES = '';
  const run = (command, capture = false, executable = 'docker') => {
    // Compose must expand its own .env references; do not copy raw .env into the shell.
    const result = spawnSync(executable, command, { cwd: root, env: dockerEnv, ...(capture ? { encoding: 'utf8', maxBuffer: 16 * 1024 * 1024, timeout: 30000 } : { stdio: 'inherit' }), shell: false });
    if (result.error) throw result.error;
    if (result.status !== 0) throw new Error(`${executable} failed (exit ${result.status}). ${capture ? (result.stderr || '').trim() : 'Check Docker Desktop, free ports, disk space and the preceding output.'}`);
    return result.stdout;
  };
  if (run(['info', '--format', '{{.OSType}}'], true).trim() !== 'linux')
    throw new Error('Use Linux containers in Docker Desktop; Windows container mode cannot run these images.');
  const compose = [...composeTool.prefix, '--project-directory', root, '--env-file', envFile,
    ...(projectName ? ['--project-name', projectName] : []),
    ...plan.profiles.flatMap(profile => ['--profile', profile]), ...plan.files.flatMap(file => ['-f', file])];
  const config = JSON.parse(run([...compose, 'config', '--format', 'json'], true, composeTool.command));
  if (mode === 'cpu' && optionalServices.some(service => config.services[service])) {
    throw new Error('Selected Compose file has ASR or local AI outside its optional profiles.');
  }
  const expectedHost = config.services['content-service']?.environment?.PGHOST;
  if (expectedHost && config.name) {
    const existing = spawnSync('docker', ['inspect', '--format', '{{json .Config.Env}}', `${config.name}-content-service-1`], { encoding: 'utf8', timeout: 5000, shell: false });
    if (existing.status === 0) {
      const currentHost = JSON.parse(existing.stdout).find(item => item.startsWith('PGHOST='))?.slice(7);
      if (currentHost && currentHost !== expectedHost && !composeFile)
        throw new Error(`Existing installation uses PostgreSQL host ${currentHost}, but this Compose file targets ${expectedHost}. Use --compose-file with the existing installation configuration to preserve its database.`);
    }
  }
  const buildx = spawnSync('docker', ['buildx', 'version'], { encoding: 'utf8', shell: false });
  // Standalone Compose can bundle the Buildx library even when `docker buildx`
  // is not registered as a CLI plugin (e.g. Docker Desktop 4.34).
  const builderHelp = spawnSync(composeTool.command, [...composeTool.prefix, 'build', '--help'], { encoding: 'utf8', shell: false, timeout: 15000 });
  const integratedBuilder = builderHelp.status === 0 && /--builder\b/.test(builderHelp.stdout);
  const legacy = flags.has('--legacy-builder') || process.env.DOCKER_BUILDKIT === '0' || (buildx.status !== 0 && !integratedBuilder);
  if (legacy) {
    dockerEnv.DOCKER_BUILDKIT = '0';
    dockerEnv.COMPOSE_DOCKER_CLI_BUILD = '0';
    console.log('[docker-up] Using classic builder compatibility (Buildx not available or --legacy-builder). Original BuildKit cache Dockerfiles are preserved.');
  } else dockerEnv.DOCKER_BUILDKIT = '1';
  if (legacy || projectName) compose.push('-f', compatibilityOverride(root, config, { legacy, projectName }));
  run([...compose, 'config', '--quiet'], false, composeTool.command);
  if (plan.gpuServices.length) {
    // Probe the Docker GPU boundary before downloading CUDA/Torch packages.
    // This small Python base is also used by the CPU/TTS Dockerfiles and stays cached.
    try {
      run(['run', '--rm', '--gpus', 'all', '-e', 'NVIDIA_DRIVER_CAPABILITIES=compute,utility',
        '--entrypoint', 'nvidia-smi', 'python:3.11-slim-bookworm',
        '--query-gpu=name,driver_version', '--format=csv,noheader']);
    } catch (error) {
      throw new Error('Docker cannot access NVIDIA GPUs. Check the NVIDIA driver and Docker GPU support before building CUDA images.', { cause: error });
    }
  }
  if (flags.has('--check')) { console.log('[docker-up] Docker and Compose configuration OK. No containers changed.'); return; }
  // Build first, then start: image-only worker services need the shared API image
  // on a new machine. Limit concurrent builds on machines with less RAM.
  dockerEnv.COMPOSE_PARALLEL_LIMIT = dockerEnv.COMPOSE_PARALLEL_LIMIT || '1';
  if (!flags.has('--no-build')) run([...compose, 'build', ...services], false, composeTool.command);
  if (mode === 'cpu' && !services.length) {
    const allProfiles = [...compose, '--profile', 'asr', '--profile', 'ai'];
    const defined = new Set(run([...allProfiles, 'config', '--services'], true, composeTool.command).trim().split(/\r?\n/));
    const stop = optionalServices.filter(service => defined.has(service));
    if (stop.length) run([...allProfiles, 'stop', ...stop], false, composeTool.command);
  }
  run([...compose, 'up', '-d', '--no-build', '--wait', '--wait-timeout', '600', ...services], false, composeTool.command);
  if (plan.gpuServices.includes('tts-service')) {
    const probe = [
      'import json, urllib.request',
      'with urllib.request.urlopen("http://127.0.0.1:8001/health", timeout=5) as response:',
      '    health = json.load(response)',
      'if not (health.get("ready") and health.get("device") == "cuda" and health.get("cudaAvailable")):',
      '    raise SystemExit("Kokoro is not ready on CUDA. Check the tts-service logs.")',
      'print("[docker-up] TTS ready on CUDA: " + (health.get("gpuName") or "NVIDIA GPU"))',
    ].join('\n');
    run([...compose, 'exec', '-T', 'tts-service', 'python', '-c', probe], false, composeTool.command);
  }
  if (flags.has('--pull-models')) {
    const pdf = config.services['pdf-ai']?.environment;
    const captions = config.services['youtube-captions']?.environment;
    const models = new Set([pdf?.OLLAMA_MODEL, pdf?.PDF_AI_VISION_MODEL, captions?.CAPTION_SENTENCE_MODEL].filter(Boolean));
    for (const model of models) run([...compose, 'exec', '-T', 'ollama', 'ollama', 'pull', model], false, composeTool.command);
  }
  if (flags.has('--bootstrap-admin')) run([...compose, 'run', '--rm', '--no-deps', 'admin-seed', 'node', 'scripts/bootstrap-local-admin.mjs', '--apply'], false, composeTool.command);
  if (rememberInstallation) {
    mkdirSync(resolve(root, '.local'), { recursive: true });
    writeFileSync(installationFile, JSON.stringify({ composeFile: plan.files[0] }, null, 2) + '\n', { mode: 0o600 });
  }
  console.log(`[docker-up] Ready. Learner: ${settings.FRONTEND_URL || 'http://localhost:3000'} | Admin: ${settings.ADMIN_URL || 'http://localhost:3001'}`);
}

if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) {
  try { main(); } catch (error) {
    console.error(`[docker-up] ${error.message}`);
    process.exitCode = 1;
  }
}
