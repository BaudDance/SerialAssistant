# Sarasa Mono SC web font

- Upstream: https://github.com/be5invis/Sarasa-Gothic
- Release: `v1.0.43`
- Archive: `SarasaMonoSC-TTF-Unhinted-1.0.43.7z`
- Source face: `SarasaMonoSC-Regular.ttf`
- License: SIL Open Font License 1.1 (see `SarasaGothic-OFL.txt`)

The built-in serial data font uses 1 em for a Chinese character and 0.5 em for a printable ASCII character, preserving two-column alignment for Chinese text and making it more compact at the same font size.

The web font was converted without subsetting using fontTools 4.63.0:

```sh
uvx --from 'fonttools[woff]==4.63.0' fonttools ttLib.woff2 compress \
  SarasaMonoSC-Regular.ttf \
  -o SarasaMonoSC-Regular-1.0.43.woff2
```

SHA-256:

```text
adaac9cbf8285d617ee361185112215d81d765294ed975f8515fe6c2347944f5  SarasaMonoSC-Regular-1.0.43.woff2
32c932e0dbae4f6e6386964bbc2d04178707665a05ca65cf636241af13d50a53  SarasaGothic-OFL.txt
```
