import { useState, useEffect, useCallback } from 'react';
import { supabase } from '../../api/supabaseClient';
import { getDepartmentBadge, getNormalizedDeptCode } from '../../constants/departments';

const parseHours = (str) => {
  if (!str) return 0;
  const h = String(str).match(/(\d+)\s*h/);
  const m = String(str).match(/(\d+)\s*m/);
  return (h ? parseInt(h[1], 10) : 0) + (m ? parseInt(m[1], 10) / 60 : 0);
};

function SupervisorInterns({ onNavigate }) {
  const [isLoading, setIsLoading] = useState(true);
  const [company, setCompany] = useState(null);
  const [interns, setInterns] = useState([]);
  const [searchQuery, setSearchQuery] = useState('');
  const [filterStatus, setFilterStatus] = useState('all'); // all | active | pending
  const [viewMode, setViewMode] = useState('grid');
  const [selectedIntern, setSelectedIntern] = useState(null);

  const fetchInterns = useCallback(async () => {
    setIsLoading(true);
    try {
      const { data: { user } } = await supabase.auth.getUser();
      if (!user) return;

      const { data: supProfile } = await supabase
        .from('profiles')
        .select('company_id')
        .eq('id', user.id)
        .single();

      if (!supProfile?.company_id) {
        setCompany(null);
        setInterns([]);
        setIsLoading(false);
        return;
      }

      const [{ data: compData }, { data: stuData }] = await Promise.all([
        supabase.from('companies').select('*').eq('id', supProfile.company_id).single(),
        supabase
          .from('profiles')
          .select('id, first_name, last_name, username, avatar_url, department, company_status, created_at')
          .eq('role', 'student')
          .eq('company_id', supProfile.company_id)
          .order('first_name', { ascending: true }),
      ]);

      setCompany(compData || null);
      const students = stuData || [];

      if (students.length === 0) {
        setInterns([]);
        setIsLoading(false);
        return;
      }

      const studentIds = students.map((s) => s.id);
      const [{ data: logsData }, { data: reportsData }] = await Promise.all([
        supabase.from('daily_logs').select('user_id, hours').in('user_id', studentIds),
        supabase.from('saved_journals').select('user_id').in('user_id', studentIds),
      ]);

      const hoursMap = {};
      (logsData || []).forEach((l) => {
        hoursMap[l.user_id] = (hoursMap[l.user_id] || 0) + parseHours(l.hours);
      });

      const reportsCountMap = {};
      (reportsData || []).forEach((r) => {
        reportsCountMap[r.user_id] = (reportsCountMap[r.user_id] || 0) + 1;
      });

      const requiredHours = Number(compData?.required_hours) || 0;
      setInterns(
        students.map((s) => {
          const rendered = hoursMap[s.id] || 0;
          const pct = requiredHours > 0 ? Math.min(100, Math.round((rendered / requiredHours) * 100)) : 0;
          return {
            ...s,
            rendered,
            requiredHours,
            pct,
            reportsCount: reportsCountMap[s.id] || 0,
          };
        })
      );
    } catch (error) {
      console.error('Error loading supervisor interns:', error);
    } finally {
      setIsLoading(false);
    }
  }, []);

  useEffect(() => {
    const timer = setTimeout(() => { fetchInterns(); }, 0);
    return () => clearTimeout(timer);
  }, [fetchInterns]);

  const pendingCount = interns.filter((s) => s.company_status === 'pending').length;
  const activeCount = interns.filter((s) => s.company_status === 'active').length;

  const filtered = interns.filter((s) => {
    const q = searchQuery.trim().toLowerCase();
    const matchesSearch =
      !q ||
      `${s.first_name || ''} ${s.last_name || ''}`.toLowerCase().includes(q) ||
      (s.username || '').toLowerCase().includes(q);
    if (!matchesSearch) return false;
    if (filterStatus === 'active') return s.company_status === 'active';
    if (filterStatus === 'pending') return s.company_status === 'pending';
    return true;
  });

  const openStudentJournals = (student) => {
    if (!onNavigate) return;
    const fullName = `${student.first_name || ''} ${student.last_name || ''}`.trim();
    onNavigate('Journals', { search: fullName });
  };

  return (
    <div className="px-4 md:px-8 py-6 flex flex-col gap-6 animate-fade-in max-w-6xl mx-auto w-full">
      <div className="flex flex-col sm:flex-row sm:items-end justify-between gap-3">
        <div>
          <h2 className="text-xl font-semibold text-slate-900 tracking-tight">List of Students</h2>
          <p className="text-sm text-slate-500 mt-0.5">
            {company
              ? <>Students assigned to <span className="font-medium text-slate-800">{company.name}</span>. View details or open their weekly journals.</>
              : 'No partner company is linked to your supervisor account yet.'}
          </p>
        </div>

        <div className="flex items-center p-1 bg-white border border-slate-200 rounded-lg shadow-xs self-start sm:self-auto">
          <button
            onClick={() => setViewMode('grid')}
            className={`p-1.5 rounded-md transition-colors cursor-pointer ${viewMode === 'grid' ? 'bg-slate-100 text-slate-900' : 'text-slate-400 hover:text-slate-700'}`}
            title="Card view"
          >
            <svg className="w-4 h-4" fill="none" stroke="currentColor" strokeWidth="1.8" viewBox="0 0 24 24">
              <path strokeLinecap="round" strokeLinejoin="round" d="M4 6a2 2 0 012-2h2a2 2 0 012 2v2a2 2 0 01-2 2H6a2 2 0 01-2-2V6zM14 6a2 2 0 012-2h2a2 2 0 012 2v2a2 2 0 01-2 2h-2a2 2 0 01-2-2V6zM4 16a2 2 0 012-2h2a2 2 0 012 2v2a2 2 0 01-2 2H6a2 2 0 01-2-2v-2zM14 16a2 2 0 012-2h2a2 2 0 012 2v2a2 2 0 01-2 2h-2a2 2 0 01-2-2v-2z" />
            </svg>
          </button>
          <button
            onClick={() => setViewMode('table')}
            className={`p-1.5 rounded-md transition-colors cursor-pointer ${viewMode === 'table' ? 'bg-slate-100 text-slate-900' : 'text-slate-400 hover:text-slate-700'}`}
            title="Table view"
          >
            <svg className="w-4 h-4" fill="none" stroke="currentColor" strokeWidth="1.8" viewBox="0 0 24 24">
              <path strokeLinecap="round" strokeLinejoin="round" d="M4 6h16M4 10h16M4 14h16M4 18h16" />
            </svg>
          </button>
        </div>
      </div>

      {/* Search & Status Filter */}
      <div className="bg-white rounded-xl border border-slate-200/80 p-3 sm:p-4 shadow-xs flex flex-col sm:flex-row items-center justify-between gap-3">
        <div className="relative w-full sm:max-w-sm">
          <svg className="w-4 h-4 absolute left-3 top-1/2 -translate-y-1/2 text-slate-400" fill="none" stroke="currentColor" viewBox="0 0 24 24">
            <path strokeLinecap="round" strokeLinejoin="round" strokeWidth="2" d="M21 21l-6-6m2-5a7 7 0 11-14 0 7 7 0 0114 0z" />
          </svg>
          <input
            type="text"
            placeholder="Search student by name..."
            value={searchQuery}
            onChange={(e) => setSearchQuery(e.target.value)}
            className="w-full pl-9 pr-3 py-2 bg-white border border-slate-200 rounded-lg text-xs font-medium text-slate-800 placeholder-slate-400 focus:outline-none focus:ring-2 focus:ring-emerald-500/20 focus:border-emerald-500"
          />
        </div>

        {pendingCount > 0 ? (
          <div className="flex items-center gap-1 p-1 bg-slate-100 rounded-lg text-xs font-medium">
            {[
              { key: 'all', label: `All (${interns.length})` },
              { key: 'active', label: `Active (${activeCount})` },
              { key: 'pending', label: `Pending (${pendingCount})` },
            ].map((opt) => (
              <button
                key={opt.key}
                onClick={() => setFilterStatus(opt.key)}
                className={`px-3 py-1 rounded-md transition-colors cursor-pointer ${
                  filterStatus === opt.key ? 'bg-white text-slate-900 shadow-xs font-semibold' : 'text-slate-600 hover:text-slate-900'
                }`}
              >
                {opt.label}
              </button>
            ))}
          </div>
        ) : (
          <span className="text-xs font-semibold text-slate-500 px-2">
            {filtered.length} {filtered.length === 1 ? 'student' : 'students'}
          </span>
        )}
      </div>

      {/* Main List */}
      {isLoading ? (
        <div className="py-24 flex items-center justify-center">
          <div className="w-7 h-7 border-2 border-slate-200 border-t-emerald-600 rounded-full animate-spin" />
        </div>
      ) : filtered.length === 0 ? (
        <div className="bg-white rounded-xl border border-slate-200/80 p-12 text-center shadow-xs">
          <h3 className="text-sm font-semibold text-slate-800 mb-1">No students found</h3>
          <p className="text-xs text-slate-500 max-w-sm mx-auto">
            {searchQuery
              ? `No students match "${searchQuery}".`
              : company
                ? `There are currently no students assigned to ${company.name}.`
                : 'No partner company is linked to your account yet.'}
          </p>
        </div>
      ) : viewMode === 'grid' ? (
        <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-4">
          {filtered.map((student) => {
            const dept = getNormalizedDeptCode(student.department) || 'BSIT';
            const isPending = student.company_status === 'pending';

            return (
              <div
                key={student.id}
                className="bg-white rounded-xl border border-slate-200/80 p-5 shadow-xs flex flex-col justify-between hover:border-emerald-200 transition-colors"
              >
                <div>
                  <div className="flex items-center justify-between mb-4">
                    {isPending ? (
                      <span className="text-[10px] font-bold uppercase tracking-wider px-2 py-0.5 rounded-md bg-amber-50 text-amber-700 border border-amber-200">
                        Pending
                      </span>
                    ) : (
                      <span className="text-[10px] font-bold uppercase tracking-wider px-2 py-0.5 rounded-md bg-emerald-50 text-emerald-700 border border-emerald-200">
                        Active
                      </span>
                    )}
                    <span className={`text-[10px] font-bold uppercase tracking-wider px-2 py-0.5 rounded-md border ${getDepartmentBadge(dept)}`}>
                      {dept}
                    </span>
                  </div>

                  <div className="flex items-center gap-3.5 mb-4">
                    {student.avatar_url ? (
                      <img src={student.avatar_url} alt="" className="w-11 h-11 rounded-full object-cover border border-slate-200 shrink-0" />
                    ) : (
                      <div className="w-11 h-11 rounded-full bg-emerald-50 text-emerald-800 font-bold text-sm flex items-center justify-center border border-emerald-200 shrink-0">
                        {student.first_name?.charAt(0)}{student.last_name?.charAt(0)}
                      </div>
                    )}
                    <div className="min-w-0">
                      <h4 className="text-sm font-semibold text-slate-900 truncate">
                        {student.first_name} {student.last_name}
                      </h4>
                      <p className="text-xs text-slate-500 truncate">
                        {student.reportsCount} {student.reportsCount === 1 ? 'journal submitted' : 'journals submitted'}
                      </p>
                    </div>
                  </div>

                  <div className="py-2.5 px-3 bg-slate-50 rounded-lg border border-slate-100 mb-4 flex flex-col gap-1.5 text-xs">
                    <div className="flex justify-between items-center">
                      <span className="text-slate-500 font-medium">Hours Completed</span>
                      <span className="font-semibold text-slate-800 tabular-nums">
                        {student.rendered.toFixed(1)}{student.requiredHours ? ` / ${student.requiredHours} hrs (${student.pct}%)` : ' hrs'}
                      </span>
                    </div>
                    <div className="w-full h-1.5 bg-slate-200 rounded-full overflow-hidden">
                      <div className="h-full bg-emerald-600 rounded-full" style={{ width: `${student.pct}%` }} />
                    </div>
                  </div>
                </div>

                <div className="flex items-center gap-2">
                  <button
                    onClick={() => setSelectedIntern(student)}
                    className="flex-1 py-2 px-3 rounded-lg text-xs font-semibold text-slate-700 bg-white border border-slate-200 hover:bg-slate-50 shadow-xs transition-colors cursor-pointer"
                  >
                    Details
                  </button>
                  {onNavigate && (
                    <button
                      onClick={() => openStudentJournals(student)}
                      className="flex-1 py-2 px-3 rounded-lg text-xs font-semibold text-white bg-emerald-600 hover:bg-emerald-700 shadow-xs transition-colors cursor-pointer"
                    >
                      Journals ({student.reportsCount})
                    </button>
                  )}
                </div>
              </div>
            );
          })}
        </div>
      ) : (
        <div className="bg-white rounded-xl border border-slate-200/80 shadow-xs overflow-hidden">
          <div className="overflow-x-auto">
            <table className="w-full text-left border-collapse min-w-max">
              <thead>
                <tr className="bg-slate-50/80 border-b border-slate-200/80">
                  <th className="py-3 px-4 text-[11px] font-semibold text-slate-600 uppercase tracking-wider">Student</th>
                  <th className="py-3 px-4 text-[11px] font-semibold text-slate-600 uppercase tracking-wider">Course</th>
                  <th className="py-3 px-4 text-[11px] font-semibold text-slate-600 uppercase tracking-wider">Hours Completed</th>
                  <th className="py-3 px-4 text-[11px] font-semibold text-slate-600 uppercase tracking-wider">Journals</th>
                  <th className="py-3 px-4 text-[11px] font-semibold text-slate-600 uppercase tracking-wider">Status</th>
                  <th className="py-3 px-4 text-[11px] font-semibold text-slate-600 uppercase tracking-wider text-right">Actions</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {filtered.map((student) => {
                  const dept = getNormalizedDeptCode(student.department) || 'BSIT';
                  const isPending = student.company_status === 'pending';
                  return (
                    <tr key={student.id} className="hover:bg-slate-50/60 transition-colors">
                      <td className="py-3 px-4">
                        <div className="flex items-center gap-3">
                          {student.avatar_url ? (
                            <img src={student.avatar_url} alt="" className="w-8 h-8 rounded-full object-cover border border-slate-200 shrink-0" />
                          ) : (
                            <div className="w-8 h-8 rounded-full bg-slate-200 text-slate-700 text-xs font-bold flex items-center justify-center shrink-0">
                              {student.first_name?.charAt(0)}{student.last_name?.charAt(0)}
                            </div>
                          )}
                          <div>
                            <p className="text-xs font-semibold text-slate-900">{student.first_name} {student.last_name}</p>
                            {student.username && (
                              <p className="text-[11px] text-slate-400">@{student.username}</p>
                            )}
                          </div>
                        </div>
                      </td>
                      <td className="py-3 px-4">
                        <span className={`text-[10px] font-bold px-2 py-0.5 rounded border uppercase tracking-wider ${getDepartmentBadge(dept)}`}>
                          {dept}
                        </span>
                      </td>
                      <td className="py-3 px-4 text-xs font-semibold text-slate-700 tabular-nums">
                        {student.rendered.toFixed(1)}{student.requiredHours ? ` / ${student.requiredHours} hrs` : ' hrs'}
                      </td>
                      <td className="py-3 px-4 text-xs text-slate-600">
                        {student.reportsCount} {student.reportsCount === 1 ? 'journal' : 'journals'}
                      </td>
                      <td className="py-3 px-4">
                        {isPending ? (
                          <span className="text-[10px] font-semibold px-2 py-0.5 rounded-full bg-amber-50 text-amber-800 border border-amber-200">
                            Pending
                          </span>
                        ) : (
                          <span className="text-[10px] font-semibold px-2 py-0.5 rounded-full bg-emerald-50 text-emerald-800 border border-emerald-200">
                            Active
                          </span>
                        )}
                      </td>
                      <td className="py-3 px-4 text-right">
                        <div className="flex items-center justify-end gap-2">
                          <button
                            onClick={() => setSelectedIntern(student)}
                            className="px-2.5 py-1 text-xs font-semibold text-slate-700 bg-white border border-slate-200 rounded-md hover:bg-slate-50 cursor-pointer"
                          >
                            Details
                          </button>
                          {onNavigate && (
                            <button
                              onClick={() => openStudentJournals(student)}
                              className="px-2.5 py-1 text-xs font-semibold text-white bg-emerald-600 hover:bg-emerald-700 rounded-md cursor-pointer"
                            >
                              Journals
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
        </div>
      )}

      {/* Student Details Modal */}
      {selectedIntern && (
        <div className="fixed inset-0 bg-slate-950/40 backdrop-blur-xs z-50 flex items-center justify-center p-4 animate-fade-in">
          <div className="bg-white rounded-xl shadow-xl border border-slate-200 w-full max-w-sm overflow-hidden flex flex-col">
            <div className="px-5 py-3.5 border-b border-slate-200 flex items-center justify-between bg-slate-50">
              <h3 className="text-sm font-semibold text-slate-900">Student Details</h3>
              <button
                onClick={() => setSelectedIntern(null)}
                className="text-slate-400 hover:text-slate-600 p-1 rounded-md cursor-pointer"
              >
                <svg className="w-4 h-4" fill="none" stroke="currentColor" strokeWidth="2" viewBox="0 0 24 24">
                  <path strokeLinecap="round" strokeLinejoin="round" d="M6 18L18 6M6 6l12 12" />
                </svg>
              </button>
            </div>

            <div className="p-6 flex flex-col items-center text-center">
              {selectedIntern.avatar_url ? (
                <img src={selectedIntern.avatar_url} alt="" className="w-20 h-20 rounded-full object-cover border-2 border-slate-200 mb-3" />
              ) : (
                <div className="w-20 h-20 rounded-full bg-slate-100 text-slate-700 font-bold text-xl flex items-center justify-center border-2 border-slate-200 mb-3">
                  {selectedIntern.first_name?.charAt(0)}{selectedIntern.last_name?.charAt(0)}
                </div>
              )}

              <h4 className="text-base font-semibold text-slate-900">
                {selectedIntern.first_name} {selectedIntern.last_name}
              </h4>
              {selectedIntern.username && (
                <p className="text-xs text-slate-500 mt-0.5">@{selectedIntern.username}</p>
              )}

              <div className="mt-3">
                <span className={`text-[10px] font-bold px-2 py-0.5 rounded border uppercase tracking-wider ${getDepartmentBadge(selectedIntern.department)}`}>
                  {getNormalizedDeptCode(selectedIntern.department) || 'BSIT'} Program
                </span>
              </div>

              <div className="w-full mt-6 flex flex-col divide-y divide-slate-100 border-t border-b border-slate-100 text-xs text-left">
                <div className="py-2.5 flex justify-between items-center">
                  <span className="text-slate-500">Company</span>
                  <span className="font-semibold text-slate-800">{company?.name || 'Assigned'}</span>
                </div>
                <div className="py-2.5 flex justify-between items-center">
                  <span className="text-slate-500">Hours Completed</span>
                  <span className="font-semibold text-slate-800">
                    {selectedIntern.rendered.toFixed(1)}{selectedIntern.requiredHours ? ` / ${selectedIntern.requiredHours} hrs (${selectedIntern.pct}%)` : ' hrs'}
                  </span>
                </div>
                <div className="py-2.5 flex justify-between items-center">
                  <span className="text-slate-500">Student Journals</span>
                  <span className="font-semibold text-slate-800">
                    {selectedIntern.reportsCount} submitted
                  </span>
                </div>
              </div>
            </div>

            <div className="px-5 py-3 border-t border-slate-200 bg-slate-50 flex gap-2">
              {onNavigate && (
                <button
                  onClick={() => {
                    const targetStudent = selectedIntern;
                    setSelectedIntern(null);
                    openStudentJournals(targetStudent);
                  }}
                  className="flex-1 py-2 rounded-lg text-xs font-semibold text-white bg-emerald-600 hover:bg-emerald-700 cursor-pointer"
                >
                  Open Student Journals
                </button>
              )}
              <button
                onClick={() => setSelectedIntern(null)}
                className="flex-1 py-2 rounded-lg text-xs font-semibold text-slate-700 bg-white border border-slate-200 hover:bg-slate-100 cursor-pointer"
              >
                Close
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}

export default SupervisorInterns;
