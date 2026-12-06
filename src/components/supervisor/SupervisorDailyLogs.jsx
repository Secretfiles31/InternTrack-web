import { useState, useEffect, useCallback } from 'react';
import { supabase } from '../../api/supabaseClient';

const parseHours = (str) => {
  if (!str) return 0;
  const h = String(str).match(/(\d+)\s*h/);
  const m = String(str).match(/(\d+)\s*m/);
  return (h ? parseInt(h[1], 10) : 0) + (m ? parseInt(m[1], 10) / 60 : 0);
};

const formatTime12hr = (time24) => {
  if (!time24) return '—';
  const parts = String(time24).split(':');
  if (parts.length < 2) return time24;
  let hour = parseInt(parts[0], 10);
  if (Number.isNaN(hour)) return time24;
  const ampm = hour >= 12 ? 'PM' : 'AM';
  hour = hour % 12 || 12;
  return `${hour}:${parts[1]} ${ampm}`;
};

function SupervisorDailyLogs({ onNavigate, initialInternId = '' }) {
  const [isLoading, setIsLoading] = useState(true);
  const [students, setStudents] = useState([]);
  const [logs, setLogs] = useState([]);
  const [searchQuery, setSearchQuery] = useState('');
  const [selectedIntern, setSelectedIntern] = useState(initialInternId || 'all');
  const [prevInitialInternId, setPrevInitialInternId] = useState(initialInternId);
  const [selectedLog, setSelectedLog] = useState(null);

  if (initialInternId !== prevInitialInternId) {
    setPrevInitialInternId(initialInternId);
    setSelectedIntern(initialInternId || 'all');
  }

  const fetchData = useCallback(async () => {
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
        setStudents([]);
        setLogs([]);
        setIsLoading(false);
        return;
      }

      const { data: stuData } = await supabase
        .from('profiles')
        .select('id, first_name, last_name, username, avatar_url, department, company_status')
        .eq('role', 'student')
        .eq('company_id', supProfile.company_id)
        .order('first_name', { ascending: true });

      const interns = stuData || [];
      setStudents(interns);

      if (interns.length === 0) {
        setLogs([]);
        setIsLoading(false);
        return;
      }

      const studentById = Object.fromEntries(interns.map((s) => [s.id, s]));
      const { data: logsData } = await supabase
        .from('daily_logs')
        .select('*')
        .in('user_id', interns.map((s) => s.id))
        .order('date', { ascending: false })
        .order('created_at', { ascending: false });

      setLogs(
        (logsData || []).map((log) => ({
          ...log,
          student: studentById[log.user_id] || null,
        }))
      );
    } catch (error) {
      console.error('Error loading supervisor daily logs:', error);
    } finally {
      setIsLoading(false);
    }
  }, []);

  useEffect(() => {
    const timer = setTimeout(() => { fetchData(); }, 0);
    return () => clearTimeout(timer);
  }, [fetchData]);

  const filteredLogs = logs.filter((log) => {
    if (selectedIntern !== 'all' && String(log.user_id) !== String(selectedIntern)) return false;
    const q = searchQuery.trim().toLowerCase();
    if (!q) return true;
    const studentName = `${log.student?.first_name || ''} ${log.student?.last_name || ''}`.toLowerCase();
    return (
      studentName.includes(q) ||
      (log.description || '').toLowerCase().includes(q) ||
      (log.learnings || '').toLowerCase().includes(q) ||
      (log.category || '').toLowerCase().includes(q) ||
      (log.date || '').toLowerCase().includes(q)
    );
  });

  const totalFilteredHours = filteredLogs.reduce((sum, l) => sum + parseHours(l.hours), 0);

  return (
    <div className="px-4 md:px-8 py-6 flex flex-col gap-5 animate-fade-in max-w-7xl mx-auto w-full">
      <div className="flex flex-col sm:flex-row sm:items-end justify-between gap-3">
        <div>
          <h2 className="text-xl font-semibold text-slate-900 tracking-tight">Intern Daily Logs</h2>
          <p className="text-sm text-slate-500 mt-0.5">
            Track daily attendance, shift hours, tasks completed, and uploaded photo proofs.
          </p>
        </div>

        <div className="flex items-center gap-2 text-xs">
          {onNavigate && (
            <button
              onClick={() => onNavigate('Dashboard')}
              className="px-3 py-1.5 rounded-lg font-medium text-emerald-700 hover:underline cursor-pointer"
            >
              Back to dashboard
            </button>
          )}
          <button
            onClick={fetchData}
            disabled={isLoading}
            className="px-3 py-1.5 rounded-lg border border-slate-200 bg-white font-semibold text-slate-700 hover:bg-slate-50 disabled:opacity-50 cursor-pointer"
          >
            {isLoading ? 'Refreshing…' : 'Refresh'}
          </button>
        </div>
      </div>

      {/* Filters & Summary */}
      <div className="bg-white rounded-xl border border-slate-200/80 p-3 sm:p-4 shadow-xs flex flex-col sm:flex-row items-center justify-between gap-3">
        <div className="flex flex-col sm:flex-row items-center gap-2.5 w-full sm:flex-1">
          <div className="relative w-full sm:max-w-xs">
            <svg className="w-4 h-4 absolute left-3 top-1/2 -translate-y-1/2 text-slate-400" fill="none" stroke="currentColor" viewBox="0 0 24 24">
              <path strokeLinecap="round" strokeLinejoin="round" strokeWidth="2" d="M21 21l-6-6m2-5a7 7 0 11-14 0 7 7 0 0114 0z" />
            </svg>
            <input
              type="text"
              placeholder="Search by intern, task, category, or date..."
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
              className="w-full pl-9 pr-3 py-1.5 bg-white border border-slate-200 rounded-lg text-xs font-medium text-slate-800 placeholder-slate-400 focus:outline-none focus:ring-2 focus:ring-emerald-500/20 focus:border-emerald-500"
            />
          </div>

          <select
            value={selectedIntern}
            onChange={(e) => setSelectedIntern(e.target.value)}
            className="w-full sm:w-56 px-3 py-1.5 bg-white border border-slate-200 rounded-lg text-xs font-medium text-slate-700 outline-none focus:ring-2 focus:ring-emerald-500/20 focus:border-emerald-500"
          >
            <option value="all">All Interns ({students.length})</option>
            {students.map((s) => (
              <option key={s.id} value={String(s.id)}>
                {s.first_name} {s.last_name}
              </option>
            ))}
          </select>
        </div>

        <div className="flex items-center gap-2 text-xs shrink-0">
          <span className="px-2.5 py-1 rounded-md bg-slate-100 text-slate-700 font-semibold">
            {filteredLogs.length} {filteredLogs.length === 1 ? 'log' : 'logs'}
          </span>
          <span className="px-2.5 py-1 rounded-md bg-emerald-50 text-emerald-700 border border-emerald-200 font-semibold">
            {totalFilteredHours.toFixed(1)} hrs total
          </span>
        </div>
      </div>

      {/* Logs Table */}
      <div className="bg-white rounded-xl border border-slate-200/80 shadow-xs overflow-hidden">
        {isLoading ? (
          <div className="py-20 flex items-center justify-center">
            <div className="w-7 h-7 border-2 border-slate-200 border-t-emerald-600 rounded-full animate-spin" />
          </div>
        ) : filteredLogs.length === 0 ? (
          <div className="p-12 text-center">
            <h3 className="text-sm font-semibold text-slate-800 mb-1">No daily logs found</h3>
            <p className="text-xs text-slate-500 max-w-sm mx-auto">
              {searchQuery || selectedIntern !== 'all'
                ? 'Try clearing your search or intern filter.'
                : 'Daily shift logs submitted by interns assigned to your company will appear here.'}
            </p>
          </div>
        ) : (
          <>
          <div className="hidden md:block overflow-x-auto">
            <table className="w-full text-left border-collapse min-w-max">
              <thead>
                <tr className="bg-slate-50/80 border-b border-slate-200/80">
                  <th className="py-3 px-4 text-[11px] font-semibold text-slate-600 uppercase tracking-wider">Date</th>
                  <th className="py-3 px-4 text-[11px] font-semibold text-slate-600 uppercase tracking-wider">Intern</th>
                  <th className="py-3 px-4 text-[11px] font-semibold text-slate-600 uppercase tracking-wider">Shift</th>
                  <th className="py-3 px-4 text-[11px] font-semibold text-slate-600 uppercase tracking-wider">Hours</th>
                  <th className="py-3 px-4 text-[11px] font-semibold text-slate-600 uppercase tracking-wider">Tasks Completed</th>
                  <th className="py-3 px-4 text-[11px] font-semibold text-slate-600 uppercase tracking-wider text-right">Details</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {filteredLogs.map((log) => (
                  <tr
                    key={log.id}
                    onClick={() => setSelectedLog(log)}
                    className="hover:bg-slate-50/70 transition-colors cursor-pointer"
                  >
                    <td className="py-3 px-4 text-xs font-semibold text-slate-800 whitespace-nowrap">
                      {log.date || '—'}
                    </td>
                    <td className="py-3 px-4">
                      <div className="flex items-center gap-2.5">
                        {log.student?.avatar_url ? (
                          <img src={log.student.avatar_url} alt="" className="w-7 h-7 rounded-full object-cover border border-slate-200 shrink-0" />
                        ) : (
                          <div className="w-7 h-7 rounded-full bg-emerald-100 text-emerald-800 text-[10px] font-bold flex items-center justify-center shrink-0">
                            {log.student?.first_name?.charAt(0)}{log.student?.last_name?.charAt(0)}
                          </div>
                        )}
                        <span className="text-xs font-semibold text-slate-900">
                          {log.student ? `${log.student.first_name} ${log.student.last_name}` : 'Intern'}
                        </span>
                      </div>
                    </td>
                    <td className="py-3 px-4 text-xs text-slate-600 whitespace-nowrap">
                      {formatTime12hr(log.start_shift)} – {formatTime12hr(log.end_shift)}
                    </td>
                    <td className="py-3 px-4">
                      <span className="text-xs font-semibold px-2 py-0.5 rounded bg-emerald-50 text-emerald-700 border border-emerald-200">
                        {log.hours || '0h'}
                      </span>
                    </td>
                    <td className="py-3 px-4 text-xs text-slate-700 max-w-xs truncate">
                      {log.description || '—'}
                    </td>
                    <td className="py-3 px-4 text-right">
                      <button
                        type="button"
                        onClick={(e) => {
                          e.stopPropagation();
                          setSelectedLog(log);
                        }}
                        className="px-2.5 py-1 rounded-md border border-slate-200 bg-white text-xs font-semibold text-slate-700 hover:border-emerald-500 hover:text-emerald-700 cursor-pointer"
                      >
                        View
                      </button>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>

          {/* Mobile Cards */}
          <div className="md:hidden flex flex-col gap-3 p-3">
            {filteredLogs.map((log) => (
              <div
                key={log.id}
                onClick={() => setSelectedLog(log)}
                className="rounded-xl border border-slate-200 bg-white p-3.5 shadow-2xs flex flex-col gap-2 cursor-pointer"
              >
                <div className="flex items-center justify-between gap-2">
                  <div className="flex items-center gap-2.5 min-w-0">
                    {log.student?.avatar_url ? (
                      <img src={log.student.avatar_url} alt="" className="w-8 h-8 rounded-full object-cover border border-slate-200 shrink-0" />
                    ) : (
                      <div className="w-8 h-8 rounded-full bg-emerald-100 text-emerald-800 text-[10px] font-bold flex items-center justify-center shrink-0">
                        {log.student?.first_name?.charAt(0)}{log.student?.last_name?.charAt(0)}
                      </div>
                    )}
                    <div className="min-w-0">
                      <p className="text-xs font-semibold text-slate-900 truncate">
                        {log.student ? `${log.student.first_name} ${log.student.last_name}` : 'Intern'}
                      </p>
                      <p className="text-[11px] text-slate-500">{log.date || '—'}</p>
                    </div>
                  </div>
                  <span className="text-xs font-semibold px-2 py-0.5 rounded bg-emerald-50 text-emerald-700 border border-emerald-200 shrink-0">
                    {log.hours || '0h'}
                  </span>
                </div>
                <p className="text-[11px] text-slate-500">
                  {formatTime12hr(log.start_shift)} – {formatTime12hr(log.end_shift)}
                </p>
                {log.description && (
                  <p className="text-xs text-slate-700 line-clamp-2">{log.description}</p>
                )}
                <div className="pt-1 flex justify-end">
                  <span className="text-xs font-semibold text-emerald-700">Tap to view details &rarr;</span>
                </div>
              </div>
            ))}
          </div>
          </>
        )}
      </div>

      {/* Daily Log Detail Modal */}
      {selectedLog && (
        <div className="fixed inset-0 bg-slate-950/40 backdrop-blur-xs z-50 flex items-center justify-center p-4 animate-fade-in">
          <div className="bg-white rounded-2xl shadow-xl border border-slate-200 w-full max-w-lg overflow-hidden flex flex-col">
            <div className="px-6 py-4 border-b border-slate-100 bg-slate-50 flex items-center justify-between">
              <div>
                <h3 className="text-base font-bold text-slate-900">
                  {selectedLog.student ? `${selectedLog.student.first_name} ${selectedLog.student.last_name}` : 'Daily Shift Log'}
                </h3>
                <p className="text-xs text-slate-500 mt-0.5">
                  {selectedLog.date || 'No date'} &middot; {formatTime12hr(selectedLog.start_shift)} – {formatTime12hr(selectedLog.end_shift)} ({selectedLog.hours || '0h'})
                </p>
              </div>
              <button
                onClick={() => setSelectedLog(null)}
                className="text-slate-400 hover:text-slate-600 p-1 rounded-lg cursor-pointer"
              >
                <svg className="w-5 h-5" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                  <path strokeLinecap="round" strokeLinejoin="round" strokeWidth="2" d="M6 18L18 6M6 6l12 12" />
                </svg>
              </button>
            </div>

            <div className="p-6 flex flex-col gap-4 overflow-y-auto max-h-[75vh] custom-scrollbar text-xs">
              {selectedLog.category && (
                <div>
                  <span className="text-[11px] font-semibold uppercase tracking-wider text-slate-400">Category</span>
                  <p className="mt-1 font-semibold text-slate-800">{selectedLog.category}</p>
                </div>
              )}

              <div>
                <span className="text-[11px] font-semibold uppercase tracking-wider text-slate-400">Tasks & Activities</span>
                <p className="mt-1 text-slate-700 leading-relaxed whitespace-pre-line bg-slate-50 p-3 rounded-xl border border-slate-100">
                  {selectedLog.description || 'No description provided.'}
                </p>
              </div>

              {selectedLog.learnings && (
                <div>
                  <span className="text-[11px] font-semibold uppercase tracking-wider text-slate-400">Learnings</span>
                  <p className="mt-1 text-slate-700 leading-relaxed whitespace-pre-line bg-slate-50 p-3 rounded-xl border border-slate-100">
                    {selectedLog.learnings}
                  </p>
                </div>
              )}

              {selectedLog.proof_url && (
                <div>
                  <span className="text-[11px] font-semibold uppercase tracking-wider text-slate-400 block mb-1.5">Photo Proof</span>
                  <a href={selectedLog.proof_url} target="_blank" rel="noopener noreferrer" className="block">
                    <img
                      src={selectedLog.proof_url}
                      alt="Log proof"
                      className="w-full max-h-64 object-contain rounded-xl border border-slate-200 bg-slate-50"
                    />
                  </a>
                </div>
              )}
            </div>

            <div className="px-6 py-3 border-t border-slate-100 bg-slate-50 flex justify-end">
              <button
                onClick={() => setSelectedLog(null)}
                className="px-4 py-2 rounded-lg text-xs font-semibold text-white bg-emerald-600 hover:bg-emerald-700 cursor-pointer"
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

export default SupervisorDailyLogs;
