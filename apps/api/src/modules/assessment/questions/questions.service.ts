import { InjectPgConnection,withPgTransaction,type PgConnection } from '../../../postgres/connection.js';
import { isUuid,newId } from '../../../postgres/ids.js';
import { SqlRecords,newSqlRow } from '../../../postgres/records.js';
import { rows,sql } from '../../../postgres/sql.js';

import { BadRequestException,ConflictException,Injectable,Logger,NotFoundException,Optional } from '@nestjs/common';


import { parseImportText,validateImportDraft } from '@repo/shared-types/assessment-import';
import { createHash } from 'node:crypto';
import { parseOffice } from 'officeparser';
import { AudioGenerationStatus } from '../../../common/media/generated-audio.row.js';
import { MediaStorageService } from '../../../common/media/media-storage.service.js';
import { ManagedMediaService } from '../../upload/managed-media.service.js';
import { CreateQuestionDto } from './dto/create-question.dto.js';
import { UpdateQuestionDto } from './dto/update-question.dto.js';
import type { AttachBankItemsDto, CreateBankQuestionDto, UpdateBankQuestionDto } from './dto/bank-question.dto.js';
import { PdfAiLearningService } from './pdf-ai-learning.service.js';
import { PassageGroup } from './rows/passage-group.row.js';
import { Question } from './rows/question.row.js';

@Injectable()
export class QuestionsService {
  private readonly logger = new Logger(QuestionsService.name);
  private readonly inFlightCreates = new Set<string>();
  private readonly inFlightImports = new Set<string>();

  private async captureGroupEdit(id: string, before: any) {
    if (!this.learning) return undefined;
    try {
      const linked = await this.questionModel.select(sql`("passage_group_id" = ${String(id)})`, sql`ORDER BY "order" ASC NULLS FIRST`);
      const source = linked.find(q => this.learning!.sourceJob(q.importBatchId));
      if (!source) return undefined;
      const group = await this.passageGroupModel.one(sql`id=${id}::uuid`);
      const passages = await this.passageModel.select(sql`("passage_group_id" = ${String(id)})`, sql`ORDER BY "order" ASC NULLS FIRST`);
      return this.learning.enqueue({ kind: 'group', jobId: this.learning.sourceJob(source.importBatchId), examId: String(source.examId),
        number: source.sourceOrder ?? source.order, part: source.part, before, after: { ...group, passages }, reason: 'saved-passage-edit' });
    } catch (error) {
      this.logger.error('Could not capture passage correction', error);
      return { status: 'failed', message: 'Đề đã lưu nhưng chưa ghi được mẫu sửa bài đọc/lời thoại.' };
    }
  }

  private get questionModel(){return new SqlRecords(this.nativeDb,'questions');}
private get passageGroupModel(){return new SqlRecords(this.nativeDb,'passagegroups');}
private get passageModel(){return new SqlRecords(this.nativeDb,'passages');}
private get examModel(){return new SqlRecords(this.nativeDb,'exams');}
constructor(
@InjectPgConnection() private readonly nativeDb:PgConnection,private readonly mediaUploadService: ManagedMediaService,
private readonly mediaStorage: MediaStorageService,
@Optional() private readonly learning?: PdfAiLearningService
  ) {}

  async listBank(kind: 'question' | 'group', search = '', part?: number, section?: string, page = 1) {
    const limit = 30;
    const offset = (Math.min(100000, Math.max(1, Math.trunc(page) || 1)) - 1) * limit;
    const table = kind === 'group' ? 'question_bank_groups' : 'question_bank';
    const uses = kind === 'group' ? 'passagegroups' : 'exam_questions';
    const idColumn = kind === 'group' ? 'bank_group_id' : 'question_version_id';
    const result = await this.nativeDb.query(`
      SELECT b.id,b.body,b.content_hash AS "contentHash",b.previous_version_id AS "previousVersionId",
        b.archived_at AS "archivedAt", count(*) OVER()::int AS total,
        (SELECT count(DISTINCT l.exam_id)::int FROM public.${uses} l
         JOIN public.exams e ON e.id=l.exam_id AND e.is_deleted IS NOT TRUE
         WHERE l.${idColumn}=b.id) AS "examCount"
      FROM public.${table} b
      WHERE b.archived_at IS NULL
        AND ($1='' OR COALESCE(b.body->>'content',b.body->>'title','') ILIKE '%'||$1||'%')
        AND ($2::text IS NULL OR b.body->>'part'=$2)
        AND ($3::text IS NULL OR b.body->>'section'=$3)
        AND ($4='group' OR (NOT b.body ? 'passage_context' AND b.body->>'part' IN ('1','2','5')))
        AND ($4<>'group' OR (jsonb_array_length(b.body->'passages')>0 AND jsonb_array_length(b.body->'questions')>0))
      ORDER BY b.created_at DESC,b.id LIMIT $5 OFFSET $6`,
    [search.trim(), Number.isInteger(part) ? String(part) : null, section || null, kind, limit, offset]);
    return { items: result.rows, total: result.rows[0]?.total ?? 0, limit };
  }

  async bankDetail(id: string) {
    if (!isUuid(id)) throw new NotFoundException('Bank question not found');
    const result = await this.nativeDb.query(`
      SELECT id,body,content_hash AS "contentHash",previous_version_id AS "previousVersionId",
        archived_at AS "archivedAt", COALESCE((
          SELECT jsonb_agg(to_jsonb(exam) ORDER BY exam.title) FROM (
            SELECT DISTINCT e.id,e.name AS title FROM public.exam_questions q
            JOIN public.exams e ON e.id=q.exam_id WHERE q.question_version_id=b.id
          ) exam),'[]'::jsonb) AS exams
      FROM public.question_bank b WHERE id=$1`, [id]);
    if (!result.rows[0]) throw new NotFoundException('Bank question not found');
    return result.rows[0];
  }

  async bankGroupDetail(id: string) {
    if (!isUuid(id)) throw new NotFoundException('Bank group not found');
    const result = await this.nativeDb.query(`
      SELECT g.id,g.body,g.previous_version_id AS "previousVersionId",
        COALESCE((SELECT jsonb_agg(jsonb_build_object(
          'id',bank.id,'content',bank.body->>'content','audioUrl',bank.body->>'audio_url')
          ORDER BY member.ord) FROM jsonb_array_elements_text(g.body->'passages') WITH ORDINALITY member(hash,ord)
          JOIN public.passage_bank bank ON bank.content_hash=member.hash),'[]'::jsonb) AS "groupPassages",
        COALESCE((SELECT jsonb_agg(jsonb_build_object(
          'id',bank.id,'content',bank.body->>'content') ORDER BY member.ord)
          FROM jsonb_array_elements_text(g.body->'questions') WITH ORDINALITY member(hash,ord)
          JOIN public.question_bank bank ON bank.content_hash=member.hash),'[]'::jsonb) AS "groupQuestions",
        COALESCE((SELECT jsonb_agg(jsonb_build_object('id',e.id,'title',e.name,'groupId',l.id) ORDER BY e.name)
          FROM public.passagegroups l JOIN public.exams e ON e.id=l.exam_id
          WHERE l.bank_group_id=g.id AND e.is_deleted IS NOT TRUE),'[]'::jsonb) AS exams
      FROM public.question_bank_groups g WHERE g.id=$1`, [id]);
    if (!result.rowCount) throw new NotFoundException('Bank group not found');
    return result.rows[0];
  }

  async createBankGroup(part: number, text: string, locale = 'vi', previousId?: string) {
    if (![3,4,6,7].includes(part) || typeof text !== 'string' || !text.trim() || text.length > 50000) {
      throw new BadRequestException('Choose Part 3, 4, 6 or 7 and provide an import draft');
    }
    const section = part < 5 ? 'LISTENING' : 'READING';
    const draft = parseImportText(text, part, section);
    const errors = validateImportDraft(draft, part, locale).filter(issue => issue.severity === 'error');
    if (errors.length) throw new BadRequestException(errors.map(issue => issue.message));
    if (draft.groups.length !== 1) throw new BadRequestException('Provide exactly one passage group');
    const group = draft.groups[0];
    return withPgTransaction(this.nativeDb, async () => {
      if (previousId) await this.bankGroupDetail(previousId);
      const hashes = { passages: [] as string[], questions: [] as string[] };
      for (const passage of group.passages) {
        hashes.passages.push(await this.saveBankHash('passage_bank', {
          type: passage.type, content: passage.content || '', audio_url: passage.audioUrl ?? null,
          image_url: passage.imageUrl ?? null, audio_meta: null, payload: {},
        }));
      }
      const context = await this.nativeDb.query('SELECT public.bank_fingerprint($1::jsonb) AS hash',
        [JSON.stringify(hashes.passages)]);
      for (const question of draft.questions) {
        hashes.questions.push(await this.saveBankHash('question_bank', {
          section, part, content: question.content, options: question.options, correct_answer: question.correctAnswer,
          explanation: question.explanation ?? null, audio_url: question.audioUrl ?? null,
          image_url: question.imageUrl ?? null, audio_meta: null, payload: {}, passage_context: context.rows[0].hash,
        }));
      }
      if (new Set(hashes.questions).size !== hashes.questions.length) {
        throw new ConflictException('The group contains a duplicate question');
      }
      const saved = await this.nativeDb.query(`
        SELECT public.bank_put('public.question_bank_groups'::regclass,$1::jsonb,$2::uuid) AS id`,
      [JSON.stringify({ section,part,title: group.title || `Part ${part}`,payload: {},...hashes }),previousId ?? null]);
      return this.bankGroupDetail(saved.rows[0].id);
    });
  }

  private async saveBankHash(table: 'question_bank' | 'passage_bank', body: Record<string, unknown>) {
    const result = await this.nativeDb.query(`
      SELECT public.bank_put('public.${table}'::regclass,$1::jsonb),
        public.bank_fingerprint($1::jsonb) AS hash`, [JSON.stringify(body)]);
    return String(result.rows[0].hash);
  }

  async renameBankGroup(id: string, title: string) {
    if (!isUuid(id) || typeof title !== 'string' || !title.trim() || title.length > 200) {
      throw new BadRequestException('A group title is required');
    }
    const saved = await this.nativeDb.query(`
      SELECT public.bank_put('public.question_bank_groups'::regclass,
        body || jsonb_build_object('title',$2::text),id) AS id
      FROM public.question_bank_groups WHERE id=$1 AND archived_at IS NULL`, [id,title.trim()]);
    if (!saved.rowCount) throw new NotFoundException('Bank group not found');
    return this.bankGroupDetail(saved.rows[0].id);
  }

  async saveBankQuestion(input: CreateBankQuestionDto | UpdateBankQuestionDto, previousId?: string) {
    return withPgTransaction(this.nativeDb, async () => {
      const previous = previousId ? await this.bankDetail(previousId) : null;
      if (previous?.body?.passage_context) throw new BadRequestException('Edit this question through its passage group');
      const body = { ...previous?.body, payload: previous?.body?.payload ?? {},
        ...Object.fromEntries(Object.entries(input).map(([key,value]) =>
          [key.replace(/[A-Z]/g, letter => '_' + letter.toLowerCase()), value])),
      };
      for (const name of ['content','explanation','image_url','audio_url','audio_meta']) body[name] ??= null;
      this.validateQuestion({ ...body, examId: newId(), correctAnswer: body.correct_answer, imageUrl: body.image_url });
      if (![1, 2, 5].includes(body.part)) throw new BadRequestException('This part requires a passage group');
      const saved = await this.nativeDb.query(`
        SELECT public.bank_put('public.question_bank'::regclass,$1::jsonb,$2::uuid) AS id`,
      [JSON.stringify(body), previousId ?? null]);
      const item = await this.bankDetail(saved.rows[0].id);
      const conflicts = await this.nativeDb.query(`
        SELECT id, body->>'correct_answer' AS "correctAnswer"
        FROM public.question_bank b
        WHERE b.id<>$1 AND b.archived_at IS NULL AND NOT b.body ? 'passage_context'
          AND b.body->>'part'=$2 AND public.bank_canonical(b.body->'content','content')=public.bank_canonical($3::jsonb,'content')
          AND b.body->>'correct_answer'<> $4 LIMIT 20`,
      [item.id,String(body.part),JSON.stringify(body.content),body.correct_answer]);
      return { ...item, conflicts: conflicts.rows };
    });
  }

  async checkBankImport(part: number, value: unknown) {
    if (!Number.isInteger(part) || part < 1 || part > 7 || !Array.isArray(value) || value.length > 200) {
      throw new BadRequestException('Invalid question bank check');
    }
    const items = value.map((item: Record<string, unknown>) => {
      if (!item || typeof item.content !== 'string' || item.content.length > 20000 ||
          typeof item.correctAnswer !== 'string' || !['A','B','C','D'].includes(item.correctAnswer)) {
        throw new BadRequestException('Invalid question in bank check');
      }
      return { content: item.content, answer: item.correctAnswer,
        audio: typeof item.audioUrl === 'string' ? item.audioUrl : '',
        image: typeof item.imageUrl === 'string' ? item.imageUrl : '',
        grouped: item.grouped === true };
    });
    const result = await this.nativeDb.query(`
      SELECT x.ord::int AS number,
        bool_or(b.body->>'correct_answer'<>x.item->>'answer') AS "answerConflict",
        bool_or(COALESCE(b.body->>'audio_url','')<>x.item->>'audio'
          OR COALESCE(b.body->>'image_url','')<>x.item->>'image'
          OR (x.item->>'grouped')::boolean OR b.body ? 'passage_context') AS "checkContext"
      FROM jsonb_array_elements($1::jsonb) WITH ORDINALITY x(item,ord)
      JOIN public.question_bank b ON b.body->>'part'=$2 AND b.archived_at IS NULL
        AND public.bank_canonical(b.body->'content','content')=public.bank_canonical(x.item->'content','content')
      WHERE btrim(x.item->>'content')<>''
      GROUP BY x.ord ORDER BY x.ord`, [JSON.stringify(items),String(part)]);
    return result.rows.filter(row => row.answerConflict || row.checkContext);
  }

  async archiveBankQuestion(id: string) {
    if (!isUuid(id)) throw new NotFoundException('Bank question not found');
    return withPgTransaction(this.nativeDb, async () => {
      await this.nativeDb.query('SELECT id FROM public.question_bank WHERE id=$1 FOR UPDATE', [id]);
      const result = await this.nativeDb.query(`
        UPDATE public.question_bank b SET archived_at=now()
        WHERE id=$1 AND NOT EXISTS(SELECT 1 FROM public.exam_questions q WHERE q.question_version_id=b.id)
          AND NOT EXISTS(SELECT 1 FROM public.question_bank_groups g WHERE (g.body->'questions') ? b.content_hash)
        RETURNING id`, [id]);
      if (!result.rowCount) throw new ConflictException('Question is referenced or does not exist');
      return { archived: true };
    });
  }

  async attachFromBank(examId: string, input: AttachBankItemsDto) {
    if (!isUuid(examId) || !(input.questionIds?.length || input.groupIds?.length)) {
      throw new BadRequestException('Choose at least one bank item');
    }
    try {
      return await withPgTransaction(this.nativeDb, async () => {
        await rows(this.nativeDb,sql`SELECT pg_advisory_xact_lock(hashtextextended(${"assessment-questions:"+examId},0))`);
        if (!await this.examModel.one(sql`id=${examId}::uuid AND is_deleted IS NOT TRUE`)) {
          throw new NotFoundException('Exam not found');
        }
        const counts = await this.nativeDb.query(`
          SELECT COALESCE((SELECT max("order") FROM public.exam_questions WHERE exam_id=$1),0) AS question,
            COALESCE((SELECT max("order") FROM public.passagegroups WHERE exam_id=$1),0) AS passage`, [examId]);
        let questionOrder = Number(counts.rows[0].question);
        let groupOrder = Number(counts.rows[0].passage);
        for (const id of input.questionIds ?? []) {
          const {rowCount} = await this.nativeDb.query(`
            INSERT INTO public.exam_questions(exam_id,question_version_id,"order",is_active)
            SELECT $1,id,$3,true FROM public.question_bank
            WHERE id=$2 AND archived_at IS NULL AND NOT body ? 'passage_context' AND body->>'part' IN ('1','2','5')
            FOR SHARE`, [examId,id,++questionOrder]);
          if (!rowCount) throw new NotFoundException('Standalone bank question not found');
        }
        for (const id of input.groupIds ?? []) {
          const result = await this.nativeDb.query(`
            SELECT body FROM public.question_bank_groups WHERE id=$1 AND archived_at IS NULL`, [id]);
          const body = result.rows[0]?.body;
          if (!body?.questions?.length || !body?.passages?.length) throw new BadRequestException('Incomplete bank group');
          if ((await this.nativeDb.query('SELECT 1 FROM public.passagegroups WHERE exam_id=$1 AND bank_group_id=$2',[examId,id])).rowCount) {
            throw new ConflictException('This group is already in the exam');
          }
          const group = await this.nativeDb.query(`
            INSERT INTO public.passagegroups(exam_id,section,part,title,payload,"order")
            VALUES($1,$2,$3,$4,$5,$6) RETURNING id`,
          [examId, body.section, body.part, body.title, body.payload, ++groupOrder]);
          const groupId = group.rows[0].id;
          const passages = await this.nativeDb.query(`
            INSERT INTO public.exam_passages(passage_group_id,passage_version_id,"order")
            SELECT $1,b.id,m.ord FROM unnest($2::text[]) WITH ORDINALITY m(hash,ord)
            JOIN public.passage_bank b ON b.content_hash=m.hash ORDER BY m.ord`, [groupId,body.passages]);
          const questions = await this.nativeDb.query(`
            INSERT INTO public.exam_questions(exam_id,passage_group_id,question_version_id,"order",is_active)
            SELECT $1,$2,b.id,$3::double precision+m.ord,true FROM unnest($4::text[]) WITH ORDINALITY m(hash,ord)
            JOIN public.question_bank b ON b.content_hash=m.hash AND b.archived_at IS NULL ORDER BY m.ord`,
          [examId,groupId,questionOrder,body.questions]);
          if (passages.rowCount !== body.passages.length || questions.rowCount !== body.questions.length) {
            throw new ConflictException('The group has unavailable members');
          }
          questionOrder += body.questions.length;
        }
        return { attached: (input.questionIds?.length ?? 0) + (input.groupIds?.length ?? 0) };
      });
    } catch (error) {
      if ((error as { code?: string }).code === '23505') throw new ConflictException('Question or position already exists in this exam');
      throw error;
    }
  }

  async swapQuestionOrder(examId: string, first: string, second: string) {
    if (![examId, first, second].every(value => typeof value === 'string' && isUuid(value)) || first === second) {
      throw new BadRequestException('Choose two different questions from the exam');
    }
    return withPgTransaction(this.nativeDb, async () => {
      await rows(this.nativeDb,sql`SELECT pg_advisory_xact_lock(hashtextextended(${"assessment-questions:"+examId},0))`);
      const { rows: placements } = await this.nativeDb.query(`
        SELECT q.id,q."order",b.body->>'part' AS part,q.legacy_duplicate_slot
        FROM public.exam_questions q JOIN public.question_bank b ON b.id=q.question_version_id
        WHERE q.exam_id=$1 AND q.id=ANY($2::uuid[]) ORDER BY q.id FOR UPDATE OF q`, [examId,[first,second]]);
      if (placements.length !== 2 || placements.some(q => q.order === null || q.legacy_duplicate_slot) ||
          placements[0].part !== placements[1].part) {
        throw new BadRequestException('Only numbered questions in the same Part can swap positions');
      }
      await this.nativeDb.query("SELECT set_config('vocalearn.refreshing_bank_group','1',true)");
      await this.nativeDb.query('UPDATE public.exam_questions SET "order"=NULL WHERE id=ANY($1::uuid[])', [[first,second]]);
      await this.nativeDb.query("SELECT set_config('vocalearn.refreshing_bank_group','',true)");
      await this.nativeDb.query(`
        UPDATE public.exam_questions SET "order"=CASE WHEN id=$1 THEN $3::double precision ELSE $4::double precision END
        WHERE id IN ($1,$2)`, [placements[0].id,placements[1].id,placements[1].order,placements[0].order]);
      return { reordered: true };
    });
  }

  private validateQuestion(question:any){
    if(!isUuid(String(question.examId))||!['LISTENING','READING'].includes(question.section)||!Number.isInteger(Number(question.part))||question.part<1||question.part>7)throw new BadRequestException('Invalid question exam, section or part');
    if(!String(question.content??'').trim()&&!([6,7].includes(Number(question.part))&&/^https?:\/\//i.test(question.imageUrl??'')))throw new BadRequestException('Question content is required');
    if(!Array.isArray(question.options)||!question.options.length||question.options.some((option:any)=>!['A','B','C','D'].includes(option.key)||(![1,2].includes(Number(question.part))&&!String(option.text??'').trim()))||!['A','B','C','D'].includes(question.correctAnswer))throw new BadRequestException('Invalid question options or correct answer');
  }
  private async withPassageGroups(pending:Promise<any[]>){
    const questions=await pending;const groups=await this.passageGroupModel.select(sql`id=ANY(${questions.map(row=>row.passageGroupId).filter(Boolean)}::uuid[])`);const map=new Map(groups.map(row=>[String(row._id),row]));return questions.map(row=>({...row,passageGroupId:map.get(String(row.passageGroupId))??null}));
  }
  private async deleteLocalAudio(url?: string, storageKey?: string) {
    const key = storageKey || this.mediaStorage.storageKeyFromPublicUrl(url);
    if (!key) return;
    const retained = await this.nativeDb.query(`
      SELECT 1 FROM public.question_bank WHERE body->>'audio_url'=$1 OR body->'audio_meta'->>'storageKey'=$2
      UNION ALL SELECT 1 FROM public.passage_bank WHERE body->>'audio_url'=$1 OR body->'audio_meta'->>'storageKey'=$2
      LIMIT 1`, [url ?? null,key]);
    if (retained.rowCount) return;
    await this.mediaStorage.delete(key).catch((error) => {
      this.logger.warn(`Could not clean up local audio ${key}`, error);
    });
  }

  private async deleteUnusedImage(url?: string) {
    if (!url || !this.mediaUploadService.isManagedUrl(url)) return;
    try {
      const retained = await this.nativeDb.query(`
        SELECT 1 FROM public.question_bank WHERE body->>'image_url'=$1
        UNION ALL SELECT 1 FROM public.passage_bank WHERE body->>'image_url'=$1 LIMIT 1`, [url]);
      if (!retained.rowCount) await this.mediaUploadService.deleteFile(url);
    } catch (error) {
      this.logger.warn('Could not clean up replaced passage image', error);
    }
  }

  async create(createQuestionDto: CreateQuestionDto): Promise<Question> {
    return withPgTransaction(this.nativeDb,async()=>{await rows(this.nativeDb,sql`SELECT pg_advisory_xact_lock(hashtextextended(${"assessment-questions:"+createQuestionDto.examId},0))`);

    const { examId, passageGroupId, passageId, order, ...rest } = createQuestionDto;
    const effectivePassageGroupId = passageGroupId || passageId;

    let targetOrder = order;
    if (targetOrder === undefined || targetOrder === null) {
      const highest = await this.questionModel.one(sql`("exam_id" = ${String(examId)})`, sql`ORDER BY "order" DESC NULLS LAST`);
      targetOrder = highest ? (highest.order || 0) + 1 : 1;
    }

    const dedupeKey = `${examId}:${createQuestionDto.part}:${(createQuestionDto.content || '').trim()}:${targetOrder}`;
    if (this.inFlightCreates.has(dedupeKey)) {
      throw new BadRequestException('Yêu cầu tạo câu hỏi này đang được xử lý, vui lòng không gửi lặp lại.');
    }
    this.inFlightCreates.add(dedupeKey);

    try {
      const created = newSqlRow('questions',{
        ...rest,
        examId: String(examId),
        passageGroupId: effectivePassageGroupId ? String(effectivePassageGroupId) : undefined,
        order: targetOrder,
        isActive: createQuestionDto.isActive ?? true });

      this.validateQuestion(created);
      return await this.questionModel.insert(created);
    } finally {
      setTimeout(() => {
        this.inFlightCreates.delete(dedupeKey);
      }, 1500);
    }
  
    });
  }

  async findByExam(examId: string, part?: number): Promise<Question[]> {
    const questions=await this.withPassageGroups(this.questionModel.select(sql`exam_id=${examId}::uuid AND (${part??null}::int IS NULL OR part=${part??null})`,sql`ORDER BY "order",created_at,id`));

    return questions.map((q: any) => ({
      ...q,
      isActive: q.isActive ?? (q.status ? q.status === 'ACTIVE' : true),
      passageId: q.passageGroupId })) as Question[];
  }

  async findPassagesByExam(examId: string): Promise<any[]> {
    const validExamId = isUuid(examId) ? String(examId) : examId;
    const groups = await this.passageGroupModel.select(sql`("exam_id" = ${validExamId})`, sql`ORDER BY "order" ASC NULLS FIRST,"created_at" ASC NULLS FIRST`);

    const groupIds = groups.map((g) => g._id);
    const passages = await this.passageModel.select(sql`("passage_group_id"=ANY(${groupIds}::uuid[]))`, sql`ORDER BY "order" ASC NULLS FIRST,"created_at" ASC NULLS FIRST`);

    return groups.map((g) => {
      const childPassages = passages.filter(
        (p) => p.passageGroupId.toString() === g._id.toString(),
      );
      return {
        ...g,
        passages: childPassages,
        content: childPassages.map((cp) => cp.content).filter(Boolean).join('\n\n'),
        audioUrl: childPassages.find((cp) => cp.audioUrl)?.audioUrl,
        imageUrl: childPassages.find((cp) => cp.imageUrl)?.imageUrl };
    });
  }

  private validateReadingPassage(part: unknown, passage: any): void {
    if (![6, 7].includes(Number(part))) return;
    const hasText = Boolean(passage.content?.trim());
    const hasImage = Boolean(passage.imageUrl?.trim());
    if (hasText === hasImage) {
      throw new BadRequestException('Each Part 6 or 7 passage must contain either text or an image.');
    }
  }

  async createPassageGroup(data: any): Promise<PassageGroup> {
    return withPgTransaction(this.nativeDb,async()=>{await rows(this.nativeDb,sql`SELECT pg_advisory_xact_lock(hashtextextended(${"assessment-questions:"+data.examId},0))`);

    for (const p of Array.isArray(data.passages) && data.passages.length ? data.passages : [data]) {
      this.validateReadingPassage(data.part, p);
    }
    const created = newSqlRow('passagegroups',{
      ...data,
      examId: String(data.examId) });
    const savedGroup = await this.passageGroupModel.insert(created);

    if (Array.isArray(data.passages) && data.passages.length > 0) {
      for (let i = 0; i < data.passages.length; i++) {
        const p = data.passages[i];
        await this.passageModel.insert({
          passageGroupId: savedGroup._id,
          type: p.type || 'TEXT',
          content: p.content,
          audioUrl: p.audioUrl,
          imageUrl: p.imageUrl,
          order: p.order !== undefined ? p.order : i + 1 });
      }
    } else if (data.content || data.audioUrl || data.imageUrl) {
      await this.passageModel.insert({
        passageGroupId: savedGroup._id,
        type: data.type || 'TEXT',
        content: data.content,
        audioUrl: data.audioUrl,
        imageUrl: data.imageUrl,
        order: 1 });
    }

    return savedGroup;
  
    });
  }

  async updatePassageGroup(id: string, data: any): Promise<PassageGroup> {
    if (!isUuid(id)) {
      throw new NotFoundException('PassageGroup not found');
    }
    const { content, audioUrl, imageUrl, passages, ...groupFields } = data;
    const existingGroup = await this.passageGroupModel.one(sql`id=${id}::uuid`);
    if (!existingGroup) throw new NotFoundException('PassageGroup not found');
    const previousPassages = await this.passageModel.select(sql`("passage_group_id" = ${String(id)})`);
    const nextPart = data.part ?? existingGroup.part;
    if (Array.isArray(passages) && passages.length > 0) {
      for (const patch of passages) {
        const existing = previousPassages.find((p) => String(p._id) === String(patch._id));
        if (!existing) throw new NotFoundException('Passage not found in this group');
      }
    } else if (previousPassages.length === 0 && (content !== undefined || imageUrl !== undefined || audioUrl !== undefined)) {
      this.validateReadingPassage(nextPart, { content, imageUrl });
    }
    for (const p of previousPassages) {
      const hasPassagePatches = Array.isArray(passages) && passages.length > 0;
      const patch = hasPassagePatches ? passages.find((item: any) => String(item._id) === String(p._id)) : undefined;
      this.validateReadingPassage(nextPart, { ...p, ...patch,
        ...(!hasPassagePatches && p === previousPassages[0] ? {
          content: content ?? p.content, imageUrl: imageUrl ?? p.imageUrl } : {}) });
    }
    const updated = await this.passageGroupModel.patch(sql`id=${id}::uuid`,groupFields);
    if (!updated) {
      throw new NotFoundException('PassageGroup not found');
    }

    const groupId = String(id);

    if (Array.isArray(passages) && passages.length > 0) {
      for (const p of passages) {
        if (p._id && isUuid(p._id)) {
          await this.passageModel.patch(sql`id=${p._id}::uuid`,p);
        }
      }
    } else if (content !== undefined || audioUrl !== undefined || imageUrl !== undefined) {
      const existingChild = await this.passageModel.one(sql`("passage_group_id" = ${groupId})`, sql`ORDER BY "order" ASC NULLS FIRST`);
      if (existingChild) {
        if (content !== undefined) existingChild.content = content;
        if (audioUrl !== undefined) existingChild.audioUrl = audioUrl;
        if (imageUrl !== undefined) existingChild.imageUrl = imageUrl;
        await this.passageModel.patch(sql`id=${existingChild._id}::uuid`, existingChild);
      } else {
        await this.passageModel.insert({
          passageGroupId: groupId,
          type: data.type || 'TEXT',
          content: content || '',
          audioUrl,
          imageUrl,
          order: 1 });
      }
    }

    for (const passage of previousPassages) await this.deleteUnusedImage(passage.imageUrl);
    const learning = await this.captureGroupEdit(id, { ...existingGroup, passages: previousPassages });
    return { ...updated, learning } as PassageGroup;
  }

  async removePassageGroup(id: string): Promise<{ deleted: boolean; deletedQuestionsCount: number }> {
    if (!isUuid(id)) {
      throw new NotFoundException('PassageGroup not found');
    }
    const groupId = String(id);
    const passagesToDelete = await this.passageModel.select(sql`("passage_group_id" = ${groupId})`);

    await this.passageModel.remove(sql`("passage_group_id" = ${groupId})`);
    const deletedQuestions = await this.questionModel.remove(sql`("passage_group_id" = ${groupId})`);

    await this.passageGroupModel.remove(sql`id=${id}::uuid`).then(records=>records[0]??null);
    await Promise.all(passagesToDelete.map((passage: any) => this.deleteLocalAudio(passage.audioUrl, passage.audioMeta?.storageKey)));
    return { deleted: true, deletedQuestionsCount: deletedQuestions.length || 0 };
  }

  async createPassage(data: any): Promise<any> {
    if (data.passageGroupId) {
      const group = await this.passageGroupModel.one(sql`id=${data.passageGroupId}::uuid`);
      if (!group) throw new NotFoundException('PassageGroup not found');
      this.validateReadingPassage(group.part, data);
      const created = newSqlRow('passages',{
        ...data,
        passageGroupId: String(data.passageGroupId) });
      return this.passageModel.insert(created);
    }
    return this.createPassageGroup(data);
  }

  async updatePassage(id: string, data: any): Promise<any> {
    if (!isUuid(id)) {
      throw new NotFoundException('Passage not found');
    }
    const isPassage = await this.passageModel.one(sql`id=${id}::uuid`);
    if (isPassage) {
      const group = await this.passageGroupModel.one(sql`id=${isPassage.passageGroupId}::uuid`);
      const beforePassages = this.learning ? await this.passageModel.select(sql`("passage_group_id" = ${isPassage.passageGroupId})`, sql`ORDER BY "order" ASC NULLS FIRST`) : [];
      this.validateReadingPassage(group?.part, { ...isPassage, ...data });
      const { title, ...passageFields } = data;
      if (
        [3, 4].includes(Number(group?.part)) &&
        data.content !== undefined &&
        data.content !== isPassage.content &&
        isPassage.audioMeta?.status === AudioGenerationStatus.READY
      ) {
        (passageFields as Record<string, any>)['audioMeta.status'] = AudioGenerationStatus.STALE;
      }
      const updated = await this.passageModel.patch(sql`id=${id}::uuid`,passageFields);
      if (title && isPassage.passageGroupId) {
        await this.passageGroupModel.patch(sql`id=${isPassage.passageGroupId}::uuid`,{ title });
      }
      if (updated && data.imageUrl !== undefined && data.imageUrl !== isPassage.imageUrl) {
        await this.deleteUnusedImage(isPassage.imageUrl);
      }
      const learning = group ? await this.captureGroupEdit(String(group._id), { ...group, passages: beforePassages }) : undefined;
      return { ...updated, learning };
    }
    return this.updatePassageGroup(id, data);
  }

  async removePassage(id: string): Promise<{ deleted: boolean; deletedQuestionsCount: number }> {
    if (!isUuid(id)) {
      throw new NotFoundException('Passage not found');
    }
    const isPassage = await this.passageModel.one(sql`id=${id}::uuid`);
    if (isPassage) {
      await this.passageModel.remove(sql`id=${id}::uuid`).then(records=>records[0]??null);
      await this.deleteLocalAudio(isPassage.audioUrl, isPassage.audioMeta?.storageKey);
      return { deleted: true, deletedQuestionsCount: 0 };
    }
    return this.removePassageGroup(id);
  }

  async findOne(id: string): Promise<Question> {
    if (!isUuid(id)) {
      throw new NotFoundException('Question not found');
    }
    const question=(await this.withPassageGroups(this.questionModel.select(sql`id=${id}::uuid`)))[0];
    if (!question) {
      throw new NotFoundException('Question not found');
    }
    return {
      ...question,
      isActive: question.isActive ?? ((question as any).status ? (question as any).status === 'ACTIVE' : true),
      passageId: question.passageGroupId } as any;
  }

  async update(id: string, updateQuestionDto: UpdateQuestionDto): Promise<Question> {
    if (!isUuid(id)) {
      throw new NotFoundException('Question not found');
    }


    if ((updateQuestionDto as any).passageId && !(updateQuestionDto as any).passageGroupId) {
      (updateQuestionDto as any).passageGroupId = (updateQuestionDto as any).passageId;
    }

    const previous = await this.questionModel.one(sql`id=${id}::uuid`);
    const updatePayload: Record<string, any> = { ...updateQuestionDto };
    // Query validators need the effective Part when validating question script/options.
    if (previous) updatePayload.part = updateQuestionDto.part ?? previous.part;
    if (previous && [6, 7].includes(Number(updatePayload.part))) {
      updatePayload.content = updateQuestionDto.content ?? previous.content;
      updatePayload.imageUrl = updateQuestionDto.imageUrl ?? previous.imageUrl;
    }
    const audioInputsChanged = Boolean(
      previous && [1, 2].includes(Number(previous.part)) && (
        (updateQuestionDto.content !== undefined && updateQuestionDto.content !== previous.content) ||
        (updateQuestionDto.options !== undefined && JSON.stringify(updateQuestionDto.options) !== JSON.stringify(previous.options)) ||
        (updateQuestionDto.part !== undefined && Number(updateQuestionDto.part) !== Number(previous.part))
      )
    );
    if (audioInputsChanged && previous?.audioMeta?.status === AudioGenerationStatus.READY) {
      updatePayload.audioMeta = {...previous.audioMeta,status:AudioGenerationStatus.STALE};
    }
    this.validateQuestion({...previous,...updatePayload});
    const updated = await this.questionModel.patch(sql`id=${id}::uuid`,updatePayload);

    if (!updated) {
      throw new NotFoundException('Question not found');
    }

    if (updateQuestionDto.imageUrl !== undefined && previous?.imageUrl !== updateQuestionDto.imageUrl) {
      await this.deleteUnusedImage(previous?.imageUrl);
    }

    const jobId = this.learning?.sourceJob(previous?.importBatchId);
    if (previous && jobId) {
      const learning = await this.learning!.enqueue({ kind: 'question', jobId, examId: String(previous.examId), questionId: id,
        number: previous.sourceOrder ?? previous.order, before: previous, after: updated, reason: 'saved-question-edit' });
      return { ...updated, learning } as Question;
    }
    return updated as Question;
  }

  async remove(id: string): Promise<{ deleted: boolean }> {
    if (!isUuid(id)) {
      throw new NotFoundException('Question not found');
    }
    const question = await this.questionModel.remove(sql`id=${id}::uuid`).then(records=>records[0]??null);
    if (question) await this.deleteLocalAudio(question.audioUrl, question.audioMeta?.storageKey);
    return { deleted: true };
  }

  parseQuestionText(rawText: string, defaultPart = 1, defaultSection?: 'LISTENING' | 'READING') {
    return parseImportText(rawText, defaultPart, defaultSection);
  }

  private async validateImportContext(examId: string, part: number, section?: string) {
    if (!isUuid(examId)) throw new NotFoundException('Exam not found');
    if (!Number.isInteger(part) || part < 1 || part > 7) throw new BadRequestException('Part phải từ 1 đến 7.');
    const expectedSection = part >= 5 ? 'READING' : 'LISTENING';
    if (section && section !== expectedSection) throw new BadRequestException('Part không khớp với kỹ năng đã chọn.');
    if (this.examModel) {
      const exam = await this.examModel.one(sql`id=${examId}::uuid`);
      if (!exam) throw new NotFoundException('Exam not found');
      if (exam.type !== 'TOEIC') throw new BadRequestException('Import hiện hỗ trợ đề TOEIC.');
    }
    return expectedSection;
  }

  async extractTextFromFile(file: Express.Multer.File): Promise<string> {
    const ext = file.originalname.split('.').pop()?.toLowerCase();
    if (!['txt', 'docx', 'pdf'].includes(ext || '')) throw new BadRequestException('Chỉ hỗ trợ .docx, .pdf và .txt. Hãy chuyển .doc sang .docx.');
    if (!file.buffer?.length || file.buffer.length > 25 * 1024 * 1024) throw new BadRequestException('File phải có nội dung và không vượt quá 25 MB.');
    if (ext === 'txt') {
      return file.buffer.toString('utf-8');
    }
    try {
      const officeFileType = ext === 'pdf' ? 'pdf' : 'docx';
      const parsedText = await parseOffice(file.buffer, { fileType: officeFileType as any });
      return typeof parsedText === 'string' ? parsedText : String((await parsedText.to('text', { includeImages: false, textConfig: { preserveLayout: false } })).value || '');
    } catch (e: any) {
      throw new BadRequestException(`Không thể đọc nội dung file ${file.originalname}: ${e.message}`);
    }
  }

  async parseQuestions(examId: string, body: any, file?: Express.Multer.File) {
    const part = Number(body.part || 1);
    const section = await this.validateImportContext(examId, part, body.section);
    const rawText = file ? await this.extractTextFromFile(file) : body.rawText;
    if (typeof rawText !== 'string' || !rawText.trim()) throw new BadRequestException('Không có văn bản để phân tích. PDF dạng ảnh cần chuyển thành văn bản trước.');
    if (rawText.length > 1_000_000) throw new BadRequestException('Nội dung đề quá dài (tối đa 1 triệu ký tự).');
    const result = this.parseQuestionText(rawText, part, section);
    return { ...result, total: result.questions.length, rawText, issues: validateImportDraft(result, part) };
  }

  async importQuestions(examId: string, body: any, file?: Express.Multer.File) {
    const part = Number(body.part || 1);
    const section = await this.validateImportContext(examId, part, body.section);
    const json = (value: any, name: string) => {
      if (typeof value !== 'string') return value;
      try { return JSON.parse(value); } catch { throw new BadRequestException(`${name} không phải JSON hợp lệ.`); }
    };
    let questions = json(body.questions, 'questions');
    let groups = json(body.passageGroups, 'passageGroups');
    let passages = json(body.passages, 'passages');
    const rawText = file ? await this.extractTextFromFile(file) : body.rawText;
    if (!questions && rawText) {
      if (typeof rawText !== 'string' || rawText.length > 1_000_000) throw new BadRequestException('Nội dung đề không hợp lệ.');
      const result = this.parseQuestionText(rawText, part, section);
      questions = result.questions; groups ??= result.groups; passages ??= result.passages;
    }
    if (!Array.isArray(questions) || !questions.length || questions.length > 500) throw new BadRequestException('Mỗi lần import cần từ 1 đến 500 câu hỏi.');
    if (groups !== undefined && !Array.isArray(groups)) throw new BadRequestException('passageGroups phải là danh sách.');
    if (!groups?.length && (passages || body.passage)) {
      passages = passages || [json(body.passage, 'passage')];
      if (!Array.isArray(passages)) throw new BadRequestException('passages phải là danh sách.');
      const map = new Map<string, any>();
      for (const [i, p] of passages.entries()) {
        if (!p || typeof p !== 'object') throw new BadRequestException('Đoạn văn không hợp lệ.');
        const id = p.groupTempId || p.tempId || p.id || `group-${i + 1}`;
        if (!map.has(id)) map.set(id, { tempId: id, title: p.title, passages: [] });
        map.get(id).passages.push(p);
      }
      groups = [...map.values()];
    }
    groups = (groups || []).map((g: any, i: number) => {
      if (!g || !Array.isArray(g.passages)) throw new BadRequestException('Nhóm bài tập phải có danh sách passages.');
      const id = g.tempId || g.id || `group-${i + 1}`;
      return { ...g, id, tempId: id, passages: g.passages.map((p: any, pi: number) => {
        if (!p || typeof p !== 'object') throw new BadRequestException('Đoạn văn không hợp lệ.');
        const pid = p.tempId || p.id || `${id}-passage-${pi + 1}`;
        return { ...p, id: pid, tempId: pid, type: p.type || 'TEXT', content: p.content || '' };
      }) };
    });
    questions = questions.map((q: any, i: number) => {
      if (!q || typeof q !== 'object') throw new BadRequestException('Câu hỏi không hợp lệ.');
      if (q.passageGroupId || q.passageId) throw new BadRequestException('Import sử dụng liên kết nhóm trong bản soạn, không sử dụng ID bài đọc đã lưu.');
      return { ...q, order: q.order ?? i + 1 };
    });
    const errors = validateImportDraft({ groups, questions }, part).filter((issue) => issue.severity === 'error');
    if (errors.length) throw new BadRequestException(errors.map((issue) => issue.message));
    const batchId = body.batchId;
    const preserveSourceOrder = body.preserveSourceOrder === true;
    if (body.preserveSourceOrder !== undefined && typeof body.preserveSourceOrder !== 'boolean') throw new BadRequestException('preserveSourceOrder phải là boolean.');
    if (preserveSourceOrder) {
      const ranges = [[1, 6], [7, 31], [32, 70], [71, 100], [101, 130], [131, 146], [147, 200]];
      const [first, last] = ranges[part - 1];
      if (questions.some((q: any) => q.order < first || q.order > last)) throw new BadRequestException(`Số câu Part ${part} phải từ ${first} đến ${last}.`);
    }
    if (batchId !== undefined && (typeof batchId !== 'string' || !/^[a-zA-Z0-9-]{16,80}$/.test(batchId))) throw new BadRequestException('Mã lượt import không hợp lệ.');
    const fingerprint = createHash('sha256').update(JSON.stringify({ part, groups, questions, ...(preserveSourceOrder ? { preserveSourceOrder: true } : {}) })).digest('hex');
    const importLockKey = preserveSourceOrder ? `${examId}:source-part:${part}` : batchId ? `${examId}:${batchId}` : `${examId}:${fingerprint}`;
    if (this.inFlightImports.has(importLockKey)) {
      throw new BadRequestException('Lượt import này đang được xử lý, vui lòng đợi trong giây lát và không bấm gửi lại.');
    }
    this.inFlightImports.add(importLockKey);
    try {
      return await withPgTransaction(this.nativeDb,async()=>{await rows(this.nativeDb,sql`SELECT pg_advisory_xact_lock(hashtextextended(${"assessment-questions:"+examId},0))`);

      const findSavedBatch = async () => {
        if (!batchId) return null;
        const saved = await this.questionModel.select(sql`("exam_id" = ${String(examId)}) AND ("import_batch_id" = ${batchId})`, sql`ORDER BY "import_index" ASC NULLS FIRST`);
        if (!saved.length) return null;
        if (saved.length !== questions.length || saved.some((q) => q.importFingerprint !== fingerprint)) throw new BadRequestException('Lượt import đã tồn tại với dữ liệu khác hoặc chưa hoàn tất. Hãy tải lại đề để kiểm tra.');
        return { importedCount: saved.length, passageGroupsCount: new Set(saved.map((q) => q.passageGroupId?.toString()).filter(Boolean)).size, data: saved };
      };
      const savedBatch = await findSavedBatch();
      if (savedBatch) {
        const jobId = this.learning?.sourceJob(batchId);
        const learning = jobId ? await this.learning!.enqueue({ kind: 'part', jobId, examId, after: { part, groups, questions }, reason: 'saved-ai-import' }) : undefined;
        return { ...savedBatch, learning };
      }
      if (preserveSourceOrder && await this.questionModel.one(sql`("exam_id" = ${String(examId)}) AND ("order"=ANY(${questions.map((q: any) => q.order)}::double precision[]))`)) {
        throw new BadRequestException('Đề đã có số câu trong Part này. Không thể ghi đè; hãy kiểm tra nội dung đã lưu.');
      }
      // Validate every document before writing groups, including PostgreSQL repository field constraints.
      for (const q of questions) {
        this.validateQuestion({ ...q,examId,section,part });
      }
      const highest = await this.questionModel.one(sql`("exam_id" = ${String(examId)})`, sql`ORDER BY "order" DESC NULLS LAST`);
      const highestGroup = groups.length ? await this.passageGroupModel.one(sql`("exam_id" = ${String(examId)})`, sql`ORDER BY "order" DESC NULLS LAST`) : null;
      const groupMap = new Map<string, string>();
      const passageMap = new Map<string, string>();
      const createdGroupIds: string[] = [];
      const questionIds = questions.map(() => newId());
      {
        for (const [gi, g] of groups.entries()) {
          const groupId = newId();
          createdGroupIds.push(groupId);
          await this.passageGroupModel.insert({ _id: groupId, examId: String(examId), part, section, title: g.title || `Part ${part} - Bài tập ${gi + 1}`, order: (highestGroup?.order || 0) + gi + 1 });
          groupMap.set(g.id, groupId);
          for (const [pi, p] of g.passages.entries()) {
            await this.passageModel.insert({ passageGroupId: groupId, type: p.type, content: p.content.trim(), audioUrl: p.audioUrl?.trim(), imageUrl: p.imageUrl?.trim(), order: pi + 1 });
            passageMap.set(p.id, groupId);
          }
        }
        const docs = questions.map((q: any, i: number) => ({
          _id: questionIds[i], examId: String(examId), section, part,
          passageGroupId: groupMap.get(q.passageGroupTempId) || passageMap.get(q.passageTempId),
          content: q.content.trim(), options: q.options.map((o: any) => ({ key: o.key, text: o.text.trim() })), correctAnswer: q.correctAnswer,
          explanation: q.explanation?.trim() || '', imageUrl: q.imageUrl?.trim(), audioUrl: q.audioUrl?.trim(),
          order: preserveSourceOrder ? q.order : (highest?.order || 0) + i + 1, isActive: q.isActive ?? true,
          ...(batchId ? { importBatchId: batchId, importIndex: i, importFingerprint: fingerprint } : {}),
          ...(preserveSourceOrder ? { sourceOrder: q.order } : {}) }));
        const inserted=[];for(const doc of docs)inserted.push(await this.questionModel.insert(doc));
        const jobId = this.learning?.sourceJob(batchId);
        const learning = jobId ? await this.learning!.enqueue({ kind: 'part', jobId, examId, after: { part, groups, questions }, reason: 'saved-ai-import' }) : undefined;
        return { importedCount: inserted.length, passageGroupsCount: createdGroupIds.length, data: inserted, learning };
      }
    
      });
    } finally {
      this.inFlightImports.delete(importLockKey);
    }
  }
}
