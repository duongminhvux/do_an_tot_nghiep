import pg from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { I18nService } from 'nestjs-i18n';
import { DomainOutboxService } from '../../../common/events/domain-outbox.service.js';
import type { MediaStorageService } from '../../../common/media/media-storage.service.js';
import { createConnection } from '../../../postgres/connection.js';
import { migrate } from '../../../postgres/migrations.js';
import type { ManagedMediaService } from '../../upload/managed-media.service.js';
import { ADMIN_CONTROLLER_KEY, PERMISSIONS_KEY } from '../../auth/decorators/require-permissions.decorator.js';
import { ExamsService } from '../exams/exams.service.js';
import { QuestionsService } from './questions.service.js';
import { QuestionsController } from './questions.controller.js';

it('keeps bank endpoints within the admin controller and requires TOEIC permissions', () => {
  expect(Reflect.getMetadata(ADMIN_CONTROLLER_KEY, QuestionsController)).toBe(true);
  expect(Reflect.getMetadata(PERMISSIONS_KEY, QuestionsController.prototype.listBank)).toEqual(['toeic.read']);
  expect(Reflect.getMetadata(PERMISSIONS_KEY, QuestionsController.prototype.attachFromBank)).toEqual(['toeic.create']);
  expect(Reflect.getMetadata(PERMISSIONS_KEY, QuestionsController.prototype.versionBankQuestion)).toEqual(['toeic.update']);
  expect(Reflect.getMetadata(PERMISSIONS_KEY, QuestionsController.prototype.checkBankImport)).toEqual(['toeic.import']);
});

const testUrl = process.env.ASSESSMENT_BANK_TEST_DATABASE_URL;

describe.runIf(Boolean(testUrl))('TOEIC question bank in disposable PostgreSQL', () => {
  const pool = new pg.Pool({ connectionString: testUrl });
  const db = createConnection(pool);
  const questions = new QuestionsService(db, {} as ManagedMediaService, {} as MediaStorageService);
  const exams = new ExamsService(db, {} as I18nService, new DomainOutboxService(db));
  let examA: string;
  let examB: string;

  beforeAll(async () => {
    await migrate(pool, 'assessment');
    const { rows } = await pool.query<{ id: string }>(`
      INSERT INTO public.exams(name,slug,type) VALUES
        ('Bank API A','bank-api-a','TOEIC'),('Bank API B','bank-api-b','TOEIC') RETURNING id`);
    [examA, examB] = rows.map(row => row.id);
  }, 30_000);
  afterAll(() => pool.end());

  it('deduplicates concurrent writes, allows sharing, and retains old versions', async () => {
    const draft = {
      section: 'READING' as const, part: 5, content: 'A bank prompt',
      options: [{ key: 'A' as const, text: 'one' }, { key: 'B' as const, text: 'two' }],
      correctAnswer: 'A' as const,
    };
    const [first, second] = await Promise.all([
      questions.saveBankQuestion(draft), questions.saveBankQuestion({ ...draft, content: ' A bank prompt ' }),
    ]);
    expect(first.id).toBe(second.id);
    await questions.attachFromBank(examA, { questionIds: [first.id] });
    await questions.attachFromBank(examB, { questionIds: [first.id] });
    await expect(questions.attachFromBank(examA, { questionIds: [first.id] })).rejects.toMatchObject({ status: 409 });
    await expect(questions.archiveBankQuestion(first.id)).rejects.toMatchObject({ status: 409 });
    expect((await questions.bankDetail(first.id)).exams).toHaveLength(2);
    expect(await questions.checkBankImport(5, [{ content: draft.content, correctAnswer: 'B' }]))
      .toEqual([{ number: 1, answerConflict: true, checkContext: false }]);
    const revised = await questions.saveBankQuestion({ correctAnswer: 'B' }, first.id);
    expect(revised.id).not.toBe(first.id);
    expect(revised.previousVersionId).toBe(first.id);
    expect((await questions.bankDetail(first.id)).exams).toHaveLength(2);
    await questions.attachFromBank(examA, { questionIds: [revised.id] });
    const placements = await pool.query<{ id: string; order: number }>(
      'SELECT id,"order" FROM public.exam_questions WHERE exam_id=$1 ORDER BY "order"', [examA],
    );
    await questions.swapQuestionOrder(examA, placements.rows[0].id, placements.rows[1].id);
    const swapped = await pool.query<{ id: string }>('SELECT id FROM public.exam_questions WHERE exam_id=$1 ORDER BY "order"', [examA]);
    expect(swapped.rows.map(item => item.id)).toEqual(placements.rows.map(item => item.id).reverse());
  });

  it('attaches a full passage group and duplicates the exam using bank versions', async () => {
    const group = await pool.query<{ id: string }>(`
      INSERT INTO public.passagegroups(exam_id,part,section,title,"order")
      VALUES($1,3,'LISTENING','Shared dialogue',1) RETURNING id`, [examA]);
    const groupId = group.rows[0].id;
    await pool.query(`
      INSERT INTO public.passages(passage_group_id,type,content,audio_url,"order")
      VALUES($1,'TEXT','A dialogue','/fixture.mp3',1)`, [groupId]);
    await pool.query(`
      INSERT INTO public.questions(exam_id,passage_group_id,section,part,content,options,correct_answer,"order")
      VALUES($1,$2,'LISTENING',3,'A group prompt','[{"key":"A","text":"answer"}]','A',10)`, [examA,groupId]);
    const bank = await pool.query<{ bank_group_id: string }>('SELECT bank_group_id FROM public.passagegroups WHERE id=$1',[groupId]);
    const bankId = bank.rows[0].bank_group_id;
    await questions.attachFromBank(examB, { groupIds: [bankId] });
    expect((await questions.bankGroupDetail(bankId)).exams).toHaveLength(2);
    await exams.duplicate(examA, 'Bank API Copy');
    expect((await questions.bankGroupDetail(bankId)).exams).toHaveLength(3);
    const copied = await pool.query(`
      SELECT q.id,q.question_version_id FROM public.exam_questions q
      JOIN public.exams e ON e.id=q.exam_id WHERE e.name='Bank API Copy' ORDER BY q."order"`);
    const source = await pool.query('SELECT id,question_version_id FROM public.exam_questions WHERE exam_id=$1 ORDER BY "order"',[examA]);
    expect(copied.rows.map(q => q.question_version_id)).toEqual(source.rows.map(q => q.question_version_id));
    expect(copied.rows.map(q => q.id)).not.toEqual(source.rows.map(q => q.id));
  });

  it('creates an independent group and versions its title without changing linked exams', async () => {
    const text = [
      '[EXERCISE 1] - Independent group',
      '[PASSAGE]',
      'Content: The shop opens at eight.',
      '1. When does the shop open?',
      'A. At eight', 'B. At nine', 'C. At noon', 'D. At midnight', 'Answer: A',
    ].join('\n');
    const group = await questions.createBankGroup(7, text, 'en');
    expect(group.groupPassages).toHaveLength(1);
    expect(group.groupQuestions).toHaveLength(1);
    await questions.attachFromBank(examB, { groupIds: [group.id] });
    const renamed = await questions.renameBankGroup(group.id, 'New group title');
    expect(renamed.previousVersionId).toBe(group.id);
    expect(renamed.exams).toEqual([]);
    expect((await questions.bankGroupDetail(group.id)).exams).toHaveLength(1);
  });
});
