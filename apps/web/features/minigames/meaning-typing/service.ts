import apiClient from "@/lib/axios";
import type {
  GameSession,
  GameStats,
  Sources,
  StartRequest,
  ScoreRecord,
} from "./types";
export const meaningTypingService = {
  async sources() {
    return (
      await apiClient.get<{ data: Sources }>(
        "/minigames/meaning-typing/vocabulary-sources",
      )
    ).data.data;
  },
  async start(request: StartRequest) {
    return (
      await apiClient.post<{ data: GameSession }>(
        "/minigames/meaning-typing/start",
        request,
      )
    ).data.data;
  },
  async save(score: number) {
    return (
      await apiClient.post<{ data: ScoreRecord }>("/minigames/results", {
        gameType: "MEANING_TYPING",
        score,
      })
    ).data.data;
  },
  async stats() {
    return (
      await apiClient.get<{ data: GameStats }>(
        "/minigames/results/MEANING_TYPING",
      )
    ).data.data;
  },
};
