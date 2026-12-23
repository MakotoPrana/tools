"""OurAirports (パブリックドメイン) の CSV から airports.js を作る。

使い方: python build_airports.py <airports.csv> <runways.csv>
CSV: https://github.com/davidmegginson/ourairports-data
地図の座標は games/italy-quiz/regions.js と同じ (UTM 33N を横 1000 に変換)。変換の係数は
同じフォルダの sights.js にある緯度経度と座標の組から求める。
id は進捗の保存に使うので、作り直すときは既存の id が消えたり変わったりしていないか確かめること。
"""
import collections
import csv
import json
import math
import re
import sys
from pathlib import Path

HERE = Path(__file__).resolve().parent
SIGHTS = HERE.parents[1] / "games/italy-quiz/sights.js"

# 日本語名 (検索と表示に使う)。無いものは所在地のアルファベット表記のまま
JA = {}
for line in """
LIRF ローマ・フィウミチーノ
LIRA ローマ・チャンピーノ
LIRU ローマ・ウルベ
LIRE プラティカ・ディ・マーレ基地
LIRG グイドニア基地
LIRL ラティーナ基地
LIRV ヴィテルボ
LIRH フロジノーネ基地
LIQN リエーティ
LIAQ アクイーノ
LIAR フルバーラ基地
LIMC ミラノ・マルペンサ
LIML ミラノ・リナーテ
LIMB ミラノ・ブレッソ
LIME ベルガモ・オリオ・アル・セーリオ
LIPO ブレシア・モンティキアーリ
LIPL ゲーディ基地
LILN ヴァレーゼ・ヴェネゴーノ
LILO ソンドリオ・カイオーロ
LILV ヴァルブレンボ
LILB アルツァーテ・ブリアンツァ
LILC カルチナーテ・デル・ペッシェ
LILG ヴェルジャーテ
LILH ヴォゲーラ・リヴァナッツァーノ
LILR クレモナ
LIMF トリノ・カゼッレ
LIMA トリノ・アエリタリア
LIMZ クーネオ・レヴァルディージ
LIMN カーメリ基地
LIMR ノーヴィ・リグレ
LILE ビエッラ・チェッリオーネ
LILI ヴェルチェッリ
LILA アレッサンドリア
LILM カザーレ・モンフェッラート
LIMW アオスタ
LIMJ ジェノヴァ
LIMG アルベンガ
LIQW サルザーナ・ルーニ
LIPZ ヴェネツィア・マルコ・ポーロ
LIPV ヴェネツィア・リド
LIPH トレヴィーゾ
LIPX ヴェローナ・ヴィッラフランカ
LIPN ヴェローナ・ボスコマンティコ
LIPU パドヴァ
LIPS イストラーナ基地
LIDA アジアーゴ
LIDB ベッルーノ
LIDH ティエーネ
LIDL レニャーゴ
LIPB ボルツァーノ
LIDT トレント
LIVD ドッビアーコ
LIPQ トリエステ
LIPA アヴィアーノ基地
LIPI リヴォルト基地
LIPD ウーディネ・カンポフォルミド
LIPG ゴリツィア
LIPE ボローニャ
LIPR リミニ
LIPK フォルリ
LIPC チェルヴィア基地
LIMP パルマ
LIMS ピアチェンツァ・サン・ダミアーノ基地
LIDE レッジョ・エミリア
LIDG ルーゴ
LIDP パヴッロ
LIDR ラヴェンナ
LIDU カルピ
LIDV フェッラーラ・アグシェッロ
LIPF フェッラーラ・サン・ルーカ
LIPM モデナ・マルザーリア
LIRQ フィレンツェ
LIRP ピサ
LIRS グロッセート
LIRJ エルバ島マリーナ・ディ・カンポ
LIQS シエナ
LIQB アレッツォ
LIQL ルッカ・タッシニャーノ
LILQ マッサ・チンクアーレ
LIQG チェーチナ
LIAT ヴァルデーラ
LIQF サンセポルクロ
LIRZ ペルージャ
LIAF フォリーニョ
LIAA テルニ
LIAL チッタ・ディ・カステッロ
LIPY アンコーナ・ファルコナーラ
LIDF ファーノ
LINF フェルモ
LIBP ペスカーラ・アブルッツォ
LIAP ラクイラ
LIRN ナポリ
LIRI サレルノ・コスタ・ダマルフィ
LIRM グラッツァニーゼ基地
LIRO ベネヴェント
LIAU カプア
LIBD バーリ
LIBR ブリンディジ
LIBF フォッジャ
LIBA アメンドラ基地
LIBG ターラント・グロッターリエ
LIBN レッチェ・ガラティーナ基地
LIBV ジョイア・デル・コッレ基地
LINL レッチェ・サン・カタルド
LICA ラメーツィア・テルメ
LICR レッジョ・カラブリア
LIBC クロトーネ
LICK スカレーア
LICC カターニア
LICJ パレルモ
LICP パレルモ・ボッカディファルコ
LICT トラーパニ
LICB コーミゾ
LICZ シゴネッラ基地
LICD ランペドゥーザ島
LICG パンテッレリーア島
LICS シャッカ
LICN カラタビアーノ
LIEE カリアリ
LIEO オルビア
LIEA アルゲーロ
LIED デチモマンヌ基地
LIER オリスターノ
LIET トルトリ・アルバタクス
""".split("\n"):
    if line:
        code, name = line.split(" ", 1)
        JA[code] = name


def utm33(lat, lon):
    a, f, k0 = 6378137.0, 1 / 298.257223563, 0.9996
    e2 = f * (2 - f)
    ep2 = e2 / (1 - e2)
    p, l = math.radians(lat), math.radians(lon - 15)
    n = a / math.sqrt(1 - e2 * math.sin(p) ** 2)
    t, c, A = math.tan(p) ** 2, ep2 * math.cos(p) ** 2, l * math.cos(p)
    m = a * ((1 - e2 / 4 - 3 * e2**2 / 64 - 5 * e2**3 / 256) * p
             - (3 * e2 / 8 + 3 * e2**2 / 32 + 45 * e2**3 / 1024) * math.sin(2 * p)
             + (15 * e2**2 / 256 + 45 * e2**3 / 1024) * math.sin(4 * p)
             - 35 * e2**3 / 3072 * math.sin(6 * p))
    x = k0 * n * (A + (1 - t + c) * A**3 / 6 + (5 - 18 * t + t * t + 72 * c - 58 * ep2) * A**5 / 120)
    y = k0 * (m + n * math.tan(p) * (A * A / 2 + (5 - t + 9 * c + 4 * c * c) * A**4 / 24
                                     + (61 - 58 * t + t * t + 600 * c - 330 * ep2) * A**6 / 720))
    return x, y


def fit(us, vs):
    mu, mv = sum(us) / len(us), sum(vs) / len(vs)
    k = sum((u - mu) * (v - mv) for u, v in zip(us, vs)) / sum((u - mu) ** 2 for u in us)
    return k, mv - k * mu


def surface(s):
    """p=舗装 u=未舗装 空=不明"""
    s = s.lower()
    if re.match(r"asp|asf|bit|con|pav|tarmac|paved", s):
        return "p"
    if re.match(r"gr|g$|turf|sod|dirt|compact|earth|gvl|sand|soil|snow|ice", s):
        return "u"
    return ""


def main():
    pts = [(float(a), float(b), float(c), float(d)) for a, b, c, d in re.findall(
        r'"lat": ([\d.]+), "lon": ([\d.]+), "x": ([\d.]+), "y": ([\d.]+)', SIGHTS.read_text("utf-8"))]
    uv = [utm33(p[0], p[1]) for p in pts]
    kx, bx = fit([u for u, _ in uv], [p[2] for p in pts])
    ky, by = fit([v for _, v in uv], [p[3] for p in pts])
    err = max(max(abs(kx * u + bx - p[2]), abs(ky * v + by - p[3])) for (u, v), p in zip(uv, pts))
    assert err < 0.5, err

    runways = collections.defaultdict(list)
    with open(sys.argv[2], encoding="utf-8") as fh:
        for r in csv.DictReader(fh):
            if r["closed"] != "1" and r["length_ft"]:
                runways[r["airport_ref"]].append((int(r["length_ft"]), surface(r["surface"])))
    rows = []
    with open(sys.argv[1], encoding="utf-8") as fh:
        for r in csv.DictReader(fh):
            if r["iso_country"] != "IT" or not r["type"].endswith("_airport"):
                continue
            icao = next((c for c in (r["icao_code"], r["gps_code"], r["ident"]) if re.fullmatch(r"LI[A-Z]{2}", c)), "")
            # 1=主な空港 2=ICAOコードのある小さな飛行場 3=コードの無い飛行場
            tier = 1 if r["type"] != "small_airport" else 2 if icao else 3
            lat, lon = float(r["latitude_deg"]), float(r["longitude_deg"])
            u, v = utm33(lat, lon)
            ft, sf = max(runways[r["id"]], default=(0, ""))
            rows.append([r["ident"], icao or r["local_code"] or r["ident"], r["iata_code"], tier, JA.get(icao, ""),
                         r["name"], r["municipality"], r["iso_region"], round(lat, 5), round(lon, 5),
                         round(kx * u + bx, 1), round(ky * v + by, 1), round(ft * 0.3048), sf,
                         int(r["elevation_ft"]) if r["elevation_ft"] else None])
    rows.sort(key=lambda r: (r[3], r[1]))
    out = ["// イタリアの空港。出典: OurAirports (パブリックドメイン)。build_airports.py で作る",
           "// [id, コード, IATA, 区分, 日本語名, 名前, 所在地, 州, 緯度, 経度, 地図x, 地図y, 最長滑走路(m), 路面, 標高(ft)]",
           "const AIRPORTS = ["]
    out += ["  " + json.dumps(r, ensure_ascii=False, separators=(",", ":")) + "," for r in rows]
    (HERE / "airports.js").write_text("\n".join(out + ["];", ""]), "utf-8")
    print(collections.Counter(r[3] for r in rows), "x", min(r[10] for r in rows), max(r[10] for r in rows),
          "y", min(r[11] for r in rows), max(r[11] for r in rows), "fit error", round(err, 2))
    print("日本語名なし:", [r[1] for r in rows if r[3] < 3 and not r[4]])
    print("重複コード:", [c for c, n in collections.Counter(r[1] for r in rows).items() if n > 1])


main()
