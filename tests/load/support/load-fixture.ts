import { openDatabase } from "@/platform/db";
import { loadFixture } from "@/tests/load/fixture";

/* Runs in a container of the stack (compose.load.yaml), because the database has no port on the host. */

const { DATABASE_URL: databaseUrl = "" } = process.env;
const database = openDatabase("web", { environment: "test", databaseUrl });
try {
  const rows = await loadFixture(database, { now: new Date() });
  process.stdout.write(`${rows.apps.length} apps, ${rows.activityItems.length} activity rows\n`);
} finally {
  await database.$client.end();
}
