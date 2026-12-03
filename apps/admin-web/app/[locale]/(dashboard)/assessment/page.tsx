'use client';
import { Pagination } from '@/components/ui/pagination';
import {PublicationBadge,PublicationFilter} from '@/components/publication/publication-controls';
import { publicationService } from '@/services/publication.service';
import { publicationVisibility } from '@repo/shared-types/publication';

import React, { useState, useMemo, useRef, useEffect } from 'react';
import Link from 'next/link';
import { useParams, useSearchParams } from 'next/navigation';
import { useTranslation } from 'react-i18next';
import { useAppSelector } from '@/redux/hooks';
import { hasPermissions } from '@/lib/admin-permissions';
import { useDebounce } from '@/hooks/use-debounce';
import { useQuery, useMutation, useQueryClient } from '@tanstack/react-query';
import { examService, examGroupService } from '@/services/assessment.service';
import { ExamGroupItem, ExamItem } from '@/types';
import { CreateExamChoiceDialog } from '@/components/assessment/create-exam-choice-dialog';
import { EditExamDialog } from '@/components/assessment/edit-exam-dialog';
import { DeleteExamDialog } from '@/components/assessment/delete-exam-dialog';
import { ViewExamDialog } from '@/components/assessment/view-exam-dialog';
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select';
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from '@/components/ui/dropdown-menu';
import {
  Plus,
  Search,
  Pencil,
  Eye,
  Copy,
  MoreHorizontal,
  Trash2,
  CheckCircle2,
  EyeOff,
  XCircle,
  RotateCcw,
  FileText,
  Layers,
  ArrowUpDown,
  ArrowUp,
  ArrowDown,
  Loader2,
} from 'lucide-react';

const sortFields = ['name', 'totalQuestions', 'durationMinutes', 'order', 'isActive'] as const;
type SortField = typeof sortFields[number];

export default function AssessmentPage() {
  const params = useParams();
  const searchParams = useSearchParams();
  const locale = (params?.locale as string) || 'vi';
  const { t } = useTranslation('assessment');
  const canReadAttempts = useAppSelector((state) => hasPermissions(state.auth.user, 'toeic.attempts.read'));
  const { t: tc } = useTranslation('common');
  const queryClient = useQueryClient();

  const initialQ = searchParams?.get('q') || searchParams?.get('search') || '';
  const initialPage = Number(searchParams?.get('page')) || 1;
  const initialLimit = Number(searchParams?.get('limit')) || 8;

  // Filter states
  const [publicationFilter,setPublicationFilter]=useState('');
  const [searchTerm, setSearchTerm] = useState(initialQ);
  const [groupFilter, setGroupFilter] = useState<string>('ALL');

  // Pagination states
  const [currentPage, setCurrentPage] = useState(initialPage);
  const [pageSize, setPageSize] = useState<number>(initialLimit);
  const requestedSort = searchParams?.get('sortBy') as SortField;
  const [sortBy, setSortBy] = useState<SortField | undefined>(sortFields.includes(requestedSort) ? requestedSort : undefined);
  const [sortOrder, setSortOrder] = useState<'asc' | 'desc'>(searchParams?.get('sortOrder') === 'desc' ? 'desc' : 'asc');
  const changeSort = (field: SortField) => {
    setSortOrder(sortBy === field && sortOrder === 'asc' ? 'desc' : 'asc');
    setSortBy(field);
    setCurrentPage(1);
  };
  const sortHeading = (field: SortField, label: string) => {
    const Icon = sortBy === field ? (sortOrder === 'asc' ? ArrowUp : ArrowDown) : ArrowUpDown;
    return <button type="button" onClick={() => changeSort(field)} className="inline-flex items-center gap-1 hover:text-blue-600 focus-visible:outline-2 focus-visible:outline-blue-600">
      {label}<Icon aria-hidden="true" className={`h-3 w-3 ${sortBy === field ? 'text-blue-600' : 'text-slate-400'}`} />
    </button>;
  };
  const ariaSort = (field: SortField) => sortBy === field ? (sortOrder === 'asc' ? 'ascending' as const : 'descending' as const) : 'none' as const;

  // Debounced search term for 'q' param
  const debouncedQ = useDebounce(searchTerm, 400);

  // Reset page when debounced search term changes
  const prevDebouncedQ = useRef(debouncedQ);
  useEffect(() => {
    if (prevDebouncedQ.current !== debouncedQ) {
      prevDebouncedQ.current = debouncedQ;
      setCurrentPage(1);
    }
  }, [debouncedQ]);

  // Sync q and page into URL query string
  useEffect(() => {
    if (typeof window === 'undefined') return;
    const url = new URL(window.location.href);
    if (debouncedQ.trim()) {
      url.searchParams.set('q', debouncedQ.trim());
    } else {
      url.searchParams.delete('q');
    }
    if (currentPage > 1) {
      url.searchParams.set('page', String(currentPage));
    } else {
      url.searchParams.delete('page');
    }
    if (pageSize !== 8) {
      url.searchParams.set('limit', String(pageSize));
    } else {
      url.searchParams.delete('limit');
    }
    if (sortBy) {
      url.searchParams.set('sortBy', sortBy);
      url.searchParams.set('sortOrder', sortOrder);
    } else {
      url.searchParams.delete('sortBy');
      url.searchParams.delete('sortOrder');
    }
    window.history.replaceState(null, '', url.pathname + url.search);
  }, [debouncedQ, currentPage, pageSize, sortBy, sortOrder]);

  // Dialog states
  const [createOpen, setCreateOpen] = useState(false);
  const [editOpen, setEditOpen] = useState(false);
  const [deleteOpen, setDeleteOpen] = useState(false);
  const [viewOpen, setViewOpen] = useState(false);
  const [selectedExam, setSelectedExam] = useState<ExamItem | null>(null);

  // Fetch paginated exams with debounced q param
  const { data: response, isLoading, isFetching } = useQuery({
    queryKey: ['admin-exams', publicationFilter, debouncedQ, groupFilter, currentPage, pageSize, sortBy, sortOrder],
    queryFn: async () => {
      const res = await examService.getAll({
        publicationStatus: (publicationFilter||undefined) as 'PUBLISHED'|'NOT_PUBLISHED'|undefined,
        q: debouncedQ.trim() || undefined,
        search: debouncedQ.trim() || undefined,
        groupId: groupFilter === 'ALL' ? undefined : groupFilter,
        page: currentPage,
        limit: pageSize,
        sortBy,
        sortOrder: sortBy ? sortOrder : undefined,
      });
      return res.data;
    },
  });

  // Query groups for filter dropdown
  const { data: groupsResponse } = useQuery({
    queryKey: ['admin-exam-groups-filter'],
    queryFn: async () => {
      const res = await examGroupService.getAll({ limit: 100 });
      return res?.data;
    },
  });
  const groups: ExamGroupItem[] = groupsResponse?.data || [];

  // Summary stats query to keep the 4 overview cards accurate across all exams
  const { data: summaryResponse } = useQuery({
    queryKey: ['admin-exams-summary-stats'],
    queryFn: async () => {
      const res = await examService.getAll({ limit: 1000 });
      return res.data;
    },
  });

  // Extract exams list from paginated API response
  const exams: ExamItem[] = useMemo(() => {
    const payload = response?.data;
    if (Array.isArray(payload)) return payload;
    if (Array.isArray((payload as any)?.data)) return (payload as any).data;
    if (Array.isArray((response as any)?.items)) return (response as any).items;
    return [];
  }, [response]);

  const totalFiltered = response?.total ?? exams.length;
  const totalPages = Math.max(1, Math.ceil(totalFiltered / pageSize));


  // Mutations
  // Show/Hide uses the validated publication API (one step, audited).
  const [visibilityError, setVisibilityError] = useState<{ id: string; name: string; count: number } | null>(null);
  const visibilityMutation = useMutation({
    mutationFn: ({ exam, visible }: { exam: ExamItem; visible: boolean }) =>
      publicationService.action('exams', exam._id, visible ? 'publish' : 'unpublish', locale),
    onMutate: () => setVisibilityError(null),
    onError: (error: any, { exam }) => {
      const issues = error?.response?.data?.issues ?? [];
      setVisibilityError({ id: exam._id, name: exam.name, count: issues.filter((i: any) => i.severity === 'error').length });
    },
    onSettled: () => {
      queryClient.invalidateQueries({ queryKey: ['admin-exams'] });
      queryClient.invalidateQueries({ queryKey: ['admin-exams-summary-stats'] });
    },
  });

  const duplicateMutation = useMutation({
    mutationFn: async (exam: ExamItem) => {
      const newName = `${exam.name} (Bản sao)`;
      return examService.create({
        name: newName,
        type: exam.type,
        description: exam.description,
        durationMinutes: exam.durationMinutes || 120,
        totalQuestions: exam.totalQuestions || 200,
        isActive: false,
        order: (exam.order || 0) + 1,
        groupId: exam.groupId || exam.group?._id,
      });
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ['admin-exams'] });
    },
  });

  // Real statistics calculated directly from summary records
  const stats = useMemo(() => {
    const list: ExamItem[] = Array.isArray(summaryResponse?.data) ? summaryResponse.data : [];
    const total = summaryResponse?.total ?? list.length;
    const active = list.filter((e) => (e.visibility ?? publicationVisibility(e)) === 'VISIBLE').length;
    const inactive = total - active;
    const groupsCount = groups.length;

    return {
      total,
      active,
      inactive,
      groupsCount,
    };
  }, [summaryResponse, groups]);

  const handleResetFilters = () => {
    setSearchTerm('');
    setPublicationFilter('');
    setGroupFilter('ALL');
    setCurrentPage(1);
  };

  const formatDateTime = (dateStr?: string) => {
    if (!dateStr) return { date: '—', time: '' };
    const d = new Date(dateStr);
    if (isNaN(d.getTime())) return { date: '—', time: '' };

    const day = String(d.getDate()).padStart(2, '0');
    const month = String(d.getMonth() + 1).padStart(2, '0');
    const year = d.getFullYear();
    const hours = String(d.getHours()).padStart(2, '0');
    const minutes = String(d.getMinutes()).padStart(2, '0');
    return {
      date: `${day}/${month}/${year}`,
      time: `${hours}:${minutes}`,
    };
  };

  return (
    <div className="min-h-screen bg-slate-50/50 p-4 sm:p-6 md:p-8 space-y-6">
      {/* Header Section */}
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
        <div>
          <h1 className="text-xl sm:text-2xl font-bold text-slate-900 tracking-tight">
            {t('title')}
          </h1>
          <p className="text-xs sm:text-sm text-slate-500 mt-1">
            {t('subtitle')}
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-4">
          {canReadAttempts && (
            <Link href={`/${locale}/assessment/history`} className="text-sm font-semibold text-blue-700">
              {t('attemptHistory')}
            </Link>
          )}
          <Link href={`/${locale}/assessment/question-bank`} className="text-sm font-semibold text-blue-700">
            {locale === 'vi' ? 'Ngân hàng câu hỏi' : 'Question bank'}
          </Link>
          <button
            onClick={() => setCreateOpen(true)}
            className="inline-flex items-center justify-center gap-1.5 px-4 py-2 bg-blue-600 hover:bg-blue-700 text-white text-xs sm:text-sm font-semibold rounded shadow-xs transition-colors cursor-pointer shrink-0"
          >
            <Plus className="h-4 w-4" />
            <span>{t('createExam')}</span>
          </button>
        </div>
      </div>

      {/* 4 Stat Cards Row - Calculated strictly from DB */}
      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
        {/* Card 1: Tổng số đề thi */}
        <div className="bg-white rounded border border-slate-200/80 p-4 shadow-xs flex items-center gap-3.5">
          <div className="w-11 h-11 rounded bg-blue-50 text-blue-600 flex items-center justify-center shrink-0">
            <FileText className="h-5 w-5" />
          </div>
          <div className="min-w-0 flex-1">
            <p className="text-xs text-slate-500 font-medium">{t('stats.total')}</p>
            <p className="text-2xl font-bold text-slate-900 mt-0.5">{stats.total}</p>
            <p className="text-[11px] text-slate-500 font-medium mt-0.5">
              TOEIC Full Test (200 câu)
            </p>
          </div>
        </div>

        {/* Card 2: Đang hoạt động */}
        <div className="bg-white rounded border border-slate-200/80 p-4 shadow-xs flex items-center gap-3.5">
          <div className="w-11 h-11 rounded bg-emerald-50 text-emerald-600 flex items-center justify-center shrink-0">
            <CheckCircle2 className="h-5 w-5" />
          </div>
          <div className="min-w-0 flex-1">
            <p className="text-xs text-slate-500 font-medium">{tc('publication.filterVisible')}</p>
            <p className="text-2xl font-bold text-slate-900 mt-0.5">{stats.active}</p>
            <p className="text-[11px] text-emerald-600 font-medium mt-0.5">
              {tc('publication.hint.VISIBLE')}
            </p>
          </div>
        </div>

        {/* Card 3: Chưa kích hoạt / Bản nháp */}
        <div className="bg-white rounded border border-slate-200/80 p-4 shadow-xs flex items-center gap-3.5">
          <div className="w-11 h-11 rounded bg-slate-100 text-slate-600 flex items-center justify-center shrink-0">
            <XCircle className="h-5 w-5" />
          </div>
          <div className="min-w-0 flex-1">
            <p className="text-xs text-slate-500 font-medium">{tc('publication.filterNotVisible')}</p>
            <p className="text-2xl font-bold text-slate-900 mt-0.5">{stats.inactive}</p>
            <p className="text-[11px] text-slate-400 font-medium mt-0.5">
              {tc('publication.visibility.HIDDEN')} / {tc('publication.visibility.INCOMPLETE')}
            </p>
          </div>
        </div>

        {/* Card 4: Nhóm đề thi */}
        <div className="bg-white rounded border border-slate-200/80 p-4 shadow-xs flex items-center gap-3.5">
          <div className="w-11 h-11 rounded bg-indigo-50 text-indigo-600 flex items-center justify-center shrink-0">
            <Layers className="h-5 w-5" />
          </div>
          <div className="min-w-0 flex-1">
            <p className="text-xs text-slate-500 font-medium">{t('examGroups.title')}</p>
            <p className="text-2xl font-bold text-slate-900 mt-0.5">{stats.groupsCount}</p>
            <p className="text-[11px] text-indigo-600 font-medium mt-0.5">
              Bộ đề thi phân loại
            </p>
          </div>
        </div>
      </div>

      {/* Filter Toolbar Row */}
      <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-3">
        {/* Search input */}
        <div className="relative w-full min-w-0 flex-1 sm:min-w-[260px]">
          <Search className="absolute left-3 top-1/2 -translate-y-1/2 h-4 w-4 text-slate-400" />
          <input
            type="text"
            value={searchTerm}
            onChange={(e) => {
              setSearchTerm(e.target.value);
            }}
            placeholder={t('filters.searchPlaceholder')}
            className="w-full h-9 pl-9 pr-8 rounded border border-slate-200 bg-white text-xs placeholder:text-slate-400 focus:outline-none focus:ring-1 focus:ring-blue-500/20 focus:border-blue-500"
          />
          {isFetching && (
            <Loader2 className="absolute right-2.5 top-1/2 -translate-y-1/2 h-4 w-4 text-blue-500 animate-spin" />
          )}
        </div>

        {/* Filter Dropdowns & Reset button */}
        <div className="flex flex-wrap items-center gap-2.5">
          {/* Nhóm đề (Exam Group) */}
          <div className="flex items-center gap-1.5">
            <span className="text-xs text-slate-500 font-medium hidden sm:inline">{t('filters.group')}</span>
            <Select
              value={groupFilter}
              onValueChange={(val) => {
                setGroupFilter(val);
                setCurrentPage(1);
              }}
            >
              <SelectTrigger className="h-9 w-36 text-xs rounded border border-slate-200 bg-white">
                <SelectValue placeholder={t('filters.allGroups')} />
              </SelectTrigger>
              <SelectContent className="text-xs rounded border border-slate-200 bg-white">
                <SelectItem value="ALL">{t('filters.allGroups')}</SelectItem>
                <SelectItem value="none">{t('filters.unassignedGroup')}</SelectItem>
                {groups.map((g) => (
                  <SelectItem key={g._id} value={g._id}>
                    {g.name}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          </div>

          {/* Trạng thái hiển thị */}
          <PublicationFilter
            value={publicationFilter}
            onChange={(value) => { setPublicationFilter(value); setCurrentPage(1); }}
            className="h-9 w-40 rounded border-slate-200 text-xs"
          />

          {/* Xóa bộ lọc */}
          <button
            type="button"
            onClick={handleResetFilters}
            className="h-9 px-3 border border-slate-200 hover:bg-slate-50 text-slate-600 rounded text-xs font-medium inline-flex items-center gap-1.5 cursor-pointer whitespace-nowrap transition-colors"
          >
            <RotateCcw className="h-3.5 w-3.5" />
            <span>{t('filters.reset')}</span>
          </button>
        </div>
      </div>

      {visibilityError && (
        <div role="alert" className="flex flex-wrap items-center justify-between gap-2 rounded border border-amber-200 bg-amber-50 px-4 py-2.5 text-xs text-amber-900">
          <span>
            <strong>{visibilityError.name}</strong>: {visibilityError.count
              ? tc('publication.showRefusedShort', { count: visibilityError.count })
              : tc('publication.actionError')}
          </span>
          <Link href={`/${locale}/assessment/${visibilityError.id}`} className="font-semibold underline-offset-2 hover:underline">
            {t('actions.view')}
          </Link>
        </div>
      )}

      {/* Main Table Card */}
      <div className="bg-white border border-slate-200/90 rounded overflow-hidden shadow-xs">
        {isLoading ? (
          <div className="py-24 text-center text-slate-400 text-xs font-medium flex flex-col items-center justify-center gap-2">
            <Loader2 className="h-5 w-5 animate-spin text-blue-600" />
            <span>{t('examGroups.loading')}</span>
          </div>
        ) : stats.total === 0 && !debouncedQ && !publicationFilter && groupFilter === 'ALL' ? (
          /* Empty DB state */
          <div className="py-16 px-4 text-center">
            <div className="w-12 h-12 rounded bg-blue-50 text-blue-600 flex items-center justify-center mx-auto mb-3">
              <FileText className="h-6 w-6" />
            </div>
            <h3 className="text-sm font-bold text-slate-800">
              {t('empty.noExamsTitle')}
            </h3>
            <p className="text-xs text-slate-500 max-w-sm mx-auto mt-1 mb-5">
              {t('empty.noExamsDesc')}
            </p>
            <div className="flex items-center justify-center">
              <button
                onClick={() => setCreateOpen(true)}
                className="px-4 py-2 bg-blue-600 hover:bg-blue-700 text-white rounded text-xs font-semibold cursor-pointer inline-flex items-center gap-1.5 shadow-sm"
              >
                <Plus className="h-4 w-4" />
                <span>{t('createExam')}</span>
              </button>
            </div>
          </div>
        ) : exams.length === 0 ? (
          /* No filter match state */
          <div className="py-16 px-4 text-center">
            <div className="w-12 h-12 rounded bg-slate-100 text-slate-400 flex items-center justify-center mx-auto mb-3">
              <Search className="h-6 w-6" />
            </div>
            <h3 className="text-sm font-bold text-slate-800">
              {t('empty.noMatchTitle')}
            </h3>
            <p className="text-xs text-slate-500 max-w-sm mx-auto mt-1 mb-5">
              {t('empty.noMatchDesc')}
            </p>
            <button
              type="button"
              onClick={handleResetFilters}
              className="px-4 py-2 border border-slate-200 hover:bg-slate-50 text-slate-700 rounded text-xs font-semibold cursor-pointer inline-flex items-center gap-1.5"
            >
              <RotateCcw className="h-3.5 w-3.5" />
              <span>{t('filters.reset')}</span>
            </button>
          </div>
        ) : (
          <div className="min-w-0 max-w-full overflow-x-auto">
            <table className="w-full text-left border-collapse">
              <thead>
                <tr className="border-b border-slate-100 bg-slate-50/50 text-[11px] font-bold text-slate-500">
                  <th className="py-3 px-3.5 w-10 text-center">
                    #
                  </th>
                  <th className="py-3 px-3.5" aria-sort={ariaSort('name')}>
                    {sortHeading('name', t('table.name'))}
                  </th>
                  <th className="py-3 px-3.5 text-center w-32" aria-sort={ariaSort('totalQuestions')}>
                    {sortHeading('totalQuestions', t('table.questions'))}
                  </th>
                  <th className="py-3 px-3.5 text-center w-28" aria-sort={ariaSort('durationMinutes')}>
                    {sortHeading('durationMinutes', t('table.duration'))}
                  </th>
                  <th className="py-3 px-3.5 text-center w-20" aria-sort={ariaSort('order')}>
                    {sortHeading('order', t('table.order'))}
                  </th>
                  <th className="w-44 min-w-44 whitespace-nowrap py-3 px-3.5 text-center" aria-sort={ariaSort('isActive')}>
                    {sortHeading('isActive', t('table.status'))}
                  </th>
                  <th className="py-3 px-3.5 text-center w-20">
                    {t('table.actions')}
                  </th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100 text-xs">
                {exams.map((exam, idx) => {
                  const globalIdx = (currentPage - 1) * pageSize + idx + 1;
                  const examVisibility = exam.visibility ?? publicationVisibility(exam);

                  return (
                    <tr
                      key={exam._id}
                      className="hover:bg-slate-50/70 transition-colors"
                    >
                      {/* # index */}
                      <td className="py-3 px-3.5 text-center text-slate-500 font-medium">
                        {globalIdx}
                      </td>

                      {/* Tên đề with File icon */}
                      <td className="py-3 px-3.5">
                        <div className="flex items-center gap-2.5">
                          <div className="w-8 h-8 rounded bg-blue-50 text-blue-600 flex items-center justify-center shrink-0">
                            <FileText className="h-4 w-4" />
                          </div>
                          <div className="min-w-0">
                            <Link
                              href={`/${locale}/assessment/${exam._id}`}
                              className="font-bold text-slate-900 text-xs sm:text-sm hover:text-blue-600 transition-colors truncate block"
                            >
                              {exam.name}
                            </Link>
                            <div className="flex items-center gap-2 mt-0.5 flex-wrap">
                              {(exam.group?.name || (exam as any).groupId?.name) && (
                                <Link
                                  href={`/${locale}/assessment/groups/${(exam.group?._id || (exam as any).groupId?._id || exam.groupId)}`}
                                  className="inline-flex items-center gap-1 text-[10px] font-semibold text-indigo-700 bg-indigo-50 border border-indigo-200 px-1.5 py-0.2 rounded hover:bg-indigo-100 transition-colors shrink-0"
                                >
                                  <Layers className="h-2.5 w-2.5" />
                                  <span>{exam.group?.name || (exam as any).groupId?.name}</span>
                                </Link>
                              )}
                              <span className="text-slate-400 text-[11px] truncate">
                                {exam.description || '200 câu hỏi • Part 1–7'}
                              </span>
                            </div>
                          </div>
                        </div>
                      </td>

                      {/* Total Questions */}
                      <td className="py-3 px-3.5 text-center">
                        <span className="inline-block px-2.5 py-0.5 text-[11px] font-bold uppercase tracking-wider rounded bg-blue-50 text-blue-700 border border-blue-100">
                          {exam.totalQuestions || 200} câu (Part 1–7)
                        </span>
                      </td>

                      {/* Thời gian */}
                      <td className="py-3 px-3.5 text-center font-medium text-slate-700">
                        {exam.durationMinutes || 120} {t('table.minutes')}
                      </td>

                      {/* Thứ tự */}
                      <td className="py-3 px-3.5 text-center font-medium text-slate-700">
                        <button type="button" onClick={() => { setSelectedExam(exam); setEditOpen(true); }}
                          className="rounded border border-slate-200 px-3 py-1 hover:border-blue-400 hover:text-blue-600"
                          aria-label={`${t('table.order')}: ${exam.name}`}>
                          {exam.order !== undefined ? exam.order : globalIdx}
                        </button>
                      </td>

                      {/* Trạng thái */}
                      <td className="min-w-44 whitespace-nowrap py-3 px-3.5 text-center">
                        <PublicationBadge item={exam} />
                      </td>

                      {/* Thao tác (ALL ACTIONS IN DROPDOWN) */}
                      <td className="py-3 px-3.5 text-center">
                        <DropdownMenu>
                          <DropdownMenuTrigger asChild>
                            <button
                              type="button"
                              className="h-8 w-8 mx-auto rounded border border-slate-200 hover:bg-slate-100 flex items-center justify-center text-slate-500 hover:text-slate-800 transition-colors cursor-pointer"
                              title={t('actions.options')}
                            >
                              <MoreHorizontal className="h-4 w-4" />
                            </button>
                          </DropdownMenuTrigger>
                          <DropdownMenuContent align="end" className="w-48 rounded shadow-lg border border-slate-200">
                            {/* Xem chi tiết */}
                            <DropdownMenuItem asChild className="cursor-pointer text-xs flex items-center gap-2 py-2">
                              <Link href={`/${locale}/assessment/${exam._id}`}>
                                <Eye className="h-3.5 w-3.5 text-blue-600" />
                                <span>{t('actions.view')}</span>
                              </Link>
                            </DropdownMenuItem>

                            {/* Sửa đề thi */}
                            <DropdownMenuItem
                              onClick={() => {
                                setSelectedExam(exam);
                                setEditOpen(true);
                              }}
                              className="cursor-pointer text-xs flex items-center gap-2 py-2"
                            >
                              <Pencil className="h-3.5 w-3.5 text-blue-600" />
                              <span>{t('actions.edit')}</span>
                            </DropdownMenuItem>

                            {/* Nhân bản */}
                            <DropdownMenuItem
                              onClick={() => duplicateMutation.mutate(exam)}
                              disabled={duplicateMutation.isPending}
                              className="cursor-pointer text-xs flex items-center gap-2 py-2"
                            >
                              <Copy className="h-3.5 w-3.5 text-slate-600" />
                              <span>{t('actions.duplicate')}</span>
                            </DropdownMenuItem>

                            <DropdownMenuSeparator />

                            {/* Ẩn / Hiện (validated by the server) */}
                            <DropdownMenuItem
                              onClick={() => visibilityMutation.mutate({ exam, visible: examVisibility !== 'VISIBLE' })}
                              disabled={visibilityMutation.isPending}
                              className="cursor-pointer text-xs flex items-center gap-2 py-2"
                            >
                              {examVisibility === 'VISIBLE' ? (
                                <>
                                  <EyeOff className="h-3.5 w-3.5 text-amber-500" />
                                  <span>{tc('publication.hide')}</span>
                                </>
                              ) : (
                                <>
                                  <Eye className="h-3.5 w-3.5 text-emerald-600" />
                                  <span>{tc('publication.show')}</span>
                                </>
                              )}
                            </DropdownMenuItem>

                            <DropdownMenuSeparator />

                            {/* Xóa */}
                            <DropdownMenuItem
                              onClick={() => {
                                setSelectedExam(exam);
                                setDeleteOpen(true);
                              }}
                              className="cursor-pointer text-xs text-red-600 hover:text-red-700 hover:bg-red-50 flex items-center gap-2 py-2"
                            >
                              <Trash2 className="h-3.5 w-3.5" />
                              <span>{t('actions.delete')}</span>
                            </DropdownMenuItem>
                          </DropdownMenuContent>
                        </DropdownMenu>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}

        {/* Pagination Footer */}
        {exams.length > 0 && (
          <div className="border-t border-slate-100 px-4"><Pagination currentPage={currentPage} totalPages={totalPages} totalItems={totalFiltered} pageSize={pageSize} itemLabel={t('pagination.items', { defaultValue: 'items' })} onPageChange={setCurrentPage} onPageSizeChange={value => { setPageSize(value); setCurrentPage(1); }} pageSizeOptions={[8,10,20,50]} /></div>
        )}
      </div>

      {/* Dialogs */}
      <CreateExamChoiceDialog
        open={createOpen}
        onOpenChange={setCreateOpen}
        locale={locale}
      />

      <EditExamDialog
        open={editOpen}
        onOpenChange={setEditOpen}
        exam={selectedExam}
      />

      <DeleteExamDialog
        open={deleteOpen}
        onOpenChange={setDeleteOpen}
        exam={selectedExam}
      />

      <ViewExamDialog
        open={viewOpen}
        onOpenChange={setViewOpen}
        exam={selectedExam}
        onEditClick={() => setEditOpen(true)}
      />
    </div>
  );
}
