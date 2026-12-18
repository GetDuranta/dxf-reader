import json
import math
import shutil
import sys
from pathlib import Path

import ezdxf
from ezdxf import colors, units
from ezdxf.addons.drawing.properties import RenderContext
from ezdxf.entities import Dimension, Ellipse, Insert, LWPolyline
from ezdxf.entities.boundary_paths import ArcEdge, EllipseEdge, LineEdge, PolylinePath
from ezdxf.entities.dxfgfx import DXFGraphic
from ezdxf.lldxf.encoding import decode_dxf_unicode
from ezdxf.lldxf.validator import binary_dxf_info, dxf_info
from ezdxf.math import BSpline, ConstructionEllipse, NonUniformScalingError, Vec3
from ezdxf.math import fit_points_to_cad_cv
from ezdxf.path import make_path
from ezdxf.render import MeshBuilder, MeshVertexMerger
from ezdxf.tools.text import plain_text

REFERENCE_DETAIL = 50.0
SPLINE_SPAN_SEGMENTS = 4
REFERENCE_SPAN_SEGMENTS = 16
WHITE = 7


def xyz(point):
    point = Vec3(point)
    return [point.x, point.y, point.z]


def has_radius(arc):
    return abs(arc.dxf.radius) > 1e-12


def ellipse_piece(curve):
    axes = [xyz(curve.center), xyz(curve.major_axis), xyz(curve.minor_axis)]
    return {"arc": [*axes, curve.start_param, curve.param_span]}


def arc_piece(part):
    if part.dxftype() == "ELLIPSE":
        return ellipse_piece(part.construction_tool())
    whole = part.dxftype() == "CIRCLE"
    angles = (0, 360) if whole else (part.dxf.start_angle, part.dxf.end_angle)
    center, radius, extrusion = part.dxf.center, part.dxf.radius, part.dxf.extrusion
    return ellipse_piece(ConstructionEllipse.from_arc(center, radius, extrusion, *angles))


def edge_spline(edge, place, direction):
    control = [place(point) for point in edge.control_points]
    if control:
        weights = edge.weights or None
        return BSpline(control, order=edge.degree + 1, knots=edge.knot_values, weights=weights)
    tangents = None
    if edge.start_tangent and edge.end_tangent:
        tangents = (direction(edge.start_tangent), direction(edge.end_tangent))
    return fit_points_to_cad_cv([place(point) for point in edge.fit_points], tangents=tangents)


class Oracle:
    def __init__(self, doc, max_deviation):
        self.context = RenderContext(doc)
        self.context.set_current_layout(doc.modelspace())
        self.max_deviation = max_deviation
        self.fine = max_deviation / REFERENCE_DETAIL
        self.shapes = []
        self.skipped = {}

    def color(self, properties):
        rgb = properties.color[:7].lower()
        pen = properties.pen
        palette = "#ffffff" if pen == WHITE else "#%06x" % colors.DXF_DEFAULT_COLORS[pen]
        return {"aci": pen} if rgb == palette else {"rgb": int(rgb[1:], 16)}

    def emit(self, entity, properties, **shape):
        layer = decode_dxf_unicode(properties.layer)
        style = {"entity": entity, "layer": layer, "color": self.color(properties)}
        self.shapes.append({**style, **shape})

    def skip(self, entity):
        self.skipped[entity] = self.skipped.get(entity, 0) + 1

    def walk(self, entities, matrices):
        for entity in entities:
            if not isinstance(entity, DXFGraphic):
                self.skip(entity.dxftype())
            elif not entity.dxf.get("invisible", 0) and not entity.dxf.get("paperspace", 0):
                self.draw(entity, matrices)

    def transformed(self, entity, matrices):
        parts = [entity.copy()]
        for matrix in matrices:
            moved = []
            for part in parts:
                try:
                    part.transform(matrix)
                    moved.append(part)
                except NonUniformScalingError:
                    kind = part.dxftype()
                    if kind in ("LWPOLYLINE", "POLYLINE"):
                        pieces = list(part.virtual_entities())
                    elif kind in ("ARC", "CIRCLE"):
                        pieces = [part]
                    else:
                        return None
                    for piece in pieces:
                        try:
                            piece.transform(matrix)
                            moved.append(piece)
                        except NonUniformScalingError:
                            if has_radius(piece):
                                moved.append(Ellipse.from_arc(piece).transform(matrix))
                except NotImplementedError:
                    return None
            parts = moved
        return parts

    def draw(self, entity, matrices):
        kind = entity.dxftype()
        properties = self.context.resolve_all(entity)
        if isinstance(entity, Insert):
            self.insert(entity, properties, matrices)
            return
        if isinstance(entity, Dimension):
            if entity.get_geometry_block() is None:
                self.skip(kind)
                return
            self.context.push_state(properties)
            self.walk(list(entity.virtual_entities()), matrices)
            self.context.pop_state()
            return
        handler = HANDLERS.get(kind)
        parts = handler and self.transformed(entity, matrices)
        self.scaled_evenly = all(evenly_scaled(matrix) for matrix in matrices)
        if parts is None:
            self.skip(kind)
        else:
            handler(self, kind, entity, parts, properties)

    def insert(self, entity, properties, matrices):
        block = entity.block()
        if block is None:
            self.skip("INSERT")
            return
        self.context.push_state(properties)
        for single in entity.multi_insert() if entity.mcount > 1 else [entity]:
            at = Vec3(single.ocs().to_wcs(single.dxf.get("insert", Vec3())))
            for matrix in matrices:
                at = matrix.transform(at)
            self.emit("INSERT", properties, kind="insert", block=block.name, at=xyz(at))
            content = [item for item in block if item.dxftype() != "ATTDEF"]
            self.walk(content, [single.matrix44(), *matrices])
            self.walk([item for item in single.attribs if not item.is_invisible], matrices)
        self.context.pop_state()

    def exact_path(self, kind, properties, points, closed):
        if len(points) == 0:
            self.skip(kind)
            return
        points = [xyz(point) for point in points]
        self.emit(kind, properties, kind="path", points=points, closed=closed)

    def fine_points(self, part):
        kind = part.dxftype()
        if kind == "LINE":
            return [part.dxf.start, part.dxf.end]
        if kind in ("ARC", "CIRCLE"):
            return list(part.flattening(self.fine))
        return list(part.flattening(self.fine, REFERENCE_SPAN_SEGMENTS))

    def pieces(self, parts):
        result = []
        for part in parts:
            kind = part.dxftype()
            try:
                if kind == "LINE":
                    result.append({"line": [xyz(part.dxf.start), xyz(part.dxf.end)]})
                elif kind in ("ARC", "CIRCLE", "ELLIPSE"):
                    piece = arc_piece(part)
                    if piece["arc"][4] > 1e-9:
                        result.append(piece)
                elif kind == "LWPOLYLINE" and part.has_arc:
                    result.extend(self.pieces(part.virtual_entities()))
                elif kind == "LWPOLYLINE":
                    points = [xyz(point) for point in part.vertices_in_wcs()]
                    result.append({"points": points + points[:1] if part.closed else points})
                else:
                    result.append({"points": [xyz(point) for point in self.fine_points(part)]})
            except ValueError:
                continue
        return result

    def edge_piece(self, edge, ocs, elevation):
        def place(point):
            return ocs.to_wcs(Vec3(point[0], point[1], elevation))

        def direction(vector):
            return ocs.to_wcs(Vec3(vector[0], vector[1], 0))

        if isinstance(edge, LineEdge):
            return {"line": [xyz(place(edge.start)), xyz(place(edge.end))]}
        if isinstance(edge, ArcEdge):
            center = (edge.center[0], edge.center[1], elevation)
            angles = (edge.start_angle, edge.end_angle)
            return ellipse_piece(ConstructionEllipse.from_arc(center, edge.radius, ocs.uz, *angles))
        if isinstance(edge, EllipseEdge):
            flat = edge.construction_tool()
            limits = (flat.start_param, flat.end_param)
            axes = (place(flat.center), direction(flat.major_axis), ocs.uz, flat.ratio)
            return ellipse_piece(ConstructionEllipse(*axes, *limits))
        spline = edge_spline(edge, place, direction)
        points = spline.flattening(self.fine, REFERENCE_SPAN_SEGMENTS)
        return {"points": [xyz(point) for point in points]}

    def hatch_pieces(self, hatch):
        ocs = hatch.ocs()
        elevation = float(hatch.dxf.elevation.z)
        result = []
        for path in hatch.paths:
            if isinstance(path, PolylinePath):
                attribs = {"extrusion": ocs.uz, "elevation": elevation}
                outline = LWPolyline.new(dxfattribs=attribs)
                outline.append_points(path.vertices, format="xyb")
                outline.closed = path.is_closed
                result.extend(self.pieces([outline]))
                continue
            for edge in path.edges:
                try:
                    piece = self.edge_piece(edge, ocs, elevation)
                except ValueError:
                    continue
                if "arc" not in piece or piece["arc"][4] > 1e-9:
                    result.append(piece)
        return result

    def curved_path(self, kind, properties, parts, closed):
        chunks = [chunk for chunk in map(self.fine_points, parts) if chunk]
        if len(chunks) == 0:
            self.skip(kind)
            return
        ends = [xyz(point) for point in self.chain_ends(chunks)]
        shape = {"pieces": self.pieces(parts), "closed": closed}
        self.emit(kind, properties, kind="path", **shape, **({} if closed else {"ends": ends}))

    def chain_ends(self, chunks):
        first, last = Vec3(chunks[0][0]), Vec3(chunks[0][-1])
        if len(chunks) > 1:
            ends = [Vec3(chunks[1][0]), Vec3(chunks[1][-1])]
            if min(map(first.distance, ends)) < min(map(last.distance, ends)):
                first, last = last, first
        for chunk in chunks[1:]:
            start, end = Vec3(chunk[0]), Vec3(chunk[-1])
            last = start if last.distance(end) < last.distance(start) else end
        return first, last

    def point(self, kind, entity, parts, properties):
        self.emit(kind, properties, kind="point", at=xyz(parts[0].dxf.location))

    def line(self, kind, entity, parts, properties):
        self.exact_path(kind, properties, self.fine_points(parts[0]), False)

    def circle(self, kind, entity, parts, properties):
        self.curved_path(kind, properties, parts, kind == "CIRCLE")

    def ellipse(self, kind, entity, parts, properties):
        span = (parts[0].dxf.end_param - parts[0].dxf.start_param) % math.tau
        closed = math.isclose(span, 0.0, abs_tol=1e-9) or math.isclose(span, math.tau)
        self.curved_path(kind, properties, parts, closed)

    def spline(self, kind, entity, parts, properties):
        closed = bool(parts[0].closed)
        try:
            points = list(parts[0].flattening(self.max_deviation, SPLINE_SPAN_SEGMENTS))
        except Exception:
            self.skip(kind)
            return
        if closed and len(points) > 1 and points[0].isclose(points[-1]):
            points.pop()
        self.exact_path(kind, properties, points, closed)

    def polyline(self, kind, entity, parts, properties):
        if kind == "POLYLINE" and not (entity.is_2d_polyline or entity.is_3d_polyline):
            mesh = MeshBuilder.from_builder(MeshVertexMerger.from_polyface(parts[0]))
            self.mesh(kind, properties, mesh)
            return
        if len(entity if kind == "LWPOLYLINE" else entity.vertices) == 0:
            self.skip(kind)
            return
        closed = bool(entity.is_closed)
        whole = len(parts) == 1 and parts[0].dxftype() == kind
        if whole and not entity.has_arc:
            part = parts[0]
            points = part.vertices_in_wcs() if kind == "LWPOLYLINE" else part.points_in_wcs()
            self.exact_path(kind, properties, list(points), closed)
            return
        pieces = list(parts[0].virtual_entities()) if whole else parts
        self.curved_path(kind, properties, pieces, closed)

    def mesh(self, kind, properties, mesh):
        faces = [[xyz(mesh.vertices[i]) for i in face] for face in mesh.faces]
        self.emit(kind, properties, kind="mesh", faces=faces)

    def subdivision_mesh(self, kind, entity, parts, properties):
        self.mesh(kind, properties, MeshBuilder.from_mesh(parts[0]))

    def face(self, kind, entity, parts, properties):
        faces = [[xyz(point) for point in parts[0].wcs_vertices()]]
        self.emit(kind, properties, kind="mesh", faces=faces)

    def hatch(self, kind, entity, parts, properties):
        try:
            paths = list(make_path(parts[0]).sub_paths())
            pieces = self.hatch_pieces(parts[0])
        except Exception:
            self.skip(kind)
            return
        loops = [list(path.flattening(self.max_deviation)) for path in paths]
        count = sum(len(loop) > 1 for loop in loops)
        self.emit(kind, properties, kind="area", loops=count, pieces=pieces)

    def text(self, kind, entity, parts, properties):
        align, anchor, _ = parts[0].get_placement()
        ocs = parts[0].ocs()
        along = ocs.to_wcs(Vec3.from_deg_angle(parts[0].dxf.rotation))
        layout = text_layout(along, parts[0].dxf.height, self.scaled_evenly)
        horizontal, vertical = TEXT_ALIGNMENT.get(align.name, ("left", "baseline"))
        if "_" in align.name:
            vertical, horizontal = (part.lower() for part in align.name.split("_"))
        text = decode_dxf_unicode(plain_text(parts[0].dxf.text))
        at = xyz(ocs.to_wcs(anchor))
        self.emit(kind, properties, kind="text", text=text, at=at, **layout, halign=horizontal, valign=vertical)

    def multiline_text(self, kind, entity, parts, properties):
        mtext = parts[0]
        along = mtext.get_text_direction()
        attachment = mtext.dxf.get("attachment_point", 1) - 1
        layout = text_layout(along, mtext.dxf.char_height, self.scaled_evenly)
        text = decode_dxf_unicode(mtext.plain_text())
        self.emit(
            kind,
            properties,
            kind="text",
            text=text,
            at=xyz(mtext.dxf.insert),
            **layout,
            halign=("left", "center", "right")[attachment % 3],
            valign=("top", "middle", "bottom")[attachment // 3],
        )

    def leader(self, kind, entity, parts, properties):
        self.exact_path(kind, properties, list(parts[0].vertices), False)


TEXT_ALIGNMENT = {"CENTER": ("center", "baseline"), "RIGHT": ("right", "baseline"), "MIDDLE": ("center", "middle")}


def evenly_scaled(matrix):
    lengths = [axis.magnitude for axis in (matrix.ux, matrix.uy, matrix.uz)]
    return all(math.isclose(length, lengths[0]) for length in lengths)


def text_layout(along, height, scaled_evenly):
    return {
        "height": height if scaled_evenly else None,
        "rotation": math.degrees(math.atan2(along.y, along.x)),
    }


HANDLERS = {
    "POINT": Oracle.point,
    "LINE": Oracle.line,
    "CIRCLE": Oracle.circle,
    "ARC": Oracle.circle,
    "ELLIPSE": Oracle.ellipse,
    "SPLINE": Oracle.spline,
    "HELIX": Oracle.spline,
    "LWPOLYLINE": Oracle.polyline,
    "POLYLINE": Oracle.polyline,
    "MESH": Oracle.subdivision_mesh,
    "3DFACE": Oracle.face,
    "SOLID": Oracle.face,
    "TRACE": Oracle.face,
    "HATCH": Oracle.hatch,
    "MPOLYGON": Oracle.hatch,
    "TEXT": Oracle.text,
    "ATTRIB": Oracle.text,
    "MTEXT": Oracle.multiline_text,
    "LEADER": Oracle.leader,
}


def meters_per_unit(source):
    data = source.read_bytes()
    if data.startswith(b"AutoCAD Binary DXF"):
        info = binary_dxf_info(data)
    else:
        with open(source, "rt", encoding="latin1") as stream:
            info = dxf_info(stream)
    if not info.insert_units:
        return None
    return units.conversion_factor(info.insert_units, units.M)


def layer_color(layer):
    if layer.rgb is None:
        return {"aci": abs(layer.color)}
    red, green, blue = layer.rgb
    return {"rgb": (red << 16) | (green << 8) | blue}


def expected(source, max_deviation):
    doc = ezdxf.readfile(source)
    oracle = Oracle(doc, max_deviation)
    oracle.walk(doc.modelspace(), [])
    layers = [
        {
            "name": decode_dxf_unicode(layer.dxf.name),
            "color": layer_color(layer),
            "hidden": layer.is_off() or layer.is_frozen(),
        }
        for layer in doc.layers
    ]
    return {
        "maxDeviation": max_deviation,
        "metersPerUnit": meters_per_unit(source),
        "layers": layers,
        "shapes": oracle.shapes,
        "skipped": oracle.skipped,
    }


def serialized(result):
    compact = {"separators": (",", ":"), "ensure_ascii": False}
    head = json.dumps({key: value for key, value in result.items() if key != "shapes"}, **compact)
    shapes = ",\n".join(json.dumps(shape, **compact) for shape in result["shapes"])
    return f'{head[:-1]},"shapes":[\n{shapes}\n]}}\n'


def main(work, suite, max_deviation):
    for folder in ("fixtures", "expected"):
        shutil.rmtree(suite / folder, ignore_errors=True)
    for source in sorted(path for path in work.iterdir() if path.is_dir()):
        fixtures = suite / "fixtures" / source.name
        results = suite / "expected" / source.name
        fixtures.mkdir(parents=True)
        results.mkdir(parents=True)
        for notice in source.glob("LICENSE*"):
            shutil.copyfile(notice, fixtures / notice.name)
        for drawing in sorted(source.glob("*.dxf")):
            try:
                result = expected(drawing, max_deviation)
            except Exception as error:
                print(f"ezdxf cannot read {source.name}/{drawing.name}: {error}")
                continue
            (results / f"{drawing.stem}.json").write_text(serialized(result), encoding="utf-8")
            shutil.copyfile(drawing, fixtures / drawing.name)


if __name__ == "__main__":
    main(Path(sys.argv[1]), Path(sys.argv[2]), float(sys.argv[3]))
