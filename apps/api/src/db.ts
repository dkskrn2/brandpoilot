import pg from "pg";

const { Pool } = pg;

export function createPool() {
  return new Pool({
    connectionString: process.env.DATABASE_URL ?? "postgresql://brand_pilot:brand_pilot_dev@127.0.0.1:54329/brand_pilot"
  });
}
