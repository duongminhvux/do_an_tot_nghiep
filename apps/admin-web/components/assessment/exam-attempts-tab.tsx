"use client";

import Link from "next/link";
import { BookOpen, Clock, Eye, FileText, Headphones, History, Inbox, Loader2 } from "lucide-react";
import { UserNameLink } from "@/components/users/user-name-link";
import React, { useEffect } from "react";
import { useRemotePagination } from "@/hooks/use-remote-pagination";
import { ListPagination } from "@/components/ui/list-pagination";
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip";
import { useTranslation } from "react-i18next";
import { useParams } from "next/navigation";
import { keepPreviousData, useQuery } from "@tanstack/react-query";
import { examService } from "@/services/assessment.service";
import { cn } from "@/lib/utils";

const AVATAR_TONES = [
  "bg-blue-100 text-blue-700",
  "bg-violet-100 text-violet-700",
  "bg-emerald-100 text-emerald-700",
  "bg-amber-100 text-amber-800",
  "bg-rose-100 text-rose-700",
  "bg-cyan-100 text-cyan-700",
  "bg-indigo-100 text-indigo-700",
];

const STATUS_TONE: Record<string, { badge: string; dot: string }> = {
  FINISHED: { badge: "bg-emerald-50 text-emerald-700 ring-emerald-600/15", dot: "bg-emerald-500" },
  COMPLETED: { badge: "bg-emerald-50 text-emerald-700 ring-emerald-600/15", dot: "bg-emerald-500" },
  IN_PROGRESS: { badge: "bg-amber-50 text-amber-800 ring-amber-600/20", dot: "bg-amber-500 motion-safe:animate-pulse" },
  ABANDONED: { badge: "bg-slate-100 text-slate-600 ring-slate-500/15", dot: "bg-slate-400" },
};

const avatarTone = (seed: string) =>
  AVATAR_TONES[[...seed].reduce((sum, char) => sum + char.charCodeAt(0), 0) % AVATAR_TONES.length];

const scoreTone = (pct: number) =>
  pct >= 70
    ? { text: "text-emerald-700", bar: "bg-emerald-500" }
    : pct >= 40
      ? { text: "text-amber-700", bar: "bg-amber-500" }
      : { text: "text-rose-700", bar: "bg-rose-500" };

function SkillBar({ icon: Icon, correct, total, tone, label }: {
  icon: typeof Headphones; correct: number; total: number; tone: string; label: string;
}) {
  const pct = total ? Math.round((correct / total) * 100) : 0;
  return (
    <div className="flex items-center gap-2" aria-label={`${label}: ${correct}/${total}`}>
      <Icon aria-hidden="true" className={cn("size-3.5 shrink-0", tone.split(" ")[0])} />
      <div className="h-1.5 w-16 overflow-hidden rounded-full bg-slate-100">
        <div className={cn("h-full rounded-full", tone.split(" ")[1])} style={{ width: `${pct}%` }} />
      </div>
      <span className="tabular-nums text-slate-600">{correct}/{total}</span>
    </div>
  );
}

export function ExamAttemptsTab({ all = false }: { all?: boolean }) {
  const { t } = useTranslation("assessment");
  const { id, locale } = useParams<{ id: string; locale: string }>();
  const en = locale === "en";
  const examId = all ? undefined : id;
  const pagination = useRemotePagination(examId ?? "all");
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
  const dateTime = (value?: string) => {
    if (!value) return null;
    const date = new Date(value);
    const tag = en ? "en-US" : "vi-VN";
    return {
      date: date.toLocaleDateString(tag, { day: "2-digit", month: "2-digit", year: "numeric" }),
      time: date.toLocaleTimeString(tag, { hour: "2-digit", minute: "2-digit" }),
    };
  };
  const duration = (seconds?: number) =>
    seconds === undefined
      ? "—"
      : `${Math.floor(seconds / 60)}:${String(seconds % 60).padStart(2, "0")}`;
  const headers = [
    "attemptLearner",
    ...(all ? ["attemptExam"] : []),
    "attemptModeParts",
    "attemptStatus",
    "attemptResult",
    "attemptSkills",
    "attemptDuration",
    "attemptDate",
  ];

  return (
    <section className="overflow-hidden rounded-2xl border border-slate-200/80 bg-white shadow-xs">
      <header className="flex items-center justify-between gap-3 border-b border-slate-100 bg-gradient-to-r from-blue-50/80 via-white to-white px-5 py-4">
        <div className="flex items-center gap-3">
          <span className="flex size-9 items-center justify-center rounded-lg bg-blue-600 text-white shadow-sm">
            <History aria-hidden="true" className="size-4.5" />
          </span>
          <h3 className="text-base font-bold text-slate-900">
            {t("detailPage.attemptsHistoryTitle", { count: result?.total ?? 0 })}
          </h3>
        </div>
        {isFetching && !isLoading && (
          <Loader2 aria-label={en ? "Refreshing" : "Đang làm mới"} className="size-4 text-blue-500 motion-safe:animate-spin" />
        )}
      </header>

      {isLoading ? (
        <div role="status" className="flex items-center justify-center gap-2 py-16 text-xs text-slate-500">
          <Loader2 aria-hidden="true" className="size-4 motion-safe:animate-spin" />
          {t("detailPage.loadingAttempts")}
        </div>
      ) : isError ? (
        <div role="alert" className="m-5 rounded-lg border border-red-200 bg-red-50 py-10 text-center text-xs text-red-600">
          {t("detailPage.attemptsError")}
        </div>
      ) : rows.length ? (
        <div className="min-w-0 max-w-full overflow-x-auto">
          <table className="w-full text-left text-xs">
            <thead className="bg-slate-50/80 text-[11px] uppercase tracking-wide text-slate-500">
              <tr>
                {headers.map((key) => (
                  <th key={key} scope="col" className="whitespace-nowrap px-4 py-3 font-semibold">
                    {t(`detailPage.${key}`)}
                  </th>
                ))}
                <th scope="col" className="sticky right-0 bg-slate-50 px-4 py-3 text-center font-semibold">
                  <span className="sr-only">{en ? "Actions" : "Thao tác"}</span>
                </th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {rows.map((attempt) => {
                const user =
                  typeof attempt.userId === "object" ? attempt.userId : null;
                const name = user?.username || user?.email || "?";
                const finished =
                  attempt.status === "FINISHED" ||
                  attempt.status === "COMPLETED";
                const status = STATUS_TONE[attempt.status] ?? STATUS_TONE.ABANDONED!;
                const done = finished ? attempt.correctAnswers ?? 0 : attempt.answeredQuestions ?? 0;
                const pct = attempt.totalQuestions ? Math.round((done / attempt.totalQuestions) * 100) : 0;
                const tone = finished ? scoreTone(pct) : { text: "text-blue-700", bar: "bg-blue-500" };
                const when = dateTime(attempt.submittedAt || attempt.createdAt);
                const detailHref = `/${locale}/assessment/history/${attempt._id}`;
                return (
                  <tr key={attempt._id} className="group text-slate-700 transition-colors hover:bg-blue-50/40">
                    <td className="px-4 py-3.5">
                      <div className="flex items-center gap-2.5">
                        <span
                          aria-hidden="true"
                          className={cn("flex size-8 shrink-0 items-center justify-center rounded-full text-xs font-bold uppercase", avatarTone(name))}
                        >
                          {name.charAt(0)}
                        </span>
                        <UserNameLink
                          userId={
                            user?._id ||
                            (typeof attempt.userId === "string"
                              ? attempt.userId
                              : null)
                          }
                          name={user?.username || user?.email}
                        />
                      </div>
                    </td>
                    {all && (
                      <td className="px-4 py-3.5">
                        <span className="inline-flex items-center gap-1.5 font-medium text-slate-800">
                          <FileText aria-hidden="true" className="size-3.5 shrink-0 text-blue-500" />
                          {typeof attempt.examId === "object" ? attempt.examId?.name || "TOEIC" : "TOEIC"}
                        </span>
                      </td>
                    )}
                    <td className="px-4 py-3.5">
                      <span
                        className={cn(
                          "inline-flex rounded-md px-2 py-0.5 text-[11px] font-semibold",
                          attempt.mode === "TEST" ? "bg-indigo-50 text-indigo-700" : "bg-sky-50 text-sky-700",
                        )}
                      >
                        {attempt.mode === "TEST" ? (en ? "Test" : "Thi thử") : attempt.mode === "PRACTICE" ? (en ? "Practice" : "Luyện tập") : attempt.mode || "—"}
                      </span>
                      <div className="mt-1.5 flex max-w-56 flex-wrap gap-1">
                        {attempt.selectedParts?.length
                          ? attempt.selectedParts.map((part) => (
                              <span key={part} className="rounded bg-slate-100 px-1.5 py-0.5 text-[10px] font-medium text-slate-600">
                                P{part}
                              </span>
                            ))
                          : <span className="text-slate-400">—</span>}
                      </div>
                    </td>
                    <td className="px-4 py-3.5">
                      <span className={cn("inline-flex items-center gap-1.5 whitespace-nowrap rounded-full px-2.5 py-1 text-[11px] font-semibold ring-1 ring-inset", status.badge)}>
                        <span aria-hidden="true" className={cn("size-1.5 rounded-full", status.dot)} />
                        {t(`detailPage.attemptStatus_${attempt.status}`)}
                      </span>
                    </td>
                    <td className="min-w-44 px-4 py-3.5">
                      <div className="flex items-baseline gap-1.5">
                        <span className={cn("text-sm font-bold tabular-nums", tone.text)}>
                          {done}/{attempt.totalQuestions}
                        </span>
                        <span className="text-[11px] tabular-nums text-slate-400">{pct}%</span>
                      </div>
                      <div className="mt-1 h-1.5 w-full max-w-40 overflow-hidden rounded-full bg-slate-100">
                        <div className={cn("h-full rounded-full", tone.bar)} style={{ width: `${pct}%` }} />
                      </div>
                      {finished && (
                        <div className="mt-1.5 flex flex-wrap gap-1 text-[10px] font-medium">
                          <span className="rounded bg-rose-50 px-1.5 py-0.5 text-rose-700">
                            {en ? "Wrong" : "Sai"} {attempt.incorrectAnswers ?? 0}
                          </span>
                          <span className="rounded bg-slate-100 px-1.5 py-0.5 text-slate-600">
                            {en ? "Blank" : "Trống"} {attempt.unansweredQuestions ?? 0}
                          </span>
                        </div>
                      )}
                    </td>
                    <td className="px-4 py-3.5">
                      {finished ? (
                        <div className="space-y-1.5">
                          <SkillBar
                            icon={Headphones}
                            label={en ? "Listening" : "Nghe"}
                            correct={attempt.listeningResult?.correct ?? 0}
                            total={attempt.listeningResult?.total ?? 0}
                            tone="text-violet-500 bg-violet-500"
                          />
                          <SkillBar
                            icon={BookOpen}
                            label={en ? "Reading" : "Đọc"}
                            correct={attempt.readingResult?.correct ?? 0}
                            total={attempt.readingResult?.total ?? 0}
                            tone="text-amber-500 bg-amber-500"
                          />
                        </div>
                      ) : (
                        <span className="text-slate-400">—</span>
                      )}
                    </td>
                    <td className="px-4 py-3.5">
                      <span className="inline-flex items-center gap-1.5 tabular-nums text-slate-600">
                        <Clock aria-hidden="true" className="size-3.5 text-slate-400" />
                        {duration(attempt.durationSpent)}
                      </span>
                    </td>
                    <td className="whitespace-nowrap px-4 py-3.5">
                      {when ? (
                        <>
                          <p className="font-medium text-slate-700">{when.date}</p>
                          <p className="mt-0.5 text-[11px] text-slate-400">{when.time}</p>
                        </>
                      ) : (
                        <span className="text-slate-400">—</span>
                      )}
                    </td>
                    <td className="sticky right-0 bg-white px-4 py-3.5 text-center transition-colors group-hover:bg-blue-50">
                      <Tooltip>
                        <TooltipTrigger asChild>
                          <Link
                            href={detailHref}
                            aria-label={en ? "View attempt" : "Xem chi tiết bài làm"}
                            className="inline-flex size-9 items-center justify-center rounded-lg border border-blue-100 bg-blue-50 text-blue-600 transition-colors hover:border-blue-600 hover:bg-blue-600 hover:text-white focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-blue-500/50"
                          >
                            <Eye aria-hidden="true" className="size-4" />
                          </Link>
                        </TooltipTrigger>
                        <TooltipContent side="left">
                          {en ? "View attempt" : "Xem chi tiết bài làm"}
                        </TooltipContent>
                      </Tooltip>
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      ) : (
        <div className="flex flex-col items-center gap-2 py-16 text-center">
          <span className="flex size-11 items-center justify-center rounded-full bg-slate-100 text-slate-400">
            <Inbox aria-hidden="true" className="size-5" />
          </span>
          <p className="text-xs text-slate-500">{t("detailPage.noAttemptsDesc")}</p>
        </div>
      )}
      <div className="border-t border-slate-100 px-5 py-3">
        <ListPagination
          pagination={{
            ...pagination,
            totalPages,
            totalItems: result?.total ?? 0,
          }}
          disabled={isFetching}
        />
      </div>
    </section>
  );
}
