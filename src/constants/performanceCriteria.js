export const PERFORMANCE_RATING_SCALE = [
  {
    rating: 1,
    descriptive: 'Poor',
    description: 'Did not meet job requirements. Significant performance improvement urgently needed.',
    equivalent: '70-74',
  },
  {
    rating: 2,
    descriptive: 'Unsatisfactory',
    description: 'Met minimum job requirements. Work improvement plan was needed to bring performance to a satisfactory level.',
    equivalent: '75-81',
  },
  {
    rating: 3,
    descriptive: 'Satisfactory',
    description: 'Met normal job requirements with few exceptions. Improvements in performance needed in one or more elements.',
    equivalent: '82-88',
  },
  {
    rating: 4,
    descriptive: 'Very Satisfactory',
    description: 'Fully met job requirements. Performance was what was expected of a person in his/her position.',
    equivalent: '89-94',
  },
  {
    rating: 5,
    descriptive: 'Excellent',
    description: 'Exceeded job requirements. Student performance was impressive, exceeded what is normally expected in this position.',
    equivalent: '95-100',
  },
  {
    rating: 'NA',
    descriptive: '',
    description: 'Not Applicable',
    equivalent: '',
  },
];

export const PERFORMANCE_CRITERIA_SECTIONS = [
  {
    key: 'work_habits',
    title: 'WORK HABITS',
    totalLabel: 'Work Habits Total/Average',
    items: [
      { id: 'wh_1', number: 1, text: 'Punctual' },
      { id: 'wh_2', number: 2, text: 'Reports regularly' },
      { id: 'wh_3', number: 3, text: 'Performs tasks without much supervision' },
      { id: 'wh_4', number: 4, text: 'Practices self-discipline in his/her work' },
      { id: 'wh_5', number: 5, text: 'Consistently sought new challenges and asked for additional work assignments' },
      { id: 'wh_6', number: 6, text: 'Demonstrates dedication and commitment to the tasks assigned to him/her' },
      {
        id: 'wh_7',
        number: 7,
        text: 'Receptive to constructive criticism and advice and willing to explore personal strengths and areas for improvement',
      },
    ],
  },
  {
    key: 'work_skills',
    title: 'WORK SKILLS',
    totalLabel: 'Work Skills Total/Average',
    items: [
      { id: 'ws_1', number: 1, text: 'Demonstrates the ability to operate machines/tools/equipment needed on the job' },
      { id: 'ws_2', number: 2, text: 'Handles the details of the work assigned to him/her' },
      {
        id: 'ws_3',
        number: 3,
        text: 'Shows flexibility (whenever the need arises) in the process of going through his/her task',
      },
      { id: 'ws_4', number: 4, text: 'Manifests thoroughness and precise attention to details' },
      {
        id: 'ws_5',
        number: 5,
        text: 'Fully understands the linkage or connection between his/her task to previous, intervening and subsequent tasks',
      },
      { id: 'ws_6', number: 6, text: 'Usually comes up with sound suggestions to problems' },
    ],
  },
  {
    key: 'social_skills',
    title: 'SOCIAL SKILLS',
    totalLabel: 'Social Skills Total/Average',
    items: [
      { id: 'ss_1', number: 1, text: 'Shows tact in dealing with different people he/she comes in contact with' },
      { id: 'ss_2', number: 2, text: 'Shows respect and courtesy in dealing with peers and superiors' },
      { id: 'ss_3', number: 3, text: 'Willingly helps others (whenever necessary) in the performance of their tasks' },
      { id: 'ss_4', number: 4, text: 'Is capable of learning from and listening to co-workers' },
      {
        id: 'ss_5',
        number: 5,
        text: 'Shows appreciation and gratitude for any form of assistance granted to him/her by others',
      },
      { id: 'ss_6', number: 6, text: 'Shows poise, self-confidence and is always well – groomed' },
      { id: 'ss_7', number: 7, text: 'Shows emotional maturity' },
    ],
  },
];

export const TOTAL_CRITERIA_COUNT = PERFORMANCE_CRITERIA_SECTIONS.reduce(
  (sum, section) => sum + section.items.length,
  0
);

export function getDescriptiveRating(average) {
  const num = Number(average);
  if (!Number.isFinite(num) || num <= 0) return '';
  if (num < 1.5) return 'Poor';
  if (num < 2.5) return 'Unsatisfactory';
  if (num < 3.5) return 'Satisfactory';
  if (num < 4.5) return 'Very Satisfactory';
  return 'Excellent';
}

export function formatTotalAverageCell(total, average, count, naCount = 0) {
  if (count > 0) {
    return `${total} / ${Number(average).toFixed(2)}`;
  }
  if (naCount > 0) {
    return 'N/A';
  }
  return '';
}

export function computePerformanceSummary(ratings = {}) {
  const sections = {};
  let overallTotal = 0;
  let overallCount = 0;
  let overallNaCount = 0;

  PERFORMANCE_CRITERIA_SECTIONS.forEach((section) => {
    let total = 0;
    let count = 0;
    let naCount = 0;

    section.items.forEach((item) => {
      const val = ratings?.[item.id];
      if (val === 'NA') {
        naCount += 1;
      } else {
        const numeric = Number(val);
        if (Number.isInteger(numeric) && numeric >= 1 && numeric <= 5) {
          total += numeric;
          count += 1;
        }
      }
    });

    const average = count > 0 ? Number((total / count).toFixed(2)) : 0;
    sections[section.key] = {
      total,
      count,
      naCount,
      average,
      formatted: formatTotalAverageCell(total, average, count, naCount),
    };

    overallTotal += total;
    overallCount += count;
    overallNaCount += naCount;
  });

  const overallAverage = overallCount > 0 ? Number((overallTotal / overallCount).toFixed(2)) : 0;
  const descriptiveRating = getDescriptiveRating(overallAverage);

  return {
    sections,
    overallTotal,
    overallCount,
    overallNaCount,
    overallAverage,
    answeredCount: overallCount + overallNaCount,
    totalCriteria: TOTAL_CRITERIA_COUNT,
    descriptiveRating,
    formattedOverall: formatTotalAverageCell(overallTotal, overallAverage, overallCount, overallNaCount),
  };
}

export const PERFORMANCE_RATINGS_SQL_SNIPPET = `CREATE TABLE IF NOT EXISTS public.performance_ratings (
  id BIGINT GENERATED BY DEFAULT AS IDENTITY PRIMARY KEY,
  student_id UUID NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
  supervisor_id UUID NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
  company_id BIGINT REFERENCES public.companies(id) ON DELETE SET NULL,
  student_name TEXT NOT NULL,
  course TEXT,
  company_name TEXT,
  company_address TEXT,
  contact_person TEXT,
  contact_no TEXT,
  training_from TEXT,
  training_to TEXT,
  rendered_hours TEXT,
  ratings JSONB NOT NULL DEFAULT '{}'::jsonb,
  work_habits_total INTEGER DEFAULT 0,
  work_habits_average NUMERIC(4,2) DEFAULT 0,
  work_skills_total INTEGER DEFAULT 0,
  work_skills_average NUMERIC(4,2) DEFAULT 0,
  social_skills_total INTEGER DEFAULT 0,
  social_skills_average NUMERIC(4,2) DEFAULT 0,
  overall_total INTEGER DEFAULT 0,
  overall_average NUMERIC(4,2) DEFAULT 0,
  descriptive_rating TEXT,
  comments_suggestions TEXT,
  strengths TEXT,
  needs_improvement TEXT,
  recommendations TEXT,
  rater_name TEXT,
  rater_position TEXT DEFAULT 'Company Supervisor',
  rater_esign_url TEXT,
  created_at TIMESTAMPTZ DEFAULT timezone('utc'::text, now()) NOT NULL,
  updated_at TIMESTAMPTZ DEFAULT timezone('utc'::text, now()) NOT NULL,
  CONSTRAINT performance_ratings_student_supervisor_unique UNIQUE (student_id, supervisor_id)
);
ALTER TABLE public.performance_ratings ENABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS "Read performance ratings by role" ON public.performance_ratings;
CREATE POLICY "Read performance ratings by role" ON public.performance_ratings FOR SELECT TO authenticated USING (lower(trim(coalesce(public.current_user_role(), ''))) IN ('admin', 'coordinator') OR supervisor_id = auth.uid() OR (lower(trim(coalesce(public.current_user_role(), ''))) = 'supervisor' AND company_id = public.current_user_company_id()) OR student_id = auth.uid());
DROP POLICY IF EXISTS "Supervisors insert performance ratings" ON public.performance_ratings;
CREATE POLICY "Supervisors insert performance ratings" ON public.performance_ratings FOR INSERT TO authenticated WITH CHECK (lower(trim(coalesce(public.current_user_role(), ''))) = 'admin' OR (lower(trim(coalesce(public.current_user_role(), ''))) = 'supervisor' AND supervisor_id = auth.uid() AND (company_id IS NULL OR company_id = public.current_user_company_id())));
DROP POLICY IF EXISTS "Supervisors update performance ratings" ON public.performance_ratings;
CREATE POLICY "Supervisors update performance ratings" ON public.performance_ratings FOR UPDATE TO authenticated USING (lower(trim(coalesce(public.current_user_role(), ''))) = 'admin' OR (lower(trim(coalesce(public.current_user_role(), ''))) = 'supervisor' AND supervisor_id = auth.uid())) WITH CHECK (lower(trim(coalesce(public.current_user_role(), ''))) = 'admin' OR (lower(trim(coalesce(public.current_user_role(), ''))) = 'supervisor' AND supervisor_id = auth.uid() AND (company_id IS NULL OR company_id = public.current_user_company_id())));
DROP POLICY IF EXISTS "Supervisors delete performance ratings" ON public.performance_ratings;
CREATE POLICY "Supervisors delete performance ratings" ON public.performance_ratings FOR DELETE TO authenticated USING (lower(trim(coalesce(public.current_user_role(), ''))) = 'admin' OR (lower(trim(coalesce(public.current_user_role(), ''))) = 'supervisor' AND supervisor_id = auth.uid()));
NOTIFY pgrst, 'reload schema';`;

export function isMissingPerformanceTableError(error) {
  if (!error) return false;
  const msg = (error.message || '').toLowerCase();
  return (
    error.code === '42P01' ||
    error.code === 'PGRST205' ||
    msg.includes('performance_ratings') ||
    msg.includes('schema cache')
  );
}

export function getPerformanceDocxFilename(studentName) {
  const safeName = (studentName || 'Student').replace(/[^a-z0-9]+/gi, '_').replace(/^_|_$/g, '');
  return `Performance_Rating_${safeName || 'Student'}.docx`;
}

