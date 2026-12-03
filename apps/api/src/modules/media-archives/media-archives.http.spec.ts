import 'reflect-metadata';
import { ValidationPipe, type INestApplication } from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import { Test } from '@nestjs/testing';
import { createServer, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import request from 'supertest';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { PermissionsGuard } from '../auth/guards/permissions.guard.js';
import { RolesGuard } from '../auth/guards/roles.guard.js';
import { AdminMediaArchivesController, MediaArchiveDownloadController } from './media-archives.module.js';

describe('Media archive HTTP boundary', () => {
  const owner = '10000000-0000-4000-8000-000000000001';
  const job = '10000000-0000-4000-8000-000000000002';
  const base = '/api/admin/media-library/archive';
  const zip = Buffer.from('PK\x03\x04 archive');
  let app: INestApplication;
  let bridge: Server;
  let permissions: string[];

  beforeAll(async () => {
    bridge = createServer(async (req, res) => {
      if (req.headers['x-archive-owner'] !== owner) {
        res.writeHead(404).end();
      } else if (req.url === '/archives/import' || req.url === `/archives/multipart/${job}/0`) {
        const chunks: Buffer[] = [];
        for await (const chunk of req) chunks.push(chunk as Buffer);
        res.writeHead(Buffer.concat(chunks).equals(zip) ? 200 : 400, { 'content-type': 'application/json' })
          .end(JSON.stringify({ id: job, status: 'QUEUED' }));
      } else if (req.url === `/archives/download/${job}`) {
        res.writeHead(200, { 'content-type': 'application/zip', 'content-length': zip.length }).end(zip);
      } else {
        res.writeHead(200, { 'content-type': 'application/json' })
          .end(JSON.stringify({ id: job, status: 'COMPLETED', expiresAt: new Date(Date.now() + 60_000) }));
      }
    });
    await new Promise<void>((resolve) => bridge.listen(0, '127.0.0.1', resolve));
    vi.stubEnv('MEDIA_BRIDGE_URL', `http://127.0.0.1:${(bridge.address() as AddressInfo).port}`);
    vi.stubEnv('MEDIA_INTERNAL_TOKEN', 'test-only-internal-archive-token');
    const reflector = new Reflector();
    const module = await Test.createTestingModule({
      controllers: [AdminMediaArchivesController, MediaArchiveDownloadController],
      providers: [{ provide: RolesGuard, useValue: new RolesGuard(reflector) }],
    }).compile();
    app = module.createNestApplication();
    app.setGlobalPrefix('api');
    app.use((req: { user?: object }, _res: unknown, next: () => void) => {
      req.user = { _id: owner, role: 'ADMIN', status: 'ACTIVE', authVersion: 1, permissions };
      next();
    });
    app.useGlobalGuards(new PermissionsGuard(reflector));
    app.useGlobalPipes(new ValidationPipe({ transform: true, whitelist: true, forbidNonWhitelisted: true }));
    await app.init();
  });

  afterAll(async () => {
    await app.close();
    await new Promise<void>((resolve) => bridge.close(() => resolve()));
    vi.unstubAllEnvs();
  });

  it('requires independent permissions for export, import and the download link', async () => {
    permissions = ['media_library.read'];
    await request(app.getHttpServer()).post(`${base}/export`).send({ scope: 'all' }).expect(403);
    await request(app.getHttpServer()).get(`${base}/export/${job}/download`).expect(403);
    permissions = ['media_archive.export'];
    await request(app.getHttpServer()).post(`${base}/import/${job}/confirm`).expect(403);
  });

  it('proxies raw ZIP uploads and issues a short-lived browser download URL', async () => {
    permissions = ['media_archive.import'];
    await request(app.getHttpServer()).post(`${base}/import`).set('Content-Type', 'application/zip').send(zip).expect(201);
    permissions = ['media_archive.export'];
    const response = await request(app.getHttpServer()).get(`${base}/export/${job}/download`).expect(200);
    expect(response.body.path).toMatch(/^\/media-archives\//);
    const path = `/api${response.body.path}`;
    await request(app.getHttpServer()).get(path.replace(owner, job)).expect(404);
    await request(app.getHttpServer()).get(path.replace(/expiresAt=\d+/, 'expiresAt=1')).expect(404);
    await request(app.getHttpServer()).get(path).expect('Content-Length', String(zip.length))
      .expect('Content-Disposition', /attachment/).expect('Cache-Control', 'private, no-store').expect(200);
  });

  it('bounds each multipart request and requires import permission', async () => {
    const multipart = `${base}/import/multipart`;
    permissions = ['media_archive.export'];
    await request(app.getHttpServer()).post(multipart).send({ size: 80 * 1024 * 1024 }).expect(403);
    permissions = ['media_archive.import'];
    await request(app.getHttpServer()).post(multipart).send({ size: 15 }).expect(400);
    await request(app.getHttpServer()).post(multipart).send({ size: 80 * 1024 * 1024 }).expect(201);
    await request(app.getHttpServer()).put(`${multipart}/${job}/4`).set('Content-Type', 'application/zip').send(zip).expect(400);
    await request(app.getHttpServer()).put(`${multipart}/${job}/0`).set('Content-Type', 'application/zip').send(zip).expect(200);
  });
});
