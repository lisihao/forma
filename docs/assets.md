# Public assets

The object models and texture files below originate from [Poly Haven](https://polyhaven.com/) and are provided under [CC0](https://polyhaven.com/license). The original models were simplified locally into static FMS1 meshes with `node tools/scan.mjs <asset-directory> <output-stem> 18000`; texture JPEGs are unmodified official 1K images. Source and destination SHA-256 values can be verified against the offline collection manifest.

Rebuild offline with `node tools/bake.mjs [local-input-root]`; the default input is `.local/scans`. The input root must contain `manifest.json` and the listed model directories. No network access is used. The converter may simplify further to meet the 18,000-triangle budget while preserving seams.

The `-arm.jpg` names follow a shared public naming convention. Elephant, slender and bust use the original **roughness-only** grayscale JPEGs from the source glTF; their metallic factor is zero. Consult `occlusion` in the catalogue before using R as ambient occlusion. All twelve source glTF materials omit an explicit occlusion texture, so this flag is false. The whale material also specifies a glTF specular-color extension which this catalogue does not encode.

| Key | Source and author | Original triangles | FMS1 triangles |
| --- | --- | ---: | ---: |
| vase | [Antique Ceramic Vase 01](https://polyhaven.com/a/antique_ceramic_vase_01) — James Ray Cock | 9408 | 9408 |
| elephant | [Carved Wooden Elephant](https://polyhaven.com/a/carved_wooden_elephant) — Greg Zaal | 2752 | 2752 |
| shell | [Lambis Shell](https://polyhaven.com/a/lambis_shell) — Kuutti Siitonen | 12498 | 12498 |
| brass | [Brass Vase 02](https://polyhaven.com/a/brass_vase_02) — Rico Cilliers | 6890 | 6890 |
| whale | [Bronze Whale Statue](https://polyhaven.com/a/bronze_whale_statue) — Tina | 3816 | 3816 |
| jug | [Jug 01](https://polyhaven.com/a/jug_01) — Kuutti Siitonen | 5770 | 5770 |
| slender | [Ceramic Vase 03](https://polyhaven.com/a/ceramic_vase_03) — James Ray Cock | 11136 | 11136 |
| ceramic | [Ceramic Vase 01](https://polyhaven.com/a/ceramic_vase_01) — James Ray Cock | 10296 | 10296 |
| bust | [Marble Bust 01](https://polyhaven.com/a/marble_bust_01) — Rico Cilliers | 17456 | 17456 |
| bowl | [Wooden Bowl 01](https://polyhaven.com/a/wooden_bowl_01) — Oliver Harries | 14122 | 14122 |
| compass | [Seadogs Compass](https://polyhaven.com/a/seadogs_compass) — Benny Weimer | 11645 | 11645 |
| basket | [Wicker Basket 01](https://polyhaven.com/a/wicker_basket_01) — Kuutti Siitonen | 22276 | 18000 |

## Public resource SHA-256

### vase

- `vase.mesh`: `b946bf5d83dd6b9dc05a1f18357d73c0fae6193fce13e5ca350e02081c3fe575`
- `vase.jpg`: `8ee51247bf13d76d3d4da3b99ca7d58bc9b14476250800d98385718887dd58de`
- `vase-arm.jpg`: `d4315346ead607ee6dada9e8e3710c0d804f47942056a2548e083133c0f8b5ce`
- `vase-normal.jpg`: `98cf0dceb4a95b73f41cb63f26ad6c26cf84ff6ff642bd216f4ce5343cb66cf7`

### elephant

- `elephant.mesh`: `8d27ce0a9ffd71bc6c0788580fadc8d49749305c7455908c9c1f6ea401ca4661`
- `elephant.jpg`: `420392c3087c709a7f1e0dd09042f1f194eb7edcb7551d124d6464f572d7f610`
- `elephant-arm.jpg`: `b9d04ca7311882c05c4f1f5a94cbaacd1e0b935d844de7acd56d845d4331370b`
- `elephant-normal.jpg`: `df066417c37f224d8d0acef8f221cc243ffcf4d8a4501aa0b8c0b82b4054c996`

### shell

- `shell.mesh`: `6d899c443c2a7e34f43c4d059a3040af05e26b741c3e53c6dd88d9934c1e741d`
- `shell.jpg`: `0b9296a51b8a157fff2245fced2a7723db9db4c7ea3e976802e1f9d3f93b7cc8`
- `shell-arm.jpg`: `360e5e637404cd8999914ba679d4bcc726b73016b69697631ba7ab33b31b4d2c`
- `shell-normal.jpg`: `285344a5bd1ea5710fdd0447be0fb7b86bd2b5a8d67f1c93d01d4201d8f3e369`

### brass

- `brass.mesh`: `d4dd6813217c3757c024f4b2253f89995b6749dedf73cb1064245f678fbd60db`
- `brass.jpg`: `d8f9edad2915c3988d6c2d094d581f3b9c72f4f81b81678038d52c856515041e`
- `brass-arm.jpg`: `c510b5b2a114d0f46ab525004450c195b52c45aeff01c7989b32fe4960053a9a`
- `brass-normal.jpg`: `5961c39266636828c0917e518cac001e6b0fd4c5d73bceb142d062b8e60b21a3`

### whale

- `whale.mesh`: `a271d07f8495e1f1c16273f0df43c4d5f56cd7b42a5d45d44bad356994fedc73`
- `whale.jpg`: `b7cc4ec674f2c49d09eb66bca291104a10c79a9b384faacb031b49df74c82655`
- `whale-arm.jpg`: `76ffa3b4f0e81208ddd23a13d0605a225d82b6502f5c847c270490ab96717a81`
- `whale-normal.jpg`: `2ecf3a3065ff56da0924ebd2f1e712c49d5f8e06823839a898857141e858cc92`

### jug

- `jug.mesh`: `172839b8fa98254a96ca9d9cd5e35e819adc3d1f5a60ab90e01044a603b39084`
- `jug.jpg`: `c716b455f46c1fa06745383f4237bb587a196c919e0af8b19fe207db192b74e4`
- `jug-arm.jpg`: `ca3559de912341bf0661ea89d2b33c8b804344124e1f0ba65f1d34cd2859f947`
- `jug-normal.jpg`: `f06aef6c2cbb434beee5323ce28b30c9f03bbc72bc1bfe291f6a2db926e027d7`

### slender

- `slender.mesh`: `ce4653db413ddf76dba9c3bc038a274fd045d2e73897245948941a513bae40b6`
- `slender.jpg`: `a939cd965fa2a3b5240e2c2a3cecdd404ae66542abb967d1ebcbdfa9657a0212`
- `slender-arm.jpg`: `5db8b7b46da1c0354aec3ace7c3c0234c35211614d4cc82b5d1dd6257d11ada3`
- `slender-normal.jpg`: `bf5afd92bcf977af46f2f279d8fc025ce1dd5f69f4205dc6ac2a97df1759d426`

### ceramic

- `ceramic.mesh`: `550e265551cebb1150c44eeffbf66ecd56981e5b5d272056768a911966e99439`
- `ceramic.jpg`: `5f7d22178b74a59fe92aa0ccc958b897e2fb80df514eb28b97000097c0e71beb`
- `ceramic-arm.jpg`: `121469880a7900513717685e9035dfc1b04613f85c778ab4e9dba98c1675d660`
- `ceramic-normal.jpg`: `c35b59d15e0f08db44b0bc8a5870bc65ae781819e5abf0447996d0faf05b7722`

### bust

- `bust.mesh`: `aa57666e973f234f41ec37e93826f1e51828c76b303aaf21e6d6cf5d6c1df47b`
- `bust.jpg`: `cbb7dccdc62d7eaa240eef7b4956969bf6e73c7338b64f1378629838ea22383c`
- `bust-arm.jpg`: `1c4502352dc936dd1f1c1a81b418706df1ce0445949874215015325f9b8921fb`
- `bust-normal.jpg`: `3d355904cd54c2de90d5d4310b80d43816fa2dd509f0a3445d654eab8e237c5f`

### bowl

- `bowl.mesh`: `bb9d74c1f902390d82e8b7940ee3485d51d290b8d845ca8a7348582d094f662d`
- `bowl.jpg`: `7c33269d85411cf905d5bb53d95bd148c174b26a3cfb86ee58a26735123098b1`
- `bowl-arm.jpg`: `206e84e320ebc4eb538a1509d3a59cfce5feb96596f7cae3700382d1a0790c81`
- `bowl-normal.jpg`: `f25955450f21c80e8db34b4621ceec3778199f73c8d5c3350367640cac8cc214`

### compass

- `compass.mesh`: `6ce51e068a62dcb368ded9ba05b04860428f3eb5d94c576c762b8ece5858fabf`
- `compass.jpg`: `f5bd77e551b00fcc5886cc5d13978a79447ce0be770277a116943e2ed635db27`
- `compass-arm.jpg`: `3a4dd86ffb9e3d3d3423fc399011a91f69a2bfb1ab9d181672e735b8aa0a48bb`
- `compass-normal.jpg`: `f5bdeb37f58d2967b9b31e9665e234be1b9f9e694ca35a4ca3ced17187de0ed5`

### basket

- `basket.mesh`: `70d73d9d9c81b1e0f22368bf618174040274ddfbde5c3320b2cba5ac74ea5c42`
- `basket.jpg`: `15156c7855d5642f6bb594edfad5bcdcfe11f87f3e109956cb9e8fdb15fef921`
- `basket-arm.jpg`: `5150638cbcd8f1bc07b76af3b60b31a4c5e7d38ce66ac8906b9c3192f3283b9a`
- `basket-normal.jpg`: `d06024a37ef330d05bf128b8488f72769af05e72d266ffbc810d7f09ea2b32f9`

## Other scene assets

See [wood](places/wood.md), [panoramas](places/scenery.md), and [characters](places/characters.md) for their sources, authors, licensing and hashes.
