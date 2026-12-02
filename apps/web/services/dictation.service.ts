import apiClient from '@/lib/axios';
import {
  DictationLessonDetail,
  DictationLessonSummary,
  DictationProgress,
  DictationProgressOverview,
  DictationTopicDetail,
  DictationTopicSummary,
} from '@/types';
import { ApiResponse } from '@/services/types';

type CheckedProgress = DictationProgress & {
  grading: { score: number; isCorrect: boolean; errors: number; totalWords: number };
};

function dictationData<T extends object>(response: T | ApiResponse<T>): T {
  if ('data' in response) return response.data;
  return response;
}

export const dictationService = {
  recordHint: async (lessonId:string,segmentIndex:number) =>
    (await apiClient.post(`/dictation/${lessonId}/progress/hint`,{segmentIndex})).data,
  async checkAnswer(lessonId: string, segmentIndex: number, answer: string) {
    const response = await apiClient.post<CheckedProgress | ApiResponse<CheckedProgress>>(
      `/dictation/${lessonId}/progress/check`,
      { segmentIndex, answer },
    );
    return dictationData<CheckedProgress>(response.data);
  },

  getTopics: async () => {
    const res = await apiClient.get<ApiResponse<DictationTopicSummary[]>>('/dictation/topics');
    return res.data;
  },

  getTopicBySlug: async (slug: string) => {
    const res = await apiClient.get<ApiResponse<DictationTopicDetail>>(`/dictation/topics/${slug}`);
    return res.data;
  },
  getAll: async (params?: Record<string, string | undefined>) => {
    const res = await apiClient.get<ApiResponse<DictationLessonSummary[]>>('/dictation', { params });
    return res.data;
  },

  getBySlug: async (slug: string, signal?: AbortSignal) => {
    const res = await apiClient.get<DictationLessonDetail | ApiResponse<DictationLessonDetail>>(
      `/dictation/slug/${slug}`,
      { signal },
    );
    return dictationData<DictationLessonDetail>(res.data);
  },

  getProgressOverview: async () => {
    const res = await apiClient.get<ApiResponse<DictationProgressOverview>>('/dictation/progress');
    return res.data;
  },

  getProgress: async (lessonId: string) => {
    const res = await apiClient.get<ApiResponse<DictationProgress>>(`/dictation/${lessonId}/progress`);
    return res.data;
  },

  recordAttempt: async (lessonId: string, segmentIndex: number, isCorrect: boolean,submittedText?:string) => {
    const res = await apiClient.post<ApiResponse<DictationProgress>>(
      `/dictation/${lessonId}/progress/attempt`,
      { segmentIndex, isCorrect,submittedText,eventId:crypto.randomUUID() },
    );
    return res.data;
  },


  revealSegment: async (lessonId: string, segmentIndex: number) => {
    const res = await apiClient.post<DictationProgress | ApiResponse<DictationProgress>>(
      `/dictation/${lessonId}/progress/reveal-segment`,
      { segmentIndex,eventId:crypto.randomUUID() },
    );
    return dictationData<DictationProgress>(res.data);
  },

  revealTranscript: async (lessonId: string) => {
    const res = await apiClient.post<DictationProgress | ApiResponse<DictationProgress>>(
      `/dictation/${lessonId}/progress/reveal-transcript`,
      {eventId:crypto.randomUUID()},
    );
    return dictationData<DictationProgress>(res.data);
  },

  recordReplay: async (lessonId: string, segmentIndex: number) => {
    const res = await apiClient.post<ApiResponse<DictationProgress>>(
      `/dictation/${lessonId}/progress/replay`,
      { segmentIndex,eventId:crypto.randomUUID() },
    );
    return res.data;
  },

  resetProgress: async (lessonId: string) => {
    const res = await apiClient.post<ApiResponse<{ success: boolean }>>(`/dictation/${lessonId}/progress/reset`,{eventId:crypto.randomUUID()});
    return res.data;
  },
};
