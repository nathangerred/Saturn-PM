import postgres from "postgres";
import { runMigrations } from "../src/lib/migrations";

const url = process.env.DATABASE_URL;
if (!url) throw new Error("DATABASE_URL is required");
const sql = postgres(url, { onnotice: () => {} });
runMigrations(sql)
  .then(() => console.log("migrations up to date"))
  .then(() => sql.end())
  .catch(async (e) => { console.error(e); await sql.end(); process.exit(1); });
