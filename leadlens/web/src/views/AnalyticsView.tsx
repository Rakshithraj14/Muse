import type { AnalyticsSummary, CrmProviderId, CrmPushResult } from "@leadlens/shared";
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
import { ApiError } from "../core/sync/api-client";
import { downloadCsv, downloadEventCsv, useEvents, useLeads } from "../leads";
import { leadsLink } from "../route";
import { sync, useSyncStatus } from "../sync";

const dayFormat = new Intl.DateTimeFormat(undefined, { day: "numeric", month: "short" });

export function AnalyticsView() {
  const leads = useLeads();
  const events = useEvents();
  const account = useSyncStatus();
  const user = account?.user ?? null;
  const token = user && sync ? sync.getToken() : null;
  const cacheKey = accountCacheKey(user?.id, token);
  const localStats = computeLocalAnalytics(leads, events);
  const [serverStats, setServerStats] = useState<AnalyticsSummary | null>(
    () => getCachedAccount(cacheKey, "analytics") ?? null,
  );
  const [statsSource, setStatsSource] = useState<"local" | "cloud">(() =>
    getCachedAccount(cacheKey, "analytics") !== undefined ? "cloud" : "local",
  );
  const [crmResult, setCrmResult] = useState<CrmPushResult | null>(null);
  const [crmError, setCrmError] = useState("");
  const [pushing, setPushing] = useState<CrmProviderId | null>(null);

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
  }, [user?.id, token, cacheKey, leads.length]);

  const stats = statsSource === "cloud" && serverStats ? serverStats : localStats;
  const maxDay = Math.max(1, ...stats.scansPerDay.map((d) => d.count));

  async function pushCrm(provider: CrmProviderId) {
    const token = sync?.getToken();
    if (!token || !sync || leads.length === 0) return;
    setPushing(provider);
    setCrmError("");
    setCrmResult(null);
    try {
      const result = await sync.getApi().pushToCrm(
        token,
        provider,
        leads.slice(0, 200).map((lead) => lead.id),
      );
      setCrmResult(result);
    } catch (err) {
      setCrmError(err instanceof ApiError ? err.message : `Could not push to ${provider}.`);
    } finally {
      setPushing(null);
    }
  }

  return (
    <div className="space-y-5">
      <div className="space-y-3 sm:flex sm:items-end sm:justify-between sm:gap-3 sm:space-y-0">
        <SectionTabs current="Stats" />
        <div className="flex items-center justify-between gap-3 sm:justify-end">
          <span className="text-[0.875rem] font-semibold text-muted sm:hidden">Overview</span>
          <span className="chip border-hairline bg-panel text-muted">
            <span
              aria-hidden="true"
              className={`size-2 rounded-full ${statsSource === "cloud" ? "bg-accent" : "bg-success"}`}
            />
            {statsSource === "cloud" ? "Synced account" : "On this device"}
          </span>
        </div>
      </div>

      {/* Hero KPI row */}
      <div className="grid grid-cols-2 gap-3">
        <div className="stat-hero flex flex-col justify-between p-4 sm:p-5">
          <span className="text-[0.75rem] font-bold tracking-[0.04em] text-stat-hero-muted uppercase">
            Total leads
          </span>
          <p className="numeral mt-3 text-[3rem] text-lime-frame sm:text-[3.5rem]">
            {stats.totalLeads}
          </p>
        </div>
        <div className="panel flex flex-col justify-between p-4 sm:p-5">
          <span className="text-[0.75rem] font-bold tracking-[0.02em] text-muted">Last 7 days</span>
          <p className="numeral mt-3 text-[2.75rem] text-text sm:text-[3.25rem]">
            {stats.leadsLast7Days}
          </p>
        </div>
        <div className="panel flex flex-col justify-between p-4 sm:p-5">
          <span className="text-[0.75rem] font-bold tracking-[0.02em] text-muted">Complete contact</span>
          <p className="numeral mt-3 text-[2.5rem] text-success sm:text-[2.75rem]">
            {stats.withBoth}
          </p>
          <p className="mt-1 text-[0.75rem] text-muted">Has phone and email</p>
        </div>
        <div className="panel flex flex-col justify-between p-4 sm:p-5">
          <span className="text-[0.75rem] font-bold tracking-[0.02em] text-muted">Missing contact</span>
          <p
            className={`numeral mt-3 text-[2.5rem] sm:text-[2.75rem] ${
              stats.missingContact > 0 ? "text-warning" : "text-text"
            }`}
          >
            {stats.missingContact}
          </p>
          <p className="mt-1 text-[0.75rem] text-muted">No phone or email</p>
        </div>
      </div>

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

      {/* Per-event stats and export */}
      <section className="panel space-y-4">
        <div className="flex items-center justify-between gap-2">
          <h2>By event</h2>
          <button
            type="button"
            className="btn min-h-11 px-4 text-[0.8125rem]"
            disabled={leads.length === 0}
            onClick={() => downloadCsv(leads, events)}
          >
            <Icon name="download" className="size-4" strokeWidth={2} />
            Export CSV
          </button>
        </div>
        {stats.byEvent.length === 0 ? (
          <p className="text-[0.9375rem] text-muted">No leads grouped by event yet.</p>
        ) : (
          <ul className="divide-y divide-hairline">
            {stats.byEvent.map((item) => {
              const localCount = leadsForEvent(leads, events, item.eventId).length;
              const exportLabel =
                localCount > 0
                  ? `Export CSV for ${item.eventName}`
                  : `No leads on this device to export for ${item.eventName}`;
              return (
                <li
                  key={item.eventId ?? "none"}
                  className="flex items-center justify-between gap-2 py-1"
                >
                  <a
                    href={leadsLink(item.eventId)}
                    className="flex min-h-11 min-w-0 flex-1 items-center gap-2 py-1.5 font-semibold text-text hover:text-accent-text"
                  >
                    <span className="min-w-0 flex-1">
                      <span className="block truncate">{item.eventName}</span>
                      {localCount === 0 && (
                        <span className="block text-[0.75rem] font-medium text-muted">
                          No leads on this device
                        </span>
                      )}
                    </span>
                    <span className="shrink-0 rounded-full bg-pill px-2.5 py-0.5 text-[0.8125rem] font-bold text-text tabular-nums">
                      {item.count}
                    </span>
                  </a>
                  <button
                    type="button"
                    className="icon-btn shrink-0 border border-hairline text-text disabled:cursor-not-allowed disabled:opacity-35 disabled:hover:bg-transparent disabled:hover:text-text disabled:active:scale-100"
                    aria-label={exportLabel}
                    title={exportLabel}
                    disabled={localCount === 0}
                    onClick={() => downloadEventCsv(leads, events, item.eventId, item.eventName)}
                  >
                    <Icon name="download" className="size-4.5" strokeWidth={2} />
                  </button>
                </li>
              );
            })}
          </ul>
        )}
      </section>

      {/* Mocked CRM push adapters */}
      <section className="panel space-y-3.5">
        <div className="space-y-1">
          <h2>CRM export (preview adapters)</h2>
          <p className="text-[0.875rem] text-muted">
            {user
              ? "Formats leads for HubSpot, Zoho or Google Sheets via mock API adapters until OAuth tokens are connected."
              : sync
                ? "Sign in on Settings to test the HubSpot, Zoho and Sheets export adapters."
                : "Accounts are turned off on this build. Sign in when enabled to test HubSpot, Zoho and Sheets adapters."}
          </p>
        </div>
        <div className="grid grid-cols-3 gap-2 sm:flex sm:flex-wrap">
          {(
            [
              { id: "hubspot", label: "HubSpot" },
              { id: "zoho", label: "Zoho" },
              { id: "sheets", label: "Sheets" },
            ] as const
          ).map(({ id, label }) => (
            <button
              key={id}
              type="button"
              className="btn min-h-11 px-2.5 text-[0.8125rem] sm:px-4"
              disabled={!user || leads.length === 0 || pushing !== null}
              onClick={() => pushCrm(id)}
            >
              <Icon name="upload" className="size-3.5" strokeWidth={2} />
              {pushing === id ? "Pushing..." : label}
            </button>
          ))}
        </div>
        {crmResult && (
          <p role="status" className="text-[0.875rem] font-semibold text-success">
            Mock push to {crmResult.provider}: {crmResult.pushed} formatted, {crmResult.skipped} skipped.
          </p>
        )}
        {crmError && (
          <p role="alert" className="text-[0.875rem] font-semibold text-danger">
            {crmError}
          </p>
        )}
      </section>
    </div>
  );
}
