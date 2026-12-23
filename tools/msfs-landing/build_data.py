"""国ごとの空港と地図のデータ (data/*.js) を作る。

使い方: python build_data.py <airports.csv> <runways.csv> <ne_10m_admin_1_states_provinces.geojson> <mapshaper>
- 空港: https://github.com/davidmegginson/ourairports-data (パブリックドメイン)
- 地図: https://github.com/nvkelso/natural-earth-vector (パブリックドメイン)
  イタリアだけは games/italy-quiz/regions.js (ISTAT, CC BY 4.0) を使う
- 必要なもの: pip install pyproj、npm install mapshaper@0.6 (最後の引数は node_modules/.bin/mapshaper)

data/countries.js … 国の一覧と区分ごとの空港数。最初に読む
data/XX.js        … 州などの境界と空港。国を選んだときに読む
data/XX-more.js   … コードのない飛行場。対象にしたときだけ読む
空港の id は進捗の保存に使うので、作り直すときは既存の id が消えたり変わったりしていないか確かめること。
"""
import collections
import csv
import json
import re
import subprocess
import sys
import tempfile
from pathlib import Path

from pyproj import Transformer

HERE = Path(__file__).resolve().parent
QUIZ = HERE.parents[1] / "games/italy-quiz"
JA = dict(line.split(" ", 1) for line in (HERE / "names_ja.txt").read_text("utf-8").splitlines()
          if line and line[0] != "#")

SMALL = "コードのない飛行場"
SMALL_D = "草地の滑走路・私有の飛行場など。ゲームに無いものも多く含みます"
T3 = [[1, "主な空港", "旅客空港・軍の基地など"], [2, "ICAOコードのある小さな飛行場", ""], [3, SMALL, SMALL_D]]
T4 = [[1, "大きな空港", "主要都市の空港"], [2, "中規模の空港", "地方の旅客空港・軍の基地など"],
      [3, "ICAOコードのある小さな飛行場", ""], [4, SMALL, SMALL_D]]
NE = "地図: Natural Earth（パブリックドメイン）を簡略化。"

# maps: (州の条件, 投影, 簡略化, 省く島の大きさ, 配置)。配置は (左, 上, 横幅)。1つ目が本体で横 1000
COUNTRIES = {
    "IT": dict(ja="イタリア", unit="州", icao="LI[A-Z]{2}", dep="LIRF", tiers=T3, on=[1, 2],
               credit="州の境界: ISTAT (CC BY 4.0) / openpolis geojson-italy を簡略化。小さな島の輪郭は省いています。"),
    "JP": dict(ja="日本", unit="都道府県", icao="R[JO][A-Z]{2}", dep="RJTT", tiers=T3, on=[1, 2],
               credit=NE + "南鳥島は実際より西に寄せて描いています。",
               maps=[(None, "+proj=lcc +lat_1=30 +lat_2=42 +lat_0=36 +lon_0=136 +ellps=WGS84", "30%", "4km2", None)]),
    "GB": dict(ja="イギリス", unit="地域", icao="EG[A-Z]{2}", dep="EGLL", tiers=T3, on=[1, 2], credit=NE,
               maps=[(None, "+proj=tmerc +lat_0=55 +lon_0=-3 +ellps=WGS84", "25%", "5km2", None)]),
    "FR": dict(ja="フランス", unit="地域圏", icao="LF[A-Z]{2}", dep="LFPG", tiers=T3, on=[1, 2],
               credit=NE + "本土とコルシカ島が対象です。",
               maps=[(None, "+proj=lcc +lat_1=44 +lat_2=49 +lat_0=46.5 +lon_0=3 +ellps=WGS84", "25%", "8km2", None)]),
    "US": dict(ja="アメリカ", unit="州", icao="[KP][A-Z]{3}", dep="KJFK", tiers=T4, on=[1, 2],
               credit=NE + "アラスカとハワイは縮尺を変えて左下に描いています。",
               maps=[(lambda r: r not in ("US-AK", "US-HI"),
                      "+proj=aea +lat_1=29.5 +lat_2=45.5 +lat_0=37.5 +lon_0=-96 +ellps=WGS84", "5%", "60km2", None),
                     (lambda r: r == "US-AK",
                      "+proj=aea +lat_1=55 +lat_2=65 +lat_0=50 +lon_0=-154 +ellps=WGS84", "3%", "150km2", (0, 560, 330)),
                     (lambda r: r == "US-HI",
                      "+proj=aea +lat_1=19 +lat_2=22 +lat_0=20.5 +lon_0=-157.5 +ellps=WGS84", "20%", "20km2", (355, 690, 150))]),
}
GB = {"England": ("GB-ENG", "イングランド"), "Scotland": ("GB-SCT", "スコットランド"),
      "Wales": ("GB-WLS", "ウェールズ"), "Northern Ireland": ("GB-NIR", "北アイルランド")}
FR = {"ARA": "オーヴェルニュ＝ローヌ＝アルプ", "BFC": "ブルゴーニュ＝フランシュ＝コンテ", "BRE": "ブルターニュ",
      "CVL": "サントル＝ヴァル・ド・ロワール", "COR": "コルシカ島", "GES": "グラン・テスト", "HDF": "オー＝ド＝フランス",
      "IDF": "イル＝ド＝フランス", "NOR": "ノルマンディー", "NAQ": "ヌーヴェル＝アキテーヌ", "OCC": "オクシタニー",
      "PDL": "ペイ・ド・ラ・ロワール", "PAC": "プロヴァンス＝アルプ＝コート・ダジュール"}


def region_of(c, p):
    """Natural Earth の1件が属する (州の id, 日本語名, 現地名)"""
    if c == "GB":
        i, ja = GB[p["geonunit"]]
        return i, ja, p["geonunit"]
    if c == "FR":
        k = (p["region_cod"] or "").strip()[3:]
        return ("FR-" + k, FR[k], p["region"]) if p["geonunit"] == "France" else None
    return p["iso_3166_2"], re.sub(r"州$", "", p["name_ja"]) if c == "US" else p["name_ja"], p["name"]


def surface(s):
    """p=舗装 u=未舗装 空=不明"""
    s = s.lower()
    if re.match(r"asp|asf|bit|con|pav|tarmac|pem|mac", s):
        return "p"
    if re.match(r"gr|g$|turf|sod|dirt|compact|earth|gvl|sand|soil|snow|ice|coral", s):
        return "u"
    return ""


def rings(geom):
    polys = geom["coordinates"] if geom["type"] == "MultiPolygon" else [geom["coordinates"]]
    return [r for p in polys for r in p]


def build_map(c, conf, features, mapshaper):
    """(州の一覧, 州id→(緯度, 経度)→座標 の関数, 高さ)"""
    regs, place, height = [], {}, 0
    for cond, proj, simp, isl, box in conf["maps"]:
        fs, names = [], {}
        for f in features:
            r = region_of(c, f["properties"]) if f["properties"]["iso_a2"] == c else None
            if r and (cond is None or cond(r[0])):
                names[r[0]] = r[1:]
                fs.append({"type": "Feature", "properties": {"id": r[0]}, "geometry": f["geometry"]})
        with tempfile.TemporaryDirectory() as d:
            src, dst = Path(d) / "a.json", Path(d) / "b.json"
            src.write_text(json.dumps({"type": "FeatureCollection", "features": fs}))
            subprocess.run([mapshaper, str(src), "-dissolve", "id", "-proj", proj, "-filter-islands", "min-area=" + isl,
                            "-simplify", simp, "keep-shapes", "-o", str(dst), "format=geojson"], check=True, capture_output=True)
            shapes = json.loads(dst.read_text())["features"]
        pts = [q for s in shapes for r in rings(s["geometry"]) for q in r]
        x0, x1 = min(p[0] for p in pts), max(p[0] for p in pts)
        y0, y1 = min(p[1] for p in pts), max(p[1] for p in pts)
        left, top, width = box or (0, 0, 1000)
        k = width / (x1 - x0)
        height = max(height, top + (y1 - y0) * k)
        tr = Transformer.from_crs("EPSG:4326", proj, always_xy=True)

        def to_xy(q, x0=x0, y1=y1, k=k, left=left, top=top):
            return round(left + (q[0] - x0) * k, 1), round(top + (y1 - q[1]) * k, 1)
        for s in shapes:
            i, d = s["properties"]["id"], ""
            for r in rings(s["geometry"]):
                line = [q for n, q in enumerate(map(to_xy, r)) if n == 0 or q != to_xy(r[n - 1])]
                if len(line) > 3:
                    d += "M" + "L".join(f"{x:g},{y:g}" for x, y in line[:-1]) + "Z"
            regs.append({"id": i, "ja": names[i][0], "name": names[i][1], "d": d})
            place[i] = lambda lat, lon, tr=tr, to_xy=to_xy: to_xy(tr.transform(lon, lat))
    return sorted(regs, key=lambda r: r["id"]), place, round(height)


def italy_map():
    """クイズの地図と同じ座標にする。係数は sights.js の緯度経度と座標の組から求める"""
    regs = [json.loads(m) for m in re.findall(r"^  (\{.*\}),?$", (QUIZ / "regions.js").read_text("utf-8"), re.M)]
    pts = [tuple(map(float, m)) for m in re.findall(
        r'"lat": ([\d.]+), "lon": ([\d.]+), "x": ([\d.]+), "y": ([\d.]+)', (QUIZ / "sights.js").read_text("utf-8"))]
    tr = Transformer.from_crs("EPSG:4326", "EPSG:32633", always_xy=True)
    uv = [tr.transform(p[1], p[0]) for p in pts]

    def fit(us, vs):
        mu, mv = sum(us) / len(us), sum(vs) / len(vs)
        k = sum((u - mu) * (v - mv) for u, v in zip(us, vs)) / sum((u - mu) ** 2 for u in us)
        return k, mv - k * mu
    kx, bx = fit([u for u, _ in uv], [p[2] for p in pts])
    ky, by = fit([v for _, v in uv], [p[3] for p in pts])
    assert all(abs(kx * u + bx - p[2]) < 0.5 and abs(ky * v + by - p[3]) < 0.5 for (u, v), p in zip(uv, pts))

    def at(lat, lon):
        u, v = tr.transform(lon, lat)
        return round(kx * u + bx, 1), round(ky * v + by, 1)
    return [{"id": r["id"], "ja": r["ja"], "name": r["it"], "d": r["d"]} for r in regs], {r["id"]: at for r in regs}, 1209


def main():
    airports_csv, runways_csv, ne, mapshaper = sys.argv[1:]
    features = json.loads(Path(ne).read_text("utf-8"))["features"]
    runways = collections.defaultdict(list)
    with open(runways_csv, encoding="utf-8") as fh:
        for r in csv.DictReader(fh):
            if r["closed"] != "1" and r["length_ft"]:
                runways[r["airport_ref"]].append((int(r["length_ft"]), surface(r["surface"])))
    rows = collections.defaultdict(list)
    with open(airports_csv, encoding="utf-8") as fh:
        for r in csv.DictReader(fh):
            if r["type"].endswith("_airport"):
                rows[r["iso_country"]].append(r)
    (HERE / "data").mkdir(exist_ok=True)
    dump = lambda o: json.dumps(o, ensure_ascii=False, separators=(",", ":"))
    head = "// build_data.py で作る。手で直さない\n"
    fmt = "// [id, コード, IATA, 区分, 日本語名, 名前, 所在地, 州, 緯度, 経度, 地図x, 地図y, 最長滑走路(m), 路面, 標高(ft)]\n"
    summary = []
    for c, conf in COUNTRIES.items():
        regs, place, height = italy_map() if c == "IT" else build_map(c, conf, features, mapshaper)
        last = conf["tiers"][-1][0]
        out, skipped = [], []
        for r in rows[c]:
            if r["iso_region"] not in place:
                skipped.append((r["ident"], r["name"], r["iso_region"]))
                continue
            icao = next((x for x in (r["icao_code"], r["gps_code"], r["ident"]) if re.fullmatch(conf["icao"], x)), "")
            if last == 4:
                tier = {"l": 1, "m": 2}.get(r["type"][0]) or (3 if icao else 4)
            else:
                tier = 1 if r["type"][0] != "s" else 2 if icao else 3
            lat, lon = float(r["latitude_deg"]), float(r["longitude_deg"])
            x, y = place[r["iso_region"]](lat, lon)
            if r["ident"] == "RJAM":
                x = 985
            ft, sf = max(runways[r["id"]], default=(0, ""))
            out.append([r["ident"], icao or r["local_code"] or r["ident"], r["iata_code"], tier, JA.get(icao, ""),
                        r["name"], r["municipality"], r["iso_region"], round(lat, 5), round(lon, 5), x, y,
                        round(ft * 0.3048), sf, int(r["elevation_ft"]) if r["elevation_ft"] else None])
        out.sort(key=lambda r: (r[3], r[1]))
        # 州を選んだときに映す範囲。小笠原は離れすぎているので東京都の範囲には入れない
        for g in regs:
            pts = [tuple(map(float, p.split(","))) for p in re.findall(r"-?[\d.]+,-?[\d.]+", g["d"])]
            aps = [(r[10], r[11], r[8]) for r in out if r[7] == g["id"]]
            if g["id"] == "JP-13":
                lim = max(a[1] for a in aps if a[2] > 33) + 5
                pts, aps = [p for p in pts if p[1] < lim], [a for a in aps if a[1] < lim]
            xs, ys = [p[0] for p in pts + aps], [p[1] for p in pts + aps]
            g["b"] = [min(xs), min(ys), max(xs), max(ys)]
        main_rows = [r for r in out if r[3] < last]
        more = [r for r in out if r[3] == last]
        view = [min(0, min(r[10] for r in main_rows) - 15), min(0, min(r[11] for r in main_rows) - 15),
                max(1000, max(r[10] for r in main_rows) + 15), max(height, max(r[11] for r in main_rows) + 18)]
        lines = lambda rs: "\n".join(dump(r) + "," for r in rs)
        (HERE / f"data/{c}.js").write_text(
            f"{head}DATA.{c} = {{\nview: {dump(view)},\nregions: [\n{lines(regs)}\n],\n{fmt}airports: [\n{lines(main_rows)}\n]}};\n", "utf-8")
        (HERE / f"data/{c}-more.js").write_text(f"{head}{fmt}MORE.{c} = [\n{lines(more)}\n];\n", "utf-8")
        n = collections.Counter(r[3] for r in out)
        summary.append({"id": c, "ja": conf["ja"], "unit": conf["unit"], "dep": conf["dep"], "on": conf["on"],
                        "tiers": [t + [n[t[0]]] for t in conf["tiers"]], "credit": conf["credit"]})
        dup = [k for k, v in collections.Counter(r[0] for r in out).items() if v > 1]
        assert not dup, dup
        print(c, dict(n), "州", len(regs), "view", view, "KB", (HERE / f"data/{c}.js").stat().st_size // 1024,
              (HERE / f"data/{c}-more.js").stat().st_size // 1024, "除外", skipped[:9],
              "範囲外", [r[0] for r in out if not (view[0] <= r[10] <= view[2] and view[1] <= r[11] <= view[3])][:9],
              "日本語名のない主な空港", sum(r[3] == 1 and not r[4] for r in out))
    (HERE / "data/countries.js").write_text(
        head + "// tiers: [区分, 名前, 説明, 空港数]。最後の区分は XX-more.js に入れる\nconst DATA = {}, MORE = {};\nconst COUNTRIES = [\n"
        + "\n".join(dump(s) + "," for s in summary) + "\n];\n", "utf-8")
    used = {r[1] for c in COUNTRIES for r in (json.loads(x[:-1]) for x in re.findall(
        r'^\["[^"]+",.*\],$', (HERE / f"data/{c}.js").read_text("utf-8"), re.M))}
    print("使われない日本語名:", sorted(set(JA) - used))


main()
