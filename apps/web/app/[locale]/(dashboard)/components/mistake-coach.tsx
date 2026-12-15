"use client";

import Link from "next/link";
import { useState } from "react";
import { useParams } from "next/navigation";
import { Bell } from "lucide-react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useTranslation } from "react-i18next";
import type { MistakeSource } from "@repo/shared-types/mistakes";
import { Button } from "@/components/ui/button";
import { surface } from "@/components/ui/page";
import { cn } from "@/lib/utils";
import { useAppSelector } from "@/redux/hooks";
import { mistakesService } from "@/services/mistakes.service";

export function MistakeCoach({ onSource }: { onSource?: (source: MistakeSource) => void }) {
  const { locale = "vi" } = useParams<{ locale: string }>();
  const { t } = useTranslation("common");
  const userId = useAppSelector((state) => state.auth.user?._id);
  const [draft, setDraft] = useState<string | null>(null);
  const queryClient = useQueryClient();
  const key = ["mistake-coach", userId];
  const { data } = useQuery({
    queryKey: key,
    queryFn: mistakesService.coach,
    enabled: !!userId,
    staleTime: 30_000,
    refetchInterval: 60_000,
  });
  const goal = useMutation({
    mutationFn: mistakesService.setCoachGoal,
    onSuccess: async () => {
      await queryClient.invalidateQueries({ queryKey: key });
      setDraft(null);
    },
  });
  if (!data || (!onSource && !data.pending && !data.savedGoal)) return null;
  const language = locale === "en" ? "en" : "vi";
  const gap = data.latestScore === null ? null : Math.max(0, data.targetScore - data.latestScore);

  return (
    <section className={cn(surface, "space-y-3 p-4 sm:p-5")}>
      <h2 className="flex items-center gap-2 text-base font-semibold text-slate-900">
        <Bell aria-hidden="true" className="size-4 text-blue-600" />{t("mistakes.coachTitle")}
      </h2>
      <div className="flex flex-wrap items-center gap-x-4 gap-y-2 text-sm text-slate-700">
        <strong>{t(data.savedGoal ? "mistakes.coachGoal" : "mistakes.coachSuggestedGoal", { score: data.targetScore })}</strong>
        {data.latestScore !== null && <span>{t("mistakes.coachLatest", { score: data.latestScore })}</span>}
        {gap !== null && <span>{gap ? t("mistakes.coachGap", { points: gap }) : t("mistakes.coachReached")}</span>}
        {draft === null && <Button size="sm" variant="outline" onClick={() => setDraft(String(data.targetScore))}>
          {t("mistakes.coachSetGoal")}
        </Button>}
      </div>
      {draft !== null && <form className="flex flex-wrap items-end gap-2" onSubmit={(event) => {
        event.preventDefault();
        goal.mutate(Number(draft));
      }}>
        <label className="grid gap-1 text-sm">
          {t("mistakes.coachTargetLabel")}
          <input className="h-9 w-28 rounded-md border border-slate-300 px-2" type="number"
            min={10} max={990} step={5} value={draft} required disabled={goal.isPending}
            onChange={(event) => setDraft(event.target.value)} />
        </label>
        <Button size="sm" type="submit" disabled={goal.isPending}>{t("mistakes.coachSaveGoal")}</Button>
        {goal.isError && <p role="alert" className="text-sm text-red-700">{t("mistakes.saveError")}</p>}
      </form>}
      {!!data.pending && !onSource && <p className="text-sm text-slate-700">{t("mistakes.pendingCount", { count: data.pending })}</p>}
      {data.analysis && <p className="text-sm text-slate-700">{data.analysis.summary[language]}</p>}
      {!data.analysis && !!data.resources.length && (
        <ul className="space-y-1 text-sm text-slate-700">
          {[...new Set(data.resources.map(({ source }) => source))].map((source) => (
            <li key={source}>{t(`mistakes.coachTip_${source}`)}</li>
          ))}
        </ul>
      )}
      {data.analysis && (
        <ul className="space-y-2">
          {data.analysis.actions.map(({ source, text }) => (
            <li key={source} className="flex flex-wrap items-center gap-2 text-sm text-slate-700">
              {onSource
                ? <Button variant="outline" size="sm" onClick={() => onSource(source)}>{t(`mistakes.${source}`)}</Button>
                : <strong>{t(`mistakes.${source}`)}</strong>}
              <span>{text[language]}</span>
            </li>
          ))}
        </ul>
      )}
      {!!data.resources.length && <div className="space-y-2">
        <h3 className="text-sm font-semibold">{t("mistakes.coachResources")}</h3>
        {(["WORD", "LESSON"] as const).map((kind) => {
          const resources = data.resources.filter((item) => item.kind === kind);
          if (!resources.length) return null;
          return <ul className="flex flex-wrap gap-2" key={kind}>
            {resources.map(({ title, url }) => (
              <li key={url} className="min-w-0 max-w-full"><Button asChild variant="outline" size="sm">
                <Link className="block max-w-full truncate" href={`/${locale}${url}`} title={title}>{title}</Link>
              </Button></li>
            ))}
          </ul>;
        })}
      </div>}
      {!onSource && (
        <Button asChild variant="outline" size="sm"><Link href={`/${locale}/learning/mistakes`}>{t("mistakes.title")}</Link></Button>
      )}
    </section>
  );
}
