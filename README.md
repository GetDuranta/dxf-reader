# dxf-reader

```bash
npm install @duranta-public/dxf-reader
```

Reads an ASCII or binary DXF drawing and returns its model space as plain shapes in world
coordinates.

```ts
import { readDxf } from "@duranta-public/dxf-reader";

const model = readDxf(new Uint8Array(await file.arrayBuffer()), 0.01);
```

`readDxf(data, maxDeviation)` returns:

- `metersPerUnit`, when the drawing states its units.
- `layers`: name, colour and whether the layer is off or frozen.
- `shapes`: points, paths, hatch areas, meshes, text and block inserts. Each has its layer, its
  colour and the entity it came from. Blocks, dimensions and extrusion directions are resolved.
  Text also has its height, its rotation in degrees from the x axis, and how it sits on its point
  (`halign`, `valign`).
- `skipped`: a count per entity type the reader cannot draw.

Curves are flattened so that no point is further than `maxDeviation` from the true curve, in drawing
units. There is no default. Pass a function to state it in metres: it gets the drawing's
`metersPerUnit`, or `undefined` when the drawing does not say.

```ts
readDxf(data, (metersPerUnit) => 0.01 / (metersPerUnit ?? 1));
```

Not read: DWG, ACIS solids, MLEADER and proxy objects. There are no size limits, so a corrupted
coordinate or a huge block array can exhaust memory.

## Tests

```bash
npm test
```

`test/conformance.test.ts` compares the reader with what ezdxf reads from 188 drawings. The
drawings are in `test/fixtures` and the ezdxf results in `test/expected`. The differences that are
on purpose are listed in the test.

`tools/regenerate.sh` rebuilds the drawings and the expected results. It needs the network and
`python3.12`. See `NOTICE.md` for where the drawings come from.
