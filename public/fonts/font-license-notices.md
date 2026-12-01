# Self-hosted web fonts

The site bundles local WOFF2 subsets of Manrope and DM Mono to avoid contacting Google Fonts when a page loads.

- Manrope v23: variable weights 500–800, Latin and Latin Extended subsets. Copyright 2018 The Manrope Project Authors. See [OFL-Manrope.txt](./OFL-Manrope.txt).
- DM Mono v16: weights 400 and 500, Latin and Latin Extended subsets. Copyright 2020 The DM Mono Project Authors. See [OFL-DM-Mono.txt](./OFL-DM-Mono.txt).

The font files were downloaded from the Google Fonts CSS API response for:
`https://fonts.googleapis.com/css2?family=DM+Mono:wght@400;500&family=Manrope:wght@500;600;700;800&display=swap`

The corresponding WOFF2 resources are versioned at `fonts.gstatic.com` (`dmmono/v16` and `manrope/v23`). The license files are copied from the [`google/fonts` Manrope](https://github.com/google/fonts/blob/main/ofl/manrope/OFL.txt) and [DM Mono](https://github.com/google/fonts/blob/main/ofl/dmmono/OFL.txt) directories. The downloaded web subsets are bundled as served, with no further font modifications, under their included SIL Open Font License 1.1 notices.
