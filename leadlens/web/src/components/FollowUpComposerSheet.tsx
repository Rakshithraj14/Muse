import type { FollowUpTone, Lead, LeadEvent, MessageChannel } from "@leadlens/shared";
import {
  buildFollowUpDraft,
  FOLLOW_UP_TONES,
  isTemplateEdited,
  voiceNotesForMessage,
} from "@leadlens/shared/messages";
import { useId, useLayoutEffect, useMemo, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { greetingName } from "../core/lead-actions";
import { whatsappNumber } from "../core/phone";
import { useMessageTemplates } from "../messages";
import { usePlan } from "../plan";
import { useSyncStatus } from "../sync";
import { EmailAction } from "./EmailAction";
import { Icon } from "./Icon";
import { LockedAction } from "./LockedAction";
import { SocialIcon } from "./SocialIcon";

interface FollowUpComposerSheetProps {
  lead: Lead;
  event?: LeadEvent | undefined;
  initialChannel?: MessageChannel;
  onClose: () => void;
}

/**
 * Interactive follow-up generator sheet: picks template by rating, shapes tone
 * (formal / friendly / short), weaves in multiple voice notes context, and opens
 * WhatsApp or Email with one tap.
 */
export function FollowUpComposerSheet({
  lead,
  event,
  initialChannel = "whatsapp",
  onClose,
}: FollowUpComposerSheetProps) {
  const id = useId();
  const dialogRef = useRef<HTMLDialogElement>(null);
  const templates = useMessageTemplates();
  const account = useSyncStatus();
  const { hasPaidAccess } = usePlan();

  const [channel, setChannel] = useState<MessageChannel>(initialChannel);
  const [tone, setTone] = useState<FollowUpTone>("friendly");
  const [includeVoice, setIncludeVoice] = useState(true);
  const [subject, setSubject] = useState("");
  const [body, setBody] = useState("");
  const [copied, setCopied] = useState(false);

  const voiceCount = lead.voiceNotes?.length ?? 0;
  const voiceContext = useMemo(
    () => voiceNotesForMessage(lead.voiceNotes),
    [lead.voiceNotes],
  );
  const senderName = account?.user?.name ? greetingName(account.user.name) : "";
  const rating = lead.scoreRating ?? "warm";
  const ratingLabel = lead.scoreRating
    ? `${lead.scoreRating.charAt(0).toUpperCase()}${lead.scoreRating.slice(1)}`
    : "Warm (default)";

  const generated = useMemo(
    () =>
      buildFollowUpDraft({
        matrix: templates,
        rating: lead.scoreRating,
        channel,
        tone,
        includeVoiceContext: includeVoice,
        vars: {
          first_name: greetingName(lead.name),
          name: lead.name,
          company: lead.company,
          event: event?.name ?? "",
          sender_name: senderName,
          pitch: lead.scorePitch ?? "",
          score: lead.scorePoints ?? null,
          voice_context: voiceContext,
        },
      }),
    [templates, lead.scoreRating, lead.name, lead.company, lead.scorePitch, lead.scorePoints, event?.name, senderName, channel, tone, includeVoice, voiceContext],
  );

  // Before the browser paints, so that no tone ever shows the text of the one before.
  useLayoutEffect(() => {
    setSubject(generated.subject);
    setBody(generated.body);
    setCopied(false);
  }, [generated.subject, generated.body]);

  useLayoutEffect(() => {
    const dialog = dialogRef.current;
    dialog?.showModal();
    return () => dialog?.close();
  }, []);

  const waDigits = whatsappNumber(lead.phone);
  const waHref =
    waDigits && body.trim()
      ? `https://wa.me/${waDigits}?text=${encodeURIComponent(body.trim())}`
      : null;

  async function copyDraft() {
    const text = channel === "email" && subject.trim() ? `Subject: ${subject.trim()}\n\n${body}` : body;
    try {
      await navigator.clipboard.writeText(text);
      setCopied(true);
      setTimeout(() => setCopied(false), 1800);
    } catch {
      // Clipboard may be unavailable on insecure origins.
    }
  }

  return createPortal(
    <dialog
      ref={dialogRef}
      aria-labelledby={`${id}-title`}
      className="sheet max-w-[34rem]"
      onCancel={(evt) => {
        if (evt.target !== evt.currentTarget) return;
        evt.preventDefault();
        onClose();
      }}
      onClick={(evt) => {
        if (evt.target === evt.currentTarget) onClose();
      }}
    >
      <div className="space-y-4">
        <div className="flex items-start justify-between gap-3">
          <div className="min-w-0 space-y-1">
            <h2 id={`${id}-title`} className="text-[1.375rem] leading-tight">
              Generate follow-up
            </h2>
            <p className="text-[0.875rem] text-muted wrap-anywhere">
              {lead.name || lead.company || "Lead"} · Template: {ratingLabel}
            </p>
          </div>
          <button
            type="button"
            className="icon-btn -mt-1 -mr-1"
            aria-label="Close follow-up composer"
            onClick={onClose}
          >
            <Icon name="x" className="size-4.5" strokeWidth={2.2} />
          </button>
        </div>

        {/* Channel switcher */}
        <div
          role="group"
          aria-label="Channel"
          className="flex gap-1 rounded-full border border-hairline bg-input p-1"
        >
          {(
            [
              { id: "whatsapp", label: "WhatsApp" },
              { id: "email", label: "Email" },
            ] as const
          ).map((item) => {
            const active = channel === item.id;
            return (
              <button
                key={item.id}
                type="button"
                aria-pressed={active}
                onClick={() => setChannel(item.id)}
                className="flex min-h-10 flex-1 cursor-pointer items-center justify-center gap-1.5 rounded-full px-3 text-[0.875rem] font-semibold text-muted transition-[background-color,color,box-shadow] hover:text-text aria-pressed:bg-thumb aria-pressed:font-bold aria-pressed:text-text aria-pressed:shadow-(--thumb-shadow)"
              >
                {item.id === "whatsapp" ? (
                  <SocialIcon platform="whatsapp" className="size-4 text-[var(--brand-whatsapp)]" />
                ) : (
                  <Icon name="mail" className="size-4" strokeWidth={2} />
                )}
                {item.label}
              </button>
            );
          })}
        </div>

        {/* Tone picker */}
        <div className="space-y-2">
          <p className="text-[0.75rem] font-bold tracking-[0.04em] text-muted uppercase">Tone</p>
          <div className="grid grid-cols-3 gap-2" role="group" aria-label="Follow-up tone">
            {FOLLOW_UP_TONES.map((item) => {
              const active = tone === item.id;
              return (
                <button
                  key={item.id}
                  type="button"
                  aria-pressed={active}
                  onClick={() => setTone(item.id)}
                  className={`flex min-h-14 cursor-pointer flex-col items-start justify-center rounded-[16px] border px-3 py-2 text-left transition-[background-color,border-color,transform] active:scale-[0.98] ${
                    active
                      ? "border-accent bg-accent-soft text-text"
                      : "border-hairline bg-panel-subtle text-muted hover:border-border hover:text-text"
                  }`}
                >
                  <span className="text-[0.875rem] font-extrabold text-text">{item.label}</span>
                  <span className="text-[0.6875rem] leading-tight text-muted">{item.description}</span>
                </button>
              );
            })}
          </div>
        </div>

        {tone === "short" && isTemplateEdited(rating, channel, templates[rating][channel]) && (
          <p className="text-[0.8125rem] text-muted">
            You wrote this template yourself, so its text stays as it is. Only the voice notes are shortened.
          </p>
        )}

        {/* Voice notes context toggle */}
        {voiceCount > 0 ? (
          <label className="flex cursor-pointer items-start gap-2.5 rounded-[16px] border border-hairline bg-panel-subtle px-3.5 py-2.5 text-[0.8125rem]">
            <input
              type="checkbox"
              className="mt-0.5 size-4 accent-[var(--accent)]"
              checked={includeVoice}
              onChange={(evt) => setIncludeVoice(evt.target.checked)}
            />
            <span className="min-w-0 flex-1 space-y-0.5">
              <span className="block font-bold text-text">
                Use {voiceCount === 1 ? "the voice note" : `${voiceCount} voice notes`}
              </span>
              <span className="line-clamp-2 block text-muted">{voiceContext}</span>
            </span>
          </label>
        ) : (
          <p className="rounded-[16px] border border-dashed border-hairline bg-panel-subtle/50 px-3.5 py-2 text-[0.8125rem] text-muted">
            Add voice notes to this lead, and the draft picks up on what you discussed.
          </p>
        )}

        {/* Editable generated message */}
        <div className="space-y-3">
          {channel === "email" && (
            <label className="label">
              Subject
              <input
                className="field mt-1.5 min-h-11"
                value={subject}
                onChange={(evt) => setSubject(evt.target.value)}
              />
            </label>
          )}
          <label className="label">
            Generated {channel === "whatsapp" ? "WhatsApp message" : "email body"}
            <textarea
              className="field mt-1.5 field-sizing-content max-h-72 min-h-36 resize-y text-[0.9rem] leading-relaxed"
              value={body}
              onChange={(evt) => setBody(evt.target.value)}
            />
          </label>
        </div>

        {/* Actions */}
        <div className="flex flex-wrap gap-2">
          {channel === "whatsapp" ? (
            !hasPaidAccess ? (
              <LockedAction
                label="Open WhatsApp"
                title={lead.name || lead.company || "lead"}
                className="btn flex-1"
              />
            ) : waHref ? (
              <a
                href={waHref}
                target="_blank"
                rel="noopener noreferrer"
                className="btn btn-primary flex-1"
              >
                <SocialIcon platform="whatsapp" className="size-4.5" />
                Open WhatsApp
              </a>
            ) : (
              <button type="button" className="btn flex-1 opacity-60" disabled>
                Add country code for WhatsApp
              </button>
            )
          ) : !hasPaidAccess ? (
            <LockedAction
              label="Open Email"
              title={lead.name || lead.company || "lead"}
              className="btn flex-1"
            />
          ) : lead.email ? (
            <EmailAction
              draft={{ to: lead.email, subject, body }}
              className="btn btn-primary flex-1"
            >
              <Icon name="mail" className="size-4.5" strokeWidth={2.2} />
              Open Email
            </EmailAction>
          ) : (
            <button type="button" className="btn flex-1 opacity-60" disabled>
              No email on lead
            </button>
          )}

          <button type="button" className="btn" onClick={() => void copyDraft()}>
            <Icon name={copied ? "check" : "copy"} className="size-4" strokeWidth={2} />
            {copied ? "Copied" : "Copy"}
          </button>
        </div>
      </div>
    </dialog>,
    document.body,
  );
}
