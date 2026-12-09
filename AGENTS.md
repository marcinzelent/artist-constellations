# Artist Constellations: guide for agents

Artist Constellations is a read-only, browse-only map of how musicians,
writers and filmmakers connect (React + Vite + d3-force, built to a single
`dist/index.html`). The app has no editor. All content lives in
[`public/data/graph.json`](public/data/graph.json), and most work here means
editing that file.

## Commands

Requires Node 22+.

```sh
npm ci
npm run validate   # check the dataset; run after every data change
npm run stats      # network report: hubs, bridges, scenes, decades, sourcing
npx vitest run     # tests, including assertions about the dataset
npm run build      # single-file build in dist/
npm run dev        # dev server
```

CI runs `validate`, the tests and the build on every pull request and every
push to `master`. A push to `master` also deploys to GitHub Pages.

## Editing `public/data/graph.json`

The app quietly drops or merges broken entries, so a bad edit can look fine in
the browser. **Run `npm run validate` after every change.** Errors block CI and
must be fixed. Warnings show where the data is weak; they don't need to reach
zero.

The format is in [`public/data/schema.json`](public/data/schema.json) and the
README. Keep the file's existing formatting: 2-space indent, the same key
order, and a trailing newline.

### Nodes

```json
{ "id": "gira", "name": "Michael Gira", "kind": "person", "scene": "nyc-nowave",
  "note": "Founder, singer and songwriter of Swans and Angels of Light.",
  "tags": ["no-wave", "noise-rock", "nyc"], "aliases": ["M. Gira"] }
```

- `id`: lowercase letters and digits, usually the name squashed (`gira`,
  `thefall`, `nin`). Never change an existing ID: links, suggested paths and
  shared URLs (`?from=…&to=…`) point at it.
- `kind`: one of `nodeKinds` (`person`, `band`, `label`).
- `scene`: one of `scenes`. Pick the scene the node is best known for. Only add
  a new scene if several nodes belong to it.
- `note`: one sentence on who they are, not why they're linked to anyone.
- `aliases`: other names people search for (real names, stage names, short
  forms).
- Before adding a node, search the file for the name and its aliases. The
  validator warns about nodes that share a name or alias.
- Every node needs at least one link.

### Links and reasons

```json
{ "id": "l1", "source": "gira", "target": "swans", "reasons": [
  { "id": "r1", "type": "member", "text": "Founded Swans; singer, songwriter and sole constant member",
    "year": "1982-1997, 2010-", "verified": true,
    "sources": [{ "label": "Swans (band) - Wikipedia", "url": "https://en.wikipedia.org/wiki/Swans_(band)" }] } ] }
```

- **One link per pair.** If two nodes are already linked, add a reason to the
  existing link instead of adding a second link.
- New IDs continue the sequence: take the highest `l<n>` and `r<n>` in the
  file and count up from there.
- `text`: one sentence that stands on its own and says what happened, from the
  link's point of view.
- `type` must be one of `reasonTypes`. The weights make a line thicker, so
  pick the type that matches what happened:

  | Type | Use for |
  |---|---|
  | `member` | Was in the band or project (founder, member, touring member listed as personnel). |
  | `collaboration` | Made a record, song or work together without being bandmates. |
  | `personal` | A documented close personal relationship, such as partners, spouses, family or close friends. |
  | `production` | Produced, engineered or mixed their record. |
  | `label` | Released records on the label (a historical release, not just a current contract). |
  | `touring` | Played in their live band, backed them on tour, filled in on stage, or toured with them (as support or co-headliner). |
  | `influence` | A documented influence, a cover, a tribute or a name taken from their work. |

- **A connection is something they did together.** Playing the same festival,
  sharing a bill, being in the same scene or city, being compared by critics,
  or being announced for a tour that never happened is not a connection.
- `influence` is directed: `source` is the artist who was influenced, covered
  or paid tribute, and `target` is who they drew from (the arrow points at the
  influence). Example: Sonic Youth → Glenn Branca. Set `"directed": true` on
  influence reasons.
- `year`: give it whenever a source states it. Accepted forms: `"1984"`,
  `"1979-1984"`, `"1981-82"`, `"1982-"` (ongoing), `"1982-1997, 2010-"`,
  `"1990s"`, `"early 1980s"`. Leave it out rather than guess.
- `sources`: at least one `{ "label", "url" }` per reason. The page must
  actually support the claim: an article on the artist, release or event, a
  Discogs release, an interview or a reliable music publication. A homepage
  or a search result is not a source.
- `verified`: `true` when the source states the claim directly. Use `false`
  for weaker evidence, such as a credits listing with no detail. Don't add
  claims you couldn't source at all.

### Clusters

Some groups (Kraftwerk/Neu!, Suicide, Death Grips) aren't connected to the
main graph, and the validator warns about them. That's acceptable. Only
connect them with real, sourced relationships. Never add a weak link just to
join two clusters.

### `meta.suggestedPaths`

These pairs appear under "Try tracing". Both ends must exist and be connected
(the validator checks). Prefer pairs whose route is surprising but short.

### Tests that pin data

`src/__tests__/graph.test.ts` asserts specific facts (certain label releases,
band rosters). If you remove or rename one of those, the test fails. Only
update the test when the data was actually wrong.

## Code

- `src/App.tsx`: state, filters, layout of the page.
- `src/components/GraphCanvas.tsx`: the SVG graph, force and timeline layouts,
  image export.
- `src/components/Panels.tsx`: node, connection and path panels.
- `src/stats.ts`: whole-dataset statistics, shared by the Insights tab
  (`src/components/InsightsPanel.tsx`) and `npm run stats`.
- `src/graph.ts`: scoring, paths, year parsing. `src/layout.ts`: layout
  geometry. `src/types.ts`: data types, normalisation, search.
- `scripts/validate-data.mjs`: the dataset validator (plain Node, no
  dependencies).

Don't edit `dist/`; it's build output.
