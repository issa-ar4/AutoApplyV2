import { defineConfig } from 'drizzle-kit';

/** `npm run db:generate -w @autoapply/server` writes a new migration after a schema change. */
export default defineConfig({
  dialect: 'sqlite',
  schema: './src/db/schema.ts',
  out: './drizzle',
});
