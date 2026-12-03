"use client";

import { Eye } from "lucide-react";
import { Button } from "@/components/ui/button";
import { AttemptDetailDialog } from "./attempt-detail-dialog";
import { UserNameLink } from "@/components/users/user-name-link";
import React, { useEffect, useState } from "react";
import { useRemotePagination } from "@/hooks/use-remote-pagination";
import { ListPagination } from "@/components/ui/list-pagination";
import { useTranslation } from "react-i18next";
import { useParams } from "next/navigation";
import { keepPreviousData, useQuery } from "@tanstack/react-query";
import { examService } from "@/services/assessment.service";

export function ExamAttemptsTab({ all = false }: { all?: boolean }) {
  const { t } = useTranslation("assessment");
  const { id, locale } = useParams<{ id: string; locale: string }>();
  const examId = all ? undefined : id;
  const pagination = useRemotePagination(examId ?? "all");
  const [selectedAttempt, setSelectedAttempt] = useState<string | null>(null);
  const { data, isLoading, isError, isFetching, isPlaceholderData } = useQuery({
    queryKey: ["admin-exam-attempts", examId, pagination.page, pagination.pageSize],
    queryFn: () =>
      examService.getAttempts(examId, {
        page: pagination.page,
        limit: pagination.pageSize,
      }),
    placeholderData: keepPreviousData,
    enabled: all || Boolean(examId),
    refetchInterval: 30000,
  });
  const result = data?.data;
  const rows = result?.data ?? [];
  const totalPages = Math.max(
    1,
    Math.ceil((result?.total ?? 0) / pagination.pageSize),
  );
  useEffect(() => {
    if (result && !isPlaceholderData && pagination.page > totalPages)
      pagination.setPage(totalPages);
  }, [result, isPlaceholderData, pagination.page, totalPages]);
  const formatDate = (value?: string) =>
    value
      ? new Date(value).toLocaleString(locale === "en" ? "en-US" : "vi-VN")
      : "—";
  const duration = (seconds?: number) =>
    seconds === undefined
      ? "—"
      : `${Math.floor(seconds / 60)}:${String(seconds % 60).padStart(2, "0")}`;

  return (
    <div className="bg-white rounded-2xl border border-slate-200/80 p-6 shadow-xs space-y-4">
      <h3 className="text-base font-bold text-slate-900">
        {t("detailPage.attemptsHistoryTitle", { count: result?.total ?? 0 })}
      </h3>
      {isLoading ? (
        <div className="py-12 text-center text-slate-400 text-xs">
          {t("detailPage.loadingAttempts")}
        </div>
      ) : isError ? (
        <div role="alert" className="py-12 text-center text-red-500 text-xs">
          {t("detailPage.attemptsError")}
        </div>
      ) : rows.length ? (
        <div className="min-w-0 max-w-full overflow-x-auto">
          <table className="w-full text-left text-xs">
            <thead className="border-b border-slate-200 text-slate-500">
              <tr>
                {[
                  "attemptLearner",
                  ...(all ? ["attemptExam"] : []),
                  "attemptModeParts",
                  "attemptStatus",
                  "attemptResult",
                  "attemptSkills",
                  "attemptDuration",
                  "attemptDate",
                ].map((key) => (
                  <th key={key} className="px-3 py-3 font-semibold">
                    {t(`detailPage.${key}`)}
                  </th>
                ))}
                <th
                  scope="col"
                  className="sticky right-0 bg-white px-3 py-3 font-semibold"
                >
                  {locale === "en" ? "Actions" : "Thao tác"}
                </th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {rows.map((attempt) => {
                const user =
                  typeof attempt.userId === "object" ? attempt.userId : null;
                const finished =
                  attempt.status === "FINISHED" ||
                  attempt.status === "COMPLETED";
                return (
                  <tr key={attempt._id} className="text-slate-700">
                    <td className="px-3 py-4">
                      <UserNameLink
                        userId={
                          user?._id ||
                          (typeof attempt.userId === "string"
                            ? attempt.userId
                            : null)
                        }
                        name={user?.username || user?.email}
                      />
                    </td>
                    {all && (
                      <td className="px-3 py-4">
                        {typeof attempt.examId === "object" ? attempt.examId?.name || "TOEIC" : "TOEIC"}
                      </td>
                    )}
                    <td className="px-3 py-4">
                      <p>{attempt.mode || "—"}</p>
                      <p className="mt-1 text-slate-400">
                        {attempt.selectedParts
                          ?.map((part) => `Part ${part}`)
                          .join(" + ") || "—"}
                      </p>
                    </td>
                    <td className="px-3 py-4">
                      {t(`detailPage.attemptStatus_${attempt.status}`)}
                    </td>
                    <td className="px-3 py-4">
                      <p className="font-semibold">
                        {finished
                          ? `${attempt.correctAnswers ?? 0}/${attempt.totalQuestions}`
                          : `${attempt.answeredQuestions}/${attempt.totalQuestions}`}
                      </p>
                      {finished && (
                        <>
                          <p className="mt-1 text-slate-400">
                            {t("detailPage.attemptBreakdown", {
                              wrong: attempt.incorrectAnswers ?? 0,
                              blank: attempt.unansweredQuestions ?? 0,
                            })}
                          </p>
                          <p className="mt-1 text-slate-400">
                            {attempt.partResults
                              ?.map(
                                (part) =>
                                  `P${part.part}: ${part.correct}/${part.total}`,
                              )
                              .join(" · ")}
                          </p>
                        </>
                      )}
                    </td>
                    <td className="px-3 py-4">
                      {finished
                        ? `${attempt.listeningResult?.correct ?? 0}/${attempt.listeningResult?.total ?? 0} · ${attempt.readingResult?.correct ?? 0}/${attempt.readingResult?.total ?? 0}`
                        : "—"}
                    </td>
                    <td className="px-3 py-4 tabular-nums">
                      {duration(attempt.durationSpent)}
                    </td>
                    <td className="px-3 py-4 whitespace-nowrap text-slate-500">
                      {formatDate(attempt.submittedAt || attempt.createdAt)}
                    </td>
                    <td className="sticky right-0 border-l border-slate-100 bg-white px-3 py-4">
                      <Button
                        type="button"
                        variant="outline"
                        size="sm"
                        className="min-h-10 whitespace-nowrap"
                        onClick={() => setSelectedAttempt(attempt._id)}
                      >
                        <Eye aria-hidden="true" className="size-4" />
                        {locale === "en"
                          ? "View attempt"
                          : "Xem chi tiết bài làm"}
                      </Button>
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      ) : (
        <div className="py-12 text-center text-slate-400 text-xs">
          {t("detailPage.noAttemptsDesc")}
        </div>
      )}
      {selectedAttempt && (
        <AttemptDetailDialog
          key={selectedAttempt}
          attemptId={selectedAttempt}
          onClose={() => setSelectedAttempt(null)}
        />
      )}
      <ListPagination
        pagination={{
          ...pagination,
          totalPages,
          totalItems: result?.total ?? 0,
        }}
        disabled={isFetching}
      />
    </div>
  );
}
