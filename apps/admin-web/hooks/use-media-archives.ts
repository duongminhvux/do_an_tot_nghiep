import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { type ArchiveKind, type ExportOptions, mediaArchiveService } from "@/services/media-archive.service";

export function useMediaArchives(open: boolean, kind: ArchiveKind, authorized: boolean, page: number, ownerId?: string) {
  const queryClient = useQueryClient();
  const invalidate = () => queryClient.invalidateQueries({ queryKey: ["media-archives", ownerId] });
  const history = useQuery({
    queryKey: ["media-archives", ownerId, kind, page],
    queryFn: () => mediaArchiveService.history(kind, page),
    enabled: open && authorized && !!ownerId,
    refetchInterval: (query) => open && query.state.data?.some((job) =>
      ["UPLOADING", "QUEUED", "RUNNING"].includes(job.status)) ? 2000 : false,
  });
  return {
    history,
    estimate: useMutation({ mutationFn: mediaArchiveService.estimate }),
    create: useMutation({
      mutationFn: async ({ options, keys }: { options: ExportOptions; keys?: () => Promise<string[]> }) => {
        const resolved = keys ? { ...options, keys: await keys() } : options;
        if (resolved.keys && !resolved.keys.length) throw new Error("ARCHIVE_EMPTY");
        return mediaArchiveService.export(resolved);
      },
      onSuccess: invalidate,
    }),
    upload: useMutation({ mutationFn: mediaArchiveService.upload, onSuccess: invalidate }),
    confirm: useMutation({ mutationFn: mediaArchiveService.confirm, onSuccess: invalidate }),
    download: useMutation({ mutationFn: mediaArchiveService.download, onSuccess: (url) => {
      const link = document.createElement("a");
      link.href = url;
      link.referrerPolicy = "no-referrer";
      link.click();
    } }),
  };
}
