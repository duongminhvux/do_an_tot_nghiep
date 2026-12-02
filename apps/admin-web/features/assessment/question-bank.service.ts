import apiClient from "@/lib/axios";

export type BankQuestionInput = {
  section: "LISTENING" | "READING";
  part: number;
  content: string;
  options: { key: "A" | "B" | "C" | "D"; text: string }[];
  correctAnswer: "A" | "B" | "C" | "D";
  explanation?: string;
  imageUrl?: string;
  audioUrl?: string;
};

export type BankItem = {
  id: string;
  body: {
    title?: string;
    content?: string;
    part: number;
    section: BankQuestionInput["section"];
    options?: BankQuestionInput["options"];
    correct_answer?: BankQuestionInput["correctAnswer"];
    explanation?: string;
    image_url?: string;
    audio_url?: string;
    questions?: string[];
    passages?: string[];
  };
  previousVersionId: string | null;
  examCount: number;
  exams?: { id: string; title: string; groupId?: string }[];
  groupPassages?: { id: string; content?: string; audioUrl?: string }[];
  groupQuestions?: { id: string; content?: string }[];
  conflicts?: { id: string; correctAnswer: string }[];
};

export const questionBankService = {
  async list(params: { kind: "question" | "group"; search: string; part: string; section: string; page: number }) {
    const response = await apiClient.get<{ data: { items: BankItem[]; total: number; limit: number } }>(
      "/admin/questions/bank", { params },
    );
    return response.data.data;
  },
  async detail(id: string, kind: "question" | "group") {
    return (await apiClient.get<{ data: BankItem }>(
      `/admin/questions/bank/${kind === "group" ? "groups/" : ""}${id}`,
    )).data.data;
  },
  async save(data: BankQuestionInput, previousId?: string) {
    const response = previousId
      ? await apiClient.patch<{ data: BankItem }>(`/admin/questions/bank/${previousId}`, data)
      : await apiClient.post<{ data: BankItem }>("/admin/questions/bank", data);
    return response.data.data;
  },
  async archive(id: string) {
    await apiClient.delete(`/admin/questions/bank/${id}`);
  },
  async createGroup(part: number, text: string, locale: string, previousId?: string) {
    const data = { part, text };
    const config = { params: { locale } };
    const response = previousId
      ? await apiClient.patch<{ data: BankItem }>(`/admin/questions/bank/groups/${previousId}`, data, config)
      : await apiClient.post<{ data: BankItem }>("/admin/questions/bank/groups", data, config);
    return response.data.data;
  },
  async renameGroup(id: string, title: string) {
    return (await apiClient.patch<{ data: BankItem }>(`/admin/questions/bank/groups/${id}`, { title })).data.data;
  },
  async attach(examId: string, questionIds: string[], groupIds: string[]) {
    await apiClient.post(`/admin/questions/exam/${examId}/bank`, {
      ...(questionIds.length ? { questionIds } : {}),
      ...(groupIds.length ? { groupIds } : {}),
    });
  },
};
