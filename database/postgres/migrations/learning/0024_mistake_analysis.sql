CREATE TABLE public.learning_mistake_analysis (
  user_id uuid PRIMARY KEY,
  analyzed_until timestamptz,
  analysis jsonb,
  analyzed_at timestamptz,
  retry_after timestamptz
);

CREATE INDEX learning_mistakes_pending_recent
  ON public.learning_mistakes(last_wrong_at DESC, user_id)
  WHERE wrong_count > reviewed_count;
