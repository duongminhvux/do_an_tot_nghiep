-- Run against a disposable assessment database after applying migration 0021.
BEGIN;
DO $$
DECLARE
  exam_a uuid;
  exam_b uuid;
  item_a uuid;
  item_b uuid;
  group_a uuid;
  group_b uuid;
  passage_b uuid;
  group_question_a uuid;
  attempt_id uuid;
  version_id uuid;
  group_version uuid;
  options jsonb := '[{"key":"A","text":"yes"},{"key":"B","text":"no"}]';
BEGIN
  INSERT INTO public.exams(name,slug,type) VALUES ('Bank Test A','bank-test-a','TOEIC') RETURNING id INTO exam_a;
  INSERT INTO public.exams(name,slug,type) VALUES ('Bank Test B','bank-test-b','TOEIC') RETURNING id INTO exam_b;
  INSERT INTO public.questions(exam_id,section,part,content,options,correct_answer,"order",payload)
  VALUES(exam_a,'READING',5,'One prompt',options,'A',1,'{"legacyMongoId":"a"}') RETURNING id INTO item_a;
  INSERT INTO public.questions(exam_id,section,part,content,options,correct_answer,"order",payload)
  VALUES(exam_b,'READING',5,'  One prompt  ',options,'A',1,'{"legacyMongoId":"b"}') RETURNING id INTO item_b;
  SELECT question_version_id INTO version_id FROM public.exam_questions WHERE id=item_a;
  IF (SELECT question_version_id FROM public.exam_questions WHERE id=item_b) IS DISTINCT FROM version_id OR
    (SELECT payload->>'legacyMongoId' FROM public.questions WHERE id=item_b) IS DISTINCT FROM 'b' THEN
    RAISE EXCEPTION 'Deduplication lost the shared version or occurrence metadata';
  END IF;

  BEGIN
    INSERT INTO public.exam_questions(exam_id,question_version_id,"order") VALUES(exam_a,version_id,2);
    RAISE EXCEPTION 'Duplicate question accepted';
  EXCEPTION WHEN unique_violation THEN NULL;
  END;

  INSERT INTO public.attempts(user_id,exam_id,started_at,question_snapshot,answers)
    VALUES(gen_random_uuid(),exam_a,now(),jsonb_build_array(jsonb_build_object('_id',item_a,'correctAnswer','A')),
      jsonb_build_object(item_a::text,'A')) RETURNING id INTO attempt_id;
  UPDATE public.questions SET correct_answer='B' WHERE id=item_a;
  IF (SELECT correct_answer FROM public.questions WHERE id=item_b) <> 'A' OR
     (SELECT question_snapshot->0->>'correctAnswer' FROM public.attempts WHERE id=attempt_id) <> 'A' OR
     NOT EXISTS(SELECT 1 FROM public.question_bank b JOIN public.exam_questions q ON q.question_version_id=b.id
       WHERE q.id=item_a AND b.previous_version_id=version_id) THEN
    RAISE EXCEPTION 'Editing a question altered the other exam or the attempt snapshot';
  END IF;
  DELETE FROM public.questions WHERE id=item_a;
  IF NOT EXISTS(SELECT 1 FROM public.questions WHERE id=item_b) THEN RAISE EXCEPTION 'Detach affected another exam'; END IF;

  INSERT INTO public.passagegroups(exam_id,part,section,title,"order")
    VALUES(exam_a,3,'LISTENING','A discussion',1) RETURNING id INTO group_a;
  INSERT INTO public.passagegroups(exam_id,part,section,title,"order")
    VALUES(exam_b,3,'LISTENING','A discussion',8) RETURNING id INTO group_b;
  INSERT INTO public.passages(passage_group_id,type,content,audio_url,"order")
    VALUES(group_a,'AUDIO','The dialogue','/stable/audio-a.mp3',1);
  INSERT INTO public.passages(passage_group_id,type,content,audio_url,"order")
    VALUES(group_b,'AUDIO','The dialogue','/stable/audio-a.mp3',1) RETURNING id INTO passage_b;
  INSERT INTO public.questions(exam_id,passage_group_id,section,part,content,options,correct_answer,"order")
    VALUES(exam_a,group_a,'LISTENING',3,'Who is speaking?',options,'A',5) RETURNING id INTO group_question_a;
  INSERT INTO public.questions(exam_id,passage_group_id,section,part,content,options,correct_answer,"order")
    VALUES(exam_b,group_b,'LISTENING',3,'Who is speaking?',options,'A',9);
  SELECT bank_group_id INTO group_version FROM public.passagegroups WHERE id=group_a;
  IF (SELECT bank_group_id FROM public.passagegroups WHERE id=group_b) IS DISTINCT FROM group_version THEN
    RAISE EXCEPTION 'Identical group did not reuse its version';
  END IF;
  SELECT question_version_id INTO version_id FROM public.exam_questions WHERE id=group_question_a;
  UPDATE public.passages SET audio_url='/stable/audio-b.mp3' WHERE id=passage_b;
  IF (SELECT bank_group_id FROM public.passagegroups WHERE id=group_b) IS NOT DISTINCT FROM group_version OR
     (SELECT bank_group_id FROM public.passagegroups WHERE id=group_a) IS DISTINCT FROM group_version OR
     (SELECT question_version_id FROM public.exam_questions WHERE passage_group_id=group_b) IS NOT DISTINCT FROM version_id THEN
    RAISE EXCEPTION 'Changing media did not isolate the group and contextual question versions';
  END IF;
END $$;
ROLLBACK;
