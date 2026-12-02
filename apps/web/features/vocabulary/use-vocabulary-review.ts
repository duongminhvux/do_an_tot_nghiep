"use client";

import { useMemo } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useAppSelector } from "@/redux/hooks";
import { learningService } from "@/services/learning.service";
import { mistakesService } from "@/services/mistakes.service";
import { savedWordsService } from "@/services/saved-words.service";
import type { SrsRatingType } from "@/types/learning";
import type { WordDetail } from "@/types/vocabulary";

export function useVocabularyReview(
  mistakeId: string | null,
  practiceWord: string | null,
  scope: string | null,
  practiceSearch: string | null,
) {
  const viewerId = useAppSelector((state) => state.auth.user?._id);
  const queryClient = useQueryClient();
  const due = useQuery({
    queryKey: ["due-reviews", viewerId, mistakeId, practiceWord, scope, practiceSearch],
    refetchOnWindowFocus: false,
    queryFn: async () =>
      mistakeId
        ? mistakesService.reviewWord(mistakeId)
        : practiceWord || scope
          ? learningService.getPracticeWords({
              wordId: practiceWord || undefined,
              status: scope || "ALL",
              search: practiceSearch || undefined,
            })
          : learningService.getDueReviews(50),
  });
  const savedIds = useQuery({
    queryKey: ["saved-words-ids"],
    queryFn: savedWordsService.getSavedIds,
  });
  const wordsList = useMemo(() => {
    const result = due.data;
    const items = Array.isArray(result) ? result : result?.data;
    if (!Array.isArray(items)) return [];
    return items
      .map(({ wordId }): unknown => wordId)
      .filter((word): word is WordDetail =>
        typeof word === "object" && word !== null && "_id" in word && typeof word._id === "string" && Boolean(word._id),
      );
  }, [due.data]);

  const recordMutation = useMutation({
    mutationFn: ({ wordId, rating }: { wordId: string; rating: SrsRatingType }) =>
      learningService.recordReview(wordId, rating),
    onSuccess: () => {
      // The active review queue stays stable while the learner rates cards.
      void queryClient.invalidateQueries({ queryKey: ["due-reviews-check"] });
      void queryClient.invalidateQueries({ queryKey: ["dashboard-study-stats"] });
      void queryClient.invalidateQueries({ queryKey: ["word-library"] });
      void queryClient.invalidateQueries({ queryKey: ["review-stats"] });
    },
  });

  return { due, savedIds, wordsList, recordMutation };
}
