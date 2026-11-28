// src/types.ts
export interface CorrelationAnalyticsSettings {
  diaryFolder: string;
  workoutsFolder: string;
  socialLimitMin: number;
  valuesCompassPath: string;
  readingLogPath: string;
}

export const DEFAULT_SETTINGS: CorrelationAnalyticsSettings = {
  diaryFolder: "Ежедневник",
  workoutsFolder: "Знания",
  socialLimitMin: 30,
  valuesCompassPath: "_system/values-compass.json",
  readingLogPath: "_system/reading-log.json",
};

export type AnalyticsTabId =
  | "overview"
  | "diary"
  | "health"
  | "english"
  | "projects";

export type ConfidenceLevel = "stable" | "preliminary";

export interface WorkoutDayMetrics {
  sessionsCount: number;
  durationMin: number | null;
  setsCount: number;
  totalReps: number;
  totalHoldSec: number;
  weightedSetsCount: number;
  tonnageKg: number;
  difficulty: number | null; // 1..5 (из frontmatter или фолбэк-оценка)
}

export interface DailyRecord {
  dateISO: string;
  score: number | null;
  energy: number | null;
  sleepHours: number | null;
  calories: number | null;
  protein: number | null; // белки_г
  fats: number | null; // жиры_г
  carbs: number | null; // углеводы_г
  weight: number | null;
  pagesRead: number | null;
  screenHours: number | null;
  steps: number | null;
  focusHours: number | null; // из глубокая_работа_мин / глубокая_работа_часов / фокус_по_целям
  socialMinutes: number | null; // соцсети_мин
  valuesActionsCount: number | null; // кол-во ценностных действий из _system/values-compass.json
  dayProgressPct: number | null; // прогресс_дня_процент (или расчёт по цели_дня)
  dayGoalsCount: number | null; // количество задач в цели_дня
  srCardsReviewed: number | null; // карточек_пройдено (my-sr-trainer)
  grammarExercises: number | null; // грамматика_упражнений (my-grammar-trainer)
  bedtimeHour: number | null; // отбой в часах с непрерывной шкалой (00:30 -> 24.5)
  wakeupHour: number | null; // подъём в часах (07:30 -> 7.5)
  workoutDurationMin: number | null; // длительность_мин из Знания/Тренировка *.md
  workoutSetsCount: number | null; // число подходов в день тренировки
  workoutTotalReps: number | null; // сумма повторений в день тренировки
  workoutTonnageKg: number | null; // тоннаж доп. веса (повторы * доп_вес_кг)
  workoutDifficulty: number | null; // сложность_тренировки (1–5)
  studyFocusHours: number | null; // фокус по проектам Учёбы (ч)
  threeDFocusHours: number | null; // фокус по проектам 3D (ч)
  bedtime: string | null;
  wakeup: string | null;
  habits: {
    nofap: boolean | null;
    тренировка: boolean | null;
    чтение: boolean | null;
    режим_сна: boolean | null;
    диета: boolean | null;
    без_соцсетей: boolean | null;
    момент_присутствия: boolean | null;
  };
}

export type MetricGroup =
  | "nutrition"
  | "body"
  | "sleep"
  | "wellbeing"
  | "activity"
  | "focus"
  | "digital"
  | "reading"
  | "discipline"
  | "values"
  | "learning"
  | "planning";

export type NumericMetricKey = keyof Omit<
  DailyRecord,
  "dateISO" | "habits" | "bedtime" | "wakeup"
>;

export type HabitMetricKey = keyof DailyRecord["habits"];

export type WhitelistSourceType = "numeric" | "habit";

export type PairDirection = "→" | "↔";

export interface WhitelistPairSpec {
  id: string;
  leftKey: NumericMetricKey | HabitMetricKey;
  leftType: WhitelistSourceType;
  leftGroup: MetricGroup;
  leftLabel: string;
  rightKey: NumericMetricKey;
  rightGroup: MetricGroup;
  rightLabel: string;
  rightUnit: string;
  direction: PairDirection;
  lagDays: number;
  label: string;
  rationale: string;
}

export type ExerciseLoadType = "bw" | "weighted" | "unspec";

export interface ExerciseVariantSpec {
  key: string;
  name: string;
  variant: string;
  loadType: ExerciseLoadType;
  weight: number | null;
  loadSortOrder: number;
}

export interface RecordDayMetricRow {
  key: string;
  label: string;
  unit: string;
  kind: "numeric" | "habit_pct";
  higherIsBetter: boolean;
  avgRecordDays: number | null;
  avgOtherDays: number | null;
  delta: number | null;
  countRecordDays: number;
  countOtherDays: number;
  lowSample: boolean;
  conclusion: string;
}

export type TargetMetricKey = "score" | "energy" | "focusHours";

export interface RecordDaysReport {
  totalRecordDaysInPeriod: number;
  totalWorkoutDaysInPeriod: number;
  totalBaselineDaysInPeriod: number;
  comparisonBaseline: "workout_days" | "all_days";
  lowSampleOverall: boolean;
  rows: RecordDayMetricRow[];
}

export interface ScatterPoint {
  x: number;
  y: number;
  dateISO: string;
}

export interface MetricCorrelation {
  id: string;
  metricA: string;
  metricB: string;
  r: number;
  sampleCount: number;
  label: string;
  interpretation: string;
  points: ScatterPoint[];
  kind?: "correlation" | "mean_diff";
  direction?: PairDirection;
  lagDays?: number;
  valueBadge?: string;
  strengthLabel?: string;
  isSignificant?: boolean;
  isPositive?: boolean;
  domains?: AnalyticsTabId[];
  confidence?: ConfidenceLevel;
}

export interface HabitImpact {
  habitKey: string;
  habitName: string;
  targetMetric: TargetMetricKey;
  avgWhenTrue: number;
  avgWhenFalse: number;
  delta: number;
  countTrue: number;
  countFalse: number;
  summary: string;
  domains?: AnalyticsTabId[];
}

export interface LagImpact {
  factorLabel: string;
  targetLabel: string;
  deltaOrR: string;
  isPositive: boolean;
  sampleCount: number;
  description: string;
  domains?: AnalyticsTabId[];
}

export interface AttentionPoint {
  id: string;
  domain: Exclude<AnalyticsTabId, "overview">;
  severity: "high" | "medium";
  title: string;
  recentCount14d: number;
  recentWindowDays: number;
  summary: string;
  effects: Array<{
    metricLabel: string;
    deltaText: string;
    detail: string;
  }>;
  sampleCount: number;
  confidence: ConfidenceLevel;
}

export interface ThresholdInsight {
  id: string;
  domains: AnalyticsTabId[];
  conditionLabel: string;
  baselineLabel: string;
  targetLabel: string;
  avgCondition: number;
  avgBaseline: number;
  delta: number;
  unit: string;
  higherIsBetter: boolean;
  isPositiveEffect: boolean;
  countCondition: number;
  countBaseline: number;
  lagDays: number;
  confidence: ConfidenceLevel;
  summary: string;
}

export interface DomainOverviewStats {
  avgScore: number | null;
  avgEnergy: number | null;
  avgSleep: number | null;
  avgFocusHours: number | null;
  avgStudyFocusHours: number | null;
  avgThreeDFocusHours: number | null;
  avgCalories: number | null;
  avgProtein: number | null;
  avgWeight: number | null;
  avgWorkoutDifficulty: number | null;
  avgWorkoutDuration: number | null;
  avgPagesRead: number | null;
  avgGrammar: number | null;
  avgSrCards: number | null;
  studyFocusDays: number;
  threeDFocusDays: number;
}

export interface SocialLimitInsight {
  metric: TargetMetricKey;
  metricLabel: string;
  avgUnderLimit: number;
  avgOverLimit: number;
  delta: number;
  daysUnder: number;
  daysOver: number;
  summary: string;
}

export interface SocialStats {
  daysTracked: number;
  avgSocialMinutes: number | null;
  maxSocialMinutes: number | null;
  daysWithinLimit: number;
  daysOverLimit: number;
  percentWithinLimit: number;
}

export interface AnalyticsReport {
  periodDays: number;
  totalRecords: number;
  topCorrelations: MetricCorrelation[];
  insufficientWhitelistedCount?: number;
  topHabitImpacts: HabitImpact[];
  lagImpacts: LagImpact[];
  socialLimitInsights: SocialLimitInsight[];
  socialStats: SocialStats;
  recordDaysReport: RecordDaysReport;
  attentionPoints: AttentionPoint[];
  thresholdInsights: ThresholdInsight[];
  overviewStats: DomainOverviewStats;
}