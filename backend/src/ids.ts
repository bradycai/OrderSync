import { randomUUID } from "node:crypto";

/** Prefixed, globally unique ids — safe when several instances write at once. */
export const nextId = (prefix: string) => `${prefix}_${randomUUID()}`;
