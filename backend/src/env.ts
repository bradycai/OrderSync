import { fileURLToPath } from "node:url";
import dotenv from "dotenv";

// Use the same root .env regardless of which workspace starts the backend.
if (process.env.NODE_ENV !== "production" && process.env.NODE_ENV !== "test") {
  dotenv.config({ path: fileURLToPath(new URL("../../.env.local", import.meta.url)), quiet: true });
}
dotenv.config({ path: fileURLToPath(new URL("../../.env", import.meta.url)) });
