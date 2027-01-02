import type { FollowUpDay, FollowUpSequence, FollowUpStep, User } from "@leadlens/shared";
import { voiceNotesForMessage } from "@leadlens/shared/messages";
import { findProfile } from "../ai/company-profile";
import { HttpError } from "../http";
import type { Env } from "../router";
import { readVoiceNotes } from "../routes/leads";
import { MailError, mailProvider, type MailSendResult } from "./provider";
import { INTERRUPTED_AFTER_MS } from "./queue";
import { buildFollowUpDrafts } from "./templates";

interface SequenceRow {
  user_id: string;
  id: string;
  lead_id: string;
  status: FollowUpSequence["status"];
  replied_at: string | null;
  created_at: string;
  updated_at: string;
}

interface StepRow {
  user_id: string;
  sequence_id: string;
  day: FollowUpDay;
  subject: string;
  body: string;
  status: FollowUpStep["status"];
  scheduled_for: string;
  /** Set when sending starts. Without 'sent', the email may have gone out then, but nobody can tell. */
  sent_at: string | null;
  provider_message_id: string | null;
}

function toStep(row: StepRow): FollowUpStep {
  return {
    day: row.day,
    subject: row.subject,
    body: row.body,
    status: row.status,
    scheduledFor: row.scheduled_for,
    sentAt: row.sent_at,
    providerMessageId: row.provider_message_id,
  };
}

function toSequence(row: SequenceRow, steps: StepRow[]): FollowUpSequence {
  return {
    id: row.id,
    leadId: row.lead_id,
    status: row.status,
    repliedAt: row.replied_at,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
    steps: steps.sort((a, b) => a.day - b.day).map(toStep),
  };
}

/** A step that is being sent since this time or longer was cut off. */
function interruptedBefore(): string {
  return new Date(Date.now() - INTERRUPTED_AFTER_MS).toISOString();
}

/**
 * Gives up steps whose send was cut off, which would stay in 'sending' forever. They may have been sent, so
 * only the user can decide to send them again. Steps from before `sent_at` was set at the start of a send
 * go by the last change of their sequence.
 */
async function failInterruptedSteps(db: D1Database, userId: string): Promise<void> {
  await db
    .prepare(
      `UPDATE followup_steps
       SET status = CASE
             WHEN EXISTS (SELECT 1 FROM followup_sequences q
                          WHERE q.user_id = ?1 AND q.id = followup_steps.sequence_id AND q.status = 'active')
             THEN 'failed' ELSE 'stopped' END,
           sent_at = COALESCE(sent_at, (SELECT q.updated_at FROM followup_sequences q
                                        WHERE q.user_id = ?1 AND q.id = followup_steps.sequence_id))
       WHERE user_id = ?1 AND status = 'sending'
         AND COALESCE(sent_at, (SELECT q.updated_at FROM followup_sequences q
                                WHERE q.user_id = ?1 AND q.id = followup_steps.sequence_id)) <= ?2`,
    )
    .bind(userId, interruptedBefore())
    .run();
}

export async function listSequences(
  db: D1Database,
  userId: string,
  leadId: string | null,
): Promise<FollowUpSequence[]> {
  await failInterruptedSteps(db, userId);
  const query = leadId
    ? db
        .prepare("SELECT * FROM followup_sequences WHERE user_id = ?1 AND lead_id = ?2 ORDER BY created_at DESC")
        .bind(userId, leadId)
    : db
        .prepare("SELECT * FROM followup_sequences WHERE user_id = ?1 ORDER BY created_at DESC")
        .bind(userId);
  const { results: seqRows } = await query.all<SequenceRow>();
  if (seqRows.length === 0) return [];

  const { results: stepRows } = await db
    .prepare(
      leadId
        ? `SELECT s.* FROM followup_steps s
           JOIN followup_sequences q ON q.user_id = s.user_id AND q.id = s.sequence_id
           WHERE s.user_id = ?1 AND q.lead_id = ?2 ORDER BY s.day`
        : "SELECT * FROM followup_steps WHERE user_id = ?1 ORDER BY day",
    )
    .bind(...(leadId ? [userId, leadId] : [userId]))
    .all<StepRow>();

  const bySeq = new Map<string, StepRow[]>();
  for (const step of stepRows) {
    const list = bySeq.get(step.sequence_id) ?? [];
    list.push(step);
    bySeq.set(step.sequence_id, list);
  }
  return seqRows.map((row) => toSequence(row, bySeq.get(row.id) ?? []));
}

export async function createSequence(
  db: D1Database,
  user: User,
  leadId: string,
): Promise<FollowUpSequence> {
  const lead = await db
    .prepare(
      `SELECT l.id, l.name, l.email, l.company, l.voice_notes, e.name AS event_name
       FROM leads l
       LEFT JOIN events e ON e.user_id = l.user_id AND e.id = l.event_id AND e.deleted_at IS NULL
       WHERE l.user_id = ?1 AND l.id = ?2 AND l.deleted_at IS NULL`,
    )
    .bind(user.id, leadId)
    .first<{
      id: string;
      name: string;
      email: string;
      company: string;
      voice_notes: string | null;
      event_name: string | null;
    }>();
  if (!lead) throw new HttpError(404, "not_found", "Lead not found.");
  if (!lead.email.trim()) {
    throw new HttpError(422, "email_required", "Add an email address to this lead before starting a sequence.");
  }

  const profile = await findProfile(db, user.id);
  const voiceContext = voiceNotesForMessage(readVoiceNotes(lead.voice_notes, lead.id));
  const drafts = buildFollowUpDrafts({
    leadName: lead.name,
    leadCompany: lead.company,
    eventName: lead.event_name,
    senderName: user.name || user.email,
    profile,
    voiceContext,
  });

  const id = crypto.randomUUID().replace(/-/g, "");
  const now = new Date();
  const nowIso = now.toISOString();

  const statements = [
    db
      .prepare(
        `INSERT INTO followup_sequences (user_id, id, lead_id, status, replied_at, created_at, updated_at)
         VALUES (?1, ?2, ?3, 'active', NULL, ?4, ?4)`,
      )
      .bind(user.id, id, leadId, nowIso),
    ...drafts.map((draft) => {
      const scheduled = new Date(now.getTime() + draft.day * 24 * 60 * 60 * 1000).toISOString();
      return db
        .prepare(
          `INSERT INTO followup_steps (user_id, sequence_id, day, subject, body, status, scheduled_for)
           VALUES (?1, ?2, ?3, ?4, ?5, 'draft', ?6)`,
        )
        .bind(user.id, id, draft.day, draft.subject, draft.body, scheduled);
    }),
  ];

  try {
    await db.batch(statements);
  } catch (error) {
    if (error instanceof Error && /UNIQUE constraint failed/.test(error.message)) {
      throw new HttpError(409, "sequence_exists", "This lead already has an active follow-up sequence.");
    }
    throw error;
  }

  const created = await findSequence(db, user.id, id);
  if (!created) throw new HttpError(500, "internal_error", "Could not load created sequence.");
  return created;
}

export async function updateStepDraft(
  db: D1Database,
  userId: string,
  sequenceId: string,
  day: FollowUpDay,
  patch: { subject?: string; body?: string },
): Promise<FollowUpSequence> {
  const seq = await db
    .prepare("SELECT status FROM followup_sequences WHERE user_id = ?1 AND id = ?2")
    .bind(userId, sequenceId)
    .first<{ status: FollowUpSequence["status"] }>();
  if (!seq) throw new HttpError(404, "not_found", "Sequence not found.");
  if (seq.status !== "active") {
    throw new HttpError(409, "sequence_stopped", "This sequence is no longer active.");
  }

  const step = await db
    .prepare(
      `UPDATE followup_steps
       SET subject = COALESCE(?4, subject), body = COALESCE(?5, body)
       WHERE user_id = ?1 AND sequence_id = ?2 AND day = ?3 AND status IN ('draft', 'failed')
       RETURNING *`,
    )
    .bind(userId, sequenceId, day, patch.subject ?? null, patch.body ?? null)
    .first<StepRow>();
  if (!step) {
    throw new HttpError(409, "step_locked", "Only unsent drafts can be edited.");
  }

  await db
    .prepare("UPDATE followup_sequences SET updated_at = ?3 WHERE user_id = ?1 AND id = ?2")
    .bind(userId, sequenceId, new Date().toISOString())
    .run();

  return (await findSequence(db, userId, sequenceId))!;
}

export async function sendSequenceStep(
  env: Env,
  user: User,
  sequenceId: string,
  day: FollowUpDay,
): Promise<FollowUpSequence> {
  const provider = mailProvider(env);
  if (!provider) {
    throw new HttpError(
      503,
      "mail_unavailable",
      "Mail delivery is not configured yet. Drafts are saved and ready to copy.",
    );
  }

  const seq = await env.DB.prepare(
    `SELECT q.id, q.status, l.email AS lead_email, l.deleted_at AS lead_deleted_at, s.sent_at AS maybe_sent_at
     FROM followup_sequences q
     JOIN leads l ON l.user_id = q.user_id AND l.id = q.lead_id
     LEFT JOIN followup_steps s ON s.user_id = q.user_id AND s.sequence_id = q.id AND s.day = ?3
     WHERE q.user_id = ?1 AND q.id = ?2`,
  )
    .bind(user.id, sequenceId, day)
    .first<{
      id: string;
      status: FollowUpSequence["status"];
      lead_email: string;
      lead_deleted_at: string | null;
      maybe_sent_at: string | null;
    }>();
  if (!seq || seq.lead_deleted_at) throw new HttpError(404, "not_found", "Sequence not found.");
  if (seq.status !== "active") {
    throw new HttpError(409, "sequence_stopped", "This sequence has stopped (for example, after a reply).");
  }
  if (!seq.lead_email.trim()) {
    throw new HttpError(422, "email_required", "This lead has no email address.");
  }

  // Atomically claim the step so concurrent clicks never send the same email twice.
  const claimed = await env.DB.prepare(
    `UPDATE followup_steps
     SET status = 'sending', sent_at = ?4
     WHERE user_id = ?1 AND sequence_id = ?2 AND day = ?3
       AND status IN ('draft', 'failed')
       AND EXISTS (SELECT 1 FROM followup_sequences WHERE user_id = ?1 AND id = ?2 AND status = 'active')
     RETURNING *`,
  )
    .bind(user.id, sequenceId, day, new Date().toISOString())
    .first<StepRow>();

  if (!claimed) {
    const current = await env.DB.prepare(
      `SELECT s.status, COALESCE(s.sent_at, q.updated_at) AS sending_since
       FROM followup_steps s
       JOIN followup_sequences q ON q.user_id = s.user_id AND q.id = s.sequence_id
       WHERE s.user_id = ?1 AND s.sequence_id = ?2 AND s.day = ?3`,
    )
      .bind(user.id, sequenceId, day)
      .first<{ status: FollowUpStep["status"]; sending_since: string }>();
    if (!current) throw new HttpError(404, "not_found", "Sequence step not found.");
    if (current.status === "sent") {
      throw new HttpError(409, "already_sent", "This follow-up was already sent.");
    }
    if (current.status === "sending" && current.sending_since <= interruptedBefore()) {
      // Loading the sequences makes it sendable again, and not this, or the second of two clicks would
      // send it before anybody has read the warning.
      throw new HttpError(
        409,
        "send_interrupted",
        "Sending was interrupted, so this follow-up may have been sent already. Check that, then reload to send it again.",
      );
    }
    if (current.status === "sending") {
      throw new HttpError(409, "send_in_progress", "This follow-up is already being sent.");
    }
    throw new HttpError(409, "sequence_stopped", "This follow-up was stopped.");
  }

  let sent: MailSendResult;
  try {
    sent = await provider.send({
      from: env.MAIL_FROM_EMAIL || "noreply@leadlens.example",
      to: seq.lead_email.trim(),
      replyTo: user.email,
      subject: claimed.subject,
      text: claimed.body,
    });
  } catch (error) {
    // Only flip back to 'failed' if still in 'sending'; never overwrite a 'stopped' state.
    // This attempt sent nothing, but one before it that was cut off may have.
    await env.DB.prepare(
      `UPDATE followup_steps
       SET status = CASE
         WHEN EXISTS (SELECT 1 FROM followup_sequences WHERE user_id = ?1 AND id = ?2 AND status = 'active')
         THEN 'failed' ELSE 'stopped' END,
         sent_at = ?4
       WHERE user_id = ?1 AND sequence_id = ?2 AND day = ?3 AND status = 'sending'`,
    )
      .bind(user.id, sequenceId, day, seq.maybe_sent_at)
      .run()
      .catch((cleanupErr: unknown) => console.error("Failed to reset follow-up step status.", cleanupErr));

    if (error instanceof MailError) {
      throw new HttpError(
        error.kind === "rejected" ? 422 : 503,
        error.kind === "timeout" ? "mail_timeout" : "mail_unavailable",
        error.message,
      );
    }
    throw error;
  }

  // Not in the try above: the email is out, so a database error here must not make the step sendable again.
  const nowIso = new Date().toISOString();
  const markSent = () =>
    env.DB.batch([
      env.DB.prepare(
        `UPDATE followup_steps
         SET status = 'sent', sent_at = ?4, provider_message_id = ?5
         WHERE user_id = ?1 AND sequence_id = ?2 AND day = ?3`,
      ).bind(user.id, sequenceId, day, nowIso, sent.id),
      env.DB.prepare(
        `UPDATE followup_sequences
         SET updated_at = ?3,
             status = CASE
               WHEN status = 'active' AND NOT EXISTS (
                 SELECT 1 FROM followup_steps
                 WHERE user_id = ?1 AND sequence_id = ?2 AND status IN ('draft', 'sending', 'failed')
               ) THEN 'completed'
               ELSE status
             END
         WHERE user_id = ?1 AND id = ?2`,
      ).bind(user.id, sequenceId, nowIso),
    ]);
  await markSent().catch(async (error: unknown) => {
    console.error(
      `Step ${day} of sequence ${sequenceId} was sent as ${sent.id}, but not saved as sent. Trying once more.`,
      error,
    );
    // If this fails too, the step stays in 'sending' until it is given up as interrupted.
    await markSent();
  });

  return (await findSequence(env.DB, user.id, sequenceId))!;
}

/** Marks the sequence replied or stopped and halts all remaining drafts atomically. */
export async function haltSequence(
  db: D1Database,
  userId: string,
  sequenceId: string,
  reason: "replied" | "stopped",
): Promise<FollowUpSequence> {
  const existing = await db
    .prepare("SELECT status FROM followup_sequences WHERE user_id = ?1 AND id = ?2")
    .bind(userId, sequenceId)
    .first<{ status: FollowUpSequence["status"] }>();
  if (!existing) throw new HttpError(404, "not_found", "Sequence not found.");

  const nowIso = new Date().toISOString();
  await db.batch([
    db
      .prepare(
        `UPDATE followup_sequences
         SET status = CASE WHEN status = 'active' THEN ?3 ELSE status END,
             replied_at = CASE WHEN ?3 = 'replied' AND replied_at IS NULL THEN ?4 ELSE replied_at END,
             updated_at = ?4
         WHERE user_id = ?1 AND id = ?2`,
      )
      .bind(userId, sequenceId, reason, nowIso),
    db
      .prepare(
        `UPDATE followup_steps
         SET status = 'stopped'
         WHERE user_id = ?1 AND sequence_id = ?2 AND status IN ('draft', 'failed')`,
      )
      .bind(userId, sequenceId),
  ]);

  return (await findSequence(db, userId, sequenceId))!;
}

export async function findSequence(
  db: D1Database,
  userId: string,
  sequenceId: string,
): Promise<FollowUpSequence | null> {
  const row = await db
    .prepare("SELECT * FROM followup_sequences WHERE user_id = ?1 AND id = ?2")
    .bind(userId, sequenceId)
    .first<SequenceRow>();
  if (!row) return null;
  const { results: steps } = await db
    .prepare("SELECT * FROM followup_steps WHERE user_id = ?1 AND sequence_id = ?2 ORDER BY day")
    .bind(userId, sequenceId)
    .all<StepRow>();
  return toSequence(row, steps);
}
