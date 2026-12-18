export type DxfValue = string | number;
export interface DxfRecord {
    type: string;
    codes: number[];
    values: DxfValue[];
}
export declare function dxfRecords(data: Uint8Array): Generator<DxfRecord>;
export declare function tagValue(record: DxfRecord, code: number): DxfValue | undefined;
export declare function tagNumber(record: DxfRecord, code: number, fallback?: number): number;
export declare function tagText(record: DxfRecord, code: number): string;
