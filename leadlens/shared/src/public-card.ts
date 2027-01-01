import type { Card, PublicCard } from "./index";

/** What visitors see of a card. Used by the API and by the owner's preview, so that both agree. */
export function toPublicCard({ hiddenFields, visibility, ...shown }: Card): PublicCard {
  for (const field of hiddenFields) {
    if (field === "linkedin" || field === "calendly" || field === "photoUrl") {
      if (field in shown) shown[field] = "";
    } else {
      shown[field] = "";
    }
  }
  return { ...shown, isListed: visibility === "public" };
}
