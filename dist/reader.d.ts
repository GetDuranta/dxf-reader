export type DxfPoint = number[];
export interface DxfLayer {
    name: string;
    color: number;
    hidden: boolean;
}
interface DxfStyle {
    layer: string;
    color: number;
}
type DxfGeometry = {
    kind: "point";
    at: DxfPoint;
} | {
    kind: "insert";
    block: string;
    at: DxfPoint;
} | {
    kind: "text";
    text: string;
    at: DxfPoint;
} | {
    kind: "path";
    points: DxfPoint[];
    closed: boolean;
} | {
    kind: "area";
    loops: DxfPoint[][];
} | {
    kind: "mesh";
    vertices: DxfPoint[];
    faces: number[][];
};
export type DxfShape = DxfStyle & DxfGeometry & {
    entity: string;
};
export type DxfDeviation = number | ((metersPerUnit: number | undefined) => number);
export interface DxfModel {
    metersPerUnit?: number;
    layers: DxfLayer[];
    shapes: DxfShape[];
    skipped: Record<string, number>;
}
export declare function readDxf(data: Uint8Array, maxDeviation: DxfDeviation): DxfModel;
export {};
