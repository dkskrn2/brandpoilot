import "dotenv/config";
import { createPool } from "./db";
import { createRepository } from "./repository";
import { createServer } from "./server";

const port = Number(process.env.PORT ?? 4000);
const host = process.env.HOST ?? "127.0.0.1";
const pool = createPool();
const app = createServer({ repository: createRepository(pool) });

try {
  await app.listen({ port, host });
  console.log(`Brand Pilot API listening on http://${host}:${port}`);
} catch (error) {
  app.log.error(error);
  process.exit(1);
}
