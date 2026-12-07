# Constellations

An interactive map of how musicians, writers and filmmakers connect.

**Live:** https://marcinzelent.github.io/artist-constellations/

Artists, bands and labels are nodes. The lines between them carry one or more
reasons (band membership, collaboration, production, record label, touring,
influence and so on). More reasons, and stronger ones, draw a thicker line.
The bundled dataset has 223 nodes and 314 connections across scenes from NYC no
wave and UK industrial to Bristol trip-hop, Seattle grunge, Palm Desert stoner
rock, prog and art rock, literature and cinema.

## Features

- **Explore:** click a node to see its connections and how far away everyone
  else is. Hover over or click a line to read why two artists are linked.
- **Paths:** trace the shortest or the strongest path between two nodes,
  avoid chosen nodes, and browse alternative routes. The path is kept in the
  URL (`?from=…&to=…&mode=…&avoid=…`), so you can share it.
- **Views:** force or timeline layout. Colour nodes by kind, scene or
  distance. Filter by reason type, scene, year range, minimum link strength
  or verified reasons only.
- **Edit:** add and edit nodes, links and reasons in the browser, with
  undo/redo. Edits are saved in local storage. You're told when the upstream
  dataset has changed since you started editing.
- **Data:** load a dataset from a URL or a file. Import or export JSON or CSV
  (the CSV can be merged into the graph or replace it), or edit the raw JSON.
  Export the graph as a PNG or an SVG.

### Keyboard shortcuts

| Key | Action |
|---|---|
| `/` | Focus search |
| `?` | Toggle help |
| `Esc` | Close panel / clear selection |
| `T` | Toggle force / timeline layout |
| `+` / `-` | Zoom in / out |
| `0` or `F` | Fit to screen |
| `Ctrl+Z` / `Ctrl+Shift+Z` or `Ctrl+Y` | Undo / redo |

## Datasets

The default dataset is [`public/data/graph.json`](public/data/graph.json). To
load another one, pass its URL with `?data=<url>`, or load it from the Data
panel.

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
        { "type": "member", "text": "Founded Swans", "year": "1982–1997, 2010–", "verified": true }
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

Each push to `master` runs the tests, builds the site and deploys it to GitHub
Pages (`.github/workflows/deploy.yml`).
