"use client";

import { ExamAttemptsTab } from "@/components/assessment/exam-attempts-tab";

export default function AssessmentHistoryPage() {
  return (
    <main className="p-4 sm:p-6 md:p-8">
      <ExamAttemptsTab all />
    </main>
  );
}
