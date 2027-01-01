import type { LeadScore, MessageChannel, MessageMatrix, MessageTemplate } from "./index";

export type MessageRating = LeadScore["rating"];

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
};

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

export function isTemplateEdited(
  rating: MessageRating,
  channel: MessageChannel,
  template: MessageTemplate,
): boolean {
  const def = DEFAULT_MESSAGE_MATRIX[rating][channel];
  return template.subject !== def.subject || template.body !== def.body;
}
