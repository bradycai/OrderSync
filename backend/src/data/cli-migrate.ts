import { migrate } from "./migrate";
import { closePool } from "./pool";
import { seedIfEmpty } from "./seed";

/** `npm run migrate -w backend` — used by deploys and by first-time setup. */
await migrate();
if (process.argv.includes("--seed")) {
  console.log(await seedIfEmpty() ? "[seed] demo data inserted" : "[seed] catalog already present");
}
await closePool();
