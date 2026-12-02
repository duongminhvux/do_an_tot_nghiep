"use client";

import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { userService } from "@/services/user.service";
import type { CreateUserPayload, UpdateUserPayload } from "@/types/user";

const usersKey = ["admin-users"] as const;

type UserTarget = { id: string; recordId?: string };

export function useAdminUsers(search: string, status: string, dateRange: string, page: number) {
  const queryClient = useQueryClient();
  const list = useQuery({
    queryKey: [...usersKey, search, status, dateRange, page],
    queryFn: () => userService.getAll({ search: search || undefined, status, dateRange, page, limit: 10 }),
  });
  const refreshList = () => {
    void queryClient.invalidateQueries({ queryKey: usersKey });
  };
  const createMutation = useMutation({
    mutationFn: (payload: CreateUserPayload) => userService.create(payload),
    onSuccess: refreshList,
  });
  const updateMutation = useMutation({
    mutationFn: ({ id, recordId, payload }: UserTarget & { payload: UpdateUserPayload }) =>
      userService.update(id, payload, recordId),
    onSuccess: refreshList,
  });
  const banMutation = useMutation({
    mutationFn: ({ id, recordId }: UserTarget) => userService.toggleBan(id, recordId),
    onSuccess: refreshList,
  });
  const deleteMutation = useMutation({
    mutationFn: ({ id, recordId }: UserTarget) => userService.delete(id, recordId),
    onSuccess: refreshList,
  });
  return { list, createMutation, updateMutation, banMutation, deleteMutation };
}
