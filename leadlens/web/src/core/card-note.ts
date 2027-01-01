import type { Card } from "@leadlens/shared";

/** Only says who sees the card once that is true, not while it is just picked in the form. */
export function previewNote(card: Card, saved: Card | null): string {
  if (!saved) return "Save it to get your link and QR code.";
  if (JSON.stringify(card) !== JSON.stringify(saved)) return "Not saved yet. Visitors still see your last saved card.";
  const audience = {
    public: "Anyone can find it",
    unlisted: "Only people with the link see it",
    private: "Nobody can open it",
  }[saved.visibility];
  const hidden = saved.hiddenFields.length;
  return hidden > 0 ? `${audience}. ${hidden} ${hidden === 1 ? "detail is" : "details are"} hidden.` : `${audience}.`;
}
