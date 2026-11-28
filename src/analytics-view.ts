import { ItemView, WorkspaceLeaf, setIcon } from "obsidian";
import {
  AnalyticsReport,
  AnalyticsTabId,
  AttentionPoint,
  DailyRecord,
  HabitImpact,
  LagImpact,
  MetricCorrelation,
  ThresholdInsight,
} from "./types";
import {
  analyzeRecords,
  DEFAULT_VISIBLE_CORRELATIONS,
  MIN_PAIR_SAMPLE,
  MIN_SIGNIFICANT_R,
} from "./engine";
import { renderScatterPlotSvg } from "./scatter-plot";
import { r2 } from "./workout-pr";
import type MyCorrelationAnalyticsPlugin from "./main";

export const CORRELATION_ANALYTICS_VIEW_TYPE = "my-correlation-analytics-view";

interface TabDef {
  id: AnalyticsTabId;
  label: string;
  icon: string;
}

const TABS: readonly TabDef[] = [
  { id: "overview", label: "Обзор", icon: "sparkles" },
  { id: "diary", label: "Дневник", icon: "book-open" },
  { id: "health", label: "Здоровье", icon: "activity" },
  { id: "english", label: "Английский", icon: "languages" },
  { id: "projects", label: "Учёба и 3D", icon: "layers" },
];

const PERIODS: ReadonlyArray<{ days: number; label: string }> = [
  { days: 30, label: "30 дн." },
  { days: 60, label: "60 дн." },
  { days: 90, label: "90 дн." },
  { days: 0, label: "Всё" },
];

type ProjectsSubFilter = "all" | "study" | "3d";

function cleanLagPart(label: string): string {
  return label
    .replace(/\s*\((сегодня|завтра)\)/gi, "")
    .replace(/^Оценку дня$/i, "Оценка")
    .replace(/^Энергию$/i, "Энергия")
    .trim();
}

function extractPairMeans(description: string): string {
  const m = description.match(/(\d+(?:[.,]\d+)?)\s+против\s+(\d+(?:[.,]\d+)?)/);
  return m ? `${m[1]} / ${m[2]}` : "";
}

function formatHourOfDay(hourVal: number): string {
  const totalMin = ((Math.round(hourVal * 60) % 1440) + 1440) % 1440;
  const hh = String(Math.floor(totalMin / 60)).padStart(2, "0");
  const mm = String(totalMin % 60).padStart(2, "0");
  return `${hh}:${mm}`;
}

function formatHourDeltaHuman(deltaHours: number): string {
  const totalMin = Math.round(Math.abs(deltaHours) * 60);
  if (totalMin === 0) return "0 мин";
  const sign = deltaHours > 0 ? "+" : "-";
  if (totalMin < 60) return `${sign}${totalMin} мин`;
  const h = Math.floor(totalMin / 60);
  const m = totalMin % 60;
  return m > 0 ? `${sign}${h} ч ${m} мин` : `${sign}${h} ч`;
}

function formatDeltaBadge(delta: number, unit: string): string {
  const sign = delta > 0 ? "+" : "−";
  const absVal = Math.abs(delta);
  if (unit === "%") return `${sign}${Math.round(absVal)}%`;
  if (unit === "повт." || unit === "стр." || unit === "упр." || unit === "шт" || unit === "подх.") {
    const s = absVal >= 10 ? String(Math.round(absVal)) : absVal.toFixed(1);
    return `${sign}${s} ${unit}`;
  }
  return `${sign}${absVal.toFixed(1)} ${unit}`;
}

export class CorrelationAnalyticsView extends ItemView {
  private plugin: MyCorrelationAnalyticsPlugin;
  private allRecords: DailyRecord[] = [];
  private recordDatesSet: Set<string> = new Set();
  private workoutDatesSet: Set<string> = new Set();

  private activeTab: AnalyticsTabId = "overview";
  private currentDays: number = 30;
  private projectsFilter: ProjectsSubFilter = "all";
  private expandedCorrelationId: string | null = null;
  private showAllCorrelations: boolean = false;
  private recordDetailsOpen: boolean = true;
  private isLoading: boolean = false;

  constructor(leaf: WorkspaceLeaf, plugin: MyCorrelationAnalyticsPlugin) {
    super(leaf);
    this.plugin = plugin;
  }

  getViewType(): string {
    return CORRELATION_ANALYTICS_VIEW_TYPE;
  }

  getDisplayText(): string {
    return "Аналитика связей";
  }

  getIcon(): string {
    return "trending-up";
  }

  public setContext(options?: { days?: number; tab?: AnalyticsTabId }): void {
    if (!options) return;
    let changed = false;
    if (
      typeof options.days === "number" &&
      Number.isFinite(options.days) &&
      options.days >= 0 &&
      options.days !== this.currentDays
    ) {
      this.currentDays = options.days;
      changed = true;
    }
    if (options.tab && options.tab !== this.activeTab) {
      this.activeTab = options.tab;
      this.expandedCorrelationId = null;
      this.showAllCorrelations = false;
      changed = true;
    }
    if (changed && this.allRecords.length > 0) {
      this.render();
    }
  }

  async onOpen(): Promise<void> {
    this.contentEl.empty();
    this.contentEl.addClass("mca-view");
    await this.reloadAndRender();
  }

  async onClose(): Promise<void> {
    this.contentEl.empty();
  }

  private async reloadAndRender(): Promise<void> {
    this.isLoading = true;
    this.render();
    try {
      const bundle = await this.plugin.loadExternalAnalyticsBundle();
      this.allRecords = bundle.records;
      this.recordDatesSet = bundle.recordDatesSet;
      this.workoutDatesSet = bundle.workoutDatesSet;
    } finally {
      this.isLoading = false;
      this.render();
    }
  }

  private render(): void {
    const container = this.contentEl;
    container.empty();

    const shell = container.createDiv({ cls: "mca-shell" });

    if (this.isLoading && this.allRecords.length === 0) {
      shell.createDiv({
        cls: "mca-loading",
        text: "Загрузка данных хранилища…",
      });
      return;
    }

    const report: AnalyticsReport = analyzeRecords(
      this.allRecords,
      this.currentDays,
      {
        recordDatesSet: this.recordDatesSet,
        workoutDatesSet: this.workoutDatesSet,
        socialLimitMin: this.plugin.settings.socialLimitMin,
      }
    );

    this.renderHeaderIsland(shell, report);

    if (report.totalRecords < 4) {
      const emptyIsland = shell.createDiv({ cls: "mca-island" });
      emptyIsland.createDiv({
        cls: "mca-empty",
        text: "В папке «Ежедневник» найдено меньше 4 записей с датами за выбранный период.",
      });
      return;
    }

    const body = shell.createDiv({ cls: "mca-body" });
    switch (this.activeTab) {
      case "overview":
        this.renderOverviewTab(body, report);
        break;
      case "diary":
        this.renderDiaryTab(body, report);
        break;
      case "health":
        this.renderHealthTab(body, report);
        break;
      case "english":
        this.renderEnglishTab(body, report);
        break;
      case "projects":
        this.renderProjectsTab(body, report);
        break;
    }
  }

  private renderHeaderIsland(
    shell: HTMLElement,
    report: AnalyticsReport
  ): void {
    const header = shell.createDiv({ cls: "mca-island mca-header-island" });
    const topRow = header.createDiv({ cls: "mca-head-top" });

    const titleWrap = topRow.createDiv({ cls: "mca-title-wrap" });
    titleWrap.createEl("h1", { cls: "mca-title", text: "Аналитика связей" });
    titleWrap.createDiv({
      cls: "mca-meta-line",
      text: `${report.totalRecords} дн. · ${report.recordDaysReport.totalWorkoutDaysInPeriod} трен. · ${report.recordDaysReport.totalRecordDaysInPeriod} рек.`,
    });

    const rightControls = topRow.createDiv({ cls: "mca-head-controls" });
    const segTrack = rightControls.createDiv({
      cls: "mca-seg-track",
      attr: { role: "tablist" },
    });

    for (const p of PERIODS) {
      const isAct = this.currentDays === p.days;
      const btn = segTrack.createEl("button", {
        cls: `mca-seg-btn ${isAct ? "is-active" : ""}`,
        text: p.label,
        attr: { type: "button", role: "tab", "aria-selected": String(isAct) },
      });
      btn.onclick = () => {
        if (this.currentDays !== p.days) {
          this.currentDays = p.days;
          this.expandedCorrelationId = null;
          this.showAllCorrelations = false;
          this.render();
        }
      };
    }

    const refreshBtn = rightControls.createEl("button", {
      cls: `mca-icon-btn ${this.isLoading ? "is-spinning" : ""}`,
      attr: { type: "button", title: "Обновить данные из хранилища" },
    });
    setIcon(refreshBtn, "refresh-cw");
    refreshBtn.onclick = () => {
      void this.reloadAndRender();
    };

    // Навигация по сферам
    const tabsBar = header.createDiv({
      cls: "mca-tabs-bar",
      attr: { role: "tablist" },
    });

    const attentionDomains = new Set(
      report.attentionPoints.map((a) => a.domain)
    );

    for (const tab of TABS) {
      const isAct = this.activeTab === tab.id;
      const hasAlert =
        tab.id === "overview"
          ? report.attentionPoints.length > 0
          : attentionDomains.has(tab.id);
      const btn = tabsBar.createEl("button", {
        cls: `mca-tab-btn ${isAct ? "is-active" : ""}`,
        attr: { type: "button", role: "tab", "aria-selected": String(isAct) },
      });
      const iconEl = btn.createSpan({ cls: "mca-tab-icon" });
      setIcon(iconEl, tab.icon);
      btn.createSpan({ text: tab.label });
      if (hasAlert) {
        btn.createSpan({
          cls: "mca-tab-dot",
          attr: { title: "Есть точки внимания" },
        });
      }
      btn.onclick = () => {
        if (this.activeTab !== tab.id) {
          this.activeTab = tab.id;
          this.expandedCorrelationId = null;
          this.showAllCorrelations = false;
          this.render();
        }
      };
    }
  }

  // ── ВКЛАДКА 1: ОБЗОР ────────────────────────────────────────────────────

  private renderOverviewTab(
    body: HTMLElement,
    report: AnalyticsReport
  ): void {
    this.renderAttentionSection(body, report.attentionPoints.slice(0, 4), true);

    const grid = body.createDiv({ cls: "mca-grid-2" });
    const left = grid.createDiv({ cls: "mca-col" });
    const right = grid.createDiv({ cls: "mca-col" });

    // Главные положительные рычаги
    const positiveCorrs = report.topCorrelations
      .filter((c) => c.isPositive !== false)
      .slice(0, 5);
    this.renderCorrelationsIsland(
      left,
      "Сильные положительные связи",
      positiveCorrs,
      "Факторы, которые заметнее всего тянут показатели вверх."
    );

    const positiveThresholds = report.thresholdInsights
      .filter((t) => t.isPositiveEffect)
      .slice(0, 5);
    if (positiveThresholds.length > 0) {
      this.renderThresholdsIsland(
        left,
        "Что работает лучше всего",
        positiveThresholds
      );
    }

    // Эффекты на завтра
    if (report.lagImpacts.length > 0) {
      this.renderLagIsland(right, "Эффект на следующий день", report.lagImpacts.slice(0, 7));
    }

    // Быстрые карточки-переходы по сферам
    this.renderDomainSummaryTiles(right, report);
  }

  private renderDomainSummaryTiles(
    container: HTMLElement,
    report: AnalyticsReport
  ): void {
    const s = report.overviewStats;
    const island = container.createDiv({ cls: "mca-island" });
    const head = island.createDiv({ cls: "mca-sec-head" });
    head.createSpan({ cls: "mca-sec-title", text: "Сферы системы" });
    head.createSpan({ cls: "mca-sec-hint", text: "переход во вкладку" });

    const tilesGrid = island.createDiv({ cls: "mca-domain-tiles" });
    const defs: Array<{
      tab: Exclude<AnalyticsTabId, "overview">;
      title: string;
      icon: string;
      metrics: string;
    }> = [
      {
        tab: "diary",
        title: "Дневник",
        icon: "book-open",
        metrics: [
          s.avgScore !== null ? `оценка ${s.avgScore}` : null,
          s.avgEnergy !== null ? `энергия ${s.avgEnergy}` : null,
          s.avgSleep !== null ? `сон ${s.avgSleep} ч` : null,
        ]
          .filter(Boolean)
          .join(" · ") || "Нет данных",
      },
      {
        tab: "health",
        title: "Здоровье",
        icon: "activity",
        metrics: [
          `${report.recordDaysReport.totalWorkoutDaysInPeriod} трен.`,
          s.avgWorkoutDifficulty !== null ? `сложн. ${s.avgWorkoutDifficulty}/5` : null,
          s.avgCalories !== null ? `${Math.round(s.avgCalories)} ккал` : null,
        ]
          .filter(Boolean)
          .join(" · "),
      },
      {
        tab: "english",
        title: "Английский",
        icon: "languages",
        metrics: [
          s.avgPagesRead !== null ? `${Math.round(s.avgPagesRead)} стр./дн.` : null,
          s.avgGrammar !== null ? `${Math.round(s.avgGrammar)} упр.` : null,
          s.avgSrCards !== null ? `${Math.round(s.avgSrCards)} карт.` : null,
        ]
          .filter(Boolean)
          .join(" · ") || "Нет данных",
      },
      {
        tab: "projects",
        title: "Учёба и 3D",
        icon: "layers",
        metrics: [
          s.avgFocusHours !== null ? `фокус ${s.avgFocusHours} ч` : null,
          s.studyFocusDays > 0 ? `учёба: ${s.studyFocusDays} дн.` : null,
          s.threeDFocusDays > 0 ? `3D: ${s.threeDFocusDays} дн.` : null,
        ]
          .filter(Boolean)
          .join(" · ") || "Нет данных",
      },
    ];

    for (const d of defs) {
      const alertsCount = report.attentionPoints.filter(
        (a) => a.domain === d.tab
      ).length;
      const tile = tilesGrid.createEl("button", {
        cls: "mca-domain-tile",
        attr: { type: "button" },
      });
      const tileTop = tile.createDiv({ cls: "mca-domain-tile-top" });
      const titleRow = tileTop.createDiv({ cls: "mca-domain-tile-title" });
      const ico = titleRow.createSpan({ cls: "mca-tab-icon" });
      setIcon(ico, d.icon);
      titleRow.createSpan({ text: d.title });
      if (alertsCount > 0) {
        tileTop.createSpan({
          cls: "mca-badge is-warn",
          text: `${alertsCount}`,
          attr: { title: "Точек внимания" },
        });
      }
      tile.createDiv({ cls: "mca-domain-tile-meta", text: d.metrics });
      tile.onclick = () => {
        this.activeTab = d.tab;
        this.expandedCorrelationId = null;
        this.render();
      };
    }
  }

  // ── ВКЛАДКА 2: ДНЕВНИК ──────────────────────────────────────────────────

  private renderDiaryTab(body: HTMLElement, report: AnalyticsReport): void {
    const s = report.overviewStats;
    this.renderKpiStrip(body, [
      { label: "Оценка дня", value: s.avgScore !== null ? `${s.avgScore} / 10` : "—" },
      { label: "Энергия", value: s.avgEnergy !== null ? `${s.avgEnergy} / 10` : "—" },
      { label: "Сон", value: s.avgSleep !== null ? `${s.avgSleep} ч` : "—" },
      {
        label: "Соцсети в лимите",
        value:
          report.socialStats.daysTracked > 0
            ? `${report.socialStats.percentWithinLimit}%`
            : "—",
        sub:
          report.socialStats.avgSocialMinutes !== null
            ? `ср. ${Math.round(report.socialStats.avgSocialMinutes)} мин`
            : undefined,
      },
    ]);

    const diaryAlerts = report.attentionPoints.filter(
      (a) => a.domain === "diary"
    );
    if (diaryAlerts.length > 0) {
      this.renderAttentionSection(body, diaryAlerts, false);
    }

    const grid = body.createDiv({ cls: "mca-grid-2" });
    const left = grid.createDiv({ cls: "mca-col" });
    const right = grid.createDiv({ cls: "mca-col" });

    const corrs = report.topCorrelations.filter((c) =>
      (c.domains ?? ["diary"]).includes("diary")
    );
    this.renderCorrelationsIsland(left, "Связи дня, сна и ценностей", corrs);

    const thresholds = report.thresholdInsights.filter((t) =>
      t.domains.includes("diary")
    );
    if (thresholds.length > 0) {
      this.renderThresholdsIsland(left, "Пороговые эффекты", thresholds);
    }

    const habits = report.topHabitImpacts.filter((h) =>
      (h.domains ?? ["diary"]).includes("diary")
    );
    this.renderHabitsIsland(right, "Привычки → День", habits);

    const lags = report.lagImpacts.filter((l) =>
      (l.domains ?? ["diary"]).includes("diary")
    );
    if (lags.length > 0) {
      this.renderLagIsland(right, "Эффект на завтра", lags);
    }

    if (report.socialLimitInsights.length > 0) {
      this.renderSocialLimitIsland(right, report);
    }
  }

  // ── ВКЛАДКА 3: ЗДОРОВЬЕ ─────────────────────────────────────────────────

  private renderHealthTab(body: HTMLElement, report: AnalyticsReport): void {
    const s = report.overviewStats;
    const rec = report.recordDaysReport;
    this.renderKpiStrip(body, [
      {
        label: "Тренировок",
        value: String(rec.totalWorkoutDaysInPeriod),
        sub: rec.totalRecordDaysInPeriod > 0 ? `${rec.totalRecordDaysInPeriod} с рекордом` : undefined,
      },
      {
        label: "Ср. сложность",
        value: s.avgWorkoutDifficulty !== null ? `${s.avgWorkoutDifficulty} / 5` : "—",
        sub: s.avgWorkoutDuration !== null ? `ср. ${Math.round(s.avgWorkoutDuration)} мин` : undefined,
      },
      {
        label: "Калории / Белок",
        value: s.avgCalories !== null ? `${Math.round(s.avgCalories)} ккал` : "—",
        sub: s.avgProtein !== null ? `белок ${Math.round(s.avgProtein)} г` : undefined,
      },
      {
        label: "Ср. вес",
        value: s.avgWeight !== null ? `${s.avgWeight} кг` : "—",
      },
    ]);

    const healthAlerts = report.attentionPoints.filter(
      (a) => a.domain === "health"
    );
    if (healthAlerts.length > 0) {
      this.renderAttentionSection(body, healthAlerts, false);
    }

    const grid = body.createDiv({ cls: "mca-grid-2" });
    const left = grid.createDiv({ cls: "mca-col" });
    const right = grid.createDiv({ cls: "mca-col" });

    const corrs = report.topCorrelations.filter((c) =>
      (c.domains ?? []).includes("health")
    );
    this.renderCorrelationsIsland(
      left,
      "Тренировки, питание и вес",
      corrs,
      "Включая сложность (1–5), объём, БЖУ и влияние сна."
    );

    const thresholds = report.thresholdInsights.filter((t) =>
      t.domains.includes("health")
    );
    if (thresholds.length > 0) {
      this.renderThresholdsIsland(left, "Нагрузка и восстановление", thresholds);
    }

    const lags = report.lagImpacts.filter((l) =>
      (l.domains ?? []).includes("health")
    );
    if (lags.length > 0) {
      this.renderLagIsland(right, "Восстановление на следующий день", lags);
    }

    const habits = report.topHabitImpacts.filter((h) =>
      (h.domains ?? []).includes("health")
    );
    if (habits.length > 0) {
      this.renderHabitsIsland(right, "Тренировки и диета → День", habits);
    }

    this.renderRecordDaysSection(body, report);
  }

  // ── ВКЛАДКА 4: АНГЛИЙСКИЙ ───────────────────────────────────────────────

  private renderEnglishTab(body: HTMLElement, report: AnalyticsReport): void {
    const s = report.overviewStats;
    this.renderKpiStrip(body, [
      {
        label: "Чтение",
        value: s.avgPagesRead !== null ? `${Math.round(s.avgPagesRead)} стр.` : "—",
        sub: "в среднем в день",
      },
      {
        label: "Грамматика",
        value: s.avgGrammar !== null ? `${Math.round(s.avgGrammar)} упр.` : "—",
        sub: "в среднем в день",
      },
      {
        label: "SR-карточки",
        value: s.avgSrCards !== null ? `${Math.round(s.avgSrCards)} шт` : "—",
        sub: "в среднем в день",
      },
    ]);

    const engAlerts = report.attentionPoints.filter(
      (a) => a.domain === "english"
    );
    if (engAlerts.length > 0) {
      this.renderAttentionSection(body, engAlerts, false);
    }

    const grid = body.createDiv({ cls: "mca-grid-2" });
    const left = grid.createDiv({ cls: "mca-col" });
    const right = grid.createDiv({ cls: "mca-col" });

    const corrs = report.topCorrelations.filter((c) =>
      (c.domains ?? []).includes("english")
    );
    this.renderCorrelationsIsland(
      left,
      "Связи чтения, грамматики и карточек",
      corrs
    );

    const thresholds = report.thresholdInsights.filter((t) =>
      t.domains.includes("english")
    );
    if (thresholds.length > 0) {
      this.renderThresholdsIsland(right, "Что влияет на практику", thresholds);
    }

    const habits = report.topHabitImpacts.filter((h) =>
      (h.domains ?? []).includes("english")
    );
    if (habits.length > 0) {
      this.renderHabitsIsland(right, "Чтение → День", habits);
    }

    const lags = report.lagImpacts.filter((l) =>
      (l.domains ?? []).includes("english")
    );
    if (lags.length > 0) {
      this.renderLagIsland(right, "Эффект на завтра", lags);
    }
  }

  // ── ВКЛАДКА 5: УЧЁБА И 3D ───────────────────────────────────────────────

  private renderProjectsTab(body: HTMLElement, report: AnalyticsReport): void {
    const s = report.overviewStats;
    this.renderKpiStrip(body, [
      {
        label: "Общий фокус",
        value: s.avgFocusHours !== null ? `${s.avgFocusHours} ч` : "—",
        sub: "в среднем за день",
      },
      {
        label: "Учёба",
        value: s.avgStudyFocusHours !== null ? `${s.avgStudyFocusHours} ч` : "—",
        sub: `${s.studyFocusDays} дн. с сессиями`,
      },
      {
        label: "3D",
        value: s.avgThreeDFocusHours !== null ? `${s.avgThreeDFocusHours} ч` : "—",
        sub: `${s.threeDFocusDays} дн. с сессиями`,
      },
    ]);

    // Подфильтр Все / Учёба / 3D
    const filterBar = body.createDiv({ cls: "mca-subfilter-bar" });
    const filterDefs: Array<{ id: ProjectsSubFilter; label: string }> = [
      { id: "all", label: "Весь фокус" },
      { id: "study", label: "Только Учёба" },
      { id: "3d", label: "Только 3D" },
    ];
    for (const f of filterDefs) {
      const btn = filterBar.createEl("button", {
        cls: `mca-chip-btn ${this.projectsFilter === f.id ? "is-active" : ""}`,
        text: f.label,
        attr: { type: "button" },
      });
      btn.onclick = () => {
        if (this.projectsFilter !== f.id) {
          this.projectsFilter = f.id;
          this.expandedCorrelationId = null;
          this.render();
        }
      };
    }

    const projAlerts = report.attentionPoints.filter(
      (a) => a.domain === "projects"
    );
    if (projAlerts.length > 0) {
      this.renderAttentionSection(body, projAlerts, false);
    }

    const matchesFilter = (idOrLabel: string): boolean => {
      if (this.projectsFilter === "all") return true;
      const low = idOrLabel.toLowerCase();
      if (this.projectsFilter === "study") {
        return low.includes("study") || low.includes("учёб") || low.includes("учеб");
      }
      return low.includes("3d");
    };

    const grid = body.createDiv({ cls: "mca-grid-2" });
    const left = grid.createDiv({ cls: "mca-col" });
    const right = grid.createDiv({ cls: "mca-col" });

    const corrs = report.topCorrelations.filter(
      (c) =>
        (c.domains ?? []).includes("projects") &&
        matchesFilter(`${c.id} ${c.label}`)
    );
    this.renderCorrelationsIsland(
      left,
      this.projectsFilter === "study"
        ? "Связи фокуса по Учёбе"
        : this.projectsFilter === "3d"
          ? "Связи фокуса по 3D"
          : "Фокус, учёба, 3D и план дня",
      corrs
    );

    const thresholds = report.thresholdInsights.filter(
      (t) =>
        t.domains.includes("projects") &&
        (this.projectsFilter === "all" || matchesFilter(`${t.id} ${t.targetLabel}`))
    );
    if (thresholds.length > 0) {
      this.renderThresholdsIsland(right, "Пороги и перегрузка фокуса", thresholds);
    }

    const lags = report.lagImpacts.filter((l) =>
      (l.domains ?? []).includes("projects")
    );
    if (lags.length > 0 && this.projectsFilter === "all") {
      this.renderLagIsland(right, "Влияние на фокус и усталость (+1 дн.)", lags);
    }
  }

  // ── ПЕРЕИСПОЛЬЗУЕМЫЕ БЛОКИ ──────────────────────────────────────────────

  private renderKpiStrip(
    container: HTMLElement,
    items: Array<{ label: string; value: string; sub?: string }>
  ): void {
    const strip = container.createDiv({ cls: "mca-kpi-strip" });
    for (const item of items) {
      const card = strip.createDiv({ cls: "mca-kpi-card" });
      card.createDiv({ cls: "mca-kpi-label", text: item.label });
      card.createDiv({ cls: "mca-kpi-val", text: item.value });
      if (item.sub) {
        card.createDiv({ cls: "mca-kpi-sub", text: item.sub });
      }
    }
  }

  private renderAttentionSection(
    container: HTMLElement,
    points: AttentionPoint[],
    showCalmEmpty: boolean
  ): void {
    const island = container.createDiv({
      cls: `mca-island ${points.length > 0 ? "is-attention-island" : ""}`,
    });
    const head = island.createDiv({ cls: "mca-sec-head" });
    const titleRow = head.createDiv({ cls: "mca-sec-title-row" });
    const ico = titleRow.createSpan({ cls: "mca-att-icon" });
    setIcon(ico, "alert-triangle");
    titleRow.createSpan({ cls: "mca-sec-title", text: "Точки внимания" });
    head.createSpan({
      cls: "mca-sec-hint",
      text: "подтверждено выборкой · было за последние 14 дн.",
    });

    if (points.length === 0) {
      if (showCalmEmpty) {
        island.createDiv({
          cls: "mca-calm-ok",
          text: "За последние 14 дней устойчивых негативных просадок не обнаружено.",
        });
      }
      return;
    }

    const grid = island.createDiv({ cls: "mca-att-grid" });
    for (const pt of points) {
      const card = grid.createDiv({
        cls: `mca-att-card ${pt.severity === "high" ? "is-high" : ""}`,
      });
      const cardTop = card.createDiv({ cls: "mca-att-top" });
      cardTop.createSpan({ cls: "mca-att-title", text: pt.title });
      cardTop.createSpan({
        cls: "mca-badge is-warn",
        text: `${pt.recentCount14d}× за 14 дн.`,
      });

      card.createDiv({ cls: "mca-att-summary", text: pt.summary });

      const chips = card.createDiv({ cls: "mca-att-effects" });
      for (const eff of pt.effects) {
        const chip = chips.createDiv({ cls: "mca-att-chip" });
        chip.createSpan({ cls: "mca-att-chip-metric", text: eff.metricLabel });
        chip.createSpan({ cls: "mca-att-chip-delta", text: eff.deltaText });
        chip.setAttribute("title", eff.detail);
      }

      const foot = card.createDiv({ cls: "mca-att-foot" });
      foot.setText(
        `выборка: ${pt.sampleCount} дн. · ${
          pt.confidence === "stable" ? "устойчиво" : "предварительно"
        }`
      );
    }
  }

  private renderCorrelationsIsland(
    container: HTMLElement,
    title: string,
    items: MetricCorrelation[],
    hint?: string
  ): void {
    const island = container.createDiv({ cls: "mca-island" });
    const secHead = island.createDiv({ cls: "mca-sec-head" });
    secHead.createSpan({ cls: "mca-sec-title", text: title });
    secHead.createSpan({
      cls: "mca-sec-hint",
      text: items.length > 0 ? "нажмите для графика" : (hint ?? ""),
    });

    if (items.length === 0) {
      island.createDiv({
        cls: "mca-empty",
        text: `Нет значимых связей в этом разделе (нужно |r| ≥ ${MIN_SIGNIFICANT_R}, выборка от ${MIN_PAIR_SAMPLE} дн.). Попробуйте «90 дн.» или «Всё».`,
      });
      return;
    }

    const list = island.createDiv({ cls: "mca-corr-list" });
    const visible = this.showAllCorrelations
      ? items
      : items.slice(0, DEFAULT_VISIBLE_CORRELATIONS);

    for (const item of visible) {
      const isExpanded = this.expandedCorrelationId === item.id;
      const isLag = (item.lagDays ?? 0) > 0;
      const card = list.createDiv({
        cls: `mca-corr-card ${isLag ? "is-lag" : ""} ${
          isExpanded ? "is-expanded" : ""
        }`,
      });

      const row = card.createDiv({ cls: "mca-corr-row" });
      row.createSpan({ cls: "mca-row-label", text: item.label });

      const right = row.createDiv({ cls: "mca-row-right" });
      const metaParts: string[] = [];
      if (item.confidence === "preliminary") metaParts.push("предв.");
      if (item.strengthLabel) metaParts.push(item.strengthLabel);
      metaParts.push(`n=${item.sampleCount}`);
      right.createSpan({
        cls: "mca-row-meta",
        text: metaParts.join(" · "),
      });

      const badgeText =
        item.valueBadge ?? `${item.r > 0 ? "+" : ""}${item.r.toFixed(2)}`;
      const isPositive = item.isPositive ?? item.r > 0;
      right.createSpan({
        cls: `mca-badge ${isPositive ? "is-up" : "is-down"}`,
        text: badgeText,
      });

      const chevronEl = right.createSpan({
        cls: "mca-chevron",
        attr: { "aria-hidden": "true" },
      });
      setIcon(chevronEl, "chevron-right");

      card.onclick = () => {
        this.expandedCorrelationId = isExpanded ? null : item.id;
        this.render();
      };

      if (isExpanded) {
        const plotHost = card.createDiv({ cls: "mca-plot-host" });
        plotHost.onclick = (e) => e.stopPropagation();
        plotHost.createDiv({
          cls: "mca-plot-caption",
          text: item.interpretation,
        });
        const svg = renderScatterPlotSvg(
          item.points,
          item.metricA,
          item.metricB,
          item.r,
          {
            xIsTimeHour: item.id.startsWith("bedtime_"),
            xIsBinary: item.kind === "mean_diff",
          }
        );
        plotHost.appendChild(svg);
      }
    }

    if (items.length > DEFAULT_VISIBLE_CORRELATIONS) {
      const hidden = items.length - DEFAULT_VISIBLE_CORRELATIONS;
      const moreBtn = island.createEl("button", {
        cls: "mca-ghost-btn",
        text: this.showAllCorrelations ? "Свернуть" : `Показать ещё ${hidden}`,
        attr: { type: "button" },
      });
      moreBtn.onclick = () => {
        this.showAllCorrelations = !this.showAllCorrelations;
        this.render();
      };
    }
  }

  private renderThresholdsIsland(
    container: HTMLElement,
    title: string,
    items: ThresholdInsight[]
  ): void {
    const island = container.createDiv({ cls: "mca-island" });
    const head = island.createDiv({ cls: "mca-sec-head" });
    head.createSpan({ cls: "mca-sec-title", text: title });
    head.createSpan({ cls: "mca-sec-hint", text: "условие / норма" });

    const list = island.createDiv({ cls: "mca-rows-list" });
    for (const item of items.slice(0, 8)) {
      const row = list.createDiv({
        cls: "mca-list-row",
        attr: {
          title: `${item.summary} (${item.countCondition} дн. / ${item.countBaseline} дн.)`,
        },
      });
      const leftWrap = row.createDiv({ cls: "mca-row-stack" });
      leftWrap.createSpan({
        cls: "mca-row-label",
        text: `${item.conditionLabel} → ${item.targetLabel}`,
      });
      leftWrap.createSpan({
        cls: "mca-row-sub",
        text: `${item.avgCondition} против ${item.avgBaseline} · n=${item.countCondition + item.countBaseline}${
          item.confidence === "preliminary" ? " · предв." : ""
        }`,
      });

      const right = row.createDiv({ cls: "mca-row-right" });
      right.createSpan({
        cls: `mca-badge ${item.isPositiveEffect ? "is-up" : "is-warn"}`,
        text: formatDeltaBadge(item.delta, item.unit),
      });
    }
  }

  private renderHabitsIsland(
    container: HTMLElement,
    title: string,
    items: HabitImpact[]
  ): void {
    const island = container.createDiv({ cls: "mca-island" });
    const head = island.createDiv({ cls: "mca-sec-head" });
    head.createSpan({ cls: "mca-sec-title", text: title });
    head.createSpan({ cls: "mca-sec-hint", text: "с / без" });

    if (items.length === 0) {
      island.createDiv({
        cls: "mca-empty",
        text: "Недостаточно данных по привычкам за период.",
      });
      return;
    }

    const list = island.createDiv({ cls: "mca-rows-list" });
    for (const item of items.slice(0, 8)) {
      const targetTitle =
        item.targetMetric === "score"
          ? "Оценка"
          : item.targetMetric === "energy"
            ? "Энергия"
            : "Фокус";
      const unitSuffix = item.targetMetric === "focusHours" ? " ч" : "";

      const row = list.createDiv({
        cls: "mca-list-row",
        attr: {
          title: `С привычкой: ${item.avgWhenTrue.toFixed(1)} (${item.countTrue} дн.) · Без: ${item.avgWhenFalse.toFixed(1)} (${item.countFalse} дн.)`,
        },
      });
      row.createSpan({
        cls: "mca-row-label",
        text: `${item.habitName} → ${targetTitle}`,
      });

      const right = row.createDiv({ cls: "mca-row-right" });
      right.createSpan({
        cls: "mca-row-meta",
        text: `${item.avgWhenTrue.toFixed(1)} / ${item.avgWhenFalse.toFixed(1)}${unitSuffix}`,
      });
      const isUp = item.delta > 0;
      right.createSpan({
        cls: `mca-badge ${isUp ? "is-up" : "is-down"}`,
        text: `${isUp ? "+" : ""}${item.delta.toFixed(1)}${unitSuffix}`,
      });
    }
  }

  private renderLagIsland(
    container: HTMLElement,
    title: string,
    items: LagImpact[]
  ): void {
    const island = container.createDiv({ cls: "mca-island is-lag-island" });
    const head = island.createDiv({ cls: "mca-sec-head" });
    head.createSpan({ cls: "mca-sec-title", text: title });
    head.createSpan({ cls: "mca-sec-hint", text: "лаг +1 день" });

    const list = island.createDiv({ cls: "mca-rows-list" });
    for (const lag of items) {
      const means = extractPairMeans(lag.description);
      const row = list.createDiv({
        cls: "mca-list-row",
        attr: { title: `n = ${lag.sampleCount} парных дней` },
      });
      row.createSpan({
        cls: "mca-row-label",
        text: `${cleanLagPart(lag.factorLabel)} → ${cleanLagPart(lag.targetLabel)}`,
      });
      const right = row.createDiv({ cls: "mca-row-right" });
      right.createSpan({
        cls: "mca-row-meta",
        text: means || `n=${lag.sampleCount}`,
      });
      right.createSpan({
        cls: `mca-badge ${lag.isPositive ? "is-up" : "is-down"}`,
        text: lag.deltaOrR,
      });
    }
  }

  private renderSocialLimitIsland(
    container: HTMLElement,
    report: AnalyticsReport
  ): void {
    const limitMin = this.plugin.settings.socialLimitMin;
    const stats = report.socialStats;

    const island = container.createDiv({ cls: "mca-island" });
    const head = island.createDiv({ cls: "mca-sec-head" });
    head.createSpan({
      cls: "mca-sec-title",
      text: `Лимит соцсетей ≤ ${limitMin} мин`,
    });

    const hintParts: string[] = [];
    if (stats.avgSocialMinutes !== null) {
      hintParts.push(`ср. ${Math.round(stats.avgSocialMinutes)} мин`);
    }
    if (stats.daysTracked > 0) {
      hintParts.push(`${stats.percentWithinLimit}% в норме`);
    }
    if (hintParts.length > 0) {
      head.createSpan({ cls: "mca-sec-hint", text: hintParts.join(" · ") });
    }

    const list = island.createDiv({ cls: "mca-rows-list" });
    for (const item of report.socialLimitInsights) {
      const socialTargetLabel =
        item.metric === "score"
          ? "Оценка дня"
          : item.metric === "energy"
            ? "Энергия"
            : "Глубокая работа";
      const unitSuffix = item.metric === "focusHours" ? " ч" : "";
      const row = list.createDiv({
        cls: "mca-list-row",
        attr: {
          title: `В лимите: ${item.avgUnderLimit.toFixed(1)} (${item.daysUnder} дн.) · Сверх: ${item.avgOverLimit.toFixed(1)} (${item.daysOver} дн.)`,
        },
      });
      row.createSpan({ cls: "mca-row-label", text: socialTargetLabel });
      const right = row.createDiv({ cls: "mca-row-right" });
      right.createSpan({
        cls: "mca-row-meta",
        text: `${item.avgUnderLimit.toFixed(1)} / ${item.avgOverLimit.toFixed(1)}${unitSuffix}`,
      });
      const isUp = item.delta > 0;
      right.createSpan({
        cls: `mca-badge ${isUp ? "is-up" : "is-down"}`,
        text: `${isUp ? "+" : ""}${item.delta.toFixed(1)}${unitSuffix}`,
      });
    }
  }

  private renderRecordDaysSection(
    container: HTMLElement,
    report: AnalyticsReport
  ): void {
    const rec = report.recordDaysReport;
    const isOpen = this.recordDetailsOpen;

    const section = container.createDiv({
      cls: `mca-island mca-pr-details ${isOpen ? "is-open" : ""}`,
    });

    const headerBtn = section.createEl("button", {
      cls: "mca-pr-summary",
      attr: { type: "button", "aria-expanded": String(isOpen) },
    });

    const left = headerBtn.createDiv({ cls: "mca-pr-summary-left" });
    const chevronEl = left.createSpan({
      cls: "mca-chevron",
      attr: { "aria-hidden": "true" },
    });
    setIcon(chevronEl, "chevron-right");
    left.createSpan({
      cls: "mca-sec-title",
      text: "Дни рекордов vs обычные тренировки",
    });

    const prHintText =
      rec.comparisonBaseline === "workout_days"
        ? `${rec.totalRecordDaysInPeriod} из ${rec.totalWorkoutDaysInPeriod} трен.`
        : `${rec.totalRecordDaysInPeriod} из ${report.totalRecords} дн.`;
    headerBtn.createSpan({ cls: "mca-sec-hint", text: prHintText });

    const collapseWrap = section.createDiv({
      cls: `mca-pr-collapse ${isOpen ? "is-open" : ""}`,
    });
    const collapseInner = collapseWrap.createDiv({
      cls: "mca-pr-collapse-inner",
    });
    const body = collapseInner.createDiv({ cls: "mca-pr-body" });

    headerBtn.onclick = () => {
      this.recordDetailsOpen = !this.recordDetailsOpen;
      section.toggleClass("is-open", this.recordDetailsOpen);
      collapseWrap.toggleClass("is-open", this.recordDetailsOpen);
      headerBtn.setAttribute("aria-expanded", String(this.recordDetailsOpen));
    };

    if (rec.totalRecordDaysInPeriod === 0 || rec.rows.length === 0) {
      body.createDiv({
        cls: "mca-empty",
        text: "Рекордов за период нет. Выберите «90 дн.» или «Всё».",
      });
      return;
    }

    if (rec.lowSampleOverall) {
      body.createDiv({
        cls: "mca-pr-warning",
        text: `Мало рекордов (${rec.totalRecordDaysInPeriod} дн.) — средние ориентировочные.`,
      });
    }

    const tableWrap = body.createDiv({ cls: "mca-pr-table-wrap" });
    const table = tableWrap.createEl("table", { cls: "mca-pr-table" });
    const thead = table.createEl("thead");
    const trH = thead.createEl("tr");
    trH.createEl("th", { text: "Показатель" });
    trH.createEl("th", { text: "Рекорд" });
    trH.createEl("th", {
      text: rec.comparisonBaseline === "workout_days" ? "Обычн. трен." : "Обычный",
    });
    trH.createEl("th", { text: "Δ" });

    const tbody = table.createEl("tbody");
    for (const row of rec.rows) {
      const tr = tbody.createEl("tr", {
        cls: row.lowSample ? "is-low-sample" : "",
        attr: {
          title: `Дней: ${row.countRecordDays} рек. / ${row.countOtherDays} об.`,
        },
      });

      const cleanName = row.label.replace(/^Привычка:\s*/i, "");
      const tdName = tr.createEl("td", { cls: "mca-pr-td-name" });
      tdName.createSpan({ text: cleanName });
      if (row.lowSample) {
        tdName.createSpan({ cls: "mca-low-tag", text: "мало" });
      }

      const fmtVal = (val: number | null) => {
        if (val === null) return "—";
        if (row.kind === "habit_pct") return `${Math.round(val)}%`;
        if (row.key === "bedtimeHour") return formatHourOfDay(val);
        return `${r2(val).toLocaleString("ru-RU")} ${row.unit}`;
      };

      tr.createEl("td", {
        cls: "mca-pr-td-num",
        text: fmtVal(row.avgRecordDays),
      });
      tr.createEl("td", {
        cls: "mca-pr-td-num",
        text: fmtVal(row.avgOtherDays),
      });

      const tdDelta = tr.createEl("td", { cls: "mca-pr-td-delta" });
      if (row.delta === null) {
        tdDelta.setText("—");
      } else {
        const sign = row.delta > 0 ? "+" : "";
        const unitSuffix = row.kind === "habit_pct" ? "%" : ` ${row.unit}`;
        const deltaText =
          row.key === "bedtimeHour"
            ? formatHourDeltaHuman(row.delta)
            : `${sign}${r2(row.delta).toLocaleString("ru-RU")}${unitSuffix}`;
        const isGood =
          row.delta === 0
            ? null
            : row.higherIsBetter
              ? row.delta > 0
              : row.delta < 0;
        tdDelta.createSpan({
          cls:
            "mca-badge" +
            (isGood === true ? " is-up" : isGood === false ? " is-down" : ""),
          text: deltaText,
        });
      }
    }
  }
}