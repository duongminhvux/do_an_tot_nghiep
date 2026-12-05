"use client";

import { isAxiosError } from "axios";
import Link from "next/link";
import { useParams, useSearchParams } from "next/navigation";
import { useState } from "react";
import { ArrowLeft, ChevronLeft, ChevronRight, Eye, FileStack, Inbox, Layers, Plus, Search, X } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { useDebounce } from "@/hooks/use-debounce";
import { hasPermissions } from "@/lib/admin-permissions";
import { useAppSelector } from "@/redux/hooks";
import { cn } from "@/lib/utils";
import type { BankItem, BankQuestionInput } from "./question-bank.service";
import { useBankQuestionDetail, useQuestionBank } from "./use-question-bank";

const keys = ["A", "B", "C", "D"] as const;
const selectClass = "h-9 bg-white text-sm text-slate-700 shadow-xs";
const ALL = "ALL";
const fieldLabel = "text-xs font-medium text-slate-600";
const card = "rounded-xl border border-slate-200/80 bg-white shadow-xs";

const emptyQuestion: BankQuestionInput = {
  part: 5, section: "READING", content: "",
  options: keys.map(key => ({ key, text: "" })), correctAnswer: "A",
};

export function QuestionBank() {
  const { locale } = useParams<{ locale: string }>();
  const examId = useSearchParams().get("exam") || undefined;
  const user = useAppSelector(state => state.auth.user);
  const say = (vi: string, en: string) => locale === "vi" ? vi : en;
  const [kind, setKind] = useState<"question" | "group">("question");
  const [search, setSearch] = useState("");
  const [part, setPart] = useState("");
  const [section, setSection] = useState("");
  const [page, setPage] = useState(1);
  const [selected, setSelected] = useState<{ questionIds: string[]; groupIds: string[] }>({ questionIds: [], groupIds: [] });
  const [detailId, setDetailId] = useState<string>();
  const [draft, setDraft] = useState<BankQuestionInput>();
  const [previousId, setPreviousId] = useState<string>();
  const [notice, setNotice] = useState("");
  const [groupDraft, setGroupDraft] = useState<{ part: number; text: string; previousId?: string }>();
  const [groupTitle, setGroupTitle] = useState<string>();
  const debouncedSearch = useDebounce(search, 300);
  const { list, attach, save, archive, createGroup, renameGroup } = useQuestionBank({ kind, search: debouncedSearch, part, section, page }, examId);
  const detail = useBankQuestionDetail(kind, detailId);
  const itemType = kind === "group" ? "groupIds" : "questionIds";
  const isSelected = (item: BankItem) => selected[itemType].includes(item.id);
  const switchItem = (item: BankItem) => setSelected(previous => ({
    ...previous,
    [itemType]: isSelected(item) ? previous[itemType].filter(id => id !== item.id) : [...previous[itemType], item.id],
  }));
  const error = attach.error ?? save.error ?? archive.error ?? createGroup.error ?? renameGroup.error ?? list.error ?? detail.error;
  const response = isAxiosError<{ message?: string | string[] }>(error) ? error.response?.data?.message : undefined;
  const actionLabel = draft && previousId ? say("Lưu phiên bản mới", "Save new version") : say("Tạo câu hỏi", "Create question");

  function edit(item?: BankItem) {
    setPreviousId(item?.id);
    setDraft(item ? {
      part: item.body.part, section: item.body.section, content: item.body.content ?? "",
      correctAnswer: item.body.correct_answer ?? "A", options: item.body.options ?? emptyQuestion.options,
      explanation: item.body.explanation ?? "", imageUrl: item.body.image_url ?? "", audioUrl: item.body.audio_url ?? "",
    } : emptyQuestion);
  }

  const canCreate = hasPermissions(user, "toeic.create");
  const canUpdate = hasPermissions(user, "toeic.update");
  const total = list.data?.total ?? 0;
  const lastPage = list.data ? Math.max(1, Math.ceil(total / list.data.limit)) : 1;
  const selectedCount = selected.questionIds.length + selected.groupIds.length;

  return <main className="min-h-screen space-y-6 bg-slate-50/50 p-4 sm:p-6 md:p-8">
    <header className="flex flex-col gap-4 sm:flex-row sm:items-end sm:justify-between">
      <div>
        {examId && <Link href={`/${locale}/assessment/${examId}`}
          className="mb-2 inline-flex items-center gap-1 rounded text-xs font-medium text-slate-500 transition-colors hover:text-blue-600 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-blue-500/40">
          <ArrowLeft className="size-3.5" aria-hidden="true" />{say("Quay lại đề thi", "Back to exam")}
        </Link>}
        <h1 className="text-xl font-bold tracking-tight text-slate-900 sm:text-2xl">{say("Ngân hàng câu hỏi TOEIC", "TOEIC question bank")}</h1>
        <p className="mt-1 text-xs text-slate-500 sm:text-sm">
          {examId
            ? say("Chọn câu hỏi hoặc nhóm ngữ liệu để thêm vào đề đang soạn.", "Pick questions or passage groups to add to the exam you are editing.")
            : say("Kho câu hỏi dùng chung cho mọi đề. Mỗi lần chỉnh sửa tạo một phiên bản mới.", "Shared questions for every exam. Each edit creates a new version.")}
        </p>
      </div>
      {examId && canCreate ? (
        <Button className="shrink-0 bg-blue-600 hover:bg-blue-700" disabled={!selectedCount || attach.isPending}
          onClick={() => attach.mutate(selected, { onSuccess: () => {
            setSelected({ questionIds: [], groupIds: [] });
            setNotice(say("Đã thêm vào đề", "Added to exam"));
          } })}>
          <Plus aria-hidden="true" />{say("Thêm các mục đã chọn", "Add selected items")}{selectedCount > 0 && ` (${selectedCount})`}
        </Button>
      ) : !examId && canCreate && (kind === "question"
        ? <Button className="shrink-0 bg-blue-600 hover:bg-blue-700" onClick={() => edit()}><Plus aria-hidden="true" />{say("Tạo câu hỏi", "Create question")}</Button>
        : <Button className="shrink-0 bg-blue-600 hover:bg-blue-700" onClick={() => setGroupDraft({ part: 3, text: "" })}><Plus aria-hidden="true" />{say("Tạo nhóm từ văn bản", "Create group from text")}</Button>)}
    </header>

    <div className={cn(card, "flex flex-col gap-3 p-3 lg:flex-row lg:items-center")}>
      <div role="radiogroup" aria-label={say("Loại", "Type")} className="inline-flex shrink-0 rounded-lg bg-slate-100 p-1">
        {([["question", FileStack, say("Câu hỏi độc lập", "Standalone questions")], ["group", Layers, say("Nhóm ngữ liệu", "Passage groups")]] as const).map(([value, Icon, label]) =>
          <button key={value} type="button" role="radio" aria-checked={kind === value}
            onClick={() => { setKind(value); setPage(1); setDetailId(undefined); }}
            className={cn("inline-flex h-8 cursor-pointer items-center gap-1.5 rounded-md px-3 text-sm font-medium transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-blue-500/40",
              kind === value ? "bg-white text-blue-700 shadow-xs" : "text-slate-600 hover:text-slate-900")}>
            <Icon className="size-4" aria-hidden="true" />{label}
          </button>)}
      </div>
      <div className="flex flex-1 flex-wrap items-center gap-2 lg:justify-end">
        <Select value={section || ALL} onValueChange={value => { setSection(value === ALL ? "" : value); setPage(1); }}>
          <SelectTrigger aria-label="Section" className={cn(selectClass, "w-40")}><SelectValue /></SelectTrigger>
          <SelectContent>
            <SelectItem value={ALL}>{say("Mọi kỹ năng", "All sections")}</SelectItem>
            <SelectItem value="LISTENING">Listening</SelectItem>
            <SelectItem value="READING">Reading</SelectItem>
          </SelectContent>
        </Select>
        <Select value={part || ALL} onValueChange={value => { setPart(value === ALL ? "" : value); setPage(1); }}>
          <SelectTrigger aria-label="Part" className={cn(selectClass, "w-32")}><SelectValue /></SelectTrigger>
          <SelectContent>
            <SelectItem value={ALL}>{say("Mọi Part", "All parts")}</SelectItem>
            {Array.from({ length: 7 }, (_, i) => <SelectItem key={i + 1} value={String(i + 1)}>Part {i + 1}</SelectItem>)}
          </SelectContent>
        </Select>
        <div className="relative w-full sm:w-72">
          <Search className="pointer-events-none absolute left-3 top-1/2 size-4 -translate-y-1/2 text-slate-400" aria-hidden="true" />
          <Input type="search" aria-label={say("Tìm trong ngân hàng", "Search the bank")} className="h-9 pl-9"
            placeholder={say("Tìm trong ngân hàng…", "Search the bank…")} value={search}
            onChange={e => { setSearch(e.target.value); setPage(1); }} />
        </div>
      </div>
    </div>

    {error && <p role="alert" className="rounded-lg border border-red-200 bg-red-50 px-4 py-3 text-sm text-red-700">
      {Array.isArray(response) ? response.join(" · ") : response || error.message}
    </p>}
    {notice && <div role="status" className="flex items-center justify-between gap-3 rounded-lg border border-emerald-200 bg-emerald-50 px-4 py-3 text-sm text-emerald-800">
      {notice}
      <button type="button" aria-label={say("Đóng thông báo", "Dismiss")} onClick={() => setNotice("")}
        className="cursor-pointer rounded p-0.5 text-emerald-700 hover:bg-emerald-100"><X className="size-4" /></button>
    </div>}

    <div className={cn("grid gap-6", detail.data && "xl:grid-cols-[minmax(0,1fr)_420px]")}>
      <section className={cn(card, "overflow-hidden")}>
        <div className="flex items-center justify-between border-b border-slate-100 px-4 py-3">
          <h2 className="text-sm font-semibold text-slate-900">{kind === "group" ? say("Nhóm ngữ liệu", "Passage groups") : say("Câu hỏi độc lập", "Standalone questions")}</h2>
          <span className="text-xs text-slate-500">{total} {say("mục", "items")}</span>
        </div>
        {list.isPending ? (
          <ul aria-busy="true" aria-label={say("Đang tải…", "Loading…")} className="divide-y divide-slate-100">
            {Array.from({ length: 5 }, (_, i) => <li key={i} className="flex items-center gap-3 px-4 py-4">
              <span className="h-5 w-14 animate-pulse rounded bg-slate-100" />
              <span className="h-4 flex-1 animate-pulse rounded bg-slate-100" />
              <span className="h-8 w-20 animate-pulse rounded bg-slate-100" />
            </li>)}
          </ul>
        ) : !list.data?.items.length ? (
          <div className="flex flex-col items-center gap-2 px-4 py-16 text-center">
            <span className="flex size-11 items-center justify-center rounded-full bg-slate-100 text-slate-400"><Inbox className="size-5" aria-hidden="true" /></span>
            <p className="text-sm font-medium text-slate-700">{say("Không có kết quả", "No results")}</p>
            <p className="text-xs text-slate-500">{say("Thử đổi bộ lọc hoặc từ khóa tìm kiếm.", "Try other filters or keywords.")}</p>
          </div>
        ) : (
          <ul className="divide-y divide-slate-100">
            {list.data.items.map(item => <li key={item.id}
              className={cn("flex items-start gap-3 px-4 py-3 transition-colors hover:bg-slate-50",
                (isSelected(item) || detailId === item.id) && "bg-blue-50/60 hover:bg-blue-50/60")}>
              {examId && <input type="checkbox" className="mt-1 size-4 cursor-pointer accent-blue-600" aria-label={say("Chọn mục", "Select item")}
                checked={isSelected(item)} onChange={() => switchItem(item)} />}
              <div className="min-w-0 flex-1">
                <div className="mb-1 flex flex-wrap items-center gap-1.5">
                  <span className="rounded bg-blue-50 px-1.5 py-0.5 text-[11px] font-semibold text-blue-700">Part {item.body.part}</span>
                  <span className={cn("rounded px-1.5 py-0.5 text-[11px] font-medium",
                    item.body.section === "LISTENING" ? "bg-violet-50 text-violet-700" : "bg-amber-50 text-amber-700")}>
                    {item.body.section === "LISTENING" ? "Listening" : "Reading"}
                  </span>
                  {kind === "group" && <span className="text-[11px] text-slate-500">
                    {item.body.passages?.length ?? 0} / {item.body.questions?.length ?? 0} {say("đoạn / câu", "passages / questions")}
                  </span>}
                </div>
                <p className="line-clamp-2 break-words text-sm text-slate-800">{item.body.title ?? item.body.content}</p>
              </div>
              <span className="mt-0.5 shrink-0 whitespace-nowrap rounded-full bg-slate-100 px-2 py-0.5 text-[11px] font-medium text-slate-600">
                {item.examCount} {say("đề", "exams")}
              </span>
              <Button size="sm" variant="outline" className="shrink-0" onClick={() => setDetailId(item.id)}>
                <Eye aria-hidden="true" />{say("Chi tiết", "Details")}
              </Button>
            </li>)}
          </ul>
        )}
        <div className="flex items-center justify-between border-t border-slate-100 px-4 py-3">
          <span className="text-xs text-slate-500">{say("Trang", "Page")} {page} / {lastPage}</span>
          <div className="flex gap-2">
            <Button size="sm" variant="outline" disabled={page === 1} onClick={() => setPage(page - 1)}>
              <ChevronLeft aria-hidden="true" />{say("Trước", "Previous")}
            </Button>
            <Button size="sm" variant="outline" disabled={!list.data || page * list.data.limit >= list.data.total} onClick={() => setPage(page + 1)}>
              {say("Sau", "Next")}<ChevronRight aria-hidden="true" />
            </Button>
          </div>
        </div>
      </section>

      {detail.data && <aside className={cn(card, "h-fit space-y-4 p-5 xl:sticky xl:top-20")}>
        <div className="flex items-start justify-between gap-3">
          <div className="min-w-0">
            <span className="rounded bg-blue-50 px-1.5 py-0.5 text-[11px] font-semibold text-blue-700">Part {detail.data.body.part}</span>
            <h2 className="mt-2 break-words text-base font-semibold text-slate-900">{detail.data.body.title ?? detail.data.body.content}</h2>
          </div>
          <button type="button" aria-label={say("Đóng", "Close")} onClick={() => setDetailId(undefined)}
            className="cursor-pointer rounded-md p-1 text-slate-400 transition-colors hover:bg-slate-100 hover:text-slate-700"><X className="size-4" /></button>
        </div>
        {!!detail.data.body.options?.length && <ul className="space-y-1.5">
          {detail.data.body.options.map(option => {
            const correct = kind === "question" && option.key === detail.data?.body.correct_answer;
            return <li key={option.key} className={cn("flex gap-2 rounded-lg border px-3 py-2 text-sm",
              correct ? "border-emerald-200 bg-emerald-50 text-emerald-900" : "border-slate-200 text-slate-700")}>
              <span className="font-semibold">{option.key}.</span><span className="break-words">{option.text}</span>
            </li>;
          })}
        </ul>}
        {kind === "question" && <p className="text-sm text-slate-600">{say("Đáp án", "Answer")}: <span className="font-semibold text-emerald-700">{detail.data.body.correct_answer}</span></p>}
        {detail.data.groupPassages?.map((passage, index) => <p key={`${passage.id}-${index}`}
          className="whitespace-pre-line rounded-lg bg-slate-50 p-3 text-sm text-slate-700">{passage.content}</p>)}
        {!!detail.data.groupQuestions?.length && <ol className="space-y-1 text-sm text-slate-700">
          {detail.data.groupQuestions.map((question, index) => <li key={`${question.id}-${index}`}>{index + 1}. {question.content}</li>)}
        </ol>}
        {detail.data.body.explanation && <div>
          <p className={fieldLabel}>{say("Giải thích", "Explanation")}</p>
          <p className="mt-1 text-sm text-slate-700">{detail.data.body.explanation}</p>
        </div>}
        {!!detail.data.exams?.length && <div>
          <p className={fieldLabel}>{say("Đang dùng trong", "Used in")}</p>
          <ul className="mt-1 space-y-1">
            {detail.data.exams.map(exam => <li key={exam.id}>
              <Link className="text-sm font-medium text-blue-600 hover:underline" href={`/${locale}/assessment/${exam.id}`}>{exam.title}</Link>
            </li>)}
          </ul>
        </div>}
        <p className="rounded-lg bg-amber-50 px-3 py-2 text-xs text-amber-800">
          {say("Chỉnh sửa sẽ tạo phiên bản mới. Các đề hiện tại giữ phiên bản cũ.", "Editing creates a new version. Existing exams keep their current version.")}
        </p>
        <div className="flex flex-wrap gap-2 border-t border-slate-100 pt-4">
          {kind === "question" && canUpdate && <Button size="sm" className="bg-blue-600 hover:bg-blue-700" onClick={() => edit(detail.data)}>{say("Chỉnh sửa", "Edit")}</Button>}
          {kind === "group" && canUpdate && <Button size="sm" variant="outline"
            onClick={() => setGroupTitle(detail.data?.body.title ?? "")}>{say("Tạo phiên bản với tiêu đề mới", "Create version with a new title")}</Button>}
          {kind === "group" && canUpdate && <Button size="sm" variant="outline"
            onClick={() => {
              if (detail.data) setGroupDraft({ part: detail.data.body.part, text: "", previousId: detail.data.id });
            }}>{say("Tạo phiên bản nội dung", "Create content version")}</Button>}
          {detail.data.previousVersionId && <Button size="sm" variant="outline" onClick={() => setDetailId(detail.data?.previousVersionId ?? undefined)}>{say("Phiên bản trước", "Previous version")}</Button>}
          {kind === "question" && hasPermissions(user, "toeic.delete") && !detail.data.exams?.length && <Button size="sm" variant="outline"
            className="border-red-200 text-red-600 hover:bg-red-50 hover:text-red-700" onClick={() => {
              if (detail.data && window.confirm(say("Lưu trữ câu hỏi này?", "Archive this question?"))) {
                archive.mutate(detail.data.id, { onSuccess: () => setDetailId(undefined) });
              }
            }}>{say("Lưu trữ", "Archive")}</Button>}
        </div>
        {groupTitle !== undefined && kind === "group" && <form className="space-y-2 border-t border-slate-100 pt-4" onSubmit={event => {
          event.preventDefault();
          if (!detail.data) return;
          renameGroup.mutate({ id: detail.data.id, title: groupTitle }, { onSuccess: item => {
            setGroupTitle(undefined);
            setDetailId(item.id);
          } });
        }}>
          <label className="block space-y-1">
            <span className={fieldLabel}>{say("Tiêu đề nhóm", "Group title")}</span>
            <Input required value={groupTitle} onChange={event => setGroupTitle(event.target.value)} />
          </label>
          <div className="flex gap-2">
            <Button size="sm" type="submit" className="bg-blue-600 hover:bg-blue-700" disabled={renameGroup.isPending}>{say("Lưu phiên bản mới", "Save new version")}</Button>
            <Button size="sm" type="button" variant="outline" onClick={() => setGroupTitle(undefined)}>{say("Hủy", "Cancel")}</Button>
          </div>
        </form>}
      </aside>}
    </div>

    {groupDraft && <form className={cn(card, "space-y-4 p-5")} onSubmit={event => {
      event.preventDefault();
      createGroup.mutate({ ...groupDraft, locale }, { onSuccess: item => {
        setGroupDraft(undefined);
        setDetailId(item.id);
      } });
    }}>
      <div>
        <h2 className="text-base font-semibold text-slate-900">{groupDraft.previousId ? say("Tạo phiên bản nội dung", "Create content version") : say("Tạo nhóm từ văn bản", "Create group from text")}</h2>
        <p className="mt-1 text-xs text-slate-500">{say("Dùng định dạng nhập đề hiện có: [EXERCISE], [PASSAGE], câu hỏi, lựa chọn và Answer.", "Use the existing import format: [EXERCISE], [PASSAGE], questions, choices and Answer.")}</p>
      </div>
      <div className="w-32 space-y-1">
        <span id="group-part-label" className={fieldLabel}>Part</span>
        <Select value={String(groupDraft.part)} onValueChange={value => setGroupDraft({ ...groupDraft, part: Number(value) })}>
          <SelectTrigger aria-labelledby="group-part-label" className={cn(selectClass, "w-full")}><SelectValue /></SelectTrigger>
          <SelectContent>{[3, 4, 6, 7].map(value => <SelectItem key={value} value={String(value)}>Part {value}</SelectItem>)}</SelectContent>
        </Select>
      </div>
      <textarea required rows={10} aria-label={say("Văn bản nhóm", "Group draft")}
        className="w-full rounded-md border border-slate-200 p-3 font-mono text-sm shadow-xs outline-none focus-visible:border-blue-500 focus-visible:ring-2 focus-visible:ring-blue-500/20"
        placeholder={"[EXERCISE 1] - Title\n[PASSAGE]\nContent: ...\n1. ...\nA. ...\nB. ...\nC. ...\nD. ...\nAnswer: A"}
        value={groupDraft.text} onChange={event => setGroupDraft({ ...groupDraft, text: event.target.value })} />
      <div className="flex gap-2">
        <Button type="submit" className="bg-blue-600 hover:bg-blue-700" disabled={createGroup.isPending}>{say("Lưu nhóm", "Save group")}</Button>
        <Button type="button" variant="outline" onClick={() => setGroupDraft(undefined)}>{say("Hủy", "Cancel")}</Button>
      </div>
    </form>}

    {draft && <form className={cn(card, "space-y-4 p-5")} onSubmit={event => {
      event.preventDefault();
      save.mutate({ data: draft, id: previousId }, { onSuccess: item => {
        setDraft(undefined);
        setDetailId(item.id);
        setNotice(item.conflicts?.length
          ? say("Đã lưu phiên bản. Có câu tương tự nhưng khác đáp án.", "Version saved. Similar questions have different answers.")
          : say("Đã lưu câu hỏi", "Question saved"));
      } });
    }}>
      <h2 className="text-base font-semibold text-slate-900">{previousId ? say("Chỉnh sửa câu hỏi", "Edit question") : say("Tạo câu hỏi", "Create question")}</h2>
      <div className="grid gap-4 sm:grid-cols-[8rem_minmax(0,1fr)]">
        <div className="space-y-1">
          <span id="question-part-label" className={fieldLabel}>Part</span>
          <Select value={String(draft.part)} onValueChange={value => {
            const next = Number(value);
            setDraft({ ...draft, part: next, section: next < 5 ? "LISTENING" : "READING" });
          }}>
            <SelectTrigger aria-labelledby="question-part-label" className={cn(selectClass, "w-full")}><SelectValue /></SelectTrigger>
            <SelectContent>{[1, 2, 5].map(value => <SelectItem key={value} value={String(value)}>Part {value}</SelectItem>)}</SelectContent>
          </Select>
        </div>
        <label className="space-y-1">
          <span className={fieldLabel}>{say("Câu hỏi", "Question")}</span>
          <Input value={draft.content} onChange={e => setDraft({ ...draft, content: e.target.value })} />
        </label>
      </div>
      <fieldset className="space-y-2">
        <legend className={cn(fieldLabel, "mb-1")}>{say("Lựa chọn", "Choices")}</legend>
        <div className="grid gap-2 sm:grid-cols-2">
          {draft.options.map((option, index) => <label key={option.key} className="flex items-center gap-2">
            <span className={cn("flex size-8 shrink-0 items-center justify-center rounded-md text-sm font-semibold",
              draft.correctAnswer === option.key ? "bg-emerald-100 text-emerald-700" : "bg-slate-100 text-slate-600")}>{option.key}</span>
            <Input aria-label={option.key} value={option.text}
              onChange={e => setDraft({ ...draft, options: draft.options.map((old, i) => i === index ? { ...old, text: e.target.value } : old) })} />
          </label>)}
        </div>
      </fieldset>
      <div className="w-32 space-y-1">
        <span id="question-answer-label" className={fieldLabel}>{say("Đáp án", "Answer")}</span>
        <Select value={draft.correctAnswer} onValueChange={next => {
          const value = keys.find(key => key === next);
          if (value) setDraft({ ...draft, correctAnswer: value });
        }}>
          <SelectTrigger aria-labelledby="question-answer-label" className={cn(selectClass, "w-full")}><SelectValue /></SelectTrigger>
          <SelectContent>{keys.map(key => <SelectItem key={key} value={key}>{key}</SelectItem>)}</SelectContent>
        </Select>
      </div>
      <div className="grid gap-4 sm:grid-cols-3">
        {([["explanation", say("Giải thích", "Explanation")], ["imageUrl", say("URL ảnh", "Image URL")], ["audioUrl", say("URL audio", "Audio URL")]] as const).map(([field, label]) =>
          <label key={field} className="space-y-1">
            <span className={fieldLabel}>{label}</span>
            <Input value={draft[field] ?? ""} onChange={e => setDraft({ ...draft, [field]: e.target.value })} />
          </label>)}
      </div>
      <div className="flex gap-2 border-t border-slate-100 pt-4">
        <Button type="submit" className="bg-blue-600 hover:bg-blue-700" disabled={save.isPending}>{actionLabel}</Button>
        <Button type="button" variant="outline" onClick={() => setDraft(undefined)}>{say("Hủy", "Cancel")}</Button>
      </div>
    </form>}
  </main>;
}
