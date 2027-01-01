/**
 * What the export holds, by name. ?1 is the user. Only what is about the user: the hashed address
 * of a card's visitors and the contact details of teammates are left out.
 */
const PARTS = {
  leads: "SELECT * FROM leads WHERE user_id = ?1 ORDER BY created_at, id",
  events: "SELECT * FROM events WHERE user_id = ?1 ORDER BY created_at, id",
  reminders: "SELECT * FROM reminders WHERE user_id = ?1 ORDER BY due_date, created_at, id",
  pushSubscriptions:
    "SELECT id, endpoint, user_agent, created_at, updated_at FROM push_subscriptions WHERE user_id = ?1 ORDER BY created_at, id",
  companyProfile: "SELECT * FROM company_profiles WHERE user_id = ?1",
  scoringCriteria: "SELECT * FROM scoring_criteria WHERE user_id = ?1",
  messageTemplates: "SELECT * FROM message_templates WHERE user_id = ?1",
  crmFieldMappings: "SELECT provider, mapping_json, updated_at FROM crm_field_mappings WHERE user_id = ?1 ORDER BY provider",
  visitingCard: "SELECT * FROM cards WHERE user_id = ?1",
  visitingCardLeads: "SELECT lead_id, created_at FROM card_leads WHERE user_id = ?1 ORDER BY created_at",
  followUpSequences: "SELECT * FROM followup_sequences WHERE user_id = ?1 ORDER BY created_at",
  followUpMessages: "SELECT * FROM followup_steps WHERE user_id = ?1 ORDER BY sequence_id, day",
  gmailConnection:
    "SELECT gmail_email, scope, status, last_error, last_error_code, connected_at, updated_at, last_reply_check_at FROM gmail_connections WHERE user_id = ?1",
  mailScheduleSettings: "SELECT * FROM mail_schedule_settings WHERE user_id = ?1",
  mailQueue:
    "SELECT id, lead_id, lead_name, to_email, rating, subject, body, status, attempts, max_attempts, scheduled_for, next_attempt_at, sent_at, sent_day, last_error, last_error_code, gmail_message_id, gmail_thread_id, replied_at, created_at, updated_at FROM mail_queue WHERE user_id = ?1 ORDER BY created_at, id",
  mailSuppressionList:
    "SELECT email, reason, source, created_at FROM mail_suppression_list WHERE user_id = ?1 ORDER BY created_at, email",
  aiScans: "SELECT * FROM scans WHERE user_id = ?1 ORDER BY started_at",
  cardScans: "SELECT * FROM ocr_scans WHERE user_id = ?1 ORDER BY created_at",
  companyProfileLookups: "SELECT * FROM company_profile_lookups WHERE user_id = ?1 ORDER BY created_at",
  subscription: "SELECT * FROM subscriptions WHERE user_id = ?1",
  payments: "SELECT * FROM payment_orders WHERE user_id = ?1 ORDER BY created_at",
  extraPayments: `SELECT * FROM extra_payments WHERE order_id IN (SELECT id FROM payment_orders WHERE user_id = ?1)
    ORDER BY created_at, payment_id`,
  refunds: `SELECT * FROM refunds WHERE payment_id IN (
      SELECT payment_id FROM payment_orders WHERE user_id = ?1
      UNION SELECT e.payment_id FROM extra_payments e JOIN payment_orders o ON o.id = e.order_id WHERE o.user_id = ?1)
    ORDER BY created_at`,
  teams: `SELECT w.id, w.name, m.role, m.joined_at FROM workspace_members m
    JOIN workspaces w ON w.id = m.workspace_id WHERE m.user_id = ?1 ORDER BY m.joined_at`,
  teamInvitesSent: `SELECT workspace_id, email, created_at, accepted_at, expires_at FROM workspace_invites
    WHERE invited_by = ?1 ORDER BY created_at`,
  teamInvitesReceived: `SELECT w.name AS workspace_name, i.email, i.created_at, i.accepted_at, i.expires_at
    FROM workspace_invites i JOIN workspaces w ON w.id = i.workspace_id
    WHERE i.email = (SELECT lower(email) FROM users WHERE id = ?1) ORDER BY i.created_at`,
} as const;

/** Columns that hold JSON. */
const JSON_COLUMNS = new Set([
  "hidden_fields",
  "result",
  "criteria_json",
  "matrix_json",
  "score_breakdown",
  "voice_notes",
  "ai_summary",
  "mapping_json",
  "days_of_week_json",
  "ratings_json",
  "links_json",
  "templates_json",
]);

type Row = Record<string, unknown>;

/**
 * Everything the server keeps about the user, deleted leads and events included, as it was at one
 * moment. Null if the account was deleted just now.
 */
export async function exportAccount(db: D1Database, userId: string): Promise<Row | null> {
  const names = Object.keys(PARTS) as Array<keyof typeof PARTS>;
  const [account, ...parts] = await db.batch<Row>([
    db.prepare("SELECT id, google_sub, email, name, avatar_url, created_at, updated_at FROM users WHERE id = ?1").bind(userId),
    ...names.map((name) => db.prepare(PARTS[name]).bind(userId)),
  ]);
  const user = account!.results[0];
  if (!user) return null;
  return {
    format: "leadlens-account",
    version: 1,
    exportedAt: new Date().toISOString(),
    account: readable(user),
    ...Object.fromEntries(names.map((name, i) => [name, parts[i]!.results.map(readable)])),
  };
}

/** Names as the app writes them, without the owner or pool owner ids. */
function readable(row: Row): Row {
  return Object.fromEntries(
    Object.entries(row)
      .filter(([column]) => column !== "user_id" && column !== "pool_user_id")
      .map(([column, value]) => [
        column.replace(/_([a-z])/g, (_, letter: string) => letter.toUpperCase()),
        JSON_COLUMNS.has(column) && typeof value === "string" ? parsed(value) : value,
      ]),
  );
}

/** Text that is not JSON after all still belongs to the user. */
function parsed(text: string): unknown {
  try {
    return JSON.parse(text);
  } catch {
    return text;
  }
}

/**
 * Formats an account export object as a UTF-8 RFC 4180 CSV spreadsheet with formula-injection
 * protection. Uses a tidy Section/Record/Field/Value layout so every table and nested value exports
 * without losing fields or colliding across unrelated columns.
 */
export function exportAccountCsv(data: Row): string {
  const rows: string[][] = [["Section", "Record", "Field", "Value"]];
  const pushRow = (section: string, record: number, field: string, value: unknown) => {
    const text =
      value === null || value === undefined
        ? ""
        : typeof value === "string"
          ? value
          : typeof value === "object"
            ? JSON.stringify(value)
            : String(value);
    rows.push([section, String(record), field, text]);
  };

  for (const [section, value] of Object.entries(data)) {
    if (section === "format" || section === "version" || section === "exportedAt") {
      pushRow("metadata", 1, section, value);
    } else if (Array.isArray(value)) {
      value.forEach((item, index) => {
        if (item && typeof item === "object" && !Array.isArray(item)) {
          for (const [field, cell] of Object.entries(item as Row)) {
            pushRow(section, index + 1, field, cell);
          }
        } else {
          pushRow(section, index + 1, "value", item);
        }
      });
    } else if (value && typeof value === "object") {
      for (const [field, cell] of Object.entries(value as Row)) {
        pushRow(section, 1, field, cell);
      }
    }
  }

  // Leading BOM lets Excel open UTF-8 characters properly.
  return "\uFEFF" + rows.map((row) => row.map(csvCell).join(",")).join("\r\n") + "\r\n";
}

function csvCell(value: string): string {
  // Card text is untrusted: neutralize spreadsheet formulas and leading control characters.
  const isFormula = /^(?:[=@\t\r\n+-]|\s+[=@+-])/.test(value) && !/^\+\d+(?: \d+)+$/.test(value);
  const safe = isFormula ? `'${value}` : value;
  return /[",\r\n]/.test(safe) ? `"${safe.replaceAll('"', '""')}"` : safe;
}
