import {
  BadGatewayException, BadRequestException, Body, Controller, Get, Header, HttpException, Module,
  NotFoundException, Param, ParseIntPipe, ParseUUIDPipe, Post, Put, Query, Req, Res, ServiceUnavailableException,
} from '@nestjs/common';
import { ArrayMaxSize, IsArray, IsBoolean, IsIn, IsInt, IsOptional, IsString, Max, MaxLength, Min } from 'class-validator';
import type { Request, Response } from 'express';
import { createHmac, timingSafeEqual } from 'node:crypto';
import { Readable } from 'node:stream';
import { pipeline } from 'node:stream/promises';
import { AdminController } from '../auth/decorators/admin-controller.decorator.js';
import { Public } from '../auth/decorators/public.decorator.js';
import { RequirePermissions } from '../auth/decorators/require-permissions.decorator.js';

const EXPORT = 'media_archive.export';
const IMPORT = 'media_archive.import';
const PART_LIMIT = 64 * 1024 * 1024;
const ZIP_LIMIT = 256 * 1024 * 1024;
const LINK_TTL_SECONDS = 300;
type AdminRequest = Request & { user: { _id: string; username?: string; email?: string } };

class ExportArchiveDto {
  @IsIn(['all', 'filter', 'selected', 'type', 'prefix'])
  scope!: string;

  @IsOptional() @IsArray() @ArrayMaxSize(4000) @IsString({ each: true }) @MaxLength(1024, { each: true })
  keys?: string[];

  @IsOptional() @IsIn(['image', 'audio', 'video', 'document', 'other'])
  type?: string;

  @IsOptional() @IsString() @MaxLength(1024)
  prefix?: string;

  @IsOptional() @IsBoolean()
  includeMetadata?: boolean;
}

class MultipartArchiveDto {
  @IsInt() @Min(PART_LIMIT + 1) @Max(ZIP_LIMIT)
  size!: number;
}

function secret() {
  const token = process.env.MEDIA_INTERNAL_TOKEN;
  if (!token) throw new ServiceUnavailableException('Media archives are unavailable');
  return token;
}

function signature(id: string, owner: string, expiry: number) {
  return createHmac('sha256', secret()).update(`media-archive-download:v1:${id}:${owner}:${expiry}`).digest('base64url');
}

async function bridge(path: string, owner: string, init: RequestInit & { duplex?: 'half' } = {}, name?: string) {
  const root = (process.env.MEDIA_BRIDGE_URL || 'http://media-bridge:8010').replace(/\/$/, '');
  let response: globalThis.Response;
  try {
    response = await fetch(`${root}/archives/${path}`, {
      ...init,
      headers: { ...init.headers, 'x-internal-token': secret(), 'x-archive-owner': owner,
        ...(name ? { 'x-archive-name': encodeURIComponent(name.slice(0, 150)) } : {}) },
      signal: init.signal ?? AbortSignal.timeout(15_000),
    });
  } catch {
    throw new BadGatewayException('Media archive service is unavailable');
  }
  if (!response.ok) {
    const error = await response.json().catch(() => null) as { detail?: unknown } | null;
    if (response.status >= 400 && response.status < 500 && response.status !== 403) {
      throw new HttpException(typeof error?.detail === 'string' ? error.detail : 'Archive request failed', response.status);
    }
    throw new BadGatewayException('Media archive service is unavailable');
  }
  return response;
}

function historyPath(kind: string, offset: string) {
  return `jobs?kind=${kind}&offset=${Math.min(100000, Math.max(0, Number.parseInt(offset, 10) || 0))}`;
}

async function uploadZip(req: AdminRequest, path: string, method: 'POST' | 'PUT') {
  if (req.get('content-type') !== 'application/zip') throw new HttpException('ZIP required', 415);
  const contentLength = req.get('content-length');
  if (contentLength && Number(contentLength) > PART_LIMIT) throw new HttpException('Archive part exceeds 64 MiB', 413);
  const response = await bridge(path, req.user._id, {
    method, duplex: 'half', body: Readable.toWeb(req) as ReadableStream,
    headers: { 'content-type': 'application/zip', ...(contentLength ? { 'content-length': contentLength } : {}) },
    signal: AbortSignal.timeout(300_000),
  }, req.user.username || req.user.email);
  return response.json();
}

@AdminController('media-library/archive')
export class AdminMediaArchivesController {
  @Post('export')
  @Header('Cache-Control', 'private, no-store')
  @RequirePermissions(EXPORT)
  async export(@Req() req: AdminRequest, @Body() dto: ExportArchiveDto) {
    return (await bridge('export', req.user._id, {
      method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(dto),
    }, req.user.username || req.user.email)).json();
  }

  @Post('export/estimate')
  @Header('Cache-Control', 'private, no-store')
  @RequirePermissions(EXPORT)
  async estimate(@Req() req: AdminRequest, @Body() dto: ExportArchiveDto) {
    return (await bridge('estimate', req.user._id, {
      method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(dto),
    })).json();
  }

  @Post('import')
  @Header('Cache-Control', 'private, no-store')
  @RequirePermissions(IMPORT)
  async upload(@Req() req: AdminRequest) {
    return uploadZip(req, 'import', 'POST');
  }

  @Post('import/multipart')
  @Header('Cache-Control', 'private, no-store')
  @RequirePermissions(IMPORT)
  async startMultipart(@Req() req: AdminRequest, @Body() dto: MultipartArchiveDto) {
    return (await bridge('multipart', req.user._id, {
      method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(dto),
    }, req.user.username || req.user.email)).json();
  }

  @Put('import/multipart/:id/:index')
  @Header('Cache-Control', 'private, no-store')
  @RequirePermissions(IMPORT)
  async uploadPart(@Req() req: AdminRequest, @Param('id', ParseUUIDPipe) id: string, @Param('index', ParseIntPipe) index: number) {
    if (index < 0 || index >= Math.ceil(ZIP_LIMIT / PART_LIMIT)) throw new BadRequestException('Invalid archive part');
    return uploadZip(req, `multipart/${id}/${index}`, 'PUT');
  }

  @Post('import/:id/confirm')
  @Header('Cache-Control', 'private, no-store')
  @RequirePermissions(IMPORT)
  async confirm(@Req() req: AdminRequest, @Param('id', ParseUUIDPipe) id: string) {
    return (await bridge(`confirm/${id}`, req.user._id, { method: 'POST' })).json();
  }

  @Get('export')
  @Header('Cache-Control', 'private, no-store')
  @RequirePermissions(EXPORT)
  async exports(@Req() req: AdminRequest, @Query('offset') offset = '0') {
    return (await bridge(historyPath('export', offset), req.user._id)).json();
  }

  @Get('import')
  @Header('Cache-Control', 'private, no-store')
  @RequirePermissions(IMPORT)
  async imports(@Req() req: AdminRequest, @Query('offset') offset = '0') {
    return (await bridge(historyPath('import', offset), req.user._id)).json();
  }

  @Get('export/:id')
  @Header('Cache-Control', 'private, no-store')
  @RequirePermissions(EXPORT)
  async exportDetail(@Req() req: AdminRequest, @Param('id', ParseUUIDPipe) id: string) {
    return (await bridge(`jobs/${id}?kind=export`, req.user._id)).json();
  }

  @Get('import/:id')
  @Header('Cache-Control', 'private, no-store')
  @RequirePermissions(IMPORT)
  async importDetail(@Req() req: AdminRequest, @Param('id', ParseUUIDPipe) id: string) {
    return (await bridge(`jobs/${id}?kind=import`, req.user._id)).json();
  }

  @Get('export/:id/download')
  @Header('Cache-Control', 'private, no-store')
  @RequirePermissions(EXPORT)
  async downloadLink(@Req() req: AdminRequest, @Param('id', ParseUUIDPipe) id: string) {
    const owner = req.user._id;
    const job = await this.exportDetail(req, id) as { status: string; expiresAt: string };
    const expiresAt = Math.min(Math.floor(Date.now() / 1000) + LINK_TTL_SECONDS, Math.floor(Date.parse(job.expiresAt) / 1000));
    if (job.status !== 'COMPLETED' || !(expiresAt > Date.now() / 1000)) throw new NotFoundException('Archive is unavailable');
    const params = new URLSearchParams({ owner, expiresAt: String(expiresAt), signature: signature(id, owner, expiresAt) });
    return { path: `/media-archives/${id}?${params}`, expiresAt: new Date(expiresAt * 1000).toISOString() };
  }
}

@Controller('media-archives')
export class MediaArchiveDownloadController {
  @Public()
  @Get(':id')
  async download(
    @Param('id', ParseUUIDPipe) id: string,
    @Query('owner') owner: string,
    @Query('expiresAt') expiry: string,
    @Query('signature') given: string,
    @Res() res: Response,
  ) {
    const expiresAt = Number(expiry);
    if (typeof owner !== 'string' || !/^[\da-f-]{36}$/i.test(owner) ||
        typeof given !== 'string' || !/^[\w-]{43}$/.test(given) ||
        !Number.isSafeInteger(expiresAt) || expiresAt <= Date.now() / 1000 ||
        !timingSafeEqual(Buffer.from(given), Buffer.from(signature(id, owner, expiresAt)))) {
      throw new NotFoundException('Archive is unavailable');
    }
    const abort = new AbortController();
    res.once('close', () => abort.abort());
    const upstream = await bridge(`download/${id}`, owner, {
      signal: AbortSignal.any([abort.signal, AbortSignal.timeout(600_000)]),
    });
    if (!upstream.body) throw new BadGatewayException('Archive is unavailable');
    res.set({
      'Content-Type': 'application/zip',
      'Content-Disposition': `attachment; filename="vocalearn-media-${id}.zip"`,
      'Cache-Control': 'private, no-store',
      'Referrer-Policy': 'no-referrer',
      'X-Content-Type-Options': 'nosniff',
    });
    const length = upstream.headers.get('content-length');
    if (length) res.set('Content-Length', length);
    const body = upstream.body as unknown as Parameters<typeof Readable.fromWeb>[0];
    await pipeline(Readable.fromWeb(body), res).catch(() => res.destroy());
  }
}

@Module({ controllers: [AdminMediaArchivesController, MediaArchiveDownloadController] })
export class MediaArchivesModule {}
