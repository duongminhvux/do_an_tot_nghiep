import {
Body,
Controller,
ForbiddenException,
Headers,
Post,
} from '@nestjs/common';
import type { MistakeDetail,MistakeSource } from '@repo/shared-types/mistakes';
import {
ArrayMaxSize,
ArrayUnique,
IsArray,
IsIn,
IsUUID,
} from 'class-validator';
import { timingSafeEqual } from 'node:crypto';
import { Public } from '../modules/auth/decorators/public.decorator.js';
import { InjectPgConnection,type PgConnection } from '../postgres/connection.js';
import { serviceRole } from '../postgres/ownership.js';

export class MistakeResolveDto {
  @IsUUID() userId: string;
  @IsIn(['TOEIC', 'DICTATION', 'VOCABULARY']) sourceType: MistakeSource;
  @IsUUID() sourceItemId: string;
  @IsUUID() sourceRefId: string;
}
export class VocabularyTitlesDto {
  @IsArray()
  @ArrayMaxSize(1000)
  @ArrayUnique()
  @IsUUID('all', { each: true })
  wordIds: string[];
}
export class CoachResourcesDto {
  @IsArray() @ArrayMaxSize(12) @ArrayUnique() @IsUUID('all', { each: true })
  wordIds: string[];

  @IsArray() @ArrayMaxSize(12) @ArrayUnique() @IsUUID('all', { each: true })
  lessonIds: string[];
}
function authorize(token: string, roles: string[]) {
  const expected = Buffer.from(process.env.INTERNAL_SERVICE_TOKEN ?? '');
  const actual = Buffer.from(token ?? '');
  if (
    !roles.includes(serviceRole() ?? '') ||
    expected.length < 24 ||
    expected.length !== actual.length ||
    !timingSafeEqual(expected, actual)
  )
    throw new ForbiddenException();
}
@Controller('_internal/mistakes')
export class MistakeSourceController {
  constructor(@InjectPgConnection() private readonly db: PgConnection) {}

  @Public()
  @Post('coach-resources')
  async coachResources(@Headers('x-internal-token') token: string, @Body() input: CoachResourcesDto) {
    authorize(token, ['content']);
    const [words, lessons, dictations] = await Promise.all([
      this.db.query(`SELECT w.id, w.word AS title FROM unnest($1::uuid[]) WITH ORDINALITY entry(id,rank)
        JOIN public.words w ON w.id=entry.id WHERE w.publication_status='PUBLISHED'
          AND w.is_active IS NOT FALSE AND w.is_deleted IS NOT TRUE ORDER BY entry.rank LIMIT 4`, [input.wordIds]),
      this.db.query(`SELECT l.id,l.title,l.slug,c.slug AS "collectionSlug"
        FROM unnest($1::uuid[]) WITH ORDINALITY entry(id,rank)
        JOIN public.words w ON w.id=entry.id
        JOIN public.lessonwords lw ON lw.word_id=w.id JOIN public.lessons l ON l.id=lw.lesson_id
        JOIN public.collections c ON c.id=l.collection_id
        WHERE w.publication_status='PUBLISHED' AND w.is_active IS NOT FALSE AND w.is_deleted IS NOT TRUE
          AND l.publication_status='PUBLISHED' AND l.is_active IS NOT FALSE AND l.is_deleted IS NOT TRUE
          AND c.is_active IS NOT FALSE AND c.is_deleted IS NOT TRUE
        GROUP BY l.id,c.id ORDER BY COUNT(*) DESC,MIN(entry.rank),l.id LIMIT 2`, [input.wordIds]),
      this.db.query(`SELECT l.id,l.title,l.slug FROM unnest($1::uuid[]) WITH ORDINALITY entry(id,rank)
        JOIN public.dictationlessons l ON l.id=entry.id WHERE l.status='PUBLISHED'
          AND l.publication_status='PUBLISHED' AND l.is_deleted IS NOT TRUE
        ORDER BY entry.rank LIMIT 2`, [input.lessonIds]),
    ]);
    return { words: words.rows, lessons: lessons.rows, dictations: dictations.rows };
  }

  @Public()
  @Post('vocabulary-titles')
  async titles(
    @Headers('x-internal-token') token: string,
    @Body() input: VocabularyTitlesDto,
  ) {
    authorize(token, ['content']);
    const { rows } = await this.db.query(
      "SELECT id, word FROM public.words WHERE id = ANY($1::uuid[]) AND publication_status='PUBLISHED' AND is_active IS NOT FALSE AND is_deleted IS NOT TRUE",
      [input.wordIds],
    );
    return Object.fromEntries(rows.map((row) => [row.id, row.word]));
  }

  @Public()
  @Post('resolve')
  async resolve(
    @Headers('x-internal-token') token: string,
    @Body() input: MistakeResolveDto,
  ): Promise<MistakeDetail & { word?: Record<string, unknown> }> {
    authorize(
      token,
      input.sourceType === 'TOEIC' ? ['assessment'] : ['content'],
    );
    if (input.sourceType === 'TOEIC') {
      const { rows } = await this.db.query(
        `SELECT a.question_snapshot, a.answers, a.generated_variant, e.slug, g.slug AS group_slug,
        EXISTS(SELECT 1 FROM public.questions q WHERE q.id=$3 AND q.exam_id=e.id AND q.is_active IS NOT FALSE) AS live_question,
        e.publication_status, e.is_active, e.is_deleted, g.is_active AS group_active, g.is_deleted AS group_deleted
        FROM public.attempts a LEFT JOIN public.exams e ON e.id=a.exam_id
        LEFT JOIN public.examgroups g ON g.id=e.group_id
        WHERE a.id=$1 AND a.user_id=$2 AND a.status IN ('FINISHED','COMPLETED')`,
        [input.sourceRefId, input.userId, input.sourceItemId],
      );
      const row = rows[0];
      const q = row?.question_snapshot?.find(
        (item: { _id: string }) => item._id === input.sourceItemId,
      );
      if (!q || (!row.generated_variant && (!row.slug || row.is_deleted))) return { available: false };
      return {
        available: true,
        title: q.content || `TOEIC Part ${q.part}`,
        correctAnswer: q.correctAnswer,
        selectedAnswer: row.answers?.[input.sourceItemId],
        explanation: q.explanation || q.transcript || '',
        reviewUrl: `/toeic/attempts/${input.sourceRefId}/result#result-question-${input.sourceItemId}`,
        actionUrl:
          row.live_question &&
          // NULL flags mean active, as in every exam query (`IS NOT FALSE`).
          row.publication_status === 'PUBLISHED' && row.is_active !== false &&
          row.group_active !== false &&
          !row.group_deleted &&
          row.group_slug
            ? `/toeic/${row.group_slug}/${row.slug}?practicePart=${q.part}`
            : undefined,
      };
    }
    if (input.sourceType === 'DICTATION') {
      const { rows } = await this.db.query(
        `SELECT s.text,s."order",l.slug,l.title,p.completed FROM public.dictationsegments s
        JOIN public.dictationlessons l ON l.id=s.lesson_id
        JOIN public.dictationprogresses p ON p.lesson_id=l.id AND p.user_id=$1
        WHERE s.id=$2 AND l.id=$3 AND l.status='PUBLISHED' AND l.publication_status='PUBLISHED' AND l.is_deleted IS NOT TRUE
          AND (p.completed IS TRUE OR EXISTS (
            SELECT 1 FROM jsonb_array_elements(COALESCE(p.segment_progress, '[]')) entry
            WHERE entry->'segmentIndex'=to_jsonb(s."order") AND (entry->>'wrongAttempts')::int > 0
          ))`,
        [input.userId, input.sourceItemId, input.sourceRefId],
      );
      const row = rows[0];
      return row
        ? {
            available: true,
            title: row.completed ? row.text : `${row.title} · #${row.order + 1}`,
            explanation: row.completed ? row.text : undefined,
            actionUrl: `/dictation/${row.slug}?segment=${row.order}`,
          }
        : { available: false };
    }
    const { rows } = await this.db.query(
      `SELECT id,word,parts,ipa,audio,image,level,slug FROM public.words
      WHERE id=$1 AND publication_status='PUBLISHED' AND is_active IS NOT FALSE AND is_deleted IS NOT TRUE`,
      [input.sourceItemId],
    );
    const row = rows[0];
    if (!row) return { available: false };
    const meanings = (row.parts ?? []).flatMap(
      (part: {
        meanings?: { definition?: string; translation?: string[] }[];
      }) => part.meanings ?? [],
    );
    return {
      available: true,
      title: row.word,
      explanation: meanings
        .map((meaning: { definition?: string; translation?: string[] }) =>
          [...(meaning.translation ?? []), meaning.definition]
            .filter(Boolean)
            .join(' · '),
        )
        .join('\n'),
      word: {
        _id: row.id,
        word: row.word,
        parts: row.parts,
        ipa: row.ipa,
        audio: row.audio,
        image: row.image,
        level: row.level,
        slug: row.slug,
      },
    };
  }
}
