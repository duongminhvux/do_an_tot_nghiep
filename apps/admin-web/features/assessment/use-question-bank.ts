"use client";

import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { examService } from "@/services/assessment.service";
import { questionBankService, type BankQuestionInput } from "./question-bank.service";

const bankKey = ["question-bank"] as const;

export function useQuestionBank(params: Parameters<typeof questionBankService.list>[0], examId?: string) {
  const client = useQueryClient();
  const list = useQuery({ queryKey: [...bankKey, params], queryFn: () => questionBankService.list(params) });
  const invalidateBank = () => client.invalidateQueries({ queryKey: bankKey });
  const save = useMutation({
    mutationFn: ({ data, id }: { data: BankQuestionInput; id?: string }) => questionBankService.save(data, id),
    onSuccess: invalidateBank,
  });
  const archive = useMutation({ mutationFn: questionBankService.archive, onSuccess: invalidateBank });
  const createGroup = useMutation({
    mutationFn: ({ part, text, locale, previousId }: { part: number; text: string; locale: string; previousId?: string }) =>
      questionBankService.createGroup(part, text, locale, previousId),
    onSuccess: invalidateBank,
  });
  const renameGroup = useMutation({
    mutationFn: ({ id, title }: { id: string; title: string }) => questionBankService.renameGroup(id, title),
    onSuccess: invalidateBank,
  });
  const attach = useMutation({
    mutationFn: ({ questionIds, groupIds }: { questionIds: string[]; groupIds: string[] }) => {
      if (!examId) throw new Error("Missing exam ID");
      return questionBankService.attach(examId, questionIds, groupIds);
    },
    onSuccess: () => Promise.all([
      invalidateBank(),
      ...["admin-exam-questions", "admin-exam-passages", "admin-exam"].map(queryKey =>
        client.invalidateQueries({ queryKey: [queryKey, examId] }),
      ),
    ]),
  });
  return { list, save, attach, archive, createGroup, renameGroup };
}

export function useBankQuestionDetail(kind: "question" | "group", id?: string) {
  return useQuery({
    queryKey: [...bankKey, "detail", kind, id],
    enabled: Boolean(id),
    queryFn: () => {
      if (!id) throw new Error("Missing bank question ID");
      return questionBankService.detail(id, kind);
    },
  });
}

export function useDuplicateExam(examId: string) {
  const client = useQueryClient();
  return useMutation({
    mutationFn: (name: string) => examService.duplicate(examId, name),
    onSuccess: () => Promise.all([
      client.invalidateQueries({ queryKey: bankKey }),
      client.invalidateQueries({ queryKey: ["admin-exams"] }),
      client.invalidateQueries({ queryKey: ["admin-exams-summary-stats"] }),
    ]),
  });
}

export function useSwapQuestionOrder(examId: string) {
  const client = useQueryClient();
  return useMutation({
    mutationFn: ({ first, second }: { first: string; second: string }) =>
      examService.swapQuestionOrder(examId, first, second),
    onSuccess: () => Promise.all([
      client.invalidateQueries({ queryKey: bankKey }),
      ...["admin-exam-questions", "admin-exam-passages", "admin-exam"].map(key =>
        client.invalidateQueries({ queryKey: [key, examId] }),
      ),
    ]),
  });
}
