import type { FollowUpTone, MessageChannel, MessageMatrix } from "@leadlens/shared";
import {
  buildFollowUpDraft,
  cloneDefaultMessageMatrix,
  FOLLOW_UP_TONES,
  formatVoiceNotesContext,
  isTemplateEdited,
  MESSAGE_CHANNELS,
  MESSAGE_PLACEHOLDERS,
  MESSAGE_RATINGS,
  SAMPLE_TEMPLATE_VARS,
  type MessageRating,
} from "@leadlens/shared/messages";
import { messageMatrixSchema } from "@leadlens/shared/schemas";
import { useEffect, useMemo, useRef, useState } from "react";
import { greetingName } from "../core/lead-actions";
import { ApiError } from "../core/sync/api-client";
import { useEvents, useLeads } from "../leads";
import { messageStore, useMessageTemplates } from "../messages";
import { sync, useSyncStatus } from "../sync";
import { Icon } from "./Icon";
import { SocialIcon } from "./SocialIcon";

const RATING_BADGE: Record<MessageRating, string> = {
  hot: "border-danger/45 bg-danger/12 text-danger",
  warm: "border-warning/45 bg-warning/12 text-warning",
  cold: "border-border bg-pill text-muted",
};

/**
 * Interactive 3x2 messages matrix: Hot / Warm / Cold x Email / WhatsApp templates
 * with clickable placeholders, live channel-authentic preview, edit, and per-cell / full reset.
 */
export function MessagesMatrixPanel() {
  const status = useSyncStatus();
  const user = status?.user ?? null;
  const token = user && sync ? sync.getToken() : null;
  const stored = useMessageTemplates();
  const leads = useLeads();
  const events = useEvents();

  const [matrix, setMatrix] = useState<MessageMatrix>(stored);
  const [activeRating, setActiveRating] = useState<MessageRating>("hot");
  const [activeChannel, setActiveChannel] = useState<MessageChannel>("email");
  const [previewTone, setPreviewTone] = useState<FollowUpTone>("friendly");
  const [previewLeadId, setPreviewLeadId] = useState<string>("sample");
  const [phase, setPhase] = useState<"ready" | "loading" | "saving">("ready");
  const [notice, setNotice] = useState("");
  const [error, setError] = useState("");
  const [confirmResetAll, setConfirmResetAll] = useState(false);

  const dirtyRef = useRef(false);
  const bodyRef = useRef<HTMLTextAreaElement>(null);

  useEffect(() => {
    if (!user || !sync || !token) return;
    let active = true;
    setPhase("loading");
    sync
      .getApi()
      .getMessageTemplates(token)
      .then((res) => {
        if (!active) return;
        messageStore.set(res.matrix);
        if (!dirtyRef.current) setMatrix(res.matrix);
        setPhase("ready");
      })
      .catch(() => {
        if (active) setPhase("ready");
      });
    return () => {
      active = false;
    };
  }, [user?.id, token]);

  const currentTemplate = matrix[activeRating][activeChannel];
  const cellIsEdited = isTemplateEdited(activeRating, activeChannel, currentTemplate);

  const previewVars = useMemo(() => {
    if (previewLeadId !== "sample") {
      const lead = leads.find((item) => item.id === previewLeadId);
      if (lead) {
        const event = events.find((item) => item.id === lead.eventId);
        return {
          first_name: greetingName(lead.name) || SAMPLE_TEMPLATE_VARS.first_name,
          name: lead.name || SAMPLE_TEMPLATE_VARS.name,
          company: lead.company || SAMPLE_TEMPLATE_VARS.company,
          event: event?.name || SAMPLE_TEMPLATE_VARS.event,
          sender_name: user?.name ? greetingName(user.name) : SAMPLE_TEMPLATE_VARS.sender_name,
          sender_company: SAMPLE_TEMPLATE_VARS.sender_company,
          pitch: lead.scorePitch || SAMPLE_TEMPLATE_VARS.pitch,
          score: lead.scorePoints ?? SAMPLE_TEMPLATE_VARS.score,
          voice_context: formatVoiceNotesContext(lead.voiceNotes) || SAMPLE_TEMPLATE_VARS.voice_context,
        };
      }
    }
    return {
      ...SAMPLE_TEMPLATE_VARS,
      ...(user?.name ? { sender_name: greetingName(user.name) } : {}),
    };
  }, [previewLeadId, leads, events, user?.name]);

  const renderedPreview = useMemo(
    () =>
      buildFollowUpDraft({
        matrix,
        rating: activeRating,
        channel: activeChannel,
        tone: previewTone,
        vars: previewVars,
        includeVoiceContext: true,
      }),
    [matrix, activeRating, activeChannel, previewTone, previewVars],
  );

  function updateCell(field: "subject" | "body", value: string) {
    dirtyRef.current = true;
    setNotice("");
    setError("");
    setMatrix((current) => ({
      ...current,
      [activeRating]: {
        ...current[activeRating],
        [activeChannel]: {
          ...current[activeRating][activeChannel],
          [field]: value,
        },
      },
    }));
  }

  function insertPlaceholder(tokenText: string) {
    const textarea = bodyRef.current;
    if (!textarea) {
      updateCell("body", `${currentTemplate.body}${currentTemplate.body.endsWith(" ") ? "" : " "}${tokenText}`);
      return;
    }
    const start = textarea.selectionStart ?? currentTemplate.body.length;
    const end = textarea.selectionEnd ?? currentTemplate.body.length;
    const next = `${currentTemplate.body.slice(0, start)}${tokenText}${currentTemplate.body.slice(end)}`;
    updateCell("body", next);
    requestAnimationFrame(() => {
      textarea.focus();
      const cursor = start + tokenText.length;
      textarea.setSelectionRange(cursor, cursor);
    });
  }

  async function saveMatrix() {
    setError("");
    setNotice("");
    const parsed = messageMatrixSchema.safeParse(matrix);
    if (!parsed.success) {
      setError(parsed.error.issues[0]?.message ?? "Check your templates before saving.");
      return;
    }
    setPhase("saving");
    messageStore.set(parsed.data);
    try {
      if (user && sync && token) {
        const res = await sync.getApi().saveMessageTemplates(token, parsed.data);
        messageStore.set(res.matrix);
        setMatrix(res.matrix);
      }
      dirtyRef.current = false;
      setNotice("Message templates saved. Rated leads now use these drafts.");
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

  function resetCurrentCell() {
    const defaults = cloneDefaultMessageMatrix();
    dirtyRef.current = true;
    setNotice("");
    setError("");
    setMatrix((current) => ({
      ...current,
      [activeRating]: {
        ...current[activeRating],
        [activeChannel]: defaults[activeRating][activeChannel],
      },
    }));
    setNotice(`Reset ${activeRating} ${activeChannel} template to default. Save to apply.`);
  }

  async function resetAllTemplates() {
    setError("");
    setNotice("");
    setConfirmResetAll(false);
    setPhase("saving");
    const defaults = cloneDefaultMessageMatrix();
    try {
      if (user && sync && token) {
        const res = await sync.getApi().resetMessageTemplates(token);
        messageStore.set(res.matrix);
        setMatrix(res.matrix);
      } else {
        messageStore.resetAll();
        setMatrix(defaults);
      }
      dirtyRef.current = false;
      setNotice("All 6 templates reset to defaults.");
    } catch (err) {
      messageStore.resetAll();
      setMatrix(defaults);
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

  const editedCount = MESSAGE_RATINGS.reduce(
    (sum, rating) =>
      sum +
      MESSAGE_CHANNELS.filter((ch) => isTemplateEdited(rating.id, ch.id, matrix[rating.id][ch.id])).length,
    0,
  );

  return (
    <div
      className="space-y-5"
      onKeyDown={(event) => {
        if (event.key === "Escape" && confirmResetAll) setConfirmResetAll(false);
      }}
    >
      {/* 3 x 2 Matrix grid */}
      <section className="panel space-y-4">
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div>
            <h2>Messages matrix</h2>
            <p className="text-[0.875rem] text-muted">
              Hot, Warm, and Cold templates across Email and WhatsApp. Tap any cell to edit and preview.
            </p>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <a href="#/settings?tab=mail" className="btn min-h-9 px-3 text-xs">
              <Icon name="clock" className="size-3.5 text-accent-text" strokeWidth={2.2} />
              Schedule via Gmail
            </a>
            <span className="chip border-hairline bg-panel-subtle text-text">
              {editedCount === 0 ? "6 defaults" : `${editedCount}/6 customized`}
            </span>
          </div>
        </div>

        <div className="space-y-3 sm:space-y-2.5">
          {/* Column headers (desktop / tablet) */}
          <div className="hidden grid-cols-[6rem_1fr_1fr] items-center gap-2 px-1 text-[0.75rem] font-bold tracking-[0.04em] text-muted uppercase sm:grid">
            <span>Rating</span>
            <span className="flex items-center gap-1.5">
              <Icon name="mail" className="size-3.5" strokeWidth={2.2} />
              Email
            </span>
            <span className="flex items-center gap-1.5">
              <SocialIcon platform="whatsapp" className="size-3.5 text-[var(--brand-whatsapp)]" />
              WhatsApp
            </span>
          </div>

          {/* Rows: Hot / Warm / Cold */}
          {MESSAGE_RATINGS.map((rating) => (
            <div key={rating.id} className="space-y-1.5 sm:grid sm:grid-cols-[6rem_1fr_1fr] sm:items-stretch sm:gap-2 sm:space-y-0">
              <div className="flex items-center gap-2 pr-1 sm:flex-col sm:items-start sm:justify-center sm:gap-1">
                <span className={`chip w-fit uppercase ${RATING_BADGE[rating.id]}`}>{rating.label}</span>
                <span className="text-[0.6875rem] leading-tight text-muted">{rating.description}</span>
              </div>

              <div className="grid grid-cols-2 gap-2 sm:contents">
                {MESSAGE_CHANNELS.map((channel) => {
                  const selected = activeRating === rating.id && activeChannel === channel.id;
                  const tpl = matrix[rating.id][channel.id];
                  const edited = isTemplateEdited(rating.id, channel.id, tpl);
                  const snippet = channel.id === "email" ? tpl.subject || tpl.body : tpl.body;

                  return (
                    <button
                      key={`${rating.id}-${channel.id}`}
                      type="button"
                      aria-pressed={selected}
                      onClick={() => {
                        setActiveRating(rating.id);
                        setActiveChannel(channel.id);
                        setNotice("");
                        setError("");
                      }}
                      className={`flex min-h-20 min-w-0 cursor-pointer flex-col justify-between gap-2 rounded-[16px] border p-2.5 text-left transition-[background-color,border-color,transform] duration-150 active:scale-[0.98] sm:p-3 ${
                        selected
                          ? "border-accent bg-accent-soft ring-2 ring-accent/35"
                          : "border-hairline bg-panel-subtle hover:border-border hover:bg-pill/60"
                      }`}
                    >
                      <div className="flex min-w-0 flex-wrap items-center justify-between gap-1">
                        <span className="flex min-w-0 items-center gap-1 text-[0.75rem] font-extrabold text-text">
                          {channel.id === "email" ? (
                            <Icon name="mail" className="size-3.5 shrink-0 text-muted sm:hidden" strokeWidth={2.2} />
                          ) : (
                            <SocialIcon platform="whatsapp" className="size-3.5 shrink-0 text-[var(--brand-whatsapp)] sm:hidden" />
                          )}
                          <span className="truncate">{channel.label}</span>
                        </span>
                        <span
                          className={`inline-flex shrink-0 items-center rounded-full px-1.5 py-0.5 text-[0.625rem] font-bold uppercase ${
                            edited ? "bg-accent text-on-accent" : "hidden bg-pill text-muted sm:inline-flex"
                          }`}
                        >
                          {edited ? "Edited" : "Default"}
                        </span>
                      </div>
                      <p className="line-clamp-2 text-[0.75rem] leading-snug text-body">{snippet}</p>
                    </button>
                  );
                })}
              </div>
            </div>
          ))}
        </div>
      </section>

      {/* Active cell Editor + Live Preview */}
      <div className="grid gap-4 lg:grid-cols-[1.15fr_1fr]">
        {/* Editor */}
        <section className="panel space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex items-center gap-2">
              <span className={`chip uppercase ${RATING_BADGE[activeRating]}`}>{activeRating}</span>
              <h2>{activeChannel === "whatsapp" ? "WhatsApp template" : "Email template"}</h2>
            </div>
            <button
              type="button"
              className="btn btn-quiet min-h-9 px-3 text-xs"
              disabled={!cellIsEdited}
              onClick={resetCurrentCell}
            >
              <Icon name="rotateCw" className="size-3.5" strokeWidth={2} />
              Reset cell
            </button>
          </div>

          {activeChannel === "email" && (
            <label className="label">
              Subject line
              <input
                className="field mt-1.5 min-h-11"
                maxLength={240}
                value={currentTemplate.subject}
                placeholder="Great meeting you at {{event}}"
                onChange={(event) => updateCell("subject", event.target.value)}
              />
            </label>
          )}

          <label className="label">
            Message body
            <textarea
              ref={bodyRef}
              className="field mt-1.5 min-h-44 resize-y text-[0.9rem] leading-relaxed"
              maxLength={4000}
              value={currentTemplate.body}
              placeholder="Hi {{first_name}}, ..."
              onChange={(event) => updateCell("body", event.target.value)}
            />
          </label>

          <div className="space-y-2">
            <p className="text-[0.75rem] font-bold tracking-[0.03em] text-muted uppercase">
              Insert placeholder
            </p>
            <div className="flex flex-wrap gap-1.5">
              {MESSAGE_PLACEHOLDERS.map((placeholder) => (
                <button
                  key={placeholder.token}
                  type="button"
                  title={`${placeholder.label} (e.g. ${placeholder.sample})`}
                  onClick={() => insertPlaceholder(placeholder.token)}
                  className="chip cursor-pointer border-hairline bg-panel-subtle font-mono text-[0.6875rem] font-bold text-text transition-colors hover:border-accent-text hover:bg-accent-soft hover:text-accent-text"
                >
                  + {placeholder.token}
                </button>
              ))}
            </div>
          </div>

          {error && (
            <p role="alert" className="text-[0.875rem] font-semibold text-danger">
              {error}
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
              disabled={phase === "saving"}
              onClick={() => void saveMatrix()}
            >
              <Icon name="check" className="size-4.5" strokeWidth={2.2} />
              {phase === "saving" ? "Saving..." : "Save templates"}
            </button>
            <button
              type="button"
              className="btn"
              disabled={phase === "saving" || editedCount === 0}
              onClick={() => setConfirmResetAll(true)}
            >
              Reset all
            </button>
          </div>

          {confirmResetAll && (
            <div className="fade flex flex-wrap items-center justify-between gap-2 rounded-[16px] border border-danger/35 bg-danger/10 px-3.5 py-2.5 text-sm">
              <p className="font-bold text-text">Reset all 6 templates to defaults?</p>
              <div className="flex gap-2">
                <button
                  type="button"
                  className="btn min-h-9 px-3 text-xs"
                  onClick={() => setConfirmResetAll(false)}
                >
                  Cancel
                </button>
                <button
                  type="button"
                  className="btn btn-danger-solid min-h-9 px-3 text-xs"
                  onClick={() => void resetAllTemplates()}
                >
                  Reset all
                </button>
              </div>
            </div>
          )}
        </section>

        {/* Live channel-authentic preview */}
        <section className="panel space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <h2>Live preview</h2>
            <select
              aria-label="Preview lead data"
              className="field min-h-9 w-auto max-w-52 py-1 pr-9 text-xs font-semibold"
              value={previewLeadId}
              onChange={(event) => setPreviewLeadId(event.target.value)}
            >
              <option value="sample">Sample: Meera Nair</option>
              {leads.slice(0, 20).map((lead) => (
                <option key={lead.id} value={lead.id}>
                  {lead.name || lead.company || lead.email || "Saved lead"}
                </option>
              ))}
            </select>
          </div>

          <div
            role="group"
            aria-label="Preview tone"
            className="flex gap-1 rounded-full border border-hairline bg-input p-1"
          >
            {FOLLOW_UP_TONES.map((tone) => (
              <button
                key={tone.id}
                type="button"
                aria-pressed={previewTone === tone.id}
                onClick={() => setPreviewTone(tone.id)}
                className="min-h-9 flex-1 cursor-pointer rounded-full px-3 text-xs font-semibold text-muted transition-[background-color,color,box-shadow] hover:text-text aria-pressed:bg-thumb aria-pressed:font-bold aria-pressed:text-text aria-pressed:shadow-(--thumb-shadow)"
              >
                {tone.label}
              </button>
            ))}
          </div>

          {activeChannel === "email" ? (
            <div className="space-y-3 rounded-[20px] border border-hairline bg-input p-4">
              <div className="space-y-1.5 border-b border-hairline pb-3 text-[0.8125rem]">
                <p className="text-muted">
                  <span className="font-bold text-text">To:</span> {previewVars.name} ({previewVars.company})
                </p>
                <p className="text-text">
                  <span className="font-bold text-muted">Subject:</span>{" "}
                  <span className="font-bold">{renderedPreview.subject || "(No subject)"}</span>
                </p>
              </div>
              <p className="text-[0.875rem] leading-relaxed whitespace-pre-line text-body">
                {renderedPreview.body}
              </p>
            </div>
          ) : (
            <div className="flex flex-col gap-2 rounded-[20px] border border-hairline bg-input p-4">
              <div className="flex items-center gap-2 pb-2 text-[0.75rem] font-bold text-muted">
                <SocialIcon platform="whatsapp" className="size-4 text-[var(--brand-whatsapp)]" />
                <span>WhatsApp message to {previewVars.first_name}</span>
              </div>
              <div className="ml-auto max-w-[92%] rounded-[18px] rounded-tr-[6px] border border-success/35 bg-success/14 px-4 py-3 text-[0.875rem] leading-relaxed whitespace-pre-line text-text">
                {renderedPreview.body}
              </div>
            </div>
          )}

          <p className="text-[0.75rem] leading-relaxed text-muted">
            When you tap Email or WhatsApp on a scored lead, LeadLens automatically picks the matching Hot, Warm, or Cold template and fills in its placeholders.
          </p>
        </section>
      </div>
    </div>
  );
}
