import type { ConfigFile } from 'houdini'

export default {
  schemaPath: './schema.graphql',
  include: ['Card_summary.graphql', 'CardDetail.graphql', 'RenameCard.graphql'],
  pluginTransport: 'stdio',
} satisfies ConfigFile
