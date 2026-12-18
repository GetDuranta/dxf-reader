import { aciColor, DEFAULT_ACI } from "./colors.js";
import { add, arcPoints, bulgeArc, circleArc, close, compose, cross, direction, fitSpline, magnitude, near, normalize, objectFrame, openUniformKnots, place, rotated, scale, splinePoints, subtract, WORLD, } from "./math.js";
import { dxfRecords, tagNumber, tagText, tagValue } from "./tags.js";
import { plainMultilineText, plainText } from "./text.js";
const TURN = 2 * Math.PI;
const RAD = Math.PI / 180;
const BASE_LAYER = "0";
const POLYLINE_CLOSED = 1;
const BY_BLOCK = 0;
const BY_LAYER = 256;
const LAYER_FROZEN = 1;
const POLYLINE_3D = 8;
const POLYLINE_MESH = 16;
const POLYLINE_MESH_CLOSED_ACROSS = 32;
const POLYLINE_FACES = 64;
const VERTEX_SPLINE_FRAME = 16;
const SPLINE_CLOSED = 1;
const SPLINE_KNOT_TOLERANCE = 1e-10;
const HATCH_POLYLINE_PATH = 2;
const ATTRIBUTE_INVISIBLE = 1;
const ATTRIBUTE_CONSTANT = 2;
const TEXT_ALIGNED = 3;
const TEXT_MIDDLE = 4;
const TEXT_FIT = 5;
const TEXT_HALIGN = ["left", "center", "right"];
const TEXT_VALIGN = ["baseline", "bottom", "middle", "top"];
const MTEXT_EMBEDDED_OBJECT = "Embedded Object";
const MTEXT_VALIGN = ["top", "middle", "bottom"];
const INSUNITS_METERS = [
    0.0254,
    0.3048,
    1609.344,
    0.001,
    0.01,
    1,
    1000,
    0.0254e-6,
    0.0254e-3,
    0.9144,
    1e-10,
    1e-9,
    1e-6,
    0.1,
    10,
    100,
    1e9,
    149597870700,
    9460730472580800,
    (648000 * 149597870700) / Math.PI,
    1200 / 3937,
    100 / 3937,
    3600 / 3937,
    6336000 / 3937,
];
function turnRemainder(angle) {
    return ((angle % TURN) + TURN) % TURN;
}
function angleSpan(start, end) {
    if (close(start, end))
        return 0;
    const from = turnRemainder(start);
    const to = turnRemainder(end);
    return close(from, to) ? TURN : turnRemainder(to - from);
}
function skip(reader, type) {
    reader.skipped[type] = (reader.skipped[type] ?? 0) + 1;
}
function point(record, code) {
    return [tagNumber(record, code), tagNumber(record, code + 10), tagNumber(record, code + 20)];
}
function points(record, code, from = 0, to = record.codes.length) {
    const list = [];
    for (let i = from; i < to; i++) {
        const value = record.values[i];
        if (typeof value !== "number")
            continue;
        if (record.codes[i] === code)
            list.push([value, 0, 0]);
        else if (record.codes[i] === code + 10 && list.length > 0)
            list[list.length - 1][1] = value;
        else if (record.codes[i] === code + 20 && list.length > 0)
            list[list.length - 1][2] = value;
    }
    return list;
}
function numbers(record, code, from = 0, to = record.codes.length) {
    const list = [];
    for (let i = from; i < to; i++) {
        const value = record.values[i];
        if (record.codes[i] === code && typeof value === "number")
            list.push(value);
    }
    return list;
}
function vertices(record, z, from = 0, to = record.codes.length) {
    const list = [];
    for (let i = from; i < to; i++) {
        const value = record.values[i];
        if (typeof value !== "number")
            continue;
        if (record.codes[i] === 10)
            list.push({ at: [value, 0, z], bulge: 0 });
        else if (record.codes[i] === 20 && list.length > 0)
            list[list.length - 1].at[1] = value;
        else if (record.codes[i] === 42 && list.length > 0)
            list[list.length - 1].bulge = value;
    }
    return list;
}
function objectSpace(frame, record) {
    const extrusion = point(record, 210);
    return magnitude(extrusion) > 0 ? compose(frame, objectFrame(extrusion)) : frame;
}
function ring(loop) {
    return loop.length > 1 && near(loop[0], loop[loop.length - 1]) ? loop.slice(0, -1) : loop;
}
function polylinePoints(frame, list, closed, maxDeviation) {
    return list.flatMap(({ at, bulge }, i) => {
        const next = list[(i + 1) % list.length];
        if (bulge === 0 || (!closed && i === list.length - 1))
            return [place(frame, at)];
        return arcPoints(bulgeArc(frame, at, next.at, bulge), maxDeviation).slice(0, -1);
    });
}
function splineCurve(frame, degree, knots, control, weights, fit, tangents) {
    if (control.length === 0) {
        const [start, end] = tangents.map((tangent) => {
            const turned = tangent && direction(frame, tangent);
            return turned && magnitude(turned) > 0 ? turned : undefined;
        });
        return fitSpline(fit.map((at) => place(frame, at)), start, end);
    }
    const spline = {
        degree,
        knots: knots.length > 0 ? knots : openUniformKnots(control.length, degree),
        points: control.map((at) => place(frame, at)),
        weights,
    };
    const valid = degree > 0 &&
        control.length > degree &&
        spline.knots.length === control.length + degree + 1 &&
        (weights.length === 0 || weights.length === control.length);
    return valid ? spline : undefined;
}
function ellipseArc(frame, center, major, minor, start, end) {
    return {
        center: place(frame, center),
        major: direction(frame, major),
        minor: direction(frame, minor),
        start,
        sweep: angleSpan(start, end),
    };
}
function hatchEdge(reader, record, frame, z, from, to) {
    const type = record.values[from];
    const first = (code) => {
        const index = record.codes.indexOf(code, from + 1);
        const value = index < 0 || index >= to ? undefined : record.values[index];
        return typeof value === "number" ? value : undefined;
    };
    const corner = (code) => [first(code) ?? 0, first(code + 10) ?? 0, z];
    if (type === 1)
        return [place(frame, corner(10)), place(frame, corner(11))];
    const clockwise = first(73) === 0;
    const start = clockwise ? 360 - (first(51) ?? 0) : (first(50) ?? 0);
    const end = clockwise ? 360 - (first(50) ?? 0) : (first(51) ?? 0);
    if (type === 2) {
        const radius = first(40) ?? 1;
        const sweep = angleSpan(start * RAD, end * RAD);
        if (radius === 0 || sweep === 0)
            return undefined;
        return arcPoints(circleArc(frame, corner(10), radius, start * RAD, sweep), reader.maxDeviation);
    }
    if (type === 3) {
        const [x, y] = corner(11);
        const ratio = first(40) ?? 1;
        const parameter = (angle) => Math.atan2(Math.sin(angle * RAD) / ratio, Math.cos(angle * RAD));
        const wholeTurn = end !== 0 && end % 360 === 0;
        const arc = ellipseArc(frame, corner(10), [x, y, 0], [-y * ratio, x * ratio, 0], parameter(start), wholeTurn ? TURN : parameter(end));
        return (x === 0 && y === 0) || arc.sweep === 0
            ? undefined
            : arcPoints(arc, reader.maxDeviation);
    }
    if (type !== 4)
        return undefined;
    const flat = (list) => list.map(([x, y]) => [x, y, z]);
    const tangents = [12, 13].map((code) => points(record, code, from, to).at(0));
    const spline = splineCurve(frame, first(94) ?? 3, numbers(record, 40, from, to), flat(points(record, 10, from, to)), numbers(record, 42, from, to), flat(points(record, 11, from, to)), tangents);
    return spline && splinePoints(spline, reader.maxDeviation);
}
function hatchEdgeLoops(segments) {
    const loops = [];
    let loop;
    for (const segment of segments) {
        if (!loop) {
            loop = segment;
            continue;
        }
        const [loopStart, loopEnd] = [loop[0], loop[loop.length - 1]];
        const [start, end] = [segment[0], segment[segment.length - 1]];
        if (near(loopEnd, start))
            loop = [...loop, ...segment.slice(1)];
        else if (near(loopEnd, end))
            loop = [...loop, ...segment.reverse().slice(1)];
        else if (near(loopStart, end))
            loop = [...segment, ...loop.slice(1)];
        else if (near(loopStart, start))
            loop = [...loop.reverse(), ...segment.slice(1)];
        else if (near(loopStart, loopEnd)) {
            loops.push(loop);
            loop = segment;
        }
        else
            loop = [...loop, ...segment];
    }
    return loop ? [...loops, loop] : loops;
}
function hatchLoops(reader, record, frame) {
    const z = tagNumber(record, 30);
    const first = record.codes.indexOf(92, record.codes.indexOf(91));
    const style = record.codes.indexOf(75, first);
    const end = style < 0 ? record.codes.length : style;
    const starts = record.codes.flatMap((code, i) => (code === 92 && i < end ? [i] : []));
    return starts.flatMap((from, n) => {
        let to = starts[n + 1] ?? end;
        while (record.codes[to - 1] === 330)
            to--;
        if (record.codes[to - 1] === 97)
            to--;
        if ((Number(record.values[from]) & HATCH_POLYLINE_PATH) !== 0) {
            const closed = numbers(record, 73, from, to)[0] === 1;
            const loop = polylinePoints(frame, vertices(record, z, from, to), closed, reader.maxDeviation);
            return loop.length > 1 ? [loop] : [];
        }
        const edges = record.codes.flatMap((code, i) => (code === 72 && i > from && i < to ? [i] : []));
        const segments = edges.flatMap((edge, k) => {
            const segment = hatchEdge(reader, record, frame, z, edge, edges[k + 1] ?? to);
            return segment ? [segment] : [];
        });
        return hatchEdgeLoops(segments);
    });
}
function polylineGeometry(reader, entity, frame) {
    const flags = tagNumber(entity, 70);
    const closed = (flags & POLYLINE_CLOSED) !== 0;
    const locations = entity.children.map((vertex) => place(frame, point(vertex, 10)));
    if ((flags & POLYLINE_FACES) !== 0) {
        const isFace = (vertex) => (tagNumber(vertex, 70) & POLYLINE_FACES) === 0;
        return {
            kind: "mesh",
            vertices: locations.filter((_, i) => !isFace(entity.children[i])),
            faces: entity.children.filter(isFace).map((face) => [71, 72, 73, 74].flatMap((code) => {
                const index = Math.abs(tagNumber(face, code));
                return index === 0 ? [] : [index - 1];
            })),
        };
    }
    if ((flags & POLYLINE_MESH) !== 0) {
        const rows = tagNumber(entity, 71);
        const columns = tagNumber(entity, 72);
        const rowSteps = closed ? rows : rows - 1;
        const columnSteps = (flags & POLYLINE_MESH_CLOSED_ACROSS) === 0 ? columns - 1 : columns;
        const corner = (m, n) => (m % rows) * columns + (n % columns);
        const faces = Array.from({ length: Math.max(rowSteps, 0) }, (_, m) => Array.from({ length: Math.max(columnSteps, 0) }, (__, n) => [
            corner(m, n),
            corner(m, n + 1),
            corner(m + 1, n + 1),
            corner(m + 1, n),
        ])).flat();
        return { kind: "mesh", vertices: locations, faces };
    }
    const drawn = entity.children.filter((vertex) => (tagNumber(vertex, 70) & VERTEX_SPLINE_FRAME) === 0);
    if (drawn.length === 0)
        return undefined;
    if ((flags & POLYLINE_3D) !== 0) {
        return { kind: "path", points: drawn.map((vertex) => place(frame, point(vertex, 10))), closed };
    }
    const space = objectSpace(frame, entity);
    const elevation = tagNumber(entity, 30);
    const list = drawn.map((vertex) => {
        const [x, y, z] = point(vertex, 10);
        return { at: [x, y, elevation || z], bulge: tagNumber(vertex, 42) };
    });
    return { kind: "path", points: polylinePoints(space, list, closed, reader.maxDeviation), closed };
}
function splineGeometry(reader, entity, frame) {
    const helix = entity.values.indexOf("AcDbHelix");
    const to = helix < 0 ? entity.codes.length : helix;
    const tolerance = numbers(entity, 42, 0, to).at(0) ?? SPLINE_KNOT_TOLERANCE;
    const unit = 10 ** -Math.trunc(Math.log10(tolerance));
    const knots = numbers(entity, 40, 0, to);
    const spline = splineCurve(frame, tagNumber(entity, 71, 3), unit > 1 && Number.isFinite(unit) ? knots.map((knot) => Math.round(knot * unit) / unit) : knots, points(entity, 10, 0, to), numbers(entity, 41, 0, to), points(entity, 11, 0, to), [12, 13].map((code) => points(entity, code, 0, to).at(0)));
    if (!spline)
        return undefined;
    const closed = (tagNumber(entity, 70) & SPLINE_CLOSED) !== 0;
    const curve = splinePoints(spline, reader.maxDeviation);
    return { kind: "path", points: closed ? ring(curve) : curve, closed };
}
function meshGeometry(entity, frame) {
    const start = entity.values.indexOf("AcDbSubDMesh");
    const vertexCount = entity.codes.indexOf(92, start);
    const faceCount = entity.codes.indexOf(93, vertexCount);
    const edgeCount = entity.codes.indexOf(94, faceCount);
    if (vertexCount < 0 || faceCount < 0)
        return undefined;
    const list = numbers(entity, 90, faceCount, edgeCount < 0 ? undefined : edgeCount);
    const faces = [];
    for (let i = 0; i < list.length; i += Math.max(list[i], 0) + 1) {
        faces.push(list.slice(i + 1, i + 1 + list[i]));
    }
    return {
        kind: "mesh",
        vertices: points(entity, 10, vertexCount, faceCount).map((at) => place(frame, at)),
        faces,
    };
}
function faceGeometry(frame, corners) {
    return {
        kind: "mesh",
        vertices: corners.map((at) => place(frame, at)),
        faces: [corners.map((_, i) => i)],
    };
}
function textLayout(baseline, rise) {
    return {
        height: magnitude(cross(rise, normalize(baseline))),
        rotation: Math.atan2(baseline[1], baseline[0]) / RAD,
    };
}
function textAlignment(entity, verticalCode) {
    const horizontal = tagNumber(entity, 72);
    const vertical = tagNumber(entity, verticalCode);
    if (horizontal === TEXT_ALIGNED || horizontal === TEXT_FIT) {
        return { anchor: point(entity, 10), halign: TEXT_HALIGN[0], valign: TEXT_VALIGN[0] };
    }
    const left = horizontal === 0 && vertical === 0;
    const anchor = left || tagValue(entity, 11) === undefined ? point(entity, 10) : point(entity, 11);
    if (horizontal === TEXT_MIDDLE)
        return { anchor, halign: TEXT_HALIGN[1], valign: TEXT_VALIGN[2] };
    return {
        anchor,
        halign: TEXT_HALIGN[horizontal] ?? TEXT_HALIGN[0],
        valign: TEXT_VALIGN[vertical] ?? TEXT_VALIGN[0],
    };
}
function textGeometry(entity, frame, verticalCode) {
    const { anchor, halign, valign } = textAlignment(entity, verticalCode);
    const angle = tagNumber(entity, 50) * RAD;
    const height = tagNumber(entity, 40);
    const space = objectSpace(frame, entity);
    return {
        kind: "text",
        text: plainText(tagText(entity, 1)),
        at: place(space, anchor),
        ...textLayout(direction(space, [Math.cos(angle), Math.sin(angle), 0]), direction(space, [-Math.sin(angle) * height, Math.cos(angle) * height, 0])),
        halign,
        valign,
    };
}
function multilineTextGeometry(record, frame) {
    const end = record.values.indexOf(MTEXT_EMBEDDED_OBJECT);
    const entity = end < 0 ? record : { ...record, codes: record.codes.slice(0, end) };
    const chunks = entity.values.filter((_, i) => entity.codes[i] === 3);
    const extrusion = point(entity, 210);
    const normal = magnitude(extrusion) > 0 ? normalize(extrusion) : WORLD.z;
    const angle = tagNumber(entity, 50) * RAD;
    const turned = direction(objectFrame(normal), [Math.cos(angle), Math.sin(angle), 0]);
    const rotated = tagValue(entity, 50) === undefined ? WORLD.x : turned;
    const along = tagValue(entity, 11) === undefined ? rotated : point(entity, 11);
    const attachment = tagNumber(entity, 71, 1) - 1;
    return {
        kind: "text",
        text: plainMultilineText([...chunks, tagText(entity, 1)].join("")),
        at: place(frame, point(entity, 10)),
        ...textLayout(direction(frame, along), direction(frame, scale(normalize(cross(normal, along)), tagNumber(entity, 40)))),
        halign: TEXT_HALIGN[attachment % TEXT_HALIGN.length] ?? TEXT_HALIGN[0],
        valign: MTEXT_VALIGN[Math.floor(attachment / TEXT_HALIGN.length)] ?? MTEXT_VALIGN[0],
    };
}
function expandBlock(reader, block, frame, style) {
    if (reader.expanding.has(block))
        return;
    reader.expanding.add(block);
    for (const entity of block.entities)
        draw(reader, entity, frame, style);
    reader.expanding.delete(block);
}
const GEOMETRY = {
    POINT: (_, entity, frame) => ({ kind: "point", at: place(frame, point(entity, 10)) }),
    LINE: (_, entity, frame) => ({
        kind: "path",
        points: [place(frame, point(entity, 10)), place(frame, point(entity, 11))],
        closed: false,
    }),
    CIRCLE: ({ maxDeviation }, entity, frame) => {
        const radius = Math.abs(tagNumber(entity, 40));
        if (radius === 0)
            return undefined;
        const arc = circleArc(objectSpace(frame, entity), point(entity, 10), radius, 0, TURN);
        return { kind: "path", points: arcPoints(arc, maxDeviation).slice(0, -1), closed: true };
    },
    ARC: ({ maxDeviation }, entity, frame) => {
        const radius = Math.abs(tagNumber(entity, 40));
        if (radius === 0)
            return undefined;
        const start = tagNumber(entity, 50) * RAD;
        const sweep = angleSpan(start, tagNumber(entity, 51) * RAD);
        const arc = circleArc(objectSpace(frame, entity), point(entity, 10), radius, start, sweep);
        return { kind: "path", points: arcPoints(arc, maxDeviation), closed: false };
    },
    ELLIPSE: ({ maxDeviation }, entity, frame) => {
        const major = point(entity, 11);
        const length = magnitude(major);
        if (length === 0)
            return undefined;
        const side = cross(objectSpace(WORLD, entity).z, major);
        const minor = scale(side, (length * tagNumber(entity, 40, 1)) / magnitude(side));
        const end = tagNumber(entity, 42, TURN);
        const arc = ellipseArc(frame, point(entity, 10), major, minor, tagNumber(entity, 41), end);
        const closed = arc.sweep === TURN;
        const curve = arcPoints(arc, maxDeviation);
        return { kind: "path", points: closed ? curve.slice(0, -1) : curve, closed };
    },
    SPLINE: splineGeometry,
    HELIX: splineGeometry,
    LWPOLYLINE: ({ maxDeviation }, entity, frame) => {
        const list = vertices(entity, tagNumber(entity, 38));
        if (list.length === 0)
            return undefined;
        const closed = (tagNumber(entity, 70) & POLYLINE_CLOSED) !== 0;
        const space = objectSpace(frame, entity);
        return { kind: "path", points: polylinePoints(space, list, closed, maxDeviation), closed };
    },
    POLYLINE: polylineGeometry,
    LEADER: (_, entity, frame) => ({
        kind: "path",
        points: points(entity, 10).map((at) => place(frame, at)),
        closed: false,
    }),
    "3DFACE": (_, entity, frame) => {
        const corners = [10, 11, 12, 13].map((code) => point(entity, code));
        const triangle = tagValue(entity, 13) === undefined || near(corners[2], corners[3]);
        return faceGeometry(frame, triangle ? corners.slice(0, 3) : corners);
    },
    SOLID: (_, entity, frame) => {
        const [a, b, c, d] = [10, 11, 12, 13].map((code) => point(entity, code));
        const triangle = tagValue(entity, 13) === undefined || near(c, d);
        return faceGeometry(objectSpace(frame, entity), triangle ? [a, b, c] : [a, b, d, c]);
    },
    MESH: (_, entity, frame) => meshGeometry(entity, frame),
    HATCH: (reader, entity, frame) => ({
        kind: "area",
        loops: hatchLoops(reader, entity, objectSpace(frame, entity)).map(ring),
    }),
    TEXT: (_, entity, frame) => textGeometry(entity, frame, 73),
    ATTRIB: (_, entity, frame) => textGeometry(entity, frame, 74),
    MTEXT: (_, entity, frame) => multilineTextGeometry(entity, frame),
};
const GEOMETRY_ALIASES = {
    TRACE: "SOLID",
    MPOLYGON: "HATCH",
};
const expandInsert = (reader, entity, block, frame, style) => {
    const space = objectSpace(WORLD, entity);
    const turned = rotated(space, tagNumber(entity, 50) * RAD);
    const axes = {
        x: scale(turned.x, tagNumber(entity, 41, 1)),
        y: scale(turned.y, tagNumber(entity, 42, 1)),
        z: scale(turned.z, tagNumber(entity, 43, 1)),
        origin: [0, 0, 0],
    };
    const [columnSpacing, rowSpacing] = [tagNumber(entity, 44), tagNumber(entity, 45)];
    const columns = columnSpacing === 0 ? 1 : tagNumber(entity, 70, 1);
    const rows = rowSpacing === 0 ? 1 : tagNumber(entity, 71, 1);
    for (let row = 0; row < rows; row++) {
        for (let column = 0; column < columns; column++) {
            const shift = direction(turned, [column * columnSpacing, row * rowSpacing, 0]);
            const at = add(place(space, point(entity, 10)), shift);
            const insert = { kind: "insert", block: block.name, at: place(frame, at) };
            reader.shapes.push({ ...style, entity: entity.type, ...insert });
            const origin = subtract(at, direction(axes, block.base));
            expandBlock(reader, block, compose(frame, { ...axes, origin }), style);
            const shifted = compose(frame, { ...WORLD, origin: shift });
            for (const attribute of entity.children) {
                draw(reader, { ...attribute, children: [] }, shifted, style);
            }
        }
    }
};
const expandDimension = (reader, entity, block, frame, style) => {
    const space = objectSpace(WORLD, entity);
    const origin = place(space, point(entity, 12));
    expandBlock(reader, block, compose(frame, { ...space, origin }), style);
};
const EXPAND = {
    INSERT: expandInsert,
    DIMENSION: expandDimension,
    ARC_DIMENSION: expandDimension,
    LARGE_RADIAL_DIMENSION: expandDimension,
};
function entityStyle(reader, entity, parent) {
    const own = tagText(entity, 8) || BASE_LAYER;
    const layer = own === BASE_LAYER && parent ? parent.layer : own;
    const trueColor = tagValue(entity, 420);
    if (typeof trueColor === "number")
        return { layer, color: trueColor };
    const aci = tagNumber(entity, 62, BY_LAYER);
    const fallback = aciColor(DEFAULT_ACI);
    if (aci === BY_BLOCK)
        return { layer, color: parent?.color ?? fallback };
    if (aci !== BY_LAYER)
        return { layer, color: aciColor(aci) };
    return { layer, color: reader.layers.get(layer.toLowerCase())?.color ?? fallback };
}
function draw(reader, entity, frame, parent) {
    const hiddenAttribute = entity.type === "ATTRIB" && (tagNumber(entity, 70) & ATTRIBUTE_INVISIBLE) !== 0;
    if (tagNumber(entity, 60) === 1 || hiddenAttribute)
        return;
    const style = entityStyle(reader, entity, parent);
    const expand = EXPAND[entity.type];
    const block = expand && reader.blocks.get(tagText(entity, 2).toLowerCase());
    const type = GEOMETRY_ALIASES[entity.type] ?? entity.type;
    const geometry = expand ? undefined : GEOMETRY[type]?.(reader, entity, frame);
    if (block)
        expand(reader, entity, block, frame, style);
    else if (geometry)
        reader.shapes.push({ ...style, entity: entity.type, ...geometry });
    else
        skip(reader, entity.type);
}
function layer(record) {
    const aci = tagNumber(record, 62, DEFAULT_ACI);
    const trueColor = tagValue(record, 420);
    return {
        name: tagText(record, 2),
        color: typeof trueColor === "number" ? trueColor : aciColor(Math.abs(aci)),
        hidden: aci < 0 || (tagNumber(record, 70) & LAYER_FROZEN) !== 0,
    };
}
export function readDxf(data, maxDeviation) {
    const deviation = (metersPerUnit) => typeof maxDeviation === "number" ? maxDeviation : maxDeviation(metersPerUnit);
    const reader = {
        maxDeviation: deviation(undefined),
        layers: new Map(),
        blocks: new Map(),
        expanding: new Set(),
        shapes: [],
        skipped: {},
    };
    let section = "";
    let units = 0;
    let block;
    let owner;
    const finish = (entity) => {
        const constant = (tagNumber(entity, 70) & ATTRIBUTE_CONSTANT) !== 0;
        if (!block && tagNumber(entity, 67) !== 1)
            draw(reader, entity, WORLD, undefined);
        else if (block && entity.type !== "ATTDEF")
            block.entities.push(entity);
        else if (block && constant)
            block.entities.push({ ...entity, type: "ATTRIB" });
    };
    for (const record of dxfRecords(data)) {
        if (owner) {
            const child = owner.type === "POLYLINE" ? "VERTEX" : "ATTRIB";
            if (record.type === child) {
                owner.children.push(record);
                continue;
            }
            finish(owner);
            owner = undefined;
            if (record.type === "SEQEND")
                continue;
        }
        if (record.type === "SECTION") {
            section = tagText(record, 2);
            const variable = record.values.indexOf("$INSUNITS");
            if (section === "HEADER" && variable >= 0) {
                units = Number(record.values[variable + 1]);
                reader.maxDeviation = deviation(INSUNITS_METERS[units - 1]);
            }
        }
        else if (record.type === "ENDSEC") {
            section = "";
        }
        else if (section === "TABLES" && record.type === "LAYER") {
            const entry = layer(record);
            reader.layers.set(entry.name.toLowerCase(), entry);
        }
        else if (section === "BLOCKS" && record.type === "BLOCK") {
            block = { name: tagText(record, 2), base: point(record, 10), entities: [] };
            reader.blocks.set(block.name.toLowerCase(), block);
        }
        else if (record.type === "ENDBLK") {
            block = undefined;
        }
        else if (section === "ENTITIES" || block) {
            const entity = { ...record, children: [] };
            const owns = record.type === "POLYLINE" || (record.type === "INSERT" && tagNumber(record, 66) === 1);
            if (owns)
                owner = entity;
            else
                finish(entity);
        }
    }
    if (owner)
        finish(owner);
    const metersPerUnit = INSUNITS_METERS[units - 1];
    return {
        ...(metersPerUnit === undefined ? {} : { metersPerUnit }),
        layers: [...reader.layers.values()],
        shapes: reader.shapes,
        skipped: reader.skipped,
    };
}
