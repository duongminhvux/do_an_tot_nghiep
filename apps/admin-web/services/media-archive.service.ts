import type { MediaCategory, MediaItemKind } from "@repo/shared-types";
import apiClient from "@/lib/axios";
import { mediaLibraryService } from "./media-library.service";

export type ExportScope = "all" | "filter" | "selected" | "type" | "prefix";
export type ArchiveKind = "export" | "import";
export type ExportOptions = {
  scope: ExportScope;
  keys?: string[];
  type?: string;
  prefix?: string;
};
export interface ArchiveJob {
  id: string;
  ownerName: string;
  kind: ArchiveKind;
  status: "UPLOADING" | "QUEUED" | "RUNNING" | "PREVIEW" | "COMPLETED" | "FAILED";
  scope: { scope: ExportScope | "archive"; type?: string; prefix?: string };
  createdAt: string;
  expiresAt: string;
  progress: Partial<Record<"total" | "bytes" | "processed" | "new" | "existing" | "conflict" | "imported" | "failed" | "invalidMetadata", number>>;
  error?: string;
}

const root = "/admin/media-library/archive";
const uploadPartSize = 64 * 1024 * 1024;
export const archiveUploadLimit = 256 * 1024 * 1024;
const uploadOptions = { headers: { "Content-Type": "application/zip" }, timeout: 300_000 };
const managedRoots = new Set(["uploads", "vocab", "toeic", "dictation", "pdf-ai"]);

export function archiveStorageKey(value: string) {
  try {
    const url = new URL(value, typeof window === "undefined" ? "https://media.invalid" : window.location.origin);
    const marker = "/media/";
    const index = url.pathname.indexOf(marker);
    if (index < 0) return null;
    const key = decodeURIComponent(url.pathname.slice(index + marker.length));
    return managedRoots.has(key.split("/", 1)[0] ?? "") ? key : null;
  } catch {
    return null;
  }
}

export const mediaArchiveService = {
  async filterKeys(category: MediaCategory, kind: MediaItemKind, search: string, type: string) {
    const keys = new Set<string>();
    const pageSize = 50;
    for (let page = 1; ; page++) {
      const result = await mediaLibraryService.list(category, { kind, search, page, pageSize });
      for (let offset = 0; offset < result.items.length; offset += 8) {
        const details = await Promise.all(result.items.slice(offset, offset + 8).map((item) =>
          mediaLibraryService.detail(category, item.id, item.kind)));
        for (const detail of details) {
          for (const asset of detail.assets) {
            const key = archiveStorageKey(asset.url);
            if (key && (type === "all" || asset.type === type)) keys.add(key);
          }
        }
        if (keys.size > 4000) throw new Error("ARCHIVE_TOO_MANY_FILES");
      }
      if (!result.items.length || page * pageSize >= result.total) return [...keys];
    }
  },
  async export(options: ExportOptions) {
    return (await apiClient.post<{ data: ArchiveJob }>(`${root}/export`, options)).data.data;
  },
  async estimate(options: ExportOptions) {
    return (await apiClient.post<{ data: { files: number; bytes: number } }>(`${root}/export/estimate`, options)).data.data;
  },
  async upload(file: File) {
    if (file.size <= uploadPartSize) {
      return (await apiClient.post<{ data: ArchiveJob }>(`${root}/import`, file, uploadOptions)).data.data;
    }
    let job = (await apiClient.post<{ data: ArchiveJob }>(`${root}/import/multipart`, { size: file.size })).data.data;
    for (let start = 0; start < file.size; start += uploadPartSize) {
      const part = file.slice(start, start + uploadPartSize, "application/zip");
      job = (await apiClient.put<{ data: ArchiveJob }>(`${root}/import/multipart/${job.id}/${start / uploadPartSize}`, part, uploadOptions)).data.data;
    }
    return job;
  },
  async confirm(id: string) {
    return (await apiClient.post<{ data: ArchiveJob }>(`${root}/import/${id}/confirm`)).data.data;
  },
  async history(kind: ArchiveKind, page: number) {
    return (await apiClient.get<{ data: ArchiveJob[] }>(`${root}/${kind}`, { params: { offset: page * 20 } })).data.data;
  },
  async download(id: string) {
    const { data } = (await apiClient.get<{ data: { path: string } }>(`${root}/export/${id}/download`)).data;
    return apiClient.getUri({ url: data.path });
  },
};
