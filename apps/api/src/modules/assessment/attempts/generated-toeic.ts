import { randomInt } from 'node:crypto';
import { rowData, rows, sql } from '../../../postgres/sql.js';
import type { PgConnection } from '../../../postgres/connection.js';
import type { QuestionRow } from '../questions/rows/question.row.js';

export const GENERATED_TOEIC = {
  FULL: { counts: [6, 25, 39, 30, 30, 16, 54], minutes: 120, title: 'TOEIC Full · 200' },
  MOCK: { counts: [6, 11, 18, 15, 15, 8, 27], minutes: 60, title: 'TOEIC Mock · 100' },
} as const;
export type GeneratedToeicVariant = keyof typeof GENERATED_TOEIC;

export type Candidate = QuestionRow & {
  questionVersionId: string;
  bankGroupId?: string;
  playable: boolean;
  usable: boolean;
};

export async function generatedToeicCandidates(db: PgConnection): Promise<Candidate[]> {
  // Resolve approved content through its published exam occurrences. The bank
  // version identifies the same question reused by more than one published exam.
  const candidates = await rows(db, sql`
    SELECT q.*, occurrence.question_version_id, g.bank_group_id,
      (bank.archived_at IS NULL AND q.is_active IS NOT FALSE) AS usable,
      CASE
        WHEN q.part = 1 THEN NULLIF(btrim(q.audio_url), '') IS NOT NULL AND NULLIF(btrim(q.image_url), '') IS NOT NULL
        WHEN q.part = 2 THEN NULLIF(btrim(q.audio_url), '') IS NOT NULL
        WHEN q.part IN (3,4) THEN media.has_audio
        WHEN q.part IN (6,7) THEN media.has_reading
        ELSE TRUE
      END AS playable
    FROM public.questions q
    JOIN public.exam_questions occurrence ON occurrence.id=q.id
    JOIN public.question_bank bank ON bank.id=occurrence.question_version_id
    JOIN public.exams e ON e.id=q.exam_id
    LEFT JOIN public.passagegroups g ON g.id=q.passage_group_id
    LEFT JOIN LATERAL (
      SELECT COALESCE(bool_or(NULLIF(btrim(p.audio_url), '') IS NOT NULL), false) AS has_audio,
        COALESCE(bool_or(NULLIF(btrim(p.content), '') IS NOT NULL OR NULLIF(btrim(p.image_url), '') IS NOT NULL), false) AS has_reading
      FROM public.passages p WHERE p.passage_group_id=g.id
    ) media ON g.id IS NOT NULL
    WHERE e.type='TOEIC' AND e.publication_status='PUBLISHED'
      AND e.is_deleted IS NOT TRUE AND e.is_active IS NOT FALSE AND q.part BETWEEN 1 AND 7
    ORDER BY q.part, q.passage_group_id, q."order" NULLS LAST, q.source_order NULLS LAST, q.id
  `);
  return candidates.map((row) => rowData<Candidate>(row));
}

function shuffle<T>(items: readonly T[]) {
  const result = [...items];
  for (let index = result.length - 1; index > 0; index--) {
    const other = randomInt(index + 1);
    [result[index], result[other]] = [result[other]!, result[index]!];
  }
  return result;
}

function playable(question: Candidate) {
  return question.usable && question.playable && question.options?.some((option) => option.key === question.correctAnswer);
}

function groupsForPart(part: number, questions: Candidate[]) {
  const grouped = [3, 4, 6, 7].includes(part);
  if (!grouped) return questions.filter((question) => !question.passageGroupId && playable(question)).map((question) => [question]);
  const groups = new Map<string, Candidate[]>();
  for (const question of questions) {
    if (!question.passageGroupId) continue;
    const group = groups.get(question.passageGroupId) ?? [];
    group.push(question);
    groups.set(question.passageGroupId, group);
  }
  return [...groups.values()].filter((group) =>
    group.every(playable) && new Set(group.map((question) => question.questionVersionId)).size === group.length
    && (part === 7 ? group.length >= 2 && group.length <= 5 : group.length === (part === 6 ? 4 : 3)),
  );
}

function choosePart(candidates: Candidate[][], target: number) {
  const seenQuestions = new Set<string>();
  const seenGroups = new Set<string>();
  const combinations: (Candidate[][] | undefined)[] = Array(target + 1);
  combinations[0] = [];
  for (const group of shuffle(candidates)) {
    const key = group[0]?.bankGroupId;
    if ((key && seenGroups.has(key)) || group.some((question) => seenQuestions.has(question.questionVersionId))) continue;
    if (key) seenGroups.add(key);
    for (const question of group) seenQuestions.add(question.questionVersionId);
    for (let count = target; count >= group.length; count--) {
      const previous = combinations[count - group.length];
      if (!combinations[count] && previous) combinations[count] = [...previous, group];
    }
    if (combinations[target]) return combinations[target]!.flat();
  }
  return null;
}

export function selectGeneratedToeic(candidates: Candidate[], variant: GeneratedToeicVariant) {
  const questions: Candidate[] = [];
  const missingParts: number[] = [];
  for (const [index, target] of GENERATED_TOEIC[variant].counts.entries()) {
    const part = index + 1;
    const groups = groupsForPart(part, candidates.filter((question) => question.part === part));
    // Equivalent group versions can share a question. Try different disjoint
    // group selections while keeping a bounded search for the exact quota.
    let selected = choosePart(groups, target);
    for (let retry = 0; !selected && retry < 7; retry++) selected = choosePart(groups, target);
    if (selected) questions.push(...selected);
    else missingParts.push(part);
  }
  return { questions, missingParts };
}
