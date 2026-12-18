import math
import random
import shutil
import sys
from pathlib import Path

import ezdxf
from ezdxf import units
from ezdxf.enums import TextEntityAlignment

EXTRUSIONS = [(0, 0, 1), (0, 0, -1), (1, 1, 1), (0, 1, 0), (0.01, 0.005, 1), (-0.3, 0.2, -0.9)]
FAR_AWAY = (2_100_000.0, 650_000.0, 120.0)
VERSION_HEADER = "  9\n$ACADVER\n  1\nAC1015\n"
HEADERLESS = ("arcs-as-splines", "splines")
SOURCES = [
    ("ezdxf", "", "**/*.dxf"),
    ("dxf", "test/resources", "*.dxf"),
    ("dxf-parser", "test/data", "*.dxf"),
]
UNCLEAR_ORIGIN = {
    "usa.dxf",
    "3_us_main.dxf",
    "4_world.dxf",
    "5_us_states.dxf",
    "houses_of_parliament_georeferenced.dxf",
    "Ceco.NET-Architecture-Tm-53.dxf",
}


def collect(reference, out):
    for folder, tests, pattern in SOURCES:
        root = reference / folder / tests
        target = out / folder
        target.mkdir(parents=True)
        shutil.copyfile(reference / folder / "LICENSE", target / "LICENSE")
        for source in sorted(root.glob(pattern)):
            if source.name not in UNCLEAR_ORIGIN:
                name = "__".join(source.relative_to(root).parts)
                shutil.copyfile(source, target / name)
    for name in HEADERLESS:
        text = (out / "dxf-parser" / f"{name}.dxf").read_text()
        if "HEADER" in text:
            text = text.replace("HEADER\n", f"HEADER\n{VERSION_HEADER}", 1)
        else:
            text = f"  0\nSECTION\n  2\nHEADER\n{VERSION_HEADER}  0\nENDSEC\n{text}"
        (out / "dxf-parser" / f"{name}_with_version.dxf").write_text(text)


def flat_entities(layout, extrusion, at=(0.0, 0.0), elevation=0.0, layer="0", color=0, r12=False):
    x, y = at
    base = {"extrusion": extrusion, "layer": layer, "color": color}
    raised = {**base, "elevation": elevation}
    raised_2d = {**base, "elevation": (0, 0, elevation)}
    layout.add_circle((x + 2, y + 2, elevation), 1.5, dxfattribs=base)
    layout.add_arc((x + 6, y + 2, elevation), 1.25, 30, 250, dxfattribs=base)
    layout.add_arc((x + 6, y + 2, elevation), 0.75, 300, 20, dxfattribs=base)
    if not r12:
        ring = [(x, y + 5, 0.5), (x + 3, y + 5, -0.8), (x + 3, y + 8, 0), (x, y + 8, 1.2)]
        layout.add_lwpolyline(ring, format="xyb", close=True, dxfattribs=raised)
        bend = [(x + 5, y + 5, -0.3), (x + 8, y + 6, 2.5), (x + 9, y + 9, 0.7)]
        layout.add_lwpolyline(bend, format="xyb", dxfattribs=raised)
    bend = [(x + 5, y + 12, -0.3), (x + 8, y + 13, 2.5), (x + 9, y + 16, 0.7)]
    layout.add_polyline2d(bend, format="xyb", dxfattribs=raised_2d)
    ring = [(x + 10, y, 0.4), (x + 13, y, 0), (x + 13, y + 3, -1.0), (x + 10, y + 3, 0)]
    layout.add_polyline2d(ring, format="xyb", close=True, dxfattribs=raised_2d)
    quad = [(x + 10, y + 5), (x + 12, y + 5), (x + 10, y + 7), (x + 12, y + 8)]
    layout.add_solid(quad, dxfattribs=base)
    layout.add_trace([(x + 13, y + 5), (x + 15, y + 5), (x + 13, y + 7)], dxfattribs=base)
    small = {**base, "height": 0.5}
    centered = layout.add_text(f"OCS {extrusion}", dxfattribs={**small, "rotation": 15})
    centered.set_placement((x + 1, y + 10, elevation), align=TextEntityAlignment.MIDDLE_CENTER)
    layout.add_text("left", dxfattribs={**small, "insert": (x + 5, y + 10, elevation)})
    if r12:
        return
    hatch = layout.add_hatch(color=3, dxfattribs=raised_2d)
    ring = [(x + 16, y, 0.6), (x + 19, y, 0), (x + 19, y + 3, -0.4), (x + 16, y + 3, 0)]
    hatch.paths.add_polyline_path(ring)
    edge = hatch.paths.add_edge_path()
    edge.add_line((x + 16, y + 5), (x + 19, y + 5))
    edge.add_arc((x + 19, y + 6), 1.0, 270, 90, ccw=True)
    edge.add_line((x + 19, y + 7), (x + 16, y + 7))
    edge.add_arc((x + 16, y + 6), 1.0, 90, 270, ccw=True)
    hatch.paths.add_edge_path().add_arc((x + 17.5, y + 6), 0.6, 0, 360, ccw=False)
    hatch.paths.add_edge_path().add_ellipse((x + 23, y + 2), (2, 0.5), 0.4, 0, 360, ccw=True)
    edge = hatch.paths.add_edge_path()
    edge.add_ellipse((x + 23, y + 6), (1.5, 1), 0.6, 20, 200, ccw=True)
    edge.add_line((x + 23 + 1.5 * math.cos(math.radians(200)), y + 6), (x + 24, y + 6.5))
    hatch.paths.add_edge_path().add_ellipse((x + 28, y + 2), (0, 2), 0.5, 45, 300, ccw=False)
    control = [(x + 26, y + 5), (x + 28, y + 9), (x + 30, y + 5), (x + 28, y + 4), (x + 26, y + 5)]
    knots = [0, 0, 0, 0, 1, 2, 2, 2, 2]
    hatch.paths.add_edge_path().add_spline(control_points=control, knot_values=knots, degree=3)
    fit = [(x + 31, y), (x + 33, y + 3), (x + 35, y), (x + 33, y - 1), (x + 31, y)]
    hatch.paths.add_edge_path().add_spline(fit_points=fit, degree=3)


def spatial_entities(layout, at=(0.0, 0.0, 0.0), layer="0", color=256):
    x, y, z = at
    base = {"layer": layer, "color": color}
    layout.add_point((x, y, z), dxfattribs=base)
    layout.add_line((x, y, z), (x + 3, y + 1, z + 2), dxfattribs=base)
    tilted = {**base, "extrusion": (-0.5, 0, 2)}
    layout.add_ellipse((x + 6, y, z), (2, 1, 0.5), 0.4, 0.3, 4.9, dxfattribs=tilted)
    layout.add_ellipse((x + 6, y + 4, z), (0, 1.5, 0), 0.7, dxfattribs=base)
    triangle = [(x, y + 3, z), (x + 2, y + 4, z + 1), (x + 3, y + 6, z - 1)]
    layout.add_polyline3d(triangle, close=True, dxfattribs=base)
    quad = [(x + 9, y, z), (x + 11, y, z + 1), (x + 11, y + 2, z), (x + 9, y + 2, z - 1)]
    layout.add_3dface(quad, dxfattribs=base)
    layout.add_3dface([(x + 12, y, z), (x + 14, y, z + 1), (x + 13, y + 2, z)], dxfattribs=base)
    control = [(x, y + 8, z), (x + 2, y + 11, z + 1), (x + 4, y + 7, z), (x + 6, y + 10, z + 2)]
    layout.add_open_spline(control, degree=3, dxfattribs=base)
    control = [(x + 8 + 2 * i, y + 8 + offset, z) for i, offset in enumerate([0, 3, -1, 2, 0])]
    layout.add_rational_spline(control, weights=[1, 3, 0.5, 2, 1], degree=2, dxfattribs=base)
    fit = [(x + 16, y, z), (x + 18, y + 3, z + 1), (x + 20, y - 1, z), (x + 22, y + 2, z)]
    layout.add_spline(fit, dxfattribs=base)
    fit = [(x + 16, y + 5, z), (x + 18, y + 8, z), (x + 20, y + 4, z)]
    tangent = layout.add_spline(fit, dxfattribs=base)
    tangent.dxf.start_tangent = (0, 1, 0)
    tangent.dxf.end_tangent = (1, -1, 0.5)
    layout.add_spline([(x + 16, y + 10, z), (x + 19, y + 12, z)], dxfattribs=base)
    mesh = layout.add_mesh(dxfattribs=base)
    with mesh.edit_data() as data:
        corners = [(x + 24, y, z), (x + 26, y, z), (x + 26, y + 2, z), (x + 24, y + 2, z)]
        data.vertices = [*corners, (x + 25, y + 1, z + 2)]
        data.faces = [[0, 1, 2, 3], [0, 1, 4], [1, 2, 4], [2, 3, 4], [3, 0, 4]]
    face = layout.add_polyface(dxfattribs=base)
    quad = [(x + 28, y, z), (x + 30, y, z), (x + 30, y + 2, z + 1), (x + 28, y + 2, z + 1)]
    face.append_face(quad)
    face.append_face([(x + 28, y, z), (x + 30, y, z), (x + 29, y + 1, z + 3)])
    grid = layout.add_polymesh(size=(4, 3), dxfattribs=base)
    for m in range(4):
        for n in range(3):
            grid.set_mesh_vertex((m, n), (x + 32 + m, y + n, z + math.sin(m + n)))
    content = "mtext {\\C1;red} \\fArial|b1;bold\\P2nd line %%d \\S1/2;"
    layout.add_mtext(content, dxfattribs={**base, "insert": (x, y + 14, z), "char_height": 0.4})
    layout.add_leader([(x + 5, y + 14, z), (x + 7, y + 16, z), (x + 9, y + 16, z)], dxfattribs=base)


def r12_entities(layout):
    layout.add_polyline3d([(0, 30, 0), (2, 31, 1), (3, 33, -1)], close=True)
    layout.add_3dface([(9, 30, 0), (11, 30, 1), (11, 32, 0), (9, 32, -1)])
    layout.add_polyface().append_face([(28, 30, 0), (30, 30, 0), (30, 32, 1), (28, 32, 1)])
    grid = layout.add_polymesh(size=(3, 3))
    for m in range(3):
        for n in range(3):
            grid.set_mesh_vertex((m, n), (32 + m, 30 + n, m * n))


def blocks(out, name, version="R2010", fmt="asc", offset=(0.0, 0.0, 0.0)):
    r12 = version == "R12"
    doc = ezdxf.new(version)
    doc.units = units.FT
    msp = doc.modelspace()
    doc.layers.add("RED", color=1)
    doc.layers.add("TRUE", color=5, true_color=None if r12 else 0x12AB56)
    doc.layers.add("OFF", color=3).off()
    doc.layers.add("FROZEN", color=4).freeze()
    part = doc.blocks.new("PART", base_point=(1, 2, 0.5))
    flat_entities(part, (0, 0, 1), r12=r12)
    red = {"layer": "RED", "color": 256}
    flat_entities(part, (1, 0.5, 2), at=(0, 15), elevation=1.0, r12=r12, **red)
    if r12:
        r12_entities(part)
    else:
        spatial_entities(part, at=(0, 30, 0))
    part.add_circle((0, 0), 1, dxfattribs={"layer": "TRUE", "color": 256})
    own_color = {"color": 30} if r12 else {"true_color": 0x445566}
    part.add_circle((0, 0), 2, dxfattribs={"layer": "0", **own_color})
    part.add_attdef("TAG", (0, -2), dxfattribs={"height": 0.3})
    group = doc.blocks.new("GROUP", base_point=(-3, 1, 0))
    stretched = {"xscale": 1.5, "yscale": 0.5, "zscale": 2, "rotation": 40, "color": 0}
    group.add_blockref("PART", (5, 5, 1), dxfattribs=stretched)
    mirrored = {"xscale": -1, "yscale": 1, "zscale": 1, "extrusion": (0, 1, 1), "layer": "OFF"}
    group.add_blockref("PART", (-20, 5, 0), dxfattribs=mirrored)
    group.add_line((0, 0), (10, 0), dxfattribs={"layer": "0", "color": 0})
    top = doc.blocks.new("TOP")
    doubled = {"xscale": 2, "yscale": 2, "zscale": 2, "rotation": -75}
    top.add_blockref("GROUP", (0, 0, 0), dxfattribs=doubled)
    tilted = {"xscale": 1, "yscale": 3, "zscale": 1, "rotation": 10, "extrusion": (0.2, -0.1, 1)}
    top.add_blockref("GROUP", (100, 0, 0), dxfattribs=tilted)
    ox, oy, oz = offset
    cases = [
        {},
        {"rotation": 33},
        {"xscale": 2.5, "yscale": 2.5, "zscale": 2.5, "rotation": 120},
        {"xscale": 2, "yscale": 1, "zscale": 1},
        {"xscale": 1, "yscale": -1, "zscale": 1, "rotation": 15},
        {"xscale": -2, "yscale": 3, "zscale": 0.5, "rotation": 200},
        {"xscale": 1.2, "yscale": 0.8, "zscale": 1, "extrusion": (1, 1, 1), "rotation": 60},
        {"extrusion": (0, 0, -1)},
        {"layer": "RED", "color": 256},
        {"layer": "TRUE", "color": 6},
        {"layer": "FROZEN", **({"color": 40} if r12 else {"true_color": 0xABCDEF})},
    ]
    for i, attribs in enumerate(cases):
        reference = msp.add_blockref("PART", (ox + i * 150.0, oy, oz + i), dxfattribs=attribs)
        reference.add_attrib("TAG", f"attrib {i}", (ox + i * 150.0, oy - 5, oz))
    msp.add_blockref("GROUP", (ox, oy + 200, oz), dxfattribs={"rotation": 25, "layer": "RED"})
    squeezed = {"xscale": 0.5, "yscale": 0.25, "zscale": 1, "layer": "TRUE"}
    msp.add_blockref("TOP", (ox + 400, oy + 400, oz), dxfattribs=squeezed)
    array = {"row_count": 2, "column_count": 3, "row_spacing": 60, "column_spacing": 90}
    half = {"rotation": 20, "xscale": 0.5, "yscale": 0.5, "zscale": 0.5}
    multi = msp.add_blockref("PART", (ox, oy + 800, oz), dxfattribs={**array, **half})
    multi.add_attrib("TAG", "multi", (ox + 1, oy + 801, oz))
    msp.add_blockref("MISSING", (0, 0))
    doc.saveas(out / f"{name}.dxf", fmt=fmt)


def extrusions(out):
    doc = ezdxf.new("R2010")
    for i, extrusion in enumerate(EXTRUSIONS):
        at = (i * 40.0, i * 3.0)
        flat_entities(doc.modelspace(), extrusion, at=at, elevation=i * 1.5, color=256)
    doc.saveas(out / "ocs.dxf")


def splines(out):
    doc = ezdxf.new("R2010")
    msp = doc.modelspace()
    spread = random.uniform
    for i in range(12):
        count = random.choice([2, 3, 4, 7, 15, 60])
        fit = [(i * 30 + spread(0, 20), spread(0, 20), spread(-2, 2)) for _ in range(count)]
        spline = msp.add_spline(fit)
        if i % 2:
            spline.dxf.start_tangent = (spread(-1, 1), spread(-1, 1), 0.1)
            spline.dxf.end_tangent = (spread(-1, 1), spread(-1, 1), -0.2)
    spiral = [(50 + t / 4, t / 10, t / 50) for t in range(400)]
    msp.add_spline([(r * math.cos(a), r * math.sin(a) + 200, z) for r, a, z in spiral])
    for degree in (1, 2, 3, 5):
        points = [(i * 5, 300 + degree * 20 + spread(0, 10), spread(0, 3)) for i in range(9)]
        msp.add_open_spline(points, degree=degree)
        shifted = [(x + 60, y, z) for x, y, z in points]
        msp.add_rational_spline(shifted, weights=[spread(0.2, 4) for _ in points], degree=degree)
    loop = [(0, 500), (20, 520), (40, 500), (20, 480), (0, 500)]
    msp.add_spline_control_frame(loop, degree=3).closed = True
    msp.add_helix(radius=4, pitch=2, turns=3).translate(100, 500, 0)
    doc.saveas(out / "splines.dxf")


def repeated_fit_points(out):
    doc = ezdxf.new("R2010")
    msp = doc.modelspace()
    msp.add_spline([(0, 0), (5, 5), (5, 5), (10, 0)])
    msp.add_spline([(0, 0), (0, 0), (5, 5), (10, 0), (10, 0)])
    msp.add_spline([(0, 0), (5, 5), (5, 5), (5, 5), (10, 0), (20, 3)])
    tangent = msp.add_spline([(0, 20), (5, 25), (5, 25), (10, 20)])
    tangent.dxf.start_tangent = (1, 0, 0)
    tangent.dxf.end_tangent = (1, 0, 0)
    doc.saveas(out / "fit_duplicates.dxf")


def spline_fit_polyline(out):
    doc = ezdxf.new("R2000")
    frame = [(0, 0), (10, 20), (30, 20), (40, 0)]
    fitted = [(0, 0), (8, 11), (20, 15), (32, 11), (40, 0)]
    line = doc.modelspace().add_polyline2d(frame + fitted)
    line.dxf.flags = 4
    for i, vertex in enumerate(line.vertices):
        vertex.dxf.flags = 16 if i < len(frame) else 8
    doc.saveas(out / "splinefit.dxf")


def texts(out):
    doc = ezdxf.new("R2010")
    msp = doc.modelspace()
    single = [
        "plain",
        "45%%d %%c10 %%p0.5 100%%%",
        "%%uunderlined%%u and %%ooverlined%%o %%kstruck",
        "caret ^I tab ^J newline ^ space ^",
        "unicode äöü ΛΑΓ 中文",
        "trailing %%",
        "odd %%x code %",
    ]
    for i, content in enumerate(single):
        msp.add_text(content, dxfattribs={"height": 1, "insert": (0, i * 2)})
    for i, align in enumerate(TextEntityAlignment):
        flipped = (0, 0, -1) if i % 3 == 0 else (0, 0, 1)
        text = msp.add_text(align.name, dxfattribs={"height": 1, "extrusion": flipped})
        text.set_placement((40, i * 2), (50, i * 2 + 1), align=align)
    multiline = [
        "simple",
        "line1\\Pline2\\Pline3",
        "{\\fArial|b0|i1|c0|p34;italic} normal {\\H2.5x;big} {\\C3;green \\c255;red}",
        "stack \\S1/2; and \\S+0.1^-0.2; and \\S3#4;",
        "escaped \\\\ \\{ \\} and nbsp\\~here",
        "\\LUnder\\l \\OOver\\o \\KStrike\\k",
        "\\A1;aligned \\T2;tracked \\W0.8;wide \\Q15;oblique",
        "\\pi-3,l4,t4;paragraph\\Pnext",
        "45%%d %%c %%p %%% %%x",
        "tab^Ihere ^J",
        "unterminated \\fArial",
        "{nested {groups {deep}}}",
        "column\\Nbreak",
        "A" * 300 + "\\P" + "B" * 300,
    ]
    for i, content in enumerate(multiline):
        msp.add_mtext(content, dxfattribs={"insert": (80, i * 3, 1), "char_height": 1})
    doc.saveas(out / "text.dxf")


def dimensions(out):
    doc = ezdxf.new("R2010", setup=True)
    msp = doc.modelspace()
    doc.layers.add("DIMS", color=4)
    msp.add_linear_dim(base=(3, 2), p1=(0, 0), p2=(3, 0), dxfattribs={"layer": "DIMS"}).render()
    msp.add_linear_dim(base=(3, 12), p1=(0, 10), p2=(7, 13), angle=30).render()
    yellow = {"layer": "DIMS", "color": 2}
    msp.add_aligned_dim(p1=(10, 0), p2=(14, 3), distance=1, dxfattribs=yellow).render()
    msp.add_radius_dim(center=(20, 5), radius=3, angle=45).render()
    msp.add_diameter_dim(center=(30, 5), radius=3, angle=135).render()
    lines = {"line1": ((40, 0), (45, 0)), "line2": ((40, 0), (44, 3))}
    msp.add_angular_dim_2l(base=(40, 4), **lines).render()
    block = doc.blocks.new("WITH_DIM")
    block.add_linear_dim(base=(3, 2), p1=(0, 0), p2=(3, 0)).render()
    scaled = {"xscale": 2, "yscale": 2, "zscale": 2, "rotation": 30, "layer": "DIMS"}
    msp.add_blockref("WITH_DIM", (0, 30), dxfattribs=scaled)
    doc.saveas(out / "dimensions.dxf")


def far_from_origin(out):
    doc = ezdxf.new("R2010")
    spatial_entities(doc.modelspace(), at=FAR_AWAY)
    doc.header["$INSUNITS"] = 21
    doc.saveas(out / "spatial.dxf")


def unit_codes(out):
    for code in (0, 1, 4, 6, 21, 24):
        doc = ezdxf.new("R2010")
        doc.header["$INSUNITS"] = code
        doc.modelspace().add_line((0, 0), (1, 1))
        doc.saveas(out / f"units_{code}.dxf")


def cyrillic_code_page(out):
    doc = ezdxf.new("R2000")
    doc.header["$DWGCODEPAGE"] = "ANSI_1251"
    doc.encoding = "cp1251"
    doc.layers.add("Слой")
    doc.modelspace().add_text("Привет", dxfattribs={"layer": "Слой", "height": 1})
    doc.modelspace().add_mtext("Мир", dxfattribs={"layer": "Слой"})
    doc.saveas(out / "cp1251.dxf", encoding="cp1251")


def main(reference, work):
    random.seed(7)
    ezdxf.options.write_fixed_meta_data_for_testing = True
    collect(reference, work)
    out = work / "duranta"
    out.mkdir()
    extrusions(out)
    blocks(out, "blocks")
    blocks(out, "blocks_far", offset=FAR_AWAY)
    blocks(out, "blocks_binary", fmt="bin")
    blocks(out, "blocks_r12", version="R12")
    blocks(out, "blocks_r12_binary", version="R12", fmt="bin")
    splines(out)
    repeated_fit_points(out)
    spline_fit_polyline(out)
    texts(out)
    dimensions(out)
    far_from_origin(out)
    unit_codes(out)
    cyrillic_code_page(out)


if __name__ == "__main__":
    main(Path(sys.argv[1]), Path(sys.argv[2]))
