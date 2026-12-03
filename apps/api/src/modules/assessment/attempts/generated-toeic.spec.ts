import { describe, expect, it } from 'vitest';
import { GENERATED_TOEIC, selectGeneratedToeic, type Candidate, type GeneratedToeicVariant } from './generated-toeic.js';

function candidate(part: number, index: number, group?: number): Candidate {
  return {
    _id: `${part}-${index}`,
    examId: 'fixture',
    passageGroupId: group === undefined ? undefined : `${part}-group-${group}`,
    questionVersionId: `${part}-bank-${index}`,
    section: part <= 4 ? 'LISTENING' : 'READING',
    part,
    content: 'Fixture',
    options: [{ key: 'A', text: 'Answer' }],
    correctAnswer: 'A',
    order: index,
    isActive: true,
    playable: true,
    usable: true,
  } as Candidate;
}

const fixture = GENERATED_TOEIC.FULL.counts.flatMap((count, index) => {
  const part = index + 1;
  const groupSize = part === 6 ? 4 : [3, 4, 7].includes(part) ? 3 : undefined;
  return Array.from({ length: count }, (_, question) => candidate(part, question, groupSize && Math.floor(question / groupSize)));
});

describe('generated TOEIC', () => {
  it.each<GeneratedToeicVariant>(['FULL', 'MOCK'])('fills %s quotas without repeating bank versions or cutting passages', (variant) => {
    const reused = fixture.map((question) => ({
      ...question,
      _id: `copy-${question._id}`,
      passageGroupId: question.passageGroupId && `copy-${question.passageGroupId}`,
    }));
    const { questions, missingParts } = selectGeneratedToeic([...fixture, ...reused], variant);
    expect(missingParts).toEqual([]);
    expect(new Set(questions.map((question) => question.questionVersionId)).size).toBe(questions.length);
    expect(GENERATED_TOEIC[variant].counts.map((_, index) => questions.filter((question) => question.part === index + 1).length))
      .toEqual(variant === 'FULL' ? [6, 25, 39, 30, 30, 16, 54] : [6, 11, 18, 15, 15, 8, 27]);
    for (const question of questions) {
      if (question.passageGroupId) {
        expect(questions.filter((member) => member.passageGroupId === question.passageGroupId))
          .toHaveLength(question.part === 6 ? 4 : 3);
      }
    }
  });

  it('rejects a full quota when a listening group is missing playable media', () => {
    const broken = fixture.map((question) => question._id === '3-0' ? { ...question, playable: false } : question);
    expect(selectGeneratedToeic(broken, 'FULL').missingParts).toEqual([3]);
  });
});
