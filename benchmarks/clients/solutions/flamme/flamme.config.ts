import { defineConfig } from '@flamme/core'

export default defineConfig({
  inlineLeafFragments: true,
  schemaPath: './schema.graphql',
  include: ['CardDetail.graphql', 'Card_summary.graphql', 'RenameCard.graphql'],
})
