import { useNavigate } from 'react-router-dom';
import { supabase } from '../../api/supabaseClient';

const Icon = ({ d }) => (
  <svg className="w-[18px] h-[18px] shrink-0" fill="none" stroke="currentColor" strokeWidth="1.7" viewBox="0 0 24 24">
    <path strokeLinecap="round" strokeLinejoin="round" d={d} />
  </svg>
);

const NAV_ITEMS = [
  {
    name: 'Dashboard',
    label: 'Dashboard',
    d: 'M4 5a1 1 0 011-1h4a1 1 0 011 1v5a1 1 0 01-1 1H5a1 1 0 01-1-1V5zM14 5a1 1 0 011-1h4a1 1 0 011 1v2a1 1 0 01-1 1h-4a1 1 0 01-1-1V5zM4 15a1 1 0 011-1h4a1 1 0 011 1v4a1 1 0 01-1 1H5a1 1 0 01-1-1v-4zM14 12a1 1 0 011-1h4a1 1 0 011 1v7a1 1 0 01-1 1h-4a1 1 0 01-1-1v-7z',
  },
  {
    name: 'Students',
    label: 'List of Students',
    d: 'M12 4.354a4 4 0 110 5.292M15 21H3v-1a6 6 0 0112 0v1zm0 0h6v-1a6 6 0 00-9-5.197M13 7a4 4 0 11-8 0 4 4 0 018 0z',
  },
  {
    name: 'Journals',
    label: 'Student Journals',
    d: 'M9 12h6m-6 4h6m2 5H7a2 2 0 01-2-2V5a2 2 0 012-2h5.586a1 1 0 01.707.293l5.414 5.414a1 1 0 01.293.707V19a2 2 0 01-2 2z',
  },
  {
    name: 'Performance Rating',
    label: 'Performance Rating',
    d: 'M11.049 2.927c.3-.921 1.603-.921 1.902 0l1.519 4.674a1 1 0 00.95.69h4.915c.969 0 1.371 1.24.588 1.81l-3.976 2.888a1 1 0 00-.363 1.118l1.518 4.674c.3.922-.755 1.688-1.538 1.118l-3.976-2.888a1 1 0 00-1.176 0l-3.976 2.888c-.783.57-1.838-.197-1.538-1.118l1.518-4.674a1 1 0 00-.363-1.118l-3.976-2.888c-.784-.57-.38-1.81.588-1.81h4.914a1 1 0 00.951-.69l1.519-4.674z',
  },
  {
    name: 'E-Signature',
    label: 'E-Signature',
    d: 'M15.232 5.232l3.536 3.536m-2.036-5.036a2.5 2.5 0 113.536 3.536L6.5 21.036H3v-3.572L16.732 3.732z',
  },
  {
    name: 'Settings',
    label: 'Settings',
    d: 'M10.325 4.317c.426-1.756 2.924-1.756 3.35 0a1.724 1.724 0 002.573 1.066c1.543-.94 3.31.826 2.37 2.37a1.724 1.724 0 001.065 2.572c1.756.426 1.756 2.924 0 3.35a1.724 1.724 0 00-1.066 2.573c.94 1.543-.826 3.31-2.37 2.37a1.724 1.724 0 00-2.572 1.065c-.426 1.756-2.924 1.756-3.35 0a1.724 1.724 0 00-2.573-1.066c-1.543.94-3.31-.826-2.37-2.37a1.724 1.724 0 00-1.065-2.572c-1.756-.426-1.756-2.924 0-3.35a1.724 1.724 0 001.066-2.573c-.94-1.543.826-3.31 2.37-2.37.996.608 2.296.07 2.572-1.065zM15 12a3 3 0 11-6 0 3 3 0 016 0z',
  },
];

function SupervisorSidebar({ onSelectTab, activeTab, isOpen, onClose, profile = {}, companyName = '' }) {
  const navigate = useNavigate();

  const handleLogout = async () => {
    localStorage.removeItem('rememberMe');
    await supabase.auth.signOut();
    navigate('/login');
  };

  const fullName = profile.first_name
    ? `${profile.first_name} ${profile.last_name || ''}`.trim()
    : 'Company Supervisor';
  const initial = (profile.first_name || 'S').charAt(0).toUpperCase();

  return (
    <>
      {isOpen && (
        <div onClick={onClose} className="fixed inset-0 bg-slate-950/50 z-40 md:hidden" />
      )}

      <aside
        className={`fixed md:static inset-y-0 left-0 w-64 md:h-screen z-50 flex flex-col bg-[#14532d] text-green-100 select-none transition-transform duration-200 ${
          isOpen ? 'translate-x-0' : '-translate-x-full md:translate-x-0'
        }`}
      >
        {/* Brand */}
        <div className="h-14 px-4 flex items-center justify-between border-b border-white/10 shrink-0 bg-[#14532d]">
          <div className="flex items-center gap-2 min-w-0">
            <span className="text-[17px] font-bold text-white tracking-tight truncate">
              Intern<span className="text-[#facc15]">Track</span>
            </span>
            <span className="text-[10px] font-bold uppercase tracking-wider px-2 py-0.5 rounded-md bg-white/10 text-green-100 border border-white/20">
              Supervisor
            </span>
          </div>
          <button
            onClick={onClose}
            className="md:hidden p-1.5 rounded-md text-green-200 hover:text-white hover:bg-white/10 cursor-pointer"
            aria-label="Close menu"
          >
            <svg className="w-5 h-5" fill="none" stroke="currentColor" strokeWidth="1.8" viewBox="0 0 24 24">
              <path strokeLinecap="round" strokeLinejoin="round" d="M6 18L18 6M6 6l12 12" />
            </svg>
          </button>
        </div>

        {/* Clean 4-item navigation */}
        <nav className="flex-1 min-h-0 overflow-y-auto px-3 py-3 md:py-5 sidebar-scroll">
          <p className="px-3 mb-2 text-[11px] font-medium uppercase tracking-wider text-green-300/70">
            Menu
          </p>
          <div className="space-y-1">
            {NAV_ITEMS.map((item) => {
              const active = activeTab === item.name;
              return (
                <button
                  key={item.name}
                  onClick={() => {
                    onSelectTab && onSelectTab(item.name);
                    onClose && onClose();
                  }}
                  className={`relative w-full flex items-center gap-3 px-3 py-2 md:py-2.5 rounded-lg text-[13.5px] text-left transition-colors cursor-pointer ${
                    active
                      ? 'bg-white/[0.15] text-white font-semibold shadow-2xs'
                      : 'text-green-100/85 hover:bg-white/[0.08] hover:text-white'
                  }`}
                >
                  {active && <span className="absolute left-0 top-2 bottom-2 w-[3px] rounded-r bg-emerald-300" />}
                  <span className={active ? 'text-emerald-300' : 'text-green-300/75'}>
                    <Icon d={item.d} />
                  </span>
                  <span className="truncate">{item.label}</span>
                </button>
              );
            })}
          </div>
        </nav>

        {/* User profile & clear Log out button */}
        <div className="px-3 pt-2.5 pb-20 md:p-3 border-t border-white/10 shrink-0 space-y-2 bg-[#14532d]">
          <div className="flex items-center gap-2.5 px-2 py-1.5">
            {profile.avatar_url ? (
              <img src={profile.avatar_url} alt="" className="w-9 h-9 rounded-full object-cover shrink-0 border border-white/20" />
            ) : (
              <div className="w-9 h-9 rounded-full bg-green-800 text-white text-xs font-semibold flex items-center justify-center shrink-0 border border-white/15">
                {initial}
              </div>
            )}
            <div className="min-w-0 flex-1">
              <p className="text-[13px] font-medium text-slate-100 truncate">{fullName}</p>
              <p className="text-[11px] text-green-300/75 truncate">
                {companyName || 'Company Supervisor'}
              </p>
            </div>
          </div>

          <button
            onClick={handleLogout}
            className="w-full flex items-center justify-center gap-2 px-3 py-2 rounded-lg text-xs font-medium text-green-100 bg-white/[0.08] hover:bg-white/[0.15] hover:text-white transition-colors cursor-pointer"
          >
            <svg className="w-4 h-4" fill="none" stroke="currentColor" strokeWidth="1.7" viewBox="0 0 24 24">
              <path strokeLinecap="round" strokeLinejoin="round" d="M17 16l4-4m0 0l-4-4m4 4H7m6 4v1a3 3 0 01-3 3H6a3 3 0 01-3-3V7a3 3 0 013-3h4a3 3 0 013 3v1" />
            </svg>
            Log out
          </button>
        </div>
      </aside>

      <style>{`
        .sidebar-scroll::-webkit-scrollbar { width: 4px; }
        .sidebar-scroll::-webkit-scrollbar-thumb { background: rgba(255,255,255,0.1); border-radius: 9999px; }
      `}</style>
    </>
  );
}

export default SupervisorSidebar;
