import type { FollowUpTone, LeadScore, LeadVoiceNote, MessageChannel, MessageMatrix, MessageTemplate } from "./index";

export type MessageRating = LeadScore["rating"];

export const FOLLOW_UP_TONES: ReadonlyArray<{ id: FollowUpTone; label: string; description: string }> = [
  { id: "formal", label: "Formal", description: "Polished and executive" },
  { id: "friendly", label: "Friendly", description: "Warm and conversational" },
  { id: "short", label: "Short", description: "Straight to the point" },
];

export const MESSAGE_RATINGS: ReadonlyArray<{ id: MessageRating; label: string; description: string }> = [
  { id: "hot", label: "Hot", description: "Strong fit, ready to act" },
  { id: "warm", label: "Warm", description: "Good potential, nurture gently" },
  { id: "cold", label: "Cold", description: "Low urgency, light touch" },
];

export const MESSAGE_CHANNELS: ReadonlyArray<{ id: MessageChannel; label: string }> = [
  { id: "email", label: "Email" },
  { id: "whatsapp", label: "WhatsApp" },
];

export interface MessagePlaceholder {
  token: string;
  label: string;
  sample: string;
}

export const MESSAGE_PLACEHOLDERS: ReadonlyArray<MessagePlaceholder> = [
  { token: "{{first_name}}", label: "First name", sample: "Meera" },
  { token: "{{name}}", label: "Full name", sample: "Meera Nair" },
  { token: "{{company}}", label: "Company", sample: "Northline Textiles" },
  { token: "{{event}}", label: "Event", sample: "TexExpo Bengaluru" },
  { token: "{{sender_name}}", label: "Your name", sample: "Rakshith" },
  { token: "{{sender_company}}", label: "Your company", sample: "GPU.NET" },
  { token: "{{pitch}}", label: "AI pitch", sample: "Share our Q1 enterprise pilot benchmarks for your team." },
  { token: "{{score}}", label: "Lead score", sample: "86" },
  { token: "{{voice_context}}", label: "Voice notes", sample: "Asked for Q1 pilot quote and SOC2 deck." },
];

export const DEFAULT_MESSAGE_MATRIX: MessageMatrix = {
  hot: {
    email: {
      subject: "Next steps after {{event}}, {{first_name}}",
      body: [
        "Hi {{first_name}},",
        "",
        "Great speaking with you at {{event}}. Based on what {{company}} is working on, I think there is a strong fit.",
        "",
        "{{pitch}}",
        "",
        "Would you be open to a quick 15-minute call this week? Let me know what day works best.",
        "",
        "Best,",
        "{{sender_name}}",
        "{{sender_company}}",
      ].join("\n"),
    },
    whatsapp: {
      subject: "",
      body: "Hi {{first_name}}, great meeting you at {{event}}! {{pitch}} Would love to grab 15 mins this week to take this forward. Does tomorrow or Thursday work?",
    },
  },
  warm: {
    email: {
      subject: "Great meeting you at {{event}}",
      body: [
        "Hi {{first_name}},",
        "",
        "It was a pleasure connecting at {{event}} and learning more about {{company}}.",
        "",
        "{{pitch}}",
        "",
        "Happy to send over a short one-pager or jump on a brief intro call whenever it fits your schedule.",
        "",
        "Best,",
        "{{sender_name}}",
        "{{sender_company}}",
      ].join("\n"),
    },
    whatsapp: {
      subject: "",
      body: "Hi {{first_name}}, lovely meeting you at {{event}}. {{pitch}} Happy to share a quick overview if helpful, no rush.",
    },
  },
  cold: {
    email: {
      subject: "Good connecting at {{event}}",
      body: [
        "Hi {{first_name}},",
        "",
        "Thanks for taking a moment to chat at {{event}}. Keeping it brief so I do not crowd your inbox.",
        "",
        "If priorities shift at {{company}} later this quarter, feel free to reply anytime and I would be glad to help.",
        "",
        "Best,",
        "{{sender_name}}",
        "{{sender_company}}",
      ].join("\n"),
    },
    whatsapp: {
      subject: "",
      body: "Hi {{first_name}}, good meeting you at {{event}}! Saving your contact here. Reach out anytime if we can help {{company}} down the road.",
    },
  },
};

export function cloneDefaultMessageMatrix(): MessageMatrix {
  return {
    hot: {
      email: { ...DEFAULT_MESSAGE_MATRIX.hot.email },
      whatsapp: { ...DEFAULT_MESSAGE_MATRIX.hot.whatsapp },
    },
    warm: {
      email: { ...DEFAULT_MESSAGE_MATRIX.warm.email },
      whatsapp: { ...DEFAULT_MESSAGE_MATRIX.warm.whatsapp },
    },
    cold: {
      email: { ...DEFAULT_MESSAGE_MATRIX.cold.email },
      whatsapp: { ...DEFAULT_MESSAGE_MATRIX.cold.whatsapp },
    },
  };
}

export function defaultMessageTemplate(rating: MessageRating, channel: MessageChannel): MessageTemplate {
  return { ...DEFAULT_MESSAGE_MATRIX[rating][channel] };
}

export interface TemplateVariables {
  first_name?: string;
  name?: string;
  company?: string;
  event?: string;
  sender_name?: string;
  sender_company?: string;
  pitch?: string;
  score?: string | number | null;
  voice_context?: string;
}

export const SAMPLE_TEMPLATE_VARS: Record<keyof TemplateVariables, string> = {
  first_name: "Meera",
  name: "Meera Nair",
  company: "Northline Textiles",
  event: "TexExpo Bengaluru",
  sender_name: "Rakshith",
  sender_company: "GPU.NET",
  pitch: "Share our Q1 enterprise pilot benchmarks for your team.",
  score: "86",
  voice_context: "Asked for Q1 pilot quote and SOC2 deck.",
};

/** All voice notes in one line with their labels, oldest first, for CRM records and CSV files. */
export function formatVoiceNotesContext(
  voiceNotes: readonly LeadVoiceNote[] | null | undefined,
  maxChars = 420,
): string {
  const parts = tidyVoiceNotes(voiceNotes).map(({ label, text }) => (label ? `[${label}] ${text}` : text));
  return shorten(parts.join(" | "), maxChars);
}

/** All voice notes as plain sentences, for a message the lead will read: no labels or separators. */
export function voiceNotesForMessage(
  voiceNotes: readonly LeadVoiceNote[] | null | undefined,
  maxChars = 420,
): string {
  const sentences = tidyVoiceNotes(voiceNotes).map(({ text }) => (/[.!?\u0964\u2026]$/.test(text) ? text : `${text}.`));
  return shorten(sentences.join(" "), maxChars);
}

function tidyVoiceNotes(
  voiceNotes: readonly LeadVoiceNote[] | null | undefined,
): Array<{ label: string; text: string }> {
  return [...(voiceNotes ?? [])]
    .filter((note) => note.text.trim().length > 0)
    .sort((a, b) => a.createdAt.localeCompare(b.createdAt))
    .map((note) => ({ label: note.label?.trim() ?? "", text: note.text.trim().replace(/\s+/g, " ") }));
}

/** Cuts between words where possible. */
function shorten(joined: string, maxChars: number): string {
  if (joined.length <= maxChars) return joined;
  const sliced = joined.slice(0, Math.max(0, maxChars - 3));
  const lastSpace = sliced.lastIndexOf(" ");
  return withDots(lastSpace > maxChars * 0.6 ? sliced.slice(0, lastSpace) : sliced);
}

/** Without half an emoji at the end, which could not be put into a link. */
const withDots = (cut: string) => `${cut.replace(/[\uD800-\uDBFF]$/, "").replace(/[\s.,;|]+$/, "")}...`;

/**
 * Replaces `{{placeholder}}` tokens in a message template and tidies stray spaces or blank lines
 * left behind when optional values (such as event or company) are empty.
 */
export function renderMessageTemplate(
  template: MessageTemplate,
  vars: TemplateVariables,
): MessageTemplate {
  const values: Record<string, string> = {
    first_name: (vars.first_name ?? "").trim() || "there",
    name: (vars.name ?? "").trim() || (vars.first_name ?? "").trim() || "there",
    company: (vars.company ?? "").trim() || "your team",
    event: (vars.event ?? "").trim() || "our recent chat",
    sender_name: (vars.sender_name ?? "").trim() || "Best regards",
    sender_company: (vars.sender_company ?? "").trim(),
    pitch: (vars.pitch ?? "").trim(),
    score: vars.score !== null && vars.score !== undefined ? String(vars.score) : "",
    voice_context: (vars.voice_context ?? "").trim(),
  };

  const replace = (text: string) =>
    text
      .replace(/\{\{\s*([a-z_]+)\s*\}\}/gi, (match, key: string) => {
        const lower = key.toLowerCase();
        return lower in values ? values[lower]! : match;
      })
      .replace(/[ \t]+\n/g, "\n")
      .replace(/\n{3,}/g, "\n\n")
      .replace(/[ \t]{2,}/g, " ")
      .trim();

  return {
    subject: replace(template.subject),
    body: replace(template.body),
  };
}

const SIGN_OFF =
  /\n\n(?:(?:best|kind|warm|warmest|kindest) (?:regards|wishes)|regards|best|cheers|warmly|sincerely|yours \w+|many thanks|thank you|thanks(?: (?:and|&) regards)?)[,.!]?(?=\n|$)/gi;
/** More lines than this after it, and "Thank you!" was no sign-off but part of the text. */
const MAX_SIGNATURE_LINES = 5;

/**
 * Injects voice note context into a rendered draft if it isn't already present.
 * Kept natural and free of em-dashes.
 */
export function weaveVoiceContext(
  draft: MessageTemplate,
  voiceContext: string,
  channel: MessageChannel,
): MessageTemplate {
  const context = voiceContext.trim();
  if (!context) return draft;
  if (draft.body.includes(context)) return draft;

  const line = `Picking up on what we discussed: ${context}`;

  // Place before sign-off ("Best," / "Regards," / "Sincerely,") in email drafts when possible.
  if (channel === "email") {
    const signOff = [...draft.body.matchAll(SIGN_OFF)].at(-1);
    const after = signOff ? draft.body.slice(signOff.index) : "";
    if (signOff && after.trim().split("\n").length <= MAX_SIGNATURE_LINES + 1) {
      const before = draft.body.slice(0, signOff.index).trimEnd();
      return {
        subject: draft.subject,
        body: `${before}\n\n${line}${after}`,
      };
    }
  }

  return {
    subject: draft.subject,
    body: [draft.body.trim(), line].filter(Boolean).join(channel === "email" ? "\n\n" : "\n"),
  };
}

/**
 * Shapes an email or WhatsApp draft into the requested tone: formal, friendly, or short.
 * Preserves key user content and voice context without introducing em-dashes.
 */
export function applyFollowUpTone(
  draft: MessageTemplate,
  tone: FollowUpTone,
  channel: MessageChannel,
  vars: TemplateVariables = {},
): MessageTemplate {
  const firstName = (vars.first_name ?? "").trim() || "there";
  const event = (vars.event ?? "").trim() || "our recent chat";
  const company = (vars.company ?? "").trim() || "your team";
  const sender = (vars.sender_name ?? "").trim();
  const voice = (vars.voice_context ?? "").trim();
  const pitch = (vars.pitch ?? "").trim();

  if (tone === "friendly") {
    let body = draft.body.trim();
    if (channel === "email") {
      body = body
        .replace(/^Dear\s+/i, "Hi ")
        .replace(/\bSincerely,/i, "Cheers,")
        .replace(/\bKind regards,/i, "Warmly,");
    }
    const subject = channel === "email" ? draft.subject.trim() || `Great meeting you at ${event}, ${firstName}` : "";
    return { subject, body };
  }

  if (tone === "formal") {
    let body = draft.body
      .trim()
      .replace(/^(?:Hi|Hey)\s+there[,!]/i, "Hello,")
      .replace(/^Hi\s+([^,\n!]+)[,!]/i, "Dear $1,")
      .replace(/^Hey\s+([^,\n!]+)[,!]/i, "Dear $1,")
      .replace(
        /(?<=^|[,.!?]\s|\n)(?:it was )?(?:great|lovely) meeting you\b/gi,
        (clause) => `${/^[A-Z]/.test(clause) ? "It" : "it"} was a pleasure meeting you`,
      )
      .replace(/\bgrab 15 mins\b/gi, "schedule a 15-minute call")
      .replace(/\bjump on a brief intro call\b/gi, "arrange a brief introductory call")
      .replace(/[,.] no rush(?:[.!]|$)/gim, ". Please let me know at your convenience.")
      .replace(/\bBest,\s*$/im, "Warm regards,")
      .replace(/\bCheers,\s*$/im, "Warm regards,")
      .replace(/!(?=\s|$)/g, ".");

    const subject =
      channel === "email"
        ? (draft.subject.trim() || `Follow-up regarding ${company} (${event})`).replace(/!/g, "")
        : "";
    return { subject, body };
  }

  // tone === "short"
  const concisePitch = pitch ? pitch.split(/(?<=[.!?])\s+/)[0] ?? pitch : "";
  const conciseVoice = voice ? formatShortSnippet(voice, 110) : "";
  const where = vars.event?.trim() ? ` at ${event}` : "";

  if (channel === "whatsapp") {
    const parts = [
      `Hi ${firstName}, great meeting you${where}.`,
      conciseVoice ? `Re: ${conciseVoice}` : concisePitch,
      "Open to a quick 10-min call this week?",
    ].filter(Boolean);
    return { subject: "", body: parts.join(" ") };
  }

  const lines = [
    `Hi ${firstName},`,
    "",
    [
      `Good meeting you${where}.`,
      conciseVoice ? `Noted from our chat: ${conciseVoice}` : concisePitch,
    ]
      .filter(Boolean)
      .join(" "),
    "",
    "Open to a quick 10-minute call this week?",
    sender ? `\n${sender}` : "",
  ]
    .join("\n")
    .replace(/\n{3,}/g, "\n\n")
    .trim();

  return {
    subject: draft.subject.trim() || `Quick follow-up, ${firstName}`,
    body: lines,
  };
}

function formatShortSnippet(text: string, maxLen: number): string {
  const clean = text.trim().replace(/\s+/g, " ");
  if (clean.length <= maxLen) return /[.!?\u0964\u2026]$/.test(clean) ? clean : `${clean}.`;
  const cut = clean.slice(0, maxLen - 3);
  const space = cut.lastIndexOf(" ");
  return withDots(space > maxLen * 0.5 ? cut.slice(0, space) : cut);
}

/**
 * Generates a complete follow-up draft for WhatsApp or Email using the rating matrix template
 * (or a clean default fallback when unrated), voice notes context, and requested tone.
 */
export function buildFollowUpDraft(options: {
  matrix: MessageMatrix;
  rating: MessageRating | null | undefined;
  channel: MessageChannel;
  tone: FollowUpTone;
  vars: TemplateVariables;
  includeVoiceContext?: boolean;
}): MessageTemplate {
  const effectiveRating: MessageRating = options.rating ?? "warm";
  const { channel, tone, vars } = options;
  const template = options.matrix[effectiveRating][channel];
  const context = options.includeVoiceContext === false ? "" : (vars.voice_context ?? "").trim();
  // The notes go in last: changing the tone must not change what the user said.
  const rendered = renderMessageTemplate(template, { ...vars, voice_context: context && NOTES_GO_HERE });

  // The app's own short text replaces its own template, but never what the user has written.
  const isOwnTemplate = isTemplateEdited(effectiveRating, channel, template);
  if (tone === "short" && !isOwnTemplate) {
    return applyFollowUpTone(rendered, tone, channel, { ...vars, voice_context: context });
  }
  const toned = tone === "short" ? rendered : applyFollowUpTone(rendered, tone, channel, vars);
  // Without a name, the template fills in "Best regards", which must not follow another sign-off.
  const body = toned.body.replace(/\n(?:Best|Warm regards),\n(?=Best regards)/, "\n");
  const notes = tone === "short" && context ? formatShortSnippet(context, 110) : context;
  const fill = (text: string) => text.replaceAll(NOTES_GO_HERE, () => notes);
  const draft = { subject: fill(toned.subject), body: fill(body) };
  return body.includes(NOTES_GO_HERE) ? draft : weaveVoiceContext(draft, notes, channel);
}

/** Stands for the voice notes while the tone changes. A character that no text contains. */
const NOTES_GO_HERE = "\uE000";

export function isTemplateEdited(
  rating: MessageRating,
  channel: MessageChannel,
  template: MessageTemplate,
): boolean {
  const def = DEFAULT_MESSAGE_MATRIX[rating][channel];
  return template.subject !== def.subject || template.body !== def.body;
}
