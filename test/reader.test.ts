import { describe, expect, it } from "vitest";

import { type DxfPoint, type DxfShape, readDxf } from "../src/index.js";
import { distanceToLines } from "./geometry.js";

const MAX_DEVIATION = 0.01;
const ENTITIES = ["0", "SECTION", "2", "ENTITIES"];
const END = ["0", "ENDSEC", "0", "EOF"];

type Tags = (string | number)[];

function read(...records: Tags[]) {
  return readDxf(new TextEncoder().encode(records.flat().join("\n")), MAX_DEVIATION);
}

function pathPoints(shape: DxfShape): DxfPoint[] {
  if (shape.kind !== "path") throw new Error(`${shape.entity} is not a path`);
  return shape.points;
}

function texts(shapes: DxfShape[]): string[] {
  return shapes.flatMap((shape) => (shape.kind === "text" ? [shape.text] : []));
}

function radii(points: DxfPoint[], [cx, cy]: DxfPoint, scaleX = 1, scaleY = 1): number[] {
  return points.map(([x, y]) => Math.hypot((x - cx) / scaleX, (y - cy) / scaleY));
}

function chordMiddles(points: DxfPoint[]): DxfPoint[] {
  return points.map(([x, y], i) => {
    const [nextX, nextY] = points[(i + 1) % points.length];
    return [(x + nextX) / 2, (y + nextY) / 2];
  });
}

describe("readDxf", () => {
  it("reads units, layers and what it cannot draw", () => {
    const model = read(
      ["0", "SECTION", "2", "HEADER", "9", "$INSUNITS", "70", 2, "0", "ENDSEC"],
      ["0", "SECTION", "2", "TABLES", "0", "TABLE", "2", "LAYER"],
      ["0", "LAYER", "2", "OFF", "70", 0, "62", -3],
      ["0", "LAYER", "2", "TRUE", "70", 1, "62", 5, "420", 0x123456],
      ["0", "ENDTAB", "0", "ENDSEC"],
      ENTITIES,
      ["0", "3DSOLID", "8", "OFF"],
      ["0", "INSERT", "8", "OFF", "2", "MISSING"],
      ["0", "POINT", "8", "OFF", "10", 1, "20", 2, "30", 3],
      ["0", "POINT", "8", "TRUE", "62", 1, "60", 1, "10", 0, "20", 0],
      ["0", "POINT", "8", "TRUE", "67", 1, "10", 0, "20", 0],
      END,
    );
    expect(model.metersPerUnit).toBe(0.3048);
    expect(model.layers).toEqual([
      { name: "OFF", color: 0x00ff00, hidden: true },
      { name: "TRUE", color: 0x123456, hidden: true },
    ]);
    expect(model.shapes).toEqual([
      { entity: "POINT", layer: "OFF", color: 0x00ff00, kind: "point", at: [1, 2, 3] },
    ]);
    expect(model.skipped).toEqual({ "3DSOLID": 1, INSERT: 1 });
  });

  it("expands a scaled and rotated block, with the insert's layer and colour", () => {
    const { shapes } = read(
      ["0", "SECTION", "2", "BLOCKS", "0", "BLOCK", "2", "PART", "10", 1, "20", 0],
      ["0", "CIRCLE", "8", "0", "62", 0, "10", 1, "20", 0, "40", 1],
      ["0", "LWPOLYLINE", "8", "FIXED", "62", 2, "90", 2, "70", 1, "10", 0, "20", 0, "42", 1],
      ["10", 2, "20", 0, "42", 1],
      ["0", "ENDBLK", "0", "ENDSEC"],
      ENTITIES,
      ["0", "INSERT", "8", "TREES", "62", 1, "2", "PART", "10", 10, "20", 20],
      ["41", 2, "42", 3, "50", 90],
      END,
    );
    expect(shapes.map(({ entity, kind, layer, color }) => [entity, kind, layer, color])).toEqual([
      ["INSERT", "insert", "TREES", 0xff0000],
      ["CIRCLE", "path", "TREES", 0xff0000],
      ["LWPOLYLINE", "path", "FIXED", 0xffff00],
    ]);
    expect(shapes[0]).toMatchObject({ block: "PART", at: [10, 20, 0] });
    for (const shape of shapes.slice(1)) {
      const points = pathPoints(shape);
      const onCurve = radii(points, [10, 20], 3, 2);
      const middles = radii(chordMiddles(points), [10, 20], 3, 2);
      expect(Math.max(...onCurve.map((radius) => Math.abs(radius - 1)))).toBeLessThan(1e-9);
      expect((1 - Math.min(...middles)) * 3).toBeLessThanOrEqual(MAX_DEVIATION);
      expect(points.length).toBeLessThan(100);
    }
  });

  it("treats block names and attributes the way CAD does", () => {
    const { shapes, skipped } = read(
      ["0", "SECTION", "2", "BLOCKS", "0", "BLOCK", "2", "Sign", "10", 0, "20", 0],
      ["0", "ATTDEF", "10", 1, "20", 2, "40", 1, "1", "fixed", "3", "ask", "2", "KIND", "70", 2],
      ["0", "ATTDEF", "10", 1, "20", 3, "40", 1, "1", "unset", "3", "ask", "2", "NAME", "70", 0],
      ["0", "ENDBLK", "0", "ENDSEC"],
      ENTITIES,
      ["0", "INSERT", "66", 1, "2", "SIGN", "10", 10, "20", 0],
      ["0", "ATTRIB", "10", 11, "20", 3, "40", 1, "1", "shown", "2", "NAME", "70", 0],
      ["0", "ATTRIB", "10", 11, "20", 4, "40", 1, "1", "hidden", "2", "CODE", "70", 1],
      ["0", "SEQEND"],
      END,
    );
    expect(skipped).toEqual({});
    expect(shapes).toMatchObject([
      { kind: "insert", block: "Sign", at: [10, 0, 0] },
      { kind: "text", text: "fixed", at: [11, 2, 0] },
      { kind: "text", text: "shown", at: [11, 3, 0] },
    ]);
  });

  it("takes the allowed deviation in metres when given a function", () => {
    const millimetres: Tags[] = [
      ["0", "SECTION", "2", "HEADER", "9", "$INSUNITS", "70", 4, "0", "ENDSEC"],
      ENTITIES,
      ["0", "CIRCLE", "10", 0, "20", 0, "40", 1000],
      END,
    ];
    const data = new TextEncoder().encode(millimetres.flat().join("\n"));
    const inMetres = readDxf(data, (metersPerUnit) => 0.01 / (metersPerUnit ?? 1));
    expect(inMetres.metersPerUnit).toBe(0.001);
    expect(pathPoints(inMetres.shapes[0])).toEqual(pathPoints(readDxf(data, 10).shapes[0]));
    expect(pathPoints(inMetres.shapes[0])).not.toEqual(pathPoints(readDxf(data, 0.01).shapes[0]));
  });

  it("follows the extrusion direction", () => {
    const { shapes } = read(
      ENTITIES,
      ["0", "ARC", "10", 5, "20", 0, "40", 1, "50", 0, "51", 90, "210", 0, "220", 0, "230", -1],
      END,
    );
    const points = pathPoints(shapes[0]);
    expect(points[0]).toEqual([-6, 0, 0]);
    expect(points.at(-1)?.map((value) => Math.round(value * 1e9) / 1e9)).toEqual([-5, 1, 0]);
    expect(Math.max(...radii(points, [-5, 0]).map((radius) => Math.abs(radius - 1)))).toBeLessThan(
      1e-9,
    );
  });

  it("flattens splines from control points and from fit points", () => {
    const control = [
      [0, 0, 0],
      [10, 30, 0],
      [30, 30, 0],
      [40, 0, 0],
    ];
    const fit = [
      [0, 50, 0],
      [10, 70, 0],
      [25, 45, 0],
      [40, 60, 0],
    ];
    const { shapes } = read(
      ENTITIES,
      ["0", "SPLINE", "70", 8, "71", 3, "40", 0, "40", 0, "40", 0, "40", 0, "40", 1, "40", 1],
      ["40", 1, "40", 1, ...control.flatMap(([x, y]) => ["10", x, "20", y, "30", 0])],
      ["0", "SPLINE", "70", 8, "71", 3, ...fit.flatMap(([x, y]) => ["11", x, "21", y, "31", 0])],
      END,
    );
    const bezier = Array.from({ length: 2001 }, (_, i) => {
      const t = i / 2000;
      const weights = [(1 - t) ** 3, 3 * t * (1 - t) ** 2, 3 * t * t * (1 - t), t ** 3];
      return [0, 1, 2].map((axis) => weights.reduce((sum, w, k) => sum + w * control[k][axis], 0));
    });
    const [fromControl, fromFit] = shapes.map(pathPoints);
    const offCurve = fromControl.map((point) => distanceToLines(point, [bezier]));
    const uncovered = bezier.map((point) => distanceToLines(point, [fromControl]));
    expect(Math.max(...offCurve)).toBeLessThan(1e-4);
    expect(Math.max(...uncovered)).toBeLessThanOrEqual(MAX_DEVIATION);
    for (const point of fit) {
      expect(distanceToLines(point, [fromFit])).toBeLessThanOrEqual(MAX_DEVIATION);
    }
  });

  it("uses a single end tangent of a fit-point spline", () => {
    const fit = [
      "11",
      0,
      "21",
      0,
      "31",
      0,
      "11",
      10,
      "21",
      10,
      "31",
      0,
      "11",
      20,
      "21",
      0,
      "31",
      0,
    ];
    const { shapes } = read(
      ENTITIES,
      ["0", "SPLINE", "70", 8, "71", 3, ...fit],
      ["0", "SPLINE", "70", 8, "71", 3, "12", 1, "22", 0, "32", 0, ...fit],
      END,
    );
    const [relaxed, pulled] = shapes.map((shape) => pathPoints(shape)[1]);
    expect(relaxed[1] / relaxed[0]).toBeGreaterThan(1);
    expect(pulled[1] / pulled[0]).toBeLessThan(0.1);
  });

  it("does not take a helix's turn height for the knot tolerance", () => {
    const knots = [0, 0, 0, 0, 0.33333, 1, 1, 1, 1].flatMap((knot) => ["40", knot]);
    const control = [0, 10, 30, 40, 60].flatMap((x, i) => ["10", x, "20", i * i, "30", 0]);
    const helix = ["100", "AcDbHelix", "10", 0, "20", 0, "30", 0, "40", 1, "41", 3, "42", 0.01];
    const { shapes } = read(
      ENTITIES,
      ["0", "SPLINE", "70", 8, "71", 3, ...knots, ...control],
      ["0", "HELIX", "70", 8, "71", 3, ...knots, ...control, ...helix],
      END,
    );
    expect(pathPoints(shapes[1])).toEqual(pathPoints(shapes[0]));
    expect(pathPoints(shapes[0]).length).toBeGreaterThan(4);
  });

  it("joins hatch edges into loops", () => {
    const { shapes } = read(
      ENTITIES,
      ["0", "HATCH", "10", 0, "20", 0, "30", 0, "91", 2, "92", 1, "93", 2],
      ["72", 2, "10", 5, "20", 5, "40", 2, "50", 0, "51", 180, "73", 1],
      ["72", 2, "10", 5, "20", 5, "40", 2, "50", 0, "51", 180, "73", 0, "97", 0],
      ["92", 2, "72", 0, "73", 1, "93", 3, "10", 0, "20", 0, "10", 4, "20", 0, "10", 4, "20", 3],
      ["97", 0, "75", 0, "76", 1, "98", 0],
      END,
    );
    const [hatch] = shapes;
    if (hatch.kind !== "area") throw new Error("not an area");
    expect(hatch.loops).toHaveLength(2);
    expect(
      Math.max(...radii(hatch.loops[0], [5, 5]).map((radius) => Math.abs(radius - 2))),
    ).toBeLessThan(1e-9);
    expect(hatch.loops[1]).toEqual([
      [0, 0, 0],
      [4, 0, 0],
      [4, 3, 0],
    ]);
  });

  it("builds meshes from faces and polyface vertices", () => {
    const { shapes } = read(
      ENTITIES,
      ["0", "3DFACE", "10", 0, "20", 0, "30", 0, "11", 1, "21", 0, "31", 0, "12", 1, "22", 1],
      ["32", 2, "13", 1, "23", 1, "33", 2],
      ["0", "POLYLINE", "66", 1, "70", 64, "71", 3, "72", 1],
      ["0", "VERTEX", "10", 0, "20", 0, "30", 0, "70", 192],
      ["0", "VERTEX", "10", 2, "20", 0, "30", 0, "70", 192],
      ["0", "VERTEX", "10", 2, "20", 2, "30", 1, "70", 192],
      ["0", "VERTEX", "10", 0, "20", 0, "30", 0, "70", 128, "71", 1, "72", -2, "73", 3],
      ["0", "SEQEND"],
      ["0", "POLYLINE", "66", 1, "70", 17, "71", 3, "72", 2],
      ...[0, 1, 2].flatMap((m) => [0, 1].map((n) => ["0", "VERTEX", "10", m, "20", n, "30", 0])),
      ["0", "SEQEND"],
      END,
    );
    expect(shapes).toMatchObject([
      {
        kind: "mesh",
        vertices: [
          [0, 0, 0],
          [1, 0, 0],
          [1, 1, 2],
        ],
        faces: [[0, 1, 2]],
      },
      {
        kind: "mesh",
        vertices: [
          [0, 0, 0],
          [2, 0, 0],
          [2, 2, 1],
        ],
        faces: [[0, 1, 2]],
      },
      {
        kind: "mesh",
        faces: [
          [0, 1, 3, 2],
          [2, 3, 5, 4],
          [4, 5, 1, 0],
        ],
      },
    ]);
  });

  it("gives text its height, angle and alignment in the drawing's frame", () => {
    const label: Tags = ["0", "TEXT", "10", 0, "20", 0, "11", 1, "21", 0, "40", 2, "50", 30];
    const { shapes } = read(
      ["0", "SECTION", "2", "BLOCKS", "0", "BLOCK", "2", "TAG", "10", 0, "20", 0],
      [...label, "72", 1, "73", 2, "1", "inserted"],
      ["0", "ENDBLK", "0", "ENDSEC"],
      ENTITIES,
      [...label, "72", 1, "73", 2, "1", "centred"],
      ["0", "INSERT", "2", "TAG", "10", 10, "20", 0, "41", 3, "42", 3, "50", 90],
      [...label, "72", 4, "1", "middle"],
      [...label, "72", 5, "1", "fit"],
      ["0", "MTEXT", "10", 2, "20", 3, "40", 2, "50", 45, "71", 9, "1", "note"],
      ["0", "MTEXT", "10", 2, "20", 3, "11", 0, "21", 4, "40", 2, "71", 4, "1", "up"],
      END,
    );
    const near = (value: number) => expect.closeTo(value, 9);
    expect(shapes.filter((shape) => shape.kind === "text")).toMatchObject([
      { text: "centred", at: [1, 0, 0], height: 2, rotation: near(30), halign: "center" },
      { text: "inserted", at: [near(10), near(3), 0], height: near(6), rotation: near(120) },
      { text: "middle", at: [1, 0, 0], height: 2, halign: "center", valign: "middle" },
      { text: "fit", at: [0, 0, 0], height: 2, halign: "left", valign: "baseline" },
      { text: "note", at: [2, 3, 0], height: 2, rotation: near(45), valign: "bottom" },
      { text: "up", height: 2, rotation: 90, halign: "left", valign: "middle" },
    ]);
  });

  it("decodes text the way ezdxf does", () => {
    const single = (text: string): Tags => ["0", "TEXT", "10", 0, "20", 0, "40", 1, "1", text];
    const multi = (text: string): Tags => ["0", "MTEXT", "10", 0, "20", 0, "40", 1, "1", text];
    const { shapes } = read(
      ENTITIES,
      single("45%%d %%c10 %%p0.5 100%%%"),
      single("%%uunder%%u %%kstruck"),
      single("tab^Ihere ^ ^"),
      single("odd %%x %"),
      single("\\U+00C4rger"),
      multi("line1\\Pline2"),
      multi("{\\fArial|b0|i1;italic} {\\H2.5x;big} {\\C3;green}"),
      multi("\\S1/2; and \\S3#4;"),
      multi("\\\\ \\{ \\} a\\~b"),
      multi("\\LUnder\\l \\OOver\\o"),
      multi("\\pi-3,l4;para"),
      multi("open \\fArial"),
      ["0", "MTEXT", "10", 0, "20", 0, "40", 1, "3", "first ", "3", "second ", "1", "last"],
      END,
    );
    expect(texts(shapes)).toEqual([
      "45° Ø10 ±0.5 100%",
      "under struck",
      "tab\there ",
      "odd %%x %",
      "Ärger",
      "line1\nline2",
      "italic big green",
      "1/2 and 3#4",
      "\\ { } a b",
      "Under Over",
      "para",
      "open \\fArial",
      "first second last",
    ]);
  });

  it("reads binary DXF", () => {
    const text = (code: number, value: string) => [code, 0, ...new TextEncoder().encode(value), 0];
    const double = (code: number, value: number) => [
      code,
      0,
      ...new Uint8Array(new Float64Array([value]).buffer),
    ];
    const data = new Uint8Array([
      ...new TextEncoder().encode("AutoCAD Binary DXF\r\n\x1a\0"),
      ...text(0, "SECTION"),
      ...text(2, "ENTITIES"),
      ...text(0, "LINE"),
      ...text(8, "WALLS"),
      62,
      0,
      3,
      0,
      ...double(10, 1.5),
      ...double(20, 2),
      ...double(11, -3),
      ...double(21, 4.25),
      ...text(0, "ENDSEC"),
      ...text(0, "EOF"),
    ]);
    expect(readDxf(data, MAX_DEVIATION).shapes).toEqual([
      {
        entity: "LINE",
        layer: "WALLS",
        color: 0x00ff00,
        kind: "path",
        points: [
          [1.5, 2, 0],
          [-3, 4.25, 0],
        ],
        closed: false,
      },
    ]);
  });

  it("rejects a damaged file", () => {
    expect(() => read(["0", "SECTION", "2", "ENTITIES", "0", "LINE", "10", "abc"])).toThrow(
      'Invalid DXF value "abc" for group code 10',
    );
  });
});
