// MSFS 2024 に登場する機体。記録には名前がそのまま保存されるので、いちど出した名前は変えない
// 出どころ: 公式フォーラムの機体一覧 (forums.flightsimulator.com/t/741340)、FSElite と Windows Central の版ごとの一覧、公式の更新情報
// [種類, 版ごとの名前]。版: S=スタンダード D=デラックス P=プレミアムデラックス A=アビエーター M=発売後の追加機体
const AIRCRAFT = [
["旅客機・貨物機", {
S: ["Airbus A310-300", "Airbus A320neo", "Airbus A321LR", "Airbus A330-200", "Airbus A330-300", "Airbus A330-300P2F", "Airbus A330-743L Beluga XL", "Boeing 737 MAX 8", "Boeing 747-8I", "Boeing 747-8F"],
D: ["Cessna 408 SkyCourier"],
P: ["Boeing 747-400 Global Supertanker", "Boeing 747-400 LCF Dreamlifter", "Boeing 787-10 Dreamliner", "Saab 340B"],
A: ["Antonov An-225 Mriya", "ATR 42-600", "ATR 72-600", "Boeing 707-320C", "Short SC.7 Skyvan"],
M: ["Antonov An-28", "Fokker F27 Friendship", "NAMC YS-11"]}],
["ビジネス機・ターボプロップ機", {
S: ["Beechcraft King Air 350i", "Cessna 208B Grand Caravan EX", "Cessna Citation CJ4", "Cirrus Vision SF50", "Daher TBM 930", "Pilatus PC-12 NGX"],
D: ["Cessna 404 Titan"],
P: ["Beechcraft King Air C90 GTX", "Cessna Citation Longitude", "Pilatus PC-24"],
A: ["Mitsubishi MU-2"],
M: ["Embraer Praetor 600", "Piper M600"]}],
["軽飛行機", {
S: ["Beechcraft Bonanza G36", "Cessna 152", "Cessna 172 Skyhawk (G1000)", "Cessna 400 Corvalis TT", "CGS Hawk Arrow II", "Diamond DA40 NG", "Diamond DA62", "Flight Design CTSL", "JMB VL-3", "Powrachute Sky Rascal", "Robin DR400-100 Cadet"],
D: ["Beechcraft Baron G58", "Cessna 172 Skyhawk", "Diamond DA40 TDI", "Diamond DV20"],
P: ["Cirrus SR22", "Pipistrel Virus SW 121"],
A: ["Beechcraft Bonanza V35", "Cessna 195 Businessliner", "Cessna T207A Turbo Stationair"],
M: ["CAP-4 Paulistinha", "Cessna 185F Skywagon", "Piper PA-28-236 Dakota"]}],
["ブッシュ機・水上機・作業機", {
S: ["AeroElvira Optica", "Air Tractor AT-802", "CubCrafters NXCub", "CubCrafters XCub", "De Havilland Canada CL-415", "De Havilland Canada DHC-2 Beaver", "De Havilland Canada DHC-6-300 Twin Otter", "Draco X", "Grumman G-21A Goose", "ICON A5", "Pilatus PC-6 B2 Porter", "Zlin Savage Cub"],
D: ["Cessna 188 AGTruck", "Dornier Seastar", "Grumman G-111 Albatross", "Grumman HU-16 Albatross"],
P: ["Zlin Savage Norden", "Zlin Shock Ultra"],
A: ["Antonov An-2", "De Havilland Canada DHC-4 Caribou"]}],
["曲技機・レース機", {
S: ["Aviat Pitts Special S1S", "Aviat Pitts Special S2S", "Extra 330LT", "MX Aircraft MXS-R", "Robin CAP 10", "Zivko Edge 540"],
D: ["Cessna 152 Aerobat"],
A: ["Gee Bee Model Z", "Gee Bee R-2"]}],
["軍用機・超音速機", {
S: ["Aero Vodochody L-39 Albatros", "Airbus A400M Atlas", "Boeing F/A-18E Super Hornet", "Fairchild Republic A-10 Thunderbolt II"],
P: ["Boeing C-17A Globemaster III"],
A: ["Dornier Do 31"],
M: ["Boom XB-1", "Northrop T-38A Talon"]}],
["歴史的な機体", {
S: ["Curtiss JN-4 Jenny", "Douglas DC-3", "Hughes H-4 Hercules", "North American P-51 Mustang", "North American T-6 Texan", "Ryan NYP Spirit of St. Louis", "Wright Flyer"],
A: ["Aero Ae-45", "Aero Ae-145", "Beechcraft Model 17 Staggerwing", "Beechcraft Model 18 Twin Beech", "Boeing 307 Stratoliner", "Curtiss C-46 Commando", "Dornier Do J Wal", "Dornier Do X", "Douglas C-47D Skytrain", "Focke-Wulf Fw 200 Condor", "Fokker F.VII", "Ford 4-AT Trimotor", "Junkers F 13", "Junkers Ju 52", "Latécoère 631", "Saab B 17A", "Savoia-Marchetti S.55"],
M: ["CAC Boomerang", "Heinkel He 70 Blitz"]}],
["ヘリコプター・オートジャイロ", {
S: ["Airbus H125", "Bell 407", "Erickson S-64F Air Crane", "Guimbal Cabri G2", "Magni Gyro M-24 Orion", "Robinson R66"],
P: ["Airbus H225", "Boeing CH-47D Chinook"],
A: ["Bell 47J Ranger", "Westland Scout", "Westland Wasp"],
M: ["Bell UH-1H Huey", "Eurocopter EC135"]}],
["グライダー・飛行船・気球", {
S: ["Airship Industries Skyship 600", "DG Aviation DG-1001E", "DG Aviation LS8-18", "FlyDoo Hot Air Balloon", "Hot Air Balloon", "Stemme S12G"],
P: ["Pipistrel Taurus M"],
A: ["Waco CG-4A"],
M: ["Goodyear Blimp"]}],
["電動機・空飛ぶクルマ", {
S: ["Archer Midnight", "Heart Aerospace ES-30", "Jetson One", "Joby S4", "Volocopter VoloCity"]}],
];
