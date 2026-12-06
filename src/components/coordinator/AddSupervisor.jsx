import { useState, useEffect, useRef, useCallback } from 'react';
import { supabase } from '../../api/supabaseClient';
import {
  normalizeAccountEmail,
  signUpAccount,
  syncEditedUserCredentials,
} from '../../utils/authHelpers';
import {
  DEPARTMENT_OPTIONS,
  getDepartmentBadge,
  getNormalizedDeptCode,
  matchesDepartment,
} from '../../constants/departments';
import { validateImageFile } from '../../utils/fileValidation';

function AddSupervisor({ onNavigate, initialCompanyId = '' }) {
  const [coordDepartment, setCoordDepartment] = useState('');
  const [supervisors, setSupervisors] = useState([]);
  const [companies, setCompanies] = useState([]);
  const [isLoading, setIsLoading] = useState(true);
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [viewMode, setViewMode] = useState('grid'); // 'grid' | 'table'

  const [isModalOpen, setIsModalOpen] = useState(false);
  const [modalMode, setModalMode] = useState('add'); // 'add' | 'edit'
  const [activeSupervisorId, setActiveSupervisorId] = useState(null);
  const [isDeleteModalOpen, setIsDeleteModalOpen] = useState(false);
  const [supervisorToDelete, setSupervisorToDelete] = useState(null);

  const [searchQuery, setSearchQuery] = useState('');
  const [filterCompany, setFilterCompany] = useState('all');
  const [showModalPassword, setShowModalPassword] = useState(false);
  const [copiedCreds, setCopiedCreds] = useState(false);
  const [feedback, setFeedback] = useState({ show: false, type: '', message: '', credentials: null });

  const fileInputRef = useRef(null);
  const [isUploading, setIsUploading] = useState(false);

  const [formData, setFormData] = useState({
    first_name: '',
    last_name: '',
    username: '',
    company_id: '',
    department: 'BSIT',
    password: '',
    confirm_password: '',
    avatar_url: '',
  });

  const fetchData = useCallback(async () => {
    setIsLoading(true);
    try {
      const { data: { user } } = await supabase.auth.getUser();
      if (!user) return;

      const { data: coordProfile } = await supabase
        .from('profiles')
        .select('department')
        .eq('id', user.id)
        .single();

      const dept = getNormalizedDeptCode(coordProfile?.department);
      setCoordDepartment(dept);

      const [compRes, supRes] = await Promise.all([
        supabase
          .from('companies')
          .select('id, name, department, address')
          .order('name', { ascending: true }),
        supabase
          .from('profiles')
          .select('id, first_name, last_name, username, department, role, company_id, avatar_url, created_at')
          .eq('role', 'supervisor')
          .order('created_at', { ascending: false }),
      ]);

      const allCompanies = compRes.data || [];
      const companyMap = Object.fromEntries(allCompanies.map((c) => [String(c.id), c]));

      // Filter to company supervisors (exclude any un-migrated coordinators without a company if outside this department)
      const scopedSupervisors = (supRes.data || []).filter((sup) => {
        if (!sup.company_id) return false;
        if (!dept) return true;
        const comp = companyMap[String(sup.company_id)];
        return matchesDepartment(sup.department, dept) || (comp && matchesDepartment(comp.department, dept));
      });

      setCompanies(allCompanies);
      setSupervisors(scopedSupervisors);
    } catch (error) {
      console.error('Error fetching supervisors:', error);
    } finally {
      setIsLoading(false);
    }
  }, []);

  useEffect(() => {
    const timer = setTimeout(() => { fetchData(); }, 0);
    return () => clearTimeout(timer);
  }, [fetchData]);

  // Pre-open Add Supervisor modal when jumped from a specific company card
  const [handledInitialCompany, setHandledInitialCompany] = useState('');
  useEffect(() => {
    if (!initialCompanyId || String(initialCompanyId) === String(handledInitialCompany) || isLoading) return;
    const timer = setTimeout(() => {
      const targetComp = companies.find((c) => String(c.id) === String(initialCompanyId));
      setHandledInitialCompany(String(initialCompanyId));
      setModalMode('add');
      setActiveSupervisorId(null);
      setShowModalPassword(false);
      setFormData({
        first_name: '',
        last_name: '',
        username: '',
        company_id: String(initialCompanyId),
        department: coordDepartment || getNormalizedDeptCode(targetComp?.department) || 'BSIT',
        password: '',
        confirm_password: '',
        avatar_url: '',
      });
      setIsModalOpen(true);
    }, 0);
    return () => clearTimeout(timer);
  }, [initialCompanyId, handledInitialCompany, isLoading, companies, coordDepartment]);

  const deptCompanies = coordDepartment
    ? companies.filter((c) => !c.department || matchesDepartment(c.department, coordDepartment))
    : companies;
  const otherCompanies = coordDepartment
    ? companies.filter((c) => c.department && !matchesDepartment(c.department, coordDepartment))
    : [];

  const getCompanyById = (id) => companies.find((c) => String(c.id) === String(id));

  const closeFeedbackModal = () => {
    setCopiedCreds(false);
    setFeedback({ show: false, type: '', message: '', credentials: null });
  };

  const handleFormChange = (e) => {
    const { name, value } = e.target;
    if (name === 'company_id') {
      const selectedComp = getCompanyById(value);
      const compDept = getNormalizedDeptCode(selectedComp?.department);
      setFormData((prev) => ({
        ...prev,
        company_id: value,
        department: coordDepartment || compDept || prev.department || 'BSIT',
      }));
      return;
    }
    setFormData((prev) => ({ ...prev, [name]: value }));
  };

  const handlePhotoUpload = async (event) => {
    try {
      const file = event.target.files[0];
      if (!file) return;
      const check = validateImageFile(file);
      if (!check.valid) {
        setFeedback({ show: true, type: 'error', message: check.error, credentials: null });
        return;
      }
      setIsUploading(true);
      const { data: { user } } = await supabase.auth.getUser();
      const ext = file.name.split('.').pop();
      const fileName = `${user?.id || 'coord'}/sup-${Date.now()}-${Math.random().toString(36).slice(2)}.${ext}`;
      const { error: uploadError } = await supabase.storage.from('avatars').upload(fileName, file, { upsert: true });
      if (uploadError) throw uploadError;
      const { data: { publicUrl } } = supabase.storage.from('avatars').getPublicUrl(fileName);
      setFormData((prev) => ({ ...prev, avatar_url: publicUrl }));
    } catch (error) {
      setFeedback({ show: true, type: 'error', message: 'Error uploading image: ' + error.message, credentials: null });
    } finally {
      setIsUploading(false);
    }
  };

  const openModal = (mode, sup = null) => {
    setModalMode(mode);
    setShowModalPassword(false);
    if (sup) {
      setFormData({
        first_name: sup.first_name || '',
        last_name: sup.last_name || '',
        username: sup.username || '',
        company_id: sup.company_id ? String(sup.company_id) : '',
        department: coordDepartment || getNormalizedDeptCode(sup.department) || 'BSIT',
        password: '',
        confirm_password: '',
        avatar_url: sup.avatar_url || '',
      });
      setActiveSupervisorId(sup.id);
    } else {
      const defaultCompanyId =
        filterCompany !== 'all'
          ? filterCompany
          : deptCompanies.length === 1
            ? String(deptCompanies[0].id)
            : '';
      const defaultComp = getCompanyById(defaultCompanyId);
      setFormData({
        first_name: '',
        last_name: '',
        username: '',
        company_id: defaultCompanyId,
        department: coordDepartment || getNormalizedDeptCode(defaultComp?.department) || 'BSIT',
        password: '',
        confirm_password: '',
        avatar_url: '',
      });
      setActiveSupervisorId(null);
    }
    setIsModalOpen(true);
  };

  const closeModal = () => {
    setIsModalOpen(false);
    setActiveSupervisorId(null);
  };

  const handleSubmit = async (e) => {
    e.preventDefault();

    if (!formData.company_id) {
      setFeedback({
        show: true,
        type: 'error',
        message: 'Please select a partner company for this supervisor.',
        credentials: null,
      });
      return;
    }

    if (formData.password || formData.confirm_password) {
      if (formData.password.length < 6) {
        setFeedback({ show: true, type: 'error', message: 'Password must be at least 6 characters long.', credentials: null });
        return;
      }
      if (formData.password !== formData.confirm_password) {
        setFeedback({ show: true, type: 'error', message: 'Passwords do not match!', credentials: null });
        return;
      }
    }

    setIsSubmitting(true);
    try {
      const selectedComp = getCompanyById(formData.company_id);
      const resolvedDept =
        coordDepartment ||
        getNormalizedDeptCode(formData.department) ||
        getNormalizedDeptCode(selectedComp?.department) ||
        'BSIT';

      const authEmail = normalizeAccountEmail(formData.username, 'supervisor.com');
      if (!authEmail) throw new Error('Username or email is required.');

      const payload = {
        first_name: formData.first_name.trim(),
        last_name: formData.last_name.trim(),
        username: authEmail,
        department: resolvedDept,
        role: 'supervisor',
        company_id: Number(formData.company_id),
        company_status: 'active',
        avatar_url: formData.avatar_url || '',
      };

      if (modalMode === 'add') {
        if (!formData.password) throw new Error('Password is required for new supervisors.');

        const { user: authUser, needsConfirmation } = await signUpAccount({
          email: authEmail,
          password: formData.password,
          metadata: {
            first_name: payload.first_name,
            last_name: payload.last_name,
            username: authEmail,
            department: resolvedDept,
            role: 'supervisor',
          },
        });

        const { error: profileError } = await supabase.from('profiles').upsert([{ id: authUser.id, ...payload }]);
        if (profileError) throw profileError;

        setFeedback({
          show: true,
          type: 'success',
          message: needsConfirmation
            ? `Supervisor created for ${selectedComp?.name || 'partner company'}, but email confirmation is required on your server. Run supabase_setup.sql in Supabase SQL Editor before they log in.`
            : `Supervisor registered for ${selectedComp?.name || 'partner company'}! Save or copy their login credentials now.`,
          credentials: { username: authEmail, password: formData.password },
        });
      } else {
        await syncEditedUserCredentials({
          targetUserId: activeSupervisorId,
          defaultDomain: 'supervisor.com',
          nextUsername: authEmail,
          newPassword: formData.password,
          credentialsRpc: 'coordinator_update_supervisor_credentials',
          passwordRpc: 'coordinator_update_supervisor_password',
        });

        const { error: updateError } = await supabase.from('profiles').update(payload).eq('id', activeSupervisorId);
        if (updateError) throw updateError;

        setFeedback({
          show: true,
          type: 'success',
          message: formData.password
            ? 'Supervisor updated and password reset! Save or copy the new password below.'
            : 'Supervisor updated successfully!',
          credentials: formData.password ? { username: authEmail, password: formData.password } : null,
        });
      }

      await fetchData();
      closeModal();
    } catch (error) {
      let errorMsg = error.message;
      if (errorMsg.includes('User already registered')) {
        errorMsg = 'This username is already taken. Please choose another.';
      }
      setFeedback({ show: true, type: 'error', message: errorMsg, credentials: null });
    } finally {
      setIsSubmitting(false);
    }
  };

  const handleDeleteConfirm = async () => {
    if (!supervisorToDelete) return;
    setIsSubmitting(true);
    try {
      const { error: rpcError } = await supabase.rpc('coordinator_delete_supervisor', {
        target_user_id: supervisorToDelete.id,
      });
      if (rpcError) {
        if (rpcError.message?.includes('Could not find the function') || rpcError.code === '42883' || rpcError.code === 'PGRST202') {
          throw new Error('Please run the updated supabase_setup.sql script in Supabase SQL Editor to delete supervisors.');
        }
        throw rpcError;
      }

      await supabase.from('profiles').delete().eq('id', supervisorToDelete.id);

      setSupervisors((prev) => prev.filter((s) => s.id !== supervisorToDelete.id));
      setIsDeleteModalOpen(false);
      setSupervisorToDelete(null);
      setFeedback({ show: true, type: 'success', message: 'Supervisor removed from directory.', credentials: null });
    } catch (error) {
      setFeedback({ show: true, type: 'error', message: 'Failed to delete supervisor: ' + error.message, credentials: null });
      setIsDeleteModalOpen(false);
    } finally {
      setIsSubmitting(false);
    }
  };

  const filteredSupervisors = supervisors.filter((sup) => {
    const comp = getCompanyById(sup.company_id);
    const q = searchQuery.toLowerCase();
    const matchesSearch =
      !q ||
      `${sup.first_name || ''} ${sup.last_name || ''}`.toLowerCase().includes(q) ||
      (sup.username || '').toLowerCase().includes(q) ||
      (comp?.name || '').toLowerCase().includes(q);

    if (!matchesSearch) return false;
    if (filterCompany !== 'all' && String(sup.company_id) !== String(filterCompany)) return false;
    return true;
  });

  const companiesWithoutSupervisor = deptCompanies.filter(
    (c) => !supervisors.some((s) => String(s.company_id) === String(c.id))
  );

  return (
    <div className="px-4 md:px-8 py-6 flex flex-col gap-6 animate-fade-in max-w-7xl mx-auto w-full">
      {/* Top Header */}
      <div className="flex flex-col sm:flex-row sm:items-end justify-between gap-3">
        <div>
          <h2 className="text-xl font-semibold text-slate-900 tracking-tight">Company Supervisors</h2>
          <p className="text-sm text-slate-500 mt-0.5">
            Register and assign company supervisors (<code className="text-xs font-mono text-emerald-700">supervisor</code> role) to partner companies
            {coordDepartment ? <> in <span className="font-medium text-slate-800">{coordDepartment}</span></> : null}.
          </p>
        </div>

        <div className="flex items-center gap-2">
          <div className="flex items-center p-1 bg-white border border-slate-200 rounded-lg shadow-xs">
            <button
              onClick={() => setViewMode('grid')}
              className={`p-1.5 rounded-md transition-colors ${viewMode === 'grid' ? 'bg-slate-100 text-slate-900' : 'text-slate-400 hover:text-slate-700'}`}
              title="Card grid view"
              aria-label="Card grid view"
            >
              <svg className="w-4 h-4" fill="none" stroke="currentColor" strokeWidth="1.8" viewBox="0 0 24 24">
                <path strokeLinecap="round" strokeLinejoin="round" d="M4 6a2 2 0 012-2h2a2 2 0 012 2v2a2 2 0 01-2 2H6a2 2 0 01-2-2V6zM14 6a2 2 0 012-2h2a2 2 0 012 2v2a2 2 0 01-2 2h-2a2 2 0 01-2-2V6zM4 16a2 2 0 012-2h2a2 2 0 012 2v2a2 2 0 01-2 2H6a2 2 0 01-2-2v-2zM14 16a2 2 0 012-2h2a2 2 0 012 2v2a2 2 0 01-2 2h-2a2 2 0 01-2-2v-2z" />
              </svg>
            </button>
            <button
              onClick={() => setViewMode('table')}
              className={`p-1.5 rounded-md transition-colors ${viewMode === 'table' ? 'bg-slate-100 text-slate-900' : 'text-slate-400 hover:text-slate-700'}`}
              title="Table view"
              aria-label="Table view"
            >
              <svg className="w-4 h-4" fill="none" stroke="currentColor" strokeWidth="1.8" viewBox="0 0 24 24">
                <path strokeLinecap="round" strokeLinejoin="round" d="M4 6h16M4 10h16M4 14h16M4 18h16" />
              </svg>
            </button>
          </div>

          <button
            onClick={() => openModal('add')}
            className="flex items-center gap-1.5 bg-emerald-600 hover:bg-emerald-700 text-white px-3.5 py-2 rounded-lg font-semibold text-xs shadow-xs transition-colors cursor-pointer shrink-0"
          >
            <svg className="w-3.5 h-3.5" fill="none" stroke="currentColor" viewBox="0 0 24 24">
              <path strokeLinecap="round" strokeLinejoin="round" strokeWidth="2.5" d="M12 4v16m8-8H4" />
            </svg>
            <span>Add Supervisor</span>
          </button>
        </div>
      </div>

      {/* Helpful alert if there are companies missing a supervisor */}
      {!isLoading && companiesWithoutSupervisor.length > 0 && (
        <div className="p-4 rounded-xl border border-amber-200 bg-amber-50/70 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
          <div className="flex items-start gap-3">
            <svg className="w-5 h-5 text-amber-600 shrink-0 mt-0.5" fill="none" stroke="currentColor" viewBox="0 0 24 24">
              <path strokeLinecap="round" strokeLinejoin="round" strokeWidth="2" d="M13 16h-1v-4h-1m1-4h.01M21 12a9 9 0 11-18 0 9 9 0 0118 0z" />
            </svg>
            <div className="text-xs text-amber-900">
              <p className="font-semibold">
                {companiesWithoutSupervisor.length} partner {companiesWithoutSupervisor.length === 1 ? 'company still needs' : 'companies still need'} a supervisor
              </p>
              <p className="text-amber-800 mt-0.5">
                {companiesWithoutSupervisor.slice(0, 3).map((c) => c.name).join(', ')}
                {companiesWithoutSupervisor.length > 3 ? ` +${companiesWithoutSupervisor.length - 3} more` : ''}
              </p>
            </div>
          </div>
          <button
            onClick={() => {
              setModalMode('add');
              setActiveSupervisorId(null);
              setShowModalPassword(false);
              const first = companiesWithoutSupervisor[0];
              setFormData({
                first_name: '',
                last_name: '',
                username: '',
                company_id: String(first.id),
                department: coordDepartment || getNormalizedDeptCode(first.department) || 'BSIT',
                password: '',
                confirm_password: '',
                avatar_url: '',
              });
              setIsModalOpen(true);
            }}
            className="px-3 py-1.5 rounded-lg text-xs font-semibold text-amber-950 bg-white border border-amber-300 hover:bg-amber-100 transition-colors cursor-pointer shrink-0"
          >
            Assign for {companiesWithoutSupervisor[0].name}
          </button>
        </div>
      )}

      {/* Search & Filter Bar */}
      <div className="bg-white rounded-xl border border-slate-200/80 p-3 sm:p-4 shadow-xs flex flex-col sm:flex-row items-center justify-between gap-3">
        <div className="relative w-full sm:max-w-xs">
          <svg className="w-4 h-4 absolute left-3 top-1/2 -translate-y-1/2 text-slate-400" fill="none" stroke="currentColor" viewBox="0 0 24 24">
            <path strokeLinecap="round" strokeLinejoin="round" strokeWidth="2" d="M21 21l-6-6m2-5a7 7 0 11-14 0 7 7 0 0114 0z" />
          </svg>
          <input
            type="text"
            placeholder="Search by supervisor name, username, or company..."
            value={searchQuery}
            onChange={(e) => setSearchQuery(e.target.value)}
            className="w-full pl-9 pr-3 py-1.5 bg-white border border-slate-200 rounded-lg text-xs font-medium text-slate-800 placeholder-slate-400 focus:outline-none focus:ring-2 focus:ring-emerald-500/20 focus:border-emerald-500"
          />
        </div>

        <div className="flex items-center gap-2 w-full sm:w-auto justify-end">
          <select
            value={filterCompany}
            onChange={(e) => setFilterCompany(e.target.value)}
            className="px-3 py-1.5 rounded-lg text-xs font-medium border border-slate-200 bg-white text-slate-700 outline-none focus:ring-2 focus:ring-emerald-500/20 focus:border-emerald-500"
          >
            <option value="all">All Partner Companies ({supervisors.length})</option>
            {deptCompanies.map((c) => (
              <option key={c.id} value={String(c.id)}>
                {c.name}
              </option>
            ))}
          </select>
        </div>
      </div>

      {/* Main List */}
      {isLoading ? (
        <div className="py-24 flex items-center justify-center">
          <div className="w-7 h-7 border-2 border-slate-200 border-t-emerald-600 rounded-full animate-spin" />
        </div>
      ) : filteredSupervisors.length === 0 ? (
        <div className="bg-white rounded-xl border border-slate-200/80 p-12 text-center shadow-xs">
          <div className="w-12 h-12 rounded-full bg-emerald-50 text-emerald-700 flex items-center justify-center mx-auto mb-3">
            <svg className="w-6 h-6" fill="none" stroke="currentColor" strokeWidth="1.8" viewBox="0 0 24 24">
              <path strokeLinecap="round" strokeLinejoin="round" d="M17 20h5v-2a3 3 0 00-5.356-1.857M17 20H7m10 0v-2c0-.656-.126-1.283-.356-1.857M7 20H2v-2a3 3 0 015.356-1.857M7 20v-2c0-.656.126-1.283.356-1.857m0 0a5.002 5.002 0 019.288 0M15 7a3 3 0 11-6 0 3 3 0 016 0z" />
            </svg>
          </div>
          <h3 className="text-sm font-semibold text-slate-800 mb-1">No supervisors found</h3>
          <p className="text-xs text-slate-500 max-w-sm mx-auto">
            {searchQuery || filterCompany !== 'all'
              ? 'Try adjusting your search query or selected company filter.'
              : 'Click "Add Supervisor" above to register a supervisor for a partner company.'}
          </p>
        </div>
      ) : viewMode === 'grid' ? (
        <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-4">
          {filteredSupervisors.map((sup) => {
            const comp = getCompanyById(sup.company_id);
            const deptCode = getNormalizedDeptCode(sup.department) || getNormalizedDeptCode(comp?.department) || 'BSIT';

            return (
              <div
                key={sup.id}
                className="bg-white rounded-xl border border-slate-200/80 p-5 shadow-xs flex flex-col justify-between hover:border-slate-300 transition-colors"
              >
                <div>
                  <div className="flex items-center justify-between gap-2 mb-4">
                    <span className="text-[10px] font-bold uppercase tracking-wider px-2 py-0.5 rounded-md bg-emerald-50 text-emerald-700 border border-emerald-200 truncate max-w-[190px]">
                      {comp ? comp.name : 'Unassigned Company'}
                    </span>
                    <span className={`text-[10px] font-bold uppercase tracking-wider px-2 py-0.5 rounded-md border shrink-0 ${getDepartmentBadge(deptCode)}`}>
                      {deptCode}
                    </span>
                  </div>

                  <div className="flex items-center gap-3.5 mb-4">
                    {sup.avatar_url ? (
                      <img src={sup.avatar_url} alt="" className="w-11 h-11 rounded-full object-cover border border-slate-200 shrink-0" />
                    ) : (
                      <div className="w-11 h-11 rounded-full bg-emerald-50 text-emerald-800 font-bold text-sm flex items-center justify-center border border-emerald-200 shrink-0">
                        {sup.first_name?.charAt(0)}{sup.last_name?.charAt(0)}
                      </div>
                    )}
                    <div className="min-w-0">
                      <h4 className="text-sm font-semibold text-slate-900 truncate">
                        {sup.first_name} {sup.last_name}
                      </h4>
                      <p className="text-xs text-slate-500 truncate">
                        @{sup.username || 'supervisor'}
                      </p>
                    </div>
                  </div>

                  <div className="flex items-center justify-between py-2.5 px-3 bg-slate-50 rounded-lg border border-slate-100 mb-4 text-xs">
                    <span className="text-slate-500 font-medium">Role:</span>
                    <span className="inline-flex items-center gap-1.5 font-semibold text-emerald-700">
                      <span className="w-1.5 h-1.5 rounded-full bg-emerald-500" />
                      Company Supervisor
                    </span>
                  </div>
                </div>

                <div className="flex items-center gap-2 pt-2 border-t border-slate-100">
                  <button
                    onClick={() => openModal('edit', sup)}
                    className="flex-1 py-1.5 px-3 rounded-lg text-xs font-semibold text-emerald-700 bg-white border border-emerald-500 hover:bg-emerald-50 transition-colors shadow-2xs cursor-pointer text-center"
                  >
                    Manage Profile
                  </button>
                  <button
                    onClick={() => { setSupervisorToDelete(sup); setIsDeleteModalOpen(true); }}
                    className="p-1.5 rounded-lg text-slate-400 hover:text-rose-600 hover:bg-rose-50 border border-slate-200 hover:border-rose-200 transition-colors cursor-pointer"
                    title="Remove Supervisor"
                  >
                    <svg className="w-4 h-4" fill="none" stroke="currentColor" strokeWidth="2" viewBox="0 0 24 24">
                      <path strokeLinecap="round" strokeLinejoin="round" d="M19 7l-.867 12.142A2 2 0 0116.138 21H7.862a2 2 0 01-1.995-1.858L5 7m5 4v6m4-6v6m1-10V4a1 1 0 00-1-1h-4a1 1 0 00-1 1v3M4 7h16" />
                    </svg>
                  </button>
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
                  <th className="py-3 px-4 text-[11px] font-semibold text-slate-600 uppercase tracking-wider">Supervisor</th>
                  <th className="py-3 px-4 text-[11px] font-semibold text-slate-600 uppercase tracking-wider">Company</th>
                  <th className="py-3 px-4 text-[11px] font-semibold text-slate-600 uppercase tracking-wider">Program</th>
                  <th className="py-3 px-4 text-[11px] font-semibold text-slate-600 uppercase tracking-wider">Username</th>
                  <th className="py-3 px-4 text-[11px] font-semibold text-slate-600 uppercase tracking-wider text-right">Actions</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {filteredSupervisors.map((sup) => {
                  const comp = getCompanyById(sup.company_id);
                  const deptCode = getNormalizedDeptCode(sup.department) || getNormalizedDeptCode(comp?.department) || 'BSIT';
                  return (
                    <tr key={sup.id} className="hover:bg-slate-50/60 transition-colors">
                      <td className="py-3 px-4">
                        <div className="flex items-center gap-3">
                          {sup.avatar_url ? (
                            <img src={sup.avatar_url} alt="" className="w-8 h-8 rounded-full object-cover border border-slate-200 shrink-0" />
                          ) : (
                            <div className="w-8 h-8 rounded-full bg-emerald-100 text-emerald-800 font-bold text-xs flex items-center justify-center shrink-0">
                              {sup.first_name?.charAt(0)}{sup.last_name?.charAt(0)}
                            </div>
                          )}
                          <div>
                            <p className="text-xs font-semibold text-slate-900 leading-tight">
                              {sup.first_name} {sup.last_name}
                            </p>
                            <p className="text-[11px] text-slate-400">Company Supervisor</p>
                          </div>
                        </div>
                      </td>
                      <td className="py-3 px-4 text-xs font-medium text-slate-800">
                        {comp ? comp.name : 'Unassigned'}
                      </td>
                      <td className="py-3 px-4">
                        <span className={`text-[10px] font-bold px-2 py-0.5 rounded border uppercase tracking-wider ${getDepartmentBadge(deptCode)}`}>
                          {deptCode}
                        </span>
                      </td>
                      <td className="py-3 px-4 text-xs font-mono text-slate-600">{sup.username}</td>
                      <td className="py-3 px-4 text-right">
                        <div className="flex items-center justify-end gap-2">
                          <button onClick={() => openModal('edit', sup)} className="text-xs font-semibold text-emerald-700 hover:underline cursor-pointer">
                            Edit
                          </button>
                          <button onClick={() => { setSupervisorToDelete(sup); setIsDeleteModalOpen(true); }} className="text-xs font-semibold text-rose-600 hover:underline cursor-pointer">
                            Delete
                          </button>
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

      {/* ADD / EDIT SUPERVISOR MODAL */}
      {isModalOpen && (
        <div className="fixed inset-0 bg-slate-950/40 backdrop-blur-xs z-50 flex items-center justify-center p-4 animate-fade-in">
          <div className="bg-white rounded-2xl shadow-xl border border-slate-200 w-full max-w-md overflow-hidden flex flex-col">
            <div className="px-6 py-4 border-b border-slate-100 bg-slate-50 flex items-center justify-between">
              <div>
                <h3 className="text-base font-bold text-slate-900">
                  {modalMode === 'add' ? 'Register Company Supervisor' : 'Edit Supervisor Profile'}
                </h3>
                <p className="text-xs text-slate-500 mt-0.5">
                  Role: <span className="font-semibold text-emerald-700 font-mono">supervisor</span>
                </p>
              </div>
              <button
                onClick={closeModal}
                className="text-slate-400 hover:text-slate-600 p-1 rounded-lg cursor-pointer"
                aria-label="Close"
              >
                <svg className="w-5 h-5" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                  <path strokeLinecap="round" strokeLinejoin="round" strokeWidth="2" d="M6 18L18 6M6 6l12 12" />
                </svg>
              </button>
            </div>

            <form onSubmit={handleSubmit} className="p-6 flex flex-col gap-4 overflow-y-auto max-h-[75vh] custom-scrollbar">
              <div className="flex flex-col items-center justify-center">
                <input type="file" accept="image/*" ref={fileInputRef} onChange={handlePhotoUpload} className="hidden" />
                <div
                  onClick={() => !isUploading && fileInputRef.current?.click()}
                  className="w-16 h-16 rounded-full border-2 border-dashed border-emerald-500/40 bg-emerald-50/50 flex items-center justify-center cursor-pointer overflow-hidden relative group"
                  title="Upload supervisor photo"
                >
                  {isUploading ? (
                    <div className="w-5 h-5 border-2 border-emerald-500 border-t-transparent rounded-full animate-spin" />
                  ) : formData.avatar_url ? (
                    <img src={formData.avatar_url} alt="Uploaded" className="w-full h-full object-cover" />
                  ) : (
                    <svg className="w-6 h-6 text-emerald-600/70" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                      <path strokeLinecap="round" strokeLinejoin="round" strokeWidth="1.5" d="M16 7a4 4 0 11-8 0 4 4 0 018 0zM12 14a7 7 0 00-7 7h14a7 7 0 00-7-7z" />
                    </svg>
                  )}
                </div>
                <span className="text-[10px] font-medium text-slate-500 mt-1.5">Click to add avatar</span>
              </div>

              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="block text-xs font-semibold text-slate-600 mb-1">First Name</label>
                  <input
                    type="text"
                    name="first_name"
                    value={formData.first_name}
                    onChange={handleFormChange}
                    required
                    placeholder="First name"
                    className="w-full px-3 py-2 rounded-xl text-xs font-medium outline-none border border-slate-200 text-slate-800"
                  />
                </div>
                <div>
                  <label className="block text-xs font-semibold text-slate-600 mb-1">Last Name</label>
                  <input
                    type="text"
                    name="last_name"
                    value={formData.last_name}
                    onChange={handleFormChange}
                    required
                    placeholder="Last name"
                    className="w-full px-3 py-2 rounded-xl text-xs font-medium outline-none border border-slate-200 text-slate-800"
                  />
                </div>
              </div>

              <div>
                <div className="flex items-center justify-between mb-1">
                  <label className="block text-xs font-semibold text-slate-600">Partner Company *</label>
                  {companies.length === 0 && onNavigate && (
                    <button
                      type="button"
                      onClick={() => { closeModal(); onNavigate('Companies'); }}
                      className="text-[11px] font-semibold text-emerald-700 hover:underline cursor-pointer"
                    >
                      + Add Company first
                    </button>
                  )}
                </div>
                <select
                  name="company_id"
                  value={formData.company_id}
                  onChange={handleFormChange}
                  required
                  className="w-full px-3 py-2 rounded-xl text-xs font-medium outline-none border border-slate-200 text-slate-800 bg-white"
                >
                  <option value="">-- Select partner company --</option>
                  {deptCompanies.length > 0 && (
                    <optgroup label={coordDepartment ? `${coordDepartment} Partner Companies` : 'Partner Companies'}>
                      {deptCompanies.map((c) => (
                        <option key={c.id} value={String(c.id)}>
                          {c.name}
                        </option>
                      ))}
                    </optgroup>
                  )}
                  {otherCompanies.length > 0 && (
                    <optgroup label="Other Programs">
                      {otherCompanies.map((c) => (
                        <option key={c.id} value={String(c.id)}>
                          {c.name} ({c.department})
                        </option>
                      ))}
                    </optgroup>
                  )}
                </select>
              </div>

              <div>
                <label className="block text-xs font-semibold text-slate-600 mb-1">Department / Program</label>
                {coordDepartment ? (
                  <div className="w-full px-3 py-2 rounded-xl text-xs font-medium border border-slate-200 bg-slate-50 text-slate-700 flex items-center justify-between gap-2">
                    <span className="truncate">
                      {(() => {
                        const deptObj = DEPARTMENT_OPTIONS.find((d) => d.value === coordDepartment);
                        return deptObj ? `${deptObj.value} - ${deptObj.label}` : coordDepartment;
                      })()}
                    </span>
                    <span className={`text-[10px] font-bold px-2 py-0.5 rounded border uppercase shrink-0 ${getDepartmentBadge(coordDepartment)}`}>
                      Auto
                    </span>
                  </div>
                ) : (
                  <select
                    name="department"
                    value={formData.department || 'BSIT'}
                    onChange={handleFormChange}
                    className="w-full px-3 py-2 rounded-xl text-xs font-medium outline-none border border-slate-200 text-slate-800 bg-white"
                  >
                    {DEPARTMENT_OPTIONS.map((d) => (
                      <option key={d.value} value={d.value}>
                        {d.value} - {d.label}
                      </option>
                    ))}
                  </select>
                )}
              </div>

              <div>
                <label className="block text-xs font-semibold text-slate-600 mb-1">Username</label>
                <input
                  type="text"
                  name="username"
                  value={formData.username}
                  onChange={handleFormChange}
                  required
                  placeholder="e.g. jdelacruz"
                  className="w-full px-3 py-2 rounded-xl text-xs font-medium outline-none border border-slate-200 text-slate-800"
                />
              </div>

              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="block text-xs font-semibold text-slate-600 mb-1">
                    {modalMode === 'edit' ? 'Password (Optional)' : 'Password'}
                  </label>
                  <div className="relative">
                    <input
                      type={showModalPassword ? 'text' : 'password'}
                      name="password"
                      value={formData.password}
                      onChange={handleFormChange}
                      required={modalMode === 'add'}
                      placeholder={modalMode === 'edit' ? 'Keep current' : 'Min. 6 characters'}
                      className="w-full px-3 py-2 pr-8 rounded-xl text-xs font-medium outline-none border border-slate-200 text-slate-800"
                    />
                    <button
                      type="button"
                      onClick={() => setShowModalPassword(!showModalPassword)}
                      className="absolute right-2.5 top-1/2 -translate-y-1/2 text-slate-400 hover:text-slate-600"
                      aria-label={showModalPassword ? 'Hide password' : 'Show password'}
                    >
                      {showModalPassword ? (
                        <svg className="w-3.5 h-3.5" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                          <path strokeLinecap="round" strokeLinejoin="round" strokeWidth="2" d="M15 12a3 3 0 11-6 0 3 3 0 016 0zM2.458 12C3.732 7.943 7.523 5 12 5c4.478 0 8.268 2.943 9.542 7-1.274 4.057-5.064 7-9.542 7-4.477 0-8.268-2.943-9.542-7z" />
                        </svg>
                      ) : (
                        <svg className="w-3.5 h-3.5" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                          <path strokeLinecap="round" strokeLinejoin="round" strokeWidth="2" d="M13.875 18.825A10.05 10.05 0 0112 19c-4.478 0-8.268-2.943-9.543-7a9.97 9.97 0 011.563-3.029m5.858.908a3 3 0 114.243 4.243M9.878 9.878l4.242 4.242M9.88 9.88l-3.29-3.29m7.532 7.532l3.29 3.29M3 3l3.59 3.59m0 0A9.953 9.953 0 0112 5c4.478 0 8.268 2.943 9.543 7a10.025 10.025 0 01-4.132 5.411m0 0L21 21" />
                        </svg>
                      )}
                    </button>
                  </div>
                </div>
                <div>
                  <label className="block text-xs font-semibold text-slate-600 mb-1">Confirm</label>
                  <input
                    type={showModalPassword ? 'text' : 'password'}
                    name="confirm_password"
                    value={formData.confirm_password}
                    onChange={handleFormChange}
                    required={modalMode === 'add'}
                    placeholder="Confirm"
                    className="w-full px-3 py-2 rounded-xl text-xs font-medium outline-none border border-slate-200 text-slate-800"
                  />
                </div>
              </div>

              <div className="pt-3 flex justify-end gap-2 border-t border-slate-100 mt-1">
                <button
                  type="button"
                  onClick={closeModal}
                  className="px-4 py-2 rounded-xl font-semibold text-xs text-slate-700 bg-slate-100 border border-slate-200 hover:bg-slate-200 transition-colors cursor-pointer"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={isSubmitting}
                  className="px-5 py-2 rounded-xl font-semibold text-xs bg-emerald-600 text-white hover:bg-emerald-700 shadow-xs transition-colors disabled:opacity-50 cursor-pointer"
                >
                  {isSubmitting ? 'Saving...' : 'Save Supervisor'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* CONFIRM DELETE MODAL */}
      {isDeleteModalOpen && (
        <div className="fixed inset-0 bg-slate-950/40 backdrop-blur-xs z-[100] flex items-center justify-center p-4">
          <div className="bg-white rounded-2xl shadow-xl border border-slate-200 w-full max-w-[320px] flex flex-col p-6 text-center items-center">
            <h3 className="text-base font-bold text-slate-900 mb-1">Remove Supervisor?</h3>
            <p className="text-xs text-slate-500 mb-5 leading-relaxed">
              Are you sure you want to remove <strong className="text-slate-800">{supervisorToDelete?.first_name} {supervisorToDelete?.last_name}</strong>?
            </p>
            <div className="w-full flex gap-2">
              <button
                onClick={() => setIsDeleteModalOpen(false)}
                className="py-2 rounded-xl font-semibold text-xs text-slate-700 bg-slate-100 border border-slate-200 hover:bg-slate-200 flex-1 transition-colors cursor-pointer"
              >
                Cancel
              </button>
              <button
                onClick={handleDeleteConfirm}
                disabled={isSubmitting}
                className="py-2 rounded-xl font-semibold text-xs text-white bg-rose-600 hover:bg-rose-700 shadow-xs flex-1 transition-colors disabled:opacity-50 cursor-pointer"
              >
                {isSubmitting ? 'Deleting...' : 'Delete'}
              </button>
            </div>
          </div>
        </div>
      )}

      {/* FEEDBACK MODAL */}
      {feedback.show && (
        <div className="fixed inset-0 bg-slate-950/40 backdrop-blur-xs z-[110] flex items-center justify-center p-4 animate-fade-in">
          <div className="bg-white rounded-2xl shadow-xl border border-slate-200 w-full max-w-[360px] flex flex-col p-6 text-center items-center">
            <h3 className="text-base font-bold text-slate-900 mb-1">
              {feedback.type === 'error' ? 'Notice' : 'Success'}
            </h3>
            <p className="text-xs text-slate-500 mb-4 leading-relaxed">{feedback.message}</p>
            {feedback.credentials && (
              <div className="w-full mb-4 p-3 rounded-xl border border-slate-200 bg-slate-50 text-left text-xs flex flex-col gap-1.5">
                <div className="flex justify-between gap-2">
                  <span className="text-slate-500">Username:</span>
                  <span className="font-mono font-semibold text-slate-900 truncate">{feedback.credentials.username}</span>
                </div>
                <div className="flex justify-between gap-2">
                  <span className="text-slate-500">Password:</span>
                  <span className="font-mono font-semibold text-slate-900 break-all">{feedback.credentials.password}</span>
                </div>
                <button
                  type="button"
                  onClick={() => {
                    navigator.clipboard?.writeText(`Username: ${feedback.credentials.username}\nPassword: ${feedback.credentials.password}`);
                    setCopiedCreds(true);
                  }}
                  className="mt-1 w-full py-1.5 rounded-lg text-[11px] font-semibold border border-emerald-200 bg-white text-emerald-700 hover:bg-emerald-50 transition-colors cursor-pointer"
                >
                  {copiedCreds ? 'Copied!' : 'Copy Credentials'}
                </button>
              </div>
            )}
            <button
              onClick={closeFeedbackModal}
              className="w-full py-2.5 rounded-xl font-semibold text-xs bg-emerald-600 hover:bg-emerald-700 text-white shadow-xs transition-colors cursor-pointer"
            >
              Okay
            </button>
          </div>
        </div>
      )}
    </div>
  );
}

export default AddSupervisor;
