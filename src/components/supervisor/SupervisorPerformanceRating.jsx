import { useState, useEffect, useCallback } from 'react';
import { supabase } from '../../api/supabaseClient';
import { useToast } from '../common/ToastProvider';
import { getDepartmentBadge, getNormalizedDeptCode } from '../../constants/departments';
import {
  PERFORMANCE_CRITERIA_SECTIONS,
  PERFORMANCE_RATING_SCALE,
  PERFORMANCE_RATINGS_SQL_SNIPPET,
  TOTAL_CRITERIA_COUNT,
  computePerformanceSummary,
  getPerformanceDocxFilename,
  isMissingPerformanceTableError,
} from '../../constants/performanceCriteria';
import { triggerBlobDownload } from '../../utils/docxGenerator';
import { buildPerformanceRatingDocxBlob } from '../../utils/performanceDocxGenerator';
import PerformanceDocxPreviewModal from '../shared/PerformanceDocxPreviewModal';

const parseHours = (str) => {
  if (!str) return 0;
  const h = String(str).match(/(\d+)\s*h/);
  const m = String(str).match(/(\d+)\s*m/);
  return (h ? parseInt(h[1], 10) : 0) + (m ? parseInt(m[1], 10) / 60 : 0);
};

const formatDisplayDate = (dateStr) => {
  if (!dateStr) return '';
  const d = new Date(dateStr);
  if (Number.isNaN(d.getTime())) return String(dateStr);
  return d.toLocaleDateString('en-US', { month: 'short', day: 'numeric', year: 'numeric' });
};

function SupervisorPerformanceRating({ onNavigate }) {
  const toast = useToast();

  const [isLoading, setIsLoading] = useState(true);
  const [schemaMissing, setSchemaMissing] = useState(false);
  const [hasCompany, setHasCompany] = useState(true);

  const [supervisorProfile, setSupervisorProfile] = useState(null);
  const [company, setCompany] = useState(null);
  const [students, setStudents] = useState([]);
  const [ratingsMap, setRatingsMap] = useState({});

  const [searchQuery, setSearchQuery] = useState('');
  const [statusFilter, setStatusFilter] = useState('all'); // all | rated | unrated

  // Editor modal state
  const [editingStudent, setEditingStudent] = useState(null);
  const [formState, setFormState] = useState(null);
  const [attachEsign, setAttachEsign] = useState(true);
  const [showScaleGuide, setShowScaleGuide] = useState(false);
  const [isSaving, setIsSaving] = useState(false);

  // Preview & download state
  const [isGeneratingDocx, setIsGeneratingDocx] = useState(false);
  const [isPreviewOpen, setIsPreviewOpen] = useState(false);
  const [previewBlob, setPreviewBlob] = useState(null);
  const [previewTitle, setPreviewTitle] = useState('');
  const [previewRecord, setPreviewRecord] = useState(null);

  // Delete modal state
  const [ratingToDelete, setRatingToDelete] = useState(null);
  const [isDeleting, setIsDeleting] = useState(false);

  const fetchData = useCallback(async () => {
    setIsLoading(true);
    try {
      const { data: { user } } = await supabase.auth.getUser();
      if (!user) return;

      const { data: supProfile, error: supError } = await supabase
        .from('profiles')
        .select('*')
        .eq('id', user.id)
        .single();

      if (supError) throw supError;
      setSupervisorProfile(supProfile || null);

      if (!supProfile?.company_id) {
        setHasCompany(false);
        setStudents([]);
        setRatingsMap({});
        setIsLoading(false);
        return;
      }

      setHasCompany(true);

      const [{ data: compData }, { data: stuData, error: stuError }] = await Promise.all([
        supabase.from('companies').select('*').eq('id', supProfile.company_id).single(),
        supabase
          .from('profiles')
          .select('id, first_name, last_name, username, department, avatar_url, company_status, created_at')
          .eq('role', 'student')
          .eq('company_id', supProfile.company_id)
          .order('first_name', { ascending: true }),
      ]);

      if (stuError) throw stuError;
      setCompany(compData || null);

      const companyStudents = stuData || [];
      if (companyStudents.length === 0) {
        setStudents([]);
        setRatingsMap({});
        setIsLoading(false);
        return;
      }

      const studentIds = companyStudents.map((s) => s.id);
      const [logsRes, ratingsRes] = await Promise.all([
        supabase.from('daily_logs').select('user_id, date, hours').in('user_id', studentIds),
        supabase
          .from('performance_ratings')
          .select('*')
          .eq('supervisor_id', user.id)
          .in('student_id', studentIds),
      ]);

      const hoursMap = {};
      const dateRangeMap = {};
      (logsRes.data || []).forEach((log) => {
        hoursMap[log.user_id] = (hoursMap[log.user_id] || 0) + parseHours(log.hours);
        if (log.date) {
          const cur = dateRangeMap[log.user_id] || { min: log.date, max: log.date };
          if (log.date < cur.min) cur.min = log.date;
          if (log.date > cur.max) cur.max = log.date;
          dateRangeMap[log.user_id] = cur;
        }
      });

      if (ratingsRes.error) {
        if (isMissingPerformanceTableError(ratingsRes.error)) {
          setSchemaMissing(true);
          setRatingsMap({});
        } else {
          throw ratingsRes.error;
        }
      } else {
        setSchemaMissing(false);
        const nextMap = {};
        (ratingsRes.data || []).forEach((row) => {
          nextMap[row.student_id] = row;
        });
        setRatingsMap(nextMap);
      }

      const requiredHours = Number(compData?.required_hours) || 0;
      setStudents(
        companyStudents.map((s) => ({
          ...s,
          rendered: hoursMap[s.id] || 0,
          requiredHours,
          dateRange: dateRangeMap[s.id] || null,
        }))
      );
    } catch (err) {
      console.error('Error loading performance ratings:', err);
      toast.error(err?.message || 'Failed to load students and performance ratings.');
    } finally {
      setIsLoading(false);
    }
  }, [toast]);

  useEffect(() => {
    const timer = setTimeout(() => { fetchData(); }, 0);
    return () => clearTimeout(timer);
  }, [fetchData]);

  const buildAutoStudentFields = (student) => {
    const supervisorName =
      `${supervisorProfile?.first_name || ''} ${supervisorProfile?.last_name || ''}`.trim() ||
      'Company Supervisor';
    const studentName = `${student.first_name || ''} ${student.last_name || ''}`.trim() || 'Student Intern';
    const deptCode = getNormalizedDeptCode(student.department) || 'BSIT';

    let trainingFrom = '';
    let trainingTo = '';
    if (student.dateRange?.min) {
      trainingFrom = formatDisplayDate(student.dateRange.min);
      trainingTo = formatDisplayDate(student.dateRange.max || student.dateRange.min);
    } else if (student.created_at) {
      trainingFrom = formatDisplayDate(student.created_at);
      trainingTo = formatDisplayDate(new Date().toISOString());
    }

    const renderedHours =
      Number(student.rendered || 0) > 0
        ? `${Number(student.rendered).toFixed(1)} hrs`
        : company?.required_hours
          ? `0.0 / ${company.required_hours} hrs`
          : '0.0 hrs';

    return {
      student_name: studentName,
      course: deptCode,
      company_name: company?.name || '',
      company_address: company?.address || '',
      contact_person: supervisorName,
      contact_no: '',
      training_from: trainingFrom,
      training_to: trainingTo,
      rendered_hours: renderedHours,
      rater_name: supervisorName,
      rater_position: 'Company Supervisor',
    };
  };

  const openEditorForStudent = (student) => {
    const existing = ratingsMap[student.id] || null;
    const autoFields = buildAutoStudentFields(student);

    if (existing) {
      setFormState({
        ...autoFields,
        contact_no: existing.contact_no || '',
        training_from: autoFields.training_from || existing.training_from || '',
        training_to: autoFields.training_to || existing.training_to || '',
        rendered_hours: autoFields.rendered_hours || existing.rendered_hours || '',
        ratings: { ...(existing.ratings || {}) },
        comments_suggestions: existing.comments_suggestions || '',
        strengths: existing.strengths || '',
        needs_improvement: existing.needs_improvement || '',
        recommendations: existing.recommendations || '',
        rater_name: existing.rater_name || autoFields.rater_name,
        rater_position: existing.rater_position || autoFields.rater_position,
      });
      setAttachEsign(Boolean(supervisorProfile?.esign_url && existing.rater_esign_url));
    } else {
      setFormState({
        ...autoFields,
        ratings: {},
        comments_suggestions: '',
        strengths: '',
        needs_improvement: '',
        recommendations: '',
      });
      setAttachEsign(Boolean(supervisorProfile?.esign_url));
    }

    setShowScaleGuide(false);
    setEditingStudent(student);
  };

  const handleSelectCriterion = (criterionId, value) => {
    setFormState((prev) => {
      if (!prev) return prev;
      const current = prev.ratings?.[criterionId];
      const nextVal = current === value ? undefined : value;
      const nextRatings = { ...prev.ratings };
      if (nextVal === undefined) {
        delete nextRatings[criterionId];
      } else {
        nextRatings[criterionId] = nextVal;
      }
      return { ...prev, ratings: nextRatings };
    });
  };

  const buildPayloadFromForm = () => {
    if (!formState || !editingStudent || !supervisorProfile) return null;
    const summary = computePerformanceSummary(formState.ratings);
    const includeEsign = Boolean(supervisorProfile.esign_url && attachEsign);

    return {
      student_id: editingStudent.id,
      supervisor_id: supervisorProfile.id,
      company_id: supervisorProfile.company_id || company?.id || null,
      student_name: (formState.student_name || '').trim() || `${editingStudent.first_name || ''} ${editingStudent.last_name || ''}`.trim(),
      course: (formState.course || '').trim(),
      company_name: (formState.company_name || '').trim(),
      company_address: (formState.company_address || '').trim(),
      contact_person: (formState.contact_person || '').trim(),
      contact_no: (formState.contact_no || '').trim(),
      training_from: (formState.training_from || '').trim(),
      training_to: (formState.training_to || '').trim(),
      rendered_hours: (formState.rendered_hours || '').trim(),
      ratings: formState.ratings || {},
      work_habits_total: summary.sections.work_habits.total,
      work_habits_average: summary.sections.work_habits.average,
      work_skills_total: summary.sections.work_skills.total,
      work_skills_average: summary.sections.work_skills.average,
      social_skills_total: summary.sections.social_skills.total,
      social_skills_average: summary.sections.social_skills.average,
      overall_total: summary.overallTotal,
      overall_average: summary.overallAverage,
      descriptive_rating: summary.descriptiveRating,
      comments_suggestions: (formState.comments_suggestions || '').trim(),
      strengths: (formState.strengths || '').trim(),
      needs_improvement: (formState.needs_improvement || '').trim(),
      recommendations: (formState.recommendations || '').trim(),
      rater_name: (formState.rater_name || '').trim(),
      rater_position: (formState.rater_position || '').trim() || 'Company Supervisor',
      rater_esign_url: includeEsign ? supervisorProfile.esign_url : null,
    };
  };

  const handleSaveRating = async (e) => {
    e?.preventDefault();
    const payload = buildPayloadFromForm();
    if (!payload) return;

    const summary = computePerformanceSummary(payload.ratings);
    const hasFeedbackText = Boolean(
      payload.comments_suggestions ||
      payload.strengths ||
      payload.needs_improvement ||
      payload.recommendations
    );

    if (summary.answeredCount === 0 && !hasFeedbackText) {
      toast.error('Please rate at least one criterion or enter feedback before saving.');
      return;
    }

    setIsSaving(true);
    try {
      const { data, error } = await supabase
        .from('performance_ratings')
        .upsert(payload, { onConflict: 'student_id,supervisor_id' })
        .select('*')
        .single();

      if (error) {
        if (isMissingPerformanceTableError(error)) {
          setSchemaMissing(true);
          toast.error('Please run supabase_performance_rating.sql in Supabase first.');
          return;
        }
        throw error;
      }

      setRatingsMap((prev) => ({ ...prev, [editingStudent.id]: data }));
      setEditingStudent(null);
      setFormState(null);
      toast.success('Performance rating and student feedback saved!');
    } catch (err) {
      toast.error(err?.message || 'Failed to save performance rating.');
    } finally {
      setIsSaving(false);
    }
  };

  const openDocxPreviewForRecord = async (record) => {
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

  const handleDownloadDocxForRecord = async (record) => {
    if (!record) return;
    setIsGeneratingDocx(true);
    try {
      const blob = await buildPerformanceRatingDocxBlob(record);
      triggerBlobDownload(blob, getPerformanceDocxFilename(record.student_name));
      toast.success('Performance rating .docx downloaded!');
    } catch (err) {
      console.error('DOCX download error:', err);
      toast.error('Failed to export .docx file.');
    } finally {
      setIsGeneratingDocx(false);
    }
  };

  const handleDeleteRating = async () => {
    if (!ratingToDelete) return;
    setIsDeleting(true);
    try {
      const { error } = await supabase
        .from('performance_ratings')
        .delete()
        .eq('id', ratingToDelete.id);

      if (error) throw error;

      setRatingsMap((prev) => {
        const next = { ...prev };
        delete next[ratingToDelete.student_id];
        return next;
      });
      setRatingToDelete(null);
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

  const ratedCount = students.filter((s) => Boolean(ratingsMap[s.id])).length;
  const unratedCount = students.length - ratedCount;

  const filteredStudents = students.filter((s) => {
    const fullName = `${s.first_name || ''} ${s.last_name || ''}`.toLowerCase();
    const matchesSearch =
      !searchQuery.trim() ||
      fullName.includes(searchQuery.trim().toLowerCase()) ||
      (s.department || '').toLowerCase().includes(searchQuery.trim().toLowerCase());
    if (!matchesSearch) return false;
    const isRated = Boolean(ratingsMap[s.id]);
    if (statusFilter === 'rated') return isRated;
    if (statusFilter === 'unrated') return !isRated;
    return true;
  });

  const liveSummary = formState ? computePerformanceSummary(formState.ratings) : null;
  const hasSavedEsign = Boolean(supervisorProfile?.esign_url);

  if (!isLoading && !hasCompany) {
    return (
      <div className="h-full flex flex-col items-center justify-center p-6 animate-fade-in w-full">
        <div className="p-8 rounded-xl border border-slate-200 bg-white text-center max-w-md shadow-xs">
          <div className="w-14 h-14 rounded-full bg-amber-50 text-amber-600 border border-amber-200 flex items-center justify-center mx-auto mb-4">
            <svg className="w-7 h-7" fill="none" stroke="currentColor" viewBox="0 0 24 24">
              <path strokeLinecap="round" strokeLinejoin="round" strokeWidth="2" d="M19 21V5a2 2 0 00-2-2H7a2 2 0 00-2 2v16m14 0h2m-2 0h-5m-9 0H3m2 0h5M9 7h1m-1 4h1m4-4h1m-1 4h1m-5 10v-5a1 1 0 011-1h2a1 1 0 011 1v5m-4 0h4" />
            </svg>
          </div>
          <h2 className="text-base font-semibold text-slate-900 mb-1.5">No Company Assigned</h2>
          <p className="text-xs text-slate-500 leading-relaxed">
            Your supervisor account is not assigned to a partner company yet. Please contact your OJT Coordinator so they can link your company.
          </p>
        </div>
      </div>
    );
  }

  return (
    <div className="p-5 md:p-6 flex flex-col gap-5 animate-fade-in max-w-7xl mx-auto w-full font-sans">
      {/* Header & Breadcrumb */}
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2 pb-1">
        <div>
          <h1 className="text-2xl font-semibold text-slate-900 tracking-tight">Performance Rating</h1>
          <p className="text-sm text-slate-500 mt-0.5">
            Evaluate student interns using the CPSU OJT Performance Rating Report, add trainee feedback, and export to .docx.
          </p>
        </div>

        <div className="flex items-center gap-1.5 text-sm font-normal text-slate-500">
          <button
            onClick={() => onNavigate && onNavigate('Dashboard')}
            className="text-emerald-600 hover:text-emerald-700 hover:underline cursor-pointer"
          >
            Dashboard
          </button>
          <span className="text-slate-400">/</span>
          <span className="text-slate-600">Performance Rating</span>
        </div>
      </div>

      {/* Missing SQL schema alert */}
      {schemaMissing && (
        <div className="rounded-xl border border-amber-300 bg-amber-50 p-4 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
          <div>
            <h3 className="text-sm font-semibold text-amber-900">Database setup needed for Performance Rating</h3>
            <p className="text-xs text-amber-800 mt-0.5 leading-relaxed">
              Run <code className="px-1 py-0.5 rounded bg-amber-100 font-mono">supabase_performance_rating.sql</code> (or{' '}
              <code className="px-1 py-0.5 rounded bg-amber-100 font-mono">supabase_setup.sql</code>) in Supabase SQL Editor to create the{' '}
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

      {/* Stats Strip */}
      <div className="grid grid-cols-1 sm:grid-cols-3 gap-3.5">
        <div className="bg-white rounded-lg border border-slate-200/90 px-4 py-3 shadow-2xs flex items-center justify-between">
          <div>
            <p className="text-xs font-medium text-slate-500">Assigned Students</p>
            <p className="text-xl font-bold text-slate-900 tabular-nums mt-0.5">{students.length}</p>
          </div>
          <span className="text-[11px] font-semibold px-2.5 py-1 rounded-md bg-slate-100 text-slate-700">
            {company?.name || 'Company'}
          </span>
        </div>
        <div className="bg-white rounded-lg border border-slate-200/90 px-4 py-3 shadow-2xs flex items-center justify-between">
          <div>
            <p className="text-xs font-medium text-slate-500">Rated &amp; With Feedback</p>
            <p className="text-xl font-bold text-emerald-700 tabular-nums mt-0.5">{ratedCount}</p>
          </div>
          <span className="text-[11px] font-semibold px-2.5 py-1 rounded-md bg-emerald-50 text-emerald-700 border border-emerald-200">
            Completed
          </span>
        </div>
        <div className="bg-white rounded-lg border border-slate-200/90 px-4 py-3 shadow-2xs flex items-center justify-between">
          <div>
            <p className="text-xs font-medium text-slate-500">Pending Evaluation</p>
            <p className="text-xl font-bold text-amber-700 tabular-nums mt-0.5">{unratedCount}</p>
          </div>
          <span className="text-[11px] font-semibold px-2.5 py-1 rounded-md bg-amber-50 text-amber-700 border border-amber-200">
            To Rate
          </span>
        </div>
      </div>

      {/* Quick Student Selector */}
      {!isLoading && students.length > 0 && (
        <div className="p-3.5 rounded-lg border border-emerald-200/80 bg-emerald-50/50 flex flex-col sm:flex-row sm:items-center justify-between gap-3 shadow-2xs">
          <div>
            <p className="text-xs font-bold text-slate-900">Quick Evaluate Student</p>
            <p className="text-[11px] text-slate-500">
              Select a student below — their profile, company details, and rendered hours fill automatically.
            </p>
          </div>
          <select
            value=""
            onChange={(e) => {
              const selected = students.find((s) => String(s.id) === e.target.value);
              if (selected) openEditorForStudent(selected);
            }}
            className="w-full sm:w-80 px-3 py-2 rounded-lg text-xs font-medium border border-emerald-300 bg-white text-slate-800 outline-none focus:ring-2 focus:ring-emerald-500/20 focus:border-emerald-500 cursor-pointer"
          >
            <option value="">-- Select student to rate &amp; give feedback --</option>
            {students.map((s) => {
              const fullName = `${s.first_name || ''} ${s.last_name || ''}`.trim();
              const dept = getNormalizedDeptCode(s.department) || 'BSIT';
              const isRated = Boolean(ratingsMap[s.id]);
              return (
                <option key={s.id} value={String(s.id)}>
                  {fullName} ({dept}) — {isRated ? 'Rated (Edit)' : 'Not Rated Yet'}
                </option>
              );
            })}
          </select>
        </div>
      )}

      {/* Search & Filter Bar */}
      <div className="p-3.5 rounded-lg border border-slate-200/90 bg-white flex flex-col sm:flex-row items-center justify-between gap-3 shadow-2xs">
        <div className="relative flex-1 w-full max-w-md">
          <svg className="w-4 h-4 absolute left-3 top-1/2 -translate-y-1/2 text-slate-400" fill="none" stroke="currentColor" viewBox="0 0 24 24">
            <path strokeLinecap="round" strokeLinejoin="round" strokeWidth="2" d="M21 21l-6-6m2-5a7 7 0 11-14 0 7 7 0 0114 0z" />
          </svg>
          <input
            type="text"
            placeholder="Search student by name or program..."
            value={searchQuery}
            onChange={(e) => setSearchQuery(e.target.value)}
            className="w-full pl-9 pr-3 py-1.5 rounded-md text-xs font-normal outline-none border bg-slate-50 border-slate-200 text-slate-800 placeholder-slate-400 focus:border-emerald-500"
          />
        </div>

        <div className="flex items-center gap-1 p-1 bg-slate-100 rounded-lg text-xs font-medium w-full sm:w-auto justify-center">
          {[
            { key: 'all', label: `All (${students.length})` },
            { key: 'rated', label: `Rated (${ratedCount})` },
            { key: 'unrated', label: `Not Rated (${unratedCount})` },
          ].map((tab) => (
            <button
              key={tab.key}
              type="button"
              onClick={() => setStatusFilter(tab.key)}
              className={`px-3 py-1 rounded-md transition-colors cursor-pointer ${
                statusFilter === tab.key
                  ? 'bg-white text-slate-900 shadow-xs font-semibold'
                  : 'text-slate-600 hover:text-slate-900'
              }`}
            >
              {tab.label}
            </button>
          ))}
        </div>
      </div>

      {/* Students Table */}
      <div className="rounded-lg border border-slate-200/90 bg-white overflow-hidden shadow-2xs relative">
        {(isLoading || isGeneratingDocx) && (
          <div className="py-16 flex flex-col items-center justify-center">
            <div className="w-8 h-8 border-3 border-emerald-200 border-t-emerald-600 rounded-full animate-spin mb-2" />
            {isGeneratingDocx && <p className="text-xs text-slate-500 font-medium">Building CPSU .docx document...</p>}
          </div>
        )}

        {!isLoading && !isGeneratingDocx && filteredStudents.length === 0 ? (
          <div className="p-12 text-center flex flex-col items-center justify-center">
            <div className="w-12 h-12 rounded-2xl bg-emerald-50 text-emerald-700 flex items-center justify-center mb-3">
              <svg className="w-6 h-6" fill="none" stroke="currentColor" strokeWidth="1.8" viewBox="0 0 24 24">
                <path strokeLinecap="round" strokeLinejoin="round" d="M11.049 2.927c.3-.921 1.603-.921 1.902 0l1.519 4.674a1 1 0 00.95.69h4.915c.969 0 1.371 1.24.588 1.81l-3.976 2.888a1 1 0 00-.363 1.118l1.518 4.674c.3.922-.755 1.688-1.538 1.118l-3.976-2.888a1 1 0 00-1.176 0l-3.976 2.888c-.783.57-1.838-.197-1.538-1.118l1.518-4.674a1 1 0 00-.363-1.118l-3.976-2.888c-.784-.57-.38-1.81.588-1.81h4.914a1 1 0 00.951-.69l1.519-4.674z" />
              </svg>
            </div>
            <h3 className="text-base font-bold text-slate-900">No students found</h3>
            <p className="text-xs text-slate-500 mt-1 max-w-sm">
              {searchQuery
                ? `No interns match "${searchQuery}".`
                : 'Assigned students at your host company will appear here for performance rating and feedback.'}
            </p>
          </div>
        ) : !isLoading && !isGeneratingDocx && (
          <>
          <div className="hidden md:block overflow-x-auto">
            <table className="w-full text-left border-collapse min-w-max text-xs">
              <thead className="border-b bg-slate-50 border-slate-200/80">
                <tr>
                  <th className="py-3 px-4 font-semibold text-slate-500">Student</th>
                  <th className="py-3 px-4 font-semibold text-slate-500 text-center">Rendered Hours</th>
                  <th className="py-3 px-4 font-semibold text-slate-500 text-center">Overall Rating</th>
                  <th className="py-3 px-4 font-semibold text-slate-500 text-center">Feedback</th>
                  <th className="py-3 px-4 font-semibold text-slate-500 text-center">Updated</th>
                  <th className="py-3 px-4 font-semibold text-slate-500 text-right">Actions</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {filteredStudents.map((student) => {
                  const rating = ratingsMap[student.id];
                  const dept = getNormalizedDeptCode(student.department) || 'BSIT';
                  const hasFeedback = Boolean(
                    rating &&
                      (rating.strengths || rating.needs_improvement || rating.recommendations || rating.comments_suggestions)
                  );

                  return (
                    <tr key={student.id} className="hover:bg-slate-50/70 transition-colors">
                      <td className="py-3 px-4">
                        <div className="flex items-center gap-3">
                          {student.avatar_url ? (
                            <img src={student.avatar_url} alt="" className="w-8 h-8 rounded-full object-cover shrink-0 border border-slate-200" />
                          ) : (
                            <div className="w-8 h-8 rounded-full bg-emerald-100 text-emerald-800 font-bold text-xs flex items-center justify-center shrink-0">
                              {student.first_name?.charAt(0)}{student.last_name?.charAt(0)}
                            </div>
                          )}
                          <div>
                            <p className="font-bold text-slate-900">
                              {student.first_name} {student.last_name}
                            </p>
                            <span className={`text-[10px] font-bold px-1.5 py-0.5 rounded border uppercase inline-block mt-0.5 ${getDepartmentBadge(dept)}`}>
                              {dept}
                            </span>
                          </div>
                        </div>
                      </td>
                      <td className="py-3 px-4 text-center">
                        <span className="font-semibold text-slate-700 tabular-nums">
                          {student.rendered.toFixed(1)}
                          {student.requiredHours ? ` / ${student.requiredHours} hrs` : ' hrs'}
                        </span>
                      </td>
                      <td className="py-3 px-4 text-center">
                        {rating ? (
                          <div className="inline-flex flex-col items-center">
                            <span className="inline-flex items-center gap-1 px-2.5 py-0.5 rounded-full text-[10px] font-bold bg-emerald-50 text-emerald-700 border border-emerald-200 whitespace-nowrap">
                              {Number(rating.overall_average || 0) > 0
                                ? `${Number(rating.overall_average).toFixed(2)} · ${rating.descriptive_rating || 'Rated'}`
                                : 'Rated'}
                            </span>
                            {Number(rating.overall_total || 0) > 0 && (
                              <span className="text-[10px] text-slate-400 mt-0.5">
                                Total: {rating.overall_total} pts{rating.rater_esign_url ? ' · Signed' : ''}
                              </span>
                            )}
                          </div>
                        ) : (
                          <span className="inline-flex items-center px-2.5 py-0.5 rounded-full text-[10px] font-bold bg-amber-50 text-amber-700 border border-amber-200 whitespace-nowrap">
                            Not Rated Yet
                          </span>
                        )}
                      </td>
                      <td className="py-3 px-4 text-center">
                        {hasFeedback ? (
                          <span className="inline-flex items-center px-2 py-0.5 rounded-md text-[10px] font-semibold bg-emerald-50 text-emerald-700 border border-emerald-200">
                            Added
                          </span>
                        ) : (
                          <span className="text-[11px] text-slate-400">None yet</span>
                        )}
                      </td>
                      <td className="py-3 px-4 text-center">
                        <span className="text-slate-500">
                          {rating?.updated_at ? formatDisplayDate(rating.updated_at) : '—'}
                        </span>
                      </td>
                      <td className="py-3 px-4 text-right">
                        <div className="flex items-center justify-end gap-2">
                          <button
                            type="button"
                            onClick={() => openEditorForStudent(student)}
                            className={`px-3 py-1 rounded-lg text-xs font-semibold transition-colors cursor-pointer ${
                              rating
                                ? 'bg-emerald-50 text-emerald-700 border border-emerald-200 hover:bg-emerald-100'
                                : 'bg-emerald-600 hover:bg-emerald-700 text-white shadow-2xs'
                            }`}
                          >
                            {rating ? 'Edit Rating' : 'Rate & Feedback'}
                          </button>

                          {rating && (
                            <>
                              <button
                                type="button"
                                onClick={() => openDocxPreviewForRecord(rating)}
                                style={{ backgroundColor: '#ecfdf5', color: '#047857', borderColor: '#10b981' }}
                                className="px-3 py-1 rounded-lg border text-xs font-semibold transition-all hover:brightness-95 cursor-pointer"
                              >
                                View Docs
                              </button>
                              <button
                                type="button"
                                onClick={() => handleDownloadDocxForRecord(rating)}
                                className="px-2.5 py-1 rounded-lg bg-slate-800 hover:bg-slate-900 text-white text-xs font-semibold shadow-2xs transition-colors cursor-pointer"
                              >
                                Download .docx
                              </button>
                              <button
                                type="button"
                                onClick={() => setRatingToDelete(rating)}
                                className="p-1.5 rounded-lg text-slate-400 hover:text-rose-600 transition-colors cursor-pointer"
                                title="Delete Performance Rating"
                              >
                                <svg className="w-4 h-4" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                                  <path strokeLinecap="round" strokeLinejoin="round" strokeWidth="2" d="M19 7l-.867 12.142A2 2 0 0116.138 21H7.862a2 2 0 01-1.995-1.858L5 7m5 4v6m4-6v6m1-10V4a1 1 0 00-1-1h-4a1 1 0 00-1 1v3M4 7h16" />
                                </svg>
                              </button>
                            </>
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
            {filteredStudents.map((student) => {
              const rating = ratingsMap[student.id];
              const dept = getNormalizedDeptCode(student.department) || 'BSIT';
              const hasFeedback = Boolean(
                rating &&
                  (rating.strengths || rating.needs_improvement || rating.recommendations || rating.comments_suggestions)
              );

              return (
                <div key={student.id} className="rounded-xl border border-slate-200 bg-white p-3.5 shadow-2xs flex flex-col gap-3">
                  <div className="flex items-start justify-between gap-2">
                    <div className="flex items-center gap-2.5 min-w-0">
                      {student.avatar_url ? (
                        <img src={student.avatar_url} alt="" className="w-9 h-9 rounded-full object-cover shrink-0 border border-slate-200" />
                      ) : (
                        <div className="w-9 h-9 rounded-full bg-emerald-100 text-emerald-800 font-bold text-xs flex items-center justify-center shrink-0">
                          {student.first_name?.charAt(0)}{student.last_name?.charAt(0)}
                        </div>
                      )}
                      <div className="min-w-0">
                        <p className="text-xs font-bold text-slate-900 truncate">
                          {student.first_name} {student.last_name}
                        </p>
                        <span className={`text-[10px] font-bold px-1.5 py-0.5 rounded border uppercase inline-block mt-0.5 ${getDepartmentBadge(dept)}`}>
                          {dept}
                        </span>
                      </div>
                    </div>

                    {rating ? (
                      <span className="inline-flex items-center px-2 py-0.5 rounded-full text-[10px] font-bold bg-emerald-50 text-emerald-700 border border-emerald-200 shrink-0">
                        {Number(rating.overall_average || 0) > 0
                          ? `${Number(rating.overall_average).toFixed(2)} · ${rating.descriptive_rating || 'Rated'}`
                          : 'Rated'}
                      </span>
                    ) : (
                      <span className="inline-flex items-center px-2 py-0.5 rounded-full text-[10px] font-bold bg-amber-50 text-amber-700 border border-amber-200 shrink-0">
                        Not Rated Yet
                      </span>
                    )}
                  </div>

                  <div className="grid grid-cols-3 gap-2 py-2 border-y border-slate-100 text-[11px]">
                    <div>
                      <p className="text-slate-400">Hours</p>
                      <p className="font-semibold text-slate-800 tabular-nums">
                        {student.rendered.toFixed(1)}{student.requiredHours ? `/${student.requiredHours}h` : 'h'}
                      </p>
                    </div>
                    <div>
                      <p className="text-slate-400">Feedback</p>
                      <p className="font-semibold text-slate-800">{hasFeedback ? 'Added' : 'None yet'}</p>
                    </div>
                    <div>
                      <p className="text-slate-400">Updated</p>
                      <p className="font-semibold text-slate-800">
                        {rating?.updated_at ? formatDisplayDate(rating.updated_at) : '—'}
                      </p>
                    </div>
                  </div>

                  <div className="flex flex-wrap items-center gap-2">
                    <button
                      type="button"
                      onClick={() => openEditorForStudent(student)}
                      className={`flex-1 py-2 px-3 rounded-lg text-xs font-semibold text-center cursor-pointer ${
                        rating
                          ? 'bg-emerald-50 text-emerald-700 border border-emerald-200'
                          : 'bg-emerald-600 text-white'
                      }`}
                    >
                      {rating ? 'Edit Rating' : 'Rate & Feedback'}
                    </button>
                    {rating && (
                      <>
                        <button
                          type="button"
                          onClick={() => openDocxPreviewForRecord(rating)}
                          style={{ backgroundColor: '#ecfdf5', color: '#047857', borderColor: '#10b981' }}
                          className="flex-1 py-2 px-3 rounded-lg border text-xs font-semibold cursor-pointer"
                        >
                          View Docs
                        </button>
                        <button
                          type="button"
                          onClick={() => handleDownloadDocxForRecord(rating)}
                          className="flex-1 py-2 px-3 rounded-lg bg-slate-800 text-white text-xs font-semibold cursor-pointer"
                        >
                          Download
                        </button>
                        <button
                          type="button"
                          onClick={() => setRatingToDelete(rating)}
                          className="p-2 rounded-lg border border-slate-200 text-slate-400 hover:text-rose-600 cursor-pointer"
                          title="Delete Performance Rating"
                        >
                          <svg className="w-4 h-4" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                            <path strokeLinecap="round" strokeLinejoin="round" strokeWidth="2" d="M19 7l-.867 12.142A2 2 0 0116.138 21H7.862a2 2 0 01-1.995-1.858L5 7m5 4v6m4-6v6m1-10V4a1 1 0 00-1-1h-4a1 1 0 00-1 1v3M4 7h16" />
                          </svg>
                        </button>
                      </>
                    )}
                  </div>
                </div>
              );
            })}
          </div>
          </>
        )}
      </div>

      {/* --- EVALUATION & FEEDBACK FORM MODAL --- */}
      {editingStudent && formState && liveSummary && (
        <div className="fixed inset-0 z-[90] bg-slate-950/50 backdrop-blur-xs flex items-center justify-center p-1.5 sm:p-4 animate-fade-in">
          <form
            onSubmit={handleSaveRating}
            className="bg-slate-50 rounded-xl sm:rounded-2xl shadow-2xl border border-slate-200 w-full max-w-5xl h-[96vh] sm:h-auto sm:max-h-[94vh] flex flex-col overflow-hidden"
          >
            {/* Modal Top Header */}
            <div className="bg-white border-b border-slate-200 px-5 py-3.5 flex flex-col sm:flex-row sm:items-center justify-between gap-3 shrink-0">
              <div className="min-w-0 flex-1">
                <h2 className="text-base font-bold text-slate-900 truncate">
                  OJT Performance Rating &amp; Feedback — {formState.student_name}
                </h2>
                <p className="text-xs text-slate-500 mt-0.5">
                  CPSU Performance Rating Report &amp; Trainee Feedback Form ({liveSummary.answeredCount}/{TOTAL_CRITERIA_COUNT} criteria rated)
                </p>
              </div>
              <div className="flex items-center gap-2 shrink-0">
                <select
                  value={String(editingStudent.id)}
                  onChange={(e) => {
                    const nextStudent = students.find((s) => String(s.id) === e.target.value);
                    if (nextStudent) openEditorForStudent(nextStudent);
                  }}
                  aria-label="Select student"
                  className="px-3 py-1.5 rounded-lg text-xs font-medium border border-slate-200 bg-slate-50 text-slate-800 outline-none focus:border-emerald-500 cursor-pointer max-w-[220px]"
                >
                  {students.map((s) => {
                    const fullName = `${s.first_name || ''} ${s.last_name || ''}`.trim();
                    const dept = getNormalizedDeptCode(s.department) || 'BSIT';
                    return (
                      <option key={s.id} value={String(s.id)}>
                        {fullName} ({dept})
                      </option>
                    );
                  })}
                </select>
                <button
                  type="button"
                  onClick={() => {
                    setEditingStudent(null);
                    setFormState(null);
                  }}
                  className="p-1.5 rounded-lg text-slate-400 hover:text-slate-700 hover:bg-slate-100 cursor-pointer shrink-0"
                  aria-label="Close"
                >
                  <svg className="w-5 h-5" fill="none" stroke="currentColor" strokeWidth="2" viewBox="0 0 24 24">
                    <path strokeLinecap="round" strokeLinejoin="round" d="M6 18L18 6M6 6l12 12" />
                  </svg>
                </button>
              </div>
            </div>

            {/* Scrollable Form Body */}
            <div className="flex-1 overflow-y-auto p-4 sm:p-6 space-y-6 custom-scrollbar">
              {/* 1. Auto-filled Trainee & Company Info */}
              <div className="bg-white rounded-xl border border-slate-200/90 p-5 shadow-2xs">
                <div className="flex items-center justify-between gap-2 mb-3">
                  <h3 className="text-sm font-bold text-slate-900">1. Trainee &amp; Company Information</h3>
                  <span className="text-[10px] font-bold uppercase tracking-wider px-2 py-0.5 rounded-full bg-emerald-50 text-emerald-700 border border-emerald-200">
                    Auto-filled
                  </span>
                </div>
                <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-3 text-xs">
                  <div className="rounded-lg bg-slate-50 border border-slate-100 px-3 py-2">
                    <p className="text-[11px] font-medium text-slate-400">Student&rsquo;s Name</p>
                    <p className="font-semibold text-slate-900 mt-0.5">{formState.student_name}</p>
                  </div>
                  <div className="rounded-lg bg-slate-50 border border-slate-100 px-3 py-2">
                    <p className="text-[11px] font-medium text-slate-400">Course</p>
                    <p className="font-semibold text-slate-900 mt-0.5">{formState.course || '—'}</p>
                  </div>
                  <div className="rounded-lg bg-slate-50 border border-slate-100 px-3 py-2">
                    <p className="text-[11px] font-medium text-slate-400">No. of Hours</p>
                    <p className="font-semibold text-slate-900 mt-0.5">{formState.rendered_hours || '0.0 hrs'}</p>
                  </div>
                  <div className="rounded-lg bg-slate-50 border border-slate-100 px-3 py-2">
                    <p className="text-[11px] font-medium text-slate-400">Training Company / Agency</p>
                    <p className="font-semibold text-slate-900 mt-0.5">{formState.company_name || '—'}</p>
                  </div>
                  <div className="rounded-lg bg-slate-50 border border-slate-100 px-3 py-2 sm:col-span-2">
                    <p className="text-[11px] font-medium text-slate-400">Company / Agency Address</p>
                    <p className="font-semibold text-slate-900 mt-0.5">{formState.company_address || '—'}</p>
                  </div>
                  <div className="rounded-lg bg-slate-50 border border-slate-100 px-3 py-2">
                    <p className="text-[11px] font-medium text-slate-400">Contact Person</p>
                    <p className="font-semibold text-slate-900 mt-0.5">{formState.contact_person || '—'}</p>
                  </div>
                  <div className="rounded-lg bg-slate-50 border border-slate-100 px-3 py-2 sm:col-span-2">
                    <p className="text-[11px] font-medium text-slate-400">Inclusive Date of Training</p>
                    <p className="font-semibold text-slate-900 mt-0.5">
                      {formState.training_from || formState.training_to
                        ? `${formState.training_from || '—'} to ${formState.training_to || '—'}`
                        : '—'}
                    </p>
                  </div>
                </div>
              </div>

              {/* 2. OJT Performance Rating Scale & Criteria */}
              <div className="bg-white rounded-xl border border-slate-200/90 p-5 shadow-2xs space-y-4">
                <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2">
                  <div>
                    <h3 className="text-sm font-bold text-slate-900">2. OJT Performance Rating Criteria</h3>
                    <p className="text-xs text-slate-500 mt-0.5">
                      Select 1 (Poor) through 5 (Excellent), or NA (Not Applicable) for each criterion.
                    </p>
                  </div>
                  <button
                    type="button"
                    onClick={() => setShowScaleGuide((v) => !v)}
                    className="text-xs font-semibold text-emerald-700 hover:underline self-start sm:self-auto cursor-pointer"
                  >
                    {showScaleGuide ? 'Hide Rating Guide' : 'View Rating Scale Guide'}
                  </button>
                </div>

                {showScaleGuide && (
                  <div className="rounded-lg border border-slate-200 overflow-hidden text-xs">
                    <table className="w-full text-left border-collapse">
                      <thead className="bg-slate-50 border-b border-slate-200">
                        <tr>
                          <th className="py-2 px-3 font-semibold text-slate-700 w-16 text-center">Rating</th>
                          <th className="py-2 px-3 font-semibold text-slate-700 w-36">Descriptive Rating</th>
                          <th className="py-2 px-3 font-semibold text-slate-700">Description</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-slate-100">
                        {PERFORMANCE_RATING_SCALE.map((item) => (
                          <tr key={String(item.rating)}>
                            <td className="py-1.5 px-3 text-center font-bold text-slate-800">{item.rating}</td>
                            <td className="py-1.5 px-3 font-medium text-slate-700">
                              {item.descriptive || '—'}
                              {item.equivalent ? <span className="text-[10px] text-slate-400 ml-1">({item.equivalent})</span> : null}
                            </td>
                            <td className="py-1.5 px-3 text-slate-600">{item.description}</td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                )}

                {/* Quick Rating Legend Pills */}
                <div className="flex flex-wrap gap-1.5 text-[11px]">
                  {PERFORMANCE_RATING_SCALE.map((s) => (
                    <span
                      key={String(s.rating)}
                      className="px-2 py-0.5 rounded-md bg-slate-100 text-slate-700 border border-slate-200"
                    >
                      <strong>{s.rating}</strong>: {s.descriptive || s.description}
                    </span>
                  ))}
                </div>

                {/* Criteria Sections */}
                <div className="space-y-4">
                  {PERFORMANCE_CRITERIA_SECTIONS.map((section) => {
                    const secSummary = liveSummary.sections[section.key];
                    return (
                      <div key={section.key} className="rounded-xl border border-slate-200 overflow-hidden">
                        <div className="bg-slate-50 px-4 py-2.5 border-b border-slate-200 flex items-center justify-between gap-2">
                          <span className="text-xs font-bold tracking-wide text-slate-800 uppercase">
                            {section.title}
                          </span>
                          <span className="text-[11px] font-semibold text-emerald-700 bg-emerald-50 border border-emerald-200 px-2.5 py-0.5 rounded-full">
                            {secSummary.count > 0
                              ? `Total: ${secSummary.total} · Avg: ${secSummary.average.toFixed(2)}`
                              : secSummary.naCount > 0
                                ? 'N/A'
                                : 'Not rated yet'}
                          </span>
                        </div>

                        <div className="divide-y divide-slate-100">
                          {section.items.map((item) => {
                            const selected = formState.ratings?.[item.id];
                            return (
                              <div
                                key={item.id}
                                className="px-4 py-2.5 flex flex-col md:flex-row md:items-center justify-between gap-2.5 hover:bg-slate-50/50"
                              >
                                <p className="text-xs text-slate-800 leading-snug flex-1">
                                  <span className="font-semibold text-slate-900 mr-1">{item.number}.</span>
                                  {item.text}
                                </p>
                                <div className="grid grid-cols-6 sm:flex sm:items-center gap-1.5 shrink-0 w-full md:w-auto">
                                  {[1, 2, 3, 4, 5, 'NA'].map((val) => {
                                    const active = selected === val;
                                    return (
                                      <button
                                        key={String(val)}
                                        type="button"
                                        onClick={() => handleSelectCriterion(item.id, val)}
                                        className={`min-w-[34px] h-8 px-2 rounded-lg text-xs font-bold border transition-colors cursor-pointer ${
                                          active
                                            ? val === 'NA'
                                              ? 'bg-slate-700 border-slate-700 text-white'
                                              : 'bg-emerald-600 border-emerald-600 text-white shadow-2xs'
                                            : 'bg-white border-slate-200 text-slate-600 hover:bg-slate-100'
                                        }`}
                                      >
                                        {val}
                                      </button>
                                    );
                                  })}
                                </div>
                              </div>
                            );
                          })}
                        </div>
                      </div>
                    );
                  })}
                </div>

                {/* Live Overall Rating Summary */}
                <div className="rounded-xl bg-emerald-50/70 border border-emerald-200 px-4 py-3 flex flex-wrap items-center justify-between gap-2">
                  <div className="text-xs text-emerald-900">
                    <span className="font-bold uppercase tracking-wide">Over-all Total / Average Rating:</span>
                  </div>
                  <div className="flex items-center gap-2 text-xs font-bold text-emerald-800">
                    {liveSummary.overallCount > 0 ? (
                      <>
                        <span className="px-2.5 py-1 rounded-lg bg-white border border-emerald-200">
                          Total: {liveSummary.overallTotal}
                        </span>
                        <span className="px-2.5 py-1 rounded-lg bg-white border border-emerald-200">
                          Average: {liveSummary.overallAverage.toFixed(2)}
                        </span>
                        {liveSummary.descriptiveRating && (
                          <span className="px-2.5 py-1 rounded-lg bg-emerald-600 text-white">
                            {liveSummary.descriptiveRating}
                          </span>
                        )}
                      </>
                    ) : (
                      <span className="text-emerald-700/80 font-medium">Select criterion ratings above</span>
                    )}
                  </div>
                </div>

                {/* Comments / Suggestions */}
                <div>
                  <label className="block text-xs font-semibold text-slate-700 mb-1">
                    Comments / Suggestions (on Performance Rating Report)
                  </label>
                  <textarea
                    rows={3}
                    value={formState.comments_suggestions}
                    onChange={(e) => setFormState({ ...formState, comments_suggestions: e.target.value })}
                    placeholder="Optional comments or suggestions regarding the student-trainee's performance..."
                    className="w-full px-3 py-2 rounded-lg border border-slate-200 bg-slate-50 text-xs text-slate-900 outline-none focus:border-emerald-500 focus:bg-white resize-y"
                  />
                </div>
              </div>

              {/* 3. Feedback Form (Student Trainees/Interns) */}
              <div className="bg-white rounded-xl border border-slate-200/90 p-5 shadow-2xs space-y-3.5">
                <div>
                  <h3 className="text-sm font-bold text-slate-900">3. Feedback Form (Student Trainees / Interns)</h3>
                  <p className="text-xs text-slate-500 mt-0.5">
                    Included as Page 3 in the exported CPSU .docx packet.
                  </p>
                </div>

                <div>
                  <label className="block text-xs font-bold uppercase tracking-wide text-slate-700 mb-1">
                    Strengths
                  </label>
                  <textarea
                    rows={3}
                    value={formState.strengths}
                    onChange={(e) => setFormState({ ...formState, strengths: e.target.value })}
                    placeholder="Highlight the trainee's key strengths observed during OJT..."
                    className="w-full px-3 py-2 rounded-lg border border-slate-200 bg-slate-50 text-xs text-slate-900 outline-none focus:border-emerald-500 focus:bg-white resize-y"
                  />
                </div>

                <div>
                  <label className="block text-xs font-bold uppercase tracking-wide text-slate-700 mb-1">
                    Needs Improvement
                  </label>
                  <textarea
                    rows={3}
                    value={formState.needs_improvement}
                    onChange={(e) => setFormState({ ...formState, needs_improvement: e.target.value })}
                    placeholder="Identify skills or habits the student trainee can improve..."
                    className="w-full px-3 py-2 rounded-lg border border-slate-200 bg-slate-50 text-xs text-slate-900 outline-none focus:border-emerald-500 focus:bg-white resize-y"
                  />
                </div>

                <div>
                  <label className="block text-xs font-bold uppercase tracking-wide text-slate-700 mb-1">
                    Recommendations
                  </label>
                  <textarea
                    rows={3}
                    value={formState.recommendations}
                    onChange={(e) => setFormState({ ...formState, recommendations: e.target.value })}
                    placeholder="Provide actionable recommendations for the student trainee..."
                    className="w-full px-3 py-2 rounded-lg border border-slate-200 bg-slate-50 text-xs text-slate-900 outline-none focus:border-emerald-500 focus:bg-white resize-y"
                  />
                </div>
              </div>

              {/* 4. Rater Signature & Position */}
              <div className="bg-white rounded-xl border border-slate-200/90 p-5 shadow-2xs space-y-3.5">
                <h3 className="text-sm font-bold text-slate-900">4. Rater Details &amp; Optional E-Signature</h3>
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3.5 text-xs">
                  <div>
                    <label className="block font-semibold text-slate-600 mb-1">Rater Printed Name</label>
                    <input
                      type="text"
                      value={formState.rater_name}
                      onChange={(e) => setFormState({ ...formState, rater_name: e.target.value })}
                      className="w-full px-3 py-2 rounded-lg border border-slate-200 bg-slate-50 text-slate-900 outline-none focus:border-emerald-500 focus:bg-white"
                    />
                  </div>
                  <div>
                    <label className="block font-semibold text-slate-600 mb-1">Position / Designation</label>
                    <input
                      type="text"
                      value={formState.rater_position}
                      onChange={(e) => setFormState({ ...formState, rater_position: e.target.value })}
                      placeholder="e.g. Company Supervisor"
                      className="w-full px-3 py-2 rounded-lg border border-slate-200 bg-slate-50 text-slate-900 outline-none focus:border-emerald-500 focus:bg-white"
                    />
                  </div>
                </div>

                {hasSavedEsign ? (
                  <div className="rounded-lg border border-slate-200 bg-slate-50 p-3 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                    <label className="inline-flex items-center gap-2.5 text-xs text-slate-700 cursor-pointer select-none">
                      <input
                        type="checkbox"
                        checked={attachEsign}
                        onChange={(e) => setAttachEsign(e.target.checked)}
                        className="w-4 h-4 rounded border-slate-300 text-emerald-600 focus:ring-emerald-500 cursor-pointer accent-emerald-600"
                      />
                      <span>
                        <strong className="text-slate-900">Attach my saved e-signature</strong>{' '}
                        <span className="text-slate-500">(optional — uncheck to use printed name only)</span>
                      </span>
                    </label>
                    {attachEsign && (
                      <img
                        src={supervisorProfile.esign_url}
                        alt="Saved supervisor e-signature"
                        className="h-10 object-contain bg-white px-2 py-1 rounded border border-slate-200 self-start sm:self-auto"
                      />
                    )}
                  </div>
                ) : (
                  <div className="rounded-lg border border-slate-200 bg-slate-50 px-3.5 py-2.5 flex flex-col sm:flex-row sm:items-center justify-between gap-2 text-xs text-slate-600">
                    <span>E-signature is optional — the form will display your printed name and position.</span>
                    <button
                      type="button"
                      onClick={() => {
                        setEditingStudent(null);
                        setFormState(null);
                        onNavigate && onNavigate('E-Signature');
                      }}
                      className="font-semibold text-emerald-700 hover:underline self-start sm:self-auto cursor-pointer shrink-0"
                    >
                      + Add E-Signature (Optional)
                    </button>
                  </div>
                )}
              </div>
            </div>

            {/* Sticky Modal Footer */}
            <div className="bg-white border-t border-slate-200 px-5 py-3 flex flex-col sm:flex-row sm:items-center justify-between gap-3 shrink-0">
              <div className="text-xs text-slate-600">
                <span className="font-semibold text-slate-900">
                  {liveSummary.answeredCount}/{TOTAL_CRITERIA_COUNT} criteria rated
                </span>
                {liveSummary.overallCount > 0 && (
                  <span className="ml-2 text-emerald-700 font-semibold">
                    &middot; Avg {liveSummary.overallAverage.toFixed(2)} ({liveSummary.descriptiveRating})
                  </span>
                )}
              </div>

              <div className="grid grid-cols-2 sm:flex sm:items-center sm:justify-end gap-2">
                <button
                  type="button"
                  onClick={() => {
                    setEditingStudent(null);
                    setFormState(null);
                  }}
                  className="px-4 py-2 rounded-lg text-xs font-semibold text-slate-700 bg-slate-100 hover:bg-slate-200 cursor-pointer"
                >
                  Cancel
                </button>
                <button
                  type="button"
                  disabled={isGeneratingDocx}
                  onClick={() => {
                    const draft = buildPayloadFromForm();
                    if (draft) openDocxPreviewForRecord(draft);
                  }}
                  className="px-4 py-2 rounded-lg text-xs font-semibold text-emerald-700 bg-emerald-50 hover:bg-emerald-100 border border-emerald-200 disabled:opacity-50 cursor-pointer"
                >
                  Preview .docx
                </button>
                <button
                  type="submit"
                  disabled={isSaving}
                  className="col-span-2 sm:col-span-1 px-5 py-2 rounded-lg text-xs font-semibold text-white bg-emerald-600 hover:bg-emerald-700 shadow-2xs disabled:opacity-50 cursor-pointer"
                >
                  {isSaving ? 'Saving...' : 'Save Rating & Feedback'}
                </button>
              </div>
            </div>
          </form>
        </div>
      )}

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

      {/* --- DELETE CONFIRMATION MODAL --- */}
      {ratingToDelete && (
        <div className="fixed inset-0 bg-slate-900/50 backdrop-blur-xs z-[115] flex items-center justify-center p-4 animate-fade-in">
          <div className="bg-white rounded-2xl shadow-xl border border-slate-200 w-full max-w-xs p-6 text-center">
            <h3 className="text-base font-bold text-slate-900 mb-1">Delete Performance Rating?</h3>
            <p className="text-xs text-slate-500 mb-5 leading-relaxed">
              This will permanently remove the saved performance rating and feedback for{' '}
              <strong className="text-slate-800">{ratingToDelete.student_name}</strong>.
            </p>
            <div className="flex gap-2">
              <button
                type="button"
                onClick={() => setRatingToDelete(null)}
                className="flex-1 py-2 rounded-xl text-xs font-semibold text-slate-700 bg-slate-100 hover:bg-slate-200 cursor-pointer"
              >
                Cancel
              </button>
              <button
                type="button"
                disabled={isDeleting}
                onClick={handleDeleteRating}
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

export default SupervisorPerformanceRating;
