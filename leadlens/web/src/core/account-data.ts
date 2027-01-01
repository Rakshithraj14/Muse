/**
 * Keys holding user/account data cleared after confirmed account deletion.
 * Appearance (`leadlens.theme`) and email client preference stay.
 */
export const ACCOUNT_DATA_KEYS = [
  "leadlens.leads.v1",
  "leadlens.leads.unreadable",
  "leadlens.events.v1",
  "leadlens.events.unreadable",
  "leadlens.reminders.v1",
  "leadlens.reminders.unreadable",
  "leadlens.push.v1",
  "leadlens.session.v1",
  "leadlens.sync.v1",
  "leadlens.team.v1",
  "leadlens.plan.v1",
  "leadlens.consent.v1",
  "leadlens.crmMappings.v1",
  "leadlens.gmailOAuthState.v1",
] as const;

export function clearLocalAccountStorage(storage: Storage): void {
  for (const key of ACCOUNT_DATA_KEYS) {
    try {
      storage.removeItem(key);
    } catch (error) {
      console.warn(`Could not remove local key ${key}.`, error);
    }
  }
}
