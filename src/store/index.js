// Where job records live: in memory (laptop) or PostgreSQL (EC2).
import { createMemoryStore } from "./memory.js";
import { createPostgresStore } from "./postgres.js";

export function createStore(config) {
  return config.store === "postgres" ? createPostgresStore({ databaseUrl: config.databaseUrl }) : createMemoryStore();
}
