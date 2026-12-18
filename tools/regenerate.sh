#!/usr/bin/env bash
set -euo pipefail

here=$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)
work=$(mktemp -d)
python=${PYTHON:-python3.12}
max_deviation=0.01
export PYTHONHASHSEED=0

fetch() {
    git init -q "$work/reference/$1"
    git -C "$work/reference/$1" fetch -q --depth 1 "$2" "$3"
    git -C "$work/reference/$1" checkout -q FETCH_HEAD
}

fetch ezdxf https://github.com/mozman/ezdxf.git 293ac0096775ad89042b9cd4817613a26013c492
fetch dxf https://github.com/skymakerolof/dxf.git cb571d1d7631dd0daaf923a256d75ef0917ff806
fetch dxf-parser https://github.com/gdsestimating/dxf-parser.git \
    0df7a37a4207a1f925b8d0bfffc270ff121446b4

"$python" -m venv "$work/venv"
"$work/venv/bin/pip" install --quiet pillow "$work/reference/ezdxf"
"$work/venv/bin/python" "$here/fixtures.py" "$work/reference" "$work/drawings"
"$work/venv/bin/python" "$here/oracle.py" "$work/drawings" "$here/../test" "$max_deviation"
