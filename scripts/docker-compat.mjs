import { spawnSync } from 'node:child_process';
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { resolve, relative, sep } from 'node:path';

export function detectCompose(probe = (command, args) => spawnSync(command, args, { encoding: 'utf8', shell: false, timeout: 15000 })) {
  for (const [command, prefix] of [['docker', ['compose']], ['docker-compose', []]]) {
    const result = probe(command, [...prefix, 'version', '--short']);
    const version = /^v?(\d+)\./.exec(result.stdout?.trim() || '');
    if (result.status === 0 && version && Number(version[1]) >= 2) return { command, prefix };
  }
  throw new Error('Docker Compose v2 or newer is required. Install/start Docker Desktop, or install the Compose plugin on Linux.');
}

export function legacyDockerfile(source) {
  // Cache mounts are an optimization; leave the actual install commands intact.
  return source.replace(/--mount=type=cache,[^\s]+[ \t]*(?:\\\r?\n[ \t]*)?/g, '');
}

export function compatibilityOverride(root, config, { legacy = false, projectName } = {}) {
  const directory = resolve(root, '.tmp/docker', projectName || 'default');
  mkdirSync(directory, { recursive: true });
  const services = {};
  for (const [name, service] of Object.entries(config.services)) {
    const patch = {};
    if (legacy && service.build) {
      const file = resolve(directory, `${name}.Dockerfile`);
      const original = resolve(service.build.context, service.build.dockerfile || 'Dockerfile');
      writeFileSync(file, legacyDockerfile(readFileSync(original, 'utf8')));
      patch.build = { dockerfile: relative(root, file).split(sep).join('/') };
    }
    // An isolated project must not overwrite another project's local images.
    if (projectName && service.image?.endsWith(':local')) patch.image = `${projectName}-${service.image}`;
    if (Object.keys(patch).length) services[name] = patch;
  }
  const file = resolve(directory, 'compat.json');
  writeFileSync(file, JSON.stringify({ services }, null, 2));
  return file;
}
