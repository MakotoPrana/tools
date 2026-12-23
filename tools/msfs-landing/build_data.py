"""国ごとの空港と地図のデータ (data/*.js) を作る。

使い方: python build_data.py <airports.csv> <runways.csv> <ne_10m_admin_1_states_provinces.geojson> <mapshaper>
- 空港: https://github.com/davidmegginson/ourairports-data (パブリックドメイン)
- 地図: https://github.com/nvkelso/natural-earth-vector (パブリックドメイン)
  イタリアだけは games/italy-quiz/regions.js (ISTAT, CC BY 4.0) を使う
- 必要なもの: pip install pyproj shapely、npm install mapshaper@0.6 (最後の引数は node_modules/.bin/mapshaper)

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
from concurrent.futures import ThreadPoolExecutor
from pathlib import Path

from pyproj import Transformer
from shapely.geometry import Point, box as rect, mapping, shape
from shapely.strtree import STRtree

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
for v in COUNTRIES.values():
    v["area"] = {"日本": "東アジア", "アメリカ": "北米"}.get(v["ja"], "ヨーロッパ")

# ヨーロッパのそのほかの国。国: (日本語名, 地域の呼び方, ICAOコードの頭, 初めの離陸空港)
# 地域の呼び方が空の国は小さいので地域に分けない。空港の無い国 (アンドラ・リヒテンシュタイン・モナコ・バチカン) は入れない
EUROPE = {
    "AL": ("アルバニア", "", "LA", "LATI"), "AT": ("オーストリア", "州", "LO", "LOWW"),
    "BY": ("ベラルーシ", "州", "UM", "UMMS"), "BE": ("ベルギー", "州", "EB", "EBBR"),
    "BA": ("ボスニア・ヘルツェゴビナ", "", "LQ", "LQSA"), "BG": ("ブルガリア", "州", "LB", "LBSF"),
    "HR": ("クロアチア", "郡", "LD", "LDZA"), "CY": ("キプロス", "", "LC", "LCLK"),
    "CZ": ("チェコ", "州", "LK", "LKPR"), "DK": ("デンマーク", "地域", "EK", "EKCH"),
    "EE": ("エストニア", "県", "EE", "EETN"), "FI": ("フィンランド", "県", "EF", "EFHK"),
    "DE": ("ドイツ", "州", "ED|ET", "EDDF"), "GR": ("ギリシャ", "地方", "LG", "LGAV"),
    "HU": ("ハンガリー", "地方", "LH", "LHBP"), "IS": ("アイスランド", "地域", "BI", "BIKF"),
    "IE": ("アイルランド", "地方", "EI", "EIDW"), "XK": ("コソボ", "", "BK", "BKPR"),
    "LV": ("ラトビア", "地方", "EV", "EVRA"), "LT": ("リトアニア", "県", "EY", "EYVI"),
    "LU": ("ルクセンブルク", "", "EL", "ELLX"), "MT": ("マルタ", "", "LM", "LMML"),
    "MD": ("モルドバ", "", "LU", "LUKK"), "ME": ("モンテネグロ", "", "LY", "LYPG"),
    "NL": ("オランダ", "州", "EH", "EHAM"), "MK": ("北マケドニア", "", "LW", "LWSK"),
    "NO": ("ノルウェー", "県", "EN", "ENGM"), "PL": ("ポーランド", "県", "EP", "EPWA"),
    "PT": ("ポルトガル", "県", "LP", "LPPT"), "RO": ("ルーマニア", "県", "LR", "LROP"),
    "RU": ("ロシア", "連邦構成主体", "U[A-Z]|X[A-Z]", "UUEE"), "SM": ("サンマリノ", "", "LI", "LIKD"),
    "RS": ("セルビア", "郡", "LY", "LYBE"), "SK": ("スロバキア", "県", "LZ", "LZIB"),
    "SI": ("スロベニア", "地方", "LJ", "LJLJ"), "ES": ("スペイン", "自治州", "LE|GC|GE|GS", "LEMD"),
    "SE": ("スウェーデン", "県", "ES", "ESSA"), "CH": ("スイス", "州", "LS", "LSZH"),
    "TR": ("トルコ", "県", "LT", "LTFM"), "UA": ("ウクライナ", "州", "UK", "UKBB"),
}
# 南北アメリカ。独立国と、大陸にあるフランス領ギアナ、グリーンランド。カリブ海などのほかの海外領土は入れない
AMERICAS = {
    "北米": {
        "CA": ("カナダ", "州・準州", "C[A-Z]", "CYYZ"), "MX": ("メキシコ", "州", "MM", "MMMX"), "GL": ("グリーンランド", "", "BG", "BGGH")},
    "中米・カリブ海": {
        "GT": ("グアテマラ", "県", "MG", "MGGT"), "BZ": ("ベリーズ", "州", "MZ", "MZBZ"), "SV": ("エルサルバドル", "県", "MS", "MSLP"),
        "HN": ("ホンジュラス", "県", "MH", "MHSC"), "NI": ("ニカラグア", "県", "MN", "MNMG"), "CR": ("コスタリカ", "州", "MR", "MROC"),
        "PA": ("パナマ", "県・自治区", "MP", "MPTO"), "CU": ("キューバ", "州", "MU", "MUHA"), "JM": ("ジャマイカ", "教区", "MK", "MKJP"),
        "HT": ("ハイチ", "県", "MT", "MTPP"), "DO": ("ドミニカ共和国", "州", "MD", "MDSD"), "BS": ("バハマ", "地区", "MY", "MYNN"),
        "BB": ("バルバドス", "", "TB", "TBPB"), "TT": ("トリニダード・トバゴ", "", "TT", "TTPP"), "GD": ("グレナダ", "", "TG", "TGPY"),
        "LC": ("セントルシア", "", "TL", "TLPL"), "VC": ("セントビンセント・グレナディーン", "", "TV", "TVSA"),
        "DM": ("ドミニカ国", "", "TD", "TDPD"), "AG": ("アンティグア・バーブーダ", "", "TA", "TAPA"),
        "KN": ("セントクリストファー・ネイビス", "", "TK", "TKPK")},
    "南米": {
        "CO": ("コロンビア", "県", "SK|SQ", "SKBO"), "VE": ("ベネズエラ", "州", "SV", "SVMI"), "GY": ("ガイアナ", "州", "SY", "SYCJ"),
        "SR": ("スリナム", "地方", "SM", "SMJP"), "GF": ("フランス領ギアナ", "", "SO", "SOCA"), "BR": ("ブラジル", "州", "S[BDIJNSW]", "SBGR"),
        "EC": ("エクアドル", "県", "SE", "SEQM"), "PE": ("ペルー", "県", "SP", "SPIM"), "BO": ("ボリビア", "県", "SL", "SLLP"),
        "PY": ("パラグアイ", "県", "SG", "SGAS"), "CL": ("チリ", "州", "SC", "SCEL"), "AR": ("アルゼンチン", "州", "SA", "SAEZ"),
        "UY": ("ウルグアイ", "県", "SU", "SUMU")},
}
# アジア・アフリカ・オセアニア。空港の無いパレスチナと、ニューカレドニアなどの海外領土は入れない
ASIA_AFRICA_OCEANIA = {
    "東アジア": {
        "CN": ("中国", "省・自治区・市", "Z[BGHJLPSUWY]", "ZBAA"), "KR": ("韓国", "道・市", "RK", "RKSI"), "KP": ("北朝鮮", "道・市", "ZK", "ZKPY"),
        "MN": ("モンゴル", "県", "ZM", "ZMCK"), "TW": ("台湾", "県・市", "RC", "RCTP"), "HK": ("香港", "", "VH", "VHHH"), "MO": ("マカオ", "", "VM", "VMMC")},
    "東南アジア": {
        "VN": ("ベトナム", "省・市", "VV", "VVNB"), "LA": ("ラオス", "県", "VL", "VLVT"), "KH": ("カンボジア", "州", "VD", "VDTI"),
        "TH": ("タイ", "県", "VT", "VTBS"), "MM": ("ミャンマー", "州・管区", "VY", "VYYY"), "MY": ("マレーシア", "州", "W[BM]", "WMKK"),
        "SG": ("シンガポール", "", "WS", "WSSS"), "BN": ("ブルネイ", "", "WB", "WBSB"), "ID": ("インドネシア", "州", "W[AIR]", "WIII"),
        "PH": ("フィリピン", "地方", "RP", "RPLL"), "TL": ("東ティモール", "", "WP", "WPDL")},
    "南アジア": {
        "IN": ("インド", "州・連邦直轄領", "V[AEIO]", "VIDP"), "PK": ("パキスタン", "州", "OP", "OPIS"), "BD": ("バングラデシュ", "管区", "VG", "VGHS"),
        "LK": ("スリランカ", "県", "VC", "VCBI"), "NP": ("ネパール", "県", "VN", "VNKT"), "BT": ("ブータン", "", "VQ", "VQPR"),
        "MV": ("モルディブ", "地域", "VR", "VRMM"), "AF": ("アフガニスタン", "州", "OA", "OAKB")},
    "中央アジア": {
        "KZ": ("カザフスタン", "州", "UA", "UACC"), "UZ": ("ウズベキスタン", "州", "UZ|UT", "UZTT"), "TM": ("トルクメニスタン", "州", "UT", "UTAA"),
        "KG": ("キルギス", "州", "U[AC]", "UCFM"), "TJ": ("タジキスタン", "州", "UT", "UTDD")},
    "中東・コーカサス": {
        "GE": ("ジョージア", "州", "UG", "UGTB"), "AM": ("アルメニア", "地方", "UD", "UDYZ"), "AZ": ("アゼルバイジャン", "", "UB", "UBBB"),
        "IR": ("イラン", "州", "OI", "OIIE"), "IQ": ("イラク", "県", "OR", "ORBI"), "SY": ("シリア", "県", "OS", "OSDI"), "LB": ("レバノン", "", "OL", "OLBA"),
        "JO": ("ヨルダン", "県", "OJ", "OJAI"), "IL": ("イスラエル", "地区", "LL", "LLBG"), "SA": ("サウジアラビア", "州", "OE", "OERK"),
        "YE": ("イエメン", "県", "OY", "OYSN"), "OM": ("オマーン", "行政区", "OO", "OOMS"), "AE": ("アラブ首長国連邦", "首長国", "OM", "OMDB"),
        "QA": ("カタール", "", "OT", "OTHH"), "BH": ("バーレーン", "", "OB", "OBBI"), "KW": ("クウェート", "", "OK", "OKKK")},
    "北アフリカ": {
        "EG": ("エジプト", "県", "HE", "HECA"), "LY": ("リビア", "県", "HL", "HLLM"), "TN": ("チュニジア", "", "DT", "DTTA"),
        "DZ": ("アルジェリア", "県", "DA", "DAAG"), "MA": ("モロッコ", "地方", "GM", "GMMN"), "EH": ("西サハラ", "", "G[MS]", "GMML"),
        "SD": ("スーダン", "州", "HS", "HSSK")},
    "西アフリカ": {
        "MR": ("モーリタニア", "州", "GQ", "GQNO"), "ML": ("マリ", "州", "GA", "GABS"), "NE": ("ニジェール", "州", "DR", "DRRN"),
        "SN": ("セネガル", "州", "GO", "GOBD"), "GM": ("ガンビア", "", "GB", "GBYD"), "GW": ("ギニアビサウ", "", "GG", "GGOV"),
        "GN": ("ギニア", "州", "GU", "GUCY"), "SL": ("シエラレオネ", "州", "GF", "GFLL"), "LR": ("リベリア", "郡", "GL", "GLRB"),
        "CI": ("コートジボワール", "州", "DI", "DIAP"), "GH": ("ガーナ", "州", "DG", "DGAA"), "TG": ("トーゴ", "州", "DX", "DXXX"),
        "BJ": ("ベナン", "県", "DB", "DBBB"), "BF": ("ブルキナファソ", "地方", "DF", "DFFD"), "NG": ("ナイジェリア", "州", "DN", "DNAA"),
        "CV": ("カーボベルデ", "", "GV", "GVNP")},
    "中部アフリカ": {
        "TD": ("チャド", "州", "FT", "FTTJ"), "CM": ("カメルーン", "州", "FK", "FKYS"), "CF": ("中央アフリカ", "州", "FE", "FEFF"),
        "GQ": ("赤道ギニア", "県", "FG", "FGSL"), "GA": ("ガボン", "州", "FO", "FOOL"), "CG": ("コンゴ共和国", "地方", "FC", "FCBB"),
        "CD": ("コンゴ民主共和国", "州", "FZ", "FZAA"), "ST": ("サントメ・プリンシペ", "", "FP", "FPST"), "AO": ("アンゴラ", "州", "FN", "FNLU")},
    "東アフリカ": {
        "SS": ("南スーダン", "州", "H[SJ]", "HJJJ"), "ER": ("エリトリア", "地方", "HH", "HHAS"), "ET": ("エチオピア", "州", "HA", "HAAB"),
        "DJ": ("ジブチ", "", "H[DF]", "HDAM"), "SO": ("ソマリア", "州", "HC", "HCMM"), "UG": ("ウガンダ", "地域", "HU", "HUEN"),
        "KE": ("ケニア", "州", "HK", "HKJK"), "TZ": ("タンザニア", "州", "HT", "HTDA"), "RW": ("ルワンダ", "", "HR", "HRYR"),
        "BI": ("ブルンジ", "", "HB", "HBBA"), "MG": ("マダガスカル", "州", "FM", "FMMI"), "KM": ("コモロ", "", "FM", "FMCH"),
        "MU": ("モーリシャス", "島", "FI", "FIMP"), "SC": ("セーシェル", "諸島", "FS", "FSIA")},
    "南部アフリカ": {
        "MW": ("マラウイ", "州", "FW", "FWKI"), "ZM": ("ザンビア", "州", "FL", "FLKK"), "MZ": ("モザンビーク", "州", "FQ", "FQMA"),
        "ZW": ("ジンバブエ", "州", "FV", "FVRG"), "BW": ("ボツワナ", "地区", "FB", "FBSK"), "NA": ("ナミビア", "州", "FY", "FYWH"),
        "ZA": ("南アフリカ", "州", "FA", "FAOR"), "LS": ("レソト", "", "FX", "FXMM"), "SZ": ("エスワティニ", "", "FD", "FDSK")},
    "オセアニア": {
        "AU": ("オーストラリア", "州", "Y[A-Z]", "YSSY"), "NZ": ("ニュージーランド", "地方", "NZ", "NZAA"), "PG": ("パプアニューギニア", "州", "AY", "AYPY"),
        "FJ": ("フィジー", "地域", "NF", "NFFN"), "SB": ("ソロモン諸島", "州", "AG", "AGGH"), "VU": ("バヌアツ", "州", "NV", "NVVV"),
        "WS": ("サモア", "", "NS", "NSFA"), "TO": ("トンガ", "", "NF", "NFTF"), "TV": ("ツバル", "", "NG", "NGFU"), "KI": ("キリバス", "諸島", "NG|PL|PC", "NGTA"),
        "NR": ("ナウル", "", "AN", "ANYN"), "MH": ("マーシャル諸島", "", "PK", "PKMJ"), "FM": ("ミクロネシア連邦", "州", "PT", "PTPN"),
        "PW": ("パラオ", "", "PT", "PTRO"), "CK": ("クック諸島", "", "NC", "NCRG"), "NU": ("ニウエ", "", "NI", "NIUE")},
}
# 小さな島ばかりなので、輪郭を簡略化しない国
ATOLLS = {"KI", "MU", "SC", "MV", "MH", "FM", "TV", "TO", "PW", "CK", "NR"}
AAO = {c for g in ASIA_AFRICA_OCEANIA.values() for c in g}
# 離れた島などを左下や右下の空いた所に描く国。(州の id, 配置 (左, 上, 横幅))
INSETS = {"NO": [("NO-21", (600, 800, 330))], "ES": [("ES-CN", (640, 800, 330))],
          "PT": [("PT-20", (-1150, 1250, 950)), ("PT-30", (-650, 1850, 250))],
          "EC": [("EC-W", (-560, 250, 460))], "CL": [("CL-IP", (-280, 1000, 200)), ("CL-JF", (-280, 1500, 200))],
          "NZ": [("NZ-CIT", (820, 950, 180))], "KI": [("KI-L", (1100, 0, 500)), ("KI-P", (1100, 1100, 400))],
          "MU": [("MU-R", (1060, 100, 300)), ("MU-A", (1130, 600, 160))], "SC": [("SC-O", (1080, 0, 900))],
          "MV": [("MV-N", (-1050, 0, 900)), ("MV-S", (1150, 0, 900))]}
# 島の集まりを、緯度と経度の範囲でいくつかの地域に分ける国。(id, 日本語名, 現地名, 条件)。条件は上から順に見る
ISLES = {
    "KI": [("KI-G", "ギルバート諸島", "Gilbert Islands", lambda x, y: x > 0), ("KI-P", "フェニックス諸島", "Phoenix Islands", lambda x, y: x < -165),
           ("KI-L", "ライン諸島", "Line Islands", lambda x, y: True)],
    "MU": [("MU-R", "ロドリゲス島", "Rodrigues", lambda x, y: x > 60), ("MU-A", "アガレガ諸島", "Agaléga", lambda x, y: y > -15),
           ("MU-M", "モーリシャス島", "Mauritius", lambda x, y: True)],
    "SC": [("SC-I", "内側の諸島", "Inner Islands", lambda x, y: x > 55 and y > -5), ("SC-O", "外側の諸島", "Outer Islands", lambda x, y: True)],
    "MV": [("MV-N", "北部の環礁", "Northern Atolls", lambda x, y: y > 4.75), ("MV-C", "中部の環礁", "Central Atolls", lambda x, y: y > 2.4),
           ("MV-S", "南部の環礁", "Southern Atolls", lambda x, y: True)],
}
# 元のデータで、ほかの空港と同じ場所が二重に登録されているもの
SAME = {"CA-1292", "MX-2118"}
NEW = {c for g in AMERICAS.values() for c in g} | AAO
INSET_NOTE = {"NO": "スヴァールバル諸島とヤンマイエン島", "ES": "カナリア諸島", "PT": "アゾレス諸島とマデイラ諸島",
              "EC": "ガラパゴス諸島", "CL": "イースター島とファン・フェルナンデス諸島",
              "NZ": "チャタム諸島", "KI": "フェニックス諸島とライン諸島", "MU": "ロドリゲス島とアガレガ諸島", "SC": "外側の諸島", "MV": "北部と南部の環礁"}
OTHERS = {c: (*v, area) for area, g in {"ヨーロッパ": EUROPE, **AMERICAS, **ASIA_AFRICA_OCEANIA}.items() for c, v in g.items()}
for c, (ja, unit, icao, dep, area) in OTHERS.items():
    COUNTRIES[c] = dict(ja=ja, unit=unit or "地域", icao=f"(?:{icao})[A-Z]{{2}}", dep=dep, tiers=T3, on=[1, 2], area=area, near=True,
                        credit=NE + ("国境と地域の分け方は地図データのままで、最新でないものがあります。" if c in AAO else "") + (INSET_NOTE[c] + "は位置と縮尺を変えて描いています。" if c in INSETS else ""))
# 小さな飛行場がとても多いので、アメリカと同じ分け方にする
COUNTRIES["TW"]["credit"] += "東沙島と太平島は実際より台湾に寄せて描いています。"
for c in ("BR", "AU", "ID", "PG", "ZA"):
    COUNTRIES[c]["tiers"] = T4
WHOLE = {c for c, v in OTHERS.items() if not v[1]}
# 1つの州の中の離れた島を別の地域にする。(元の州, 新しい id, 日本語名, 現地名, 経度の範囲)
SPLIT = [("CL-VS", "CL-IP", "イースター島", "Isla de Pascua", (-120, -100)),
         ("CL-VS", "CL-JF", "ファン・フェルナンデス諸島など", "Archipiélago Juan Fernández", (-85, -77))]
# 空港が無く、入れると本土が小さくなる離れた島の輪郭を省く。国: (経度の範囲, 緯度の範囲) の外を省く
CLIP = {"BR": ((-75, -31), (-35, 6)), "CR": ((-86.5, -82), (8, 12)), "VE": ((-74, -59), (0, 13)), "CO": ((-82.5, -66), (-5, 13.7)),
        "CL": ((-120, -66), (-57, -17)), "ZA": ((16, 33), (-35, -22)), "PW": ((133, 135), (6, 9))}
# Natural Earth の region でまとめる国
GROUPS = {
    "LV": {"Kurzeme": "クルゼメ", "Latgale": "ラトガレ", "Riga": "リガ", "Vidzeme": "ヴィゼメ", "Zemgale": "ゼムガレ"},
    "HU": {"Central Hungary": "中央ハンガリー", "Central Transdanubia": "中央ドナウ川西岸", "Great Southern Plain": "南部大平原",
           "Northern Great Plain": "北部大平原", "Northern Hungary": "北部ハンガリー", "Southern Transdanubia": "南ドナウ川西岸",
           "Western Transdanubia": "西ドナウ川西岸"},
    "IE": {"Border": "ボーダー", "Dublin": "ダブリン", "Mid-East": "ミッドイースト", "Mid-West": "ミッドウェスト",
           "Midlands": "ミッドランズ", "South-East": "サウスイースト", "South-West": "サウスウェスト", "West": "ウェスト"},
    "SI": {"Obalno-kraška": "沿岸カルスト", "Pomurska": "ポムルスカ", "Gorenjska": "ゴレンスカ", "Goriška": "ゴリシュカ",
           "Podravska": "ポドラウスカ", "Koroška": "コロシュカ", "Savinjska": "サヴィニスカ", "Spodnjeposavska": "ポサウスカ",
           "Jugovzhodna Slovenija": "南東スロベニア", "Notranjsko-kraška": "ノトランスカ＝カルスト",
           "Osrednjeslovenska": "中央スロベニア", "Zasavska": "ザサウスカ"},
    "ES": {"Ceuta": "セウタ", "Melilla": "メリリャ", "Foral de Navarra": "ナバーラ", "País Vasco": "バスク", "Aragón": "アラゴン",
           "Cataluña": "カタルーニャ", "Extremadura": "エストレマドゥーラ", "Andalucía": "アンダルシア", "Galicia": "ガリシア",
           "Castilla y León": "カスティーリャ・イ・レオン", "Valenciana": "バレンシア", "Murcia": "ムルシア", "Asturias": "アストゥリアス",
           "Cantabria": "カンタブリア", "Canary Is.": "カナリア諸島", "Islas Baleares": "バレアレス諸島", "La Rioja": "ラ・リオハ",
           "Castilla-La Mancha": "カスティーリャ＝ラ・マンチャ", "Madrid": "マドリード"},
    "PH": {"National Capital Region": "マニラ首都圏", "Central Luzon (Region III)": "中部ルソン", "Eastern Visayas (Region VIII)": "東ビサヤ",
           "Western Visayas (Region VI)": "西ビサヤ", "Northern Mindanao (Region X)": "北ミンダナオ", "Bicol (Region V)": "ビコール",
           "Central Visayas (Region VII)": "中部ビサヤ", "Cordillera Administrative Region (CAR)": "コルディリェラ",
           "Autonomous Region in Muslim Mindanao (ARMM)": "ムスリム・ミンダナオ", "MIMAROPA (Region IV-B)": "ミマロパ",
           "CALABARZON (Region IV-A)": "カラバルソン", "Cagayan Valley (Region II)": "カガヤン・バレー", "Davao (Region XI)": "ダバオ",
           "Dinagat Islands (Region XIII)": "カラガ", "SOCCSKSARGEN (Region XII)": "ソクサージェン", "Ilocos (Region I)": "イロコス",
           "Zamboanga Peninsula (Region IX)": "サンボアンガ半島"},
    "GN": {"Nzérékoré": "ンゼレコレ州", "Kindia": "キンディア州", "Kankan": "カンカン州", "Boke": "ボケ州", "Labé": "ラベ州",
           "Faranah": "ファラナ州", "Mamou": "マムー州", "Conakry": "コナクリ"},
    "BF": {"Boucle du Mouhoun": "ブクル・デュ・ムウン", "Est": "東部", "Sud-Ouest": "南西部", "Sahel": "サヘル", "Nord": "北部",
           "Centre-Ouest": "中西部", "Hauts-Bassins": "オー・バサン", "Centre-Est": "中東部", "Centre-Sud": "中南部",
           "Plateau-Central": "中央高原", "Centre-Nord": "中北部", "Cascades": "カスカード", "Centre": "中央"},
    "UG": {"Eastern": "東部", "Northern": "北部", "Western": "西部", "Central": "中央"},
    "MW": {"Southern": "南部州", "Central": "中部州", "Northern": "北部州"},
}
# Natural Earth の日本語名の直し
FIX = {"CZ-PL": "プルゼニ州", "CZ-ZL": "ズリン州", "RU-ALT": "アルタイ地方", "UA-30": "キーウ", "UA-32": "キーウ州",
       "UA-51": "オデーサ州", "LT-AL": "アリートゥス県", "RS-13": "ポモラヴリェ郡",
       "CA-BC": "ブリティッシュコロンビア州", "CA-NB": "ニューブランズウィック州", "CA-NL": "ニューファンドランド・ラブラドール州",
       "PA-KY": "グナ・ヤラ自治区", "PA-NB": "ノベ・ブグレ自治区", "PE-LIM": "リマ県", "CL-AI": "アイセン州", "CL-MA": "マガジャネス州",
       "CL-LI": "オイギンス州", "NI-AN": "北カリブ海岸自治地域", "NI-AS": "南カリブ海岸自治地域",
       "DO-05": "ダハボン州", "DO-07": "エリアス・ピーニャ州", "DO-04": "バラオナ州", "DO-25": "サンティアゴ州", "DO-01": "国家地区",
       "DO-23": "サン・ペドロ・デ・マコリス州", "BO-L": "ラパス県",
       "GY-ES": "エセキボ諸島＝西デメララ州", "GY-PT": "ポタロ＝シパルニ州", "GY-BA": "バリマ＝ワイニ州", "GY-DE": "デメララ＝マハイカ州",
       "SR-SI": "シパリウィニ地方", "SR-NI": "ニッケリー地方", "SR-MA": "マロワイネ地方", "SR-CR": "コロニー地方", "SR-SA": "サラマッカ地方",
       "SR-WA": "ワニカ地方", "SR-CM": "コメワイネ地方", "SR-PR": "パラ地方", "SR-BR": "ブロコポンド地方",
       "BS-MG": "マヤグアナ島", "BS-AK": "アクリンズ島", "BS-SE": "サウス・エルーセラ",
       "KR-42": "江原特別自治道", "KR-45": "全北特別自治道", "KP-01": "平壌市",
       "VN-39": "ドンナイ省", "VN-53": "バックカン省", "VN-66": "フンイエン省", "VN-DN": "ダナン市", "VN-HP": "ハイフォン市", "VN-HN": "ハノイ市", "VN-CT": "カントー市",
       "LA-VI": "ヴィエンチャン都・県", "ID-JK": "ジャカルタ首都特別州", "IN-OR": "オディシャ州", "IN-TG": "テランガーナ州",
       "IN-DH": "ダードラー・ナガル・ハヴェーリーとダマン・ディーウ", "PK-GB": "ギルギット・バルティスタン", "PK-TA": "旧連邦直轄部族地域",
       "BD-F": "ロンプール管区", "BD-E": "ラジシャヒ管区", "BD-D": "クルナ管区", "LK-21": "キャンディ県", "LK-44": "ヴァヴニヤ県", "NP-KO": "コシ県",
       "AF-PAR": "パルヴァーン州・パンジシール州", "AF-URU": "ウルーズガーン州・ダーイクンディー州",
       "KZ-ALA": "アルマトイ州", "KZ-AST": "アスタナ", "KZ-KZY": "クズロルダ州", "KZ-YUZ": "トルキスタン州", "TM-D": "ダショグズ州", "KG-O": "オシ州",
       "TJ-SU": "ソグド州", "IR-07": "テヘラン州・アルボルズ州", "SY-QU": "クネイトラ県",
       "YE-SD": "サアダ県", "YE-SN": "サヌア県", "YE-SA": "サヌア市", "YE-DA": "ダーリウ県",
       "OM-BA": "北バーティナ行政区", "OM-BJ": "南バーティナ行政区", "OM-SH": "南シャルキーヤ行政区", "OM-SS": "北シャルキーヤ行政区", "OM-BU": "ブライミ行政区",
       "OM-MU": "ムサンダム行政区", "OM-ZU": "ドファール行政区", "OM-MA": "マスカット行政区",
       "AE-SH": "シャルジャ", "AE-DU": "ドバイ", "AE-RK": "ラス・アル・ハイマ", "AE-UQ": "ウンム・アル・カイワイン", "AE-AJ": "アジュマン",
       "LY-GD": "ガダーミス県", "LY-AJ": "アジュダービヤー県", "LY-WS": "ワーディー・シャーティ県", "LY-TN": "トリポリ県", "LY-QB": "クッバ県",
       "LY-BA": "ベンガジ県", "LY-MZ": "ミズダ県", "LY-WD": "ワーディー・ハヤート県", "MA-16": "ダフラ州",
       "SD-DS": "南・東ダルフール州", "ET-SN": "南部諸民族州", "LR-X1~": "バポル郡", "CI-06": "モンターニュ州", "CI-05": "中コモエ州", "CI-13": "南コモエ州",
       "MZ-L": "マプート州", "NA-CA": "ザンベジ州", "BW-CE": "セントラル地区", "ZW-HA": "ハラレ", "KE-110": "ナイロビ",
       "MG-M": "マハジャンガ州", "MG-D": "アンツィラナナ州", "MG-A": "トアマシナ州", "MG-F": "フィアナランツォア州", "MG-U": "トゥリアラ州", "MG-T": "アンタナナリボ州",
       "AU-NSW": "ニューサウスウェールズ州", "AU-ACT": "首都特別地域", "AU-NT": "ノーザンテリトリー", "NZ-WGN": "ウェリントン地方",
       "NZ-MWT": "マナワツ・ワンガヌイ地方", "NZ-NSN": "ネルソン地方", "NZ-BOP": "ベイ・オブ・プレンティ地方",
       "SB-CH": "西部州・チョイスル州", "SB-CT": "ホニアラ", "SO-X11~": "ソマリランド"}
# ほかの地域に入れる細かい区画と、輪郭を省く区画 (None)
MERGE = {"SY-X01~": "SY-QU", "AU-X02~": "AU-NSW", "-99-X05~": "KZ-KZY", "-99-X11~": "SO-X11~", "AU-X03~": None, "AU-X04~": None, "CN-X01~": None,
         "AE-X01~": None, "AE-X02~": None, **{f"NZ-X0{n}~": None for n in (1, 3, 4, 5, 6, 7)}}
# Natural Earth は古い県のままなので、いまの県にまとめ直す
NO_NEW = {"01": ("31", "エストフォル県"), "02": ("32", "アーケシュフース県"), "03": ("03", "オスロ"), "04": ("34", "インランデ県"),
          "05": ("34", "インランデ県"), "06": ("33", "ブスケルー県"), "07": ("39", "ヴェストフォル県"), "08": ("40", "テレマルク県"),
          "09": ("42", "アグデル県"), "10": ("42", "アグデル県"), "11": ("11", "ローガラン県"), "12": ("46", "ヴェストラン県"),
          "14": ("46", "ヴェストラン県"), "15": ("15", "ムーレ・オ・ロムスダール県"), "16": ("50", "トロンデラーグ県"),
          "17": ("50", "トロンデラーグ県"), "18": ("18", "ヌールラン県"), "19": ("55", "トロムス県"), "20": ("56", "フィンマルク県"),
          "21": ("21", "スヴァールバル諸島とヤンマイエン島")}
# 離れすぎている空港の地図の位置
MOVED = {"RJAM": (985, None), "ENJA": (570, 1150), "RCLM": (60, 760), "RCSP": (60, 920)}
NO_KEEP = {f"NO-{k}" for k in NO_NEW if k < "21"}
GB = {"England": ("GB-ENG", "イングランド"), "Scotland": ("GB-SCT", "スコットランド"),
      "Wales": ("GB-WLS", "ウェールズ"), "Northern Ireland": ("GB-NIR", "北アイルランド")}
FR = {"ARA": "オーヴェルニュ＝ローヌ＝アルプ", "BFC": "ブルゴーニュ＝フランシュ＝コンテ", "BRE": "ブルターニュ",
      "CVL": "サントル＝ヴァル・ド・ロワール", "COR": "コルシカ島", "GES": "グラン・テスト", "HDF": "オー＝ド＝フランス",
      "IDF": "イル＝ド＝フランス", "NOR": "ノルマンディー", "NAQ": "ヌーヴェル＝アキテーヌ", "OCC": "オクシタニー",
      "PDL": "ペイ・ド・ラ・ロワール", "PAC": "プロヴァンス＝アルプ＝コート・ダジュール"}


def country_of(p):
    """Natural Earth の1件を、空港データの国の分け方に合わせる"""
    if p["iso_3166_2"] in ("UA-43", "UA-40"):
        return "UA"
    if p["iso_a2"] == "AX":
        return "FI"
    if p["iso_3166_2"] == "FR-GF":
        return "GF"
    if p["admin"] in ("Northern Cyprus", "Akrotiri Sovereign Base Area", "Dhekelia Sovereign Base Area"):
        return "CY"
    if p["admin"] in ("Somaliland", "Baykonur Cosmodrome"):
        return "SO" if p["admin"] == "Somaliland" else "KZ"
    return p["iso_a2"]


def region_of(c, p):
    """Natural Earth の1件が属する (州の id, 日本語名, 現地名)"""
    iso, ja = p["iso_3166_2"], p["name_ja"]
    if "split" in p:
        return p["split"]
    if iso in MERGE:
        iso = MERGE[iso]
        if not iso:
            return None
    if c == "GB":
        i, ja = GB[p["geonunit"]]
        return i, ja, p["geonunit"]
    if c == "FR":
        k = (p["region_cod"] or "").strip()[3:]
        return ("FR-" + k, FR[k], p["region"]) if p["geonunit"] == "France" else None
    if c == "US":
        return iso, re.sub(r"州$", "", ja), p["name"]
    if c in WHOLE:
        return c + "-0", COUNTRIES[c]["ja"], c
    if c in GROUPS:
        r = p["region"] or {"Machinga": "Southern"}.get(p["name"], "Northern")
        return "ES-CN" if r == "Canary Is." else f"{c}-g{sorted(GROUPS[c]).index(r)}", GROUPS[c][r], r
    if c == "FI" and p["iso_a2"] == "AX":
        return "FI-01", "オーランド諸島", "Åland"
    if c == "NO":
        n = NO_NEW.get(iso[3:])
        return ("NO-" + n[0], n[1], n[1]) if n else None
    if c == "NL" and iso.startswith("NL-BQ") or not p["name"]:
        return None
    return iso, FIX.get(iso) or ja or p["name"], p["name"]


def lon_in(c, lon):
    """経度180度をまたぐフィジーは、東経178度を 0 とした経度で扱う (mapshaper が180度を超える経度を読めないため)"""
    return round(lon % 360 - 178, 6) if c == "FJ" else lon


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


def auto_maps(c, features):
    """真ん中を中心にした投影を国ごとに決める"""
    parts = [(None, None)] + INSETS.get(c, [])
    out, away = [], {i for i, _ in INSETS.get(c, [])}
    for only, box in parts:
        cond = (lambda r, only=only: r == only) if only else (lambda r: r not in away)
        bs = []
        for f in features:
            r = region_of(c, f["properties"]) if country_of(f["properties"]) == c else None
            if r and cond(r[0]):
                bs.append(shape(f["geometry"]).bounds)
        x0, y0, x1, y1 = min(b[0] for b in bs), min(b[1] for b in bs), max(b[2] for b in bs), max(b[3] for b in bs)
        proj = f"+proj=laea +lat_0={(y0 + y1) / 2:.2f} +lon_0={(x0 + x1) / 2:.2f} +ellps=WGS84"
        isl = "1km2"
        if c == "RU":
            proj, isl = "+proj=aea +lat_1=50 +lat_2=70 +lat_0=60 +lon_0=100 +ellps=WGS84", "400km2"
        elif c in ("NO", "SE", "FI") and not only:
            isl = "25km2"
        elif c == "GR":
            isl = "10km2"
        elif c in ATOLLS:
            isl = "0.01km2"
        elif c in ("CN", "ID", "AU", "IN", "PH", "PG", "NZ", "MM") and not only:
            isl = {"AU": "100km2", "CN": "60km2", "ID": "25km2", "IN": "3km2"}.get(c, "8km2")
        elif c == "CA":
            proj, isl = "+proj=lcc +lat_1=49 +lat_2=77 +lat_0=63 +lon_0=-92 +ellps=WGS84", "400km2"
        elif c in ("GL", "CL", "AR", "BR") and not only:
            isl = "60km2"
        out.append((cond, proj, "100%" if c in ATOLLS else "resolution=1000x4500" if c == "CL" and not only else "resolution=1400x1400" if c in ("RU", "CA", "BR", "AR", "CN", "ID", "AU", "IN") else "resolution=700x700", isl, box))
    return out


def locator(c, features):
    """空港の緯度経度から州の id を返す関数。海沿いで外に出た空港はいちばん近い州にする"""
    geoms, ids = [], []
    for f in features:
        r = region_of(c, f["properties"]) if country_of(f["properties"]) == c else None
        if r:
            geoms.append(shape(f["geometry"]))
            ids.append(r[0])
    tree = STRtree(geoms)
    return lambda lat, lon: ids[tree.nearest(Point(lon, lat))]


def build_map(c, conf, features, mapshaper):
    """(州の一覧, 州id→(緯度, 経度)→座標 の関数, 高さ)"""
    regs, place, height = [], {}, 0
    for cond, proj, simp, isl, box in conf.get("maps") or auto_maps(c, features):
        fs, names = [], {}
        for f in features:
            r = region_of(c, f["properties"]) if country_of(f["properties"]) == c else None
            if r and (cond is None or cond(r[0])):
                if r[0] not in names or f["properties"]["iso_3166_2"] not in MERGE:
                    names[r[0]] = r[1:]
                fs.append({"type": "Feature", "properties": {"id": r[0]}, "geometry": f["geometry"]})
        with tempfile.TemporaryDirectory() as d:
            src, dst = Path(d) / "a.json", Path(d) / "b.json"
            src.write_text(json.dumps({"type": "FeatureCollection", "features": fs}))
            subprocess.run([mapshaper, str(src), "-dissolve", "id", "-proj", proj, "-filter-islands", "min-area=" + isl,
                            "-simplify", *simp.split(), "keep-shapes", "-o", str(dst), "format=geojson"], check=True, capture_output=True)
            shapes = json.loads(dst.read_text())["features"]
        gone = [s["properties"]["id"] for s in shapes if not s["geometry"]]
        assert not gone, f"{gone} の島が全部省かれた。省く島の大きさ {isl} を小さくする"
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
            place[i] = lambda lat, lon, tr=tr, to_xy=to_xy: to_xy(tr.transform(lon_in(c, lon), lat))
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
    for f in features:  # ヤンマイエン島は本土の県に入っていて、本土の地図が小さくなるので輪郭を省く
        g = f["geometry"]
        if f["properties"]["iso_a2"] == "NO" and f["properties"]["iso_3166_2"] in NO_KEEP and g["type"] == "MultiPolygon":
            g["coordinates"] = [p for p in g["coordinates"] if p[0][0][0] > 0]
    for c, ((x0, x1), (y0, y1)) in CLIP.items():
        for f in features:
            g = f["geometry"]
            if f["properties"]["iso_a2"] == c:
                if g["type"] == "Polygon":
                    g.update(type="MultiPolygon", coordinates=[g["coordinates"]])
                g["coordinates"] = [p for p in g["coordinates"] if x0 < p[0][0][0] < x1 and y0 < p[0][0][1] < y1]
    for src, i, ja, name, (x0, x1) in SPLIT:
        f = next(f for f in features if f["properties"]["iso_3166_2"] == src)
        away = [p for p in f["geometry"]["coordinates"] if x0 < p[0][0][0] < x1]
        f["geometry"]["coordinates"] = [p for p in f["geometry"]["coordinates"] if p not in away]
        features.append({"type": "Feature", "properties": {**f["properties"], "iso_3166_2": i, "split": (i, ja, name)},
                         "geometry": {"type": "MultiPolygon", "coordinates": away}})
    # Natural Earth のモロッコは西サハラを含むので、空港データに合わせて北緯27度40分で分ける
    line = 27.6667
    south = []
    for f in features:
        if f["properties"]["iso_a2"] == "MA":
            g = shape(f["geometry"]).buffer(0)
            f["geometry"], cut = mapping(g.intersection(rect(-20, line, 0, 40))), g.intersection(rect(-20, 0, 0, line))
            if not cut.is_empty:
                south.append({"type": "Feature", "properties": {**f["properties"], "iso_a2": "EH"}, "geometry": mapping(cut)})
        elif f["properties"]["iso_a2"] == "FJ":
            g = f["geometry"]
            ps = g["coordinates"] if g["type"] == "MultiPolygon" else [g["coordinates"]]
            f["geometry"] = {"type": "MultiPolygon", "coordinates": [[[[lon_in("FJ", x), y] for x, y in r] for r in p] for p in ps]}
        elif f["properties"]["iso_a2"] in ISLES:
            g = f["geometry"]
            by = collections.defaultdict(list)
            for p in g["coordinates"] if g["type"] == "MultiPolygon" else [g["coordinates"]]:
                by[next(k[:3] for k in ISLES[f["properties"]["iso_a2"]] if k[3](*p[0][0]))].append(p)
            south += [{"type": "Feature", "properties": {**f["properties"], "split": k}, "geometry": {"type": "MultiPolygon", "coordinates": v}}
                      for k, v in by.items()]
            f["geometry"] = None
    features = [f for f in features + south if f["geometry"] and f["geometry"]["coordinates"]]
    runways = collections.defaultdict(list)
    with open(runways_csv, encoding="utf-8") as fh:
        for r in csv.DictReader(fh):
            if r["closed"] != "1" and r["length_ft"]:
                runways[r["airport_ref"]].append((int(r["length_ft"]), surface(r["surface"])))
    rows = collections.defaultdict(list)
    with open(airports_csv, encoding="utf-8") as fh:
        for r in csv.DictReader(fh):
            if r["type"].endswith("_airport") and not (r["iso_country"] in NEW and "uplicate" in r["name"]) and r["ident"] not in SAME:
                rows[r["iso_country"]].append(r)
    (HERE / "data").mkdir(exist_ok=True)
    dump = lambda o: json.dumps(o, ensure_ascii=False, separators=(",", ":"))
    head = "// build_data.py で作る。手で直さない\n"
    fmt = "// [id, コード, IATA, 区分, 日本語名, 名前, 所在地, 州, 緯度, 経度, 地図x, 地図y, 最長滑走路(m), 路面, 標高(ft)]\n"
    summary = []
    with ThreadPoolExecutor(4) as ex:
        maps = dict(zip(COUNTRIES, ex.map(
            lambda c: italy_map() if c == "IT" else build_map(c, COUNTRIES[c], features, mapshaper), COUNTRIES)))
    for c, conf in COUNTRIES.items():
        regs, place, height = maps[c]
        if conf.get("near"):
            find = locator(c, features)
            for r in rows[c]:
                r["iso_region"] = find(float(r["latitude_deg"]), lon_in(c, float(r["longitude_deg"])))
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
            mx, my = MOVED.get(r["ident"], (None, None))
            x, y = mx or x, my or y
            ft, sf = max(runways[r["id"]], default=(0, ""))
            out.append([r["ident"], icao or r["local_code"] or r["ident"], r["iata_code"], tier, JA.get(icao, ""),
                        r["name"], r["municipality"], r["iso_region"], round(lat, 5), round(lon, 5), x, y,
                        round(ft * 0.3048), sf, int(r["elevation_ft"]) if r["elevation_ft"] else None])
        out.sort(key=lambda r: (r[3], r[1]))
        # 州を選んだときに映す範囲。小笠原は離れすぎているので東京都の範囲には入れない
        for g in regs:
            pts = [tuple(map(float, p.split(","))) for p in re.findall(r"-?[\d.]+,-?[\d.]+", g["d"])]
            aps = [(r[10], r[11], r[8]) for r in out if r[7] == g["id"] and r[3] < last]
            if g["id"] == "JP-13":
                lim = max(a[1] for a in aps if a[2] > 33) + 5
                pts, aps = [p for p in pts if p[1] < lim], [a for a in aps if a[1] < lim]
            xs, ys = [p[0] for p in pts + aps], [p[1] for p in pts + aps]
            g["b"] = [min(xs), min(ys), max(xs), max(ys)]
        main_rows = [r for r in out if r[3] < last]
        more = [r for r in out if r[3] == last]
        # 本体の外に置いた島も入るようにする
        edge = lambda k, f: [f(g["b"]["xy".index(k)] - 10, g["b"]["xy".index(k) + 2] + 10) for g in regs]
        view = [min(0, min(r[10] for r in main_rows) - 15, *edge("x", min)), min(0, min(r[11] for r in main_rows) - 15, *edge("y", min)),
                max(1000, max(r[10] for r in main_rows) + 15, *edge("x", max)), max(height, max(r[11] for r in main_rows) + 18)]
        for r in more:  # 元のデータで州が間違っている空港が地図の外に出ないようにする
            r[10], r[11] = min(max(r[10], view[0] + 8), view[2] - 8), min(max(r[11], view[1] + 8), view[3] - 8)
        lines = lambda rs: "\n".join(dump(r) + "," for r in rs)
        (HERE / f"data/{c}.js").write_text(
            f"{head}DATA.{c} = {{\nview: {dump(view)},\nregions: [\n{lines(regs)}\n],\n{fmt}airports: [\n{lines(main_rows)}\n]}};\n", "utf-8")
        (HERE / f"data/{c}-more.js").write_text(f"{head}{fmt}MORE.{c} = [\n{lines(more)}\n];\n", "utf-8")
        n = collections.Counter(r[3] for r in out)
        dep = next((r[0] for r in out if r[0] == conf["dep"]), None) or next(r[0] for r in out if r[1] == conf["dep"])
        summary.append({"id": c, "ja": conf["ja"], "area": conf["area"], "unit": conf["unit"], "dep": dep, "on": conf["on"],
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
