# Authoring a page of `apps/docs/content/`

This is the working brief for the prose in `apps/docs/content/**`. It is not published; the pipeline
reads only `content/*.md`.

## The rule that decides everything

A page is **show and tell**. Where a claim has user impact, it is a claim plus the thing that proves
it: a ```proof fence naming a check that runs on the page and in CI. Prose that explains a mechanism
without saying what the reader observes is a defect, and so is a paragraph that restates a table.

## Front matter

Every page starts with four flat keys and nothing else:

```
---
title: "Fragments"
group: "Core concepts"
order: 2
slug: "fragments"
---
```

`group` has to be one of the four reading-order groups the pipeline knows (`Start here`, `Core
concepts`, `Guides`, `Operating`); an unknown one fails the content build. The sidebar, the pager and
the search index are ordered by `group`, then `order`, then the title, and
`test/sidebar-order.test.ts` fails when the rendered sidebar disagrees with the front matter.

## The proof fence

Four `key: value` lines, in this order, no nesting:

````markdown
```proof
id: fragment-sees-cache-write
claim: A fragment child re-renders when the cache changes, with no request.
check: fragment-sees-cache-write
expected: The mounted child reports the new name and the transport recorded 0 requests.
```
````

`id` is unique across the whole site. `check` must be one of the names in the page brief. The prose
around the fence says what the reader will observe; it does not explain the harness.

## What stays out

- The site's own machinery: no mention of VitePress, the pipeline, `moon`, the task runner, this
  repository's scripts, `.content/`, or the app's build. A one-line note is the maximum, and usually
  there is no need for one.
- History: no "used to", no "formerly", no "landed", no "this replaced X".
- Marketing: no "powerful", "simple", "seamless", "just works".
- First person of any kind: no "we", "our", "I".
- Em-dashes. Use a colon, a comma or a full stop.
- A `proof` fence that names a check the brief does not list. The build and CI both fail on it.

## Voice

Direct, second person, present tense. British spelling (`behaviour`, `normalize` is an exception the
codebase spells the American way, `initialise`, `cancelled`). Short sentences. A table when the rows
share columns; prose when they do not. Code fences carry a caption when the file matters:
```` ```ts:src/main.ts ````, ```` ```gql:src/pages/+page.gql ````.

## Markdown the pipeline supports

- `::: note`, `::: tip`, `::: warning`, `::: danger` with an optional title on the first line.
- Standard GitHub markdown: tables, lists, headings, links. A relative link to another page is
  written as `[Cache](/cache)`, using the slug.
- Fenced code in `ts`, `gql`, `vue`, `bash`, `json`, `html`, `text`. An unknown language fails the
  build, deliberately.
