ALTER TABLE public.attempts ALTER COLUMN exam_id DROP NOT NULL;
ALTER TABLE public.attempts ADD COLUMN generated_variant text;

ALTER TABLE public.attempts ADD CONSTRAINT attempts_exam_source_check CHECK (
  (generated_variant IS NULL AND exam_id IS NOT NULL)
  OR
  (generated_variant IS NOT NULL AND generated_variant IN ('FULL', 'MOCK')
    AND exam_id IS NULL AND exam_snapshot IS NOT NULL)
);

CREATE UNIQUE INDEX attempts_open_generated_variant_idx
  ON public.attempts (user_id, generated_variant)
  WHERE generated_variant IS NOT NULL AND status = 'IN_PROGRESS';
