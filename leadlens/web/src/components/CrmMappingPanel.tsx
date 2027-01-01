import type { CrmFieldMappingMap, CrmLeadFieldKey, CrmProviderId, CrmPushResult, Lead, LeadEvent } from "@leadlens/shared";
import {
  applyCrmFieldMapping,
  cloneDefaultCrmMapping,
  CRM_LEAD_FIELDS,
  CRM_PROVIDERS,
  findDuplicateMappingTargets,
  isCrmMappingCustom,
  isSafeTargetFieldName,
} from "@leadlens/shared/crm";
import { formatVoiceNotesContext } from "@leadlens/shared/messages";
import { crmFieldMappingMapSchema } from "@leadlens/shared/schemas";
import { useEffect, useMemo, useRef, useState } from "react";
import {
  joinCrmMappings,
  loadLocalCrmMappings,
  markCrmMappingSent,
  saveLocalCrmMappings,
  unsentCrmMappings,
  type AllCrmMappings,
} from "../core/crm-mapping";
import { ApiError } from "../core/sync/api-client";
import { browserStorage } from "../storage";
import { sync, useSyncStatus } from "../sync";
import { Icon } from "./Icon";
import { PillSelect } from "./PillSelect";

interface CrmMappingPanelProps {
  leads: readonly Lead[];
  events: readonly LeadEvent[];
}

/**
 * CRM provider picker (Salesforce, Pipedrive, HubSpot, Zoho, Sheets) with interactive
 * field mapping table, validation, live payload preview, and mocked push. No live API keys used.
 */
export function CrmMappingPanel({ leads, events }: CrmMappingPanelProps) {
  const account = useSyncStatus();
  const user = account?.user ?? null;
  const token = user && sync ? sync.getToken() : null;

  const [mappings, setMappings] = useState<AllCrmMappings>(() => loadLocalCrmMappings(browserStorage));
  const [provider, setProvider] = useState<CrmProviderId>("salesforce");
  const [saving, setSaving] = useState(false);
  const [pushing, setPushing] = useState(false);
  const [notice, setNotice] = useState("");
  const [error, setError] = useState("");
  const [pushResult, setPushResult] = useState<CrmPushResult | null>(null);
  const [fieldErrors, setFieldErrors] = useState<Partial<Record<CrmLeadFieldKey, string>>>({});
  const [previewLeadId, setPreviewLeadId] = useState<string>("first");

  /** Providers with typed changes, which a late answer from the account must not overwrite. */
  const edited = useRef(new Set<CrmProviderId>());

  useEffect(() => {
    if (!user || !sync || !token) return;
    let active = true;
    const api = sync.getApi();
    api
      .getCrmMappings(token)
      .then(async (rows) => {
        // Checked before every write: by now, someone else may use this browser.
        if (!active) return;
        const { mappings: saved, waiting } = joinCrmMappings(browserStorage, rows);
        setMappings((current) => {
          const next = { ...saved };
          for (const id of edited.current) next[id] = current[id];
          return next;
        });
        if (waiting.length === 0) return;
        // No saving meanwhile, as the older mapping could reach the account last.
        setSaving(true);
        for (const id of waiting) {
          await api.saveCrmMapping(token, id, saved[id]);
          if (!active) return;
          markCrmMappingSent(browserStorage, id);
        }
      })
      .catch(() => {
        // Offline, or the API is down. What is on the device stays and is sent the next time.
      })
      .finally(() => {
        if (active) setSaving(false);
      });
    return () => {
      active = false;
    };
  }, [user?.id, token]);

  const meta = CRM_PROVIDERS.find((p) => p.id === provider) ?? CRM_PROVIDERS[0]!;
  const activeMapping = mappings[provider];
  const isCustom = isCrmMappingCustom(provider, activeMapping);
  const duplicateTargets = useMemo(() => findDuplicateMappingTargets(activeMapping), [activeMapping]);

  const previewRecord = useMemo(() => {
    const selected =
      previewLeadId === "first"
        ? leads[0]
        : leads.find((item) => item.id === previewLeadId);
    if (selected) {
      const ev = events.find((e) => e.id === selected.eventId);
      return {
        id: selected.id,
        name: selected.name,
        company: selected.company,
        phone: selected.phone,
        email: selected.email,
        website: selected.website,
        status: selected.status,
        eventName: ev?.name ?? null,
        notes: selected.notes,
        voiceContext: formatVoiceNotesContext(selected.voiceNotes),
        scoreRating: selected.scoreRating ?? null,
        createdAt: selected.createdAt,
      };
    }
    return {
      name: "Meera Nair",
      company: "Northline Textiles",
      phone: "+91 98450 12345",
      email: "meera@northline.in",
      website: "https://northline.in",
      status: "follow-up" as const,
      eventName: "TexExpo Bengaluru",
      notes: "Met at booth 14.",
      voiceContext: "[Pricing] Wants Q1 pilot quote",
      scoreRating: "hot" as const,
      createdAt: "2027-01-01T09:30:00.000Z",
    };
  }, [leads, events, previewLeadId]);

  const mappedPreview = useMemo(() => {
    const obj = applyCrmFieldMapping(provider, activeMapping, previewRecord);
    return provider === "sheets" ? Object.values(obj) : obj;
  }, [provider, activeMapping, previewRecord]);

  const mappedCount = useMemo(
    () => CRM_LEAD_FIELDS.filter((f) => Boolean(activeMapping[f.key]?.trim())).length,
    [activeMapping],
  );

  function updateTarget(fieldKey: CrmLeadFieldKey, value: string) {
    setNotice("");
    setError("");
    setPushResult(null);
    edited.current.add(provider);
    setMappings((current) => ({
      ...current,
      [provider]: {
        ...current[provider],
        [fieldKey]: value,
      },
    }));
    setFieldErrors((current) => {
      if (isSafeTargetFieldName(value) && value.trim().length <= 80) {
        if (!(fieldKey in current)) return current;
        const copy = { ...current };
        delete copy[fieldKey];
        return copy;
      }
      return {
        ...current,
        [fieldKey]:
          value.trim().length > 80
            ? "Max 80 characters"
            : "Letters, numbers, spaces, dots, hyphens, or underscores only",
      };
    });
  }

  function validateMapping(map: CrmFieldMappingMap): boolean {
    const parsed = crmFieldMappingMapSchema.safeParse(map);
    if (!parsed.success) {
      setError(parsed.error.issues[0]?.message ?? "Fix invalid CRM field names before saving.");
      return false;
    }
    return true;
  }

  /** Only this provider: changes to the others were not saved by the user yet. */
  function keepOnDevice(mapping: CrmFieldMappingMap): boolean {
    const others = unsentCrmMappings(browserStorage).filter((id) => id !== provider);
    const isUnsent = !user && isCrmMappingCustom(provider, mapping);
    return saveLocalCrmMappings(
      browserStorage,
      { ...loadLocalCrmMappings(browserStorage), [provider]: mapping },
      isUnsent ? [...others, provider] : others,
    );
  }

  async function saveMapping() {
    setError("");
    setNotice("");
    if (!validateMapping(activeMapping)) return;
    setSaving(true);
    try {
      if (user && sync && token) {
        // The account first: the device's copy is replaced by it on the next visit.
        await sync.getApi().saveCrmMapping(token, provider, activeMapping);
        keepOnDevice(activeMapping);
        edited.current.delete(provider);
        setNotice(`${meta.label} field mapping saved to your account.`);
      } else if (keepOnDevice(activeMapping)) {
        edited.current.delete(provider);
        setNotice(`${meta.label} field mapping saved on this device.`);
      } else {
        setError("Could not persist mapping (storage may be full or blocked). Kept for this session only.");
      }
    } catch (err) {
      setError(
        err instanceof ApiError
          ? err.message
          : "Not saved, as the account could not be reached. Your changes are still here, so try again.",
      );
    } finally {
      setSaving(false);
    }
  }

  async function resetMapping() {
    setError("");
    setNotice("");
    setPushResult(null);
    setFieldErrors({});
    const defaults = cloneDefaultCrmMapping(provider);
    setSaving(true);
    try {
      if (user && sync && token) await sync.getApi().resetCrmMapping(token, provider);
      keepOnDevice(defaults);
      edited.current.delete(provider);
      setMappings((current) => ({ ...current, [provider]: defaults }));
      setNotice(`Reset ${meta.label} fields to defaults.`);
    } catch (err) {
      setError(
        err instanceof ApiError
          ? err.message
          : "Not reset, as the account could not be reached. Please try again.",
      );
    } finally {
      setSaving(false);
    }
  }

  async function runMockPush() {
    setError("");
    setNotice("");
    setPushResult(null);
    if (!validateMapping(activeMapping)) return;
    if (leads.length === 0) {
      setError("Scan or import at least one lead before running a mock push.");
      return;
    }
    setPushing(true);
    try {
      if (user && sync && token) {
        const result = await sync.getApi().pushToCrm(
          token,
          provider,
          leads.slice(0, 200).map((lead) => lead.id),
          activeMapping,
        );
        setPushResult(result);
      } else {
        // Local dry-run preview when signed out so users can test mappings without live keys.
        const records = leads.slice(0, 200).map((lead) => {
          const empty = !lead.name && !lead.email && !lead.phone && !lead.company;
          return {
            leadId: lead.id,
            externalId: empty ? "" : `${provider}-mock-${lead.id.slice(0, 8)}`,
            status: empty ? ("skipped" as const) : ("created" as const),
          };
        });
        const pushed = records.filter((r) => r.status !== "skipped").length;
        setPushResult({
          provider,
          pushed,
          skipped: records.length - pushed,
          mode: "mock",
          mappingApplied: isCustom,
          preview: mappedPreview,
          records,
        });
      }
    } catch (err) {
      setError(err instanceof ApiError ? err.message : `Mock push to ${meta.label} failed.`);
    } finally {
      setPushing(false);
    }
  }

  return (
    <section className="panel space-y-5">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div className="space-y-1">
          <div className="flex flex-wrap items-center gap-2">
            <h2>CRM field mapping</h2>
            <span className="chip border-warning/40 bg-warning/12 text-warning">Mock mode</span>
          </div>
          <p className="text-[0.875rem] text-muted">
            Choose which CRM field each part of a lead goes to. No CRM is connected yet, so you can try it safely.
          </p>
        </div>
        <span className="chip border-hairline bg-panel-subtle text-text tabular-nums">
          {mappedCount}/{CRM_LEAD_FIELDS.length} mapped
        </span>
      </div>

      {/* Provider selector */}
      <div className="flex flex-wrap gap-2" role="group" aria-label="CRM provider">
        {CRM_PROVIDERS.map((item) => {
          const selected = item.id === provider;
          return (
            <button
              key={item.id}
              type="button"
              aria-pressed={selected}
              onClick={() => {
                setProvider(item.id);
                setNotice("");
                setError("");
                setPushResult(null);
                setFieldErrors({});
              }}
              className="inline-flex min-h-11 cursor-pointer items-center gap-1.5 rounded-full border border-hairline bg-panel-subtle px-3.5 text-[0.8125rem] font-bold text-muted transition-[background-color,border-color,color] hover:border-border hover:text-text aria-pressed:border-accent aria-pressed:bg-accent aria-pressed:text-on-accent"
            >
              <span>{item.label}</span>
              {isCrmMappingCustom(item.id, mappings[item.id]) && (
                <span
                  role="img"
                  aria-label="Customized mapping"
                  className="size-1.5 rounded-full bg-current opacity-80"
                />
              )}
            </button>
          );
        })}
      </div>

      <div className="rounded-[16px] border border-hairline bg-panel-subtle px-3.5 py-2.5 text-[0.8125rem] text-muted">
        <span className="font-bold text-text">{meta.label} · {meta.objectLabel}:</span> {meta.note}
      </div>

      {/* Mapping editor + Live JSON/row preview */}
      <div className="space-y-5">
        <div className="space-y-2.5">
          <div className="hidden grid-cols-[0.9fr_1.1fr] gap-2 px-1 text-[0.7rem] font-bold tracking-[0.04em] text-muted uppercase sm:grid">
            <span>LeadLens field</span>
            <span>{meta.label} target (blank to skip)</span>
          </div>
          <div className="max-h-96 space-y-2 overflow-y-auto pr-1">
            {CRM_LEAD_FIELDS.map((field) => {
              const target = activeMapping[field.key] ?? "";
              const fieldError = fieldErrors[field.key];
              return (
                <div
                  key={field.key}
                  className="grid grid-cols-1 items-center gap-1.5 rounded-[14px] border border-hairline bg-panel-subtle/60 px-3 py-2 sm:grid-cols-[0.9fr_1.1fr] sm:gap-2"
                >
                  <div className="min-w-0">
                    <span className="block truncate text-[0.8125rem] font-bold text-text">
                      {field.label}
                    </span>
                    <span className="block truncate text-[0.6875rem] text-muted">
                      e.g. {field.sample}
                    </span>
                  </div>
                  <div className="min-w-0">
                    <input
                      type="text"
                      aria-label={`${field.label} mapped to ${meta.label} field`}
                      aria-invalid={Boolean(fieldError)}
                      className="field min-h-11 w-full rounded-[10px] px-2.5 py-1.5 font-mono text-[0.8rem]"
                      placeholder="Skip field"
                      maxLength={80}
                      value={target}
                      onChange={(evt) => updateTarget(field.key, evt.target.value)}
                    />
                    {fieldError && (
                      <p className="mt-1 text-[0.6875rem] font-semibold text-danger">{fieldError}</p>
                    )}
                  </div>
                </div>
              );
            })}
          </div>

          {duplicateTargets.length > 0 && (
            <p role="status" className="text-[0.8125rem] font-semibold text-warning">
              Shared target {duplicateTargets.length === 1 ? "field" : "fields"}: {duplicateTargets.join(", ")}. Values will be joined with &ldquo;|&rdquo;.
            </p>
          )}
        </div>

        {/* Live payload preview */}
        <div className="space-y-3">
          <div className="space-y-2.5">
            <h3 className="text-[0.9375rem] font-extrabold text-text">Payload preview</h3>
            {leads.length > 0 && (
              <PillSelect
                label="Preview lead"
                className="border-hairline bg-panel-subtle px-3.5 text-xs text-text"
                options={[
                  { value: "first", label: "Latest saved lead" },
                  ...leads.slice(0, 15).map((lead) => ({
                    value: lead.id,
                    label: lead.name || lead.company || lead.email || "Lead",
                  })),
                ]}
                value={previewLeadId}
                onChange={setPreviewLeadId}
              />
            )}
          </div>
          <pre className="max-h-80 overflow-y-auto rounded-[18px] border border-hairline bg-input p-3.5 font-mono text-[0.75rem] leading-relaxed wrap-anywhere whitespace-pre-wrap text-body">
            {JSON.stringify(mappedPreview, null, 2)}
          </pre>
          <p className="text-[0.75rem] leading-relaxed text-muted">
            {user
              ? "A mock push formats your leads like this. Nothing is sent to a CRM."
              : "A mock push formats your leads like this. Nothing is sent to a CRM. Sign in to use the mapping on all your devices."}
          </p>
        </div>
      </div>

      {error && (
        <p role="alert" className="rounded-[14px] border border-danger/35 bg-danger/10 px-3.5 py-2.5 text-[0.875rem] font-semibold text-danger">
          {error}
        </p>
      )}
      {notice && (
        <p role="status" className="text-[0.875rem] font-semibold text-success">
          {notice}
        </p>
      )}
      {pushResult && (
        <div role="status" className="rounded-[16px] border border-success/35 bg-success/10 px-4 py-3 text-[0.875rem]">
          <p className="font-bold text-success">
            Mock push to {meta.label}: {pushResult.pushed} formatted, {pushResult.skipped} skipped
            {pushResult.mappingApplied ? " (custom mapping applied)." : "."}
          </p>
        </div>
      )}

      <div className="flex flex-wrap gap-2.5">
        <button
          type="button"
          className="btn btn-primary min-h-11 px-5 text-sm"
          disabled={saving || Object.keys(fieldErrors).length > 0}
          onClick={() => void saveMapping()}
        >
          <Icon name="check" className="size-4" strokeWidth={2.2} />
          {saving ? "Saving..." : "Save mapping"}
        </button>
        <button
          type="button"
          className="btn min-h-11 px-4 text-sm"
          disabled={pushing || leads.length === 0 || Object.keys(fieldErrors).length > 0}
          onClick={() => void runMockPush()}
        >
          <Icon name="upload" className="size-4" strokeWidth={2} />
          {pushing ? "Pushing..." : `Mock push (${Math.min(leads.length, 200)})`}
        </button>
        <button
          type="button"
          className="btn btn-quiet min-h-11 px-4 text-sm"
          disabled={saving || (!isCustom && Object.keys(fieldErrors).length === 0)}
          onClick={() => void resetMapping()}
        >
          <Icon name="rotateCw" className="size-4" strokeWidth={2} />
          Reset defaults
        </button>
      </div>
    </section>
  );
}
