import { useState, useEffect, useCallback } from 'react';
import { supabase } from '../../api/supabaseClient';
import { useToast } from '../common/ToastProvider';
import {
  DEPARTMENT_OPTIONS,
  getDepartmentBadge,
  getNormalizedDeptCode,
  matchesDepartment,
} from '../../constants/departments';
import {
  PERFORMANCE_RATINGS_SQL_SNIPPET,
  getPerformanceDocxFilename,
  isMissingPerformanceTableError,
} from '../../constants/performanceCriteria';
import { triggerBlobDownload } from '../../utils/docxGenerator';
import { buildPerformanceRatingDocxBlob } from '../../utils/performanceDocxGenerator';
import PerformanceDocxPreviewModal from './PerformanceDocxPreviewModal';

const formatDisplayDate = (dateStr) => {
  if (!dateStr) return '—';
  const d = new Date(dateStr);
  if (Number.isNaN(d.getTime())) return String(dateStr);
  return d.toLocaleDateString('en-US', { year: 'numeric', month: 'short', day: 'numeric' });
};

const getRatingBadgeStyle = (descriptive) => {
  switch ((descriptive || '').toLowerCase()) {
    case 'excellent':
      return 'bg-emerald-50 text-emerald-700 border-emerald-200';
    case 'very satisfactory':
      return 'bg-teal-50 text-teal-700 border-teal-200';
    case 'satisfactory':
      return 'bg-sky-50 text-sky-700 border-sky-200';
    case 'unsatisfactory':
      return 'bg-amber-50 text-amber-700 border-amber-200';
    case 'poor':
      return 'bg-rose-50 text-rose-700 border-rose-200';
    default:
      return 'bg-slate-100 text-slate-700 border-slate-200';
  }
};

function PerformanceFeedbackView({ onNavigate, mode = 'coordinator' }) {
  const isAdminMode = mode === 'admin';
  const toast = useToast();

  const [isLoading, setIsLoading] = useState(true);
  const [schemaMissing, setSchemaMissing] = useState(false);
  const [records, setRecords] = useState([]);

  // Filters
  const [searchQuery, setSearchQuery] = useState('');
  const [filterDept, setFilterDept] = useState('all');
  const [filterCompany, setFilterCompany] = useState('all');
  const [filterRating, setFilterRating] = useState('all');

  // DOCX preview modal
  const [isGeneratingDocx, setIsGeneratingDocx] = useState(false);
  const [isPreviewOpen, setIsPreviewOpen] = useState(false);
  const [previewBlob, setPreviewBlob] = useState(null);
  const [previewTitle, setPreviewTitle] = useState('');
  const [previewRecord, setPreviewRecord] = useState(null);

  // Admin delete confirmation
  const [recordToDelete, setRecordToDelete] = useState(null);
  const [isDeleting, setIsDeleting] = useState(false);

  const fetchEvaluations = useCallback(async () => {
    setIsLoading(true);
    try {
      const [ratingsRes, studentsRes] = await Promise.all([
        supabase
          .from('performance_ratings')
          .select('*')
          .order('updated_at', { ascending: false }),
        supabase
          .from('profiles')
          .select('id, first_name, last_name, department, avatar_url')
          .eq('role', 'student'),
      ]);

      if (ratingsRes.error) {
        if (isMissingPerformanceTableError(ratingsRes.error)) {
          setSchemaMissing(true);
          setRecords([]);
          setIsLoading(false);
          return;
        }
        throw ratingsRes.error;
      }

      setSchemaMissing(false);
      const studentMap = Object.fromEntries((studentsRes.data || []).map((s) => [s.id, s]));
      const combined = (ratingsRes.data || []).map((row) => ({
        ...row,
        studentProfile: studentMap[row.student_id] || null,
      }));
      setRecords(combined);
    } catch (err) {
      console.error('Error loading supervisor feedback:', err);
      toast.error(err?.message || 'Failed to load supervisor feedback & ratings.');
    } finally {
      setIsLoading(false);
    }
  }, [toast]);

  useEffect(() => {
    const timer = setTimeout(() => { fetchEvaluations(); }, 0);
    return () => clearTimeout(timer);
  }, [fetchEvaluations]);

  const companyOptions = Array.from(
    new Set(records.map((r) => (r.company_name || '').trim()).filter(Boolean))
  ).sort((a, b) => a.localeCompare(b));

  const filteredRecords = records.filter((rec) => {
    const q = searchQuery.trim().toLowerCase();
    const matchesSearch =
      !q ||
      (rec.student_name || '').toLowerCase().includes(q) ||
      (rec.company_name || '').toLowerCase().includes(q) ||
      (rec.rater_name || '').toLowerCase().includes(q);
    if (!matchesSearch) return false;

    const deptValue = rec.studentProfile?.department || rec.course || '';
    if (filterDept !== 'all' && !matchesDepartment(deptValue, filterDept)) return false;

    if (filterCompany !== 'all' && (rec.company_name || '').trim() !== filterCompany) return false;

    if (filterRating !== 'all' && (rec.descriptive_rating || '').toLowerCase() !== filterRating.toLowerCase()) {
      return false;
    }

    return true;
  });

  const hasActiveFilters = Boolean(
    searchQuery || filterDept !== 'all' || filterCompany !== 'all' || filterRating !== 'all'
  );

  const resetFilters = () => {
    setSearchQuery('');
    setFilterDept('all');
    setFilterCompany('all');
    setFilterRating('all');
  };

  const uniqueCompaniesCount = new Set(
    filteredRecords.map((r) => (r.company_name || '').trim()).filter(Boolean)
  ).size;

  const scoredRecords = filteredRecords.filter((r) => Number(r.overall_average || 0) > 0);
  const avgOverallScore =
    scoredRecords.length > 0
      ? (scoredRecords.reduce((sum, r) => sum + Number(r.overall_average || 0), 0) / scoredRecords.length).toFixed(2)
      : '—';

  const handlePreviewDocx = async (record) => {
    if (!record) return;
    setIsGeneratingDocx(true);
    try {
      const blob = await buildPerformanceRatingDocxBlob(record);
      setPreviewBlob(blob);
      setPreviewRecord(record);
      setPreviewTitle(getPerformanceDocxFilename(record.student_name));
      setIsPreviewOpen(true);
    } catch (err) {
      console.error('DOCX preview error:', err);
      toast.error('Failed to generate .docx preview.');
    } finally {
      setIsGeneratingDocx(false);
    }
  };

  const handleDownloadDocx = async (record) => {
    if (!record) return;
    setIsGeneratingDocx(true);
    try {
      const blob = await buildPerformanceRatingDocxBlob(record);
      triggerBlobDownload(blob, getPerformanceDocxFilename(record.student_name));
      toast.success('Performance rating .docx downloaded!');
    } catch (err) {
      console.error('DOCX download error:', err);
      toast.error('Failed to download .docx file.');
    } finally {
      setIsGeneratingDocx(false);
    }
  };

  const handleDeleteConfirm = async () => {
    if (!isAdminMode || !recordToDelete) return;
    setIsDeleting(true);
    try {
      const { error } = await supabase
        .from('performance_ratings')
        .delete()
        .eq('id', recordToDelete.id);
      if (error) throw error;

      setRecords((prev) => prev.filter((r) => r.id !== recordToDelete.id));
      setRecordToDelete(null);
      toast.success('Performance rating removed.');
    } catch (err) {
      toast.error(err?.message || 'Failed to delete performance rating.');
    } finally {
      setIsDeleting(false);
    }
  };

  const handleCopySql = async () => {
    try {
      await navigator.clipboard.writeText(PERFORMANCE_RATINGS_SQL_SNIPPET);
      toast.success('SQL copied to clipboard.');
    } catch {
      toast.error('Could not copy SQL automatically.');
    }
  };

  return (
    <div className="p-5 md:p-6 flex flex-col gap-5 animate-fade-in max-w-7xl mx-auto w-full font-sans">
      {/* Header & Breadcrumb */}
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2 pb-1">
        <div>
          <h1 className="text-2xl font-normal tracking-tight text-slate-900">
            Supervisor Feedback &amp; Ratings
          </h1>
          <p className="text-sm text-slate-500 mt-0.5">
            View and download OJT Performance Rating Reports and Trainee Feedback submitted by Company Supervisors.
          </p>
        </div>

        <div className="flex items-center gap-1.5 text-sm font-normal text-slate-500">
          <button
            type="button"
            onClick={() => onNavigate && onNavigate('Dashboard')}
            className="text-emerald-600 hover:text-emerald-700 hover:underline cursor-pointer"
          >
            Home
          </button>
          <span className="text-slate-400">/</span>
          <span className="text-slate-600">Supervisor Feedback</span>
        </div>
      </div>

      {/* Missing SQL schema alert */}
      {schemaMissing && (
        <div className="rounded-xl border border-amber-300 bg-amber-50 p-4 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
          <div>
            <h3 className="text-sm font-semibold text-amber-900">Database setup needed for Supervisor Feedback</h3>
            <p className="text-xs text-amber-800 mt-0.5 leading-relaxed">
              Run <code className="px-1 py-0.5 rounded bg-amber-100 font-mono">supabase_performance_rating.sql</code> in Supabase SQL Editor to create the{' '}
              <code className="px-1 py-0.5 rounded bg-amber-100 font-mono">performance_ratings</code> table.
            </p>
          </div>
          <button
            type="button"
            onClick={handleCopySql}
            className="px-3 py-1.5 rounded-lg text-xs font-semibold bg-amber-600 hover:bg-amber-700 text-white shrink-0 cursor-pointer"
          >
            Copy SQL
          </button>
        </div>
      )}

      {/* Summary Strip */}
      <div className="grid grid-cols-1 sm:grid-cols-3 gap-3.5">
        <div className="bg-white rounded-lg border border-slate-200/90 px-4 py-3 shadow-2xs flex items-center justify-between">
          <div>
            <p className="text-xs font-medium text-slate-500">Submitted Evaluations</p>
            <p className="text-xl font-bold text-slate-900 tabular-nums mt-0.5">{filteredRecords.length}</p>
          </div>
          <span className="text-[11px] font-semibold px-2.5 py-1 rounded-md bg-emerald-50 text-emerald-700 border border-emerald-200">
            CPSU Reports
          </span>
        </div>
        <div className="bg-white rounded-lg border border-slate-200/90 px-4 py-3 shadow-2xs flex items-center justify-between">
          <div>
            <p className="text-xs font-medium text-slate-500">Host Companies</p>
            <p className="text-xl font-bold text-slate-900 tabular-nums mt-0.5">{uniqueCompaniesCount}</p>
          </div>
          <span className="text-[11px] font-semibold px-2.5 py-1 rounded-md bg-slate-100 text-slate-700">
            Participating
          </span>
        </div>
        <div className="bg-white rounded-lg border border-slate-200/90 px-4 py-3 shadow-2xs flex items-center justify-between">
          <div>
            <p className="text-xs font-medium text-slate-500">Average Overall Rating</p>
            <p className="text-xl font-bold text-emerald-700 tabular-nums mt-0.5">{avgOverallScore}</p>
          </div>
          <span className="text-[11px] font-semibold px-2.5 py-1 rounded-md bg-slate-100 text-slate-700">
            Out of 5.00
          </span>
        </div>
      </div>

      {/* Filter & Search Bar */}
      <div className="p-3.5 rounded-lg border border-slate-200/90 bg-white flex flex-col lg:flex-row items-center justify-between gap-3 shadow-2xs">
        <div className="relative flex-1 w-full lg:max-w-md">
          <svg className="w-4 h-4 absolute left-3 top-1/2 -translate-y-1/2 text-slate-400" fill="none" stroke="currentColor" viewBox="0 0 24 24">
            <path strokeLinecap="round" strokeLinejoin="round" strokeWidth="2" d="M21 21l-6-6m2-5a7 7 0 11-14 0 7 7 0 0114 0z" />
          </svg>
          <input
            type="text"
            placeholder="Search by student, company, or supervisor name..."
            value={searchQuery}
            onChange={(e) => setSearchQuery(e.target.value)}
            className="w-full pl-9 pr-3 py-1.5 rounded-md text-xs font-normal outline-none border bg-slate-50 border-slate-200 text-slate-800 placeholder-slate-400 focus:border-emerald-500"
          />
        </div>

        <div className="flex items-center gap-2 w-full lg:w-auto flex-wrap">
          <select
            value={filterDept}
            onChange={(e) => setFilterDept(e.target.value)}
            className="px-2.5 py-1.5 rounded-md text-xs font-normal border bg-slate-50 border-slate-200 text-slate-700 outline-none"
          >
            <option value="all">All Programs</option>
            {DEPARTMENT_OPTIONS.map((d) => (
              <option key={d.value} value={d.value}>{d.shortLabel}</option>
            ))}
          </select>

          <select
            value={filterCompany}
            onChange={(e) => setFilterCompany(e.target.value)}
            className="px-2.5 py-1.5 rounded-md text-xs font-normal border bg-slate-50 border-slate-200 text-slate-700 outline-none max-w-[200px]"
          >
            <option value="all">All Companies</option>
            {companyOptions.map((c) => (
              <option key={c} value={c}>{c}</option>
            ))}
          </select>

          <select
            value={filterRating}
            onChange={(e) => setFilterRating(e.target.value)}
            className="px-2.5 py-1.5 rounded-md text-xs font-normal border bg-slate-50 border-slate-200 text-slate-700 outline-none"
          >
            <option value="all">All Ratings</option>
            <option value="Excellent">Excellent</option>
            <option value="Very Satisfactory">Very Satisfactory</option>
            <option value="Satisfactory">Satisfactory</option>
            <option value="Unsatisfactory">Unsatisfactory</option>
            <option value="Poor">Poor</option>
          </select>

          {hasActiveFilters && (
            <button
              type="button"
              onClick={resetFilters}
              className="px-2.5 py-1.5 rounded-md text-xs font-medium text-slate-600 bg-slate-100 hover:bg-slate-200 transition-colors cursor-pointer"
            >
              Clear
            </button>
          )}
        </div>
      </div>

      {/* Evaluations Table */}
      <div className="rounded-lg border border-slate-200/90 bg-white overflow-hidden shadow-2xs">
        {(isLoading || isGeneratingDocx) && (
          <div className="py-16 flex flex-col items-center justify-center">
            <div className="w-8 h-8 border-3 border-emerald-200 border-t-emerald-600 rounded-full animate-spin mb-2" />
            {isGeneratingDocx && <p className="text-xs text-slate-500 font-medium">Opening Document Preview...</p>}
          </div>
        )}

        {!isLoading && !isGeneratingDocx && filteredRecords.length === 0 ? (
          <div className="p-12 text-center flex flex-col items-center justify-center">
            <div className="w-12 h-12 rounded-2xl bg-emerald-50 text-emerald-700 flex items-center justify-center mb-3">
              <svg className="w-6 h-6" fill="none" stroke="currentColor" strokeWidth="1.8" viewBox="0 0 24 24">
                <path strokeLinecap="round" strokeLinejoin="round" d="M11.049 2.927c.3-.921 1.603-.921 1.902 0l1.519 4.674a1 1 0 00.95.69h4.915c.969 0 1.371 1.24.588 1.81l-3.976 2.888a1 1 0 00-.363 1.118l1.518 4.674c.3.922-.755 1.688-1.538 1.118l-3.976-2.888a1 1 0 00-1.176 0l-3.976 2.888c-.783.57-1.838-.197-1.538-1.118l1.518-4.674a1 1 0 00-.363-1.118l-3.976-2.888c-.784-.57-.38-1.81.588-1.81h4.914a1 1 0 00.951-.69l1.519-4.674z" />
              </svg>
            </div>
            <h3 className="text-base font-bold text-slate-900">No supervisor feedback found</h3>
            <p className="text-xs text-slate-500 mt-1 max-w-sm">
              {hasActiveFilters
                ? 'No evaluations match your current filters.'
                : 'Performance ratings and trainee feedback submitted by Company Supervisors will appear here.'}
            </p>
          </div>
        ) : !isLoading && !isGeneratingDocx && (
          <>
          <div className="hidden md:block overflow-x-auto">
            <table className="w-full text-left border-collapse min-w-max text-xs">
              <thead className="border-b bg-slate-50 border-slate-200/80">
                <tr>
                  <th className="py-3 px-4 font-semibold text-slate-500">Student</th>
                  <th className="py-3 px-4 font-semibold text-slate-500">Company</th>
                  <th className="py-3 px-4 font-semibold text-slate-500">Supervisor / Rater</th>
                  <th className="py-3 px-4 font-semibold text-slate-500 text-center">Overall Rating</th>
                  <th className="py-3 px-4 font-semibold text-slate-500">Feedback Preview</th>
                  <th className="py-3 px-4 font-semibold text-slate-500 text-center">Submitted</th>
                  <th className="py-3 px-4 font-semibold text-slate-500 text-right">Actions</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {filteredRecords.map((rec) => {
                  const dept = getNormalizedDeptCode(rec.studentProfile?.department || rec.course) || 'BSIT';
                  const initials = (rec.student_name || 'S')
                    .split(' ')
                    .filter(Boolean)
                    .slice(0, 2)
                    .map((p) => p.charAt(0).toUpperCase())
                    .join('');
                  const feedbackPreview =
                    rec.strengths ||
                    rec.recommendations ||
                    rec.needs_improvement ||
                    rec.comments_suggestions ||
                    '';

                  return (
                    <tr key={rec.id} className="hover:bg-slate-50/70 transition-colors">
                      <td className="py-3 px-4">
                        <div className="flex items-center gap-3">
                          {rec.studentProfile?.avatar_url ? (
                            <img src={rec.studentProfile.avatar_url} alt="" className="w-8 h-8 rounded-full object-cover shrink-0 border border-slate-200" />
                          ) : (
                            <div className="w-8 h-8 rounded-full bg-emerald-100 text-emerald-800 font-bold text-xs flex items-center justify-center shrink-0">
                              {initials}
                            </div>
                          )}
                          <div>
                            <p className="font-bold text-slate-900">{rec.student_name}</p>
                            <span className={`text-[10px] font-bold px-1.5 py-0.5 rounded border uppercase inline-block mt-0.5 ${getDepartmentBadge(dept)}`}>
                              {dept}
                            </span>
                          </div>
                        </div>
                      </td>
                      <td className="py-3 px-4">
                        <p className="font-semibold text-slate-800 max-w-[180px] truncate">{rec.company_name || '—'}</p>
                        {rec.rendered_hours && (
                          <p className="text-[11px] text-slate-400">{rec.rendered_hours}</p>
                        )}
                      </td>
                      <td className="py-3 px-4">
                        <p className="font-medium text-slate-800">{rec.rater_name || rec.contact_person || 'Company Supervisor'}</p>
                        <p className="text-[11px] text-slate-400">
                          {rec.rater_position || 'Supervisor'}{rec.rater_esign_url ? ' · Signed' : ''}
                        </p>
                      </td>
                      <td className="py-3 px-4 text-center">
                        {Number(rec.overall_average || 0) > 0 ? (
                          <div className="inline-flex flex-col items-center">
                            <span className={`inline-flex items-center px-2.5 py-0.5 rounded-full text-[10px] font-bold border whitespace-nowrap ${getRatingBadgeStyle(rec.descriptive_rating)}`}>
                              {Number(rec.overall_average).toFixed(2)} · {rec.descriptive_rating || 'Rated'}
                            </span>
                            <span className="text-[10px] text-slate-400 mt-0.5">Total: {rec.overall_total} pts</span>
                          </div>
                        ) : (
                          <span className="inline-flex items-center px-2 py-0.5 rounded-full text-[10px] font-bold bg-slate-100 text-slate-600 border border-slate-200">
                            Feedback Only
                          </span>
                        )}
                      </td>
                      <td className="py-3 px-4">
                        <p className="text-slate-600 max-w-[220px] truncate">
                          {feedbackPreview || <span className="text-slate-400 italic">No written feedback</span>}
                        </p>
                      </td>
                      <td className="py-3 px-4 text-center">
                        <span className="text-slate-500">{formatDisplayDate(rec.updated_at || rec.created_at)}</span>
                      </td>
                      <td className="py-3 px-4 text-right">
                        <div className="flex items-center justify-end gap-2">
                          <button
                            type="button"
                            onClick={() => handlePreviewDocx(rec)}
                            style={{ backgroundColor: '#ecfdf5', color: '#047857', borderColor: '#10b981' }}
                            className="px-3 py-1 rounded-lg border text-xs font-semibold transition-all hover:brightness-95 cursor-pointer"
                          >
                            View
                          </button>
                          <button
                            type="button"
                            onClick={() => handleDownloadDocx(rec)}
                            className="px-2.5 py-1 rounded-lg bg-slate-800 hover:bg-slate-900 text-white text-xs font-semibold shadow-2xs transition-colors cursor-pointer"
                          >
                            Download
                          </button>
                          {isAdminMode && (
                            <button
                              type="button"
                              onClick={() => setRecordToDelete(rec)}
                              className="p-1.5 rounded-lg text-slate-400 hover:text-rose-600 transition-colors cursor-pointer"
                              title="Delete Rating"
                            >
                              <svg className="w-4 h-4" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                                <path strokeLinecap="round" strokeLinejoin="round" strokeWidth="2" d="M19 7l-.867 12.142A2 2 0 0116.138 21H7.862a2 2 0 01-1.995-1.858L5 7m5 4v6m4-6v6m1-10V4a1 1 0 00-1-1h-4a1 1 0 00-1 1v3M4 7h16" />
                              </svg>
                            </button>
                          )}
                        </div>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>

          {/* Mobile Cards */}
          <div className="md:hidden flex flex-col gap-3 p-3">
            {filteredRecords.map((rec) => {
              const dept = getNormalizedDeptCode(rec.studentProfile?.department || rec.course) || 'BSIT';
              const initials = (rec.student_name || 'S')
                .split(' ')
                .filter(Boolean)
                .slice(0, 2)
                .map((p) => p.charAt(0).toUpperCase())
                .join('');
              const feedbackPreview =
                rec.strengths ||
                rec.recommendations ||
                rec.needs_improvement ||
                rec.comments_suggestions ||
                '';

              return (
                <div key={rec.id} className="rounded-xl border border-slate-200 bg-white p-3.5 shadow-2xs flex flex-col gap-2.5">
                  <div className="flex items-start justify-between gap-2">
                    <div className="flex items-center gap-2.5 min-w-0">
                      {rec.studentProfile?.avatar_url ? (
                        <img src={rec.studentProfile.avatar_url} alt="" className="w-9 h-9 rounded-full object-cover shrink-0 border border-slate-200" />
                      ) : (
                        <div className="w-9 h-9 rounded-full bg-emerald-100 text-emerald-800 font-bold text-xs flex items-center justify-center shrink-0">
                          {initials}
                        </div>
                      )}
                      <div className="min-w-0">
                        <p className="text-xs font-bold text-slate-900 truncate">{rec.student_name}</p>
                        <span className={`text-[10px] font-bold px-1.5 py-0.5 rounded border uppercase inline-block mt-0.5 ${getDepartmentBadge(dept)}`}>
                          {dept}
                        </span>
                      </div>
                    </div>

                    {Number(rec.overall_average || 0) > 0 ? (
                      <span className={`inline-flex items-center px-2 py-0.5 rounded-full text-[10px] font-bold border shrink-0 ${getRatingBadgeStyle(rec.descriptive_rating)}`}>
                        {Number(rec.overall_average).toFixed(2)} · {rec.descriptive_rating || 'Rated'}
                      </span>
                    ) : (
                      <span className="inline-flex items-center px-2 py-0.5 rounded-full text-[10px] font-bold bg-slate-100 text-slate-600 border border-slate-200 shrink-0">
                        Feedback Only
                      </span>
                    )}
                  </div>

                  <div className="grid grid-cols-2 gap-2 py-2 border-y border-slate-100 text-[11px]">
                    <div className="min-w-0">
                      <p className="text-slate-400">Company</p>
                      <p className="font-semibold text-slate-800 truncate">{rec.company_name || '—'}</p>
                    </div>
                    <div className="min-w-0">
                      <p className="text-slate-400">Supervisor / Rater</p>
                      <p className="font-semibold text-slate-800 truncate">
                        {rec.rater_name || rec.contact_person || 'Supervisor'}
                      </p>
                    </div>
                  </div>

                  {feedbackPreview && (
                    <p className="text-[11px] text-slate-600 line-clamp-2">{feedbackPreview}</p>
                  )}

                  <div className="flex items-center justify-between gap-2 pt-0.5">
                    <span className="text-[10px] text-slate-400">
                      {formatDisplayDate(rec.updated_at || rec.created_at)}
                    </span>
                    <div className="flex items-center gap-2 flex-1 justify-end">
                      <button
                        type="button"
                        onClick={() => handlePreviewDocx(rec)}
                        style={{ backgroundColor: '#ecfdf5', color: '#047857', borderColor: '#10b981' }}
                        className="flex-1 max-w-[110px] py-1.5 px-3 rounded-lg border text-xs font-semibold cursor-pointer"
                      >
                        View
                      </button>
                      <button
                        type="button"
                        onClick={() => handleDownloadDocx(rec)}
                        className="flex-1 max-w-[110px] py-1.5 px-3 rounded-lg bg-slate-800 text-white text-xs font-semibold cursor-pointer"
                      >
                        Download
                      </button>
                      {isAdminMode && (
                        <button
                          type="button"
                          onClick={() => setRecordToDelete(rec)}
                          className="p-1.5 rounded-lg border border-slate-200 text-slate-400 hover:text-rose-600 cursor-pointer"
                          title="Delete Rating"
                        >
                          <svg className="w-4 h-4" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                            <path strokeLinecap="round" strokeLinejoin="round" strokeWidth="2" d="M19 7l-.867 12.142A2 2 0 0116.138 21H7.862a2 2 0 01-1.995-1.858L5 7m5 4v6m4-6v6m1-10V4a1 1 0 00-1-1h-4a1 1 0 00-1 1v3M4 7h16" />
                          </svg>
                        </button>
                      )}
                    </div>
                  </div>
                </div>
              );
            })}
          </div>
          </>
        )}
      </div>

      {/* --- DOCS-STYLE .DOCX VIEWER MODAL --- */}
      <PerformanceDocxPreviewModal
        isOpen={isPreviewOpen}
        blob={previewBlob}
        title={previewTitle}
        record={previewRecord}
        onClose={() => {
          setIsPreviewOpen(false);
          setPreviewBlob(null);
          setPreviewRecord(null);
        }}
      />

      {/* --- ADMIN DELETE CONFIRMATION MODAL --- */}
      {isAdminMode && recordToDelete && (
        <div className="fixed inset-0 bg-slate-900/50 backdrop-blur-xs z-[115] flex items-center justify-center p-4 animate-fade-in">
          <div className="bg-white rounded-2xl shadow-xl border border-slate-200 w-full max-w-xs p-6 text-center">
            <h3 className="text-base font-bold text-slate-900 mb-1">Delete Performance Rating?</h3>
            <p className="text-xs text-slate-500 mb-5 leading-relaxed">
              Are you sure you want to remove the evaluation for{' '}
              <strong className="text-slate-800">{recordToDelete.student_name}</strong>?
            </p>
            <div className="flex gap-2">
              <button
                type="button"
                onClick={() => setRecordToDelete(null)}
                className="flex-1 py-2 rounded-xl text-xs font-semibold text-slate-700 bg-slate-100 hover:bg-slate-200 cursor-pointer"
              >
                Cancel
              </button>
              <button
                type="button"
                disabled={isDeleting}
                onClick={handleDeleteConfirm}
                className="flex-1 py-2 rounded-xl text-xs font-semibold text-white bg-rose-600 hover:bg-rose-700 disabled:opacity-50 cursor-pointer"
              >
                {isDeleting ? 'Deleting...' : 'Delete'}
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}

export default PerformanceFeedbackView;
