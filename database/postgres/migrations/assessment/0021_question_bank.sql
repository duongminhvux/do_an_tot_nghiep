-- Occurrence IDs keep their meaning in attempts, answers and external references.
-- Immutable bank versions own content. Legacy names are writable projections.
CREATE FUNCTION public.bank_source_metadata(body jsonb) RETURNS jsonb
LANGUAGE sql IMMUTABLE STRICT AS $$
  SELECT COALESCE(jsonb_object_agg(key,value),'{}'::jsonb)
  FROM jsonb_each(body) WHERE key IN ('legacyMongoId','__v')
$$;

CREATE FUNCTION public.bank_canonical(value jsonb, field text DEFAULT '') RETURNS jsonb
LANGUAGE plpgsql IMMUTABLE STRICT AS $$
DECLARE result jsonb;
BEGIN
  CASE jsonb_typeof(value)
    WHEN 'object' THEN
      SELECT COALESCE(jsonb_object_agg(key, public.bank_canonical(val,key)), '{}'::jsonb)
      INTO result FROM jsonb_each(value) AS x(key,val)
      WHERE NOT (field='audio_meta' AND key IN ('generatedAt','generated_at'));
    WHEN 'array' THEN
      SELECT COALESCE(jsonb_agg(public.bank_canonical(val) ORDER BY ord), '[]'::jsonb)
      INTO result FROM jsonb_array_elements(value) WITH ORDINALITY AS x(val,ord);
    WHEN 'string' THEN
      IF field IN ('content','text','explanation','transcript') AND (value #>> '{}') !~ '[<>]' THEN
        result := to_jsonb(regexp_replace(replace(value #>> '{}',E'\r\n',E'\n'),'^[[:space:]]+|[[:space:]]+$','','g'));
      ELSE result := value;
      END IF;
    ELSE result := value;
  END CASE;
  RETURN result;
END $$;

-- Keep internal spaces, markup, ordered options and all media identities intact.
-- Trim only outer prose whitespace and normalize line endings in plain strings.
CREATE FUNCTION public.bank_fingerprint(body jsonb) RETURNS text
LANGUAGE sql IMMUTABLE STRICT AS $$
  SELECT encode(sha256(convert_to(public.bank_canonical(body)::text,'UTF8')), 'hex')
$$;

CREATE FUNCTION public.bank_put(target regclass, content jsonb, previous uuid DEFAULT NULL)
RETURNS uuid LANGUAGE plpgsql AS $$
DECLARE found_id uuid; fingerprint text := public.bank_fingerprint(content);
BEGIN
  EXECUTE format('INSERT INTO %s AS b (body, content_hash, previous_version_id)
    VALUES ($1,$2,$3) ON CONFLICT (content_hash) DO UPDATE SET content_hash=EXCLUDED.content_hash
    WHERE public.bank_canonical(b.body)=public.bank_canonical(EXCLUDED.body) RETURNING id', target)
    INTO found_id USING content, fingerprint, previous;
  IF found_id IS NULL THEN RAISE EXCEPTION 'Question bank hash collision'; END IF;
  RETURN found_id;
END $$;

CREATE TABLE public.question_bank (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  body jsonb NOT NULL,
  content_hash text NOT NULL UNIQUE,
  previous_version_id uuid REFERENCES public.question_bank(id) ON DELETE RESTRICT,
  archived_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now()
);
ALTER TABLE public.questions RENAME TO exam_questions;
ALTER TABLE public.exam_questions ADD COLUMN question_version_id uuid REFERENCES public.question_bank(id) ON DELETE RESTRICT;
ALTER TABLE public.exam_questions DISABLE TRIGGER publication_child;
ALTER TABLE public.exam_questions DISABLE TRIGGER trg_questions_updated_at;
ALTER TABLE public.exam_questions ADD COLUMN source_metadata jsonb NOT NULL DEFAULT '{}'::jsonb;
UPDATE public.exam_questions r SET source_metadata = public.bank_source_metadata(r.payload);
WITH content AS (
  SELECT DISTINCT ON (fingerprint) body, fingerprint FROM (
    SELECT r.id, v.body, public.bank_fingerprint(v.body) AS fingerprint
    FROM public.exam_questions r CROSS JOIN LATERAL
    (SELECT to_jsonb(r) - ARRAY['id','exam_id','passage_group_id','order','import_batch_id','import_index','import_fingerprint','source_order','is_active','created_at','updated_at','question_version_id','source_metadata','payload'] || jsonb_build_object('payload',r.payload - ARRAY['legacyMongoId','__v']) AS body) v
  ) candidates ORDER BY fingerprint,id
)
INSERT INTO public.question_bank(body, content_hash)
SELECT body, fingerprint FROM content;
UPDATE public.exam_questions r SET question_version_id=b.id
FROM public.question_bank b WHERE b.content_hash=public.bank_fingerprint(to_jsonb(r) - ARRAY['id','exam_id','passage_group_id','order','import_batch_id','import_index','import_fingerprint','source_order','is_active','created_at','updated_at','question_version_id','source_metadata','payload'] || jsonb_build_object('payload',r.payload - ARRAY['legacyMongoId','__v']));
ALTER TABLE public.exam_questions ALTER COLUMN question_version_id SET NOT NULL;
ALTER TABLE public.exam_questions
  DROP COLUMN "section",
  DROP COLUMN "part",
  DROP COLUMN "content",
  DROP COLUMN "options",
  DROP COLUMN "correct_answer",
  DROP COLUMN "explanation",
  DROP COLUMN "image_url",
  DROP COLUMN "audio_url",
  DROP COLUMN "audio_meta",
  DROP COLUMN "payload";
ALTER TABLE public.exam_questions ENABLE TRIGGER publication_child;
ALTER TABLE public.exam_questions ENABLE TRIGGER trg_questions_updated_at;
CREATE INDEX exam_questions_version_idx ON public.exam_questions (question_version_id);

CREATE VIEW public.questions AS
SELECT r."id", r."exam_id", r."passage_group_id", r."order", r."import_batch_id", r."import_index", r."import_fingerprint", r."source_order", r."is_active", r."created_at", r."updated_at",
  c."section", c."part", c."content", c."options", c."correct_answer", c."explanation", c."image_url", c."audio_url", c."audio_meta", c.payload || r.source_metadata AS payload
FROM public.exam_questions r JOIN public.question_bank b ON b.id=r.question_version_id
CROSS JOIN LATERAL jsonb_to_record(b.body) AS c(
  "section" text, "part" double precision, "content" text, "options" jsonb, "correct_answer" text, "explanation" text, "image_url" text, "audio_url" text, "audio_meta" jsonb, "payload" jsonb
);
ALTER VIEW public.questions ALTER COLUMN id SET DEFAULT gen_random_uuid();
ALTER VIEW public.questions ALTER COLUMN payload SET DEFAULT '{}'::jsonb;
ALTER VIEW public.questions ALTER COLUMN created_at SET DEFAULT now();
ALTER VIEW public.questions ALTER COLUMN updated_at SET DEFAULT now();

CREATE FUNCTION public.write_questions_occurrence() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE version_id uuid; previous_id uuid; saved public.exam_questions%ROWTYPE; content jsonb;
BEGIN
  IF TG_OP='DELETE' THEN
    DELETE FROM public.exam_questions WHERE id=OLD.id;
    IF NOT FOUND THEN RETURN NULL; END IF;
    RETURN OLD;
  END IF;
  IF TG_OP='UPDATE' THEN
    SELECT question_version_id INTO previous_id FROM public.exam_questions WHERE id=OLD.id FOR UPDATE;
    IF NOT FOUND THEN RETURN NULL; END IF;
    IF NEW.id IS DISTINCT FROM OLD.id THEN RAISE EXCEPTION 'Occurrence ID is immutable'; END IF;
  END IF;
  NEW.payload := COALESCE(NEW.payload,'{}'::jsonb);
  content := (to_jsonb(NEW) - ARRAY['id','exam_id','passage_group_id','order','import_batch_id','import_index','import_fingerprint','source_order','is_active','created_at','updated_at'] - 'payload') || jsonb_build_object('payload',NEW.payload - ARRAY['legacyMongoId','__v']);
  IF NEW.section IS NULL OR NEW.part IS NULL OR NEW.options IS NULL OR NEW.correct_answer IS NULL THEN
    RAISE EXCEPTION 'Missing required TOEIC question fields' USING ERRCODE='23502';
  END IF;
  IF TG_OP='UPDATE' AND NEW.passage_group_id IS NOT DISTINCT FROM OLD.passage_group_id
      AND content IS NOT DISTINCT FROM ((to_jsonb(OLD) - ARRAY['id','exam_id','passage_group_id','order','import_batch_id','import_index','import_fingerprint','source_order','is_active','created_at','updated_at'] - 'payload') || jsonb_build_object('payload',OLD.payload - ARRAY['legacyMongoId','__v'])) THEN
    version_id := previous_id;
  ELSE
    IF NEW.passage_group_id IS NOT NULL THEN
      content := content || jsonb_build_object('passage_context',public.bank_passage_context(NEW.passage_group_id));
    END IF;
    version_id := public.bank_put('public.question_bank'::regclass,content,previous_id);
  END IF;
  IF TG_OP='INSERT' THEN
    INSERT INTO public.exam_questions ("id", "exam_id", "passage_group_id", "order", "import_batch_id", "import_index", "import_fingerprint", "source_order", "is_active", "created_at", "updated_at",question_version_id,source_metadata)
    VALUES (NEW."id", NEW."exam_id", NEW."passage_group_id", NEW."order", NEW."import_batch_id", NEW."import_index", NEW."import_fingerprint", NEW."source_order", NEW."is_active", NEW."created_at", NEW."updated_at",version_id,public.bank_source_metadata(NEW.payload)) RETURNING * INTO saved;
  ELSE
    UPDATE public.exam_questions SET "exam_id"=NEW."exam_id", "passage_group_id"=NEW."passage_group_id", "order"=NEW."order", "import_batch_id"=NEW."import_batch_id", "import_index"=NEW."import_index", "import_fingerprint"=NEW."import_fingerprint", "source_order"=NEW."source_order", "is_active"=NEW."is_active",
      question_version_id=version_id,source_metadata=public.bank_source_metadata(NEW.payload) WHERE id=OLD.id RETURNING * INTO saved;
  END IF;
  NEW.updated_at := saved.updated_at;
  RETURN NEW;
END $$;
CREATE TRIGGER write_occurrence INSTEAD OF INSERT OR UPDATE OR DELETE ON public.questions
FOR EACH ROW EXECUTE FUNCTION public.write_questions_occurrence();

CREATE TABLE public.passage_bank (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  body jsonb NOT NULL,
  content_hash text NOT NULL UNIQUE,
  previous_version_id uuid REFERENCES public.passage_bank(id) ON DELETE RESTRICT,
  archived_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now()
);
ALTER TABLE public.passages RENAME TO exam_passages;
ALTER TABLE public.exam_passages ADD COLUMN passage_version_id uuid REFERENCES public.passage_bank(id) ON DELETE RESTRICT;
ALTER TABLE public.exam_passages DISABLE TRIGGER publication_child;
ALTER TABLE public.exam_passages DISABLE TRIGGER trg_passages_updated_at;
ALTER TABLE public.exam_passages ADD COLUMN source_metadata jsonb NOT NULL DEFAULT '{}'::jsonb;
UPDATE public.exam_passages r SET source_metadata = public.bank_source_metadata(r.payload);
WITH content AS (
  SELECT DISTINCT ON (fingerprint) body, fingerprint FROM (
    SELECT r.id, v.body, public.bank_fingerprint(v.body) AS fingerprint
    FROM public.exam_passages r CROSS JOIN LATERAL
    (SELECT to_jsonb(r) - ARRAY['id','passage_group_id','order','created_at','updated_at','passage_version_id','source_metadata','payload'] || jsonb_build_object('payload',r.payload - ARRAY['legacyMongoId','__v']) AS body) v
  ) candidates ORDER BY fingerprint,id
)
INSERT INTO public.passage_bank(body, content_hash)
SELECT body, fingerprint FROM content;
UPDATE public.exam_passages r SET passage_version_id=b.id
FROM public.passage_bank b WHERE b.content_hash=public.bank_fingerprint(to_jsonb(r) - ARRAY['id','passage_group_id','order','created_at','updated_at','passage_version_id','source_metadata','payload'] || jsonb_build_object('payload',r.payload - ARRAY['legacyMongoId','__v']));
ALTER TABLE public.exam_passages ALTER COLUMN passage_version_id SET NOT NULL;
ALTER TABLE public.exam_passages
  DROP COLUMN "type",
  DROP COLUMN "content",
  DROP COLUMN "audio_url",
  DROP COLUMN "audio_meta",
  DROP COLUMN "image_url",
  DROP COLUMN "payload";
ALTER TABLE public.exam_passages ENABLE TRIGGER publication_child;
ALTER TABLE public.exam_passages ENABLE TRIGGER trg_passages_updated_at;
CREATE INDEX exam_passages_version_idx ON public.exam_passages (passage_version_id);

CREATE VIEW public.passages AS
SELECT r."id", r."passage_group_id", r."order", r."created_at", r."updated_at",
  c."type", c."content", c."audio_url", c."audio_meta", c."image_url", c.payload || r.source_metadata AS payload
FROM public.exam_passages r JOIN public.passage_bank b ON b.id=r.passage_version_id
CROSS JOIN LATERAL jsonb_to_record(b.body) AS c(
  "type" text, "content" text, "audio_url" text, "audio_meta" jsonb, "image_url" text, "payload" jsonb
);
ALTER VIEW public.passages ALTER COLUMN id SET DEFAULT gen_random_uuid();
ALTER VIEW public.passages ALTER COLUMN payload SET DEFAULT '{}'::jsonb;
ALTER VIEW public.passages ALTER COLUMN created_at SET DEFAULT now();
ALTER VIEW public.passages ALTER COLUMN updated_at SET DEFAULT now();

CREATE FUNCTION public.write_passages_occurrence() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE version_id uuid; previous_id uuid; saved public.exam_passages%ROWTYPE; content jsonb;
BEGIN
  IF TG_OP='DELETE' THEN
    DELETE FROM public.exam_passages WHERE id=OLD.id;
    IF NOT FOUND THEN RETURN NULL; END IF;
    RETURN OLD;
  END IF;
  IF TG_OP='UPDATE' THEN
    SELECT passage_version_id INTO previous_id FROM public.exam_passages WHERE id=OLD.id FOR UPDATE;
    IF NOT FOUND THEN RETURN NULL; END IF;
    IF NEW.id IS DISTINCT FROM OLD.id THEN RAISE EXCEPTION 'Occurrence ID is immutable'; END IF;
  END IF;
  NEW.payload := COALESCE(NEW.payload,'{}'::jsonb);
  content := (to_jsonb(NEW) - ARRAY['id','passage_group_id','order','created_at','updated_at'] - 'payload') || jsonb_build_object('payload',NEW.payload - ARRAY['legacyMongoId','__v']);
  IF NEW.type IS NULL THEN RAISE EXCEPTION 'Missing passage type' USING ERRCODE='23502'; END IF;
  IF TG_OP='UPDATE' AND content IS NOT DISTINCT FROM ((to_jsonb(OLD) - ARRAY['id','passage_group_id','order','created_at','updated_at'] - 'payload') || jsonb_build_object('payload',OLD.payload - ARRAY['legacyMongoId','__v'])) THEN
    version_id := previous_id;
  ELSE
    version_id := public.bank_put('public.passage_bank'::regclass,content,previous_id);
  END IF;
  IF TG_OP='INSERT' THEN
    INSERT INTO public.exam_passages ("id", "passage_group_id", "order", "created_at", "updated_at",passage_version_id,source_metadata)
    VALUES (NEW."id", NEW."passage_group_id", NEW."order", NEW."created_at", NEW."updated_at",version_id,public.bank_source_metadata(NEW.payload)) RETURNING * INTO saved;
  ELSE
    UPDATE public.exam_passages SET "passage_group_id"=NEW."passage_group_id", "order"=NEW."order",
      passage_version_id=version_id,source_metadata=public.bank_source_metadata(NEW.payload) WHERE id=OLD.id RETURNING * INTO saved;
  END IF;
  NEW.updated_at := saved.updated_at;
  RETURN NEW;
END $$;
CREATE TRIGGER write_occurrence INSTEAD OF INSERT OR UPDATE OR DELETE ON public.passages
FOR EACH ROW EXECUTE FUNCTION public.write_passages_occurrence();

-- After the rename, passage writes still invalidate only their owning exam.
CREATE OR REPLACE FUNCTION public.publication_invalidate_exam() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE old_exam uuid; new_exam uuid; previous_setting text;
BEGIN
  IF TG_TABLE_NAME='exam_passages' THEN
    IF TG_OP<>'INSERT' THEN SELECT exam_id INTO old_exam FROM public.passagegroups WHERE id=OLD.passage_group_id; END IF;
    IF TG_OP<>'DELETE' THEN SELECT exam_id INTO new_exam FROM public.passagegroups WHERE id=NEW.passage_group_id; END IF;
  ELSE
    IF TG_OP<>'INSERT' THEN old_exam:=OLD.exam_id; END IF;
    IF TG_OP<>'DELETE' THEN new_exam:=NEW.exam_id; END IF;
  END IF;
  previous_setting:=current_setting('vocalearn.publication_transition',true);
  PERFORM set_config('vocalearn.publication_transition','1',true);
  UPDATE public.exams SET publication_status='DRAFT',publication_revision=publication_revision+1,publication_validation=NULL
    WHERE id=old_exam OR id=new_exam;
  PERFORM set_config('vocalearn.publication_transition',COALESCE(previous_setting,''),true);
  RETURN NULL;
END $$;

-- NOT VALID keeps pre-existing orphan records readable for reconciliation.
-- PostgreSQL enforces these relationships for all new writes.
ALTER TABLE public.exam_questions ADD CONSTRAINT exam_questions_exam_fk
  FOREIGN KEY (exam_id) REFERENCES public.exams(id) ON DELETE CASCADE NOT VALID;
ALTER TABLE public.passagegroups ADD CONSTRAINT passagegroups_exam_fk
  FOREIGN KEY (exam_id) REFERENCES public.exams(id) ON DELETE CASCADE NOT VALID;
ALTER TABLE public.passagegroups ADD CONSTRAINT passagegroups_id_exam_unique UNIQUE(id,exam_id);
ALTER TABLE public.exam_questions ADD CONSTRAINT exam_questions_exam_group_fk
  FOREIGN KEY (passage_group_id,exam_id) REFERENCES public.passagegroups(id,exam_id) ON DELETE CASCADE NOT VALID;
ALTER TABLE public.exam_passages ADD CONSTRAINT exam_passages_group_fk
  FOREIGN KEY (passage_group_id) REFERENCES public.passagegroups(id) ON DELETE CASCADE NOT VALID;

-- The immutable group version is identified by the complete ordered content of its members.
CREATE TABLE public.question_bank_groups (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  body jsonb NOT NULL,
  content_hash text NOT NULL UNIQUE,
  previous_version_id uuid REFERENCES public.question_bank_groups(id) ON DELETE RESTRICT,
  archived_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now()
);
ALTER TABLE public.passagegroups ADD COLUMN bank_group_id uuid REFERENCES public.question_bank_groups(id) ON DELETE RESTRICT;
CREATE INDEX passagegroups_bank_group_idx ON public.passagegroups(bank_group_id);

CREATE FUNCTION public.bank_passage_context(group_id uuid) RETURNS text
LANGUAGE sql STABLE STRICT AS $$
  SELECT public.bank_fingerprint(COALESCE(jsonb_agg(b.content_hash ORDER BY p."order" NULLS FIRST,p.id),'[]'::jsonb))
  FROM public.exam_passages p JOIN public.passage_bank b ON b.id=p.passage_version_id
  WHERE p.passage_group_id=group_id
$$;

CREATE FUNCTION public.refresh_bank_group(group_id uuid) RETURNS void LANGUAGE plpgsql AS $$
DECLARE g public.passagegroups%ROWTYPE; next_id uuid; definition jsonb; context_hash text; previous_setting text;
BEGIN
  SELECT * INTO g FROM public.passagegroups WHERE id=group_id FOR NO KEY UPDATE;
  IF NOT FOUND THEN RETURN; END IF;
  context_hash := public.bank_passage_context(g.id);
  previous_setting := current_setting('vocalearn.refreshing_bank_group',true);
  PERFORM set_config('vocalearn.refreshing_bank_group','1',true);
  UPDATE public.exam_questions q
  SET question_version_id = public.bank_put('public.question_bank'::regclass,
      b.body || jsonb_build_object('passage_context',context_hash),b.id)
  FROM public.question_bank b
  WHERE q.passage_group_id=g.id AND b.id=q.question_version_id
    AND (b.body->>'passage_context') IS DISTINCT FROM context_hash;
  PERFORM set_config('vocalearn.refreshing_bank_group',COALESCE(previous_setting,''),true);
  SELECT jsonb_build_object('part',g.part,'section',g.section,'title',g.title,'payload',g.payload - ARRAY['legacyMongoId','__v'],
    'passages', COALESCE((
      SELECT jsonb_agg(b.content_hash ORDER BY p."order" NULLS FIRST,p.id)
      FROM public.exam_passages p JOIN public.passage_bank b ON b.id=p.passage_version_id
      WHERE p.passage_group_id=g.id), '[]'::jsonb),
    'questions', COALESCE((
      SELECT jsonb_agg(b.content_hash ORDER BY q."order" NULLS FIRST,q.id)
      FROM public.exam_questions q JOIN public.question_bank b ON b.id=q.question_version_id
      WHERE q.passage_group_id=g.id), '[]'::jsonb))
  INTO definition;
  IF EXISTS(SELECT 1 FROM public.question_bank_groups WHERE id=g.bank_group_id AND body=definition) THEN RETURN; END IF;
  next_id := public.bank_put('public.question_bank_groups'::regclass,definition,g.bank_group_id);
  UPDATE public.passagegroups SET bank_group_id=next_id WHERE id=g.id;
END $$;

ALTER TABLE public.passagegroups DISABLE TRIGGER publication_child;
ALTER TABLE public.passagegroups DISABLE TRIGGER trg_passagegroups_updated_at;
ALTER TABLE public.exam_questions DISABLE TRIGGER publication_child;
ALTER TABLE public.exam_questions DISABLE TRIGGER trg_questions_updated_at;
SELECT public.refresh_bank_group(id) FROM public.passagegroups;
ALTER TABLE public.exam_questions ENABLE TRIGGER trg_questions_updated_at;
ALTER TABLE public.exam_questions ENABLE TRIGGER publication_child;
ALTER TABLE public.passagegroups ENABLE TRIGGER trg_passagegroups_updated_at;
ALTER TABLE public.passagegroups ENABLE TRIGGER publication_child;

CREATE FUNCTION public.refresh_bank_group_on_write() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE old_group uuid; new_group uuid;
BEGIN
  IF current_setting('vocalearn.refreshing_bank_group',true)='1' THEN RETURN NULL; END IF;
  IF TG_TABLE_NAME = 'passagegroups' THEN
    PERFORM public.refresh_bank_group(NEW.id);
  ELSE
    IF TG_OP <> 'INSERT' THEN old_group := OLD.passage_group_id; END IF;
    IF TG_OP <> 'DELETE' THEN new_group := NEW.passage_group_id; END IF;
    IF old_group IS NOT NULL THEN PERFORM public.refresh_bank_group(old_group); END IF;
    IF new_group IS NOT NULL AND new_group IS DISTINCT FROM old_group THEN
      PERFORM public.refresh_bank_group(new_group);
    END IF;
  END IF;
  RETURN NULL;
END $$;
CREATE TRIGGER refresh_bank_groups AFTER INSERT OR UPDATE OF title,part,section,payload ON public.passagegroups
FOR EACH ROW EXECUTE FUNCTION public.refresh_bank_group_on_write();
CREATE TRIGGER refresh_bank_groups AFTER INSERT OR UPDATE OR DELETE ON public.exam_passages
FOR EACH ROW EXECUTE FUNCTION public.refresh_bank_group_on_write();
CREATE TRIGGER refresh_bank_groups AFTER INSERT OR UPDATE OR DELETE ON public.exam_questions
FOR EACH ROW EXECUTE FUNCTION public.refresh_bank_group_on_write();

-- Preserve historical collisions; new links have unique bank versions and slots.
ALTER TABLE public.exam_questions
  ADD COLUMN legacy_duplicate_version boolean NOT NULL DEFAULT false,
  ADD COLUMN legacy_duplicate_slot boolean NOT NULL DEFAULT false;
ALTER TABLE public.exam_questions DISABLE TRIGGER USER;
WITH ranked AS (
  SELECT id, row_number() OVER (PARTITION BY exam_id,question_version_id ORDER BY id) AS versions,
     row_number() OVER (PARTITION BY exam_id,"order" ORDER BY id) AS slots
  FROM public.exam_questions
)
UPDATE public.exam_questions q SET legacy_duplicate_version=ranked.versions>1,
  legacy_duplicate_slot=q."order" IS NOT NULL AND ranked.slots>1
FROM ranked WHERE q.id=ranked.id AND (ranked.versions>1 OR ranked.slots>1);
ALTER TABLE public.exam_questions ENABLE TRIGGER USER;
CREATE UNIQUE INDEX exam_questions_unique_version
  ON public.exam_questions(exam_id,question_version_id) WHERE NOT legacy_duplicate_version;
CREATE UNIQUE INDEX exam_questions_unique_slot
  ON public.exam_questions(exam_id,"order") WHERE "order" IS NOT NULL AND NOT legacy_duplicate_slot;
CREATE FUNCTION public.clean_legacy_question_flags() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF NEW.exam_id IS DISTINCT FROM OLD.exam_id OR NEW."order" IS DISTINCT FROM OLD."order" THEN
    NEW.legacy_duplicate_slot := false;
  END IF;
  IF NEW.exam_id IS DISTINCT FROM OLD.exam_id OR NEW.question_version_id IS DISTINCT FROM OLD.question_version_id THEN
    NEW.legacy_duplicate_version := false;
  END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER clean_legacy_question_flags BEFORE UPDATE ON public.exam_questions
FOR EACH ROW EXECUTE FUNCTION public.clean_legacy_question_flags();

CREATE INDEX question_bank_question_prompt ON public.question_bank
  ((body->>'part'), (public.bank_canonical(body->'content','content')));
CREATE INDEX question_bank_image ON public.question_bank ((body->>'image_url'));
CREATE INDEX passage_bank_image ON public.passage_bank ((body->>'image_url'));
