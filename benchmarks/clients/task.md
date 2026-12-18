Finish the card detail feature in this app. Start with the card summary fragment (the card view in Fate) and select its title. Load the requested card when a user visits GET /cards/:id. A PATCH /cards/:id rename must update the selected title in the normalized cache. GET /cached/:id should then return the new title without sending another request. Keep the existing schema, framework, client, transport and cache.

Work only with the current app, its installed packages and their docs. Leave the validation scripts and their inputs alone. Run the stack generate command below, pnpm exec tsc -p tsconfig.json and node --import tsx smoke.ts .. Stop once the checks pass.

Use the existing application files for your edits. Do not consult other apps or reference solutions.
