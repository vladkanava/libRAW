# Джерела тестових зображень

Усі файли в цій теці або згенеровані скриптами репозиторію (`scripts/gen_fixtures.py`, `scripts/gen_big.py`), або є суспільним надбанням.

| Файл | Джерело | Ліцензія |
|---|---|---|
| landscape.jpg, portrait.jpg, night.jpg, backlit.jpg, gradients.png | `scripts/gen_fixtures.py` | CC0 (згенеровано) |
| building.jpg, fringe.png | `scripts/gen_building.py`, `scripts/gen_fringe.py` | CC0 (згенеровано) |
| dust.jpg | `scripts/gen_dust.py` | CC0 (згенеровано) |
| step.png | `scripts/gen_step.py` | CC0 (згенеровано) |
| portrait.heic | portrait.jpg, перекодовано pillow-heif | CC0 (згенеровано) |
| pd-portrait.jpg | NASA, jsc2003e41874 (офіційний портрет астронавта), images.nasa.gov, зменшено | Суспільне надбання (роботи NASA не захищені авторським правом у США) |
| pd-aircraft-sky.jpg | NASA, AFRC2025-0168-044 (X-59 у польоті), images.nasa.gov, зменшено | Суспільне надбання (NASA) |
| pd-depth.jpg | NASA/Kim Shiflett, KSC-20210122-PH-KLS01_0068 («Crawlerway Conditioning»), images.nasa.gov, зменшено до 1200×800 | Суспільне надбання (NASA) |
| synthetic.dng | `scripts/gen_dng.py` | CC0 (згенеровано) |
| ramp.png | `scripts/gen_fixtures.py` | CC0 (згенеровано) |
| jxl-preview.dng | `scripts/gen_jxl_dng.py` | CC0 (згенеровано) |
| presets/* | `tests/unit/writefixtures.test.ts` | CC0 (згенеровано) |
| blemish-portrait.jpg, blemish-sky.jpg | `scripts/gen_blemish.py`: штучні родимки, прищик, пляма на шкірі / пилинки й дріт поверх pd-portrait.jpg і pd-aircraft-sky.jpg | Суспільне надбання (NASA) + CC0 (вади згенеровано) |

Зображення NASA використано лише як тестові дані; вони не означають схвалення з боку NASA.
