import { noRawSql } from "./no-raw-sql.mjs";
import { ruleTester } from "./testing/rule-tester";

const raw = [{ messageId: "raw" }];
const text = [{ messageId: "text" }];

ruleTester.run("no-raw-sql", noRawSql, {
  valid: [
    { name: "accepts the sql template", code: "db.execute(sql`select ${id}`);" },
    { name: "accepts another raw property", code: "String.raw`a`; response.raw();" },
    { name: "accepts a query that is not SQL", code: `client.query("viewer"); cache.query(key);` },
  ],
  invalid: [
    { name: "reports sql.raw", code: `sql.raw("select 1");`, errors: raw },
    { name: "reports sql['raw']", code: `sql["raw"](text);`, errors: raw },
    {
      name: "reports sql.raw under another name",
      code: `import { sql as q } from "drizzle-orm"; q.raw(text);`,
      errors: raw,
    },
    { name: "reports raw taken out of sql", code: "const { raw } = sql;", errors: raw },
    { name: "reports an SQL string", code: `client.query("SELECT 1");`, errors: text },
    {
      name: "reports an SQL string with a value inside",
      code: "pool.query(`select * from apps where name = '${name}'`);",
      errors: text,
    },
    {
      name: "reports a joined SQL string",
      code: `db.execute("delete from apps where id = " + id);`,
      errors: text,
    },
    { name: "reports a query object", code: `client.query({ text: "select 1" });`, errors: text },
  ],
});
