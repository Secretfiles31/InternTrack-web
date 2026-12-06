import { useState, useEffect } from 'react';
import { useNavigate, useSearchParams } from 'react-router-dom';
import { supabase } from '../../api/supabaseClient';
import SupervisorSidebar from './SupervisorSidebar';
import SupervisorOverview from './SupervisorOverview';
import SupervisorInterns from './SupervisorInterns';
import SupervisorESignature from './SupervisorESignature';
import SupervisorPerformanceRating from './SupervisorPerformanceRating';
import SupervisorSettings from './SupervisorSettings';
import StudentReportsView from '../shared/StudentReportsView';

const PAGE_TITLES = {
  Dashboard: 'Dashboard',
  Students: 'List of Students',
  Journals: 'Student Journals',
  'Performance Rating': 'Performance Rating',
  'E-Signature': 'E-Signature',
  Settings: 'Settings',
};

const resolveTab = (tab) => {
  if (tab === 'Company Interns' || tab === 'Students') return 'Students';
  if (tab === 'Student Report' || tab === 'Journals') return 'Journals';
  if (tab === 'Performance Rating' || tab === 'performance-rating' || tab === 'rating') return 'Performance Rating';
  if (tab === 'E-Signature' || tab === 'esign' || tab === 'esig') return 'E-Signature';
  if (tab === 'Settings') return 'Settings';
  return 'Dashboard';
};

function SupervisorDash() {
  const navigate = useNavigate();
  const [searchParams, setSearchParams] = useSearchParams();
  const activeTab = resolveTab(searchParams.get('tab'));

  const [isMobileOpen, setIsMobileOpen] = useState(false);
  const [reportSearch, setReportSearch] = useState('');

  const handleNavigate = (tab, opts = {}) => {
    const resolved = resolveTab(tab);
    if (resolved === 'Journals') {
      setReportSearch(opts.search || '');
    } else if (reportSearch) {
      setReportSearch('');
    }
    setSearchParams(resolved === 'Dashboard' ? {} : { tab: resolved });
  };

  const [authLoading, setAuthLoading] = useState(true);
  const [profile, setProfile] = useState({
    first_name: '',
    last_name: '',
    department: '',
    role: '',
    company_id: null,
    avatar_url: '',
  });
  const [company, setCompany] = useState(null);

  useEffect(() => {
    document.documentElement.classList.remove('dark');
  }, []);

  useEffect(() => {
    const SIZES = { small: '14px', normal: '16px', large: '18px' };
    const apply = () => {
      const size = localStorage.getItem('supervisorTextSize') || localStorage.getItem('adminTextSize') || 'normal';
      document.documentElement.style.fontSize = SIZES[size] || SIZES.normal;
    };
    apply();
    window.addEventListener('textSizeChange', apply);
    return () => {
      window.removeEventListener('textSizeChange', apply);
      document.documentElement.style.fontSize = '';
    };
  }, []);

  useEffect(() => {
    const checkAuthAndFetchProfile = async () => {
      const { data: { session } } = await supabase.auth.getSession();
      if (!session) {
        navigate('/login', { replace: true });
        return;
      }

      const { data } = await supabase
        .from('profiles')
        .select('first_name, last_name, department, role, company_id, avatar_url')
        .eq('id', session.user.id)
        .single();

      const role = (data?.role || '').trim().toLowerCase();
      if (role === 'admin') {
        navigate('/admin-dashboard', { replace: true });
        return;
      }
      if (role === 'coordinator') {
        navigate('/coordinator-dashboard', { replace: true });
        return;
      }
      if (role !== 'supervisor') {
        navigate('/dashboard', { replace: true });
        return;
      }

      if (data) {
        setProfile(data);
        if (data.company_id) {
          const { data: compData } = await supabase
            .from('companies')
            .select('*')
            .eq('id', data.company_id)
            .single();
          setCompany(compData || null);
        }
      }
      setAuthLoading(false);
    };

    checkAuthAndFetchProfile();
  }, [navigate]);

  const today = new Date().toLocaleDateString(undefined, {
    weekday: 'long',
    month: 'long',
    day: 'numeric',
    year: 'numeric',
  });

  return (
    <div className="w-full md:w-screen h-dvh md:h-screen overflow-hidden flex font-sans bg-slate-50 text-slate-900">
      <SupervisorSidebar
        activeTab={activeTab}
        onSelectTab={(tabName) => {
          handleNavigate(tabName);
          setIsMobileOpen(false);
        }}
        isOpen={isMobileOpen}
        onClose={() => setIsMobileOpen(false)}
        profile={profile}
        companyName={company?.name || ''}
      />

      <div className="flex-1 h-dvh md:h-screen flex flex-col overflow-hidden relative min-w-0">
        <header className="h-14 px-4 md:px-8 border-b border-slate-200 bg-white shrink-0 flex items-center justify-between z-30">
          <div className="flex items-center gap-3 min-w-0">
            <button
              onClick={() => setIsMobileOpen(!isMobileOpen)}
              className="md:hidden p-1.5 rounded-md text-slate-500 hover:text-slate-800 hover:bg-slate-100 cursor-pointer"
              aria-label="Toggle menu"
            >
              <svg className="w-5 h-5" fill="none" stroke="currentColor" strokeWidth="1.8" viewBox="0 0 24 24">
                <path strokeLinecap="round" strokeLinejoin="round" d="M4 6h16M4 12h16M4 18h16" />
              </svg>
            </button>
            <h1 className="text-[15px] font-semibold text-slate-900 truncate">
              {PAGE_TITLES[activeTab] || 'Dashboard'}
            </h1>
            {company?.name && (
              <span className="hidden sm:inline-flex items-center px-2 py-0.5 rounded-md text-[11px] font-semibold bg-emerald-50 text-emerald-700 border border-emerald-200 truncate max-w-[220px]">
                {company.name}
              </span>
            )}
          </div>

          <div className="flex items-center gap-4 shrink-0">
            <span className="hidden lg:inline text-xs text-slate-500">{today}</span>
            <button
              onClick={() => handleNavigate('Settings')}
              className="flex items-center gap-2 rounded-md px-1.5 py-1 hover:bg-slate-100 transition-colors cursor-pointer"
            >
              {profile.avatar_url ? (
                <img src={profile.avatar_url} alt="" className="w-7 h-7 rounded-full object-cover" />
              ) : (
                <div className="w-7 h-7 rounded-full bg-slate-200 text-slate-700 text-xs font-semibold flex items-center justify-center">
                  {(profile.first_name || 'S').charAt(0)}
                </div>
              )}
              <span className="hidden sm:inline text-[13px] font-medium text-slate-700">
                {profile.first_name ? `${profile.first_name} ${profile.last_name || ''}` : 'Company Supervisor'}
              </span>
            </button>
          </div>
        </header>

        <main className="flex-1 overflow-y-auto custom-scrollbar relative bg-slate-50">
          {authLoading && (
            <div className="absolute inset-0 z-50 flex items-center justify-center bg-white/80">
              <div className="w-7 h-7 border-2 border-slate-200 border-t-emerald-600 rounded-full animate-spin" />
            </div>
          )}

          <div className="h-full w-full">
            {activeTab === 'Dashboard' && <SupervisorOverview onNavigate={handleNavigate} />}
            {activeTab === 'Students' && <SupervisorInterns onNavigate={handleNavigate} />}
            {activeTab === 'Journals' && (
              <StudentReportsView onNavigate={handleNavigate} initialSearch={reportSearch} mode="supervisor" />
            )}
            {activeTab === 'Performance Rating' && <SupervisorPerformanceRating onNavigate={handleNavigate} />}
            {activeTab === 'E-Signature' && <SupervisorESignature onNavigate={handleNavigate} />}
            {activeTab === 'Settings' && <SupervisorSettings onNavigate={handleNavigate} />}
          </div>
        </main>
      </div>

      <style>{`
        .custom-scrollbar::-webkit-scrollbar { width: 8px; height: 8px; }
        .custom-scrollbar::-webkit-scrollbar-track { background: transparent; }
        .custom-scrollbar::-webkit-scrollbar-thumb { background-color: rgba(100,116,139,0.25); border-radius: 9999px; }
        .custom-scrollbar::-webkit-scrollbar-thumb:hover { background-color: rgba(100,116,139,0.45); }
        .animate-fade-in { animation: fadeIn 0.15s ease-out; }
        .hide-scrollbar::-webkit-scrollbar { display: none; }
        @keyframes fadeIn { from { opacity: 0; } to { opacity: 1; } }
      `}</style>
    </div>
  );
}

export default SupervisorDash;
