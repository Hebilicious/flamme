import { defineConfig } from '@flamme/core'

export default defineConfig({
  schemaPath: './schema.graphql',
  include: ['CardDetail.graphql', 'Card_summary.graphql', 'RenameCard.graphql'],
})
