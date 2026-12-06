import { useState, useEffect, useCallback } from 'react';
import { supabase } from '../../api/supabaseClient';
import { getDepartmentBadge, getNormalizedDeptCode } from '../../constants/departments';

const parseHours = (str) => {
  if (!str) return 0;
  const h = String(str).match(/(\d+)\s*h/);
  const m = String(str).match(/(\d+)\s*m/);
  return (h ? parseInt(h[1], 10) : 0) + (m ? parseInt(m[1], 10) / 60 : 0);
};

function SupervisorOverview({ onNavigate }) {
  const [isLoading, setIsLoading] = useState(true);
  const [supervisorName, setSupervisorName] = useState('');
  const [company, setCompany] = useState(null);
  const [hasCompany, setHasCompany] = useState(true);

  const [metrics, setMetrics] = useState({
    activeInterns: 0,
    pendingInterns: 0,
    totalHours: 0,
    totalJournals: 0,
  });
  const [internProgress, setInternProgress] = useState([]);
  const [recentJournals, setRecentJournals] = useState([]);

  const fetchOverview = useCallback(async () => {
    setIsLoading(true);
    try {
      const { data: { user } } = await supabase.auth.getUser();
      if (!user) return;

      const { data: supProfile } = await supabase
        .from('profiles')
        .select('first_name, last_name, company_id')
        .eq('id', user.id)
        .single();

      if (supProfile?.first_name) {
        setSupervisorName(`${supProfile.first_name} ${supProfile.last_name || ''}`.trim());
      }

      if (!supProfile?.company_id) {
        setHasCompany(false);
        setIsLoading(false);
        return;
      }

      setHasCompany(true);

      const [{ data: compData }, { data: stuData }] = await Promise.all([
        supabase.from('companies').select('*').eq('id', supProfile.company_id).single(),
        supabase
          .from('profiles')
          .select('id, first_name, last_name, username, department, avatar_url, company_status, created_at')
          .eq('role', 'student')
          .eq('company_id', supProfile.company_id)
          .order('first_name', { ascending: true }),
      ]);

      setCompany(compData || null);

      const students = stuData || [];
      const activeStudents = students.filter((s) => s.company_status === 'active');
      const pendingStudents = students.filter((s) => s.company_status === 'pending');
      const studentIds = students.map((s) => s.id);
      const studentById = Object.fromEntries(students.map((s) => [s.id, s]));

      let logsData = [];
      let journalsData = [];

      if (studentIds.length > 0) {
        const [logsRes, journalsRes] = await Promise.all([
          supabase
            .from('daily_logs')
            .select('user_id, hours')
            .in('user_id', studentIds),
          supabase
            .from('saved_journals')
            .select('id, user_id, week_number, inclusive_dates, file_name, created_at')
            .in('user_id', studentIds)
            .order('created_at', { ascending: false }),
        ]);

        logsData = logsRes.data || [];
        journalsData = journalsRes.data || [];
      }

      const hoursByUser = {};
      let totalHoursAll = 0;
      logsData.forEach((l) => {
        const dec = parseHours(l.hours);
        totalHoursAll += dec;
        hoursByUser[l.user_id] = (hoursByUser[l.user_id] || 0) + dec;
      });

      const journalsCountByUser = {};
      journalsData.forEach((j) => {
        journalsCountByUser[j.user_id] = (journalsCountByUser[j.user_id] || 0) + 1;
      });

      const requiredHours = Number(compData?.required_hours) || 0;
      const progressList = activeStudents.slice(0, 6).map((s) => {
        const rendered = hoursByUser[s.id] || 0;
        const pct = requiredHours > 0 ? Math.min(100, Math.round((rendered / requiredHours) * 100)) : 0;
        return {
          ...s,
          rendered,
          requiredHours,
          pct,
          journalsCount: journalsCountByUser[s.id] || 0,
        };
      });

      setMetrics({
        activeInterns: activeStudents.length,
        pendingInterns: pendingStudents.length,
        totalHours: totalHoursAll,
        totalJournals: journalsData.length,
      });
      setInternProgress(progressList);
      setRecentJournals(
        journalsData.slice(0, 5).map((j) => ({
          ...j,
          student: studentById[j.user_id] || null,
        }))
      );
    } catch (error) {
      console.error('Supervisor Overview Error:', error);
    } finally {
      setIsLoading(false);
    }
  }, []);

  useEffect(() => {
    const timer = setTimeout(() => { fetchOverview(); }, 0);
    return () => clearTimeout(timer);
  }, [fetchOverview]);

  if (isLoading) {
    return (
      <div className="h-full flex items-center justify-center py-24">
        <div className="w-7 h-7 border-2 border-slate-200 border-t-emerald-600 rounded-full animate-spin" />
      </div>
    );
  }

  if (!hasCompany) {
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

  const capacity = Number(company?.capacity) || 0;
  const deptCode = getNormalizedDeptCode(company?.department);

  const summaryCards = [
    {
      label: 'List of Students',
      value: metrics.activeInterns,
      note: capacity > 0
        ? `${metrics.activeInterns} of ${capacity} company slots filled`
        : 'Students currently training with you',
      actionText: 'View students',
      onClick: () => onNavigate && onNavigate('Students'),
      icon: (
        <svg className="w-5 h-5 text-emerald-700" fill="none" stroke="currentColor" strokeWidth="1.9" viewBox="0 0 24 24">
          <path strokeLinecap="round" strokeLinejoin="round" d="M12 4.354a4 4 0 110 5.292M15 21H3v-1a6 6 0 0112 0v1zm0 0h6v-1a6 6 0 00-9-5.197M13 7a4 4 0 11-8 0 4 4 0 018 0z" />
        </svg>
      ),
    },
    {
      label: 'Student Journals',
      value: metrics.totalJournals,
      note: 'Weekly reports ready to read or download',
      actionText: 'Open journals',
      onClick: () => onNavigate && onNavigate('Journals'),
      icon: (
        <svg className="w-5 h-5 text-emerald-700" fill="none" stroke="currentColor" strokeWidth="1.9" viewBox="0 0 24 24">
          <path strokeLinecap="round" strokeLinejoin="round" d="M9 12h6m-6 4h6m2 5H7a2 2 0 01-2-2V5a2 2 0 012-2h5.586a1 1 0 01.707.293l5.414 5.414a1 1 0 01.293.707V19a2 2 0 01-2 2z" />
        </svg>
      ),
    },
    {
      label: 'Total OJT Hours',
      value: `${metrics.totalHours.toFixed(1)} hrs`,
      note: company?.required_hours
        ? `Goal: ${company.required_hours} hours per student`
        : 'Combined hours logged by students',
      actionText: 'Check progress',
      onClick: () => onNavigate && onNavigate('Students'),
      icon: (
        <svg className="w-5 h-5 text-emerald-700" fill="none" stroke="currentColor" strokeWidth="1.9" viewBox="0 0 24 24">
          <path strokeLinecap="round" strokeLinejoin="round" d="M12 8v4l3 3m6-3a9 9 0 11-18 0 9 9 0 0118 0z" />
        </svg>
      ),
    },
  ];

  return (
    <div className="px-4 md:px-8 py-6 flex flex-col gap-6 animate-fade-in max-w-6xl mx-auto w-full">
      {/* Greeting & Quick Buttons */}
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
        <div>
          <h2 className="text-xl sm:text-2xl font-semibold text-slate-900 tracking-tight">
            {supervisorName ? `Hello, ${supervisorName}!` : 'Welcome back!'}
          </h2>
          <p className="text-sm text-slate-500 mt-1">
            Here is a simple overview of your students and their weekly journals at{' '}
            <span className="font-medium text-slate-800">{company?.name || 'your company'}</span>.
          </p>
        </div>

        <div className="flex items-center gap-2.5 flex-wrap">
          <button
            onClick={() => onNavigate && onNavigate('Students')}
            className="px-4 py-2 rounded-lg text-xs font-semibold text-slate-700 bg-white border border-slate-200 hover:bg-slate-50 shadow-xs transition-colors cursor-pointer"
          >
            List of Students
          </button>
          <button
            onClick={() => onNavigate && onNavigate('Journals')}
            className="px-4 py-2 rounded-lg text-xs font-semibold text-white bg-emerald-600 hover:bg-emerald-700 shadow-xs transition-colors cursor-pointer"
          >
            Student Journals
          </button>
        </div>
      </div>

      {/* Host Company Banner */}
      {company && (
        <div className="bg-white rounded-xl border border-slate-200/80 p-4 sm:p-5 shadow-xs flex flex-col sm:flex-row sm:items-center justify-between gap-4">
          <div className="flex items-center gap-3.5 min-w-0">
            {company.logo_url ? (
              <img src={company.logo_url} alt="" className="w-12 h-12 rounded-xl object-cover border border-slate-200 shrink-0" />
            ) : (
              <div className="w-12 h-12 rounded-xl bg-emerald-50 text-emerald-800 font-bold text-base flex items-center justify-center border border-emerald-200 shrink-0">
                {company.name?.charAt(0) || 'C'}
              </div>
            )}
            <div className="min-w-0">
              <div className="flex items-center gap-2 flex-wrap">
                <h3 className="text-sm font-bold text-slate-900 truncate">{company.name}</h3>
                {deptCode && (
                  <span className={`text-[10px] font-bold px-2 py-0.5 rounded border uppercase tracking-wider ${getDepartmentBadge(deptCode)}`}>
                    {deptCode}
                  </span>
                )}
              </div>
              <p className="text-xs text-slate-500 truncate mt-0.5">{company.address || 'Partner Company'}</p>
            </div>
          </div>

          <div className="flex items-center gap-3 text-xs shrink-0 flex-wrap">
            <div className="px-3 py-1.5 rounded-lg bg-slate-50 border border-slate-200/80">
              <span className="text-slate-500">Required Hours: </span>
              <span className="font-semibold text-slate-900">{company.required_hours || 0} hrs</span>
            </div>
            <div className="px-3 py-1.5 rounded-lg bg-emerald-50 border border-emerald-200">
              <span className="text-emerald-700">Assigned: </span>
              <span className="font-semibold text-emerald-900">
                {metrics.activeInterns}{capacity > 0 ? ` / ${capacity}` : ''} students
              </span>
            </div>
          </div>
        </div>
      )}

      {/* 3 Clear Summary Cards */}
      <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
        {summaryCards.map((card) => (
          <button
            key={card.label}
            type="button"
            onClick={card.onClick}
            className="bg-white rounded-xl border border-slate-200/80 p-5 shadow-xs text-left flex flex-col justify-between hover:border-emerald-300 hover:shadow-sm transition-all cursor-pointer group"
          >
            <div className="flex items-center justify-between gap-2 w-full">
              <span className="text-xs font-semibold text-slate-600">{card.label}</span>
              <div className="w-9 h-9 rounded-lg bg-emerald-50 border border-emerald-100 flex items-center justify-center shrink-0">
                {card.icon}
              </div>
            </div>
            <div className="my-3">
              <span className="text-2xl sm:text-3xl font-bold tracking-tight text-slate-900 tabular-nums">
                {card.value}
              </span>
            </div>
            <div className="flex items-center justify-between gap-2 w-full">
              <p className="text-xs text-slate-500">{card.note}</p>
              <span className="text-xs font-semibold text-emerald-700 group-hover:translate-x-0.5 transition-transform shrink-0">
                {card.actionText} &rarr;
              </span>
            </div>
          </button>
        ))}
      </div>

      {/* 2 Main Panels: Student Journals & List of Students */}
      <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
        {/* 1. Recent Student Journals */}
        <div className="bg-white rounded-xl border border-slate-200/80 p-5 shadow-xs flex flex-col">
          <div className="flex items-center justify-between mb-4">
            <div>
              <h3 className="text-sm font-semibold text-slate-900">Recent Student Journals</h3>
              <p className="text-xs text-slate-500 mt-0.5">Click a journal to read or download it</p>
            </div>
            <button
              onClick={() => onNavigate && onNavigate('Journals')}
              className="text-xs font-semibold text-emerald-700 hover:text-emerald-800 cursor-pointer shrink-0"
            >
              View all &rarr;
            </button>
          </div>

          <div className="flex flex-col gap-2.5 flex-1">
            {recentJournals.length === 0 ? (
              <div className="py-12 text-center text-slate-400">
                <p className="text-sm font-medium text-slate-600">No student journals yet</p>
                <p className="text-xs text-slate-400 mt-1">
                  Weekly reports submitted by your students will appear here.
                </p>
              </div>
            ) : (
              recentJournals.map((report) => {
                const studentName = report.student
                  ? `${report.student.first_name || ''} ${report.student.last_name || ''}`.trim()
                  : 'Student';

                return (
                  <button
                    key={report.id}
                    type="button"
                    onClick={() => onNavigate && onNavigate('Journals', { search: studentName })}
                    className="w-full p-3 rounded-lg border border-slate-100 bg-slate-50/70 hover:bg-emerald-50/60 hover:border-emerald-200 transition-colors flex items-center justify-between gap-3 text-left cursor-pointer"
                  >
                    <div className="flex items-center gap-3 min-w-0">
                      <div className="w-9 h-9 rounded-lg bg-emerald-50 text-emerald-700 border border-emerald-200 flex items-center justify-center shrink-0">
                        <svg className="w-4 h-4" fill="none" stroke="currentColor" strokeWidth="2" viewBox="0 0 24 24">
                          <path strokeLinecap="round" strokeLinejoin="round" d="M9 12h6m-6 4h6m2 5H7a2 2 0 01-2-2V5a2 2 0 012-2h5.586a1 1 0 01.707.293l5.414 5.414a1 1 0 01.293.707V19a2 2 0 01-2 2z" />
                        </svg>
                      </div>
                      <div className="min-w-0">
                        <p className="text-xs font-semibold text-slate-900 truncate">{studentName}</p>
                        <p className="text-[11px] text-slate-500 truncate mt-0.5">
                          {report.inclusive_dates ||
                            (report.file_name ? report.file_name.replace(/\.json$/i, '.docx') : 'Weekly Journal')}
                        </p>
                      </div>
                    </div>

                    <span className="text-[11px] font-semibold px-2.5 py-1 rounded-md bg-white text-emerald-700 border border-emerald-200 shrink-0">
                      Week {report.week_number}
                    </span>
                  </button>
                );
              })
            )}
          </div>
        </div>

        {/* 2. List of Students Progress */}
        <div className="bg-white rounded-xl border border-slate-200/80 p-5 shadow-xs flex flex-col">
          <div className="flex items-center justify-between mb-4">
            <div>
              <h3 className="text-sm font-semibold text-slate-900">Your Students</h3>
              <p className="text-xs text-slate-500 mt-0.5">OJT hours and journal count per student</p>
            </div>
            <button
              onClick={() => onNavigate && onNavigate('Students')}
              className="text-xs font-semibold text-emerald-700 hover:text-emerald-800 cursor-pointer shrink-0"
            >
              See all &rarr;
            </button>
          </div>

          <div className="flex flex-col gap-2.5 flex-1">
            {internProgress.length === 0 ? (
              <div className="py-12 text-center text-slate-400">
                <p className="text-sm font-medium text-slate-600">No students assigned yet</p>
                <p className="text-xs text-slate-400 mt-1">
                  Assigned students at {company?.name || 'your company'} will appear here.
                </p>
              </div>
            ) : (
              internProgress.map((student) => {
                const fullName = `${student.first_name || ''} ${student.last_name || ''}`.trim();
                return (
                  <button
                    key={student.id}
                    type="button"
                    onClick={() => onNavigate && onNavigate('Journals', { search: fullName })}
                    className="w-full p-3 rounded-lg border border-slate-100 bg-slate-50/70 hover:bg-emerald-50/50 hover:border-emerald-200 transition-colors text-left cursor-pointer"
                  >
                    <div className="flex items-center justify-between gap-2 mb-2">
                      <div className="flex items-center gap-2.5 min-w-0">
                        {student.avatar_url ? (
                          <img src={student.avatar_url} alt="" className="w-8 h-8 rounded-full object-cover border border-slate-200 shrink-0" />
                        ) : (
                          <div className="w-8 h-8 rounded-full bg-emerald-100 text-emerald-800 text-[11px] font-bold flex items-center justify-center shrink-0">
                            {student.first_name?.charAt(0)}{student.last_name?.charAt(0)}
                          </div>
                        )}
                        <div className="min-w-0">
                          <span className="block text-xs font-semibold text-slate-900 truncate">
                            {fullName || 'Student'}
                          </span>
                          <span className="block text-[11px] text-slate-500">
                            {student.journalsCount} {student.journalsCount === 1 ? 'journal' : 'journals'} submitted
                          </span>
                        </div>
                      </div>
                      <span className="text-[11px] font-semibold text-slate-700 tabular-nums shrink-0">
                        {student.rendered.toFixed(1)}{student.requiredHours ? ` / ${student.requiredHours} hrs` : ' hrs'}
                      </span>
                    </div>
                    <div className="w-full h-1.5 bg-slate-200 rounded-full overflow-hidden">
                      <div
                        className="h-full bg-emerald-600 rounded-full transition-all duration-500"
                        style={{ width: `${student.pct}%` }}
                      />
                    </div>
                  </button>
                );
              })
            )}
          </div>
        </div>
      </div>
    </div>
  );
}

export default SupervisorOverview;
