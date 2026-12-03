import apiClient from "@/lib/axios";
import type {
  ImportDraft,
  ImportIssue,
} from "@repo/shared-types/assessment-import";
import {
  ApiResponse,
  CreateExamDto,
  ExamItem,
  ExamListResponse,
  ExamAttemptList,
  ExamAttemptDetail,
  PassageGroupItem,
  PassageItem,
  QueryExamDto,
  QuestionItem,
  UpdateExamDto,
  ExamGroupItem,
  CreateExamGroupDto,
  UpdateExamGroupDto,
  QueryExamGroupDto,
  ExamGroupListResponse,
} from "@/types";

export const examService = {
  async swapQuestionOrder(examId: string, first: string, second: string) {
    await apiClient.patch(`/admin/questions/exam/${examId}/order`, { first, second });
  },
  async duplicate(examId: string, name: string) {
    const response = await apiClient.post<ApiResponse<ExamItem>>(
      `/admin/exams/${examId}/duplicate`, { name },
    );
    return response.data.data;
  },
  async checkBankImport(part: number, questions: {
    content: string; correctAnswer: string; audioUrl?: string; imageUrl?: string; grouped: boolean;
  }[]) {
    const response = await apiClient.post<ApiResponse<{ number: number; answerConflict: boolean; checkContext: boolean }[]>>(
      "/admin/questions/bank/check-import", { part, questions },
    );
    return response.data.data;
  },
  getAttempts: async (
    examId: string | undefined,
    params?: {
      page?: number;
      limit?: number;
      status?: string;
      mode?: string;
      userId?: string;
    },
  ) => {
    return (
      await apiClient.get<ApiResponse<ExamAttemptList>>(
        examId ? `/admin/exams/${examId}/attempts` : "/admin/attempts",
        { params },
      )
    ).data;
  },
  getAttempt: async (id: string) => {
    return (
      await apiClient.get<ApiResponse<ExamAttemptDetail>>(`/admin/attempts/${id}`)
    ).data;
  },
  getAttemptStats: async (examId: string) => {
    return (
      await apiClient.get<ApiResponse<Record<string, unknown>>>(
        `/admin/exams/${examId}/attempts/stats`,
      )
    ).data;
  },
  getAll: async (params?: QueryExamDto, signal?: AbortSignal) => {
    const res = await apiClient.get<ApiResponse<ExamListResponse>>(
      "/admin/exams",
      {
        params,
        signal,
      },
    );
    return res.data;
  },

  getById: async (id: string) => {
    const res = await apiClient.get<ApiResponse<ExamItem>>(
      `/admin/exams/${id}`,
    );
    return res.data;
  },

  create: async (data: CreateExamDto) => {
    const res = await apiClient.post<ApiResponse<ExamItem>>(
      "/admin/exams",
      data,
    );
    return res.data;
  },

  update: async (id: string, data: UpdateExamDto) => {
    const res = await apiClient.patch<ApiResponse<ExamItem>>(
      `/admin/exams/${id}`,
      data,
    );
    return res.data;
  },

  toggleActive: async (id: string, isActive?: boolean) => {
    const res = await apiClient.patch<ApiResponse<ExamItem>>(
      `/admin/exams/${id}/active`,
      {
        isActive,
      },
    );
    return res.data;
  },

  delete: async (id: string) => {
    const res = await apiClient.delete<ApiResponse<any>>(`/admin/exams/${id}`);
    return res.data;
  },

  restore: async (id: string) => {
    const res = await apiClient.patch<ApiResponse<ExamItem>>(
      `/admin/exams/${id}/restore`,
    );
    return res.data;
  },

  reorder: async (items: { id: string; order: number }[]) => {
    const res = await apiClient.patch<ApiResponse<{ success: boolean }>>(
      "/admin/exams/reorder",
      {
        items,
      },
    );
    return res.data;
  },

  getQuestions: async (examId: string, params?: any) => {
    const res = await apiClient
      .get<ApiResponse<{ data: QuestionItem[]; total: number }>>(
        `/admin/questions/exam/${examId}`,
        {
          params,
        },
      )
      .catch(() => null);
    return res?.data;
  },

  getSavedImportQuestions: async (examId: string) => {
    const res = await apiClient.get<
      ApiResponse<
        Array<{ part: number; order: number; importBatchId?: string }>
      >
    >(`/admin/questions/exam/${examId}`);
    if (!Array.isArray(res.data.data))
      throw new Error("Không kiểm tra được các Part đã lưu.");
    return res.data.data;
  },

  getPassages: async (examId: string) => {
    const res = await apiClient
      .get<ApiResponse<PassageItem[]>>(
        `/admin/questions/exam/${examId}/passages`,
      )
      .catch(() => null);
    return res?.data;
  },

  getPassageGroups: async (examId: string) => {
    const res = await apiClient
      .get<ApiResponse<PassageGroupItem[]>>(
        `/admin/questions/exam/${examId}/passage-groups`,
      )
      .catch(() => null);
    return res?.data;
  },

  createPassageGroup: async (data: any) => {
    const res = await apiClient.post<ApiResponse<PassageGroupItem>>(
      "/admin/questions/passage-groups",
      data,
    );
    return res.data;
  },

  updatePassageGroup: async (id: string, data: any) => {
    const res = await apiClient.patch<ApiResponse<PassageGroupItem>>(
      `/admin/questions/passage-groups/${id}`,
      data,
    );
    return res.data;
  },

  deletePassageGroup: async (id: string) => {
    const res = await apiClient.delete<
      ApiResponse<{ deleted: boolean; deletedQuestionsCount?: number }>
    >(`/admin/questions/passage-groups/${id}`);
    return res.data;
  },

  createPassage: async (data: any) => {
    const res = await apiClient.post<ApiResponse<PassageItem>>(
      "/admin/questions/passages",
      data,
    );
    return res.data;
  },

  updatePassage: async (id: string, data: any) => {
    const res = await apiClient.patch<ApiResponse<PassageItem>>(
      `/admin/questions/passages/${id}`,
      data,
    );
    return res.data;
  },

  deletePassage: async (id: string) => {
    const res = await apiClient.delete<
      ApiResponse<{ deleted: boolean; deletedQuestionsCount?: number }>
    >(`/admin/questions/passages/${id}`);
    return res.data;
  },

  createQuestion: async (data: any) => {
    const res = await apiClient.post<ApiResponse<QuestionItem>>(
      "/admin/questions",
      data,
    );
    return res.data;
  },

  updateQuestion: async (id: string, data: any) => {
    const res = await apiClient.patch<ApiResponse<QuestionItem>>(
      `/admin/questions/${id}`,
      data,
    );
    return res.data;
  },

  deleteQuestion: async (id: string) => {
    const res = await apiClient.delete<ApiResponse<{ deleted: boolean }>>(
      `/admin/questions/${id}`,
    );
    return res.data;
  },

  parseQuestions: async (examId: string, data: FormData | any) => {
    const isFormData =
      typeof FormData !== "undefined" && data instanceof FormData;
    const res = await apiClient.post<
      ApiResponse<
        ImportDraft & {
          total: number;
          rawText: string;
          issues: ImportIssue[];
        }
      >
    >(`/admin/questions/exam/${examId}/parse`, data, {
      headers: isFormData
        ? { "Content-Type": "multipart/form-data" }
        : undefined,
    });
    return res.data;
  },

  importQuestions: async (examId: string, data: FormData | any) => {
    const isFormData =
      typeof FormData !== "undefined" && data instanceof FormData;
    const res = await apiClient.post<
      ApiResponse<{
        importedCount: number;
        learning?: { status: string; message?: string };
        passageGroupsCount: number;
        passageGroupId?: string;
        passageId?: string;
        data: QuestionItem[];
      }>
    >(`/admin/questions/exam/${examId}/import`, data, {
      headers: isFormData
        ? { "Content-Type": "multipart/form-data" }
        : undefined,
    });
    return res.data;
  },
};

export const examGroupService = {
  getAll: async (params?: QueryExamGroupDto) => {
    const res = await apiClient.get<ApiResponse<ExamGroupListResponse>>(
      "/admin/exam-groups",
      {
        params,
      },
    );
    return res.data;
  },

  getById: async (id: string) => {
    const res = await apiClient.get<ApiResponse<ExamGroupItem>>(
      `/admin/exam-groups/${id}`,
    );
    return res.data;
  },

  create: async (data: CreateExamGroupDto) => {
    const res = await apiClient.post<ApiResponse<ExamGroupItem>>(
      "/admin/exam-groups",
      data,
    );
    return res.data;
  },

  update: async (id: string, data: UpdateExamGroupDto) => {
    const res = await apiClient.patch<ApiResponse<ExamGroupItem>>(
      `/admin/exam-groups/${id}`,
      data,
    );
    return res.data;
  },

  toggleActive: async (id: string, isActive?: boolean) => {
    const res = await apiClient.patch<ApiResponse<ExamGroupItem>>(
      `/admin/exam-groups/${id}/active`,
      {
        isActive,
      },
    );
    return res.data;
  },

  delete: async (id: string) => {
    const res = await apiClient.delete<ApiResponse<any>>(
      `/admin/exam-groups/${id}`,
    );
    return res.data;
  },

  getExams: async (id: string, params?: any) => {
    const res = await apiClient.get<ApiResponse<ExamItem[]>>(
      `/admin/exam-groups/${id}/exams`,
      {
        params,
      },
    );
    return res.data;
  },

  addExams: async (id: string, examIds: string[]) => {
    const res = await apiClient.post<ApiResponse<{ updatedCount: number }>>(
      `/admin/exam-groups/${id}/exams`,
      {
        examIds,
      },
    );
    return res.data;
  },

  /** examIds: every exam of the group, in the new display order. */
  reorderExams: async (id: string, examIds: string[]) => {
    const res = await apiClient.patch<ApiResponse<ExamItem[]>>(
      `/admin/exam-groups/${id}/exams/order`,
      { examIds },
    );
    return res.data;
  },

  removeExam: async (id: string, examId: string) => {
    const res = await apiClient.delete<ApiResponse<{ success: boolean }>>(
      `/admin/exam-groups/${id}/exams/${examId}`,
    );
    return res.data;
  },
};
