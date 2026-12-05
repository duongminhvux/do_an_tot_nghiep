"use client";

import { useParams } from "next/navigation";
import { useTranslation } from "react-i18next";
import { ExamAttemptsTab } from "@/components/assessment/exam-attempts-tab";

export default function AssessmentHistoryPage() {
  const { locale } = useParams<{ locale: string }>();
  const { t } = useTranslation("assessment");

  return (
    <main className="min-h-screen space-y-6 bg-slate-50/50 p-4 sm:p-6 md:p-8">
      <header>
        <h1 className="text-xl font-bold tracking-tight text-slate-900 sm:text-2xl">
          {t("attemptHistory")}
        </h1>
        <p className="mt-1 text-xs text-slate-500 sm:text-sm">
          {locale === "en"
            ? "Every TOEIC attempt submitted by learners, newest first."
            : "Toàn bộ lượt làm bài TOEIC của người học, mới nhất ở trên cùng."}
        </p>
      </header>
      <ExamAttemptsTab all />
    </main>
  );
}
