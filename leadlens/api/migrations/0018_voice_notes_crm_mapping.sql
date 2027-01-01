-- Roadmap #10: Multiple voice notes per lead stored as JSON array.
ALTER TABLE leads ADD COLUMN voice_notes TEXT;

-- Roadmap #12: Per-user CRM field mappings (Salesforce, Pipedrive, HubSpot, Zoho, Sheets).
CREATE TABLE IF NOT EXISTS crm_field_mappings (
  user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  provider TEXT NOT NULL CHECK (provider IN ('hubspot', 'zoho', 'sheets', 'salesforce', 'pipedrive')),
  mapping_json TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  PRIMARY KEY (user_id, provider)
);
