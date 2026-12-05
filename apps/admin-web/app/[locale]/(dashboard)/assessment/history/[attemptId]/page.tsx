"use client";

import { useParams } from "next/navigation";
import { AttemptDetail } from "@/components/assessment/attempt-detail";

export default function AttemptDetailPage() {
  const { attemptId } = useParams<{ attemptId: string }>();
  return <AttemptDetail key={attemptId} attemptId={attemptId} />;
}
