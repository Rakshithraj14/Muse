import type { AnalyticsSummary } from "@leadlens/shared";
import { useEffect, useState } from "react";
import { Icon } from "../components/Icon";
import { SectionTabs } from "../components/SectionTabs";
import {
  accountCacheKey,
  beginAccountRead,
  commitAccountRead,
  getCachedAccount,
  invalidateAccountCache,
} from "../core/account-cache";
import { computeLocalAnalytics } from "../core/analytics";
import { leadsForEvent } from "../core/csv";
import { STATUS_LABELS, STATUSES } from "../core/lead-status";
import { formatDueDate } from "../core/reminders";
import { ApiError } from "../core/sync/api-client";
import { downloadCsv, downloadEventCsv, useEvents, useLeads } from "../leads";
import { useReminders } from "../reminders";
import { leadsLink } from "../route";
import { sync, useSyncStatus } from "../sync";

const dayFormat = new Intl.DateTimeFormat(undefined, { day: "numeric", month: "short" });

export function AnalyticsView() {
  const leads = useLeads();
  const events = useEvents();
  const reminders = useReminders();
  const account = useSyncStatus();
  const user = account?.user ?? null;
  const token = user && sync ? sync.getToken() : null;
  const cacheKey = accountCacheKey(user?.id, token);
  const localStats = computeLocalAnalytics(leads, events, reminders);
  const [serverStats, setServerStats] = useState<AnalyticsSummary | null>(
    () => getCachedAccount(cacheKey, "analytics") ?? null,
  );
  const [statsSource, setStatsSource] = useState<"local" | "cloud">(() =>
    getCachedAccount(cacheKey, "analytics") !== undefined ? "cloud" : "local",
  );

  useEffect(() => {
    if (!user || !sync || !token) {
      setServerStats(null);
      setStatsSource("local");
      return;
    }
    const cached = getCachedAccount(cacheKey, "analytics");
    if (cached !== undefined) {
      setServerStats(cached);
      setStatsSource("cloud");
    } else {
      setServerStats(null);
      setStatsSource("local");
    }
    let active = true;
    const reqSeq = beginAccountRead();
    sync
      .getApi()
      .getAnalytics(token)
      .then((data) => {
        const committed = commitAccountRead(cacheKey, "analytics", data, reqSeq);
        if (!active || !committed) return;
        setServerStats(data);
        setStatsSource("cloud");
      })
      .catch((err: unknown) => {
        if (!active) return;
        if (err instanceof ApiError && err.status === 401) {
          invalidateAccountCache(cacheKey, "analytics");
          setServerStats(null);
          setStatsSource("local");
          return;
        }
        if (getCachedAccount(cacheKey, "analytics") === undefined) {
          setStatsSource("local");
        }
      });
    return () => {
      active = false;
    };
  }, [user?.id, token, cacheKey, account?.lastSyncedAt]);

  // An API from before these widgets does not count ratings yet.
  const cloudStats = statsSource === "cloud" && serverStats?.byRating ? serverStats : null;
  // Reminders never leave this device, and only it knows which day it is for the user.
  const stats = cloudStats ? { ...cloudStats, remindersDue: localStats.remindersDue } : localStats;
  const maxDay = Math.max(1, ...stats.scansPerDay.map((d) => d.count));
  const ratingTotal =
    stats.byRating.hot + stats.byRating.warm + stats.byRating.cold + stats.byRating.unrated;
  const remindersOpen = stats.remindersDue.overdue + stats.remindersDue.today + stats.remindersDue.upcoming;

  const ratingSegments = [
    { id: "hot", label: "Hot", count: stats.byRating.hot, bar: "bg-danger", text: "text-danger" },
    { id: "warm", label: "Warm", count: stats.byRating.warm, bar: "bg-warning", text: "text-warning" },
    { id: "cold", label: "Cold", count: stats.byRating.cold, bar: "bg-muted/70", text: "text-muted" },
    { id: "unrated", label: "Unrated", count: stats.byRating.unrated, bar: "bg-pill", text: "text-muted" },
  ] as const;

  return (
    <div className="space-y-5">
      <div className="space-y-3 sm:flex sm:items-end sm:justify-between sm:gap-3 sm:space-y-0">
        <SectionTabs current="Stats" />
        <div className="flex items-center justify-between gap-3 sm:justify-end">
          <span className="text-[0.875rem] font-semibold text-muted sm:hidden">Dashboard</span>
          <span className="chip border-hairline bg-panel text-muted">
            <span
              aria-hidden="true"
              className={`size-2 rounded-full ${cloudStats ? "bg-accent" : "bg-success"}`}
            />
            {cloudStats ? "Synced account" : "On this device"}
          </span>
        </div>
      </div>

      {/* Dashboard widgets: Opportunities & Reminders due */}
      <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
        <a
          href="#/leads"
          className="stat-hero group flex flex-col justify-between p-4 transition-transform duration-150 hover:scale-[1.005] sm:p-5"
        >
          <div className="flex items-center justify-between gap-2">
            <span className="inline-flex items-center gap-1.5 text-[0.75rem] font-bold tracking-[0.04em] text-stat-hero-muted uppercase">
              <Icon name="sparkles" className="size-3.5 text-lime-frame" strokeWidth={2.2} />
              Opportunities
            </span>
            <Icon
              name="arrowRight"
              className="size-4 text-stat-hero-muted transition-transform group-hover:translate-x-0.5 group-hover:text-lime-frame"
              strokeWidth={2.2}
            />
          </div>
          <div className="mt-3 flex items-baseline justify-between gap-3">
            <p className="numeral text-[3rem] text-lime-frame sm:text-[3.5rem]">
              {stats.opportunities}
            </p>
            <p className="text-right text-[0.8125rem] font-semibold text-stat-hero-muted tabular-nums">
              {stats.byRating.hot} hot · {stats.byRating.warm} warm
              <br />
              {stats.byStatus["follow-up"]} follow-up
            </p>
          </div>
        </a>

        <a
          href="#/reminders"
          className="panel panel-interactive group flex flex-col justify-between p-4 sm:p-5"
        >
          <div className="flex items-center justify-between gap-2">
            <span className="inline-flex items-center gap-1.5 text-[0.75rem] font-bold tracking-[0.04em] text-muted uppercase">
              <Icon name="bell" className="size-3.5 text-accent-text" strokeWidth={2.2} />
              Reminders due
            </span>
            <Icon
              name="arrowRight"
              className="size-4 text-muted transition-transform group-hover:translate-x-0.5 group-hover:text-accent-text"
              strokeWidth={2.2}
            />
          </div>
          <div className="mt-3 flex flex-wrap items-end justify-between gap-3">
            <p
              className={`numeral text-[3rem] sm:text-[3.5rem] ${
                stats.remindersDue.overdue > 0 ? "text-danger" : "text-text"
              }`}
            >
              {stats.remindersDue.overdue > 0 ? stats.remindersDue.overdue : remindersOpen}
            </p>
            <div className="flex flex-wrap justify-end gap-1.5 text-[0.75rem] font-bold tabular-nums">
              <span
                className={`chip ${
                  stats.remindersDue.overdue > 0
                    ? "border-danger/40 bg-danger/12 text-danger"
                    : "border-hairline bg-panel-subtle text-muted"
                }`}
              >
                {stats.remindersDue.overdue} overdue
              </span>
              <span
                className={`chip ${
                  stats.remindersDue.today > 0
                    ? "border-accent-text/40 bg-accent-soft text-accent-text"
                    : "border-hairline bg-panel-subtle text-muted"
                }`}
              >
                {stats.remindersDue.today} today
              </span>
              <span className="chip border-hairline bg-panel-subtle text-muted">
                {stats.remindersDue.upcoming} upcoming
              </span>
            </div>
          </div>
        </a>
      </div>

      {/* Rating mix widget */}
      <section className="panel space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <h2>Rating mix</h2>
          <span className="text-[0.8125rem] font-semibold text-muted tabular-nums">
            {ratingTotal} active {ratingTotal === 1 ? "lead" : "leads"}
          </span>
        </div>

        {ratingTotal === 0 ? (
          <p className="py-2 text-[0.9375rem] text-muted">
            Score leads or scan cards to see your Hot, Warm, and Cold pipeline mix here.
          </p>
        ) : (
          <div className="space-y-3.5">
            <div
              className="flex h-4 w-full overflow-hidden rounded-full bg-input"
              role="img"
              aria-label={`Rating mix: ${stats.byRating.hot} hot, ${stats.byRating.warm} warm, ${stats.byRating.cold} cold, ${stats.byRating.unrated} unrated`}
            >
              {ratingSegments.map((seg) => {
                if (seg.count === 0) return null;
                const pct = (seg.count / ratingTotal) * 100;
                return (
                  <div
                    key={seg.id}
                    className={`h-full transition-[width] duration-300 ${seg.bar}`}
                    style={{ width: `${pct}%` }}
                    title={`${seg.label}: ${seg.count} (${Math.round(pct)}%)`}
                  />
                );
              })}
            </div>

            <div className="grid grid-cols-2 gap-2 sm:grid-cols-4">
              {ratingSegments.map((seg) => {
                const pct = ratingTotal > 0 ? Math.round((seg.count / ratingTotal) * 100) : 0;
                return (
                  <div
                    key={seg.id}
                    className="rounded-[16px] border border-hairline bg-panel-subtle px-3 py-2.5"
                  >
                    <div className="flex items-center justify-between gap-1">
                      <span className={`text-[0.75rem] font-bold ${seg.text}`}>{seg.label}</span>
                      <span className="text-[0.7rem] font-semibold text-muted tabular-nums">
                        {pct}%
                      </span>
                    </div>
                    <p className="numeral mt-1 text-[1.75rem] text-text">{seg.count}</p>
                  </div>
                );
              })}
            </div>
          </div>
        )}
      </section>

      {/* Secondary KPI row */}
      <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
        <div className="panel flex flex-col justify-between p-4">
          <span className="text-[0.75rem] font-bold tracking-[0.02em] text-muted">Total leads</span>
          <p className="numeral mt-2 text-[2.25rem] text-text">{stats.totalLeads}</p>
        </div>
        <div className="panel flex flex-col justify-between p-4">
          <span className="text-[0.75rem] font-bold tracking-[0.02em] text-muted">Last 7 days</span>
          <p className="numeral mt-2 text-[2.25rem] text-text">{stats.leadsLast7Days}</p>
        </div>
        <div className="panel flex flex-col justify-between p-4">
          <span className="text-[0.75rem] font-bold tracking-[0.02em] text-muted">Complete</span>
          <p className="numeral mt-2 text-[2.25rem] text-success">{stats.withBoth}</p>
          <p className="mt-0.5 text-[0.7rem] text-muted">Phone + email</p>
        </div>
        <div className="panel flex flex-col justify-between p-4">
          <span className="text-[0.75rem] font-bold tracking-[0.02em] text-muted">Missing info</span>
          <p
            className={`numeral mt-2 text-[2.25rem] ${
              stats.missingContact > 0 ? "text-warning" : "text-text"
            }`}
          >
            {stats.missingContact}
          </p>
          <p className="mt-0.5 text-[0.7rem] text-muted">No phone/email</p>
        </div>
      </div>

      {/* Event performance widget + per-event CSV export */}
      <section className="panel space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div>
            <h2>Event performance</h2>
            <p className="text-[0.8125rem] text-muted">
              Leads, ratings, and follow-up progress ranked by event.
            </p>
          </div>
          <button
            type="button"
            className="btn min-h-11 px-4 text-[0.8125rem]"
            disabled={leads.length === 0}
            onClick={() => downloadCsv(leads, events)}
          >
            <Icon name="download" className="size-4" strokeWidth={2} />
            Export all CSV
          </button>
        </div>
        {stats.byEvent.length === 0 ? (
          <p className="text-[0.9375rem] text-muted">No leads grouped by event yet.</p>
        ) : (
          <ul className="space-y-2.5">
            {stats.byEvent.map((item) => {
              const localCount = leadsForEvent(leads, events, item.eventId).length;
              const hot = item.hotCount ?? 0;
              const warm = item.warmCount ?? 0;
              const cold = item.coldCount ?? 0;
              const connected = item.connectedCount ?? 0;
              const connectedPct = item.count > 0 ? Math.round((connected / item.count) * 100) : 0;
              const sharePct =
                stats.totalLeads > 0 ? Math.max(4, Math.round((item.count / stats.totalLeads) * 100)) : 0;
              const exportLabel =
                localCount > 0
                  ? `Export CSV for ${item.eventName}`
                  : `No leads on this device to export for ${item.eventName}`;
              return (
                <li
                  key={item.eventId ?? "none"}
                  className="rounded-[18px] border border-hairline bg-panel-subtle p-3.5"
                >
                  <div className="flex items-start justify-between gap-2">
                    <a
                      href={leadsLink(item.eventId)}
                      className="min-w-0 flex-1 space-y-1 hover:text-accent-text"
                    >
                      <div className="flex flex-wrap items-center gap-2">
                        <span className="truncate font-heading text-[1rem] font-extrabold text-text">
                          {item.eventName}
                        </span>
                        <span className="rounded-full bg-pill px-2.5 py-0.5 text-[0.75rem] font-bold text-text tabular-nums">
                          {item.count} {item.count === 1 ? "lead" : "leads"}
                        </span>
                      </div>
                      {(item.date || item.location) && (
                        <p className="text-[0.75rem] font-medium text-muted">
                          {[item.date && formatDueDate(item.date), item.location].filter(Boolean).join(" · ")}
                        </p>
                      )}
                    </a>
                    <button
                      type="button"
                      className="icon-btn shrink-0 border border-hairline text-text disabled:cursor-not-allowed disabled:opacity-35"
                      aria-label={exportLabel}
                      title={exportLabel}
                      disabled={localCount === 0}
                      onClick={() => downloadEventCsv(leads, events, item.eventId, item.eventName)}
                    >
                      <Icon name="download" className="size-4.5" strokeWidth={2} />
                    </button>
                  </div>

                  <div className="mt-2.5 h-2 overflow-hidden rounded-full bg-input">
                    <div
                      className="h-full rounded-full bg-accent transition-[width] duration-300"
                      style={{ width: `${sharePct}%` }}
                    />
                  </div>

                  <div className="mt-2.5 flex flex-wrap items-center justify-between gap-2 text-[0.75rem] font-semibold tabular-nums">
                    <div className="flex flex-wrap gap-1.5">
                      {hot > 0 && (
                        <span className="chip border-danger/35 bg-danger/12 px-2 py-0.5 text-[0.6875rem] text-danger">
                          {hot} hot
                        </span>
                      )}
                      {warm > 0 && (
                        <span className="chip border-warning/35 bg-warning/12 px-2 py-0.5 text-[0.6875rem] text-warning">
                          {warm} warm
                        </span>
                      )}
                      {cold > 0 && (
                        <span className="chip border-border bg-pill px-2 py-0.5 text-[0.6875rem] text-muted">
                          {cold} cold
                        </span>
                      )}
                      {hot === 0 && warm === 0 && cold === 0 && (
                        <span className="text-muted">No ratings yet</span>
                      )}
                    </div>
                    <span className="text-muted">
                      {connected} connected ({connectedPct}%)
                    </span>
                  </div>
                </li>
              );
            })}
          </ul>
        )}
      </section>

      {/* 14-day scans bar chart */}
      <section className="panel space-y-4">
        <div className="flex items-center justify-between gap-2">
          <h2>Scans per day</h2>
          <span className="text-[0.8125rem] font-medium text-muted">Last 14 days</span>
        </div>
        {stats.totalLeads === 0 ? (
          <p className="py-4 text-center text-[0.9375rem] text-muted">
            Scan your first card to see daily activity here.
          </p>
        ) : (
          <div className="space-y-2" role="img" aria-label="Bar chart of leads captured per day over the last 14 days">
            <div className="flex h-28 items-end gap-1.5">
              {stats.scansPerDay.map((day) => {
                const heightPct = day.count === 0 ? 6 : Math.max(14, Math.round((day.count / maxDay) * 100));
                return (
                  <div
                    key={day.date}
                    className="flex h-full flex-1 items-end"
                    title={`${day.date}: ${day.count}`}
                  >
                    <div
                      className={`w-full rounded-full transition-[height] duration-300 ${
                        day.count > 0 ? "bg-accent" : "bg-pill"
                      }`}
                      style={{ height: `${heightPct}%` }}
                    />
                  </div>
                );
              })}
            </div>
            <div className="flex items-center justify-between text-[0.75rem] font-semibold text-muted tabular-nums">
              {[stats.scansPerDay[0], stats.scansPerDay[6], stats.scansPerDay[13]].map(
                (day) =>
                  day && (
                    <span key={day.date} className="whitespace-nowrap">
                      {dayFormat.format(new Date(`${day.date}T00:00:00Z`))}
                    </span>
                  ),
              )}
            </div>
          </div>
        )}
      </section>

      {/* Status breakdown */}
      <section className="panel space-y-4">
        <h2>By status</h2>
        <div className="space-y-3">
          {STATUSES.map((status) => {
            const count = stats.byStatus[status] ?? 0;
            const pct = stats.totalLeads > 0 ? Math.round((count / stats.totalLeads) * 100) : 0;
            return (
              <div key={status} className="space-y-1.5">
                <div className="flex items-center justify-between text-[0.875rem]">
                  <span className="font-semibold text-text">{STATUS_LABELS[status]}</span>
                  <span className="font-bold text-muted tabular-nums">
                    {count} ({pct}%)
                  </span>
                </div>
                <div className="h-2.5 overflow-hidden rounded-full bg-pill">
                  <div
                    className={`h-full rounded-full transition-[width] duration-300 ${
                      status === "connected"
                        ? "bg-success"
                        : status === "contacted"
                          ? "bg-text"
                          : "bg-warning"
                    }`}
                    style={{ width: `${pct}%` }}
                  />
                </div>
              </div>
            );
          })}
        </div>
      </section>

      {/* Cloud-only AI & Follow-up metrics when signed in */}
      {statsSource === "cloud" && serverStats && (
        <section className="grid grid-cols-3 gap-2.5 sm:gap-3">
          <div className="panel p-4">
            <p className="text-[0.75rem] font-bold text-muted">AI scans</p>
            <p className="numeral mt-2 text-[2.25rem] text-text">{serverStats.aiScansThisMonth}</p>
            <p className="mt-1 text-[0.6875rem] text-muted">This month</p>
          </div>
          <div className="panel p-4">
            <p className="text-[0.75rem] font-bold text-muted">Sequences</p>
            <p className="numeral mt-2 text-[2.25rem] text-text">{serverStats.sequencesActive}</p>
            <p className="mt-1 text-[0.6875rem] text-muted">Active</p>
          </div>
          <div className="panel p-4">
            <p className="text-[0.75rem] font-bold text-muted">Replies</p>
            <p className="numeral mt-2 text-[2.25rem] text-accent-text">
              {serverStats.responseRate}%
            </p>
            <p className="mt-1 text-[0.6875rem] text-muted">{serverStats.sequencesReplied} replied</p>
          </div>
        </section>
      )}
    </div>
  );
}
