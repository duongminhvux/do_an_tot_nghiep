"use client";

import { useEffect, useState } from "react";
import { isAxiosError } from "axios";
import { skipToken, useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { audioService, type AudioAccent } from "@/services/audio.service";
import { wordService } from "@/services/vocabulary.service";
import type { QueryWordDto } from "@/types/vocabulary";

const wordsKey = ["words"] as const;

export function useAdminWords(params: QueryWordDto) {
  const queryClient = useQueryClient();
  const [audioJobId, setAudioJobId] = useState<string | null>(null);
  const list = useQuery({
    queryKey: [...wordsKey, params],
    queryFn: () => wordService.getAll(params),
  });
  const refreshWords = () => {
    void queryClient.invalidateQueries({ queryKey: wordsKey });
  };
  const toggleActive = useMutation({
    mutationFn: ({ id, nextActive }: { id: string; nextActive: boolean }) =>
      wordService.toggleActive(id, nextActive),
    onSuccess: refreshWords,
  });
  const bulkActive = useMutation({
    mutationFn: ({ ids, nextActive }: { ids: string[]; nextActive: boolean }) =>
      wordService.bulkToggleActive(ids, nextActive),
    onSuccess: refreshWords,
  });
  const bulkAudio = useMutation({
    mutationFn: ({ ids, accent }: { ids: string[]; accent: AudioAccent }) =>
      audioService.bulkVocabulary(ids, accent),
    onSuccess: (response) => {
      const id = response?.data?.jobId || response?.jobId;
      if (id) setAudioJobId(id);
    },
  });
  const job = useQuery({
    queryKey: ["audio-job", audioJobId],
    queryFn: audioJobId ? () => audioService.getVocabularyJob(audioJobId) : skipToken,
    refetchInterval: ({ state }) =>
      state.data?.state === "completed" || state.data?.state === "failed" ? false : 1000,
  });

  const audioJob = job.data;
  useEffect(() => {
    if (audioJob?.state === "completed") {
      void queryClient.invalidateQueries({ queryKey: wordsKey });
    }
  }, [audioJob, queryClient]);

  const error = bulkAudio.error;
  const message = isAxiosError<{ message?: unknown }>(error)
    ? error.response?.data?.message
    : undefined;
  const audioJobError = error
    ? (typeof message === "string" && message) || error.message || "Không thể tạo audio hàng loạt."
    : "";

  return { list, toggleActive, bulkActive, bulkAudio, audioJobId, audioJob, audioJobError };
}
