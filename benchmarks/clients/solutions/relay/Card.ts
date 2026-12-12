import { graphql } from 'relay-runtime'

export const summary = graphql`
  fragment Card_summary on Card {
    id
    title
  }
`

export const detail = graphql`
  query CardDetailQuery($id: ID!) {
    card(id: $id) {
      ...Card_summary
    }
  }
`

export const rename = graphql`
  mutation CardRenameMutation($id: ID!, $title: String!) {
    renameCard(id: $id, title: $title) {
      ...Card_summary
    }
  }
`
