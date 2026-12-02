"use client";

import { isAxiosError } from "axios";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { pdfAiService, type PdfAiReviewStatus } from "@/services/pdf-ai.service";

const corpusKey = ["pdf-ai", "learning"] as const;

type LearningAction =
  | { type: "review"; id: string; status: PdfAiReviewStatus; note: string }
  | { type: "retry-transfer" };

function errorMessage(error: unknown) {
  if (isAxiosError<{ message?: unknown }>(error)) {
    const message = error.response?.data?.message;
    if (typeof message === "string" && message) return message;
  }
  return error instanceof Error && error.message
    ? error.message
    : "Không tải được dữ liệu.";
}

export function usePdfAiLearning() {
  const queryClient = useQueryClient();
  const corpus = useQuery({
    queryKey: corpusKey,
    queryFn: pdfAiService.getLearningCorpus,
    retry: false,
    refetchOnMount: "always",
  });
  const mutation = useMutation({
    mutationFn: (action: LearningAction) =>
      action.type === "review"
        ? pdfAiService.reviewLearningSample(action.id, action.status, action.note)
        : pdfAiService.retryLearningTransfer(),
    onSuccess: () => queryClient.invalidateQueries({ queryKey: corpusKey }),
  });
  const error = mutation.error ?? corpus.error;
  return {
    data: corpus.data,
    error: error ? errorMessage(error) : "",
    busy: mutation.isPending,
    review: (id: string, status: PdfAiReviewStatus, note: string) =>
      mutation.mutate({ type: "review", id, status, note }),
    retryTransfer: () => mutation.mutate({ type: "retry-transfer" }),
  };
}
