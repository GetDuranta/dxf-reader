export type Vec3 = [number, number, number];

export interface Frame {
  x: Vec3;
  y: Vec3;
  z: Vec3;
  origin: Vec3;
}

export interface Arc {
  center: Vec3;
  major: Vec3;
  minor: Vec3;
  start: number;
  sweep: number;
}

export interface Spline {
  degree: number;
  knots: number[];
  points: Vec3[];
  weights: number[];
}

export const WORLD: Frame = { x: [1, 0, 0], y: [0, 1, 0], z: [0, 0, 1], origin: [0, 0, 0] };

const OCS_WORLD_AXIS_LIMIT = 1 / 64;
const SPLINE_SPAN_SEGMENTS = 4;
const SPAN_END_RELATIVE = 1e-5;
const SPAN_END_ABSOLUTE = 1e-8;
const NEAR_RELATIVE = 1e-9;
const NEAR_ABSOLUTE = 1e-12;

export function add(a: Vec3, b: Vec3): Vec3 {
  return [a[0] + b[0], a[1] + b[1], a[2] + b[2]];
}

export function subtract(a: Vec3, b: Vec3): Vec3 {
  return [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
}

export function scale(a: Vec3, factor: number): Vec3 {
  return [a[0] * factor, a[1] * factor, a[2] * factor];
}

function dot(a: Vec3, b: Vec3): number {
  return a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
}

export function cross(a: Vec3, b: Vec3): Vec3 {
  return [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
}

export function magnitude(a: Vec3): number {
  return Math.hypot(a[0], a[1], a[2]);
}

export function normalize(a: Vec3): Vec3 {
  return scale(a, 1 / magnitude(a));
}

export function close(a: number, b: number, absolute = 0): boolean {
  return Math.abs(a - b) <= Math.max(NEAR_RELATIVE * Math.max(Math.abs(a), Math.abs(b)), absolute);
}

export function near(a: Vec3, b: Vec3): boolean {
  return a.every((value, i) => close(value, b[i], NEAR_ABSOLUTE));
}

export function direction(frame: Frame, [x, y, z]: Vec3): Vec3 {
  return add(add(scale(frame.x, x), scale(frame.y, y)), scale(frame.z, z));
}

export function place(frame: Frame, point: Vec3): Vec3 {
  return add(frame.origin, direction(frame, point));
}

export function compose(outer: Frame, inner: Frame): Frame {
  return {
    x: direction(outer, inner.x),
    y: direction(outer, inner.y),
    z: direction(outer, inner.z),
    origin: place(outer, inner.origin),
  };
}

export function objectFrame(extrusion: Vec3): Frame {
  const z = normalize(extrusion);
  const nearWorldZ = Math.abs(z[0]) < OCS_WORLD_AXIS_LIMIT && Math.abs(z[1]) < OCS_WORLD_AXIS_LIMIT;
  const x = normalize(cross(nearWorldZ ? [0, 1, 0] : [0, 0, 1], z));
  return { x, y: normalize(cross(z, x)), z, origin: [0, 0, 0] };
}

export function rotated(frame: Frame, angle: number): Frame {
  const cos = Math.cos(angle);
  const sin = Math.sin(angle);
  return {
    ...frame,
    x: add(scale(frame.x, cos), scale(frame.y, sin)),
    y: subtract(scale(frame.y, cos), scale(frame.x, sin)),
  };
}

export function circleArc(
  frame: Frame,
  center: Vec3,
  radius: number,
  start: number,
  sweep: number,
): Arc {
  return {
    center: place(frame, center),
    major: scale(frame.x, radius),
    minor: scale(frame.y, radius),
    start,
    sweep,
  };
}

export function bulgeArc(frame: Frame, from: Vec3, to: Vec3, bulge: number): Arc {
  const chord = subtract(to, from);
  const offset = (1 - bulge * bulge) / (4 * bulge);
  const center: Vec3 = [
    (from[0] + to[0]) / 2 - chord[1] * offset,
    (from[1] + to[1]) / 2 + chord[0] * offset,
    from[2],
  ];
  const radius = Math.hypot(from[0] - center[0], from[1] - center[1]);
  const start = Math.atan2(from[1] - center[1], from[0] - center[0]);
  return circleArc(frame, center, radius, start, 4 * Math.atan(bulge));
}

function arcPoint({ center, major, minor }: Arc, angle: number): Vec3 {
  return add(center, add(scale(major, Math.cos(angle)), scale(minor, Math.sin(angle))));
}

function arcSegments({ major, minor, sweep }: Arc, maxDeviation: number): number {
  const a = dot(major, major);
  const b = dot(minor, minor);
  const radius = Math.sqrt((a + b + Math.hypot(a - b, 2 * dot(major, minor))) / 2);
  const radicand = maxDeviation * (2 * radius - maxDeviation);
  if (!(radius > 0 && maxDeviation > 0 && radicand >= 0)) return 1;
  const step = 2 * Math.atan2(Math.sqrt(radicand), radius - maxDeviation);
  return Math.max(1, Math.ceil(Math.abs(sweep) / step));
}

export function arcPoints(arc: Arc, maxDeviation: number): Vec3[] {
  const segments = arcSegments(arc, maxDeviation);
  return Array.from({ length: segments + 1 }, (_, i) =>
    arcPoint(arc, arc.start + (arc.sweep * i) / segments),
  );
}

function knotSpan({ degree, knots, points }: Spline, t: number): number {
  let low = degree;
  let high = points.length;
  while (high - low > 1) {
    const middle = (low + high) >> 1;
    if (knots[middle] <= t) low = middle;
    else high = middle;
  }
  return low;
}

function basis({ degree, knots, weights }: Spline, span: number, t: number): number[] {
  const values = [1];
  const left = [0];
  const right = [0];
  for (let j = 1; j <= degree; j++) {
    left[j] = t - knots[span + 1 - j];
    right[j] = knots[span + j] - t;
    let saved = 0;
    for (let r = 0; r < j; r++) {
      const ratio = values[r] / (right[r + 1] + left[j - r]);
      values[r] = saved + right[r + 1] * ratio;
      saved = left[j - r] * ratio;
    }
    values[j] = saved;
  }
  if (weights.length === 0) return values;
  const weighted = values.map((value, i) => value * weights[span - degree + i]);
  const total = weighted.reduce((sum, value) => sum + value, 0);
  return total === 0 ? values : weighted.map((value) => value / total);
}

function splinePoint(spline: Spline, t: number): Vec3 {
  const span = knotSpan(spline, t);
  return basis(spline, span, t).reduce<Vec3>(
    (sum, value, i) => add(sum, scale(spline.points[span - spline.degree + i], value)),
    [0, 0, 0],
  );
}

function chordDistance(point: Vec3, from: Vec3, to: Vec3): number {
  const chord = subtract(to, from);
  const length = magnitude(chord);
  return length === 0 ? 0 : magnitude(cross(chord, subtract(point, from))) / length;
}

export function splinePoints(spline: Spline, maxDeviation: number): Vec3[] {
  const { degree, knots, points } = spline;
  const breaks = [...new Set(knots.slice(degree, points.length + 1))];
  const result = [splinePoint(spline, breaks[0])];
  const refine = (from: Vec3, to: Vec3, fromT: number, toT: number) => {
    const middleT = (fromT + toT) / 2;
    const middle = splinePoint(spline, middleT);
    if (
      !(chordDistance(middle, from, to) >= maxDeviation) ||
      middleT === fromT ||
      middleT === toT
    ) {
      result.push(to);
      return;
    }
    refine(from, middle, fromT, middleT);
    refine(middle, to, middleT, toT);
  };
  for (let i = 1; i < breaks.length; i++) {
    const end = breaks[i];
    const step = (end - breaks[i - 1]) / SPLINE_SPAN_SEGMENTS;
    const endSlack = SPAN_END_ABSOLUTE + SPAN_END_RELATIVE * Math.abs(end);
    let fromT = breaks[i - 1];
    while (fromT < end) {
      const toT = Math.abs(fromT + step - end) <= endSlack ? end : fromT + step;
      refine(result[result.length - 1], splinePoint(spline, toT), fromT, toT);
      fromT = toT;
    }
  }
  return result;
}

export function openUniformKnots(count: number, degree: number): number[] {
  const last = count - degree;
  return Array.from({ length: count + degree + 1 }, (_, i) =>
    Math.min(Math.max(i - degree, 0), last),
  );
}

function solveBanded(rows: number[][], values: Vec3[]): Vec3[] {
  for (let i = 1; i < rows.length; i++) {
    const factor = rows[i][0] / rows[i - 1][1];
    rows[i][1] -= factor * rows[i - 1][2];
    rows[i][2] -= factor * rows[i - 1][3];
    values[i] = subtract(values[i], scale(values[i - 1], factor));
  }
  for (let i = rows.length - 1; i >= 0; i--) {
    const [, diagonal, next, afterNext] = rows[i];
    const known = add(
      scale(values[i + 1] ?? WORLD.origin, next),
      scale(values[i + 2] ?? WORLD.origin, afterNext),
    );
    values[i] = scale(subtract(values[i], known), 1 / diagonal);
  }
  return values;
}

export function fitSpline(
  through: Vec3[],
  startTangent: Vec3 | undefined,
  endTangent: Vec3 | undefined,
): Spline | undefined {
  const degree = 3;
  const fit = through.filter((point, i) => i === 0 || !near(point, through[i - 1]));
  if (fit.length < 2) return undefined;
  const lengths = fit.slice(1).map((point, i) => magnitude(subtract(point, fit[i])));
  const total = lengths.reduce((sum, length) => sum + length, 0);
  let travelled = 0;
  const params = [0, ...lengths.map((length) => (travelled += length) / total)];
  params[params.length - 1] = 1;
  const count = fit.length + 2;
  const knots = [0, 0, 0, 0, ...params.slice(1, -1), 1, 1, 1, 1];
  const shape: Spline = { degree, knots, points: Array<Vec3>(count), weights: [] };
  const rows = params.map((t, i) => {
    const span = knotSpan(shape, t);
    const row = basis(shape, span, t);
    if (i === 0) return [0, ...row];
    return i === fit.length - 1 ? [0, row[degree], 0, 0] : row;
  });
  const [first, second] = [knots[degree + 1], knots[degree + 2]];
  const [last, beforeLast] = [1 - knots[count - 1], 1 - knots[count - 2]];
  const curvature = degree * (degree - 1);
  const relaxedStart = [
    curvature / first / first,
    (-curvature * (first + second)) / (first * first * second),
    curvature / first / second,
    0,
  ];
  const relaxedEnd = [
    curvature / last / beforeLast,
    (-curvature * (last + beforeLast)) / (last * last * beforeLast),
    curvature / last / last,
    0,
  ];
  const pull = (tangent: Vec3 | undefined, span: number): Vec3 =>
    tangent ? scale(normalize(tangent), (total * span) / degree) : [0, 0, 0];
  const values = [...fit];
  rows.splice(1, 0, startTangent ? [-1, 1, 0, 0] : relaxedStart);
  rows.splice(-1, 0, endTangent ? [0, -1, 1, 0] : relaxedEnd);
  values.splice(1, 0, pull(startTangent, first));
  values.splice(-1, 0, pull(endTangent, last));
  return { ...shape, points: solveBanded(rows, values) };
}
