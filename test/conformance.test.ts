import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";

import { describe, expect, it } from "vitest";

import { aciColor } from "../src/colors.js";
import { type DxfLayer, type DxfModel, type DxfShape, readDxf } from "../src/index.js";
import { distanceToLines, type Point } from "./geometry.js";

type ExpectedColor = { aci: number } | { rgb: number };

type Piece =
  | { line: [Point, Point] }
  | { arc: [center: Point, major: Point, minor: Point, start: number, span: number] }
  | { points: Point[] };

interface ExpectedShape {
  entity: string;
  kind: DxfShape["kind"];
  layer: string;
  color: ExpectedColor;
  at?: Point;
  text?: string;
  height?: number | null;
  rotation?: number;
  halign?: string;
  valign?: string;
  block?: string;
  points?: Point[];
  closed?: boolean;
  pieces?: Piece[];
  ends?: [Point, Point];
  loops?: number;
  faces?: Point[][];
}

interface Expected {
  maxDeviation: number;
  metersPerUnit: number | null;
  layers: { name: string; color: ExpectedColor; hidden: boolean }[];
  shapes: ExpectedShape[];
  skipped: Record<string, number>;
}

const SUITE = import.meta.dirname;
const REFERENCE_DETAIL = 50;
const RELATIVE_NOISE = 1e-9;
const AUTOMATIC_LAYERS = ["0", "Defpoints"];
const KNOWN_DIFFERENCES: Readonly<Partial<Record<string, string>>> = {
  "dxf-parser/arcs-as-splines": "no $ACADVER: ezdxf drops the spline degree",
  "dxf-parser/splines": "no $ACADVER: ezdxf drops the layer",
  "ezdxf/examples_dxf__columns_R2007": "linked MTEXT columns stay separate",
  "ezdxf/examples_dxf__mtext_columns_R2000": "linked MTEXT columns stay separate",
  "ezdxf/examples_dxf__mtext_columns_R2007": "linked MTEXT columns stay separate",
  "ezdxf/integration_tests__data__mtext_columns_R2007": "linked MTEXT columns stay separate",
  "ezdxf/integration_tests__data__mtext_framed_columns": "linked MTEXT columns stay separate",
  "ezdxf/integration_tests__data__mtext_text_frame": "the MTEXT frame polyline stays",
  "dxf/entities": "periodic splines: ezdxf leaves the knot range",
  "dxf/supported_entities": "periodic splines: ezdxf leaves the knot range",
  "dxf/lwpolyline_flip_test": "extrusion outside the entity's subclass is honoured",
  "duranta/fit_duplicates": "repeated fit points: ezdxf fails",
  "duranta/splinefit": "spline frame vertices are not drawn",
};

function color(expected: ExpectedColor): number {
  return "aci" in expected ? aciColor(expected.aci) : expected.rgb;
}

function noise(...lists: Point[][]): number {
  const largest = Math.max(1, ...lists.flatMap((list) => list.flat().map(Math.abs)));
  return RELATIVE_NOISE * largest;
}

function gap(a: Point, b: Point): number {
  return Math.hypot(a[0] - b[0], a[1] - b[1], a[2] - b[2]);
}

function samePoints(a: Point[], b: Point[]): boolean {
  const slack = noise(a, b);
  return a.length === b.length && a.every((point, i) => gap(point, b[i]) <= slack);
}

function sampled(piece: Piece, fine: number): Point[] {
  if ("line" in piece) return piece.line;
  if ("points" in piece) return piece.points;
  const [center, major, minor, start, span] = piece.arc;
  const radius = Math.max(Math.hypot(...major), Math.hypot(...minor));
  const step = 2 * Math.acos(Math.max(0, 1 - fine / radius));
  const count = Math.max(1, Math.ceil(span / step));
  return Array.from({ length: count + 1 }, (_, i) => {
    const angle = start + (span * i) / count;
    return center.map(
      (value, k) => value + major[k] * Math.cos(angle) + minor[k] * Math.sin(angle),
    );
  });
}

function curveProblem(lines: Point[][], pieces: Piece[], maxDeviation: number): string | undefined {
  const fine = maxDeviation / REFERENCE_DETAIL;
  const reference = pieces.map((piece) => sampled(piece, fine));
  if (lines.flat().length === 0 || reference.length === 0) {
    return `empty curve: ${lines.flat().length} points against ${reference.length} pieces`;
  }
  const slack = noise(...lines, ...reference);
  const offCurve = Math.max(...lines.flat().map((point) => distanceToLines(point, reference)));
  if (offCurve > 2 * fine + slack) return `vertex off the curve by ${offCurve.toPrecision(3)}`;
  const uncovered = Math.max(...reference.flat().map((point) => distanceToLines(point, lines)));
  if (uncovered > maxDeviation + fine + slack) {
    return `curve deviates by ${uncovered.toPrecision(3)}`;
  }
  return undefined;
}

function sameNumber(a: number, b: number): boolean {
  return Math.abs(a - b) <= RELATIVE_NOISE * Math.max(1, Math.abs(a), Math.abs(b));
}

function textProblem(
  actual: Extract<DxfShape, { kind: "text" }>,
  expected: ExpectedShape,
): string | undefined {
  if (actual.text !== expected.text) return `text: ${actual.text}`;
  const height = expected.height === null || sameNumber(actual.height, expected.height ?? NaN);
  if (!height) return `height: ${actual.height}`;
  const turn = ((((actual.rotation - (expected.rotation ?? NaN)) % 360) + 540) % 360) - 180;
  if (!sameNumber(turn, 0)) return `rotation: ${actual.rotation}`;
  const align = [actual.halign, actual.valign].join();
  return align === [expected.halign, expected.valign].join() ? undefined : `align: ${align}`;
}

function ring(loop: Point[]): Point[] {
  return [...loop, loop[0]];
}

function pathProblem(
  actual: Extract<DxfShape, { kind: "path" }>,
  expected: ExpectedShape,
  maxDeviation: number,
): string | undefined {
  if (actual.closed !== expected.closed) return `closed: ${actual.closed}`;
  if (expected.points) {
    if (samePoints(actual.points, expected.points)) return undefined;
    return `points differ: ${actual.points.length} against ${expected.points.length}`;
  }
  const line = actual.closed ? ring(actual.points) : actual.points;
  const problem = curveProblem([line], expected.pieces ?? [], maxDeviation);
  const ends = [actual.points[0], actual.points[actual.points.length - 1]];
  const sameEnds =
    !expected.ends || samePoints(ends, expected.ends) || samePoints(ends.reverse(), expected.ends);
  return problem ?? (sameEnds ? undefined : "end points differ");
}

function meshProblem(
  actual: Extract<DxfShape, { kind: "mesh" }>,
  expected: Point[][],
): string | undefined {
  const faces = actual.faces.map((face) => face.map((index) => actual.vertices[index]));
  if (faces.length !== expected.length) return `faces: ${faces.length} against ${expected.length}`;
  const different = faces.findIndex((face, i) => !samePoints(face, expected[i]));
  return different < 0 ? undefined : `face ${different} differs`;
}

function shapeProblem(
  actual: DxfShape,
  expected: ExpectedShape,
  maxDeviation: number,
): string | undefined {
  const style = [expected.entity, expected.kind, expected.layer, color(expected.color)];
  const found = [actual.entity, actual.kind, actual.layer, actual.color];
  if (found.join() !== style.join()) return `${found.join()} against ${style.join()}`;
  if (actual.kind === "path") return pathProblem(actual, expected, maxDeviation);
  if (actual.kind === "mesh") return meshProblem(actual, expected.faces ?? []);
  if (actual.kind === "area") {
    if (actual.loops.length !== expected.loops) return `loops: ${actual.loops.length}`;
    return curveProblem(actual.loops.map(ring), expected.pieces ?? [], maxDeviation);
  }
  if (!samePoints([actual.at], [expected.at ?? []])) return `at: ${actual.at.join()}`;
  if (actual.kind === "text") return textProblem(actual, expected);
  if (actual.kind === "insert" && actual.block !== expected.block) return `block: ${actual.block}`;
  return undefined;
}

function layerProblems(actual: DxfLayer[], expected: Expected["layers"]): string[] {
  const wanted = expected.map((layer) => ({ ...layer, color: color(layer.color) }));
  const wrong = wanted.filter((layer) => {
    const mine = actual.find((found) => found.name === layer.name);
    if (!mine) return !AUTOMATIC_LAYERS.includes(layer.name);
    return JSON.stringify(mine) !== JSON.stringify(layer);
  });
  const extra = actual.filter((mine) => !wanted.some((layer) => layer.name === mine.name));
  return [...wrong, ...extra].map((layer) => `layer ${layer.name}`);
}

function problems(actual: DxfModel, expected: Expected): string[] {
  const units =
    actual.metersPerUnit === undefined || expected.metersPerUnit === null
      ? actual.metersPerUnit === undefined && expected.metersPerUnit === null
      : Math.abs(actual.metersPerUnit / expected.metersPerUnit - 1) <= RELATIVE_NOISE;
  const skipped = JSON.stringify(actual.skipped) === JSON.stringify(expected.skipped);
  const counted = actual.shapes.length === expected.shapes.length;
  const shapes = expected.shapes.slice(0, actual.shapes.length).flatMap((shape, i) => {
    const problem = shapeProblem(actual.shapes[i], shape, expected.maxDeviation);
    return problem ? [`shape ${i} ${shape.entity}: ${problem}`] : [];
  });
  return [
    ...layerProblems(actual.layers, expected.layers),
    ...(units ? [] : [`metersPerUnit: ${actual.metersPerUnit}`]),
    ...(skipped ? [] : [`skipped: ${JSON.stringify(actual.skipped)}`]),
    ...(counted ? [] : [`shapes: ${actual.shapes.length} against ${expected.shapes.length}`]),
    ...shapes,
  ];
}

describe.each(readdirSync(join(SUITE, "expected")))(
  "readDxf against ezdxf on %s files",
  (source) => {
    const names = readdirSync(join(SUITE, "expected", source)).map((file) =>
      file.replace(/\.json$/, ""),
    );

    it.each(names)("%s", (name) => {
      const expected: Expected = JSON.parse(
        readFileSync(join(SUITE, "expected", source, `${name}.json`), "utf8"),
      );
      const data = new Uint8Array(readFileSync(join(SUITE, "fixtures", source, `${name}.dxf`)));
      const found = problems(readDxf(data, expected.maxDeviation), expected);
      if (KNOWN_DIFFERENCES[`${source}/${name}`]) expect(found).not.toEqual([]);
      else expect(found).toEqual([]);
    });
  },
);
