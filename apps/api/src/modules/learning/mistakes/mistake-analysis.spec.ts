import pg from 'pg';
import { ConfigService } from '@nestjs/config';
import { randomUUID } from 'node:crypto';
import { describe, expect, it, vi } from 'vitest';
import { createConnection } from '../../../postgres/connection.js';
import { MistakeAnalysisService, parseMistakeAnalysis } from './mistake-analysis.js';

const response = {
  summary: { vi: 'Cần ôn thêm.', en: 'More review is needed.' },
  actions: [{ source: 'TOEIC', text: { vi: 'Ôn Part 2.', en: 'Review Part 2.' } }],
};

it('accepts bilingual advice only for subjects present in the learner evidence', () => {
  expect(parseMistakeAnalysis(JSON.stringify(response), ['TOEIC'])).toEqual(response);
  expect(() => parseMistakeAnalysis(JSON.stringify(response), ['DICTATION'])).toThrow();
  expect(() => parseMistakeAnalysis(JSON.stringify({ ...response, actions: [] }), ['TOEIC'])).toThrow();
});

const url = process.env.MISTAKE_ANALYSIS_TEST_DATABASE_URL;
describe.runIf(!!url)('mistake analysis on isolated PostgreSQL', () => {
  it('aggregates all three subjects, sends anonymized evidence, and stores advice once', async () => {
    const pool = new pg.Pool({ connectionString: url });
    const user = randomUUID();
    const other = randomUUID();
    const wordId = randomUUID();
    const fetcher = vi.fn(async (url: string, _options: RequestInit) => {
      if (url.endsWith('/score')) return Response.json({ score: 615 });
      if (url.endsWith('/coach-resources')) return Response.json({
        words: [{ id: wordId, title: 'deadline' }],
        lessons: [{ title: 'Office vocabulary', slug: 'office', collectionSlug: 'toeic' }],
        dictations: [{ title: 'Office conversation', slug: 'office-conversation' }],
      });
      if (url.endsWith('/resolve')) return Response.json({ available: true, title: 'TOEIC Part 2', reviewUrl: '/toeic/attempts/demo/result' });
      return Response.json({ message: { content: JSON.stringify(response) } });
    });
    vi.stubEnv('INTERNAL_SERVICE_TOKEN', 'test-mistake-token-for-internal-api');
    vi.stubGlobal('fetch', fetcher);
    try {
      for (const sourceType of ['TOEIC', 'VOCABULARY', 'DICTATION']) {
        const outcomes = [{ sourceType, sourceItemId: sourceType === 'VOCABULARY' ? wordId : randomUUID(), sourceRefId: randomUUID(),
          title: 'Example', samples: 2, wrongCount: 1 }];
        await pool.query('SELECT public.record_learning_outcomes($1,$2,now(),$3::jsonb)',
          [user, `test:${sourceType}`, JSON.stringify(outcomes)]);
      }
      const config = { getOrThrow: () => 'http://localhost:11434', get: () => 'test-qwen' } as unknown as ConfigService;
      const service = new MistakeAnalysisService(createConnection(pool), config);
      await service.setGoal(user, 750);
      await service['tick']();
      await service['tick']();
      const inference = fetcher.mock.calls.filter(([url]) => url.endsWith('/api/chat'));
      expect(inference).toHaveLength(1);
      const request = JSON.parse(inference[0][1].body as string);
      const input = JSON.parse(request.messages[1].content);
      expect(input).toMatchObject({ targetScore: 750, latestScore: 615 });
      expect(input.evidence.map(({ source }: { source: string }) => source))
        .toEqual(['DICTATION', 'TOEIC', 'VOCABULARY']);
      expect(request.messages[1].content).not.toContain(user);
      expect(request.messages[1].content).not.toContain('/toeic/attempts/');
      expect(await service.get(user)).toMatchObject({ pending: 3, analysis: response, savedGoal: 750, latestScore: 615 });
      expect((await service.get(user)).resources.map(({ title }: { title: string }) => title))
        .toEqual(['deadline', 'Office vocabulary', 'Office conversation', 'TOEIC Part 2']);
      await service.setGoal(user, 800);
      expect(await service.get(user)).toMatchObject({ savedGoal: 800, analysis: null });
      expect(await service.get(other)).toMatchObject({ pending: 0, analysis: null });
    } finally {
      await pool.end();
      vi.unstubAllGlobals();
      vi.unstubAllEnvs();
    }
  });
});
