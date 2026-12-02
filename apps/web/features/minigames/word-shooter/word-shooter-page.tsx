"use client";
import { GameAudioToggle } from "../shared/game-audio-toggle";
import { useState } from "react";
import { useParams } from "next/navigation";
import { useTranslation } from "react-i18next";
import { useMinigameSetup } from "../shared/use-minigame-setup";
import { Crosshair } from "lucide-react";
import {
  ErrorState,
  LoadingState,
  PageHeader,
  PageShell,
} from "@/components/ui/page";
import { wordShooterService } from "./service";
import { WordShooterSetup } from "./components/word-shooter-setup";
import { WordShooterGame } from "./components/word-shooter-game";
export function WordShooterPage() {
  const params = useParams(),
    locale = params.locale === "en" ? "en" : "vi";
  const { t } = useTranslation("minigames");
  const [selected, setSelected] = useState<string[]>([]);
  const { session, sources, stats, error, starting, start, changeSources } =
    useMinigameSetup("word-shooter", wordShooterService, "WORD_SHOOTER_MIN_WORDS");
  if (session)
    return (
      <main className="flex h-[calc(100dvh-3.5rem)] min-h-0 w-full min-w-0 flex-col gap-2 overflow-hidden bg-background p-2 sm:p-3">
        <header className="flex shrink-0 items-center gap-2.5">
          <span className="flex size-8 shrink-0 items-center justify-center rounded-lg bg-indigo-50 text-indigo-600">
            <Crosshair className="size-4" />
          </span>
          <div className="min-w-0">
            <h1 className="truncate text-base font-semibold text-slate-900">
              {t("shooter_title")}
            </h1>
            <p className="truncate text-xs text-slate-500">{t("shooter_subtitle")}</p>
          </div>
          <div className="ml-auto">
            <GameAudioToggle enabled={session.data.config.audioEnabled !== false} />
          </div>
        </header>
        {error && <ErrorState message={error} className="shrink-0 py-2" />}
        <WordShooterGame
          key={session.key}
          session={session.data}
          locale={locale}
          starting={starting}
          onAgain={() => start(selected)}
          onChange={changeSources}
        />
      </main>
    );
  return (
    <PageShell>
      <PageHeader
        back={{ href: "/" + locale + "/games", label: t("back_games") }}
        icon={Crosshair}
        title={t("shooter_title")}
        description={t("shooter_subtitle")}
      />
      {error && <ErrorState message={error} />}
      {sources.isPending ? (
        <LoadingState label={t("loading_sources")} />
      ) : sources.isError ? (
        <ErrorState
          message={t("sources_failed")}
          onRetry={() => void sources.refetch()}
          retryLabel={t("retry")}
        />
      ) : sources.data ? (
        <WordShooterSetup
          sources={sources.data}
          stats={stats.data}
          selected={selected}
          onSelect={setSelected}
          busy={starting}
          onStart={() => start(selected)}
        />
      ) : null}
    </PageShell>
  );
}
