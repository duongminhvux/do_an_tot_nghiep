"use client";

import { useEffect, useState } from "react";
import { arenaSocket } from "@/lib/arena-socket";
import type { FriendPlayer, FriendPresenceUpdate } from "@/lib/friendly-arena";
import { arenaService } from "@/services/arena.service";

export function useFriendInvitePlayers(
  roomId: string | undefined,
  enabled: boolean,
  memberIds: string,
  search: string,
) {
  const [players, setPlayers] = useState<FriendPlayer[]>([]);
  const [playersLoading, setPlayersLoading] = useState(false);

  useEffect(() => {
    if (!roomId || !enabled) return;
    let active = true;
    let requestVersion = 0;
    let timer: number | undefined;
    const members = new Set(memberIds.split(","));

    const loadPlayers = async () => {
      const version = ++requestVersion;
      try {
        const result = await arenaService.searchFriendPlayers(search);
        if (active && version === requestVersion) {
          setPlayers(
            result.filter((player) => !members.has(player.userId)),
          );
        }
      } catch {
        if (active && version === requestVersion) setPlayers([]);
      } finally {
        if (active && version === requestVersion) setPlayersLoading(false);
      }
    };

    const refresh = () => {
      setPlayersLoading(true);
      // An older HTTP snapshot must not overwrite a newer presence event.
      requestVersion++;
      window.clearTimeout(timer);
      timer = window.setTimeout(() => void loadPlayers(), 250);
    };
    const presenceChanged = ({ userId, online }: FriendPresenceUpdate) => {
      setPlayers((current) =>
        current.map((player) =>
          player.userId === userId ? { ...player, online } : player,
        ),
      );
      refresh();
    };

    arenaSocket.on("arena:presence-changed", presenceChanged);
    arenaSocket.on("arena:authenticated", refresh);
    refresh();
    return () => {
      active = false;
      requestVersion++;
      window.clearTimeout(timer);
      arenaSocket.off("arena:presence-changed", presenceChanged);
      arenaSocket.off("arena:authenticated", refresh);
    };
  }, [roomId, enabled, memberIds, search]);

  return { players, playersLoading };
}
