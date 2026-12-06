import { graphql } from 'gql.tada'

export const CardSummary = graphql(`
  fragment Card_summary on Card {
    id
    title
  }
`)

export const CardDetail = graphql(`
  query CardDetail($id: ID!) {
    card(id: $id) {
      ...Card_summary
    }
  }
`, [CardSummary])

export const RenameCard = graphql(`
  mutation RenameCard($id: ID!, $title: String!) {
    renameCard(id: $id, title: $title) {
      ...Card_summary
    }
  }
`, [CardSummary])
