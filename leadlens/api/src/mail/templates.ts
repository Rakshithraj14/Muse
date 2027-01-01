import type { CompanyProfile, FollowUpDay } from "@leadlens/shared";

export interface DraftInput {
  leadName: string;
  leadCompany: string;
  eventName: string | null;
  senderName: string;
  profile: CompanyProfile | null;
  voiceContext?: string;
}

export interface DraftContent {
  day: FollowUpDay;
  subject: string;
  body: string;
}

function firstName(fullName: string): string {
  const first = fullName.trim().split(/\s+/)[0];
  return first || "there";
}

/** Generates day 0 / 3 / 7 follow-up email drafts without em-dashes or placeholders. */
export function buildFollowUpDrafts(input: DraftInput): DraftContent[] {
  const recipient = firstName(input.leadName);
  const where = input.eventName ? ` at ${input.eventName}` : "";
  const org = input.leadCompany ? ` (${input.leadCompany})` : "";
  const sender = input.senderName.trim() || "The team";
  const fromCompany = input.profile?.company ? ` from ${input.profile.company}` : "";
  const offering = input.profile?.offering
    ? ` We help teams with ${input.profile.offering.replace(/\.$/, "")}.`
    : "";
  const voiceLine = input.voiceContext?.trim()
    ? `A quick note from our conversation: ${input.voiceContext.trim()}`
    : "";

  return [
    {
      day: 0,
      subject: input.eventName
        ? `Great meeting you at ${input.eventName}`
        : `Great connecting with you${input.leadCompany ? `, ${recipient}` : ""}`,
      body: [
        `Hi ${recipient},`,
        "",
        `It was great meeting you${where}.${offering}`,
        ...(voiceLine ? ["", voiceLine] : []),
        "",
        "Would you be open to a quick 15-minute call this week to explore if there is a fit?",
        "",
        `Best,\n${sender}${fromCompany}`,
      ].join("\n"),
    },
    {
      day: 3,
      subject: `Quick follow-up${org}`,
      body: [
        `Hi ${recipient},`,
        "",
        `Following up on my note from a few days ago after meeting${where}.`,
        input.profile?.offering
          ? `Happy to share a short overview of how we handle ${input.profile.offering.replace(/\.$/, "")} for teams like yours.`
          : "Happy to share a short overview or answer any questions on your side.",
        "",
        "Does later this week or early next week work for a brief chat?",
        "",
        `Best,\n${sender}${fromCompany}`,
      ].join("\n"),
    },
    {
      day: 7,
      subject: `Closing the loop, ${recipient}`,
      body: [
        `Hi ${recipient},`,
        "",
        "I will keep this short so I do not crowd your inbox.",
        "If this is not a priority right now, no problem at all. Just let me know if you would like to reconnect later in the quarter.",
        "",
        `Best,\n${sender}${fromCompany}`,
      ].join("\n"),
    },
  ];
}
