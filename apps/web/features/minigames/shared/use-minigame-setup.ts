"use client";

import { useMutation, useQuery } from "@tanstack/react-query";
import { useState } from "react";
import { useTranslation } from "react-i18next";
import { isAxiosError } from "axios";
import type { StartRequest } from "../typing-rush/types";

type GameSetupService<Sources, Stats, Session> = {
  sources: () => Promise<Sources>;
  stats: () => Promise<Stats>;
  start: (request: StartRequest) => Promise<Session>;
};

export function useMinigameSetup<
  Sources extends { settings?: { minWordCount?: number } },
  Stats,
  Session,
>(
  game: "typing-rush" | "meaning-typing" | "word-shooter",
  service: GameSetupService<Sources, Stats, Session>,
  minimumWordsCode: string,
) {
  const { t } = useTranslation("minigames");
  const [session, setSession] = useState<{ data: Session; key: number } | null>(null);
  const [error, setError] = useState("");

  const sources = useQuery({
    queryKey: ["minigames", game, "sources"],
    queryFn: service.sources,
    enabled: !session,
    staleTime: 0,
    refetchOnMount: "always",
    refetchOnWindowFocus: true,
    refetchInterval: session ? false : 30_000,
  });
  const stats = useQuery({
    queryKey: ["minigames", game, "stats"],
    queryFn: service.stats,
    enabled: !session,
    refetchOnWindowFocus: false,
  });

  const startMutation = useMutation({
    mutationFn: (selected: string[]) => service.start({
      difficulty: "NORMAL",
      sources: selected.map((key) => {
        const [type, id] = key.split(":");
        if ((type !== "SYSTEM" && type !== "USER") || !id) {
          throw new Error("Invalid minigame source");
        }
        return { type, id };
      }),
    }),
    onMutate: () => setError(""),
    onSuccess: (data) => setSession({ data, key: Date.now() }),
    onError: async (reason) => {
      const code = isAxiosError<{ message?: unknown }>(reason)
        ? reason.response?.data?.message
        : undefined;
      if (code === minimumWordsCode) {
        const { data } = await sources.refetch();
        setError(t(game === "word-shooter" ? "shooter_minimum_words" : "minimum_words", {
          count: data?.settings?.minWordCount ?? sources.data?.settings?.minWordCount ?? 10,
        }));
      } else {
        setError(t(code === "MINIGAME_DISABLED"
          ? "disabled"
          : code === "MINIGAME_SOURCE_UNAVAILABLE"
            ? "source_unavailable"
            : "request_failed"));
      }
    },
  });

  return {
    session,
    sources,
    stats,
    error,
    starting: startMutation.isPending,
    start: (selected: string[]) => {
      if (!startMutation.isPending) startMutation.mutate(selected);
    },
    changeSources: () => {
      setSession(null);
      setError("");
    },
  };
}
