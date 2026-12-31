import type { CompanyProfile } from "@leadlens/shared";

interface ProfileRow {
  company: string;
  offering: string;
  ideal_customer: string;
}

export async function findProfile(db: D1Database, userId: string): Promise<CompanyProfile | null> {
  const row = await db
    .prepare("SELECT * FROM company_profiles WHERE user_id = ?1")
    .bind(userId)
    .first<ProfileRow>();
  return row && { company: row.company, offering: row.offering, idealCustomer: row.ideal_customer };
}

export async function saveProfile(db: D1Database, userId: string, profile: CompanyProfile): Promise<void> {
  await db
    .prepare(
      `INSERT INTO company_profiles (user_id, company, offering, ideal_customer, updated_at)
       VALUES (?1, ?2, ?3, ?4, ?5)
       ON CONFLICT (user_id) DO UPDATE SET company = excluded.company, offering = excluded.offering,
         ideal_customer = excluded.ideal_customer, updated_at = excluded.updated_at`,
    )
    .bind(userId, profile.company, profile.offering, profile.idealCustomer, new Date().toISOString())
    .run();
}
