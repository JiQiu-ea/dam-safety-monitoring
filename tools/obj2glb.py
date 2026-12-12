"""把课程提供的重力坝 OBJ（CAD 毫米坐标、Z 向上）转换为 Cesium 可加载的 glb。

用法（在仓库根目录执行）：
    python tools/obj2glb.py

输入：assets/models/dam-source.obj（原始 OBJ，随仓库一同保存）
输出：assets/models/dam.glb

坐标处理（2026-12-12 改为南京大泉水库示意模型）：
- OBJ 的 x 轴为坝轴线，原跨度约 120 m，按 777/120 放大到坝顶长 777 m；
- OBJ 的 y 轴为上下游方向，按 1/1000 换算约 80 m；
- 竖向原跨度 100 m，压缩到最大坝高 14.4 m；
- 原点移到坝体平面中心、坝基高程 0 处；
- 转换到 glTF（Y 向上）坐标系，Cesium 加载后 modelMatrix 默认朝向为：
  坝轴线沿东西向，上游侧（OBJ +Y）朝北。
"""

import json
import math
import struct
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
SRC = ROOT / "assets" / "models" / "dam-source.obj"
DST = ROOT / "assets" / "models" / "dam.glb"

# 坝体分组配色：混凝土灰，按坝段略有深浅差异
GROUP_COLORS = [
    (0.78, 0.82, 0.86),
    (0.72, 0.77, 0.82),
    (0.68, 0.74, 0.80),
    (0.75, 0.80, 0.84),
    (0.70, 0.76, 0.81),
    (0.65, 0.72, 0.78),
]

SCALE_X = 777.0 / 120.0 / 1000.0   # x 轴放大到坝顶长 777 m
SCALE_Y = 0.001                    # 上下游方向约 80 m
SCALE_Z = 14.4 / 100000.0          # 最大坝高 14.4 m


def read_obj(path: Path):
    verts = []
    faces = []
    group_index = 0
    group_names = []
    for line in path.read_text(encoding="utf-8", errors="ignore").splitlines():
        line = line.strip()
        if line.startswith("g "):
            name = line[2:].strip()
            if name not in group_names:
                group_names.append(name)
            group_index = group_names.index(name)
        elif line.startswith("v "):
            verts.append(tuple(float(v) for v in line.split()[1:4]))
        elif line.startswith("f "):
            ids = [int(p.split("/")[0]) for p in line.split()[1:]]
            if len(ids) >= 3:
                faces.append((ids, group_index))
    return verts, faces, group_names


def main():
    verts, faces, groups = read_obj(SRC)
    if not verts or not faces:
        raise SystemExit("OBJ 解析失败：没有顶点或面")

    cx = (min(v[0] for v in verts) + max(v[0] for v in verts)) / 2
    cy = (min(v[1] for v in verts) + max(v[1] for v in verts)) / 2

    def to_gltf(v):
        # OBJ(x=坝轴线, y=上下游, z=高程) -> glTF(x=东, y=上, z=南/负北)
        return (
            (v[0] - cx) * SCALE_X,
            v[2] * SCALE_Z,
            -(v[1] - cy) * SCALE_Y,
        )

    pos = []
    nrm = []
    col = []
    idx = []
    for ids, gid in faces:
        tri = [to_gltf(verts[i - 1]) for i in ids]
        # 三角扇切分（本模型面均为三角形或四边形）
        for k in range(1, len(tri) - 1):
            a, b, c = tri[0], tri[k], tri[k + 1]
            u = (b[0] - a[0], b[1] - a[1], b[2] - a[2])
            w = (c[0] - a[0], c[1] - a[1], c[2] - a[2])
            n = (
                u[1] * w[2] - u[2] * w[1],
                u[2] * w[0] - u[0] * w[2],
                u[0] * w[1] - u[1] * w[0],
            )
            length = math.sqrt(sum(t * t for t in n)) or 1.0
            n = tuple(t / length for t in n)
            base = len(pos) // 3
            for vertex in (a, b, c):
                pos.extend(vertex)
                nrm.extend(n)
                col.extend(GROUP_COLORS[gid % len(GROUP_COLORS)])
            idx.extend((base, base + 1, base + 2))

    pos_bytes = struct.pack("<%df" % len(pos), *pos)
    nrm_bytes = struct.pack("<%df" % len(nrm), *nrm)
    col_bytes = struct.pack("<%df" % len(col), *col)
    idx_bytes = struct.pack("<%dH" % len(idx), *idx)
    bin_chunk = b"".join(
        chunk + b"\x00" * ((-len(chunk)) % 4)
        for chunk in (pos_bytes, nrm_bytes, col_bytes, idx_bytes)
    )

    pos_min = [min(pos[i::3]) for i in range(3)]
    pos_max = [max(pos[i::3]) for i in range(3)]

    gltf = {
        "asset": {"version": "2.0", "generator": "tools/obj2glb.py"},
        "scene": 0,
        "scenes": [{"nodes": [0]}],
        "nodes": [{"mesh": 0, "name": "daji-gravity-dam"}],
        "buffers": [{"byteLength": len(bin_chunk)}],
        "bufferViews": [
            {"buffer": 0, "byteOffset": 0, "byteLength": len(pos_bytes), "target": 34962},
            {"buffer": 0, "byteOffset": len(pos_bytes), "byteLength": len(nrm_bytes), "target": 34962},
            {"buffer": 0, "byteOffset": len(pos_bytes) + len(nrm_bytes), "byteLength": len(col_bytes), "target": 34962},
            {"buffer": 0, "byteOffset": len(pos_bytes) + len(nrm_bytes) + len(col_bytes), "byteLength": len(idx_bytes), "target": 34963},
        ],
        "accessors": [
            {"bufferView": 0, "componentType": 5126, "count": len(pos) // 3, "type": "VEC3", "min": pos_min, "max": pos_max},
            {"bufferView": 1, "componentType": 5126, "count": len(nrm) // 3, "type": "VEC3"},
            {"bufferView": 2, "componentType": 5126, "count": len(col) // 3, "type": "VEC3"},
            {"bufferView": 3, "componentType": 5123, "count": len(idx), "type": "SCALAR"},
        ],
        "materials": [
            {
                "name": "concrete",
                "doubleSided": True,
                "pbrMetallicRoughness": {
                    "baseColorFactor": [1, 1, 1, 1],
                    "metallicFactor": 0.0,
                    "roughnessFactor": 0.86,
                },
            }
        ],
        "meshes": [
            {
                "name": "重力坝",
                "primitives": [
                    {
                        "attributes": {"POSITION": 0, "NORMAL": 1, "COLOR_0": 2},
                        "indices": 3,
                        "material": 0,
                        "mode": 4,
                    }
                ],
            }
        ],
    }

    json_chunk = json.dumps(gltf, ensure_ascii=False, separators=(",", ":")).encode("utf-8")
    json_chunk += b" " * ((-len(json_chunk)) % 4)
    total = 12 + 8 + len(json_chunk) + 8 + len(bin_chunk)
    with DST.open("wb") as f:
        f.write(struct.pack("<III", 0x46546C67, 2, total))
        f.write(struct.pack("<II", len(json_chunk), 0x4E4F534A))
        f.write(json_chunk)
        f.write(struct.pack("<II", len(bin_chunk), 0x004E4942))
        f.write(bin_chunk)

    print(f"已生成 {DST.relative_to(ROOT)}：{total} 字节，{len(idx) // 3} 个三角面，{len(groups)} 个坝段分组")


if __name__ == "__main__":
    main()
