# Third-party notices

## Test drawings

The drawings in `test/fixtures/ezdxf`, `test/fixtures/dxf` and `test/fixtures/dxf-parser` come from
three MIT-licensed projects. Each folder holds that project's `LICENSE` file.

| Folder | Project | Commit | Files taken |
| --- | --- | --- | --- |
| `test/fixtures/ezdxf` | https://github.com/mozman/ezdxf | `293ac0096775ad89042b9cd4817613a26013c492` | `**/*.dxf` |
| `test/fixtures/dxf` | https://github.com/skymakerolof/dxf | `cb571d1d7631dd0daaf923a256d75ef0917ff806` | `test/resources/*.dxf` |
| `test/fixtures/dxf-parser` | https://github.com/gdsestimating/dxf-parser | `0df7a37a4207a1f925b8d0bfffc270ff121446b4` | `test/data/*.dxf` |

Changes made to the files:

- In ezdxf file names, `__` stands for a folder separator.
- `test/fixtures/dxf-parser/arcs-as-splines_with_version.dxf` and
  `test/fixtures/dxf-parser/splines_with_version.dxf` are copies of the originals with an `$ACADVER`
  header added.
- Files that ezdxf cannot read are left out.
- Six files are left out because their content does not come from the project itself: `usa.dxf`
  (its README names an outside download site), `3_us_main.dxf`, `4_world.dxf`, `5_us_states.dxf`
  and `houses_of_parliament_georeferenced.dxf` (map data with no stated source), and
  `Ceco.NET-Architecture-Tm-53.dxf` (a drawing from a CAD library site).

## Generated files

`test/fixtures/duranta` is written by `tools/fixtures.py` and is ours. `test/expected` holds what
ezdxf reads from every drawing, written by `tools/oracle.py`. `tools/regenerate.sh` rebuilds both.

## Ported algorithms

The reader follows the algorithms of ezdxf (https://github.com/mozman/ezdxf): curve flattening,
fit-point splines, hatch loops and text decoding. ezdxf is used under this licence:

```
MIT License

Copyright (c) 2020 Manfred Moitzi

Permission is hereby granted, free of charge, to any person obtaining a copy
of this software and associated documentation files (the "Software"), to deal
in the Software without restriction, including without limitation the rights
to use, copy, modify, merge, publish, distribute, sublicense, and/or sell
copies of the Software, and to permit persons to whom the Software is
furnished to do so, subject to the following conditions:

The above copyright notice and this permission notice shall be included in all
copies or substantial portions of the Software.

THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND, EXPRESS OR
IMPLIED, INCLUDING BUT NOT LIMITED TO THE WARRANTIES OF MERCHANTABILITY,
FITNESS FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT. IN NO EVENT SHALL THE
AUTHORS OR COPYRIGHT HOLDERS BE LIABLE FOR ANY CLAIM, DAMAGES OR OTHER
LIABILITY, WHETHER IN AN ACTION OF CONTRACT, TORT OR OTHERWISE, ARISING FROM,
OUT OF OR IN CONNECTION WITH THE SOFTWARE OR THE USE OR OTHER DEALINGS IN THE
SOFTWARE.
```
