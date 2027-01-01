-- Brand colour, LinkedIn handle, and optional logo for split e-visiting cards.
ALTER TABLE cards ADD COLUMN linkedin TEXT NOT NULL DEFAULT '';
ALTER TABLE cards ADD COLUMN brand_color TEXT NOT NULL DEFAULT '';
ALTER TABLE cards ADD COLUMN logo_url TEXT NOT NULL DEFAULT '';

-- Company brand colour setting so the e-card automatically adapts to the company palette.
ALTER TABLE company_profiles ADD COLUMN brand_color TEXT NOT NULL DEFAULT '';

-- Per-criterion AI lead scoring breakdown stored as JSON array alongside each lead score.
ALTER TABLE leads ADD COLUMN score_breakdown TEXT;

-- User-defined scoring criteria summing to 100 (default mode lets AI allocate weights).
CREATE TABLE scoring_criteria (
  user_id TEXT PRIMARY KEY REFERENCES users (id) ON DELETE CASCADE,
  criteria_json TEXT NOT NULL,
  mode TEXT NOT NULL CHECK (mode IN ('default', 'custom', 'ai')),
  updated_at TEXT NOT NULL
);

-- Hot / Warm / Cold x Email / WhatsApp outreach message templates with placeholders.
CREATE TABLE message_templates (
  user_id TEXT PRIMARY KEY REFERENCES users (id) ON DELETE CASCADE,
  matrix_json TEXT NOT NULL,
  updated_at TEXT NOT NULL
);
