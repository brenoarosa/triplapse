#!/usr/bin/env python3
"""
Travel Ticks — Multi-Trip Deterministic Mock Dataset Generator (4 Example Trips)

Generates 4 rich, geographically diverse example trips with real binary EXIF 2.3 headers,
Android & iOS Google Maps Timeline.json files, Album ZIPs, Takeout sidecar ZIPs,
GPS-stripped sets, Quick Itinerary texts, and machine-readable ground truth:

  1. japan-autumn       — Autumn in Japan 2025 (Tokyo -> Hakone -> Kyoto -> Osaka, +09:00, trains)
  2. italy-classic      — Summer in Italy 2025 (Venice -> Florence -> Rome -> Positano, +02:00, trains + car)
  3. patagonia-roadtrip — Patagonia & Andes Explorer (Buenos Aires -> Bariloche -> El Chaltén -> Ushuaia, -03:00, flights + car)
  4. rio-weekend        — Rio de Janeiro Weekend (Ipanema -> Christ the Redeemer -> Sugarloaf & Urca, -03:00, urban clustering)

Also compiles a combined multi-year master `mock-data/timelines/timeline-android.json`
and `timeline-ios.json` containing a São Paulo home base plus ALL 4 trips so multi-trip
auto-detection can be validated end-to-end.
"""

from __future__ import annotations

import json
import math
import shutil
import struct
import subprocess
import zipfile
from dataclasses import dataclass
from datetime import datetime, timedelta, timezone
from pathlib import Path
from typing import Any

ROOT = Path(__file__).resolve().parent.parent
MOCK_DIR = ROOT / "mock-data"
SOURCES_DIR = MOCK_DIR / "sources"
TRIPS_DIR = MOCK_DIR / "trips"
TIMELINES_DIR = MOCK_DIR / "timelines"


@dataclass(frozen=True)
class PhotoSpec:
    filename: str
    source_name: str
    stop_id: str
    stop_name: str
    region: str
    caption: str
    taken_at_iso: str
    lat: float
    lng: float
    altitude_m: float
    width: int
    height: int
    camera_make: str
    camera_model: str
    crop_burst: bool = False
    match_type_expected: str = "timeline-exact"


@dataclass(frozen=True)
class TripSpec:
    slug: str
    title: str
    tagline: str
    recommended_theme: str
    default_layouts: tuple[str, ...]
    date_label: str
    quick_itinerary: str
    photos: list[PhotoSpec]


# ---------------------------------------------------------------------------
# 4 Complete Example Trip Definitions (37 Total Scenic Photos)
# ---------------------------------------------------------------------------

JAPAN_PHOTOS: list[PhotoSpec] = [
    PhotoSpec(
        filename="IMG_20251010_181522_tokyo_shibuya.jpg",
        source_name="tokyo_shibuya.jpg",
        stop_id="tokyo",
        stop_name="Tokyo",
        region="Japan",
        caption="Shibuya Crossing at blue hour",
        taken_at_iso="2025-10-10T18:15:22+09:00",
        lat=35.6595,
        lng=139.7004,
        altitude_m=22.0,
        width=1200,
        height=900,
        camera_make="Google",
        camera_model="Pixel 9 Pro",
    ),
    PhotoSpec(
        filename="IMG_20251011_094210_tokyo_sensoji.jpg",
        source_name="tokyo_sensoji.jpg",
        stop_id="tokyo",
        stop_name="Tokyo",
        region="Japan",
        caption="Morning light at Senso-ji Temple",
        taken_at_iso="2025-10-11T09:42:10+09:00",
        lat=35.7148,
        lng=139.7967,
        altitude_m=8.5,
        width=900,
        height=1200,
        camera_make="Google",
        camera_model="Pixel 9 Pro",
    ),
    PhotoSpec(
        filename="IMG_20251012_201105_tokyo_ramen.jpg",
        source_name="tokyo_ramen.jpg",
        stop_id="tokyo",
        stop_name="Tokyo",
        region="Japan",
        caption="Late-night tonkotsu ramen in Shinjuku",
        taken_at_iso="2025-10-12T20:11:05+09:00",
        lat=35.6930,
        lng=139.6996,
        altitude_m=38.0,
        width=1080,
        height=1080,
        camera_make="Google",
        camera_model="Pixel 9 Pro",
    ),
    PhotoSpec(
        filename="IMG_20251013_113018_hakone_fuji.jpg",
        source_name="hakone_fuji.jpg",
        stop_id="hakone",
        stop_name="Hakone",
        region="Japan",
        caption="Heiwa no Torii & Mount Fuji across Lake Ashi",
        taken_at_iso="2025-10-13T11:30:18+09:00",
        lat=35.2046,
        lng=139.0254,
        altitude_m=725.0,
        width=1200,
        height=900,
        camera_make="Google",
        camera_model="Pixel 9 Pro",
    ),
    PhotoSpec(
        filename="IMG_20251013_154500_hakone_autumn.jpg",
        source_name="hakone_autumn.jpg",
        stop_id="hakone",
        stop_name="Hakone",
        region="Japan",
        caption="Maple gorge along the Hakone scenic path",
        taken_at_iso="2025-10-13T15:45:00+09:00",
        lat=35.2442,
        lng=139.0488,
        altitude_m=540.0,
        width=900,
        height=1200,
        camera_make="Google",
        camera_model="Pixel 9 Pro",
        match_type_expected="timeline-interpolated",
    ),
    PhotoSpec(
        filename="IMG_20251015_073512_kyoto_fushimi.jpg",
        source_name="kyoto_fushimi.jpg",
        stop_id="kyoto",
        stop_name="Kyoto",
        region="Japan",
        caption="Early morning through Fushimi Inari torii gates",
        taken_at_iso="2025-10-15T07:35:12+09:00",
        lat=34.9671,
        lng=135.7727,
        altitude_m=88.0,
        width=900,
        height=1200,
        camera_make="Google",
        camera_model="Pixel 9 Pro",
    ),
    PhotoSpec(
        filename="IMG_20251015_073520_kyoto_fushimi_burst.jpg",
        source_name="kyoto_fushimi.jpg",
        stop_id="kyoto",
        stop_name="Kyoto",
        region="Japan",
        caption="Fushimi Inari burst shot (+8s duplicate test)",
        taken_at_iso="2025-10-15T07:35:20+09:00",
        lat=34.9672,
        lng=135.7728,
        altitude_m=89.0,
        width=900,
        height=1200,
        camera_make="Google",
        camera_model="Pixel 9 Pro",
        crop_burst=True,
    ),
    PhotoSpec(
        filename="IMG_20251016_101540_kyoto_bamboo.jpg",
        source_name="kyoto_bamboo.jpg",
        stop_id="kyoto",
        stop_name="Kyoto",
        region="Japan",
        caption="Sunbeams in Arashiyama Bamboo Grove",
        taken_at_iso="2025-10-16T10:15:40+09:00",
        lat=35.0170,
        lng=135.6713,
        altitude_m=52.0,
        width=900,
        height=1200,
        camera_make="Google",
        camera_model="Pixel 9 Pro",
    ),
    PhotoSpec(
        filename="IMG_20251016_174822_kyoto_gion.jpg",
        source_name="kyoto_gion.jpg",
        stop_id="kyoto",
        stop_name="Kyoto",
        region="Japan",
        caption="Lanterns glowing along Hanamikoji in Gion",
        taken_at_iso="2025-10-16T17:48:22+09:00",
        lat=35.0037,
        lng=135.7756,
        altitude_m=45.0,
        width=1200,
        height=900,
        camera_make="Google",
        camera_model="Pixel 9 Pro",
    ),
    PhotoSpec(
        filename="IMG_20251017_112000_kyoto_kinkakuji.jpg",
        source_name="kyoto_kinkakuji.jpg",
        stop_id="kyoto",
        stop_name="Kyoto",
        region="Japan",
        caption="Kinkaku-ji Golden Pavilion in autumn",
        taken_at_iso="2025-10-17T11:20:00+09:00",
        lat=35.0394,
        lng=135.7292,
        altitude_m=105.0,
        width=1200,
        height=900,
        camera_make="Google",
        camera_model="Pixel 9 Pro",
    ),
    PhotoSpec(
        filename="IMG_20251018_193045_osaka_dotonbori.jpg",
        source_name="osaka_dotonbori.jpg",
        stop_id="osaka",
        stop_name="Osaka",
        region="Japan",
        caption="Dotonbori neon reflections after dark",
        taken_at_iso="2025-10-18T19:30:45+09:00",
        lat=34.6687,
        lng=135.5013,
        altitude_m=6.0,
        width=1200,
        height=900,
        camera_make="Google",
        camera_model="Pixel 9 Pro",
    ),
    PhotoSpec(
        filename="IMG_20251019_104512_osaka_castle.jpg",
        source_name="osaka_castle.jpg",
        stop_id="osaka",
        stop_name="Osaka",
        region="Japan",
        caption="Osaka Castle framed by autumn maples",
        taken_at_iso="2025-10-19T10:45:12+09:00",
        lat=34.6873,
        lng=135.5262,
        altitude_m=32.0,
        width=900,
        height=1200,
        camera_make="Google",
        camera_model="Pixel 9 Pro",
    ),
    PhotoSpec(
        filename="IMG_20251019_131530_osaka_takoyaki.jpg",
        source_name="osaka_takoyaki.jpg",
        stop_id="osaka",
        stop_name="Osaka",
        region="Japan",
        caption="Fresh sizzling takoyaki before heading to KIX",
        taken_at_iso="2025-10-19T13:15:30+09:00",
        lat=34.6659,
        lng=135.5063,
        altitude_m=7.0,
        width=1080,
        height=1080,
        camera_make="Google",
        camera_model="Pixel 9 Pro",
    ),
]

ITALY_PHOTOS: list[PhotoSpec] = [
    PhotoSpec(
        filename="IMG_20250614_194210_venice_canal.jpg",
        source_name="venice_canal.jpg",
        stop_id="venice",
        stop_name="Venice",
        region="Italy",
        caption="Golden hour gondolas on the Grand Canal",
        taken_at_iso="2025-06-14T19:42:10+02:00",
        lat=45.4380,
        lng=12.3359,
        altitude_m=2.0,
        width=1200,
        height=900,
        camera_make="Apple",
        camera_model="iPhone 16 Pro",
    ),
    PhotoSpec(
        filename="IMG_20250615_111530_venice_burano.jpg",
        source_name="venice_burano.jpg",
        stop_id="venice",
        stop_name="Venice",
        region="Italy",
        caption="Painted canal houses on Burano Island",
        taken_at_iso="2025-06-15T11:15:30+02:00",
        lat=45.4854,
        lng=12.4167,
        altitude_m=2.0,
        width=900,
        height=1200,
        camera_make="Apple",
        camera_model="iPhone 16 Pro",
    ),
    PhotoSpec(
        filename="IMG_20250616_201500_florence_duomo.jpg",
        source_name="florence_duomo.jpg",
        stop_id="florence",
        stop_name="Florence",
        region="Italy",
        caption="Sunset over the Duomo from Piazzale Michelangelo",
        taken_at_iso="2025-06-16T20:15:00+02:00",
        lat=43.7629,
        lng=11.2651,
        altitude_m=104.0,
        width=1200,
        height=900,
        camera_make="Apple",
        camera_model="iPhone 16 Pro",
    ),
    PhotoSpec(
        filename="IMG_20250617_152045_florence_gelato.jpg",
        source_name="florence_gelato.jpg",
        stop_id="florence",
        stop_name="Florence",
        region="Italy",
        caption="Pistachio & stracciatella gelato in Oltrarno",
        taken_at_iso="2025-06-17T15:20:45+02:00",
        lat=43.7687,
        lng=11.2531,
        altitude_m=52.0,
        width=1080,
        height=1080,
        camera_make="Apple",
        camera_model="iPhone 16 Pro",
    ),
    PhotoSpec(
        filename="IMG_20250618_174012_rome_colosseum.jpg",
        source_name="rome_colosseum.jpg",
        stop_id="rome",
        stop_name="Rome",
        region="Italy",
        caption="Warm Roman sunlight across the Colosseum",
        taken_at_iso="2025-06-18T17:40:12+02:00",
        lat=41.8902,
        lng=12.4922,
        altitude_m=24.0,
        width=1200,
        height=900,
        camera_make="Apple",
        camera_model="iPhone 16 Pro",
    ),
    PhotoSpec(
        filename="IMG_20250618_211805_rome_trevi.jpg",
        source_name="rome_trevi.jpg",
        stop_id="rome",
        stop_name="Rome",
        region="Italy",
        caption="Trevi Fountain illuminated at blue hour",
        taken_at_iso="2025-06-18T21:18:05+02:00",
        lat=41.9009,
        lng=12.4833,
        altitude_m=20.0,
        width=900,
        height=1200,
        camera_make="Apple",
        camera_model="iPhone 16 Pro",
    ),
    PhotoSpec(
        filename="IMG_20250619_204530_rome_pasta.jpg",
        source_name="rome_pasta.jpg",
        stop_id="rome",
        stop_name="Rome",
        region="Italy",
        caption="Evening cacio e pepe & wine in Trastevere",
        taken_at_iso="2025-06-19T20:45:30+02:00",
        lat=41.8895,
        lng=12.4694,
        altitude_m=18.0,
        width=1080,
        height=1080,
        camera_make="Apple",
        camera_model="iPhone 16 Pro",
    ),
    PhotoSpec(
        filename="IMG_20250620_102218_amalfi_positano.jpg",
        source_name="amalfi_positano.jpg",
        stop_id="positano",
        stop_name="Positano",
        region="Italy",
        caption="Morning view over Positano cliffside village",
        taken_at_iso="2025-06-20T10:22:18+02:00",
        lat=40.6281,
        lng=14.4850,
        altitude_m=68.0,
        width=900,
        height=1200,
        camera_make="Apple",
        camera_model="iPhone 16 Pro",
    ),
    PhotoSpec(
        filename="IMG_20250621_143500_amalfi_boat.jpg",
        source_name="amalfi_boat.jpg",
        stop_id="positano",
        stop_name="Positano",
        region="Italy",
        caption="Cruising below the Amalfi limestone cliffs",
        taken_at_iso="2025-06-21T14:35:00+02:00",
        lat=40.6195,
        lng=14.5120,
        altitude_m=1.0,
        width=1200,
        height=900,
        camera_make="Apple",
        camera_model="iPhone 16 Pro",
    ),
]

PATAGONIA_PHOTOS: list[PhotoSpec] = [
    PhotoSpec(
        filename="IMG_20250305_154022_ba_caminito.jpg",
        source_name="ba_caminito.jpg",
        stop_id="buenos-aires",
        stop_name="Buenos Aires",
        region="Argentina",
        caption="Colorful tin facades along El Caminito in La Boca",
        taken_at_iso="2025-03-05T15:40:22-03:00",
        lat=-34.6394,
        lng=-58.3627,
        altitude_m=9.0,
        width=1200,
        height=900,
        camera_make="Google",
        camera_model="Pixel 9 Pro",
    ),
    PhotoSpec(
        filename="IMG_20250306_132010_ba_empanadas.jpg",
        source_name="ba_empanadas.jpg",
        stop_id="buenos-aires",
        stop_name="Buenos Aires",
        region="Argentina",
        caption="Empanadas & Malbec in Palermo Viejo",
        taken_at_iso="2025-03-06T13:20:10-03:00",
        lat=-34.5889,
        lng=-58.4305,
        altitude_m=22.0,
        width=1080,
        height=1080,
        camera_make="Google",
        camera_model="Pixel 9 Pro",
    ),
    PhotoSpec(
        filename="IMG_20250307_141545_bariloche_lake.jpg",
        source_name="bariloche_lake.jpg",
        stop_id="bariloche",
        stop_name="Bariloche",
        region="Argentina",
        caption="Lake Nahuel Huapi panorama from Cerro Campanario",
        taken_at_iso="2025-03-07T14:15:45-03:00",
        lat=-41.0725,
        lng=-71.4886,
        altitude_m=1050.0,
        width=1200,
        height=900,
        camera_make="Google",
        camera_model="Pixel 9 Pro",
    ),
    PhotoSpec(
        filename="IMG_20250308_105012_bariloche_trail.jpg",
        source_name="bariloche_trail.jpg",
        stop_id="bariloche",
        stop_name="Bariloche",
        region="Argentina",
        caption="Lenga forest boardwalk overlooking Andean lakes",
        taken_at_iso="2025-03-08T10:50:12-03:00",
        lat=-41.0512,
        lng=-71.5318,
        altitude_m=815.0,
        width=900,
        height=1200,
        camera_make="Google",
        camera_model="Pixel 9 Pro",
    ),
    PhotoSpec(
        filename="IMG_20250310_071230_chalten_fitzroy.jpg",
        source_name="chalten_fitzroy.jpg",
        stop_id="el-chalten",
        stop_name="El Chaltén",
        region="Argentina",
        caption="Fiery alpenglow sunrise on Mount Fitz Roy",
        taken_at_iso="2025-03-10T07:12:30-03:00",
        lat=-49.3270,
        lng=-72.8884,
        altitude_m=420.0,
        width=900,
        height=1200,
        camera_make="Google",
        camera_model="Pixel 9 Pro",
    ),
    PhotoSpec(
        filename="IMG_20250310_134500_chalten_lagoon.jpg",
        source_name="chalten_lagoon.jpg",
        stop_id="el-chalten",
        stop_name="El Chaltén",
        region="Argentina",
        caption="Glacial turquoise waters at Laguna de los Tres",
        taken_at_iso="2025-03-10T13:45:00-03:00",
        lat=-49.2793,
        lng=-72.9888,
        altitude_m=1170.0,
        width=1200,
        height=900,
        camera_make="Google",
        camera_model="Pixel 9 Pro",
    ),
    PhotoSpec(
        filename="IMG_20250312_113018_ushuaia_lighthouse.jpg",
        source_name="ushuaia_lighthouse.jpg",
        stop_id="ushuaia",
        stop_name="Ushuaia",
        region="Argentina",
        caption="Les Éclaireurs Lighthouse in the Beagle Channel",
        taken_at_iso="2025-03-12T11:30:18-03:00",
        lat=-54.8712,
        lng=-68.1217,
        altitude_m=4.0,
        width=1200,
        height=900,
        camera_make="Google",
        camera_model="Pixel 9 Pro",
    ),
    PhotoSpec(
        filename="IMG_20250313_162040_ushuaia_harbor.jpg",
        source_name="ushuaia_harbor.jpg",
        stop_id="ushuaia",
        stop_name="Ushuaia",
        region="Argentina",
        caption="Ushuaia harbor beneath snow-capped Martial Peaks",
        taken_at_iso="2025-03-13T16:20:40-03:00",
        lat=-54.8019,
        lng=-68.3030,
        altitude_m=28.0,
        width=900,
        height=1200,
        camera_make="Google",
        camera_model="Pixel 9 Pro",
    ),
]

RIO_PHOTOS: list[PhotoSpec] = [
    PhotoSpec(
        filename="IMG_20250919_175520_rio_ipanema.jpg",
        source_name="rio_ipanema.jpg",
        stop_id="ipanema",
        stop_name="Ipanema",
        region="Rio de Janeiro",
        caption="Sunset behind Morro Dois Irmãos from Ipanema Beach",
        taken_at_iso="2025-09-19T17:55:20-03:00",
        lat=-22.9866,
        lng=-43.2044,
        altitude_m=4.0,
        width=1200,
        height=900,
        camera_make="Apple",
        camera_model="iPhone 16 Pro",
    ),
    PhotoSpec(
        filename="IMG_20250919_182510_rio_caipirinha.jpg",
        source_name="rio_caipirinha.jpg",
        stop_id="ipanema",
        stop_name="Ipanema",
        region="Rio de Janeiro",
        caption="Fresh coconut water & lime caipirinha by the sand",
        taken_at_iso="2025-09-19T18:25:10-03:00",
        lat=-22.9859,
        lng=-43.2028,
        altitude_m=5.0,
        width=1080,
        height=1080,
        camera_make="Apple",
        camera_model="iPhone 16 Pro",
    ),
    PhotoSpec(
        filename="IMG_20250920_103540_rio_corcovado.jpg",
        source_name="rio_corcovado.jpg",
        stop_id="corcovado",
        stop_name="Christ the Redeemer",
        region="Rio de Janeiro",
        caption="Panoramic Guanabara Bay views from Corcovado peak",
        taken_at_iso="2025-09-20T10:35:40-03:00",
        lat=-22.9519,
        lng=-43.2105,
        altitude_m=710.0,
        width=900,
        height=1200,
        camera_make="Apple",
        camera_model="iPhone 16 Pro",
    ),
    PhotoSpec(
        filename="IMG_20250920_114515_rio_tijuca.jpg",
        source_name="rio_tijuca.jpg",
        stop_id="corcovado",
        stop_name="Christ the Redeemer",
        region="Rio de Janeiro",
        caption="Lush Tijuca rainforest viewpoint above Rio",
        taken_at_iso="2025-09-20T11:45:15-03:00",
        lat=-22.9531,
        lng=-43.2118,
        altitude_m=590.0,
        width=1200,
        height=900,
        camera_make="Apple",
        camera_model="iPhone 16 Pro",
    ),
    PhotoSpec(
        filename="IMG_20250920_173010_rio_sugarloaf.jpg",
        source_name="rio_sugarloaf.jpg",
        stop_id="sugarloaf",
        stop_name="Sugarloaf & Urca",
        region="Rio de Janeiro",
        caption="Sugarloaf cable car gliding into golden sunset",
        taken_at_iso="2025-09-20T17:30:10-03:00",
        lat=-22.9492,
        lng=-43.1545,
        altitude_m=396.0,
        width=1200,
        height=900,
        camera_make="Apple",
        camera_model="iPhone 16 Pro",
    ),
    PhotoSpec(
        filename="IMG_20250921_095000_rio_praia_vermelha.jpg",
        source_name="rio_praia_vermelha.jpg",
        stop_id="sugarloaf",
        stop_name="Sugarloaf & Urca",
        region="Rio de Janeiro",
        caption="Morning turquoise cove at Praia Vermelha",
        taken_at_iso="2025-09-21T09:50:00-03:00",
        lat=-22.9550,
        lng=-43.1645,
        altitude_m=3.0,
        width=900,
        height=1200,
        camera_make="Apple",
        camera_model="iPhone 16 Pro",
    ),
    PhotoSpec(
        filename="IMG_20250921_174025_rio_urca.jpg",
        source_name="rio_urca.jpg",
        stop_id="sugarloaf",
        stop_name="Sugarloaf & Urca",
        region="Rio de Janeiro",
        caption="Twilight boats along Mureta da Urca seawall",
        taken_at_iso="2025-09-21T17:40:25-03:00",
        lat=-22.9481,
        lng=-43.1620,
        altitude_m=4.0,
        width=1200,
        height=900,
        camera_make="Apple",
        camera_model="iPhone 16 Pro",
    ),
]

TRIPS: list[TripSpec] = [
    TripSpec(
        slug="japan-autumn",
        title="Autumn in Japan 2025",
        tagline="Tokyo → Hakone → Kyoto → Osaka · Shinkansen & temples",
        recommended_theme="clean-light",
        default_layouts=("polaroid-stack", "editorial-grid", "hero-strip", "film-strip"),
        date_label="Oct 10 – Oct 19, 2025",
        quick_itinerary=(
            "Oct 10-12 Tokyo\n"
            "Oct 13-14 Hakone (train)\n"
            "Oct 15-17 Kyoto (train)\n"
            "Oct 18-19 Osaka (train)\n"
        ),
        photos=JAPAN_PHOTOS,
    ),
    TripSpec(
        slug="italy-classic",
        title="Summer in Italy 2025",
        tagline="Venice → Florence → Rome → Positano · Rail & Amalfi coast",
        recommended_theme="warm-vintage",
        default_layouts=("editorial-grid", "polaroid-stack", "hero-strip", "polaroid-stack"),
        date_label="Jun 14 – Jun 21, 2025",
        quick_itinerary=(
            "Jun 14-15 Venice\n"
            "Jun 16-17 Florence (train)\n"
            "Jun 18-19 Rome (train)\n"
            "Jun 20-21 Positano (car)\n"
        ),
        photos=ITALY_PHOTOS,
    ),
    TripSpec(
        slug="patagonia-roadtrip",
        title="Patagonia & Andes Explorer",
        tagline="Buenos Aires → Bariloche → El Chaltén → Ushuaia · Flights & Ruta 40",
        recommended_theme="dark-modern",
        default_layouts=("film-strip", "editorial-grid", "polaroid-stack", "hero-strip"),
        date_label="Mar 5 – Mar 13, 2025",
        quick_itinerary=(
            "Mar 5-6 Buenos Aires\n"
            "Mar 7-8 Bariloche (flight)\n"
            "Mar 9-11 El Chaltén (car)\n"
            "Mar 12-13 Ushuaia (flight)\n"
        ),
        photos=PATAGONIA_PHOTOS,
    ),
    TripSpec(
        slug="rio-weekend",
        title="Rio de Janeiro Weekend",
        tagline="Ipanema → Corcovado → Sugarloaf · Coastal city highlights",
        recommended_theme="clean-light",
        default_layouts=("polaroid-stack", "editorial-grid", "hero-strip"),
        date_label="Sep 19 – Sep 21, 2025",
        quick_itinerary=(
            "Sep 19 Ipanema\n"
            "Sep 20 Christ the Redeemer (car)\n"
            "Sep 20-21 Sugarloaf & Urca (car)\n"
        ),
        photos=RIO_PHOTOS,
    ),
]


# ---------------------------------------------------------------------------
# Pure-Python EXIF 2.3 APP1 Binary Builder (Supports Any Timezone & N/S/E/W)
# ---------------------------------------------------------------------------

def _to_dms_rationals(decimal_deg: float) -> list[tuple[int, int]]:
    abs_val = abs(decimal_deg)
    deg = int(abs_val)
    rem_min = (abs_val - deg) * 60.0
    minute = int(rem_min)
    sec = (rem_min - minute) * 60.0
    sec_num = int(round(sec * 10000))
    return [(deg, 1), (minute, 1), (sec_num, 10000)]


def _format_utc_offset(dt: datetime) -> bytes:
    offset = dt.utcoffset() or timedelta(0)
    total_minutes = int(offset.total_seconds() // 60)
    sign = "+" if total_minutes >= 0 else "-"
    abs_min = abs(total_minutes)
    hh, mm = divmod(abs_min, 60)
    return f"{sign}{hh:02d}:{mm:02d}\x00".encode("ascii")


def _pack_ifd(entries: list[tuple[int, int, int, bytes]], base_offset: int) -> bytes:
    entries = sorted(entries, key=lambda e: e[0])
    num_entries = len(entries)
    data_cursor = base_offset + 2 + 12 * num_entries + 4
    ifd_parts = [struct.pack(">H", num_entries)]
    extra_data = bytearray()

    for tag_id, field_type, count, raw_bytes in entries:
        if len(raw_bytes) <= 4:
            padded = raw_bytes.ljust(4, b"\x00")
            ifd_parts.append(struct.pack(">HHI", tag_id, field_type, count) + padded)
        else:
            offset = data_cursor + len(extra_data)
            ifd_parts.append(struct.pack(">HHII", tag_id, field_type, count, offset))
            extra_data.extend(raw_bytes)
            if len(extra_data) % 2 == 1:
                extra_data.append(0)

    ifd_parts.append(struct.pack(">I", 0))
    return b"".join(ifd_parts) + bytes(extra_data)


def _ifd_total_size(entries: list[tuple[int, int, int, bytes]]) -> int:
    size = 2 + 12 * len(entries) + 4
    for _, _, _, raw_bytes in entries:
        if len(raw_bytes) > 4:
            size += len(raw_bytes) + (len(raw_bytes) % 2)
    return size


def build_exif_app1_segment(spec: PhotoSpec, include_gps: bool) -> bytes:
    dt_local = datetime.fromisoformat(spec.taken_at_iso)
    dt_utc = dt_local.astimezone(timezone.utc)
    dt_exif_str = dt_local.strftime("%Y:%m:%d %H:%M:%S").encode("ascii") + b"\x00"
    offset_str = _format_utc_offset(dt_local)
    make_bytes = spec.camera_make.encode("ascii") + b"\x00"
    model_bytes = spec.camera_model.encode("ascii") + b"\x00"

    exif_entries: list[tuple[int, int, int, bytes]] = [
        (0x9000, 7, 4, b"0232"),
        (0x9003, 2, len(dt_exif_str), dt_exif_str),
        (0x9004, 2, len(dt_exif_str), dt_exif_str),
        (0x9010, 2, len(offset_str), offset_str),
        (0x9011, 2, len(offset_str), offset_str),
        (0x9012, 2, len(offset_str), offset_str),
        (0x920A, 5, 1, struct.pack(">II", 680, 100)),
    ]

    gps_entries: list[tuple[int, int, int, bytes]] = []
    if include_gps:
        lat_ref = b"N\x00" if spec.lat >= 0 else b"S\x00"
        lng_ref = b"E\x00" if spec.lng >= 0 else b"W\x00"
        lat_dms = b"".join(struct.pack(">II", n, d) for n, d in _to_dms_rationals(spec.lat))
        lng_dms = b"".join(struct.pack(">II", n, d) for n, d in _to_dms_rationals(spec.lng))
        alt_ref = b"\x00" if spec.altitude_m >= 0 else b"\x01"
        alt_val = struct.pack(">II", int(round(abs(spec.altitude_m) * 10)), 10)
        gps_time = struct.pack(">IIIIII", dt_utc.hour, 1, dt_utc.minute, 1, dt_utc.second, 1)
        gps_date = dt_utc.strftime("%Y:%m:%d").encode("ascii") + b"\x00"

        gps_entries = [
            (0x0000, 1, 4, b"\x02\x03\x00\x00"),
            (0x0001, 2, 2, lat_ref),
            (0x0002, 5, 3, lat_dms),
            (0x0003, 2, 2, lng_ref),
            (0x0004, 5, 3, lng_dms),
            (0x0005, 1, 1, alt_ref),
            (0x0006, 5, 1, alt_val),
            (0x0007, 5, 3, gps_time),
            (0x001D, 2, len(gps_date), gps_date),
        ]

    ifd0_base = 8
    placeholder_ifd0: list[tuple[int, int, int, bytes]] = [
        (0x010F, 2, len(make_bytes), make_bytes),
        (0x0110, 2, len(model_bytes), model_bytes),
        (0x0112, 3, 1, struct.pack(">H", 1)),
        (0x0132, 2, len(dt_exif_str), dt_exif_str),
        (0x8769, 4, 1, struct.pack(">I", 0)),
    ]
    if include_gps:
        placeholder_ifd0.append((0x8825, 4, 1, struct.pack(">I", 0)))

    exif_offset = ifd0_base + _ifd_total_size(placeholder_ifd0)
    gps_offset = exif_offset + _ifd_total_size(exif_entries)

    ifd0_entries = [
        (0x010F, 2, len(make_bytes), make_bytes),
        (0x0110, 2, len(model_bytes), model_bytes),
        (0x0112, 3, 1, struct.pack(">H", 1)),
        (0x0132, 2, len(dt_exif_str), dt_exif_str),
        (0x8769, 4, 1, struct.pack(">I", exif_offset)),
    ]
    if include_gps:
        ifd0_entries.append((0x8825, 4, 1, struct.pack(">I", gps_offset)))

    tiff_header = b"MM" + struct.pack(">HI", 42, ifd0_base)
    tiff_payload = (
        tiff_header
        + _pack_ifd(ifd0_entries, ifd0_base)
        + _pack_ifd(exif_entries, exif_offset)
        + (_pack_ifd(gps_entries, gps_offset) if include_gps else b"")
    )

    app1_body = b"Exif\x00\x00" + tiff_payload
    return b"\xff\xe1" + struct.pack(">H", len(app1_body) + 2) + app1_body


def inject_exif_into_jpeg(jpeg_bytes: bytes, app1_segment: bytes) -> bytes:
    if not jpeg_bytes.startswith(b"\xff\xd8"):
        raise ValueError("Invalid JPEG stream (missing SOI)")

    out = bytearray(b"\xff\xd8")
    out.extend(app1_segment)

    pos = 2
    length = len(jpeg_bytes)
    while pos < length:
        if jpeg_bytes[pos] != 0xFF:
            out.extend(jpeg_bytes[pos:])
            break
        marker = jpeg_bytes[pos + 1]
        if marker == 0xDA:
            out.extend(jpeg_bytes[pos:])
            break
        if marker in (0xD8, 0xD9) or (0xD0 <= marker <= 0xD7):
            out.extend(jpeg_bytes[pos : pos + 2])
            pos += 2
            continue
        seg_len = struct.unpack(">H", jpeg_bytes[pos + 2 : pos + 4])[0]
        if marker != 0xE1:
            out.extend(jpeg_bytes[pos : pos + 2 + seg_len])
        pos += 2 + seg_len

    return bytes(out)


def render_clean_jpeg(src_path: Path, width: int, height: int, crop_burst: bool) -> bytes:
    cmd = ["convert", str(src_path)]
    if crop_burst:
        cmd += ["-gravity", "Center", "-crop", "92%x92%+18-10", "+repage"]
    cmd += [
        "-resize",
        f"{width}x{height}^",
        "-gravity",
        "Center",
        "-extent",
        f"{width}x{height}",
        "-strip",
        "-quality",
        "82",
        "jpeg:-",
    ]
    res = subprocess.run(cmd, check=True, capture_output=True)
    return res.stdout


# ---------------------------------------------------------------------------
# Multi-Trip Canonical Google Maps Timeline Builder (Home + All 4 Trips)
# ---------------------------------------------------------------------------

def _interpolate_points(
    p0: tuple[float, float], p1: tuple[float, float], steps: int
) -> list[tuple[float, float]]:
    pts = []
    for i in range(steps + 1):
        t = i / steps
        bulge = math.sin(t * math.pi) * 0.012
        lat = p0[0] + (p1[0] - p0[0]) * t + bulge
        lng = p0[1] + (p1[1] - p0[1]) * t - bulge * 0.5
        pts.append((round(lat, 5), round(lng, 5)))
    return pts


def _make_path(points: list[tuple[float, float]], start_iso: str, total_minutes: int) -> list[dict[str, Any]]:
    start_dt = datetime.fromisoformat(start_iso)
    denom = max(1, len(points) - 1)
    return [
        {
            "lat": p[0],
            "lng": p[1],
            "time": (start_dt + timedelta(minutes=int(total_minutes * idx / denom))).isoformat(),
        }
        for idx, p in enumerate(points)
    ]


def _make_home_routine(year_month: str, days: list[int]) -> list[dict[str, Any]]:
    home_lat, home_lng = -23.5615, -46.6559
    work_lat, work_lng = -23.5874, -46.6821
    segs: list[dict[str, Any]] = []
    for day in days:
        start_night = datetime.fromisoformat(f"{year_month}-{day:02d}T22:00:00-03:00")
        end_night = start_night + timedelta(hours=9, minutes=30)
        segs.append(
            {
                "kind": "visit",
                "start": start_night.isoformat(),
                "end": end_night.isoformat(),
                "lat": home_lat,
                "lng": home_lng,
                "semanticType": "INFERRED_HOME",
                "placeId": "ChIJ_MOCK_HOME_SP",
                "probability": 0.97,
            }
        )
        segs.append(
            {
                "kind": "visit",
                "start": f"{year_month}-{day:02d}T09:00:00-03:00",
                "end": f"{year_month}-{day:02d}T18:00:00-03:00",
                "lat": work_lat,
                "lng": work_lng,
                "semanticType": "INFERRED_WORK",
                "placeId": "ChIJ_MOCK_WORK_SP",
                "probability": 0.91,
            }
        )
    return segs


def _build_patagonia_segments() -> list[dict[str, Any]]:
    ruta40_pts = [
        (-41.1335, -71.3103),  # Bariloche
        (-41.9645, -71.5335),  # El Bolsón
        (-42.9141, -71.3195),  # Esquel
        (-45.7867, -70.2602),  # Río Mayo
        (-46.5900, -70.9300),  # Perito Moreno
        (-48.7717, -70.2583),  # Gobernador Gregores
        (-49.3315, -72.8863),  # El Chaltén
    ]
    return [
        # Outbound flight GRU -> EZE
        {
            "kind": "activity",
            "start": "2025-03-05T08:00:00-03:00",
            "end": "2025-03-05T11:00:00-03:00",
            "startLat": -23.4356,
            "startLng": -46.4731,
            "endLat": -34.8222,
            "endLng": -58.5358,
            "activityType": "FLYING",
            "distanceMeters": 1715000,
        },
        # Buenos Aires visits (matches 2 photos)
        {
            "kind": "visit",
            "start": "2025-03-05T14:00:00-03:00",
            "end": "2025-03-05T18:30:00-03:00",
            "lat": -34.6394,
            "lng": -58.3627,
            "semanticType": "UNKNOWN",
            "placeId": "ChIJ_MOCK_BA_CAMINITO",
            "probability": 0.95,
        },
        {
            "kind": "visit",
            "start": "2025-03-06T12:00:00-03:00",
            "end": "2025-03-06T16:00:00-03:00",
            "lat": -34.5889,
            "lng": -58.4305,
            "semanticType": "UNKNOWN",
            "placeId": "ChIJ_MOCK_BA_PALERMO",
            "probability": 0.94,
        },
        # Flight Buenos Aires (AEP) -> Bariloche (BRC)
        {
            "kind": "activity",
            "start": "2025-03-07T08:30:00-03:00",
            "end": "2025-03-07T10:55:00-03:00",
            "startLat": -34.5592,
            "startLng": -58.4156,
            "endLat": -41.1512,
            "endLng": -71.1575,
            "activityType": "FLYING",
            "distanceMeters": 1345000,
        },
        # Bariloche visits (matches 2 photos)
        {
            "kind": "visit",
            "start": "2025-03-07T12:30:00-03:00",
            "end": "2025-03-07T17:00:00-03:00",
            "lat": -41.0725,
            "lng": -71.4886,
            "semanticType": "UNKNOWN",
            "placeId": "ChIJ_MOCK_BARILOCHE_CAMPANARIO",
            "probability": 0.96,
        },
        {
            "kind": "visit",
            "start": "2025-03-08T09:30:00-03:00",
            "end": "2025-03-08T15:00:00-03:00",
            "lat": -41.0512,
            "lng": -71.5318,
            "semanticType": "UNKNOWN",
            "placeId": "ChIJ_MOCK_BARILOCHE_TRAIL",
            "probability": 0.94,
        },
        # Iconic Ruta 40 road trip: Bariloche -> El Chaltén
        {
            "kind": "activity",
            "start": "2025-03-09T07:30:00-03:00",
            "end": "2025-03-09T19:30:00-03:00",
            "startLat": -41.1335,
            "startLng": -71.3103,
            "endLat": -49.3315,
            "endLng": -72.8863,
            "activityType": "IN_PASSENGER_VEHICLE",
            "distanceMeters": 965000,
            "path": _make_path(ruta40_pts, "2025-03-09T07:30:00-03:00", 720),
        },
        # El Chaltén visits (matches 2 photos)
        {
            "kind": "visit",
            "start": "2025-03-10T06:00:00-03:00",
            "end": "2025-03-10T09:00:00-03:00",
            "lat": -49.3270,
            "lng": -72.8884,
            "semanticType": "UNKNOWN",
            "placeId": "ChIJ_MOCK_CHALTEN_FITZROY",
            "probability": 0.95,
        },
        {
            "kind": "visit",
            "start": "2025-03-10T12:00:00-03:00",
            "end": "2025-03-10T16:30:00-03:00",
            "lat": -49.2793,
            "lng": -72.9888,
            "semanticType": "UNKNOWN",
            "placeId": "ChIJ_MOCK_CHALTEN_LAGUNA",
            "probability": 0.95,
        },
        # Flight El Calafate (FTE) -> Ushuaia (USH)
        {
            "kind": "activity",
            "start": "2025-03-11T15:00:00-03:00",
            "end": "2025-03-11T16:25:00-03:00",
            "startLat": -50.2803,
            "startLng": -72.0531,
            "endLat": -54.8433,
            "endLng": -68.2958,
            "activityType": "FLYING",
            "distanceMeters": 685000,
        },
        # Ushuaia visits (matches 2 photos)
        {
            "kind": "visit",
            "start": "2025-03-12T10:00:00-03:00",
            "end": "2025-03-12T14:00:00-03:00",
            "lat": -54.8712,
            "lng": -68.1217,
            "semanticType": "UNKNOWN",
            "placeId": "ChIJ_MOCK_USHUAIA_LIGHTHOUSE",
            "probability": 0.93,
        },
        {
            "kind": "visit",
            "start": "2025-03-13T14:00:00-03:00",
            "end": "2025-03-13T18:30:00-03:00",
            "lat": -54.8019,
            "lng": -68.3030,
            "semanticType": "UNKNOWN",
            "placeId": "ChIJ_MOCK_USHUAIA_HARBOR",
            "probability": 0.96,
        },
        # Return flight USH -> GRU
        {
            "kind": "activity",
            "start": "2025-03-14T06:00:00-03:00",
            "end": "2025-03-14T14:00:00-03:00",
            "startLat": -54.8433,
            "startLng": -68.2958,
            "endLat": -23.4356,
            "endLng": -46.4731,
            "activityType": "FLYING",
            "distanceMeters": 3920000,
        },
    ]


def _build_italy_segments() -> list[dict[str, Any]]:
    venice_to_florence = [
        (45.4408, 12.3155),  # Venice Santa Lucia
        (45.4064, 11.8768),  # Padua
        (44.8381, 11.6198),  # Ferrara
        (44.4949, 11.3426),  # Bologna
        (43.7764, 11.2486),  # Florence SMN
    ]
    florence_to_rome = [
        (43.7764, 11.2486),  # Florence
        (43.4633, 11.8796),  # Arezzo
        (42.7186, 12.1107),  # Orvieto
        (41.9009, 12.5020),  # Roma Termini
    ]
    rome_to_positano = [
        (41.8902, 12.4922),  # Rome
        (41.4910, 13.8290),  # Cassino
        (40.8518, 14.2681),  # Naples
        (40.6946, 14.4820),  # Castellammare / Sorrento ridge
        (40.6281, 14.4850),  # Positano
    ]
    return [
        # Outbound flight GRU -> VCE
        {
            "kind": "activity",
            "start": "2025-06-13T18:00:00-03:00",
            "end": "2025-06-14T11:30:00+02:00",
            "startLat": -23.4356,
            "startLng": -46.4731,
            "endLat": 45.5053,
            "endLng": 12.3519,
            "activityType": "FLYING",
            "distanceMeters": 9680000,
        },
        # Venice visits
        {
            "kind": "visit",
            "start": "2025-06-14T18:00:00+02:00",
            "end": "2025-06-14T21:30:00+02:00",
            "lat": 45.4380,
            "lng": 12.3359,
            "semanticType": "UNKNOWN",
            "placeId": "ChIJ_MOCK_VENICE_CANAL",
            "probability": 0.96,
        },
        {
            "kind": "visit",
            "start": "2025-06-15T10:00:00+02:00",
            "end": "2025-06-15T14:30:00+02:00",
            "lat": 45.4854,
            "lng": 12.4167,
            "semanticType": "UNKNOWN",
            "placeId": "ChIJ_MOCK_VENICE_BURANO",
            "probability": 0.95,
        },
        # Frecciarossa Train: Venice -> Florence
        {
            "kind": "activity",
            "start": "2025-06-16T09:25:00+02:00",
            "end": "2025-06-16T11:39:00+02:00",
            "startLat": 45.4408,
            "startLng": 12.3155,
            "endLat": 43.7764,
            "endLng": 11.2486,
            "activityType": "IN_TRAIN",
            "distanceMeters": 256000,
            "path": _make_path(venice_to_florence, "2025-06-16T09:25:00+02:00", 134),
        },
        # Florence visits
        {
            "kind": "visit",
            "start": "2025-06-16T18:30:00+02:00",
            "end": "2025-06-16T21:30:00+02:00",
            "lat": 43.7629,
            "lng": 11.2651,
            "semanticType": "UNKNOWN",
            "placeId": "ChIJ_MOCK_FLORENCE_DUOMO",
            "probability": 0.97,
        },
        {
            "kind": "visit",
            "start": "2025-06-17T14:00:00+02:00",
            "end": "2025-06-17T17:30:00+02:00",
            "lat": 43.7687,
            "lng": 11.2531,
            "semanticType": "UNKNOWN",
            "placeId": "ChIJ_MOCK_FLORENCE_OLTRARNO",
            "probability": 0.94,
        },
        # High-speed train: Florence -> Rome
        {
            "kind": "activity",
            "start": "2025-06-18T10:00:00+02:00",
            "end": "2025-06-18T11:36:00+02:00",
            "startLat": 43.7764,
            "startLng": 11.2486,
            "endLat": 41.9009,
            "endLng": 12.5020,
            "activityType": "IN_TRAIN",
            "distanceMeters": 274000,
            "path": _make_path(florence_to_rome, "2025-06-18T10:00:00+02:00", 96),
        },
        # Rome visits
        {
            "kind": "visit",
            "start": "2025-06-18T16:00:00+02:00",
            "end": "2025-06-18T19:00:00+02:00",
            "lat": 41.8902,
            "lng": 12.4922,
            "semanticType": "UNKNOWN",
            "placeId": "ChIJ_MOCK_ROME_COLOSSEUM",
            "probability": 0.98,
        },
        {
            "kind": "visit",
            "start": "2025-06-18T20:30:00+02:00",
            "end": "2025-06-18T22:30:00+02:00",
            "lat": 41.9009,
            "lng": 12.4833,
            "semanticType": "UNKNOWN",
            "placeId": "ChIJ_MOCK_ROME_TREVI",
            "probability": 0.95,
        },
        {
            "kind": "visit",
            "start": "2025-06-19T19:30:00+02:00",
            "end": "2025-06-19T22:45:00+02:00",
            "lat": 41.8895,
            "lng": 12.4694,
            "semanticType": "UNKNOWN",
            "placeId": "ChIJ_MOCK_ROME_TRASTEVERE",
            "probability": 0.94,
        },
        # Coastal Drive: Rome -> Positano (Amalfi Coast)
        {
            "kind": "activity",
            "start": "2025-06-20T06:30:00+02:00",
            "end": "2025-06-20T09:45:00+02:00",
            "startLat": 41.8902,
            "startLng": 12.4922,
            "endLat": 40.6281,
            "endLng": 14.4850,
            "activityType": "IN_PASSENGER_VEHICLE",
            "distanceMeters": 268000,
            "path": _make_path(rome_to_positano, "2025-06-20T06:30:00+02:00", 195),
        },
        # Positano / Amalfi Coast visits
        {
            "kind": "visit",
            "start": "2025-06-20T09:50:00+02:00",
            "end": "2025-06-20T18:00:00+02:00",
            "lat": 40.6281,
            "lng": 14.4850,
            "semanticType": "UNKNOWN",
            "placeId": "ChIJ_MOCK_AMALFI_POSITANO",
            "probability": 0.96,
        },
        {
            "kind": "visit",
            "start": "2025-06-21T13:00:00+02:00",
            "end": "2025-06-21T16:30:00+02:00",
            "lat": 40.6195,
            "lng": 14.5120,
            "semanticType": "UNKNOWN",
            "placeId": "ChIJ_MOCK_AMALFI_BOAT",
            "probability": 0.92,
        },
        # Return flight NAP -> GRU
        {
            "kind": "activity",
            "start": "2025-06-21T21:00:00+02:00",
            "end": "2025-06-22T06:00:00-03:00",
            "startLat": 40.8860,
            "startLng": 14.2908,
            "endLat": -23.4356,
            "endLng": -46.4731,
            "activityType": "FLYING",
            "distanceMeters": 9420000,
        },
    ]


def _build_rio_segments() -> list[dict[str, Any]]:
    ipanema_to_corcovado = [
        (-22.9866, -43.2044),  # Ipanema
        (-22.9765, -43.2145),  # Lagoa
        (-22.9632, -43.2160),  # Jardim Botânico ascent
        (-22.9519, -43.2105),  # Corcovado
    ]
    corcovado_to_sugarloaf = [
        (-22.9519, -43.2105),  # Corcovado
        (-22.9482, -43.1920),  # Cosme Velho / Botafogo
        (-22.9518, -43.1755),  # Botafogo Bay
        (-22.9550, -43.1645),  # Praia Vermelha
        (-22.9492, -43.1545),  # Sugarloaf
    ]
    return [
        # Outbound flight CGH -> SDU
        {
            "kind": "activity",
            "start": "2025-09-19T14:30:00-03:00",
            "end": "2025-09-19T15:35:00-03:00",
            "startLat": -23.6261,
            "startLng": -46.6564,
            "endLat": -22.9105,
            "endLng": -43.1631,
            "activityType": "FLYING",
            "distanceMeters": 366000,
        },
        # Stop 1: Ipanema Beach (matches 2 photos at 17:55 & 18:25)
        {
            "kind": "visit",
            "start": "2025-09-19T16:30:00-03:00",
            "end": "2025-09-20T08:45:00-03:00",
            "lat": -22.9862,
            "lng": -43.2036,
            "semanticType": "UNKNOWN",
            "placeId": "ChIJ_MOCK_RIO_IPANEMA",
            "probability": 0.95,
        },
        # Car ride: Ipanema -> Corcovado
        {
            "kind": "activity",
            "start": "2025-09-20T09:00:00-03:00",
            "end": "2025-09-20T09:40:00-03:00",
            "startLat": -22.9866,
            "startLng": -43.2044,
            "endLat": -22.9519,
            "endLng": -43.2105,
            "activityType": "IN_PASSENGER_VEHICLE",
            "distanceMeters": 6200,
            "path": _make_path(ipanema_to_corcovado, "2025-09-20T09:00:00-03:00", 40),
        },
        # Stop 2: Christ the Redeemer / Corcovado (matches 2 photos at 10:35 & 11:45)
        {
            "kind": "visit",
            "start": "2025-09-20T09:45:00-03:00",
            "end": "2025-09-20T13:00:00-03:00",
            "lat": -22.9519,
            "lng": -43.2105,
            "semanticType": "UNKNOWN",
            "placeId": "ChIJ_MOCK_RIO_CORCOVADO",
            "probability": 0.96,
        },
        # Car ride: Corcovado -> Sugarloaf & Urca
        {
            "kind": "activity",
            "start": "2025-09-20T15:15:00-03:00",
            "end": "2025-09-20T15:55:00-03:00",
            "startLat": -22.9519,
            "startLng": -43.2105,
            "endLat": -22.9492,
            "endLng": -43.1545,
            "activityType": "IN_PASSENGER_VEHICLE",
            "distanceMeters": 7400,
            "path": _make_path(corcovado_to_sugarloaf, "2025-09-20T15:15:00-03:00", 40),
        },
        # Stop 3: Sugarloaf & Urca (matches 3 photos)
        {
            "kind": "visit",
            "start": "2025-09-20T16:00:00-03:00",
            "end": "2025-09-20T19:30:00-03:00",
            "lat": -22.9492,
            "lng": -43.1545,
            "semanticType": "UNKNOWN",
            "placeId": "ChIJ_MOCK_RIO_SUGARLOAF",
            "probability": 0.95,
        },
        {
            "kind": "visit",
            "start": "2025-09-21T09:00:00-03:00",
            "end": "2025-09-21T12:00:00-03:00",
            "lat": -22.9550,
            "lng": -43.1645,
            "semanticType": "UNKNOWN",
            "placeId": "ChIJ_MOCK_RIO_PRAIA_VERMELHA",
            "probability": 0.93,
        },
        {
            "kind": "visit",
            "start": "2025-09-21T16:30:00-03:00",
            "end": "2025-09-21T19:00:00-03:00",
            "lat": -22.9481,
            "lng": -43.1620,
            "semanticType": "UNKNOWN",
            "placeId": "ChIJ_MOCK_RIO_URCA",
            "probability": 0.94,
        },
        # Return flight SDU -> CGH
        {
            "kind": "activity",
            "start": "2025-09-21T20:15:00-03:00",
            "end": "2025-09-21T21:20:00-03:00",
            "startLat": -22.9105,
            "startLng": -43.1631,
            "endLat": -23.6261,
            "endLng": -46.6564,
            "activityType": "FLYING",
            "distanceMeters": 366000,
        },
    ]


def _build_japan_segments() -> list[dict[str, Any]]:
    nrt_to_tokyo_pts = _interpolate_points((35.7720, 140.3929), (35.6595, 139.7004), 8)
    tokyo_to_hakone_pts = [
        (35.6909, 139.7003),
        (35.5308, 139.4426),
        (35.3315, 139.2770),
        (35.2562, 139.1558),
        (35.2324, 139.1069),
        (35.2046, 139.0254),
    ]
    hakone_to_kyoto_pts = [
        (35.2562, 139.1558),
        (35.1032, 139.0777),
        (35.1264, 138.9107),
        (34.9717, 138.3891),
        (34.7038, 137.7347),
        (35.1709, 136.8815),
        (35.3142, 136.2897),
        (34.9858, 135.7588),
    ]
    kyoto_to_osaka_pts = [
        (34.9858, 135.7588),
        (34.9206, 135.6974),
        (34.8515, 135.6177),
        (34.7335, 135.5003),
        (34.7025, 135.4959),
        (34.6687, 135.5013),
    ]
    return [
        {
            "kind": "activity",
            "start": "2025-10-09T01:30:00-03:00",
            "end": "2025-10-10T15:00:00+09:00",
            "startLat": -23.4356,
            "startLng": -46.4731,
            "endLat": 35.7720,
            "endLng": 140.3929,
            "activityType": "FLYING",
            "distanceMeters": 18530000,
        },
        {
            "kind": "activity",
            "start": "2025-10-10T15:45:00+09:00",
            "end": "2025-10-10T17:10:00+09:00",
            "startLat": 35.7720,
            "startLng": 140.3929,
            "endLat": 35.6595,
            "endLng": 139.7004,
            "activityType": "IN_TRAIN",
            "distanceMeters": 68500,
            "path": _make_path(nrt_to_tokyo_pts, "2025-10-10T15:45:00+09:00", 85),
        },
        {
            "kind": "visit",
            "start": "2025-10-10T17:30:00+09:00",
            "end": "2025-10-10T21:00:00+09:00",
            "lat": 35.6595,
            "lng": 139.7004,
            "semanticType": "UNKNOWN",
            "placeId": "ChIJ_MOCK_TOKYO_SHIBUYA",
            "probability": 0.95,
        },
        {
            "kind": "visit",
            "start": "2025-10-11T08:45:00+09:00",
            "end": "2025-10-11T12:15:00+09:00",
            "lat": 35.7148,
            "lng": 139.7967,
            "semanticType": "UNKNOWN",
            "placeId": "ChIJ_MOCK_TOKYO_SENSOJI",
            "probability": 0.96,
        },
        {
            "kind": "visit",
            "start": "2025-10-12T19:15:00+09:00",
            "end": "2025-10-12T21:30:00+09:00",
            "lat": 35.6930,
            "lng": 139.6996,
            "semanticType": "UNKNOWN",
            "placeId": "ChIJ_MOCK_TOKYO_SHINJUKU",
            "probability": 0.93,
        },
        {
            "kind": "activity",
            "start": "2025-10-13T08:30:00+09:00",
            "end": "2025-10-13T10:40:00+09:00",
            "startLat": 35.6909,
            "startLng": 139.7003,
            "endLat": 35.2046,
            "endLng": 139.0254,
            "activityType": "IN_TRAIN",
            "distanceMeters": 87400,
            "path": _make_path(tokyo_to_hakone_pts, "2025-10-13T08:30:00+09:00", 130),
        },
        {
            "kind": "visit",
            "start": "2025-10-13T10:50:00+09:00",
            "end": "2025-10-13T14:30:00+09:00",
            "lat": 35.2046,
            "lng": 139.0254,
            "semanticType": "UNKNOWN",
            "placeId": "ChIJ_MOCK_HAKONE_ASHI",
            "probability": 0.94,
        },
        {
            "kind": "timelinePath",
            "start": "2025-10-13T15:20:00+09:00",
            "end": "2025-10-13T16:10:00+09:00",
            "path": [
                {"lat": 35.2280, "lng": 139.0290, "time": "2025-10-13T15:20:00+09:00"},
                {"lat": 35.2392, "lng": 139.0428, "time": "2025-10-13T15:35:00+09:00"},
                {"lat": 35.2492, "lng": 139.0548, "time": "2025-10-13T15:55:00+09:00"},
                {"lat": 35.2508, "lng": 139.0642, "time": "2025-10-13T16:10:00+09:00"},
            ],
        },
        {
            "kind": "visit",
            "start": "2025-10-13T17:00:00+09:00",
            "end": "2025-10-14T10:30:00+09:00",
            "lat": 35.2481,
            "lng": 139.0596,
            "semanticType": "UNKNOWN",
            "placeId": "ChIJ_MOCK_HAKONE_GORA",
            "probability": 0.93,
        },
        {
            "kind": "activity",
            "start": "2025-10-14T12:00:00+09:00",
            "end": "2025-10-14T14:25:00+09:00",
            "startLat": 35.2562,
            "startLng": 139.1558,
            "endLat": 34.9858,
            "endLng": 135.7588,
            "activityType": "IN_TRAIN",
            "distanceMeters": 368000,
            "path": _make_path(hakone_to_kyoto_pts, "2025-10-14T12:00:00+09:00", 145),
        },
        {
            "kind": "visit",
            "start": "2025-10-15T07:00:00+09:00",
            "end": "2025-10-15T10:30:00+09:00",
            "lat": 34.9671,
            "lng": 135.7727,
            "semanticType": "UNKNOWN",
            "placeId": "ChIJ_MOCK_KYOTO_FUSHIMI",
            "probability": 0.97,
        },
        {
            "kind": "visit",
            "start": "2025-10-16T09:30:00+09:00",
            "end": "2025-10-16T12:45:00+09:00",
            "lat": 35.0170,
            "lng": 135.6713,
            "semanticType": "UNKNOWN",
            "placeId": "ChIJ_MOCK_KYOTO_ARASHIYAMA",
            "probability": 0.95,
        },
        {
            "kind": "visit",
            "start": "2025-10-16T16:45:00+09:00",
            "end": "2025-10-16T20:15:00+09:00",
            "lat": 35.0037,
            "lng": 135.7756,
            "semanticType": "UNKNOWN",
            "placeId": "ChIJ_MOCK_KYOTO_GION",
            "probability": 0.94,
        },
        {
            "kind": "visit",
            "start": "2025-10-17T10:30:00+09:00",
            "end": "2025-10-17T13:00:00+09:00",
            "lat": 35.0394,
            "lng": 135.7292,
            "semanticType": "UNKNOWN",
            "placeId": "ChIJ_MOCK_KYOTO_KINKAKUJI",
            "probability": 0.96,
        },
        {
            "kind": "activity",
            "start": "2025-10-18T14:00:00+09:00",
            "end": "2025-10-18T14:50:00+09:00",
            "startLat": 34.9858,
            "startLng": 135.7588,
            "endLat": 34.6687,
            "endLng": 135.5013,
            "activityType": "IN_TRAIN",
            "distanceMeters": 46500,
            "path": _make_path(kyoto_to_osaka_pts, "2025-10-18T14:00:00+09:00", 50),
        },
        {
            "kind": "visit",
            "start": "2025-10-18T18:00:00+09:00",
            "end": "2025-10-18T22:00:00+09:00",
            "lat": 34.6687,
            "lng": 135.5013,
            "semanticType": "UNKNOWN",
            "placeId": "ChIJ_MOCK_OSAKA_DOTONBORI",
            "probability": 0.96,
        },
        {
            "kind": "visit",
            "start": "2025-10-19T09:45:00+09:00",
            "end": "2025-10-19T12:15:00+09:00",
            "lat": 34.6873,
            "lng": 135.5262,
            "semanticType": "UNKNOWN",
            "placeId": "ChIJ_MOCK_OSAKA_CASTLE",
            "probability": 0.95,
        },
        {
            "kind": "visit",
            "start": "2025-10-19T12:45:00+09:00",
            "end": "2025-10-19T14:15:00+09:00",
            "lat": 34.6659,
            "lng": 135.5063,
            "semanticType": "UNKNOWN",
            "placeId": "ChIJ_MOCK_OSAKA_KUROMON",
            "probability": 0.92,
        },
        {
            "kind": "activity",
            "start": "2025-10-19T18:30:00+09:00",
            "end": "2025-10-20T09:15:00-03:00",
            "startLat": 34.4320,
            "startLng": 135.2304,
            "endLat": -23.4356,
            "endLng": -46.4731,
            "activityType": "FLYING",
            "distanceMeters": 18890000,
        },
    ]


def serialize_android_timeline(canonical: list[dict[str, Any]]) -> dict[str, Any]:
    semantic_segments: list[dict[str, Any]] = []
    for seg in canonical:
        if seg["kind"] == "visit":
            semantic_segments.append(
                {
                    "startTime": seg["start"],
                    "endTime": seg["end"],
                    "visit": {
                        "hierarchyLevel": 0,
                        "probability": seg["probability"],
                        "topCandidate": {
                            "placeId": seg["placeId"],
                            "semanticType": seg["semanticType"],
                            "probability": seg["probability"],
                            "placeLocation": {"latLng": f"{seg['lat']}°, {seg['lng']}°"},
                        },
                    },
                }
            )
        elif seg["kind"] == "activity":
            semantic_segments.append(
                {
                    "startTime": seg["start"],
                    "endTime": seg["end"],
                    "activity": {
                        "start": {"latLng": f"{seg['startLat']}°, {seg['startLng']}°"},
                        "end": {"latLng": f"{seg['endLat']}°, {seg['endLng']}°"},
                        "distanceMeters": seg["distanceMeters"],
                        "topCandidate": {"type": seg["activityType"], "probability": 0.94},
                    },
                }
            )
            if "path" in seg:
                semantic_segments.append(
                    {
                        "startTime": seg["start"],
                        "endTime": seg["end"],
                        "timelinePath": [
                            {"point": f"{pt['lat']}°, {pt['lng']}°", "time": pt["time"]}
                            for pt in seg["path"]
                        ],
                    }
                )
        elif seg["kind"] == "timelinePath":
            semantic_segments.append(
                {
                    "startTime": seg["start"],
                    "endTime": seg["end"],
                    "timelinePath": [
                        {"point": f"{pt['lat']}°, {pt['lng']}°", "time": pt["time"]}
                        for pt in seg["path"]
                    ],
                }
            )

    return {
        "semanticSegments": semantic_segments,
        "rawSignals": [],
        "userLocationProfile": {
            "frequentPlaces": [
                {
                    "placeId": "ChIJ_MOCK_HOME_SP",
                    "placeLocation": "-23.5615°, -46.6559°",
                    "label": "HOME",
                },
                {
                    "placeId": "ChIJ_MOCK_WORK_SP",
                    "placeLocation": "-23.5874°, -46.6821°",
                    "label": "WORK",
                },
            ]
        },
    }


def serialize_ios_timeline(canonical: list[dict[str, Any]]) -> list[dict[str, Any]]:
    entries: list[dict[str, Any]] = []
    for seg in canonical:
        if seg["kind"] == "visit":
            entries.append(
                {
                    "startTime": seg["start"],
                    "endTime": seg["end"],
                    "visit": {
                        "hierarchyLevel": "0",
                        "probability": str(seg["probability"]),
                        "topCandidate": {
                            "placeID": seg["placeId"],
                            "semanticType": seg["semanticType"],
                            "probability": str(seg["probability"]),
                            "placeLocation": f"geo:{seg['lat']},{seg['lng']}",
                        },
                    },
                }
            )
        elif seg["kind"] == "activity":
            entries.append(
                {
                    "startTime": seg["start"],
                    "endTime": seg["end"],
                    "activity": {
                        "start": f"geo:{seg['startLat']},{seg['startLng']}",
                        "end": f"geo:{seg['endLat']},{seg['endLng']}",
                        "distanceMeters": str(seg["distanceMeters"]),
                        "topCandidate": {"type": seg["activityType"], "probability": "0.94"},
                    },
                }
            )
            if "path" in seg:
                start_dt = datetime.fromisoformat(seg["start"])
                entries.append(
                    {
                        "startTime": seg["start"],
                        "endTime": seg["end"],
                        "timelinePath": [
                            {
                                "point": f"geo:{pt['lat']},{pt['lng']}",
                                "durationMinutesOffsetFromStartTime": str(
                                    int(
                                        (datetime.fromisoformat(pt["time"]) - start_dt).total_seconds()
                                        // 60
                                    )
                                ),
                            }
                            for pt in seg["path"]
                        ],
                    }
                )
        elif seg["kind"] == "timelinePath":
            start_dt = datetime.fromisoformat(seg["start"])
            entries.append(
                {
                    "startTime": seg["start"],
                    "endTime": seg["end"],
                    "timelinePath": [
                        {
                            "point": f"geo:{pt['lat']},{pt['lng']}",
                            "durationMinutesOffsetFromStartTime": str(
                                int(
                                    (datetime.fromisoformat(pt["time"]) - start_dt).total_seconds()
                                    // 60
                                )
                            ),
                        }
                        for pt in seg["path"]
                    ],
                }
            )

    return entries


def build_takeout_sidecar(spec: PhotoSpec) -> dict[str, Any]:
    dt_utc = datetime.fromisoformat(spec.taken_at_iso).astimezone(timezone.utc)
    ts = int(dt_utc.timestamp())
    return {
        "title": spec.filename,
        "description": spec.caption,
        "imageViews": "1",
        "creationTime": {
            "timestamp": str(ts + 120),
            "formatted": dt_utc.strftime("%b %d, %Y, %I:%M:%S %p UTC"),
        },
        "photoTakenTime": {
            "timestamp": str(ts),
            "formatted": dt_utc.strftime("%b %d, %Y, %I:%M:%S %p UTC"),
        },
        "geoData": {
            "latitude": spec.lat,
            "longitude": spec.lng,
            "altitude": spec.altitude_m,
            "latitudeSpan": 0.0,
            "longitudeSpan": 0.0,
        },
        "geoDataExif": {
            "latitude": spec.lat,
            "longitude": spec.lng,
            "altitude": spec.altitude_m,
            "latitudeSpan": 0.0,
            "longitudeSpan": 0.0,
        },
        "googlePhotosOrigin": {"mobileUpload": {"deviceType": "ANDROID_PHONE"}},
    }


def resolve_source_jpeg(trip_slug: str, spec: PhotoSpec) -> bytes:
    """
    Prefer raw generated images in mock-data/sources/; otherwise read canonical
    committed JPEGs losslessly so regeneration works cleanly on a fresh clone.
    """
    raw_path = SOURCES_DIR / spec.source_name
    if raw_path.exists():
        return render_clean_jpeg(raw_path, spec.width, spec.height, spec.crop_burst)

    trip_exif = TRIPS_DIR / trip_slug / "photos-with-exif" / spec.filename
    if trip_exif.exists():
        return trip_exif.read_bytes()

    legacy_japan = MOCK_DIR / "photos-with-exif" / spec.filename
    if trip_slug == "japan-autumn" and legacy_japan.exists():
        return legacy_japan.read_bytes()

    raise FileNotFoundError(
        f"Missing source image for {trip_slug}/{spec.filename} (checked {raw_path}, {trip_exif})"
    )


def main() -> None:
    trip_segments_map: dict[str, list[dict[str, Any]]] = {
        "patagonia-roadtrip": _build_patagonia_segments(),
        "italy-classic": _build_italy_segments(),
        "rio-weekend": _build_rio_segments(),
        "japan-autumn": _build_japan_segments(),
    }

    # Pre-read all source JPEGs into memory before writing output folders
    loaded_by_trip: dict[str, dict[str, bytes]] = {}
    for trip in TRIPS:
        loaded_by_trip[trip.slug] = {
            spec.filename: resolve_source_jpeg(trip.slug, spec) for spec in trip.photos
        }

    TIMELINES_DIR.mkdir(parents=True, exist_ok=True)
    TRIPS_DIR.mkdir(parents=True, exist_ok=True)

    # 1. Build per-trip artifacts under mock-data/trips/<slug>/
    catalog_manifest: list[dict[str, Any]] = []
    for trip in TRIPS:
        tdir = TRIPS_DIR / trip.slug
        exif_dir = tdir / "photos-with-exif"
        nogps_dir = tdir / "photos-no-gps"

        for d in (exif_dir, nogps_dir):
            if d.exists():
                shutil.rmtree(d)
            d.mkdir(parents=True, exist_ok=True)

        for spec in trip.photos:
            base_jpeg = loaded_by_trip[trip.slug][spec.filename]
            (exif_dir / spec.filename).write_bytes(
                inject_exif_into_jpeg(base_jpeg, build_exif_app1_segment(spec, include_gps=True))
            )
            (nogps_dir / spec.filename).write_bytes(
                inject_exif_into_jpeg(base_jpeg, build_exif_app1_segment(spec, include_gps=False))
            )

        # Album ZIP (full EXIF GPS inside JPEGs)
        album_zip = tdir / "album.zip"
        with zipfile.ZipFile(album_zip, "w", compression=zipfile.ZIP_STORED) as zf:
            for spec in trip.photos:
                zf.write(exif_dir / spec.filename, arcname=f"{trip.title}/{spec.filename}")

        # Takeout ZIP (no-GPS JPEGs + `.supplemental-metadata.json` sidecars)
        takeout_zip = tdir / "takeout.zip"
        with zipfile.ZipFile(takeout_zip, "w", compression=zipfile.ZIP_DEFLATED) as zf:
            for spec in trip.photos:
                arc = f"Takeout/Google Photos/{trip.title}/{spec.filename}"
                zf.write(nogps_dir / spec.filename, arcname=arc)
                zf.writestr(
                    f"{arc}.supplemental-metadata.json",
                    json.dumps(build_takeout_sidecar(spec), indent=2),
                )

        # Per-trip quick itinerary & standalone Android/iOS timelines
        (tdir / "quick-itinerary.txt").write_text(trip.quick_itinerary, encoding="utf-8")

        trip_segs = trip_segments_map[trip.slug]
        (tdir / "timeline-android.json").write_text(
            json.dumps(serialize_android_timeline(trip_segs), indent=2, ensure_ascii=False) + "\n",
            encoding="utf-8",
        )
        (tdir / "timeline-ios.json").write_text(
            json.dumps(serialize_ios_timeline(trip_segs), indent=2, ensure_ascii=False) + "\n",
            encoding="utf-8",
        )

        # Preserve legacy top-level Japan paths for backwards compatibility
        if trip.slug == "japan-autumn":
            shutil.copy2(album_zip, MOCK_DIR / "google-photos-album.zip")
            shutil.copy2(takeout_zip, MOCK_DIR / "google-takeout-sample.zip")
            (MOCK_DIR / "quick-itinerary.txt").write_text(trip.quick_itinerary, encoding="utf-8")
            legacy_nogps = MOCK_DIR / "photos-no-gps"
            if legacy_nogps.exists():
                shutil.rmtree(legacy_nogps)
            shutil.copytree(nogps_dir, legacy_nogps)
            legacy_exif = MOCK_DIR / "photos-with-exif"
            if legacy_exif.exists():
                shutil.rmtree(legacy_exif)
            shutil.copytree(exif_dir, legacy_exif)

        unique_stops = []
        seen_stops = set()
        for p in trip.photos:
            if p.stop_id not in seen_stops:
                seen_stops.add(p.stop_id)
                unique_stops.append(p.stop_name)

        trip_meta = {
            "slug": trip.slug,
            "title": trip.title,
            "tagline": trip.tagline,
            "dateLabel": trip.date_label,
            "recommendedTheme": trip.recommended_theme,
            "defaultLayouts": list(trip.default_layouts),
            "stopNames": unique_stops,
            "photoCount": len(trip.photos),
            "coverFilename": trip.photos[0].filename,
            "filenames": [p.filename for p in trip.photos],
        }
        (tdir / "metadata.json").write_text(
            json.dumps(trip_meta, indent=2, ensure_ascii=False) + "\n", encoding="utf-8"
        )
        catalog_manifest.append(trip_meta)
        print(
            f"  ✓ {trip.slug:20s} | {len(trip.photos):2d} photos | "
            f"album.zip {album_zip.stat().st_size // 1024} KB | "
            f"stops: {' → '.join(unique_stops)}"
        )

    # 2. Compile combined 2025 master Android & iOS Timeline.json (Home + ALL 4 Trips!)
    master_canonical: list[dict[str, Any]] = []
    master_canonical.extend(_make_home_routine("2025-02", [24, 25, 26, 27, 28]))
    master_canonical.extend(trip_segments_map["patagonia-roadtrip"])
    master_canonical.extend(_make_home_routine("2025-04", [10, 11, 12, 13, 14]))
    master_canonical.extend(_make_home_routine("2025-06", [8, 9, 10, 11]))
    master_canonical.extend(trip_segments_map["italy-classic"])
    master_canonical.extend(_make_home_routine("2025-07", [10, 11, 12]))
    master_canonical.extend(_make_home_routine("2025-09", [12, 13, 14, 15, 16, 17]))
    master_canonical.extend(trip_segments_map["rio-weekend"])
    master_canonical.extend(_make_home_routine("2025-09", [24, 26, 28]))
    master_canonical.extend(trip_segments_map["japan-autumn"])
    master_canonical.extend(_make_home_routine("2025-10", [22, 23, 24]))

    (TIMELINES_DIR / "timeline-android.json").write_text(
        json.dumps(serialize_android_timeline(master_canonical), indent=2, ensure_ascii=False) + "\n",
        encoding="utf-8",
    )
    (TIMELINES_DIR / "timeline-ios.json").write_text(
        json.dumps(serialize_ios_timeline(master_canonical), indent=2, ensure_ascii=False) + "\n",
        encoding="utf-8",
    )

    # 3. Write combined catalog + ground-truth expectations JSON
    ground_truth = {
        "tripTitle": "Autumn in Japan 2025",
        "expectedHome": {"lat": -23.5615, "lng": -46.6559, "city": "São Paulo"},
        "expectedDetectedTrips": [
            {"slug": "japan-autumn", "startDate": "2025-10-10", "endDate": "2025-10-19", "destination": "Japan"},
            {"slug": "rio-weekend", "startDate": "2025-09-19", "endDate": "2025-09-21", "destination": "Rio de Janeiro"},
            {"slug": "italy-classic", "startDate": "2025-06-14", "endDate": "2025-06-21", "destination": "Italy"},
            {"slug": "patagonia-roadtrip", "startDate": "2025-03-05", "endDate": "2025-03-13", "destination": "Patagonia"},
        ],
        "trips": catalog_manifest,
        # Preserve top-level Japan photo specs for backward compatibility
        "photos": [
            {
                "filename": s.filename,
                "stopId": s.stop_id,
                "takenAtIso": s.taken_at_iso,
                "lat": s.lat,
                "lng": s.lng,
                "width": s.width,
                "height": s.height,
                "isBurstDuplicate": s.crop_burst,
                "expectedTimelineMatchType": s.match_type_expected,
            }
            for s in JAPAN_PHOTOS
        ],
        "allPhotosByTrip": {
            trip.slug: [
                {
                    "filename": s.filename,
                    "stopId": s.stop_id,
                    "stopName": s.stop_name,
                    "takenAtIso": s.taken_at_iso,
                    "lat": s.lat,
                    "lng": s.lng,
                    "width": s.width,
                    "height": s.height,
                    "isBurstDuplicate": s.crop_burst,
                    "expectedTimelineMatchType": s.match_type_expected,
                }
                for s in trip.photos
            ]
            for trip in TRIPS
        },
    }
    (MOCK_DIR / "expected-ground-truth.json").write_text(
        json.dumps(ground_truth, indent=2, ensure_ascii=False) + "\n", encoding="utf-8"
    )
    print(f"Master timelines built with {len(master_canonical)} canonical segments (Home + 4 Trips).")


if __name__ == "__main__":
    main()
