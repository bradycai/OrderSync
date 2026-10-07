// Loaded before application imports in every test worker. Never inherit the
// development DATABASE_URL or a paid model key from the shell or .env.
process.env.NODE_ENV = "test";
process.env.DATABASE_URL = process.env.TEST_DATABASE_URL ?? "postgres://localhost:5432/ordersync_test";
process.env.ANTHROPIC_API_KEY = "";
