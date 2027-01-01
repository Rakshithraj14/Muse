import type { ScoringCriteriaConfig, ScoringCriterion } from "@leadlens/shared";
import { scoringCriteriaConfigSchema } from "@leadlens/shared/schemas";
import {
  cloneDefaultCriteria,
  defaultScoringConfig,
  normalizePointsTo100,
  slugifyCriterionId,
  totalCriteriaPoints,
} from "@leadlens/shared/scoring";
import { useEffect, useRef, useState } from "react";
import { ApiError } from "../core/sync/api-client";
import { scoringStore, useScoringCriteria } from "../scoring";
import { sync, useSyncStatus } from "../sync";
import { Icon } from "./Icon";

const SEGMENT_COLORS = [
  "#ff6a00",
  "#c8f135",
  "#38bdf8",
  "#f59e0b",
  "#a78bfa",
  "#34d399",
  "#fb7185",
  "#94a3b8",
  "#f97316",
  "#22d3ee",
  "#facc15",
  "#e879f9",
];

const MODE_BADGE: Record<ScoringCriteriaConfig["mode"], { label: string; className: string }> = {
  default: {
    label: "Default · AI allocates",
    className: "border-lime-frame/45 bg-lime-frame/15 text-lime-frame",
  },
  ai: {
    label: "AI allocated",
    className: "border-emerald-400/45 bg-emerald-400/15 text-emerald-300",
  },
  custom: {
    label: "Custom weights",
    className: "border-white/25 bg-white/10 text-stat-hero-ink",
  },
};

/**
 * Roadmap #5 scoring criteria editor: 6 defaults, editable name/guidance/points,
 * total strictly equals 100, AI allocation option, works both locally and synced.
 */
export function ScoringCriteriaPanel() {
  const status = useSyncStatus();
  const user = status?.user ?? null;
  const token = user && sync ? sync.getToken() : null;
  const stored = useScoringCriteria();

  const [criteria, setCriteria] = useState<ScoringCriterion[]>(stored.criteria);
  const [mode, setMode] = useState<ScoringCriteriaConfig["mode"]>(stored.mode);
  const [phase, setPhase] = useState<"ready" | "loading" | "saving" | "allocating">("ready");
  const [notice, setNotice] = useState("");
  const [error, setError] = useState("");
  const [fieldError, setFieldError] = useState("");
  const dirtyRef = useRef(false);

  useEffect(() => {
    if (!user || !sync || !token) return;
    let active = true;
    setPhase("loading");
    sync
      .getApi()
      .getScoringCriteria(token)
      .then((loaded) => {
        if (!active) return;
        scoringStore.set(loaded);
        if (!dirtyRef.current) {
          setCriteria(loaded.criteria);
          setMode(loaded.mode);
        }
        setPhase("ready");
      })
      .catch(() => {
        if (active) setPhase("ready");
      });
    return () => {
      active = false;
    };
  }, [user?.id, token]);

  const total = totalCriteriaPoints(criteria);
  const diff = 100 - total;
  const isValidTotal = total === 100;

  function markCustom(next: ScoringCriterion[]) {
    dirtyRef.current = true;
    setCriteria(next);
    setMode("custom");
    setNotice("");
    setError("");
    setFieldError("");
  }

  function updateItem<K extends keyof ScoringCriterion>(index: number, key: K, value: ScoringCriterion[K]) {
    markCustom(criteria.map((item, i) => (i === index ? { ...item, [key]: value } : item)));
  }

  function addCriterion() {
    if (criteria.length >= 12) return;
    const name = `Criterion ${criteria.length + 1}`;
    markCustom([
      ...criteria,
      {
        id: `${slugifyCriterionId(name, criteria.length)}_${Date.now().toString(36).slice(-3)}`,
        name,
        guidance: "",
        points: 0,
      },
    ]);
  }

  function removeCriterion(index: number) {
    if (criteria.length <= 1) return;
    markCustom(criteria.filter((_, i) => i !== index));
  }

  function autoBalance() {
    markCustom(normalizePointsTo100(criteria));
    setNotice("Balanced points proportionally to total 100. Save to apply.");
  }

  async function allocateWithAi() {
    if (!user || !sync || !token) {
      setError("Sign in on the General tab with a paid plan and saved company profile to allocate with AI.");
      return;
    }
    setError("");
    setNotice("");
    setFieldError("");
    setPhase("allocating");
    try {
      const result = await sync.getApi().allocateScoringCriteria(token, criteria);
      dirtyRef.current = true;
      setCriteria(result.criteria);
      setMode("ai");
      setNotice("AI allocated 100 points based on your company profile. Review and save.");
    } catch (err) {
      setError(
        err instanceof ApiError
          ? err.message
          : "Could not allocate weights with AI. Check your connection and try again.",
      );
    } finally {
      setPhase("ready");
    }
  }

  async function save() {
    setError("");
    setNotice("");
    setFieldError("");

    const candidate: ScoringCriteriaConfig = { criteria, mode };
    const parsed = scoringCriteriaConfigSchema.safeParse(candidate);
    if (!parsed.success) {
      setFieldError(parsed.error.issues[0]?.message ?? "Check your criteria before saving.");
      return;
    }

    setPhase("saving");
    scoringStore.set(parsed.data);
    try {
      if (user && sync && token) {
        const saved = await sync.getApi().saveScoringCriteria(token, parsed.data);
        scoringStore.set(saved);
        setCriteria(saved.criteria);
        setMode(saved.mode);
      }
      dirtyRef.current = false;
      setNotice("Scoring criteria saved. New AI lead scores will use these weights.");
    } catch (err) {
      setError(
        err instanceof ApiError
          ? err.message
          : "Saved on this device, but could not sync to your account yet.",
      );
    } finally {
      setPhase("ready");
    }
  }

  async function resetDefaults() {
    setError("");
    setNotice("");
    setFieldError("");
    const defaults = defaultScoringConfig();
    setPhase("saving");
    try {
      if (user && sync && token) {
        const reset = await sync.getApi().resetScoringCriteria(token);
        scoringStore.set(reset);
        setCriteria(reset.criteria);
        setMode(reset.mode);
      } else {
        scoringStore.reset();
        setCriteria(cloneDefaultCriteria());
        setMode("default");
      }
      dirtyRef.current = false;
      setNotice("Reset to the 6 default criteria. AI allocates weights per lead until you customize them.");
    } catch (err) {
      scoringStore.reset();
      setCriteria(defaults.criteria);
      setMode("default");
      dirtyRef.current = false;
      setError(
        err instanceof ApiError
          ? err.message
          : "Reset on this device, but could not reset on your account yet.",
      );
    } finally {
      setPhase("ready");
    }
  }

  return (
    <div className="space-y-5">
      {/* Live total = 100 hero meter */}
      <section className="stat-hero space-y-4">
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div className="space-y-1">
            <p className="text-[0.75rem] font-bold tracking-[0.04em] text-stat-hero-muted uppercase">
              Total weight budget
            </p>
            <div className="flex items-baseline gap-2">
              <span
                className={`numeral text-[3rem] ${
                  isValidTotal ? "text-lime-frame" : diff > 0 ? "text-warning" : "text-danger"
                }`}
              >
                {total}
              </span>
              <span className="numeral text-[1.5rem] text-stat-hero-muted">/ 100</span>
            </div>
          </div>
          <span className={`chip ${MODE_BADGE[mode].className}`}>{MODE_BADGE[mode].label}</span>
        </div>

        {/* Segmented allocation bar */}
        <div
          className="flex h-3 w-full overflow-hidden rounded-full bg-white/12"
          role="img"
          aria-label={`Point allocation totaling ${total} out of 100`}
        >
          {criteria.map((criterion, index) => {
            const width = Math.max(0, criterion.points);
            if (width === 0) return null;
            const scale = total > 100 ? (width / total) * 100 : width;
            return (
              <span
                key={criterion.id}
                title={`${criterion.name}: ${criterion.points} pts`}
                style={{
                  width: `${scale}%`,
                  backgroundColor: SEGMENT_COLORS[index % SEGMENT_COLORS.length],
                }}
                className="h-full transition-[width] duration-200 first:rounded-l-full last:rounded-r-full"
              />
            );
          })}
        </div>

        <div className="flex flex-wrap items-center justify-between gap-2 text-[0.8125rem]">
          <p className={isValidTotal ? "text-stat-hero-muted" : diff > 0 ? "font-semibold text-warning" : "font-semibold text-danger"}>
            {isValidTotal
              ? mode === "default"
                ? "Using 6 defaults. When left default, AI tailors weights to your company profile."
                : "Ready to save. Total equals 100 points."
              : diff > 0
                ? `Add ${diff} more ${diff === 1 ? "point" : "points"} to reach 100.`
                : `Remove ${Math.abs(diff)} ${Math.abs(diff) === 1 ? "point" : "points"} to reach 100.`}
          </p>
          {!isValidTotal && (
            <button
              type="button"
              className="btn min-h-9 px-3 text-xs"
              onClick={autoBalance}
            >
              Auto-balance to 100
            </button>
          )}
        </div>
      </section>

      {/* Editable criteria list */}
      <section className="panel space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div>
            <h2>Scoring criteria ({criteria.length})</h2>
            <p className="text-[0.875rem] text-muted">
              Edit name, guidance, and points. Every lead score shows a breakdown across these criteria.
            </p>
          </div>
          <div className="flex flex-wrap gap-2">
            <button
              type="button"
              className="btn min-h-10 border-accent/55 bg-accent-soft px-3.5 text-xs font-bold text-accent-text hover:bg-accent/25"
              disabled={phase === "allocating" || phase === "saving"}
              onClick={() => void allocateWithAi()}
            >
              <Icon
                name="sparkles"
                className={`size-4 ${phase === "allocating" ? "animate-pulse" : ""}`}
                strokeWidth={2.2}
              />
              {phase === "allocating" ? "Allocating..." : "Allocate with AI"}
            </button>
            <button
              type="button"
              className="btn min-h-10 px-3.5 text-xs"
              disabled={criteria.length >= 12}
              onClick={addCriterion}
            >
              <Icon name="plus" className="size-4" strokeWidth={2.2} />
              Add criterion
            </button>
          </div>
        </div>

        <ul className="space-y-3">
          {criteria.map((item, index) => {
            const swatch = SEGMENT_COLORS[index % SEGMENT_COLORS.length]!;
            return (
              <li
                key={item.id}
                className="space-y-3 rounded-[20px] border border-hairline bg-panel-subtle p-4"
              >
                <div className="flex flex-wrap items-start gap-3">
                  <span
                    aria-hidden="true"
                    className="mt-3 size-3 shrink-0 rounded-full"
                    style={{ backgroundColor: swatch }}
                  />
                  <div className="min-w-[11rem] flex-1">
                    <label className="label text-[0.75rem]">
                      Name
                      <input
                        className="field mt-1 min-h-11"
                        value={item.name}
                        maxLength={80}
                        placeholder="Criterion name"
                        onChange={(event) => updateItem(index, "name", event.target.value)}
                      />
                    </label>
                  </div>

                  <div className="w-24 shrink-0">
                    <label className="label text-[0.75rem]">
                      Points
                      <input
                        type="number"
                        min={0}
                        max={100}
                        step={1}
                        inputMode="numeric"
                        aria-label={`${item.name} points`}
                        className="field mt-1 min-h-11 text-center font-heading font-extrabold tabular-nums"
                        value={item.points}
                        onChange={(event) => {
                          const parsed = Number.parseInt(event.target.value, 10);
                          updateItem(index, "points", Number.isNaN(parsed) ? 0 : Math.max(0, Math.min(100, parsed)));
                        }}
                      />
                    </label>
                  </div>

                  <button
                    type="button"
                    className="icon-btn mt-5 hover:bg-danger/12 hover:text-danger"
                    aria-label={`Remove ${item.name}`}
                    disabled={criteria.length <= 1}
                    onClick={() => removeCriterion(index)}
                  >
                    <Icon name="trash" className="size-4.5" strokeWidth={2} />
                  </button>
                </div>

                <div>
                  <input
                    type="range"
                    min={0}
                    max={100}
                    step={1}
                    aria-label={`Adjust ${item.name} weight`}
                    className="range-input mt-0"
                    value={item.points}
                    onChange={(event) => updateItem(index, "points", Number(event.target.value))}
                  />
                </div>

                <label className="label text-[0.75rem]">
                  Guidance for AI
                  <textarea
                    className="field mt-1 min-h-16 resize-y text-[0.875rem]"
                    maxLength={400}
                    value={item.guidance}
                    placeholder="What makes a lead score high or low on this criterion?"
                    onChange={(event) => updateItem(index, "guidance", event.target.value)}
                  />
                </label>
              </li>
            );
          })}
        </ul>

        {(fieldError || error) && (
          <p role="alert" className="text-[0.875rem] font-semibold text-danger">
            {fieldError || error}
          </p>
        )}
        {notice && (
          <p role="status" className="text-[0.875rem] font-semibold text-success">
            {notice}
          </p>
        )}

        <div className="flex flex-wrap gap-2.5 pt-1">
          <button
            type="button"
            className="btn btn-primary flex-1"
            disabled={!isValidTotal || phase === "saving" || phase === "allocating"}
            onClick={() => void save()}
          >
            <Icon name="check" className="size-4.5" strokeWidth={2.2} />
            {phase === "saving" ? "Saving..." : "Save criteria"}
          </button>
          <button
            type="button"
            className="btn"
            disabled={phase === "saving" || phase === "allocating"}
            onClick={() => void resetDefaults()}
          >
            <Icon name="rotateCw" className="size-4" strokeWidth={2} />
            Reset defaults
          </button>
        </div>
      </section>
    </div>
  );
}
