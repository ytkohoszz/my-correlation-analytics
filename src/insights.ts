import {
  AnalyticsTabId,
  AttentionPoint,
  ConfidenceLevel,
  DailyRecord,
  DomainOverviewStats,
  NumericMetricKey,
  ThresholdInsight,
} from "./types";

function parseDateMs(iso: string): number {
  const parts = iso.split("-").map(Number);
  if (parts.length === 3 && parts[0] && parts[1] && parts[2]) {
    return Date.UTC(parts[0], parts[1] - 1, parts[2]);
  }
  return 0;
}

function addDaysISO(iso: string, days: number): string {
  if (days === 0) return iso;
  const ms = parseDateMs(iso);
  if (!ms) return "";
  const d = new Date(ms + days * 86400000);
  const y = d.getUTCFullYear();
  const m = String(d.getUTCMonth() + 1).padStart(2, "0");
  const day = String(d.getUTCDate()).padStart(2, "0");
  return `${y}-${m}-${day}`;
}

function round1(v: number): number {
  return Math.round(v * 10) / 10;
}

function avgOf(vals: number[]): number | null {
  if (vals.length === 0) return null;
  return round1(vals.reduce((a, b) => a + b, 0) / vals.length);
}

function getConfidence(
  countA: number,
  countB: number
): ConfidenceLevel {
  const total = countA + countB;
  return total >= 28 && countA >= 6 && countB >= 6 ? "stable" : "preliminary";
}

function formatDeltaUnit(delta: number, unit: string): string {
  const absVal = Math.abs(delta);
  const sign = delta > 0 ? "+" : "−";
  if (unit === "%") {
    return `${sign}${Math.round(absVal)}%`;
  }
  if (unit === "повт." || unit === "стр." || unit === "упр." || unit === "шт" || unit === "подх.") {
    const valStr = absVal >= 10 ? String(Math.round(absVal)) : absVal.toFixed(1);
    return `${sign}${valStr} ${unit}`;
  }
  return `${sign}${absVal.toFixed(1)} ${unit}`;
}

function formatValUnit(val: number, unit: string): string {
  if (unit === "%") return `${Math.round(val)}%`;
  if (unit === "повт." || unit === "стр." || unit === "упр." || unit === "шт") {
    return `${Math.round(val)} ${unit}`;
  }
  return `${val.toFixed(1)} ${unit}`;
}

export function computeOverviewStats(slice: DailyRecord[]): DomainOverviewStats {
  const collect = (fn: (r: DailyRecord) => number | null): number[] => {
    const out: number[] = [];
    for (const r of slice) {
      const v = fn(r);
      if (v !== null && Number.isFinite(v)) out.push(v);
    }
    return out;
  };

  const studyPos = collect((r) =>
    r.studyFocusHours !== null && r.studyFocusHours > 0 ? r.studyFocusHours : null
  );
  const threeDPos = collect((r) =>
    r.threeDFocusHours !== null && r.threeDFocusHours > 0
      ? r.threeDFocusHours
      : null
  );

  return {
    avgScore: avgOf(collect((r) => r.score)),
    avgEnergy: avgOf(collect((r) => r.energy)),
    avgSleep: avgOf(collect((r) => r.sleepHours)),
    avgFocusHours: avgOf(collect((r) => r.focusHours)),
    avgStudyFocusHours: avgOf(studyPos),
    avgThreeDFocusHours: avgOf(threeDPos),
    avgCalories: avgOf(collect((r) => r.calories)),
    avgProtein: avgOf(collect((r) => r.protein)),
    avgWeight: avgOf(collect((r) => r.weight)),
    avgWorkoutDifficulty: avgOf(collect((r) => r.workoutDifficulty)),
    avgWorkoutDuration: avgOf(collect((r) => r.workoutDurationMin)),
    avgPagesRead: avgOf(collect((r) => r.pagesRead)),
    avgGrammar: avgOf(collect((r) => r.grammarExercises)),
    avgSrCards: avgOf(collect((r) => r.srCardsReviewed)),
    studyFocusDays: studyPos.length,
    threeDFocusDays: threeDPos.length,
  };
}

interface TargetSpec {
  key: NumericMetricKey;
  label: string;
  unit: string;
  higherIsBetter: boolean;
  minDelta: number;
  lagDays?: number;
  domains?: AnalyticsTabId[];
}

interface BucketRule {
  id: string;
  domains: AnalyticsTabId[];
  conditionLabel: string;
  baselineLabel: string;
  classify: (r: DailyRecord) => boolean | null;
  targets: TargetSpec[];
}

function evaluateBucketTargets(
  slice: DailyRecord[],
  allByDate: Map<string, DailyRecord>,
  rule: BucketRule
): ThresholdInsight[] {
  const results: ThresholdInsight[] = [];

  for (const t of rule.targets) {
    const lag = t.lagDays ?? 0;
    const condVals: number[] = [];
    const baseVals: number[] = [];

    for (const r of slice) {
      const cls = rule.classify(r);
      if (cls === null) continue;

      const targetRec =
        lag === 0 ? r : allByDate.get(addDaysISO(r.dateISO, lag));
      if (!targetRec) continue;

      const val = targetRec[t.key];
      if (val === null || !Number.isFinite(val)) continue;

      if (cls) condVals.push(val);
      else baseVals.push(val);
    }

    if (condVals.length < 3 || baseVals.length < 3) continue;
    if (condVals.length + baseVals.length < 10) continue;

    const avgCond = round1(
      condVals.reduce((a, b) => a + b, 0) / condVals.length
    );
    const avgBase = round1(
      baseVals.reduce((a, b) => a + b, 0) / baseVals.length
    );
    const delta = round1(avgCond - avgBase);
    if (Math.abs(delta) < t.minDelta) continue;

    const isPositiveEffect = t.higherIsBetter ? delta > 0 : delta < 0;
    const confidence = getConfidence(condVals.length, baseVals.length);
    const domains = t.domains ?? rule.domains;
    const lagSuffix = lag > 0 ? " (на след. день)" : "";
    const targetFull = `${t.label}${lagSuffix}`;
    const word = delta > 0 ? "выше" : "ниже";

    results.push({
      id: `${rule.id}__${t.key}__lag${lag}`,
      domains,
      conditionLabel: rule.conditionLabel,
      baselineLabel: rule.baselineLabel,
      targetLabel: targetFull,
      avgCondition: avgCond,
      avgBaseline: avgBase,
      delta,
      unit: t.unit,
      higherIsBetter: t.higherIsBetter,
      isPositiveEffect,
      countCondition: condVals.length,
      countBaseline: baseVals.length,
      lagDays: lag,
      confidence,
      summary: `${rule.conditionLabel}: ${targetFull.toLowerCase()} в среднем ${word} на ${formatDeltaUnit(Math.abs(delta), t.unit).replace(/^\+/, "")} (${formatValUnit(avgCond, t.unit)} против ${formatValUnit(avgBase, t.unit)})`,
    });
  }

  return results;
}

export function computeThresholdInsights(
  slice: DailyRecord[],
  allByDate: Map<string, DailyRecord>,
  socialLimitMin: number
): ThresholdInsight[] {
  const rules: BucketRule[] = [
    {
      id: "social_over",
      domains: ["diary"],
      conditionLabel: `Соцсети > ${socialLimitMin} мин`,
      baselineLabel: `≤ ${socialLimitMin} мин`,
      classify: (r) =>
        r.socialMinutes !== null ? r.socialMinutes > socialLimitMin : null,
      targets: [
        { key: "dayProgressPct", label: "План дня", unit: "%", higherIsBetter: true, minDelta: 8, domains: ["diary", "projects"] },
        { key: "focusHours", label: "Глубокая работа", unit: "ч", higherIsBetter: true, minDelta: 0.35, domains: ["diary", "projects"] },
        { key: "score", label: "Оценка дня", unit: "балла", higherIsBetter: true, minDelta: 0.4, domains: ["diary"] },
        { key: "energy", label: "Энергия", unit: "балла", higherIsBetter: true, minDelta: 0.4, lagDays: 1, domains: ["diary"] },
        { key: "pagesRead", label: "Чтение", unit: "стр.", higherIsBetter: true, minDelta: 5, domains: ["english"] },
        { key: "grammarExercises", label: "Грамматика", unit: "упр.", higherIsBetter: true, minDelta: 4, domains: ["english"] },
        { key: "studyFocusHours", label: "Фокус по учёбе", unit: "ч", higherIsBetter: true, minDelta: 0.3, domains: ["projects"] },
      ],
    },
    {
      id: "short_sleep",
      domains: ["diary"],
      conditionLabel: "Сон < 7 ч",
      baselineLabel: "сон ≥ 7 ч",
      classify: (r) => (r.sleepHours !== null ? r.sleepHours < 7 : null),
      targets: [
        { key: "energy", label: "Энергия", unit: "балла", higherIsBetter: true, minDelta: 0.45, domains: ["diary"] },
        { key: "score", label: "Оценка дня", unit: "балла", higherIsBetter: true, minDelta: 0.4, domains: ["diary"] },
        { key: "focusHours", label: "Глубокая работа", unit: "ч", higherIsBetter: true, minDelta: 0.35, domains: ["diary", "projects"] },
        { key: "dayProgressPct", label: "План дня", unit: "%", higherIsBetter: true, minDelta: 8, domains: ["diary", "projects"] },
        { key: "workoutTotalReps", label: "Объём повторений", unit: "повт.", higherIsBetter: true, minDelta: 15, domains: ["health"] },
        { key: "grammarExercises", label: "Грамматика", unit: "упр.", higherIsBetter: true, minDelta: 4, domains: ["english"] },
        { key: "srCardsReviewed", label: "SR-карточки", unit: "шт", higherIsBetter: true, minDelta: 5, domains: ["english"] },
        { key: "studyFocusHours", label: "Фокус по учёбе", unit: "ч", higherIsBetter: true, minDelta: 0.3, domains: ["projects"] },
      ],
    },
    {
      id: "late_bedtime",
      domains: ["diary"],
      conditionLabel: "Отбой после 00:30",
      baselineLabel: "до 00:30",
      classify: (r) => (r.bedtimeHour !== null ? r.bedtimeHour >= 24.5 : null),
      targets: [
        { key: "sleepHours", label: "Длительность сна", unit: "ч", higherIsBetter: true, minDelta: 0.35, domains: ["diary"] },
        { key: "energy", label: "Энергия", unit: "балла", higherIsBetter: true, minDelta: 0.45, lagDays: 1, domains: ["diary"] },
        { key: "score", label: "Оценка дня", unit: "балла", higherIsBetter: true, minDelta: 0.4, lagDays: 1, domains: ["diary"] },
        { key: "focusHours", label: "Глубокая работа", unit: "ч", higherIsBetter: true, minDelta: 0.35, lagDays: 1, domains: ["diary", "projects"] },
      ],
    },
    {
      id: "high_screen",
      domains: ["diary"],
      conditionLabel: "Экран ≥ 4 ч",
      baselineLabel: "< 4 ч",
      classify: (r) => (r.screenHours !== null ? r.screenHours >= 4 : null),
      targets: [
        { key: "sleepHours", label: "Сон", unit: "ч", higherIsBetter: true, minDelta: 0.35, domains: ["diary"] },
        { key: "focusHours", label: "Глубокая работа", unit: "ч", higherIsBetter: true, minDelta: 0.35, domains: ["diary", "projects"] },
        { key: "score", label: "Оценка дня", unit: "балла", higherIsBetter: true, minDelta: 0.4, domains: ["diary"] },
      ],
    },
    {
      id: "heavy_workout",
      domains: ["health"],
      conditionLabel: "Тяжёлая тренировка (4–5/5)",
      baselineLabel: "лёгкая/рабочая (1–3/5)",
      classify: (r) =>
        r.workoutDifficulty !== null ? r.workoutDifficulty >= 4 : null,
      targets: [
        { key: "energy", label: "Энергия", unit: "балла", higherIsBetter: true, minDelta: 0.4, lagDays: 1, domains: ["health", "diary"] },
        { key: "sleepHours", label: "Сон", unit: "ч", higherIsBetter: true, minDelta: 0.35, lagDays: 1, domains: ["health", "diary"] },
        { key: "focusHours", label: "Глубокая работа", unit: "ч", higherIsBetter: true, minDelta: 0.35, lagDays: 1, domains: ["health", "projects"] },
      ],
    },
    {
      id: "diet_kept",
      domains: ["health"],
      conditionLabel: "Диета выполнена (≥95%)",
      baselineLabel: "недобор / сбой",
      classify: (r) => r.habits.диета,
      targets: [
        { key: "energy", label: "Энергия", unit: "балла", higherIsBetter: true, minDelta: 0.4, domains: ["health", "diary"] },
        { key: "score", label: "Оценка дня", unit: "балла", higherIsBetter: true, minDelta: 0.4, domains: ["health", "diary"] },
        { key: "workoutSetsCount", label: "Подходы тренировки", unit: "подх.", higherIsBetter: true, minDelta: 2, domains: ["health"] },
        { key: "workoutTotalReps", label: "Повторения", unit: "повт.", higherIsBetter: true, minDelta: 15, domains: ["health"] },
      ],
    },
    {
      id: "heavy_focus",
      domains: ["projects"],
      conditionLabel: "Глубокая работа ≥ 4.5 ч",
      baselineLabel: "1–4.5 ч",
      classify: (r) => {
        if (r.focusHours === null || r.focusHours < 1) return null;
        return r.focusHours >= 4.5;
      },
      targets: [
        { key: "energy", label: "Энергия", unit: "балла", higherIsBetter: true, minDelta: 0.45, lagDays: 1, domains: ["projects", "diary"] },
        { key: "score", label: "Оценка дня", unit: "балла", higherIsBetter: true, minDelta: 0.45, lagDays: 1, domains: ["projects", "diary"] },
      ],
    },
    {
      id: "values_active",
      domains: ["diary"],
      conditionLabel: "Ценностные действия ≥ 2",
      baselineLabel: "0 действий",
      classify: (r) => {
        if (r.valuesActionsCount === null) return null;
        if (r.valuesActionsCount >= 2) return true;
        if (r.valuesActionsCount === 0) return false;
        return null;
      },
      targets: [
        { key: "score", label: "Оценка дня", unit: "балла", higherIsBetter: true, minDelta: 0.4, domains: ["diary"] },
        { key: "energy", label: "Энергия", unit: "балла", higherIsBetter: true, minDelta: 0.4, domains: ["diary"] },
      ],
    },
    {
      id: "savoring_low_energy",
      domains: ["diary"],
      conditionLabel: "Момент присутствия (при энергии ≤ 6)",
      baselineLabel: "без практики",
      classify: (r) => {
        if (r.energy === null || r.energy > 6) return null;
        return r.habits.момент_присутствия;
      },
      targets: [
        { key: "score", label: "Оценка дня", unit: "балла", higherIsBetter: true, minDelta: 0.4, domains: ["diary"] },
      ],
    },
    {
      id: "reading_volume",
      domains: ["english"],
      conditionLabel: "Чтение ≥ 15 стр.",
      baselineLabel: "0 стр.",
      classify: (r) => {
        if (r.pagesRead === null) return null;
        if (r.pagesRead >= 15) return true;
        if (r.pagesRead === 0) return false;
        return null;
      },
      targets: [
        { key: "score", label: "Оценка дня", unit: "балла", higherIsBetter: true, minDelta: 0.4, domains: ["english", "diary"] },
        { key: "sleepHours", label: "Сон", unit: "ч", higherIsBetter: true, minDelta: 0.35, domains: ["english", "diary"] },
      ],
    },
  ];

  const all: ThresholdInsight[] = [];
  for (const rule of rules) {
    all.push(...evaluateBucketTargets(slice, allByDate, rule));
  }

  all.sort((a, b) => {
    const scoreA =
      (a.confidence === "stable" ? 1.2 : 1) *
      (a.unit === "%" ? Math.abs(a.delta) / 20 : Math.abs(a.delta));
    const scoreB =
      (b.confidence === "stable" ? 1.2 : 1) *
      (b.unit === "%" ? Math.abs(b.delta) / 20 : Math.abs(b.delta));
    return scoreB - scoreA;
  });

  return all;
}

interface AttentionSpec {
  id: string;
  domain: Exclude<AnalyticsTabId, "overview">;
  title: string;
  minRecentHits: number;
  isTriggered: (r: DailyRecord) => boolean | null;
  targets: Array<{
    key: NumericMetricKey;
    label: string;
    unit: string;
    higherIsBetter: boolean;
    minBadDelta: number;
    lagDays?: number;
  }>;
}

export function buildAttentionPoints(
  slice: DailyRecord[],
  allByDate: Map<string, DailyRecord>,
  socialLimitMin: number
): AttentionPoint[] {
  if (slice.length < 10) return [];

  const latestISO = slice.reduce(
    (max, r) => (r.dateISO > max ? r.dateISO : max),
    ""
  );
  if (!latestISO) return [];
  const recentCutoffISO = addDaysISO(latestISO, -13);
  const recentRecords = slice.filter((r) => r.dateISO >= recentCutoffISO);

  const specs: AttentionSpec[] = [
    {
      id: "att_social_limit",
      domain: "diary",
      title: `Соцсети выше лимита (> ${socialLimitMin} мин)`,
      minRecentHits: 2,
      isTriggered: (r) =>
        r.socialMinutes !== null ? r.socialMinutes > socialLimitMin : null,
      targets: [
        { key: "dayProgressPct", label: "выполнение плана", unit: "%", higherIsBetter: true, minBadDelta: 8 },
        { key: "focusHours", label: "глубокая работа", unit: "ч", higherIsBetter: true, minBadDelta: 0.35 },
        { key: "score", label: "оценка дня", unit: "балла", higherIsBetter: true, minBadDelta: 0.45 },
        { key: "energy", label: "энергия на след. день", unit: "балла", higherIsBetter: true, minBadDelta: 0.45, lagDays: 1 },
      ],
    },
    {
      id: "att_short_sleep",
      domain: "diary",
      title: "Недосып (меньше 7 часов сна)",
      minRecentHits: 2,
      isTriggered: (r) => (r.sleepHours !== null ? r.sleepHours < 7 : null),
      targets: [
        { key: "energy", label: "энергия", unit: "балла", higherIsBetter: true, minBadDelta: 0.5 },
        { key: "score", label: "оценка дня", unit: "балла", higherIsBetter: true, minBadDelta: 0.45 },
        { key: "focusHours", label: "глубокая работа", unit: "ч", higherIsBetter: true, minBadDelta: 0.35 },
        { key: "dayProgressPct", label: "план дня", unit: "%", higherIsBetter: true, minBadDelta: 8 },
      ],
    },
    {
      id: "att_late_bedtime",
      domain: "diary",
      title: "Поздний отбой (после 00:30)",
      minRecentHits: 2,
      isTriggered: (r) =>
        r.bedtimeHour !== null ? r.bedtimeHour >= 24.5 : null,
      targets: [
        { key: "sleepHours", label: "длительность сна", unit: "ч", higherIsBetter: true, minBadDelta: 0.4 },
        { key: "energy", label: "энергия на след. день", unit: "балла", higherIsBetter: true, minBadDelta: 0.45, lagDays: 1 },
        { key: "focusHours", label: "фокус на след. день", unit: "ч", higherIsBetter: true, minBadDelta: 0.35, lagDays: 1 },
        { key: "score", label: "оценка следующего дня", unit: "балла", higherIsBetter: true, minBadDelta: 0.45, lagDays: 1 },
      ],
    },
    {
      id: "att_high_screen",
      domain: "diary",
      title: "Высокое экранное время (≥ 4 ч)",
      minRecentHits: 2,
      isTriggered: (r) => (r.screenHours !== null ? r.screenHours >= 4 : null),
      targets: [
        { key: "sleepHours", label: "сон", unit: "ч", higherIsBetter: true, minBadDelta: 0.35 },
        { key: "focusHours", label: "глубокая работа", unit: "ч", higherIsBetter: true, minBadDelta: 0.35 },
        { key: "score", label: "оценка дня", unit: "балла", higherIsBetter: true, minBadDelta: 0.45 },
      ],
    },
    {
      id: "att_diet_missed",
      domain: "health",
      title: "Недобор по питанию (диета не выполнена)",
      minRecentHits: 2,
      isTriggered: (r) => (r.habits.диета !== null ? !r.habits.диета : null),
      targets: [
        { key: "energy", label: "энергия", unit: "балла", higherIsBetter: true, minBadDelta: 0.45 },
        { key: "workoutTotalReps", label: "объём повторений", unit: "повт.", higherIsBetter: true, minBadDelta: 15 },
        { key: "workoutSetsCount", label: "подходы тренировки", unit: "подх.", higherIsBetter: true, minBadDelta: 2 },
        { key: "score", label: "оценка дня", unit: "балла", higherIsBetter: true, minBadDelta: 0.45 },
      ],
    },
    {
      id: "att_heavy_workout_fatigue",
      domain: "health",
      title: "Просадка после тяжёлых тренировок (4–5/5)",
      minRecentHits: 1,
      isTriggered: (r) =>
        r.workoutDifficulty !== null ? r.workoutDifficulty >= 4 : null,
      targets: [
        { key: "energy", label: "энергия на след. день", unit: "балла", higherIsBetter: true, minBadDelta: 0.5, lagDays: 1 },
        { key: "focusHours", label: "фокус на след. день", unit: "ч", higherIsBetter: true, minBadDelta: 0.4, lagDays: 1 },
      ],
    },
    {
      id: "att_english_drain",
      domain: "english",
      title: "Соцсети и недосып тормозят английский",
      minRecentHits: 2,
      isTriggered: (r) => {
        const overSoc =
          r.socialMinutes !== null ? r.socialMinutes > socialLimitMin : null;
        const shortSl = r.sleepHours !== null ? r.sleepHours < 7 : null;
        if (overSoc === null && shortSl === null) return null;
        return Boolean(overSoc || shortSl);
      },
      targets: [
        { key: "pagesRead", label: "чтение", unit: "стр.", higherIsBetter: true, minBadDelta: 5 },
        { key: "grammarExercises", label: "грамматика", unit: "упр.", higherIsBetter: true, minBadDelta: 4 },
        { key: "srCardsReviewed", label: "SR-карточки", unit: "шт", higherIsBetter: true, minBadDelta: 5 },
      ],
    },
    {
      id: "att_focus_overload",
      domain: "projects",
      title: "Перегрузка фокусом (≥ 4.5 ч в день)",
      minRecentHits: 1,
      isTriggered: (r) => {
        if (r.focusHours === null || r.focusHours < 1) return null;
        return r.focusHours >= 4.5;
      },
      targets: [
        { key: "energy", label: "энергия на след. день", unit: "балла", higherIsBetter: true, minBadDelta: 0.5, lagDays: 1 },
        { key: "score", label: "оценка следующего дня", unit: "балла", higherIsBetter: true, minBadDelta: 0.5, lagDays: 1 },
      ],
    },
  ];

  const points: AttentionPoint[] = [];

  for (const spec of specs) {
    const recentHits = recentRecords.filter(
      (r) => spec.isTriggered(r) === true
    ).length;
    if (recentHits < spec.minRecentHits) continue;

    const effects: AttentionPoint["effects"] = [];
    let maxSample = 0;
    let bestConfidence: ConfidenceLevel = "preliminary";

    for (const t of spec.targets) {
      const lag = t.lagDays ?? 0;
      const trigVals: number[] = [];
      const baseVals: number[] = [];

      for (const r of slice) {
        const trig = spec.isTriggered(r);
        if (trig === null) continue;
        const targetRec =
          lag === 0 ? r : allByDate.get(addDaysISO(r.dateISO, lag));
        if (!targetRec) continue;
        const v = targetRec[t.key];
        if (v === null || !Number.isFinite(v)) continue;
        if (trig) trigVals.push(v);
        else baseVals.push(v);
      }

      const total = trigVals.length + baseVals.length;
      if (trigVals.length < 3 || baseVals.length < 3 || total < 10) continue;

      const avgTrig = round1(
        trigVals.reduce((a, b) => a + b, 0) / trigVals.length
      );
      const avgBase = round1(
        baseVals.reduce((a, b) => a + b, 0) / baseVals.length
      );
      const delta = round1(avgTrig - avgBase);
      const badDelta = t.higherIsBetter ? -delta : delta;
      if (badDelta < t.minBadDelta) continue;

      maxSample = Math.max(maxSample, total);
      if (getConfidence(trigVals.length, baseVals.length) === "stable") {
        bestConfidence = "stable";
      }

      effects.push({
        metricLabel: t.label,
        deltaText: formatDeltaUnit(delta, t.unit),
        detail: `${formatValUnit(avgTrig, t.unit)} вместо ${formatValUnit(avgBase, t.unit)}`,
      });
    }

    if (effects.length === 0) continue;

    const topEffects = effects.slice(0, 3);
    const parts = topEffects.map(
      (e) => `${e.metricLabel} (${e.deltaText})`
    );
    const severity: "high" | "medium" =
      (topEffects.length >= 2 && recentHits >= 3) || bestConfidence === "stable"
        ? "high"
        : "medium";

    points.push({
      id: spec.id,
      domain: spec.domain,
      severity,
      title: spec.title,
      recentCount14d: recentHits,
      recentWindowDays: 14,
      summary: `В такие дни проседают: ${parts.join(", ")}.`,
      effects: topEffects,
      sampleCount: maxSample,
      confidence: bestConfidence,
    });
  }

  points.sort((a, b) => {
    if (a.severity !== b.severity) return a.severity === "high" ? -1 : 1;
    if (b.effects.length !== a.effects.length) {
      return b.effects.length - a.effects.length;
    }
    return b.recentCount14d - a.recentCount14d;
  });

  return points;
}