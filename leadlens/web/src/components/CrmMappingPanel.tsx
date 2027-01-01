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
import { useEffect, useMemo, useState } from "react";
import {
  defaultAllCrmMappings,
  loadLocalCrmMappings,
  saveLocalCrmMappings,
  type AllCrmMappings,
} from "../core/crm-mapping";
import { ApiError } from "../core/sync/api-client";
import { browserStorage } from "../storage";
import { sync, useSyncStatus } from "../sync";
import { Icon } from "./Icon";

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

  useEffect(() => {
    if (!user || !sync || !token) return;
    let active = true;
    sync
      .getApi()
      .getCrmMappings(token)
      .then((rows) => {
        if (!active || rows.length === 0) return;
        setMappings((current) => {
          const next: AllCrmMappings = { ...current };
          for (const row of rows) {
            if (row.provider in next) next[row.provider] = row.mapping;
          }
          saveLocalCrmMappings(browserStorage, next);
          return next;
        });
      })
      .catch(() => {
        // Keep local mappings when offline or endpoint unavailable.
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

  async function saveMapping() {
    setError("");
    setNotice("");
    if (!validateMapping(activeMapping)) return;
    setSaving(true);
    const saved = saveLocalCrmMappings(browserStorage, mappings);
    try {
      if (user && sync && token) {
        await sync.getApi().saveCrmMapping(token, provider, activeMapping);
        setNotice(`${meta.label} field mapping saved to your account.`);
      } else if (saved) {
        setNotice(`${meta.label} field mapping saved on this device.`);
      } else {
        setError("Could not persist mapping (storage may be full or blocked). Kept for this session only.");
      }
    } catch (err) {
      setError(
        err instanceof ApiError
          ? err.message
          : "Saved on this device, but could not sync mapping to your account.",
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
    const next: AllCrmMappings = {
      ...defaultAllCrmMappings(),
      ...mappings,
      [provider]: defaults,
    };
    setMappings(next);
    saveLocalCrmMappings(browserStorage, next);
    try {
      if (user && sync && token) {
        await sync.getApi().resetCrmMapping(token, provider);
      }
      setNotice(`Reset ${meta.label} fields to defaults.`);
    } catch (err) {
      setError(
        err instanceof ApiError
          ? err.message
          : "Reset locally, but could not clear server mapping yet.",
      );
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
            <h2>CRM adapters &amp; field mapping</h2>
            <span className="chip border-warning/40 bg-warning/12 text-warning">Mock mode</span>
          </div>
          <p className="text-[0.875rem] text-muted">
            Map LeadLens fields (including voice notes context) to Salesforce, Pipedrive, HubSpot, Zoho, or Sheets. No live API keys required.
          </p>
        </div>
        <span className="chip border-hairline bg-panel-subtle text-text tabular-nums">
          {mappedCount}/{CRM_LEAD_FIELDS.length} mapped
        </span>
      </div>

      {/* Provider selector */}
      <div className="flex flex-wrap gap-2" role="tablist" aria-label="CRM providers">
        {CRM_PROVIDERS.map((item) => {
          const selected = item.id === provider;
          return (
            <button
              key={item.id}
              type="button"
              role="tab"
              aria-selected={selected}
              onClick={() => {
                setProvider(item.id);
                setNotice("");
                setError("");
                setPushResult(null);
                setFieldErrors({});
              }}
              className="inline-flex min-h-10 cursor-pointer items-center gap-1.5 rounded-full border border-hairline bg-panel-subtle px-3.5 text-[0.8125rem] font-bold text-muted transition-[background-color,border-color,color] hover:border-border hover:text-text aria-selected:border-accent aria-selected:bg-accent aria-selected:text-on-accent"
            >
              <span>{item.label}</span>
              {isCrmMappingCustom(item.id, mappings[item.id]) && (
                <span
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
      <div className="grid gap-4 lg:grid-cols-[1.2fr_1fr]">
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
                      className="field min-h-9 w-full rounded-[10px] px-2.5 py-1.5 font-mono text-[0.8rem]"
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
          <div className="flex flex-wrap items-center justify-between gap-2">
            <h3 className="text-[0.9375rem] font-extrabold text-text">Payload preview</h3>
            {leads.length > 0 && (
              <select
                aria-label="Preview lead"
                className="field min-h-9 w-auto max-w-44 py-1 pr-8 text-xs font-semibold"
                value={previewLeadId}
                onChange={(evt) => setPreviewLeadId(evt.target.value)}
              >
                <option value="first">Latest saved lead</option>
                {leads.slice(0, 15).map((lead) => (
                  <option key={lead.id} value={lead.id}>
                    {lead.name || lead.company || lead.email || "Lead"}
                  </option>
                ))}
              </select>
            )}
          </div>
          <pre className="max-h-80 overflow-auto rounded-[18px] border border-hairline bg-input p-3.5 font-mono text-[0.75rem] leading-relaxed text-body">
            {JSON.stringify(mappedPreview, null, 2)}
          </pre>
          <p className="text-[0.75rem] leading-relaxed text-muted">
            {user
              ? "Mock push sends through your API adapter using this mapping (no external CRM request)."
              : "Preview runs locally in mock mode while signed out. Sign in on Settings to sync mappings across devices."}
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
          {pushing ? "Pushing..." : `Mock push (${leads.length})`}
        </button>
        <button
          type="button"
          className="btn btn-quiet min-h-11 px-4 text-sm"
          disabled={!isCustom && Object.keys(fieldErrors).length === 0}
          onClick={() => void resetMapping()}
        >
          <Icon name="rotateCw" className="size-4" strokeWidth={2} />
          Reset defaults
        </button>
      </div>
    </section>
  );
}
