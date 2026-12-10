# Artist Constellations

An interactive map of how musicians, writers and filmmakers connect.

**Live:** https://marcinzelent.github.io/artist-constellations/

Artists, bands and labels are nodes. The lines between them carry one or more
reasons (band membership, collaboration, production, record label, touring,
influence and so on). More reasons, and stronger ones, draw a thicker line.
The bundled dataset has 960 nodes and 1,387 connections across scenes from NYC no
wave and UK industrial to riot grrrl and Olympia, Sheffield synth-pop, Bristol
trip-hop, Seattle grunge, Palm Desert stoner rock, prog and art rock, the 2000s
New York revival, literature and cinema.

## Features

- **Explore:** click a node to see its connections and how far away everyone
  else is. Hover over or click a line to read why two artists are linked.
- **Paths:** trace the shortest or the strongest path between two nodes,
  avoid chosen nodes, and browse alternative routes. The path is kept in the
  URL (`?from=…&to=…&mode=…&avoid=…`), so you can share it.
- **Rosters:** band members with no other connections are folded into their
  band, shown as a `+N` badge. Click the badge to unfold them; searching for a
  member or tracing a path to one shows it automatically. Turn folding off
  under Filters.
- **Views:** force or timeline layout. Colour nodes by kind, scene or
  distance. Filter by reason type, scene, year range, minimum link strength
  or verified reasons only.
- **Export:** save the current view as a PNG or an SVG.

### Keyboard shortcuts

| Key | Action |
|---|---|
| `/` | Focus search |
| `?` | Toggle help |
| `Esc` | Close panel / clear selection |
| `T` | Toggle force / timeline layout |
| `+` / `-` | Zoom in / out |
| `0` or `F` | Fit to screen |

## Datasets

The default dataset is [`public/data/graph.json`](public/data/graph.json). The
app is read-only: change the data by editing that file. To view another
dataset, pass its URL with `?data=<url>`.
[`AGENTS.md`](AGENTS.md) has the conventions for editing it.

The format is described by [`public/data/schema.json`](public/data/schema.json).
Only `nodes` and `links` are required:

```json
{
  "nodes": [
    { "id": "gira", "name": "Michael Gira", "kind": "person", "scene": "nyc-nowave" },
    { "id": "swans", "name": "Swans", "kind": "band", "scene": "nyc-nowave" }
  ],
  "links": [
    {
      "source": "gira",
      "target": "swans",
      "reasons": [
        { "type": "member", "text": "Founded Swans", "year": "1982-1997, 2010-", "verified": true }
      ]
    }
  ]
}
```

These are optional:

- `meta`: the title, subtitle, description and suggested paths.
- `nodeKinds`, `scenes` and `reasonTypes`: labels and colours, plus a weight
  for each reason type.

When a kind, scene or reason type is missing from them, it gets a default
label and colour. Each reason can also list `sources` (`{ label, url }`).

### Validating the data

```sh
npm run validate                         # checks public/data/graph.json
node scripts/validate-data.mjs other.json --verbose
```

The app quietly drops or merges broken entries, so check the dataset after
every change. These are errors and fail CI:

- duplicate node, link or reason IDs
- links to missing nodes, self-links, and a second link for the same pair
  (add a reason to the existing link instead)
- unknown kinds, scenes, reason types or fields
- nodes with no connections
- reasons without `verified`, a source, or a valid `year`
- suggested paths with no route between their ends

Warnings are reported but don't fail: clusters cut off from the main graph,
reasons without a year, nodes sharing a name or alias, and thin or unused
scenes.

## Development

Requires Node 22+.

```sh
npm ci
npm run dev        # dev server
npx vitest run     # tests
npm run build      # single-file build in dist/
```

The build inlines everything into a single `dist/index.html`
(`vite-plugin-singlefile`).

## Deployment

Each push to `master` validates the data, runs the tests, builds the site and
deploys it to GitHub Pages (`.github/workflows/deploy.yml`). Pull requests run
the same checks without deploying (`.github/workflows/check.yml`).
