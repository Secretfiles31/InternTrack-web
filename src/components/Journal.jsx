import { useState, useEffect, useCallback } from 'react';
import { supabase } from '../api/supabaseClient';
import { getStudentThemeColors } from '../constants/departments';
import {
  buildWeeklyReportDocxBlob,
  getDepartmentLogoPath,
  parseJournalContent,
  triggerBlobDownload,
} from '../utils/docxGenerator';
import { useToast } from './common/ToastProvider';

const AI_REQUEST_TIMEOUT_MS = 15000;

function parseLogDate(rawDate) {
  if (!rawDate || typeof rawDate !== 'string') return null;
  const trimmed = rawDate.trim();
  if (!trimmed) return null;

  const isoMatch = trimmed.match(/^(\d{4})-(\d{1,2})-(\d{1,2})(?:[T\s].*)?$/);
  if (isoMatch) {
    const year = Number(isoMatch[1]);
    const month = Number(isoMatch[2]) - 1;
    const day = Number(isoMatch[3]);
    const parsed = new Date(year, month, day);
    if (parsed.getFullYear() === year && parsed.getMonth() === month && parsed.getDate() === day) {
      return parsed;
    }
    return null;
  }

  const slashYmdMatch = trimmed.match(/^(\d{4})\/(\d{1,2})\/(\d{1,2})$/);
  if (slashYmdMatch) {
    const year = Number(slashYmdMatch[1]);
    const month = Number(slashYmdMatch[2]) - 1;
    const day = Number(slashYmdMatch[3]);
    const parsed = new Date(year, month, day);
    if (parsed.getFullYear() === year && parsed.getMonth() === month && parsed.getDate() === day) {
      return parsed;
    }
    return null;
  }

  const mdyMatch = trimmed.match(/^(\d{1,2})\/(\d{1,2})\/(\d{4})$/);
  if (mdyMatch) {
    const month = Number(mdyMatch[1]) - 1;
    const day = Number(mdyMatch[2]);
    const year = Number(mdyMatch[3]);
    const parsed = new Date(year, month, day);
    if (parsed.getFullYear() === year && parsed.getMonth() === month && parsed.getDate() === day) {
      return parsed;
    }
    return null;
  }

  const fallback = new Date(trimmed);
  if (Number.isNaN(fallback.getTime())) return null;
  return new Date(fallback.getFullYear(), fallback.getMonth(), fallback.getDate());
}

function getWeekLabel(dateObject) {
  const dateNum = dateObject.getDate();
  const weekNum = Math.ceil(dateNum / 7);
  const month = dateObject.toLocaleString('en-US', { month: 'long' });
  const year = dateObject.getFullYear();
  let suffix = 'th';
  if (weekNum === 1) suffix = 'st';
  if (weekNum === 2) suffix = 'nd';
  if (weekNum === 3) suffix = 'rd';
  return { label: `${weekNum}${suffix} week of ${month} ${year}`, weekNumber: weekNum.toString() };
}

function groupLogsByWeek(logs) {
  const groups = {};
  (logs || []).forEach((log) => {
    const date = parseLogDate(log.date);
    if (!date) return;

    const day = date.getDay() || 7;
    const monday = new Date(date);
    monday.setDate(date.getDate() - day + 1);
    const friday = new Date(monday);
    friday.setDate(monday.getDate() + 4);

    const key = `${monday.getFullYear()}-${monday.getMonth()}-${monday.getDate()}`;
    const startMonth = monday.toLocaleDateString('en-US', { month: 'long' });
    const startDay = monday.getDate();
    const startYear = monday.getFullYear();
    const endMonth = friday.toLocaleDateString('en-US', { month: 'long' });
    const endDay = friday.getDate();
    const endYear = friday.getFullYear();
    const dateRangeString =
      startYear !== endYear
        ? `${startMonth} ${startDay}, ${startYear} - ${endMonth} ${endDay}, ${endYear}`
        : startMonth === endMonth
          ? `${startMonth} ${startDay} - ${endDay}, ${endYear}`
          : `${startMonth} ${startDay} - ${endMonth} ${endDay}, ${endYear}`;

    if (!groups[key]) {
      groups[key] = {
        id: key,
        dateRangeString,
        mondayDate: monday,
        logDates: [],
        logs: [],
      };
    }
    groups[key].logDates.push(date);
    groups[key].logs.push(log);
  });

  return Object.values(groups)
    .map((group) => {
      const monthCounts = new Map();
      const yearSet = new Set();

      group.logDates.forEach((d) => {
        const myKey = `${d.getFullYear()}-${d.getMonth()}`;
        yearSet.add(d.getFullYear());
        const existing = monthCounts.get(myKey);
        if (!existing) {
          monthCounts.set(myKey, { count: 1, earliest: d });
        } else {
          existing.count += 1;
          if (d.getTime() < existing.earliest.getTime()) {
            existing.earliest = d;
          }
        }
      });

      const mondayMonthKey = `${group.mondayDate.getFullYear()}-${group.mondayDate.getMonth()}`;
      let bestCount = -1;
      let representativeDate = group.mondayDate;

      monthCounts.forEach((info, myKey) => {
        if (info.count > bestCount || (info.count === bestCount && myKey === mondayMonthKey)) {
          bestCount = info.count;
          representativeDate = myKey === mondayMonthKey ? group.mondayDate : info.earliest;
        }
      });

      const { label, weekNumber } = getWeekLabel(representativeDate);

      return {
        id: group.id,
        label,
        weekNumber,
        dateRangeString: group.dateRangeString,
        mondayDate: group.mondayDate,
        representativeDate,
        monthYearKeys: Array.from(monthCounts.keys()),
        years: Array.from(yearSet),
        logs: group.logs,
      };
    })
    .sort((a, b) => b.mondayDate - a.mondayDate);
}

function weekMatchesFilter(week, monthFilter, yearFilter) {
  if (monthFilter === 'all' && yearFilter === 'all') return true;
  if (monthFilter === 'all') return week.years.includes(Number(yearFilter));
  if (yearFilter === 'all') return week.monthYearKeys.some((key) => key.endsWith(`-${monthFilter}`));
  return week.monthYearKeys.includes(`${yearFilter}-${monthFilter}`);
}

function withTimeout(promise, ms, label) {
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error(`${label} timed out`)), ms);
    promise.then(
      (val) => {
        clearTimeout(timer);
        resolve(val);
      },
      (err) => {
        clearTimeout(timer);
        reject(err);
      }
    );
  });
}

async function requestGroqSummary(apiKey, model, prompt, maxTokens) {
  const controller = typeof AbortController !== 'undefined' ? new AbortController() : null;
  const timer = controller ? setTimeout(() => controller.abort(), AI_REQUEST_TIMEOUT_MS) : null;
  try {
    const response = await fetch('https://api.groq.com/openai/v1/chat/completions', {
      method: 'POST',
      headers: { Authorization: `Bearer ${apiKey}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({
        model,
        messages: [{ role: 'user', content: prompt }],
        response_format: { type: 'json_object' },
        temperature: 0.8,
        max_completion_tokens: maxTokens,
        top_p: 1,
      }),
      ...(controller ? { signal: controller.signal } : {}),
    });

    if (!response.ok) return null;
    const responseData = await response.json();
    const rawContent = String(responseData?.choices?.[0]?.message?.content || '')
      .replace(/```json/g, '')
      .replace(/```/g, '')
      .trim();
    if (!rawContent) return null;
    const parsed = JSON.parse(rawContent);
    if (!parsed || (!parsed.activities && !parsed.learnings)) return null;
    return parsed;
  } finally {
    if (timer) clearTimeout(timer);
  }
}

function Journal() {
  const toast = useToast();
  const [department, setDepartment] = useState('');
  const [profile, setProfile] = useState(null);
  const [savedJournals, setSavedJournals] = useState([]);
  const [weeks, setWeeks] = useState([]);
  const [isLoading, setIsLoading] = useState(true);
  const [isSaving, setIsSaving] = useState(false);
  const [isFetchingFile, setIsFetchingFile] = useState(false);
  const [searchQuery, setSearchQuery] = useState(''); 

  const [isGenerateModalOpen, setIsGenerateModalOpen] = useState(false);
  const [isResultModalOpen, setIsResultModalOpen] = useState(false);
  const [isGenerating, setIsGenerating] = useState(false);
  const [documentMode, setDocumentMode] = useState('create'); 

  const [isSaveModalOpen, setIsSaveModalOpen] = useState(false);
  const [isDeleteModalOpen, setIsDeleteModalOpen] = useState(false);
  const [journalToDelete, setJournalToDelete] = useState(null);
  const [editingJournal, setEditingJournal] = useState(null); 
  const [isDeleting, setIsDeleting] = useState(false);

  const [modalMonth, setModalMonth] = useState(new Date().getMonth().toString());
  const [modalYear, setModalYear] = useState(new Date().getFullYear().toString());
  const [selectedWeekId, setSelectedWeekId] = useState('');

  const [customFileName, setCustomFileName] = useState('');
  const [generatedReport, setGeneratedReport] = useState({ weekNumber: '1', activities: '', learnings: '', totalHours: '', inclusiveDates: '' });

  // GLOBAL DARK MODE LISTENER
  const [isDarkMode, setIsDarkMode] = useState(localStorage.getItem('theme') === 'dark');
  useEffect(() => {
    const handleThemeChange = () => setIsDarkMode(localStorage.getItem('theme') === 'dark');
    window.addEventListener('themeChange', handleThemeChange);
    return () => window.removeEventListener('themeChange', handleThemeChange);
  }, []);

  const fetchProfileAndData = useCallback(async () => {
    setIsLoading(true);
    try {
      const { data: { user } } = await supabase.auth.getUser();
      if (!user) return;
      const { data: profileData } = await supabase.from('profiles').select('first_name, last_name, department').eq('id', user.id).single();
      if (profileData) { setProfile(profileData); setDepartment(profileData.department); }
      const { data: logsData } = await supabase.from('daily_logs').select('*').eq('user_id', user.id).order('date', { ascending: true });
      setWeeks(logsData ? groupLogsByWeek(logsData) : []);
      const { data: savedData } = await supabase.from('saved_journals').select('*').eq('user_id', user.id).order('created_at', { ascending: false });
      setSavedJournals(savedData || []);
    } catch (error) { console.error("Error fetching data:", error); } finally { setIsLoading(false); }
  }, []);

  useEffect(() => {
    const timer = setTimeout(() => { fetchProfileAndData(); }, 0);
    return () => clearTimeout(timer);
  }, [fetchProfileAndData]);

  const availableYears = [...new Set([new Date().getFullYear(), ...weeks.flatMap(w => w.years)])].sort((a, b) => b - a);
  const filteredModalWeeks = weeks.filter(week => weekMatchesFilter(week, modalMonth, modalYear));
  const savedDateRangeSet = new Set(savedJournals.map((j) => (j.inclusive_dates || '').trim()).filter(Boolean));
  const hasValidWeekSelection = filteredModalWeeks.some((w) => w.id === selectedWeekId);

  const theme = getStudentThemeColors(department);
  const bgCard = isDarkMode ? 'bg-gray-900/40 border-white/10 shadow-lg' : 'bg-white border-gray-200 shadow-sm';
  const bgHeader = isDarkMode ? 'bg-black/40 border-white/10' : 'bg-gray-50 border-gray-200';
  const bgInput = isDarkMode ? 'bg-black/40 border-white/10 text-gray-100 placeholder-gray-500' : 'bg-white border-gray-200 text-gray-900 placeholder-gray-400';
  const textMain = isDarkMode ? 'text-gray-100' : 'text-gray-900';
  const textMuted = isDarkMode ? 'text-gray-400' : 'text-gray-500';
  const bgHover = isDarkMode ? 'hover:bg-white/5' : 'hover:bg-gray-50/80';

  const handleGenerate = async (e) => {
    e.preventDefault();
    const weekData = filteredModalWeeks.find(w => w.id === selectedWeekId);
    if (!weekData) return;
    setIsGenerating(true);
    try {
      const { logs, dateRangeString, weekNumber } = weekData;

      const tasksSummary = logs.map((l) => (l.description || '').trim()).filter(Boolean).join('; ');
      const learningsSummary = logs.map((l) => (l.learnings || '').trim()).filter(Boolean).join('; ');

      let finalActivities = `During this week, I performed and contributed to several key assignments including: ${tasksSummary || 'assigned daily technical responsibilities and mentorship activities.'}`;
      let finalLearnings = `Through these tasks, I developed practical skills, improved my problem-solving ability, and gained valuable real-world experience: ${learningsSummary || 'reinforced core concepts and collaborated effectively with team members.'}`;
      let usedAi = false;

      if (logs.length > 0) {
        // Prefer server-side Supabase Edge Function so GROQ_API_KEY stays off the client
        try {
          const { data: fnData, error: fnError } = await withTimeout(
            supabase.functions.invoke('generate-journal', {
              body: {
                logs: logs.map((l) => ({
                  description: l.description || 'N/A',
                  learnings: l.learnings || 'N/A',
                })),
              },
            }),
            AI_REQUEST_TIMEOUT_MS,
            'Journal generator'
          );

          if (!fnError && fnData && (fnData.activities || fnData.learnings)) {
            if (fnData.activities) finalActivities = fnData.activities;
            if (fnData.learnings) finalLearnings = fnData.learnings;
            usedAi = true;
          }
        } catch {
          // Fall through to client key or compiled logs draft
        }

        const clientGroqKey = import.meta.env.VITE_GROQ_API_KEY;
        if (!usedAi && clientGroqKey) {
          try {
            const prompt = `You are helping an intern compile their daily notes into a Weekly Progress Report. Read the following daily logs and write TWO paragraphs in the first person ("I"):
1. A summary of the tasks and activities completed during the week.
2. A summary of the overall skills developed and lessons learned.
Write in simple, natural, everyday English. Make it sound human and conversational, like a real student wrote it. Do not use overly complex or formal words.

Daily Logs:
${logs.map(l => `Tasks: ${l.description || 'N/A'} | Learnings: ${l.learnings || 'N/A'}`).join('\n')}

Respond strictly with a pure JSON object following this exact schema without any markdown formatting:
{
  "activities": "A single paragraph summarizing the tasks.",
  "learnings": "A single paragraph summarizing the learnings."
}`;

            const parsed =
              (await requestGroqSummary(clientGroqKey, 'openai/gpt-oss-120b', prompt, 2048)) ||
              (await requestGroqSummary(clientGroqKey, 'llama-3.3-70b-versatile', prompt, 1024));

            if (parsed) {
              if (parsed.activities) finalActivities = parsed.activities;
              if (parsed.learnings) finalLearnings = parsed.learnings;
              usedAi = true;
            }
          } catch {
            // Fall back to compiled daily logs draft when AI is unavailable
          }
        }
      }

      setGeneratedReport({
        weekNumber: weekNumber,
        activities: finalActivities,
        learnings: finalLearnings,
        inclusiveDates: dateRangeString
      });
      setCustomFileName(`Weekly_Report_Week_${weekNumber}`);
      setEditingJournal(null); setDocumentMode('create'); setIsGenerateModalOpen(false); setIsResultModalOpen(true);
    } catch (error) { toast.error(`AI Error: ${error.message}`); } finally { setIsGenerating(false); }
  };

  const handleOpenDocument = async (journal, mode) => {
    setIsFetchingFile(true);
    try {
      const { data, error } = await supabase.storage.from('journals').download(journal.file_path);
      if (error) throw error;
      const text = await data.text();
      
      let activitiesText = '';
      let learningsText = '';
      
      // Support opening the new clean JSON format OR fallback to older HTML versions
      if (journal.file_name.endsWith('.json')) {
        const parsed = JSON.parse(text);
        activitiesText = parsed.activities || '';
        learningsText = parsed.learnings || '';
      } else {
        const parser = new DOMParser();
        const doc = parser.parseFromString(text, 'text/html');
        const headings = doc.querySelectorAll('h3');
        headings.forEach(h => { 
          if (h.textContent.includes('Activities')) { 
            let nextEl = h.nextElementSibling; 
            if (nextEl && nextEl.tagName === 'P') activitiesText = nextEl.innerHTML.replace(/<br\s*[/]?>/gi, '\n').trim(); 
          }
          if (h.textContent.includes('Learning Experience')) { 
            let nextEl = h.nextElementSibling; 
            if (nextEl && nextEl.tagName === 'P') learningsText = nextEl.innerHTML.replace(/<br\s*[/]?>/gi, '\n').trim(); 
          } 
        });
      }
      
      setGeneratedReport({ weekNumber: journal.week_number, inclusiveDates: journal.inclusive_dates, activities: activitiesText, learnings: learningsText });
      setCustomFileName(journal.file_name.replace(/\.(json|docx|doc)$/i, ''));
      setEditingJournal(journal); setDocumentMode(mode); setIsResultModalOpen(true);
    } catch { toast.error("Failed to load document."); } finally { setIsFetchingFile(false); }
  };

  const handleSaveToSupabase = async () => {
    setIsSaving(true);
    try {
      const { data: { user } } = await supabase.auth.getUser();
      
      // We safely store the raw data as JSON in Supabase to avoid all HTML corruption issues
      const cleanedBase = customFileName.replace(/\.(json|docx|doc)$/i, '').trim();
      const finalFileName = cleanedBase === '' ? `Weekly_Report_Week_${generatedReport.weekNumber}.json` : `${cleanedBase}.json`;
      
      const reportData = {
        weekNumber: generatedReport.weekNumber,
        inclusiveDates: generatedReport.inclusiveDates,
        activities: generatedReport.activities,
        learnings: generatedReport.learnings,
        firstName: profile?.first_name || '',
        lastName: profile?.last_name || ''
      };
      
      const blob = new Blob([JSON.stringify(reportData, null, 2)], { type: 'application/json' });
      const filePath = editingJournal && cleanedBase === editingJournal.file_name.replace(/\.(json|docx|doc)$/i, '') ? editingJournal.file_path : `${user.id}/${Date.now()}_${finalFileName}`;
      
      const { error: uploadError } = await supabase.storage.from('journals').upload(filePath, blob, { contentType: 'application/json', upsert: true });
      if (uploadError) throw uploadError;

      if (editingJournal) {
        if (filePath !== editingJournal.file_path) await supabase.storage.from('journals').remove([editingJournal.file_path]);
        const updatePayload = {
          week_number: generatedReport.weekNumber,
          inclusive_dates: generatedReport.inclusiveDates,
          file_name: finalFileName,
          file_path: filePath,
        };
        if (editingJournal.approval_status === 'approved') {
          updatePayload.approval_status = 'pending';
          updatePayload.approved_by = null;
          updatePayload.approved_by_name = null;
          updatePayload.supervisor_esign_url = null;
          updatePayload.approved_at = null;
        }
        const { error: dbUpdateError } = await supabase.from('saved_journals').update(updatePayload).eq('id', editingJournal.id);
        if (dbUpdateError) throw dbUpdateError;
      } else {
        const { error: dbInsertError } = await supabase.from('saved_journals').insert([{ user_id: user.id, week_number: generatedReport.weekNumber, inclusive_dates: generatedReport.inclusiveDates, file_name: finalFileName, file_path: filePath }]);
        if (dbInsertError) throw dbInsertError;
      }
      setIsSaveModalOpen(false); setIsResultModalOpen(false); setEditingJournal(null); fetchProfileAndData(); toast.success('Weekly journal saved.');
    } catch (error) { toast.error('Failed to save file: ' + error.message); } finally { setIsSaving(false); }
  };

  const handleDownload = async (journal) => {
    try {
      const { data, error } = await supabase.storage.from('journals').download(journal.file_path);
      if (error) throw error;

      const text = await data.text();
      const isApproved = journal.approval_status === 'approved';
      const reportData = parseJournalContent(text, {
        weekNumber: journal.week_number,
        inclusiveDates: journal.inclusive_dates,
        fileName: journal.file_name,
        firstName: profile?.first_name || '',
        lastName: profile?.last_name || '',
        department: department || profile?.department || '',
        approvalStatus: isApproved ? 'approved' : 'pending',
        supervisorName: isApproved ? (journal.approved_by_name || '') : '',
        supervisorEsignUrl: isApproved ? (journal.supervisor_esign_url || '') : '',
      });

      const blob = await buildWeeklyReportDocxBlob(reportData);
      const dlName = journal.file_name.replace(/\.(json|doc|docx)$/i, '') + '.docx';
      triggerBlobDownload(blob, dlName);
    } catch (error) { toast.error('Failed to download file: ' + error.message); }
  };

  const confirmDelete = async () => {
    setIsDeleting(true);
    try {
      await supabase.storage.from('journals').remove([journalToDelete.file_path]);
      await supabase.from('saved_journals').delete().eq('id', journalToDelete.id);
      setSavedJournals(savedJournals.filter(item => item.id !== journalToDelete.id));
      setIsDeleteModalOpen(false); setJournalToDelete(null);
    } catch { toast.error('Failed to delete report.'); } finally { setIsDeleting(false); }
  };

  const handleModalMonthChange = (nextMonth) => {
    setModalMonth(nextMonth);
    const nextMatching = weeks.filter((w) => weekMatchesFilter(w, nextMonth, modalYear));
    setSelectedWeekId((prev) => (nextMatching.some((w) => w.id === prev) ? prev : (nextMatching[0]?.id ?? '')));
  };

  const handleModalYearChange = (nextYear) => {
    setModalYear(nextYear);
    const nextMatching = weeks.filter((w) => weekMatchesFilter(w, modalMonth, nextYear));
    setSelectedWeekId((prev) => (nextMatching.some((w) => w.id === prev) ? prev : (nextMatching[0]?.id ?? '')));
  };

  const openGenerateModal = () => {
    const now = new Date();
    let initialMonth = now.getMonth().toString();
    let initialYear = now.getFullYear().toString();
    let matching = weeks.filter((w) => weekMatchesFilter(w, initialMonth, initialYear));

    if (matching.length === 0 && weeks.length > 0) {
      const latestWeek = weeks[0];
      initialMonth = latestWeek.representativeDate.getMonth().toString();
      initialYear = latestWeek.representativeDate.getFullYear().toString();
      matching = weeks.filter((w) => weekMatchesFilter(w, initialMonth, initialYear));
    }

    const preferredWeek = matching.find((w) => !savedDateRangeSet.has(w.dateRangeString.trim())) || matching[0];
    setModalMonth(initialMonth);
    setModalYear(initialYear);
    setSelectedWeekId(preferredWeek ? preferredWeek.id : '');
    setIsGenerateModalOpen(true);
  };

  const filteredJournals = savedJournals.filter(journal => {
    const query = searchQuery.toLowerCase();
    return (
      (journal.file_name || '').toLowerCase().includes(query) ||
      (journal.inclusive_dates || '').toLowerCase().includes(query) ||
      (journal.week_number || '').toString().includes(query)
    );
  });

  return (
    <div className="h-full flex flex-col p-4 sm:p-6 animate-fade-in w-full relative overflow-hidden">
      <div className={`flex flex-col md:flex-row md:items-center justify-between w-full mb-4 gap-3 p-3 rounded-xl border shrink-0 ${bgCard}`}>
        <div className="relative w-full max-w-sm flex-1">
          <svg className="w-4 h-4 absolute left-3 top-1/2 -translate-y-1/2 text-gray-400" fill="none" stroke="currentColor" viewBox="0 0 24 24"><path strokeLinecap="round" strokeLinejoin="round" strokeWidth="2" d="M21 21l-6-6m2-5a7 7 0 11-14 0 7 7 0 0114 0z" /></svg>
          <input type="text" placeholder="Search reports by name, dates, or week..." value={searchQuery} onChange={(e) => setSearchQuery(e.target.value)} className={`w-full pl-9 pr-3 py-2 rounded-lg text-[12px] font-medium outline-none transition-colors ${bgInput} ${theme.ring}`} />
        </div>
        <button onClick={openGenerateModal} className={`w-full md:w-auto flex items-center justify-center gap-1.5 text-white px-4 py-2 rounded-lg font-bold text-xs shadow-sm shrink-0 transition-colors ${theme.primary} hover:opacity-90`}>
          <svg className="w-3.5 h-3.5" fill="none" stroke="currentColor" viewBox="0 0 24 24"><path strokeLinecap="round" strokeLinejoin="round" strokeWidth="2.5" d="M12 4v16m8-8H4" /></svg> Generate Report
        </button>
      </div>

      <div className={`flex-1 rounded-xl overflow-hidden flex flex-col relative border ${bgCard}`}>
        {(isLoading || isFetchingFile) && (
          <div className={`absolute inset-0 z-20 flex flex-col items-center justify-center ${isDarkMode ? 'bg-black/50 backdrop-blur-sm' : 'bg-white/80 backdrop-blur-sm'}`}>
            <div className={`w-6 h-6 border-2 border-t-transparent rounded-full animate-spin ${theme.border} mb-2`}></div>
          </div>
        )}

        {filteredJournals.length === 0 && !isLoading ? (
          <div className="flex-1 flex flex-col items-center justify-center text-center p-6">
            <h3 className={`text-sm font-bold mb-1 ${textMain}`}>No reports found</h3>
            <p className={`text-xs ${textMuted}`}>Click "Generate Report" to compile logs into a document.</p>
          </div>
        ) : (
          <div className="flex-1 overflow-y-auto custom-scrollbar flex flex-col">
            
            {/* 🖥️ DESKTOP VIEW (TABLE) */}
            <div className="hidden md:block w-full">
              <table className="w-full text-left border-collapse min-w-max">
                <thead className={`sticky top-0 z-10 border-b ${bgHeader}`}>
                  <tr>
                    <th className={`py-3 px-4 text-[11px] font-bold uppercase tracking-wider w-16 text-center ${textMuted}`}>Week</th>
                    <th className={`py-3 px-4 text-[11px] font-bold uppercase tracking-wider ${textMuted}`}>Document</th>
                    <th className={`py-3 px-4 text-[11px] font-bold uppercase tracking-wider ${textMuted}`}>Dates</th>
                    <th className={`py-3 px-4 text-[11px] font-bold uppercase tracking-wider text-center ${textMuted}`}>Status</th>
                    <th className={`py-3 px-4 text-[11px] font-bold uppercase tracking-wider text-right ${textMuted}`}>Actions</th>
                  </tr>
                </thead>
                <tbody className={`divide-y ${isDarkMode ? 'divide-white/5' : 'divide-gray-100'}`}>
                  {filteredJournals.map((item) => (
                    <tr key={item.id} className={`transition-colors group ${bgHover}`}>
                      <td className="py-2 px-4 text-center">
                        <span className={`inline-flex items-center justify-center w-7 h-7 rounded-md text-[11px] font-bold ${isDarkMode ? theme.bgLight : 'bg-gray-100'} ${theme.text}`}>{item.week_number}</span>
                      </td>
                      <td className="py-2 px-4">
                        <div className="flex items-center gap-3">
                          <div className={`w-8 h-8 rounded-lg flex items-center justify-center shrink-0 border ${isDarkMode ? 'bg-blue-500/20 text-blue-400 border-blue-500/30' : 'bg-blue-50 text-blue-600 border-blue-100'}`}>
                            <svg className="w-4 h-4" fill="currentColor" viewBox="0 0 24 24"><path d="M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8l-6-6zM6 20V4h7v5h5v11H6z"/><path d="M8 12h8v2H8zm0 4h8v2H8z"/></svg>
                          </div>
                          <div>
                            <p className={`text-[13px] font-bold leading-tight ${textMain}`}>{item.file_name.replace(/\.json$/i, '.docx')}</p>
                            <p className={`text-[11px] ${textMuted}`}>{new Date(item.created_at).toLocaleDateString()}</p>
                          </div>
                        </div>
                      </td>
                      <td className={`py-2 px-4 text-[12px] font-medium ${textMuted}`}>{item.inclusive_dates}</td>
                      <td className="py-2 px-4 text-center">
                        {item.approval_status === 'approved' ? (
                          <span className="inline-flex items-center px-2 py-0.5 rounded-full text-[10px] font-bold bg-emerald-50 text-emerald-700 border border-emerald-200">
                            Approved{item.approved_by_name ? ` · ${item.approved_by_name}` : ''}
                          </span>
                        ) : (
                          <span className="inline-flex items-center px-2 py-0.5 rounded-full text-[10px] font-bold bg-amber-50 text-amber-700 border border-amber-200">
                            Pending
                          </span>
                        )}
                      </td>
                      <td className="py-2 px-4 text-right">
                        <div className="flex items-center justify-end gap-1.5">
                          <button onClick={() => handleOpenDocument(item, 'view')} disabled={isFetchingFile} className={`px-2.5 py-1 rounded-md text-[11px] font-bold transition-colors ${isDarkMode ? 'text-gray-300 hover:text-white bg-white/5 hover:bg-white/10' : 'text-gray-500 hover:text-blue-600 bg-gray-50 hover:bg-blue-50'}`}>View</button>
                          <button onClick={() => handleOpenDocument(item, 'edit')} disabled={isFetchingFile} className={`px-2.5 py-1 rounded-md text-[11px] font-bold transition-colors ${isDarkMode ? 'text-amber-400 hover:text-amber-300 bg-amber-500/10 hover:bg-amber-500/20' : 'text-gray-500 hover:text-amber-600 bg-gray-50 hover:bg-amber-50'}`}>Edit</button>
                          <button onClick={() => handleDownload(item)} className={`px-2.5 py-1 rounded-md text-[11px] font-bold transition-colors border ${isDarkMode ? 'border-white/10 text-emerald-400 bg-emerald-500/10 hover:bg-emerald-500/20' : 'border-gray-200 text-gray-600 hover:text-emerald-700 bg-white hover:bg-emerald-50'}`}>Download</button>
                          <button onClick={() => {setJournalToDelete(item); setIsDeleteModalOpen(true);}} className={`p-1.5 ml-1 rounded-md transition-colors ${isDarkMode ? 'text-gray-400 hover:text-red-400 hover:bg-white/5' : 'text-gray-400 hover:text-red-600 hover:bg-gray-100'}`}><svg className="w-4 h-4" fill="none" stroke="currentColor" viewBox="0 0 24 24"><path strokeLinecap="round" strokeLinejoin="round" strokeWidth="2" d="M19 7l-.867 12.142A2 2 0 0116.138 21H7.862a2 2 0 01-1.995-1.858L5 7m5 4v6m4-6v6m1-10V4a1 1 0 00-1-1h-4a1 1 0 00-1 1v3M4 7h16" /></svg></button>
                        </div>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>

            {/* 📱 MOBILE VIEW (CARDS) */}
            <div className="md:hidden flex flex-col gap-3 p-3 w-full">
              {filteredJournals.map(item => (
                <div key={item.id} className={`transition-all duration-300 rounded-xl border p-4 flex flex-col gap-3 relative overflow-hidden shadow-sm ${isDarkMode ? 'bg-white/5 border-white/5' : 'bg-white border-gray-100'}`}>
                  
                  {/* Card Header */}
                  <div className="flex justify-between items-start w-full">
                    <div className="flex items-center gap-3">
                      <div className={`w-8 h-8 rounded-lg flex items-center justify-center shrink-0 border ${isDarkMode ? 'bg-blue-500/20 text-blue-400 border-blue-500/30' : 'bg-blue-50 text-blue-600 border-blue-100'}`}>
                        <svg className="w-4 h-4" fill="currentColor" viewBox="0 0 24 24"><path d="M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8l-6-6zM6 20V4h7v5h5v11H6z"/><path d="M8 12h8v2H8zm0 4h8v2H8z"/></svg>
                      </div>
                      <div className="flex flex-col flex-1 min-w-0">
                        <span className={`text-[13px] font-bold truncate ${textMain}`}>{item.file_name.replace(/\.json$/i, '.docx')}</span>
                        <span className={`text-[11px] ${textMuted}`}>{new Date(item.created_at).toLocaleDateString()}</span>
                      </div>
                    </div>
                    <span className={`inline-flex items-center justify-center shrink-0 w-7 h-7 rounded-md text-[11px] font-bold ${isDarkMode ? theme.bgLight : 'bg-gray-100'} ${theme.text}`}>W{item.week_number}</span>
                  </div>

                  <div className={`h-px w-full my-1 ${isDarkMode ? 'bg-white/5' : 'bg-gray-100'}`}></div>

                  {/* Dates */}
                  <div className="flex items-center justify-between gap-2">
                    <div className="flex flex-col">
                      <span className={`text-[10px] uppercase font-bold tracking-wider mb-1 ${textMuted}`}>Inclusive Dates</span>
                      <span className={`text-[12px] font-medium ${textMain}`}>{item.inclusive_dates}</span>
                    </div>
                    {item.approval_status === 'approved' ? (
                      <span className="inline-flex items-center px-2 py-0.5 rounded-full text-[10px] font-bold bg-emerald-50 text-emerald-700 border border-emerald-200">
                        Approved
                      </span>
                    ) : (
                      <span className="inline-flex items-center px-2 py-0.5 rounded-full text-[10px] font-bold bg-amber-50 text-amber-700 border border-amber-200">
                        Pending
                      </span>
                    )}
                  </div>

                  {/* Actions */}
                  <div className={`flex flex-wrap items-center justify-end gap-2 pt-2 mt-1 border-t ${isDarkMode ? 'border-white/10' : 'border-gray-100'}`}>
                    <button onClick={() => handleOpenDocument(item, 'view')} disabled={isFetchingFile} className={`flex-1 justify-center inline-flex px-2.5 py-1.5 rounded-md text-[11px] font-bold transition-colors ${isDarkMode ? 'text-gray-300 hover:text-white bg-white/5 hover:bg-white/10' : 'text-gray-500 hover:text-blue-600 bg-gray-50 hover:bg-blue-50'}`}>View</button>
                    <button onClick={() => handleOpenDocument(item, 'edit')} disabled={isFetchingFile} className={`flex-1 justify-center inline-flex px-2.5 py-1.5 rounded-md text-[11px] font-bold transition-colors ${isDarkMode ? 'text-amber-400 hover:text-amber-300 bg-amber-500/10 hover:bg-amber-500/20' : 'text-gray-500 hover:text-amber-600 bg-gray-50 hover:bg-amber-50'}`}>Edit</button>
                    <button onClick={() => handleDownload(item)} className={`flex-1 justify-center inline-flex px-2.5 py-1.5 rounded-md text-[11px] font-bold transition-colors border ${isDarkMode ? 'border-white/10 text-emerald-400 bg-emerald-500/10 hover:bg-emerald-500/20' : 'border-gray-200 text-gray-600 hover:text-emerald-700 bg-white hover:bg-emerald-50'}`}>Download</button>
                    <button onClick={() => {setJournalToDelete(item); setIsDeleteModalOpen(true);}} className={`justify-center inline-flex p-1.5 rounded-md transition-colors ${isDarkMode ? 'text-gray-400 hover:text-red-400 bg-white/5 hover:bg-red-500/10' : 'text-gray-500 hover:text-red-600 bg-gray-50 hover:bg-red-50'}`}>
                      <svg className="w-4 h-4" fill="none" stroke="currentColor" viewBox="0 0 24 24"><path strokeLinecap="round" strokeLinejoin="round" strokeWidth="2" d="M19 7l-.867 12.142A2 2 0 0116.138 21H7.862a2 2 0 01-1.995-1.858L5 7m5 4v6m4-6v6m1-10V4a1 1 0 00-1-1h-4a1 1 0 00-1 1v3M4 7h16" /></svg>
                    </button>
                  </div>

                </div>
              ))}
            </div>

          </div>
        )}
      </div>

      {/* GENERATE MODAL */}
      {isGenerateModalOpen && (
        <div className="fixed inset-0 bg-black/70 backdrop-blur-sm z-50 flex items-center justify-center p-4 animate-fade-in">
          <div className={`rounded-2xl shadow-xl w-full max-w-md flex flex-col overflow-hidden border ${isDarkMode ? 'bg-gray-900 border-white/10' : 'bg-white border-gray-200'}`}>
            <div className={`px-6 py-4 flex justify-between items-center border-b ${isDarkMode ? 'border-white/10 bg-black/40' : 'border-gray-100 bg-gray-50'}`}>
              <h2 className={`text-lg font-bold ${textMain}`}>Generate Report</h2>
              <button onClick={() => setIsGenerateModalOpen(false)} className={`${textMuted} hover:text-white hover:bg-white/10 p-1.5 rounded-md`}><svg className="w-4 h-4" fill="none" stroke="currentColor" viewBox="0 0 24 24"><path strokeLinecap="round" strokeLinejoin="round" strokeWidth="2" d="M6 18L18 6M6 6l12 12" /></svg></button>
            </div>
            <form onSubmit={handleGenerate} className="p-6 flex flex-col gap-5">
              <div className="grid grid-cols-2 gap-4">
                <div>
                  <label className={`block text-[11px] font-bold uppercase tracking-wider mb-1.5 ${textMuted}`}>Month</label>
                  <select value={modalMonth} onChange={(e) => handleModalMonthChange(e.target.value)} className={`w-full px-3 py-2 rounded-lg text-[13px] font-medium outline-none transition-colors border ${bgInput} ${theme.ring}`}>
                    <option value="all">All</option>
                    {['January','February','March','April','May','June','July','August','September','October','November','December'].map((m, i) => (<option key={i} value={i.toString()}>{m}</option>))}
                  </select>
                </div>
                <div>
                  <label className={`block text-[11px] font-bold uppercase tracking-wider mb-1.5 ${textMuted}`}>Year</label>
                  <select value={modalYear} onChange={(e) => handleModalYearChange(e.target.value)} className={`w-full px-3 py-2 rounded-lg text-[13px] font-medium outline-none transition-colors border ${bgInput} ${theme.ring}`}>
                    <option value="all">All</option>
                    {availableYears.map(year => <option key={year} value={year.toString()}>{year}</option>)}
                  </select>
                </div>
              </div>
              <div>
                <label className={`block text-[11px] font-bold uppercase tracking-wider mb-1.5 ${textMuted}`}>Select Week</label>
                <select value={selectedWeekId} onChange={(e) => setSelectedWeekId(e.target.value)} required disabled={filteredModalWeeks.length === 0} className={`w-full px-3 py-2 rounded-lg text-[13px] font-medium outline-none transition-colors border ${bgInput} ${theme.ring} disabled:opacity-50`}>
                  <option value="" disabled>{filteredModalWeeks.length === 0 ? "No logs for this filter" : "Choose a week..."}</option>
                  {filteredModalWeeks.map((week) => (<option key={week.id} value={week.id}>{week.label} ({week.logs.length} Logs){savedDateRangeSet.has(week.dateRangeString.trim()) ? ' - Saved' : ''}</option>))}
                </select>
              </div>
              <div className={`pt-2 flex justify-end gap-2 mt-2 border-t ${isDarkMode ? 'border-white/10' : 'border-gray-100'}`}>
                <button type="button" onClick={() => setIsGenerateModalOpen(false)} className={`px-4 py-2 rounded-lg font-bold text-xs transition-colors ${isDarkMode ? 'text-gray-300 bg-white/5 hover:bg-white/10' : 'text-gray-600 bg-gray-100 hover:bg-gray-200'}`}>Cancel</button>
                <button type="submit" disabled={isGenerating || !hasValidWeekSelection} className={`px-5 py-2 rounded-lg font-bold text-xs text-white shadow-sm flex items-center gap-1.5 ${theme.primary} disabled:opacity-50`}>{isGenerating ? 'Generating...' : 'Generate'}</button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* MOBILE RESPONSIVE A4 DOCUMENT VIEWER */}
      {isResultModalOpen && (
        <div className="fixed inset-0 bg-black/80 backdrop-blur-sm z-40 flex flex-col p-2 sm:p-6 animate-fade-in">
          <div className={`rounded-xl shadow-2xl w-full max-w-5xl mx-auto flex flex-col h-full overflow-hidden border ${isDarkMode ? 'bg-gray-900 border-white/10' : 'bg-gray-200 border-gray-400'}`}>
            
            {/* Toolbar Header */}
            <div className={`px-4 py-3 flex justify-between items-center border-b shrink-0 shadow-sm ${isDarkMode ? 'bg-black/60 border-white/10' : 'bg-gray-100 border-gray-300'}`}>
              <h3 className={`text-sm sm:text-base font-bold flex items-center gap-2 ${textMain}`}>
                {documentMode === 'view' ? 'Viewing Document' : editingJournal ? 'Editing Document' : 'Generated Document'}
                {documentMode === 'view' && <span className={`text-[10px] px-1.5 py-0.5 rounded uppercase tracking-wide ${isDarkMode ? 'bg-white/10 text-gray-300' : 'bg-gray-200 text-gray-600'}`}>Read Only</span>}
              </h3>
              <div className="flex gap-2">
                <button onClick={() => { setIsResultModalOpen(false); setEditingJournal(null); }} className={`px-3 py-1.5 rounded-lg font-bold text-xs transition-colors ${isDarkMode ? 'text-gray-300 hover:bg-white/10' : 'text-gray-600 hover:bg-gray-200'}`}>Close</button>
                {documentMode === 'view' ? (
                  <button onClick={() => setDocumentMode('edit')} className={`px-4 py-1.5 rounded-lg font-bold text-xs text-white shadow-sm flex items-center gap-1.5 ${theme.primary}`}>Edit</button>
                ) : (
                  <button onClick={() => setIsSaveModalOpen(true)} className={`px-4 py-1.5 rounded-lg font-bold text-xs text-white shadow-sm flex items-center gap-1.5 ${theme.primary}`}>{editingJournal ? 'Save Updates' : 'Save Document'}</button>
                )}
              </div>
            </div>

            {/* The "Paper" Container */}
            <div className="flex-1 overflow-y-auto p-2 sm:p-8 flex justify-center custom-scrollbar">
              <div
                className="bg-white shadow-xl border border-gray-300 shrink-0 mx-auto transition-all"
                style={{
                  width: '100%', maxWidth: '210mm', minHeight: '297mm', padding: 'clamp(1.25rem, 4vw, 2.5rem)', fontFamily: 'Arial, Calibri, sans-serif', color: 'black'
                }}
              >
                <div className="p-4 sm:p-6 min-h-[260mm] flex flex-col justify-between">
                  <div>
                    {/* CPSU Letterhead */}
                    <div className="flex items-center justify-center gap-3 sm:gap-4 mb-5">
                      <img src="/Central_Philippines_State_University_Logo.jpg" alt="CPSU Logo" className="w-12 h-12 sm:w-14 sm:h-14 object-contain shrink-0" />
                      <div className="text-center leading-tight">
                        <p className="text-[11px] sm:text-xs text-slate-900">Republic of the Philippines</p>
                        <p className="text-xs sm:text-sm font-bold text-[#4D9434]">CENTRAL PHILIPPINES STATE UNIVERSITY</p>
                        <p className="text-[11px] sm:text-xs text-slate-900">San Carlos Campus</p>
                        <p className="text-[11px] sm:text-xs text-slate-900">San Carlos City, Negros Occidental</p>
                      </div>
                      <img
                        src={getDepartmentLogoPath(department || profile?.department)}
                        alt="College Logo"
                        className="w-12 h-12 sm:w-14 sm:h-14 object-contain shrink-0"
                      />
                    </div>

                    <h1 className="text-center text-sm sm:text-base font-bold uppercase mb-6">WEEKLY PROGRESS REPORT</h1>

                    {/* Responsive Header Grid */}
                    <div className="mb-6 text-[12px] sm:text-[13px] flex flex-col gap-1.5">
                      <div className="flex items-center">
                        <span className="w-28 shrink-0 font-bold">Student&rsquo;s Name</span>
                        <span className="mr-2 font-bold">:</span>
                        <span className="flex-1">{profile?.first_name} {profile?.last_name}</span>
                      </div>
                      <div className="flex flex-wrap items-center gap-y-1">
                        <div className="flex items-center w-full sm:w-[44%]">
                          <span className="w-28 shrink-0 font-bold">Week #</span>
                          <span className="mr-2 font-bold">:</span>
                          <input type="text" value={generatedReport.weekNumber} onChange={(e) => setGeneratedReport({ ...generatedReport, weekNumber: e.target.value })} readOnly={documentMode === 'view'} className={`w-14 border-b outline-none text-black bg-transparent ${documentMode === 'view' ? 'border-transparent' : 'border-gray-400 focus:border-blue-500'}`} />
                        </div>
                        <div className="flex items-center w-full sm:w-[56%]">
                          <span className="mr-2 font-bold shrink-0">Inclusive Dates:</span>
                          <input type="text" value={generatedReport.inclusiveDates} onChange={(e) => setGeneratedReport({ ...generatedReport, inclusiveDates: e.target.value })} readOnly={documentMode === 'view'} className={`w-full sm:w-[170px] border-b outline-none text-black bg-transparent ${documentMode === 'view' ? 'border-transparent' : 'border-gray-400 focus:border-blue-500'}`} />
                        </div>
                      </div>
                    </div>

                    {/* Content Sections */}
                    <div className="mb-6">
                      <h3 className="text-[13px] sm:text-[14px] mb-2 font-bold">Activities:</h3>
                      <textarea
                        value={generatedReport.activities}
                        onChange={(e) => setGeneratedReport({ ...generatedReport, activities: e.target.value })}
                        rows="6"
                        readOnly={documentMode === 'view'}
                        className={`w-full outline-none resize-none text-[12px] sm:text-[13px] leading-relaxed bg-transparent text-black ${documentMode === 'view' ? 'border-transparent' : 'border border-gray-300 p-2 focus:border-blue-500 rounded'}`}
                        style={{ textIndent: '2rem' }}
                      />
                    </div>

                    <div className="mb-6">
                      <h3 className="text-[13px] sm:text-[14px] mb-2 font-bold">Learning Experience:</h3>
                      <textarea
                        value={generatedReport.learnings}
                        onChange={(e) => setGeneratedReport({ ...generatedReport, learnings: e.target.value })}
                        rows="8"
                        readOnly={documentMode === 'view'}
                        className={`w-full outline-none resize-none text-[12px] sm:text-[13px] leading-relaxed bg-transparent text-black ${documentMode === 'view' ? 'border-transparent' : 'border border-gray-300 p-2 focus:border-blue-500 rounded'}`}
                        style={{ textIndent: '2rem' }}
                      />
                    </div>
                  </div>

                  {/* CPSU Signature Footer Block */}
                  <div className="pt-8 text-[12px] sm:text-[13px] text-slate-900">
                    <div className="mb-6">
                      <p className="mb-6">Prepared by:</p>
                      <div className="inline-block text-center">
                        <p className="font-bold uppercase underline underline-offset-4">
                          {`${profile?.first_name || ''} ${profile?.last_name || ''}`.trim() || 'STUDENT INTERN'}
                        </p>
                        <p className="mt-1">Signature</p>
                      </div>
                    </div>

                    <div className="flex justify-end mt-4">
                      <div className="inline-block text-left">
                        <div className="flex items-center gap-5">
                          <span className="shrink-0">Noted:</span>
                          <div className="inline-flex flex-col items-center text-center min-w-[150px]">
                            {editingJournal?.approval_status === 'approved' && editingJournal?.supervisor_esign_url && (
                              <img
                                src={editingJournal.supervisor_esign_url}
                                alt="Supervisor E-Signature"
                                className="h-9 object-contain -mb-3.5 relative z-0 pointer-events-none select-none"
                              />
                            )}
                            <p className={`relative z-10 font-bold uppercase ${editingJournal?.approval_status === 'approved' && editingJournal?.approved_by_name ? 'underline underline-offset-4' : ''} ${editingJournal?.approval_status === 'approved' && editingJournal?.supervisor_esign_url ? '' : 'mt-5'}`}>
                              {editingJournal?.approval_status === 'approved' && editingJournal?.approved_by_name
                                ? editingJournal.approved_by_name
                                : '____________________________'}
                            </p>
                          </div>
                        </div>
                        <p className="mt-1 whitespace-nowrap">Name &amp; Signature of Company&rsquo;s Coordinator</p>
                      </div>
                    </div>
                  </div>
                </div>
              </div>
            </div>
          </div>
        </div>
      )}

      {isSaveModalOpen && (
        <div className="fixed inset-0 bg-black/70 backdrop-blur-sm z-[60] flex items-center justify-center p-4 animate-fade-in">
          <div className={`rounded-2xl shadow-xl w-full max-w-sm flex flex-col overflow-hidden border ${isDarkMode ? 'bg-gray-900 border-white/10' : 'bg-white border-gray-200'}`}>
            <div className={`px-6 py-4 border-b ${isDarkMode ? 'border-white/10 bg-black/40' : 'border-gray-100 bg-gray-50'}`}>
              <h3 className={`text-base font-bold ${textMain}`}>{editingJournal ? 'Update Report' : 'Save Report'}</h3>
            </div>
            <div className="p-6">
              <label className={`block text-[11px] font-bold uppercase tracking-wider mb-2 ${textMuted}`}>File Name</label>
              <div className={`flex items-center border rounded-lg px-3 shadow-sm transition-colors ${bgInput} ${theme.ring}`}>
                 <input type="text" value={customFileName} onChange={(e) => setCustomFileName(e.target.value)} placeholder="e.g. Week_1" className="py-2 bg-transparent outline-none font-medium text-[13px] w-full" />
                 <span className={`font-bold text-xs select-none ${textMuted}`}>.docx</span>
              </div>
            </div>
            <div className={`px-6 py-4 flex justify-end gap-2 border-t ${isDarkMode ? 'border-white/10' : 'border-gray-100'}`}>
              <button onClick={() => setIsSaveModalOpen(false)} className={`px-4 py-1.5 rounded-lg font-bold text-xs transition-colors ${isDarkMode ? 'text-gray-300 bg-white/5 hover:bg-white/10' : 'text-gray-600 bg-gray-100 hover:bg-gray-200'}`}>Cancel</button>
              <button onClick={handleSaveToSupabase} disabled={isSaving || !customFileName.trim()} className={`px-5 py-1.5 rounded-lg font-bold text-xs text-white shadow-sm ${theme.primary} disabled:opacity-50`}>{isSaving ? 'Saving...' : 'Confirm'}</button>
            </div>
          </div>
        </div>
      )}

      {isDeleteModalOpen && (
        <div className="fixed inset-0 bg-black/70 backdrop-blur-sm z-[100] flex items-center justify-center p-4 animate-fade-in">
          <div className={`rounded-2xl shadow-xl w-full max-w-[300px] flex flex-col p-6 text-center items-center border ${isDarkMode ? 'bg-gray-900 border-white/10' : 'bg-white border-gray-200'}`}>
            <div className="w-12 h-12 rounded-full bg-red-500/20 border border-red-500/30 text-red-500 flex items-center justify-center mb-4"><svg className="w-6 h-6" fill="none" stroke="currentColor" viewBox="0 0 24 24"><path strokeLinecap="round" strokeLinejoin="round" strokeWidth="2" d="M19 7l-.867 12.142A2 2 0 0116.138 21H7.862a2 2 0 01-1.995-1.858L5 7m5 4v6m4-6v6m1-10V4a1 1 0 00-1-1h-4a1 1 0 00-1 1v3M4 7h16" /></svg></div>
            <h3 className={`text-lg font-bold mb-2 ${textMain}`}>Delete Report?</h3>
            <p className={`text-xs mb-6 ${textMuted}`}>Remove "{journalToDelete?.file_name}"?</p>
            <div className="w-full flex gap-2">
              <button onClick={() => setIsDeleteModalOpen(false)} className={`flex-1 py-2 rounded-lg font-bold text-xs transition-colors ${isDarkMode ? 'text-gray-300 bg-white/5 hover:bg-white/10' : 'text-gray-600 bg-gray-100 hover:bg-gray-200'}`}>Cancel</button>
              <button onClick={confirmDelete} disabled={isDeleting} className="flex-1 py-2 rounded-lg font-bold text-xs text-white bg-red-600 hover:bg-red-500 disabled:opacity-50">{isDeleting ? '...' : 'Delete'}</button>
            </div>
          </div>
        </div>
      )}
      <style>{`.custom-scrollbar::-webkit-scrollbar { width: 6px; } .custom-scrollbar::-webkit-scrollbar-track { background: transparent; } .custom-scrollbar::-webkit-scrollbar-thumb { background-color: #cbd5e1; border-radius: 10px; }`}</style>
    </div>
  );
}

export default Journal;