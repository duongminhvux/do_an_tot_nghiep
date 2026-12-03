"use client";

import { useState, type FormEvent } from "react";
import { Download, History, Upload } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { useMediaArchives } from "@/hooks/use-media-archives";
import { archiveUploadLimit, type ArchiveKind, type ExportOptions, type ExportScope } from "@/services/media-archive.service";

const scopeLabels = {
  all: ["All managed media", "Toàn bộ media"],
  filter: ["Current filters across all pages", "Bộ lọc hiện tại trên mọi trang"],
  selected: ["Selected files", "File đã chọn"],
  type: ["File type", "Loại file"],
  prefix: ["Storage folder", "Thư mục lưu trữ"],
  archive: ["Uploaded archive", "ZIP đã tải lên"],
};
const statuses = {
  UPLOADING: ["Uploading", "Đang tải lên"],
  QUEUED: ["Queued", "Đang chờ"],
  RUNNING: ["Running", "Đang xử lý"],
  PREVIEW: ["Ready to confirm", "Chờ xác nhận"],
  COMPLETED: ["Completed", "Hoàn tất"],
  FAILED: ["Failed", "Thất bại"],
};
const resultLabels = {
  new: ["New", "Mới"], existing: ["Skipped", "Bỏ qua"], conflict: ["Conflicts", "Xung đột"],
  invalidMetadata: ["Invalid metadata", "Metadata sai"], imported: ["Imported", "Đã nhập"], failed: ["Failed", "Thất bại"],
};
const fileTypes = {
  image: ["Image", "Ảnh"], audio: ["Audio", "Âm thanh"], video: ["Video", "Video"],
  document: ["Document", "Tài liệu"], other: ["Other", "Khác"],
};
const field = "block w-full rounded-md border border-input bg-background p-2 text-sm";

export function MediaArchiveToolbar({ en, canExport, canImport, ownerId, selectedKeys, filterKeys, filteredCount }: {
  en: boolean;
  canExport: boolean;
  canImport: boolean;
  ownerId?: string;
  selectedKeys: string[];
  filterKeys?: () => Promise<string[]>;
  filteredCount?: number;
}) {
  const language = en ? 0 : 1;
  const [mode, setMode] = useState<ArchiveKind | "history" | null>(null);
  const [kind, setKind] = useState<ArchiveKind>(canExport ? "export" : "import");
  const [page, setPage] = useState(0);
  const [scope, setScope] = useState<ExportScope>("all");
  const [type, setType] = useState("image");
  const [prefix, setPrefix] = useState("");
  const [file, setFile] = useState<File>();
  const archives = useMediaArchives(mode === "history", kind, kind === "export" ? canExport : canImport, page, ownerId);
  if (!canExport && !canImport) return null;

  function openHistory(next: ArchiveKind) {
    setKind(next);
    setPage(0);
    setMode("history");
  }

  function startExport(event: FormEvent) {
    event.preventDefault();
    archives.create.mutate({
      options,
      keys: scope === "filter" ? filterKeys : undefined,
    }, { onSuccess: () => openHistory("export") });
  }

  function startImport(event: FormEvent) {
    event.preventDefault();
    if (!file || file.size > archiveUploadLimit) return;
    archives.upload.mutate(file, { onSuccess: () => openHistory("import") });
  }

  const date = (value: string) => new Date(value).toLocaleString(en ? "en" : "vi-VN");
  const fileTooLarge = !!file && file.size > archiveUploadLimit;
  const choices: ExportScope[] = ["all", "filter", "selected", "type", "prefix"];
  const labels = { export: en ? "Export" : "Xuất ZIP", import: en ? "Import" : "Nhập ZIP",
    history: en ? "Job history" : "Lịch sử tác vụ" };
  const jobs = archives.history.data ?? [];
  const options: ExportOptions = { scope, keys: scope === "selected" ? selectedKeys : undefined,
    type: scope === "type" ? type : undefined, prefix: scope === "prefix" ? prefix.trim() : undefined };
  const canEstimate = scope === "all" || scope === "type" || (scope === "prefix" && !!prefix.trim()) ||
    (scope === "selected" && selectedKeys.length > 0 && selectedKeys.length <= 20);
  const empty = archives.create.error?.message === "ARCHIVE_EMPTY";
  const tooMany = archives.create.error?.message === "ARCHIVE_TOO_MANY_FILES";

  return (
    <div className="flex flex-wrap items-center gap-1">
      {canExport && <Button size="sm" variant="outline" onClick={() => {
        archives.create.reset();
        archives.estimate.reset();
        setScope(selectedKeys.length ? "selected" : "all");
        setMode("export");
      }}><Download className="size-4" />{labels.export}{selectedKeys.length > 0 && ` (${selectedKeys.length})`}</Button>}
      {canImport && <Button size="sm" variant="outline" onClick={() => {
        archives.upload.reset();
        setFile(undefined);
        setMode("import");
      }}><Upload className="size-4" />{labels.import}</Button>}
      <Button size="sm" variant="outline" onClick={() => openHistory(canExport ? "export" : "import")}>
        <History className="size-4" />{labels.history}
      </Button>

      <Dialog open={mode !== null} onOpenChange={(open) => { if (!open) setMode(null); }}>
        <DialogContent className={mode === "history" ? "max-w-2xl" : undefined}>
          <DialogHeader>
            <DialogTitle>{mode && labels[mode]}</DialogTitle>
            <DialogDescription>
              {mode === "export" && (en ? "The ZIP preserves storage keys, checksums and S3 metadata. Media has no separate database registry." : "ZIP giữ nguyên storage key, checksum và metadata S3. Media không có danh mục metadata riêng trong database.")}
              {mode === "import" && (en ? "Upload a ZIP of up to 256 MiB, review the preview, then confirm the restore." : "Tải ZIP tối đa 256 MiB, xem kết quả kiểm tra rồi xác nhận khôi phục.")}
              {mode === "history" && (en ? "Track the archive jobs you created." : "Theo dõi các tác vụ ZIP bạn đã tạo.")}
            </DialogDescription>
          </DialogHeader>
          {mode === "export" && <form className="space-y-3" onSubmit={startExport}>
            <label className="block space-y-1 text-sm">
              {en ? "Scope" : "Phạm vi"}
              <select className={field} value={scope} onChange={(e) => { setScope(e.target.value as ExportScope); archives.estimate.reset(); }}>
                {choices.map((choice) => <option key={choice} value={choice}
                  disabled={(choice === "filter" && !filterKeys) || (choice === "selected" && !selectedKeys.length)}>
                  {scopeLabels[choice][language]}
                </option>)}
              </select>
            </label>
            {scope === "type" && <select className={field} aria-label={scopeLabels.type[language]} value={type}
              onChange={(e) => { setType(e.target.value); archives.estimate.reset(); }}>
              {Object.entries(fileTypes).map(([value, labels]) => <option value={value} key={value}>{labels[language]}</option>)}
            </select>}
            {scope === "prefix" && <input className={field} aria-label={scopeLabels.prefix[language]} placeholder="uploads/avatars/" value={prefix}
              onChange={(e) => { setPrefix(e.target.value); archives.estimate.reset(); }} required />}
            <p className="text-xs text-muted-foreground">
              {scope === "selected" ? selectedKeys.length : scope === "filter" ? filteredCount : undefined}
              {(scope === "selected" || (scope === "filter" && filteredCount !== undefined)) && (en ? " files. " : " file. ")}
              {en ? "Each ZIP is limited to 4,000 files and 248 MiB of media." : "Mỗi ZIP chứa tối đa 4.000 file và 248 MiB media."}
            </p>
            {canEstimate && <div className="flex flex-wrap items-center gap-2 text-sm">
              <Button type="button" size="sm" variant="outline" disabled={archives.estimate.isPending}
                onClick={() => archives.estimate.mutate(options)}>{en ? "Estimate size" : "Ước tính dung lượng"}</Button>
              {archives.estimate.data && <span>{archives.estimate.data.files} {en ? "files" : "file"} · {(archives.estimate.data.bytes / 1048576)
                .toLocaleString(en ? "en" : "vi-VN", { maximumFractionDigits: 2 })} MiB</span>}
              {archives.estimate.isError && <span role="alert">{en ? "Estimate unavailable." : "Chưa lấy được ước tính."}</span>}
            </div>}
            {archives.create.isError && <p role="alert" className="text-sm text-destructive">
              {empty ? (en ? "No managed files match." : "Không có file nội bộ phù hợp.")
                : tooMany ? (en ? "Choose a narrower filter." : "Hãy thu hẹp bộ lọc.")
                  : en ? "Could not queue the export." : "Không tạo được tác vụ xuất."}
            </p>}
            <Button type="submit" disabled={archives.create.isPending}>{archives.create.isPending ? (en ? "Preparing…" : "Đang chuẩn bị…") : labels.export}</Button>
          </form>}
          {mode === "import" && <form className="space-y-3" onSubmit={startImport}>
            <input className={field} aria-label={labels.import} type="file" accept=".zip,application/zip" onChange={(e) => setFile(e.target.files?.[0])} required />
            {(fileTooLarge || archives.upload.isError) && <p role="alert" className="text-sm text-destructive">
              {fileTooLarge ? (en ? "ZIP exceeds 256 MiB." : "ZIP vượt quá 256 MiB.") : en ? "Could not upload the archive." : "Không tải được ZIP lên."}
            </p>}
            <Button type="submit" disabled={!file || fileTooLarge || archives.upload.isPending}>
              {archives.upload.isPending ? statuses.UPLOADING[language] : (en ? "Upload and validate" : "Tải lên và kiểm tra")}
            </Button>
          </form>}
          {mode === "history" && <div className="space-y-3">
            <div className="flex flex-wrap gap-2">
              {canExport && <Button size="sm" variant={kind === "export" ? "default" : "outline"} onClick={() => openHistory("export")}>{labels.export}</Button>}
              {canImport && <Button size="sm" variant={kind === "import" ? "default" : "outline"} onClick={() => openHistory("import")}>{labels.import}</Button>}
            </div>
            {archives.history.isPending && <p role="status">{en ? "Loading…" : "Đang tải…"}</p>}
            {archives.history.isError && <p role="alert">{en ? "Could not load jobs." : "Không tải được lịch sử."}</p>}
            {(archives.download.isError || archives.confirm.isError) && <p role="alert" className="text-sm text-destructive">{en ? "The archive is unavailable or has expired." : "ZIP không khả dụng hoặc đã hết hạn."}</p>}
            {archives.history.isSuccess && !jobs.length && <p className="text-sm text-muted-foreground">{en ? "No jobs on this page." : "Trang này chưa có tác vụ."}</p>}
            {jobs.map((job) => {
              const { progress } = job;
              const available = new Date(job.expiresAt).getTime() > Date.now();
              return <section key={job.id} className="space-y-2 rounded-md border p-3 text-sm">
                <div className="flex flex-wrap justify-between gap-2 font-medium">
                  <span>{scopeLabels[job.scope.scope][language]} {job.scope.prefix ?? job.scope.type}</span>
                  <span>{statuses[job.status][language]}</span>
                </div>
                <p className="text-xs text-muted-foreground">{job.ownerName} · {date(job.createdAt)}</p>
                {progress.total !== undefined && <div>
                  <p>{progress.processed ?? 0}/{progress.total} {en ? "files" : "file"} · {((progress.bytes ?? 0) / 1048576).toLocaleString(en ? "en" : "vi-VN", { maximumFractionDigits: 2 })} MiB</p>
                  <progress className="block w-full" max={Math.max(1, progress.total)} value={progress.processed ?? 0}
                    aria-label={en ? "Files processed" : "Số file đã xử lý"} />
                </div>}
                {job.kind === "import" && <p className="text-xs">
                  {Object.entries(resultLabels).filter(([key]) => key in progress).map(([key, label]) =>
                    `${label[language]} ${progress[key as keyof typeof progress]}`).join(" · ")}
                </p>}
                {job.error && <p className="text-destructive">{job.error}</p>}
                {job.status === "PREVIEW" && available && <Button size="sm" onClick={() => archives.confirm.mutate(job.id)}
                  disabled={archives.confirm.isPending}>{en ? "Confirm restore" : "Xác nhận khôi phục"}</Button>}
                {job.status === "COMPLETED" && job.kind === "export" && <>
                  <p className="text-xs text-muted-foreground">{en ? "Download expires" : "Hạn tải ZIP"} {date(job.expiresAt)}</p>
                  {available && <Button size="sm" variant="outline" onClick={() => archives.download.mutate(job.id)}
                    disabled={archives.download.isPending}><Download className="size-4" />{en ? "Download ZIP" : "Tải ZIP"}</Button>}
                </>}
              </section>;
            })}
            {(page > 0 || jobs.length === 20) && <div className="flex gap-2">
              <Button size="sm" variant="outline" disabled={!page} onClick={() => setPage(page - 1)}>{en ? "Previous" : "Trang trước"}</Button>
              <Button size="sm" variant="outline" disabled={jobs.length < 20} onClick={() => setPage(page + 1)}>{en ? "Next" : "Trang sau"}</Button>
            </div>}
          </div>}
        </DialogContent>
      </Dialog>
    </div>
  );
}
