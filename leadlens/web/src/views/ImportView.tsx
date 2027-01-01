import type { CompanyProfile, LeadEvent, ScanQuota } from "@leadlens/shared";
import { useEffect, useId, useMemo, useRef, useState, type ChangeEvent, type DragEvent } from "react";
import { Icon } from "../components/Icon";
import { PhotoPicker } from "../components/PhotoPicker";
import { PillSelect } from "../components/PillSelect";
import { SectionTabs } from "../components/SectionTabs";
import { Segmented } from "../components/Segmented";
import {
  accountCacheKey,
  beginAccountRead,
  commitAccountRead,
  getCachedAccount,
  invalidateAccountCache,
  setAccountCache,
} from "../core/account-cache";
import {
  buildImportPlan,
  detectColumnMapping,
  IMPORT_COLUMN_OPTIONS,
  type DuplicateMode,
  type ImportColumnTarget,
  type PlannedImportRow,
  type PlannedRowStatus,
} from "../core/bulk-import";
import { scoreImportedLeads, type BatchScoreProgress } from "../core/bulk-import-score";
import { MAX_IMPORT_FILE_BYTES, MAX_IMPORT_ROWS } from "../core/csv-parse";
import { checkEvent, dayOf, sortEvents } from "../core/events";
import { readImportFile, type ParsedImportFile } from "../core/import-file";
import { ApiError } from "../core/sync/api-client";
import { eventStore, leadStore, useEvents, useLeads } from "../leads";
import { createPoster, type Photo } from "../photo";
import { usePlan } from "../plan";
import { leadsLink } from "../route";
import { sync, useSyncStatus } from "../sync";

type EventChoice = "create" | "existing" | "none";
type PreviewFilter = "all" | PlannedRowStatus;

interface ImportOutcome {
  createdCount: number;
  updatedCount: number;
  skippedCount: number;
  invalidCount: number;
  event: LeadEvent | null;
  posterDropped: boolean;
}

const PREVIEW_PAGE_SIZE = 50;

const DUPLICATE_OPTIONS: ReadonlyArray<{ value: DuplicateMode; label: string }> = [
  { value: "skip", label: "Skip duplicates" },
  { value: "update", label: "Update existing" },
];

const EVENT_MODE_OPTIONS: ReadonlyArray<{ value: EventChoice; label: string }> = [
  { value: "create", label: "New event" },
  { value: "existing", label: "Existing" },
  { value: "none", label: "No event" },
];

const ROW_STATUS_META: Record<PlannedRowStatus, { label: string; className: string }> = {
  new: { label: "New", className: "border-accent/50 bg-accent-soft text-accent-text" },
  update: { label: "Update", className: "border-success/45 bg-success/12 text-success" },
  skip: { label: "Skipped", className: "border-border bg-pill text-muted" },
  invalid: { label: "Invalid", className: "border-danger/45 bg-danger/12 text-danger" },
};

const dayFormat = new Intl.DateTimeFormat(undefined, { day: "numeric", month: "long" });

function applyHeaderRow(parsed: ParsedImportFile, hasHeaderRow: boolean): { headers: string[]; rows: string[][] } {
  if (hasHeaderRow) {
    return { headers: parsed.headers, rows: parsed.rows };
  }
  const combined = [parsed.headers, ...parsed.rows];
  return {
    headers: parsed.headers.map((_, index) => `Column ${index + 1}`),
    rows: combined,
  };
}

function firstSample(rows: readonly string[][], columnIndex: number): string {
  for (let i = 0; i < Math.min(rows.length, 20); i++) {
    const value = (rows[i]?.[columnIndex] ?? "").trim();
    if (value) return value;
  }
  return "";
}

export function ImportView() {
  const existingLeads = useLeads();
  const events = useEvents();
  const { hasPaidAccess } = usePlan();
  const account = useSyncStatus();
  const user = account?.user ?? null;
  const token = user && sync ? sync.getToken() : null;
  const cacheKey = accountCacheKey(user?.id, token);

  const fileInputRef = useRef<HTMLInputElement>(null);
  const scoreStopRef = useRef(false);
  const eventNameId = useId();
  const eventDateId = useId();
  const eventLocationId = useId();

  const [quota, setQuota] = useState<ScanQuota | null>(() => getCachedAccount(cacheKey, "quota") ?? null);
  const [companyProfile, setCompanyProfile] = useState<CompanyProfile | null | undefined>(() =>
    getCachedAccount(cacheKey, "companyProfile"),
  );

  const [selectedFile, setSelectedFile] = useState<File | null>(null);
  const [parsed, setParsed] = useState<ParsedImportFile | null>(null);
  const [hasHeaderRow, setHasHeaderRow] = useState(true);
  const [mapping, setMapping] = useState<ImportColumnTarget[]>([]);
  const [autoDetected, setAutoDetected] = useState<boolean[]>([]);
  const [duplicateMode, setDuplicateMode] = useState<DuplicateMode>("skip");

  const [eventMode, setEventMode] = useState<EventChoice>("create");
  const [existingEventId, setExistingEventId] = useState<string>("");
  const [eventName, setEventName] = useState("");
  const [eventDate, setEventDate] = useState(() => dayOf(new Date()));
  const [eventLocation, setEventLocation] = useState("");
  const [eventPoster, setEventPoster] = useState<string | undefined>(undefined);
  const [eventErrors, setEventErrors] = useState<{ name?: string; date?: string }>({});
  const [posterError, setPosterError] = useState("");

  const [scoreAfterImport, setScoreAfterImport] = useState(true);
  const [previewFilter, setPreviewFilter] = useState<PreviewFilter>("all");
  const [visibleLimit, setVisibleLimit] = useState(PREVIEW_PAGE_SIZE);

  const [loading, setLoading] = useState(false);
  const [dragging, setDragging] = useState(false);
  const [fileError, setFileError] = useState("");
  const [importError, setImportError] = useState("");

  const [outcome, setOutcome] = useState<ImportOutcome | null>(null);
  const [scoreProgress, setScoreProgress] = useState<BatchScoreProgress | null>(null);

  useEffect(() => {
    if (!user || !sync || !token) {
      setQuota(null);
      setCompanyProfile(undefined);
      return;
    }
    setQuota(getCachedAccount(cacheKey, "quota") ?? null);
    setCompanyProfile(getCachedAccount(cacheKey, "companyProfile"));
    let active = true;
    const api = sync.getApi();
    const quotaSeq = beginAccountRead();
    const profileSeq = beginAccountRead();
    api
      .getScanQuota(token)
      .then((loaded) => {
        const committed = commitAccountRead(cacheKey, "quota", loaded, quotaSeq);
        if (active && committed) setQuota(loaded);
      })
      .catch((error: unknown) => {
        if (!active) return;
        if (error instanceof ApiError && error.status === 401) {
          invalidateAccountCache(cacheKey, "quota");
          setQuota(null);
        }
      });
    api
      .getCompanyProfile(token)
      .then((loaded) => {
        const committed = commitAccountRead(cacheKey, "companyProfile", loaded, profileSeq);
        if (active && committed) setCompanyProfile(loaded);
      })
      .catch((error: unknown) => {
        if (!active) return;
        if (error instanceof ApiError && error.status === 401) {
          invalidateAccountCache(cacheKey, "companyProfile");
          setCompanyProfile(undefined);
        }
      });
    return () => {
      active = false;
    };
  }, [user?.id, token, cacheKey]);

  const sortedEvents = useMemo(() => sortEvents(events), [events]);

  const table = useMemo(
    () => (parsed ? applyHeaderRow(parsed, hasHeaderRow) : null),
    [parsed, hasHeaderRow],
  );

  const selectedEventId = eventMode === "existing" ? existingEventId || null : null;

  const plan = useMemo(() => {
    if (!table) return null;
    return buildImportPlan({ rows: table.rows }, mapping, existingLeads, duplicateMode, selectedEventId);
  }, [table, mapping, existingLeads, duplicateMode, selectedEventId]);

  const filteredRows = useMemo(() => {
    if (!plan) return [];
    if (previewFilter === "all") return plan.rows;
    return plan.rows.filter((row) => row.status === previewFilter);
  }, [plan, previewFilter]);

  const remainingQuota = quota ? Math.max(0, quota.limit - quota.used) : 0;
  const canScore = Boolean(hasPaidAccess && user && sync && token && companyProfile && quota && remainingQuota > 0);

  async function loadFile(file: File, sheetIndex = 0, preserveEventName = false) {
    setFileError("");
    setImportError("");
    setLoading(true);
    try {
      const next = await readImportFile(file, sheetIndex);
      const detected = detectColumnMapping(next.headers, next.rows);
      setSelectedFile(file);
      setParsed(next);
      setHasHeaderRow(true);
      setMapping(detected);
      setAutoDetected(detected.map((target) => target !== "ignore"));
      setPreviewFilter("all");
      setVisibleLimit(PREVIEW_PAGE_SIZE);
      setOutcome(null);
      setScoreProgress(null);
      if (!preserveEventName) {
        const baseName = file.name.replace(/\.[^.]+$/, "").replace(/[_-]+/g, " ").trim();
        setEventName(baseName.slice(0, 80));
        setEventDate(dayOf(new Date()));
        setEventLocation("");
        setEventPoster(undefined);
        setEventErrors({});
        setPosterError("");
      }
      if (!existingEventId && sortedEvents.length > 0) {
        setExistingEventId(sortedEvents[0]!.id);
      }
    } catch (error) {
      setFileError(
        error instanceof Error
          ? error.message
          : "This file could not be opened. Choose a valid .csv or .xlsx file.",
      );
    } finally {
      setLoading(false);
    }
  }

  function handleFileChange(event: ChangeEvent<HTMLInputElement>) {
    const file = event.currentTarget.files?.[0];
    if (file) void loadFile(file);
    event.currentTarget.value = "";
  }

  function handleDrop(event: DragEvent<HTMLDivElement>) {
    event.preventDefault();
    setDragging(false);
    const file = event.dataTransfer.files?.[0];
    if (file) void loadFile(file);
  }

  function toggleHeaderRow() {
    if (!parsed) return;
    const nextHasHeader = !hasHeaderRow;
    const nextTable = applyHeaderRow(parsed, nextHasHeader);
    const detected = detectColumnMapping(nextTable.headers, nextTable.rows);
    setHasHeaderRow(nextHasHeader);
    setMapping(detected);
    setAutoDetected(detected.map((target) => target !== "ignore"));
  }

  function changeMapping(columnIndex: number, target: ImportColumnTarget) {
    setMapping((current) => current.map((item, idx) => (idx === columnIndex ? target : item)));
    setAutoDetected((current) => current.map((item, idx) => (idx === columnIndex ? false : item)));
  }

  function pickPoster(photo: Photo) {
    const poster = createPoster(photo);
    if (poster) {
      setEventPoster(poster);
      setPosterError("");
    } else {
      setPosterError("This picture could not be made small enough. Try another one.");
    }
  }

  function resetAll() {
    scoreStopRef.current = true;
    setSelectedFile(null);
    setParsed(null);
    setMapping([]);
    setAutoDetected([]);
    setFileError("");
    setImportError("");
    setOutcome(null);
    setScoreProgress(null);
    setEventPoster(undefined);
    setPosterError("");
    setEventErrors({});
  }

  async function runImport() {
    if (!plan || !table) return;
    setImportError("");

    if (!plan.hasContactColumn) {
      setImportError("Map at least one contact column (name, phone, email, company, or website) before importing.");
      return;
    }

    if (plan.counts.importable === 0) {
      setImportError("There are no valid new or updated leads to import.");
      return;
    }

    let chosenEvent: LeadEvent | null = null;
    let posterDropped = false;

    if (eventMode === "create") {
      const found = checkEvent({ name: eventName, date: eventDate, location: eventLocation });
      setEventErrors(found);
      if (found.name) {
        document.getElementById(eventNameId)?.focus();
        return;
      }
      if (found.date) {
        document.getElementById(eventDateId)?.focus();
        return;
      }
    } else if (eventMode === "existing") {
      chosenEvent = events.find((item) => item.id === existingEventId) ?? null;
    }

    // Save leads atomically first; create the event only if we can write it safely.
    let createdEventId: string | null = null;
    try {
      if (eventMode === "create") {
        const saved = eventStore.add({
          name: eventName,
          date: eventDate,
          location: eventLocation,
          poster: eventPoster,
        });
        chosenEvent = saved;
        createdEventId = saved.id;
        posterDropped = Boolean(eventPoster && !saved.poster);
      }

      const targetEventId = chosenEvent?.id ?? null;
      const additions = plan.rows
        .filter((row) => row.status === "new")
        .map((row) => ({ ...row.fields, eventId: targetEventId }));
      const updates = plan.rows
        .filter((row): row is PlannedImportRow & { duplicateOfId: string; combinedFields: NonNullable<PlannedImportRow["combinedFields"]> } =>
          row.status === "update" && row.duplicateOfId !== null && row.combinedFields !== null,
        )
        .map((row) => ({
          id: row.duplicateOfId,
          fields: { ...row.combinedFields, eventId: targetEventId ?? row.combinedFields.eventId },
        }));

      const { created, updated } = leadStore.bulkImport({ additions, updates });

      setOutcome({
        createdCount: created.length,
        updatedCount: updated.length,
        skippedCount: plan.counts.skip,
        invalidCount: plan.counts.invalid,
        event: chosenEvent,
        posterDropped,
      });
      window.scrollTo(0, 0);

      if (canScore && scoreAfterImport && quota && sync && token && cacheKey) {
        scoreStopRef.current = false;
        const client = sync;
        const importedLeads = [...created, ...updated];
        await scoreImportedLeads({
          store: leadStore,
          leads: importedLeads,
          quota,
          request: (id, contact) => client.getApi().scoreLead(token, id, contact),
          isSameSession: () => client.getToken() === token,
          shouldStop: () => scoreStopRef.current,
          onQuota: (latest) => {
            setAccountCache(cacheKey, "quota", latest);
            setQuota(latest);
          },
          onProgress: (next) => setScoreProgress(next),
        });
      }
    } catch {
      // Roll back newly created event if writing leads failed so no empty orphan event stays behind.
      if (createdEventId) {
        try {
          eventStore.remove(createdEventId);
        } catch {
          // Storage is blocked/full; nothing else can be written.
        }
      }
      setImportError("Could not save the imported leads. Browser storage may be full or blocked. Try a smaller file.");
    }
  }

  return (
    <div className="space-y-5">
      <div className="flex flex-wrap items-end justify-between gap-3">
        <SectionTabs current="Leads" />
        <a href="#/leads" className="btn min-h-11 px-4 text-sm">
          <Icon name="list" className="size-4" strokeWidth={2} />
          Back to Leads
        </a>
      </div>

      {outcome ? (
        <DonePanel
          outcome={outcome}
          scoreProgress={scoreProgress}
          onStopScoring={() => {
            scoreStopRef.current = true;
          }}
          onReset={resetAll}
        />
      ) : !parsed || !table || !plan ? (
        <UploadStep
          fileInputRef={fileInputRef}
          loading={loading}
          dragging={dragging}
          error={fileError}
          onDragOver={(event) => {
            event.preventDefault();
            setDragging(true);
          }}
          onDragLeave={() => setDragging(false)}
          onDrop={handleDrop}
          onChange={handleFileChange}
        />
      ) : (
        <div className="space-y-5">
          {/* File summary bar */}
          <section className="panel flex flex-wrap items-center justify-between gap-3 p-4 sm:p-5">
            <div className="min-w-0 space-y-1">
              <div className="flex flex-wrap items-center gap-2">
                <span className="chip border-accent/50 bg-accent-soft text-accent-text uppercase">
                  {parsed.format}
                </span>
                <h2 className="truncate text-[1.125rem]">{parsed.fileName}</h2>
              </div>
              <p className="text-[0.875rem] text-muted tabular-nums">
                {table.rows.length} {table.rows.length === 1 ? "row" : "rows"} · {table.headers.length}{" "}
                {table.headers.length === 1 ? "column" : "columns"}
              </p>
            </div>
            <div className="flex flex-wrap items-center gap-2">
              {parsed.sheetNames.length > 1 && selectedFile && (
                <PillSelect
                  label="Worksheet"
                  className="max-w-48 border-hairline bg-input px-3.5 text-[0.8125rem] text-text"
                  value={String(parsed.sheetIndex)}
                  options={parsed.sheetNames.map((name, index) => ({
                    value: String(index),
                    label: name,
                  }))}
                  onChange={(value) => void loadFile(selectedFile, Number(value), true)}
                />
              )}
              <button type="button" className="btn min-h-11 px-4 text-sm" onClick={resetAll}>
                Change file
              </button>
            </div>
          </section>

          {parsed.warnings.map((warning) => (
            <p
              key={warning}
              role="status"
              className="flex items-start gap-2.5 rounded-[20px] border border-warning/45 bg-warning/10 px-4 py-3 text-[0.875rem] font-medium text-text"
            >
              <Icon name="alertCircle" className="mt-0.5 size-4.5 shrink-0 text-warning" strokeWidth={2} />
              <span>{warning}</span>
            </p>
          ))}

          {/* Live summary numerals */}
          <div className="grid grid-cols-2 gap-2.5 sm:grid-cols-4 sm:gap-3">
            <div className="stat-hero flex flex-col justify-between p-4">
              <span className="text-[0.75rem] font-bold tracking-[0.04em] text-stat-hero-muted uppercase">
                New leads
              </span>
              <p className="numeral mt-2.5 text-[2.5rem] text-lime-frame">{plan.counts.new}</p>
            </div>
            <div className="panel flex flex-col justify-between p-4">
              <span className="text-[0.75rem] font-bold text-muted">Will update</span>
              <p className="numeral mt-2.5 text-[2.375rem] text-success">{plan.counts.update}</p>
            </div>
            <div className="panel flex flex-col justify-between p-4">
              <span className="text-[0.75rem] font-bold text-muted">Skipped</span>
              <p className="numeral mt-2.5 text-[2.375rem] text-text">{plan.counts.skip}</p>
            </div>
            <div className="panel flex flex-col justify-between p-4">
              <span className="text-[0.75rem] font-bold text-muted">Invalid</span>
              <p
                className={`numeral mt-2.5 text-[2.375rem] ${
                  plan.counts.invalid > 0 ? "text-danger" : "text-text"
                }`}
              >
                {plan.counts.invalid}
              </p>
            </div>
          </div>

          {/* Column mapping */}
          <section className="panel space-y-4">
            <div className="flex flex-col gap-3 sm:flex-row sm:items-start sm:justify-between">
              <div className="min-w-0 space-y-1">
                <h2>Match columns</h2>
                <p className="text-[0.875rem] text-muted">
                  Check each detected field. First and last names combine automatically.
                </p>
              </div>
              <label className="inline-flex min-h-11 shrink-0 cursor-pointer items-center gap-2 rounded-full border border-hairline bg-input px-3.5 text-[0.8125rem] font-semibold whitespace-nowrap text-text">
                <input
                  type="checkbox"
                  className="size-4 accent-accent"
                  checked={hasHeaderRow}
                  onChange={toggleHeaderRow}
                />
                First row is headers
              </label>
            </div>

            {!plan.hasContactColumn && (
              <p
                role="alert"
                className="flex items-start gap-2 rounded-[16px] border border-danger/45 bg-danger/10 px-3.5 py-2.5 text-[0.875rem] font-semibold text-danger"
              >
                <Icon name="alertCircle" className="mt-0.5 size-4 shrink-0" strokeWidth={2} />
                Map at least one contact column (name, phone, email, company, or website).
              </p>
            )}

            <ul className="divide-y divide-hairline">
              {table.headers.map((header, index) => {
                const sample = firstSample(table.rows, index);
                const target = mapping[index] ?? "ignore";
                return (
                  <li
                    key={`${header}-${index}`}
                    className="flex flex-col gap-2 py-3 sm:flex-row sm:items-center sm:justify-between sm:gap-4"
                  >
                    <div className="min-w-0 flex-1">
                      <div className="flex flex-wrap items-center gap-2">
                        <p className="font-bold wrap-anywhere text-text">{header}</p>
                        {autoDetected[index] && target !== "ignore" && (
                          <span className="chip border-accent/40 bg-accent-soft px-2 py-0.5 text-[0.6875rem] text-accent-text">
                            Auto
                          </span>
                        )}
                      </div>
                      <p className="mt-0.5 truncate text-[0.8125rem] text-muted">
                        {sample ? `Sample: ${sample}` : "No sample values"}
                      </p>
                    </div>
                    <div className="w-full shrink-0 sm:w-48">
                      <PillSelect
                        label={`Column ${header}`}
                        fill
                        className={`px-4 text-[0.875rem] font-bold ${
                          target === "ignore"
                            ? "border-hairline bg-input text-muted"
                            : "border-accent/55 bg-panel-subtle text-text"
                        }`}
                        value={target}
                        options={[...IMPORT_COLUMN_OPTIONS]}
                        onChange={(value) => changeMapping(index, value)}
                      />
                    </div>
                  </li>
                );
              })}
            </ul>
          </section>

          {/* Event association */}
          <section className="panel space-y-4">
            <div className="space-y-1">
              <h2>Associate with an event</h2>
              <p className="text-[0.875rem] text-muted">
                Group all imported contacts under a new or existing event so they show together in Events and Stats.
              </p>
            </div>
            <Segmented
              label="Event option"
              options={EVENT_MODE_OPTIONS}
              value={eventMode}
              onChange={(next) => {
                setEventMode(next);
                setEventErrors({});
              }}
            />
            {eventMode === "create" && (
              <div className="space-y-4 pt-1">
                <div>
                  <label htmlFor={eventNameId} className="label">
                    Event name
                  </label>
                  <input
                    id={eventNameId}
                    className="field mt-1.5"
                    placeholder="India Textile Expo"
                    aria-invalid={Boolean(eventErrors.name)}
                    value={eventName}
                    onChange={(event) => {
                      setEventName(event.target.value);
                      setEventErrors((prev) => ({ ...prev, name: undefined }));
                    }}
                  />
                  {eventErrors.name && (
                    <p role="alert" className="mt-1.5 text-[0.8125rem] font-semibold text-danger">
                      {eventErrors.name}
                    </p>
                  )}
                </div>
                <div className="grid gap-4 sm:grid-cols-2">
                  <div>
                    <label htmlFor={eventDateId} className="label">
                      Date
                    </label>
                    <input
                      id={eventDateId}
                      type="date"
                      className="field mt-1.5"
                      aria-invalid={Boolean(eventErrors.date)}
                      value={eventDate}
                      onChange={(event) => {
                        setEventDate(event.target.value);
                        setEventErrors((prev) => ({ ...prev, date: undefined }));
                      }}
                    />
                    {eventErrors.date && (
                      <p role="alert" className="mt-1.5 text-[0.8125rem] font-semibold text-danger">
                        {eventErrors.date}
                      </p>
                    )}
                  </div>
                  <div>
                    <label htmlFor={eventLocationId} className="label">
                      Location <span className="font-medium text-muted">(optional)</span>
                    </label>
                    <input
                      id={eventLocationId}
                      className="field mt-1.5"
                      placeholder="Surat"
                      value={eventLocation}
                      onChange={(event) => setEventLocation(event.target.value)}
                    />
                  </div>
                </div>
                <div>
                  <p className="label">
                    Event poster <span className="font-medium text-muted">(optional)</span>
                  </p>
                  <div className="mt-1.5 flex items-center gap-3">
                    {eventPoster && (
                      <img
                        src={eventPoster}
                        alt="Event poster preview"
                        className="h-24 w-18 shrink-0 rounded-[14px] border border-hairline object-cover"
                      />
                    )}
                    <PhotoPicker
                      label={eventPoster ? "Change poster" : "Add poster photo"}
                      onPick={pickPoster}
                      onError={setPosterError}
                    />
                    {eventPoster && (
                      <button
                        type="button"
                        className="icon-btn size-11"
                        aria-label="Remove poster"
                        onClick={() => setEventPoster(undefined)}
                      >
                        <Icon name="trash" className="size-4.5" strokeWidth={2} />
                      </button>
                    )}
                  </div>
                  {posterError && (
                    <p role="alert" className="mt-1.5 text-[0.8125rem] font-semibold text-danger">
                      {posterError}
                    </p>
                  )}
                </div>
              </div>
            )}
            {eventMode === "existing" && (
              sortedEvents.length > 0 ? (
                <PillSelect
                  label="Choose existing event"
                  fill
                  className="border-border bg-input px-4 text-[0.9375rem] font-semibold text-text"
                  value={existingEventId || sortedEvents[0]!.id}
                  options={sortedEvents.map((event) => ({
                    value: event.id,
                    label: `${event.name} (${event.date})`,
                  }))}
                  onChange={setExistingEventId}
                />
              ) : (
                <p className="text-[0.875rem] text-muted">
                  No events yet. Switch to &ldquo;New event&rdquo; above to create one for this import.
                </p>
              )
            )}
          </section>

          {/* Duplicate detection */}
          <section className="panel space-y-3.5">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <h2>Duplicate handling</h2>
              <span
                className={`chip ${
                  plan.counts.duplicates > 0
                    ? "border-warning/45 bg-warning/12 text-warning"
                    : "border-hairline text-muted"
                }`}
              >
                {plan.counts.duplicates} {plan.counts.duplicates === 1 ? "duplicate" : "duplicates"} found
              </span>
            </div>
            <p className="text-[0.875rem] text-muted">
              Matches phone numbers or emails against your saved leads and earlier rows inside this file. Updating keeps existing notes and never blanks out saved fields.
            </p>
            <Segmented
              label="Duplicate action"
              options={DUPLICATE_OPTIONS}
              value={duplicateMode}
              onChange={setDuplicateMode}
            />
          </section>

          {/* AI scoring (paid + quota) */}
          <section className="panel space-y-3">
            <div className="flex items-center justify-between gap-2">
              <div className="flex items-center gap-2">
                <Icon name="sparkles" className="size-4.5 text-accent-text" strokeWidth={2} />
                <h2>AI scoring on imported leads</h2>
              </div>
              {quota && hasPaidAccess && (
                <span className="chip border-hairline text-muted tabular-nums">
                  {remainingQuota} of {quota.limit} left
                </span>
              )}
            </div>

            {!hasPaidAccess || !user ? (
              <div className="flex flex-col gap-3 rounded-[18px] border border-hairline bg-panel-subtle p-3.5 sm:flex-row sm:items-center sm:justify-between">
                <p className="flex min-w-0 flex-1 items-start gap-2 text-[0.875rem] text-body">
                  <Icon name="lock" className="mt-0.5 size-4 shrink-0 text-muted" strokeWidth={2} />
                  <span>
                    AI scoring rates imported leads Hot, Warm, or Cold using your company profile. Available on paid plans.
                  </span>
                </p>
                <a href="#/plans" className="btn min-h-10 shrink-0 px-4 text-xs">
                  View plans
                </a>
              </div>
            ) : !companyProfile ? (
              <div className="flex flex-col gap-3 rounded-[18px] border border-warning/40 bg-warning/8 p-3.5 sm:flex-row sm:items-center sm:justify-between">
                <p className="min-w-0 flex-1 text-[0.875rem] text-body">
                  Save your company profile before scoring imported leads with AI.
                </p>
                <a href="#/settings?tab=ai" className="btn min-h-10 shrink-0 px-4 text-xs">
                  Set up profile
                </a>
              </div>
            ) : !quota || remainingQuota === 0 ? (
              <p className="rounded-[18px] border border-warning/40 bg-warning/8 p-3.5 text-[0.875rem] text-body">
                {quota?.shared
                  ? "Your team's monthly AI quota is used up."
                  : "Your monthly AI quota is used up."}
                {quota && ` Resets ${dayFormat.format(new Date(quota.resetsAt))}.`}
              </p>
            ) : (
              <label className="flex cursor-pointer items-start gap-3 rounded-[18px] border border-hairline bg-panel-subtle p-3.5">
                <input
                  type="checkbox"
                  className="mt-0.5 size-4.5 shrink-0 accent-accent"
                  checked={scoreAfterImport}
                  onChange={(event) => setScoreAfterImport(event.target.checked)}
                />
                <span className="space-y-0.5 text-[0.875rem]">
                  <span className="block font-bold text-text">
                    Score imported leads right after import
                  </span>
                  <span className="block text-muted">
                    {plan.counts.importable > remainingQuota
                      ? `Will score up to ${remainingQuota} of ${plan.counts.importable} leads using your remaining monthly AI quota.`
                      : `Uses up to ${plan.counts.importable} of your ${remainingQuota} remaining AI scans this month.`}
                    {quota.shared && quota.teamName ? ` Shared pool: ${quota.teamName}.` : ""}
                  </span>
                </span>
              </label>
            )}
          </section>

          {/* Preview */}
          <section className="panel space-y-4">
            <div className="space-y-3">
              <h2>Preview</h2>
              <div className="flex flex-wrap gap-2" role="group" aria-label="Filter preview rows">
                {(
                  [
                    { value: "all", label: "All", count: plan.counts.total },
                    { value: "new", label: "New", count: plan.counts.new },
                    { value: "update", label: "Update", count: plan.counts.update },
                    { value: "skip", label: "Skipped", count: plan.counts.skip },
                    { value: "invalid", label: "Invalid", count: plan.counts.invalid },
                  ] as const
                ).map(({ value, label, count }) => (
                  <button
                    key={value}
                    type="button"
                    aria-pressed={previewFilter === value}
                    onClick={() => {
                      setPreviewFilter(value);
                      setVisibleLimit(PREVIEW_PAGE_SIZE);
                    }}
                    className="group inline-flex min-h-10 cursor-pointer items-center gap-1.5 rounded-full border border-hairline bg-input px-3.5 text-[0.8125rem] font-semibold text-muted transition-colors hover:border-border hover:text-text aria-pressed:border-accent aria-pressed:bg-accent aria-pressed:font-bold aria-pressed:text-on-accent"
                  >
                    {label}
                    <span className="rounded-full bg-pill px-1.5 py-0.5 text-[0.6875rem] font-bold text-text tabular-nums group-aria-pressed:bg-chip-count-active group-aria-pressed:text-on-accent">
                      {count}
                    </span>
                  </button>
                ))}
              </div>
            </div>

            {filteredRows.length === 0 ? (
              <p className="py-6 text-center text-[0.9375rem] text-muted">
                No rows in this category.
              </p>
            ) : (
              <>
                {/* Desktop table */}
                <div className="hidden overflow-x-auto sm:block">
                  <table className="w-full border-collapse text-left text-[0.875rem]">
                    <thead>
                      <tr className="border-b border-hairline text-[0.75rem] font-bold tracking-[0.03em] text-muted uppercase">
                        <th className="py-2.5 pr-3">Row</th>
                        <th className="py-2.5 pr-3">Status</th>
                        <th className="py-2.5 pr-3">Name</th>
                        <th className="py-2.5 pr-3">Company</th>
                        <th className="py-2.5 pr-3">Contact</th>
                        <th className="py-2.5">Details</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-hairline">
                      {filteredRows.slice(0, visibleLimit).map((row) => (
                        <PreviewTableRow key={row.rowNumber} row={row} />
                      ))}
                    </tbody>
                  </table>
                </div>

                {/* Mobile cards */}
                <ul className="space-y-2.5 sm:hidden">
                  {filteredRows.slice(0, visibleLimit).map((row) => (
                    <PreviewCard key={row.rowNumber} row={row} />
                  ))}
                </ul>

                {filteredRows.length > visibleLimit && (
                  <button
                    type="button"
                    className="btn min-h-11 w-full text-sm"
                    onClick={() => setVisibleLimit((limit) => limit + PREVIEW_PAGE_SIZE)}
                  >
                    Show more ({filteredRows.length - visibleLimit} remaining)
                  </button>
                )}
              </>
            )}
          </section>

          {importError && (
            <p
              role="alert"
              className="flex items-start gap-2 rounded-[18px] border border-danger/45 bg-danger/10 px-4 py-3 text-[0.875rem] font-semibold text-danger"
            >
              <Icon name="alertCircle" className="mt-0.5 size-4.5 shrink-0" strokeWidth={2} />
              <span>{importError}</span>
            </p>
          )}

          {/* Action bar */}
          <div className="panel flex flex-col gap-3 p-4 sm:flex-row sm:items-center sm:justify-between sm:p-5">
            <p className="text-[0.875rem] text-body tabular-nums">
              <strong className="text-text">{plan.counts.new} new</strong>
              {plan.counts.update > 0 ? `, ${plan.counts.update} updated` : ""}
              {plan.counts.skip > 0 ? `, ${plan.counts.skip} skipped` : ""}
              {plan.counts.invalid > 0 ? `, ${plan.counts.invalid} invalid excluded` : ""}
            </p>
            <button
              type="button"
              className="btn btn-primary min-h-12 px-7"
              disabled={!plan.hasContactColumn || plan.counts.importable === 0}
              onClick={() => void runImport()}
            >
              <Icon name="upload" className="size-4.5" strokeWidth={2.2} />
              Import {plan.counts.importable} {plan.counts.importable === 1 ? "lead" : "leads"}
            </button>
          </div>
        </div>
      )}
    </div>
  );
}

interface UploadStepProps {
  fileInputRef: { current: HTMLInputElement | null };
  loading: boolean;
  dragging: boolean;
  error: string;
  onDragOver: (event: DragEvent<HTMLDivElement>) => void;
  onDragLeave: () => void;
  onDrop: (event: DragEvent<HTMLDivElement>) => void;
  onChange: (event: ChangeEvent<HTMLInputElement>) => void;
}

function UploadStep({
  fileInputRef,
  loading,
  dragging,
  error,
  onDragOver,
  onDragLeave,
  onDrop,
  onChange,
}: UploadStepProps) {
  return (
    <div className="space-y-5">
      {error && (
        <div
          role="alert"
          className="panel flex items-start gap-3 border-danger/45 bg-danger/10 p-4 text-[0.9375rem] font-semibold text-danger"
        >
          <Icon name="alertCircle" className="mt-0.5 size-5 shrink-0" strokeWidth={2} />
          <span>{error}</span>
        </div>
      )}

      <div
        className={`panel flex flex-col items-center px-6 py-8 text-center transition-colors sm:py-12 ${
          dragging ? "border-accent bg-accent-soft" : "border-dashed border-border"
        }`}
        onDragOver={onDragOver}
        onDragLeave={onDragLeave}
        onDrop={onDrop}
      >
        <span className="avatar-tile size-16 rounded-[20px]">
          <Icon name="upload" className="size-7" strokeWidth={2} />
        </span>
        <h2 className="mt-5 text-[1.5rem]">Import leads from a spreadsheet</h2>
        <p className="mt-2 max-w-[26rem] text-[0.9375rem] text-muted">
          Drop a CSV or Excel (.xlsx) file here. LeadLens detects columns, flags invalid rows, skips or updates duplicates, and associates every lead with an event.
        </p>
        <button
          type="button"
          className="btn btn-primary mt-6 min-h-13 px-7"
          disabled={loading}
          onClick={() => fileInputRef.current?.click()}
        >
          <Icon name="upload" className="size-5" strokeWidth={2.2} />
          {loading ? "Reading file..." : "Choose CSV or Excel file"}
        </button>
        <input
          ref={fileInputRef}
          type="file"
          accept=".csv,.tsv,.txt,.xlsx,text/csv,application/vnd.openxmlformats-officedocument.spreadsheetml.sheet"
          hidden
          onChange={onChange}
        />
        <div className="mt-5 flex flex-wrap justify-center gap-2 text-[0.75rem] font-bold text-muted">
          <span className="chip border-hairline">.csv</span>
          <span className="chip border-hairline">.xlsx</span>
          <span className="chip border-hairline">.tsv</span>
          <span className="chip border-hairline">
            Max {MAX_IMPORT_FILE_BYTES / (1024 * 1024)} MB · {MAX_IMPORT_ROWS.toLocaleString()} rows
          </span>
        </div>
      </div>

      <div className="grid gap-3 sm:grid-cols-3">
        <div className="panel space-y-1.5 p-4">
          <p className="numeral text-[1.5rem] text-accent-text">01</p>
          <p className="font-bold text-text">Map &amp; preview</p>
          <p className="text-[0.8125rem] text-muted">
            Columns auto-detect from headers or sample values, with invalid rows flagged before saving.
          </p>
        </div>
        <div className="panel space-y-1.5 p-4">
          <p className="numeral text-[1.5rem] text-accent-text">02</p>
          <p className="font-bold text-text">Attach an event</p>
          <p className="text-[0.8125rem] text-muted">
            Create a new event with name and optional poster, or add contacts to one you already created.
          </p>
        </div>
        <div className="panel space-y-1.5 p-4">
          <p className="numeral text-[1.5rem] text-accent-text">03</p>
          <p className="font-bold text-text">Score &amp; track</p>
          <p className="text-[0.8125rem] text-muted">
            Imported leads appear across Leads, Events, and Stats. Paid plans can run AI scoring on them.
          </p>
        </div>
      </div>
    </div>
  );
}

function PreviewTableRow({ row }: { row: PlannedImportRow }) {
  const meta = ROW_STATUS_META[row.status];
  const noteText = [...row.reasons, ...row.warnings].join(" · ");
  return (
    <tr className={row.status === "invalid" ? "bg-danger/5" : ""}>
      <td className="py-2.5 pr-3 font-semibold text-muted tabular-nums">{row.rowNumber}</td>
      <td className="py-2.5 pr-3">
        <span className={`chip px-2.5 py-0.5 text-[0.6875rem] ${meta.className}`}>{meta.label}</span>
      </td>
      <td className="max-w-44 truncate py-2.5 pr-3 font-semibold text-text">
        {row.fields.name || <span className="font-normal text-muted">-</span>}
      </td>
      <td className="max-w-40 truncate py-2.5 pr-3 text-body">
        {row.fields.company || <span className="text-muted">-</span>}
      </td>
      <td className="max-w-52 py-2.5 pr-3 text-[0.8125rem] text-body">
        {row.fields.email && <p className="truncate">{row.fields.email}</p>}
        {row.fields.phone && <p className="truncate tabular-nums">{row.fields.phone}</p>}
        {!row.fields.email && !row.fields.phone && <span className="text-muted">-</span>}
      </td>
      <td className="py-2.5 text-[0.8125rem] text-muted">
        {noteText || (row.fields.website ? row.fields.website : "Ready")}
      </td>
    </tr>
  );
}

function PreviewCard({ row }: { row: PlannedImportRow }) {
  const meta = ROW_STATUS_META[row.status];
  const title = row.fields.name || row.fields.company || row.fields.email || row.fields.phone || `Row ${row.rowNumber}`;
  const noteText = [...row.reasons, ...row.warnings].join(" · ");
  return (
    <li
      className={`space-y-1.5 rounded-[18px] border p-3.5 ${
        row.status === "invalid" ? "border-danger/40 bg-danger/5" : "border-hairline bg-input"
      }`}
    >
      <div className="flex items-center justify-between gap-2">
        <span className="text-[0.75rem] font-bold text-muted tabular-nums">Row {row.rowNumber}</span>
        <span className={`chip px-2.5 py-0.5 text-[0.6875rem] ${meta.className}`}>{meta.label}</span>
      </div>
      <p className="font-bold wrap-anywhere text-text">{title}</p>
      {row.fields.company && row.fields.company !== title && (
        <p className="text-[0.8125rem] text-body">{row.fields.company}</p>
      )}
      {(row.fields.email || row.fields.phone) && (
        <p className="text-[0.8125rem] wrap-anywhere text-muted tabular-nums">
          {[row.fields.email, row.fields.phone].filter(Boolean).join(" · ")}
        </p>
      )}
      {noteText && (
        <p
          className={`text-[0.8125rem] font-medium ${
            row.status === "invalid" ? "text-danger" : "text-warning"
          }`}
        >
          {noteText}
        </p>
      )}
    </li>
  );
}

function DonePanel({
  outcome,
  scoreProgress,
  onStopScoring,
  onReset,
}: {
  outcome: ImportOutcome;
  scoreProgress: BatchScoreProgress | null;
  onStopScoring: () => void;
  onReset: () => void;
}) {
  const totalSaved = outcome.createdCount + outcome.updatedCount;
  const pct =
    scoreProgress && scoreProgress.total > 0
      ? Math.min(100, Math.round(((scoreProgress.scored + scoreProgress.failed) / scoreProgress.total) * 100))
      : 0;

  return (
    <div className="space-y-5">
      <div className="stat-hero space-y-5 p-6 text-center">
        <p className="numeral text-[4.25rem] text-lime-frame">{totalSaved}</p>
        <div className="space-y-1">
          <h2 className="text-[1.5rem] text-stat-hero-ink">
            {totalSaved === 1 ? "Lead imported" : "Leads imported"}
          </h2>
          <p className="text-[0.9375rem] text-stat-hero-muted tabular-nums">
            {outcome.createdCount} added
            {outcome.updatedCount > 0 ? ` · ${outcome.updatedCount} updated` : ""}
            {outcome.skippedCount > 0 ? ` · ${outcome.skippedCount} skipped` : ""}
            {outcome.invalidCount > 0 ? ` · ${outcome.invalidCount} invalid excluded` : ""}
          </p>
        </div>
        {outcome.event && (
          <div className="mx-auto flex w-fit max-w-full items-center gap-3 rounded-[18px] border border-white/15 bg-white/8 px-4 py-2.5 text-left">
            {outcome.event.poster && (
              <img
                src={outcome.event.poster}
                alt={`Poster of ${outcome.event.name}`}
                className="h-12 w-9 shrink-0 rounded-[8px] object-cover"
              />
            )}
            <div className="min-w-0">
              <p className="text-[0.6875rem] font-bold tracking-[0.04em] text-lime-frame uppercase">
                Associated event
              </p>
              <p className="truncate font-bold text-stat-hero-ink">{outcome.event.name}</p>
            </div>
          </div>
        )}
      </div>

      {outcome.posterDropped && (
        <p role="status" className="text-[0.875rem] font-semibold text-warning">
          The event was saved without its poster because browser poster storage is full.
        </p>
      )}

      {scoreProgress && (
        <section className="panel space-y-3.5" aria-live="polite">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex items-center gap-2">
              <Icon name="sparkles" className="size-4.5 text-accent-text" strokeWidth={2} />
              <h2>{scoreProgress.done ? "AI scoring summary" : "Scoring imported leads"}</h2>
            </div>
            {!scoreProgress.done && (
              <button type="button" className="btn min-h-10 px-4 text-xs" onClick={onStopScoring}>
                Stop
              </button>
            )}
          </div>
          {!scoreProgress.done && (
            <>
              <progress className="reading" max={100} value={pct} />
              <p className="text-[0.875rem] text-muted tabular-nums">
                Scoring {scoreProgress.scored + scoreProgress.failed + 1} of {scoreProgress.total}
                {scoreProgress.currentName ? `: ${scoreProgress.currentName}` : ""}
              </p>
            </>
          )}
          <div className="flex flex-wrap gap-2">
            <span className="chip border-danger/45 bg-danger/12 text-danger tabular-nums">
              Hot: {scoreProgress.hot}
            </span>
            <span className="chip border-warning/45 bg-warning/12 text-warning tabular-nums">
              Warm: {scoreProgress.warm}
            </span>
            <span className="chip border-border bg-pill text-muted tabular-nums">
              Cold: {scoreProgress.cold}
            </span>
            <span className="chip border-hairline text-muted tabular-nums">
              Quota left: {Math.max(0, scoreProgress.quota.limit - scoreProgress.quota.used)}
            </span>
          </div>
          {scoreProgress.message && (
            <p className="text-[0.875rem] font-medium text-body">{scoreProgress.message}</p>
          )}
        </section>
      )}

      <div className="grid gap-2.5 sm:grid-cols-2">
        <a
          href={leadsLink(outcome.event?.id ?? null)}
          className="btn btn-primary min-h-12"
        >
          <Icon name="list" className="size-4.5" strokeWidth={2} />
          View imported leads
        </a>
        <a href="#/analytics" className="btn min-h-12">
          <Icon name="barChart" className="size-4.5" strokeWidth={2} />
          View Stats
        </a>
        {outcome.event && (
          <a href="#/events" className="btn min-h-12">
            <Icon name="calendar" className="size-4.5" strokeWidth={2} />
            View Events
          </a>
        )}
        <button type="button" className="btn min-h-12" onClick={onReset}>
          <Icon name="upload" className="size-4.5" strokeWidth={2} />
          Import another file
        </button>
      </div>
    </div>
  );
}
