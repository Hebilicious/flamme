export const AGENT_PROMPT = `Set up Flamme in this repository. Fetch https://flamme.hebilicious.workers.dev/llms.txt and https://flamme.hebilicious.workers.dev/getting-started.md first.

Inspect the lockfile, package manager, Vue, Vite and TypeScript configuration, and GraphQL schema. Use the project's package manager to install the required @flamme-graphql/* packages and @vue/content-mapper. Preserve existing settings. Point flamme.config.ts at the schema, register both contentMappers and the Vue fragment plugin in tsconfig.json, and put flamme() before vue() in vite.config.ts. Wire the client and add a first typed query against the project's schema.

Run flamme check and tsc --runExternalCode --noEmit. Report the changes, both check results, and any remaining setup steps.`;
