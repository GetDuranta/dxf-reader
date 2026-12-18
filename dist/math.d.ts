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
export declare const WORLD: Frame;
export declare function add(a: Vec3, b: Vec3): Vec3;
export declare function subtract(a: Vec3, b: Vec3): Vec3;
export declare function scale(a: Vec3, factor: number): Vec3;
export declare function cross(a: Vec3, b: Vec3): Vec3;
export declare function magnitude(a: Vec3): number;
export declare function normalize(a: Vec3): Vec3;
export declare function close(a: number, b: number, absolute?: number): boolean;
export declare function near(a: Vec3, b: Vec3): boolean;
export declare function direction(frame: Frame, [x, y, z]: Vec3): Vec3;
export declare function place(frame: Frame, point: Vec3): Vec3;
export declare function compose(outer: Frame, inner: Frame): Frame;
export declare function objectFrame(extrusion: Vec3): Frame;
export declare function rotated(frame: Frame, angle: number): Frame;
export declare function circleArc(frame: Frame, center: Vec3, radius: number, start: number, sweep: number): Arc;
export declare function bulgeArc(frame: Frame, from: Vec3, to: Vec3, bulge: number): Arc;
export declare function arcPoints(arc: Arc, maxDeviation: number): Vec3[];
export declare function splinePoints(spline: Spline, maxDeviation: number): Vec3[];
export declare function openUniformKnots(count: number, degree: number): number[];
export declare function fitSpline(through: Vec3[], startTangent: Vec3 | undefined, endTangent: Vec3 | undefined): Spline | undefined;
