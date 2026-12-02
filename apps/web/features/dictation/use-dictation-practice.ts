"use client";

import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { dictationService } from "@/services/dictation.service";
import { savedWordsService } from "@/services/saved-words.service";
import type { DictationLessonDetail, DictationProgress } from "@/types/dictation";

type PracticeTarget = { slug: string; lessonId: string };
const detailKey = (slug: string) => ["dictation-detail", slug] as const;

export function useDictationPractice(slug: string) {
  const queryClient = useQueryClient();
  const detail = useQuery({
    queryKey: detailKey(slug),
    queryFn: ({ signal }) => dictationService.getBySlug(slug, signal),
    enabled: Boolean(slug),
  });

  const updateProgress = async (progress: DictationProgress, target: PracticeTarget) => {
    const queryKey = detailKey(target.slug);
    // A detail refetch started before this write may still contain the old progress.
    await queryClient.cancelQueries({ queryKey, exact: true });
    queryClient.setQueryData<DictationLessonDetail>(queryKey, (lesson) =>
      lesson?._id === target.lessonId ? { ...lesson, progress } : lesson,
    );
    void queryClient.invalidateQueries({ queryKey: ["dictation-topics"] });
    void queryClient.invalidateQueries({ queryKey: ["dictation-topic"] });
    void queryClient.invalidateQueries({ queryKey: ["dictation-progress-overview"] });
  };

  const attemptMutation = useMutation({
    mutationFn: ({ lessonId, index, answer }: PracticeTarget & { index: number; answer: string }) =>
      dictationService.checkAnswer(lessonId, index, answer),
    onSuccess: updateProgress,
  });
  const revealMutation = useMutation({
    mutationFn: ({ lessonId, index }: PracticeTarget & { index: number }) =>
      dictationService.revealSegment(lessonId, index),
    onSuccess: updateProgress,
  });
  const transcriptMutation = useMutation({
    mutationFn: ({ lessonId }: PracticeTarget) =>
      dictationService.revealTranscript(lessonId),
    onSuccess: updateProgress,
  });
  const saveWordMutation = useMutation({
    mutationFn: (args: Parameters<typeof savedWordsService.savePersonal>) =>
      savedWordsService.savePersonal(...args),
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: ["saved-words"] });
    },
  });

  return { detail, attemptMutation, revealMutation, transcriptMutation, saveWordMutation };
}
