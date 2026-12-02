"use client";

import { isAxiosError } from "axios";
import Link from "next/link";
import { useParams, useSearchParams } from "next/navigation";
import { useState } from "react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { useDebounce } from "@/hooks/use-debounce";
import { hasPermissions } from "@/lib/admin-permissions";
import { useAppSelector } from "@/redux/hooks";
import type { BankItem, BankQuestionInput } from "./question-bank.service";
import { useBankQuestionDetail, useQuestionBank } from "./use-question-bank";

const keys = ["A", "B", "C", "D"] as const;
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

  return <main className="space-y-4 p-6">
    <Link className="text-blue-600" href={`/${locale}/assessment${examId ? `/${examId}` : ""}`}>
      {say("Quay lại quản lý đề", "Back to assessments")}
    </Link>
    <h1 className="text-2xl font-bold">{say("Ngân hàng câu hỏi TOEIC", "TOEIC question bank")}</h1>
    <div className="flex flex-wrap gap-3">
      <select aria-label={say("Loại", "Type")} value={kind} onChange={e => { setKind(e.target.value === "group" ? "group" : "question"); setPage(1); setDetailId(undefined); }}>
        <option value="question">{say("Câu hỏi độc lập", "Standalone questions")}</option>
        <option value="group">{say("Nhóm ngữ liệu", "Passage groups")}</option>
      </select>
      <select aria-label="Section" value={section} onChange={e => { setSection(e.target.value); setPage(1); }}>
        <option value="">{say("Mọi kỹ năng", "All sections")}</option>
        <option value="LISTENING">Listening</option>
        <option value="READING">Reading</option>
      </select>
      <select aria-label="Part" value={part} onChange={e => { setPart(e.target.value); setPage(1); }}>
        <option value="">{say("Mọi Part", "All parts")}</option>
        {Array.from({ length: 7 }, (_, i) => <option key={i + 1} value={i + 1}>Part {i + 1}</option>)}
      </select>
      <Input className="w-64" placeholder={say("Tìm trong ngân hàng", "Search the bank")} value={search}
        onChange={e => { setSearch(e.target.value); setPage(1); }} />
      {examId && hasPermissions(user, "toeic.create") ? (
        <Button disabled={!selected.questionIds.length && !selected.groupIds.length || attach.isPending}
          onClick={() => attach.mutate(selected, { onSuccess: () => {
            setSelected({ questionIds: [], groupIds: [] });
            setNotice(say("Đã thêm vào đề", "Added to exam"));
          } })}>{say("Thêm các mục đã chọn", "Add selected items")}</Button>
      ) : !examId && hasPermissions(user, "toeic.create") && (kind === "question"
        ? <Button onClick={() => edit()}>{say("Tạo câu hỏi", "Create question")}</Button>
        : <Button onClick={() => setGroupDraft({ part: 3, text: "" })}>{say("Tạo nhóm từ văn bản", "Create group from text")}</Button>)}
    </div>
    {error && <p role="alert" className="text-red-700">{Array.isArray(response) ? response.join(" · ") : response || error.message}</p>}
    {notice && <p role="status">{notice}</p>}
    {list.isPending && <p>{say("Đang tải…", "Loading…")}</p>}
    {!list.isPending && !list.data?.items.length && <p>{say("Không có kết quả", "No results")}</p>}
    <ul className="divide-y rounded-lg border bg-white">
      {list.data?.items.map(item => <li key={item.id} className="flex flex-wrap items-center gap-3 p-3">
        {examId && <input type="checkbox" aria-label={say("Chọn mục", "Select item")} checked={isSelected(item)} onChange={() => switchItem(item)} />}
        <span className="min-w-48 flex-1 break-words">Part {item.body.part} · {item.body.title ?? item.body.content}</span>
        {kind === "group" && <span>{item.body.passages?.length} / {item.body.questions?.length} {say("đoạn / câu", "passages / questions")}</span>}
        <span>{item.examCount} {say("đề", "exams")}</span>
        <Button variant="outline" onClick={() => setDetailId(item.id)}>{say("Chi tiết", "Details")}</Button>
      </li>)}
    </ul>
    <div className="flex items-center gap-3">
      <Button variant="outline" disabled={page === 1} onClick={() => setPage(page - 1)}>{say("Trước", "Previous")}</Button>
      <span>{page}</span>
      <Button variant="outline" disabled={!list.data || page * list.data.limit >= list.data.total} onClick={() => setPage(page + 1)}>{say("Sau", "Next")}</Button>
    </div>
    {detail.data && <section className="space-y-2 rounded-lg border bg-white p-4">
      <h2 className="font-semibold">Part {detail.data.body.part} · {detail.data.body.title ?? detail.data.body.content}</h2>
      {detail.data.body.options?.map(option => <p key={option.key}>{option.key}. {option.text}</p>)}
      {kind === "question" && <p>{say("Đáp án", "Answer")} · {detail.data.body.correct_answer}</p>}
      {detail.data.groupPassages?.map((passage, index) => <p key={`${passage.id}-${index}`}>{passage.content}</p>)}
      {detail.data.groupQuestions?.map((question, index) => <p key={`${question.id}-${index}`}>{index + 1}. {question.content}</p>)}
      <p>{detail.data.body.explanation}</p>
      {detail.data.previousVersionId && <Button variant="outline" onClick={() => setDetailId(detail.data?.previousVersionId ?? undefined)}>{say("Phiên bản trước", "Previous version")}</Button>}
      {detail.data.exams?.map(exam => <p key={exam.id}><Link className="text-blue-600" href={`/${locale}/assessment/${exam.id}`}>{exam.title}</Link></p>)}
      <p>{say("Chỉnh sửa sẽ tạo phiên bản mới. Các đề hiện tại giữ phiên bản cũ.", "Editing creates a new version. Existing exams keep their current version.")}</p>
      {kind === "question" && hasPermissions(user, "toeic.update") && <Button onClick={() => edit(detail.data)}>{say("Chỉnh sửa", "Edit")}</Button>}{" "}
      {kind === "group" && hasPermissions(user, "toeic.update") && <Button variant="outline"
        onClick={() => setGroupTitle(detail.data?.body.title ?? "")}>{say("Tạo phiên bản với tiêu đề mới", "Create version with a new title")}</Button>}{" "}
      {kind === "group" && hasPermissions(user, "toeic.update") && <Button variant="outline"
        onClick={() => {
          if (detail.data) setGroupDraft({ part: detail.data.body.part, text: "", previousId: detail.data.id });
        }}>{say("Tạo phiên bản nội dung", "Create content version")}</Button>}{" "}
      {kind === "question" && hasPermissions(user, "toeic.delete") && !detail.data.exams?.length && <Button variant="outline" onClick={() => {
        if (detail.data && window.confirm(say("Lưu trữ câu hỏi này?", "Archive this question?"))) {
          archive.mutate(detail.data.id, { onSuccess: () => setDetailId(undefined) });
        }
      }}>{say("Lưu trữ", "Archive")}</Button>}{" "}
      <Button variant="outline" onClick={() => setDetailId(undefined)}>{say("Đóng", "Close")}</Button>
    </section>}
    {groupTitle !== undefined && detail.data && kind === "group" && <form className="flex gap-2" onSubmit={event => {
      event.preventDefault();
      if (!detail.data) return;
      renameGroup.mutate({ id: detail.data.id, title: groupTitle }, { onSuccess: item => {
        setGroupTitle(undefined);
        setDetailId(item.id);
      } });
    }}>
      <Input aria-label={say("Tiêu đề nhóm", "Group title")} required value={groupTitle} onChange={event => setGroupTitle(event.target.value)} />
      <Button type="submit" disabled={renameGroup.isPending}>{say("Lưu phiên bản mới", "Save new version")}</Button>
      <Button type="button" variant="outline" onClick={() => setGroupTitle(undefined)}>{say("Hủy", "Cancel")}</Button>
    </form>}
    {groupDraft && <form className="space-y-3 rounded-lg border bg-white p-4" onSubmit={event => {
      event.preventDefault();
      createGroup.mutate({ ...groupDraft, locale }, { onSuccess: item => {
        setGroupDraft(undefined);
        setDetailId(item.id);
      } });
    }}>
      <label>Part <select value={groupDraft.part} onChange={event => setGroupDraft({ ...groupDraft, part: Number(event.target.value) })}>
        {[3, 4, 6, 7].map(value => <option key={value}>{value}</option>)}
      </select></label>
      <p>{say("Dùng định dạng nhập đề hiện có: [EXERCISE], [PASSAGE], câu hỏi, lựa chọn và Answer.", "Use the existing import format: [EXERCISE], [PASSAGE], questions, choices and Answer.")}</p>
      <textarea required rows={10} aria-label={say("Văn bản nhóm", "Group draft")} className="w-full rounded border p-2"
        placeholder={"[EXERCISE 1] - Title\n[PASSAGE]\nContent: ...\n1. ...\nA. ...\nB. ...\nC. ...\nD. ...\nAnswer: A"}
        value={groupDraft.text} onChange={event => setGroupDraft({ ...groupDraft, text: event.target.value })} />
      <Button type="submit" disabled={createGroup.isPending}>{say("Lưu nhóm", "Save group")}</Button>{" "}
      <Button type="button" variant="outline" onClick={() => setGroupDraft(undefined)}>{say("Hủy", "Cancel")}</Button>
    </form>}
    {draft && <form className="space-y-3 rounded-lg border bg-white p-4" onSubmit={event => {
      event.preventDefault();
      save.mutate({ data: draft, id: previousId }, { onSuccess: item => {
        setDraft(undefined);
        setDetailId(item.id);
        setNotice(item.conflicts?.length
          ? say("Đã lưu phiên bản. Có câu tương tự nhưng khác đáp án.", "Version saved. Similar questions have different answers.")
          : say("Đã lưu câu hỏi", "Question saved"));
      } });
    }}>
      <label>Part <select value={draft.part} onChange={e => {
        const next = Number(e.target.value);
        setDraft({ ...draft, part: next, section: next < 5 ? "LISTENING" : "READING" });
      }}>{[1, 2, 5].map(value => <option key={value}>{value}</option>)}</select></label>
      <Input aria-label={say("Câu hỏi", "Question")} value={draft.content} onChange={e => setDraft({ ...draft, content: e.target.value })} />
      {draft.options.map((option, index) => <Input key={option.key} aria-label={option.key} value={option.text}
        onChange={e => setDraft({ ...draft, options: draft.options.map((old, i) => i === index ? { ...old, text: e.target.value } : old) })} />)}
      <label>{say("Đáp án", "Answer")} <select value={draft.correctAnswer} onChange={e => {
        const value = keys.find(key => key === e.target.value);
        if (value) setDraft({ ...draft, correctAnswer: value });
      }}>{keys.map(key => <option key={key}>{key}</option>)}</select></label>
      {(["explanation", "imageUrl", "audioUrl"] as const).map(field => <Input key={field} aria-label={field} placeholder={field}
        value={draft[field] ?? ""} onChange={e => setDraft({ ...draft, [field]: e.target.value })} />)}
      <Button type="submit" disabled={save.isPending}>{actionLabel}</Button>{" "}
      <Button type="button" variant="outline" onClick={() => setDraft(undefined)}>{say("Hủy", "Cancel")}</Button>
    </form>}
  </main>;
}
