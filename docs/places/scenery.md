# Window scenery sources

These are the original, unmodified 8K tonemapped JPEG panoramas published by Poly Haven. Their 8192 × 4096 pixel dimensions and equirectangular projection cover 360° horizontally and 180° vertically; they are not the site's single-view backplates. The landscape JPEGs are CC0; Poly Haven explicitly permits redistribution and commercial use in its [asset licence](https://polyhaven.com/license). Attribution is not required by CC0 but is retained here for provenance.

The suggested `u` is the horizontal image coordinate, measured left to right from 0 to 1 in the original equirectangular image. It is an approximate window-centre starting point, not a camera rotation convention; renderers that flip or rotate environment textures must convert it. The horizon is near the vertical middle. These choices were visually reviewed against Poly Haven's equirectangular previews, not against a rendered interior.

| Local file | Source and author | Suggested u | Original size | SHA-256 |
| --- | --- | ---: | ---: | --- |
| `public/places/coast.jpg` | [Secluded Beach](https://polyhaven.com/a/secluded_beach) — Greg Zaal (panorama; Rico Cilliers is credited for separate backplates) | 0.554 | 7,853,973 bytes | `32d8c1b2d8a738c6b1cf34e3090aa7b388df1b31b962a2d2c7cfd3021852f1af` |
| `public/places/grove.jpg` | [Epping Forest 01](https://polyhaven.com/a/epping_forest_01) — Andreas Mischok | 0.70 | 12,335,521 bytes | `96c641a18238c06c5e2fce19f8ec976c65304cd13368015b6c0b8ebab78c703a` |
| `public/places/dusk.jpg` | [Kiara 8 Sunset](https://polyhaven.com/a/kiara_8_sunset) — Greg Zaal | 0.62 | 6,099,306 bytes | `75be8ba8a69cc475d8891decf8c2a77e76dd51249e07d7a7a164de72d23aaaf4` |

Original panorama downloads:

- Coast: <https://dl.polyhaven.org/file/ph-assets/HDRIs/extra/Tonemapped%20JPG/secluded_beach.jpg>
- Grove: <https://dl.polyhaven.org/file/ph-assets/HDRIs/extra/Tonemapped%20JPG/epping_forest_01.jpg>
- Dusk: <https://dl.polyhaven.org/file/ph-assets/HDRIs/extra/Tonemapped%20JPG/kiara_8_sunset.jpg>

Coast centres the sunlit water between rocky shores; the sand and rocks are nearer at the bottom. Grove centres the water visible through green trees; nearby canopy frames the opening. Dusk centres the golden sun and distant mountain valley; the rocky ground is nearer at the bottom. Avoid framing too far downward if the window should emphasise distant scenery.

The official API listed the tonemapped JPEGs only at 8K for these assets; its 2K/4K options were HDR or EXR. Consequently all three originals exceed the preferred 4 MB target. They have not been resized, recompressed or otherwise edited. Each downloaded file's byte count and MD5 match the corresponding Poly Haven `files` API response; SHA-256 above identifies the actual local bytes. Checks made 2026-12-22.

## Shop panoramas

The shop shares the coast panorama with Places. The other two are also original tonemapped JPEGs from [Poly Haven](https://polyhaven.com/license). The local file sizes and digests agree with the [Venice](https://api.polyhaven.com/files/venice_sunset) and [workshop](https://api.polyhaven.com/files/artist_workshop) file records. The browser decodes a lower-resolution copy at run time.

| Local file | Source and author | Original size | SHA-256 |
| --- | --- | ---: | --- |
| `public/places/sunset.jpg` | [Venice Sunset](https://polyhaven.com/a/venice_sunset) by Greg Zaal | 4,822,313 bytes | `1fde00d96f688a4a10cf76781d7e8f51295819d7ef242a74d85f029ddd9346be` |
| `public/places/studio.jpg` | [Artist Workshop](https://polyhaven.com/a/artist_workshop) by Oliksiy Yakovlyev | 5,156,645 bytes | `3d1a24d3255246fd53a3eeefca5b30dc0540c62406dd5be93ada1912557f61b1` |
