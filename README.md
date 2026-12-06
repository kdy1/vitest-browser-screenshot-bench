# vitest-browser-screenshot-bench

This repository measures `toMatchScreenshot` of Vitest browser mode with two
installs of `@vitest/browser` 5.1.2:

- **stock**: the published package. It decodes and encodes PNG files with
  `pngjs` 7.0.0 and compares images with `diff` from `@blazediff/core`
  1.10.0.
- **anyformat**: the same package with a small patch, applied with pnpm
  `patchedDependencies`. The PNG codec and the comparator call
  [`@swc/anyformat-image`](https://www.npmjs.com/package/@swc/anyformat-image)
  0.2.0. `pngjs` and `@blazediff/core` are not installed.

Both projects run the same test files against the same reference images in
the same Chromium. Only the codec and the comparator differ.

Tracking issue: <https://github.com/swc-project/anyformat/issues/26>.

The patch is a prototype for this measurement. It is not a proposed
implementation for Vitest.

## What is measured and why

When `expect.element(locator).toMatchScreenshot()` runs, the browser takes a
screenshot and sends the PNG file to the Vitest process in Node.js. Vitest
then decodes the reference and the screenshot, compares them, and, when they
differ, makes a diff image and encodes it as a PNG file. This work runs
synchronously on the main thread of the Vitest process.

The questions are:

1. How much of the wall time of a screenshot suite is this codec and
   comparator work?
2. How much of it does a native codec and comparator remove?
3. Do the results stay the same (pass or fail, pixel counts, diff images)?

## The patch

The patch is
[`anyformat/patches/@vitest__browser@5.1.2.patch`](anyformat/patches/@vitest__browser@5.1.2.patch).
It changes only `dist/index.js`:

- the imports: `pngjs` and `@blazediff/core` are replaced by
  `@swc/anyformat-image`,
- the `codec` object (`decode` and `encode`),
- the call to the comparator inside the `pixelmatch` function.

[`anyformat/pnpm-workspace.yaml`](anyformat/pnpm-workspace.yaml) adds
`@swc/anyformat-image` as a dependency of `@vitest/browser` and removes
`pngjs` and `@blazediff/core`.

| Stock (`@vitest/browser` 5.1.2) | Patch |
| --- | --- |
| `PNG.sync.read(buffer)` | `decodeSync(buffer, { formats: ['png'], orientation: 'ignore' })` |
| pngjs metadata (`alpha`, `bpp`, `color`, `colorType`, `depth`, `interlace`, `palette`, `width`, `height`) | the same fields, computed from `info.colorType`, `info.bitDepth`, and `info.interlaced` (Vitest itself reads only `width` and `height`) |
| `PNG.sync.write(png)`: 8-bit RGBA, adaptive filter, zlib level 9 with the `Z_RLE` strategy | `encodeSync(image, { format: 'png', colorType: 'rgba', compression: 'fast' })`: 8-bit RGBA, adaptive filter, zlib level 3 |
| `diff(a, b, output, width, height, options)` from `@blazediff/core` 1.10.0 | `compareImagesSync(a, b, { algorithm: 'pixelmatch7', ...options, diff: createDiff ? 'raw' : null })` |
| return value of `diff()` | `diffPixels` |

The environment variable `VITEST_ANYFORMAT_PNG_COMPRESSION` selects another
compression level: `none`, `fastest`, `fast` (the default of the patch),
`balanced`, or `high`.

`@blazediff/core` 1.10.0 gives the same results as pixelmatch 7 (the YIQ
color metric and a checkerboard background for semi-transparent pixels), so
the patch uses `algorithm: 'pixelmatch7'`. The parity check below tests this.

## The suite

Three test files with 66 assertions, one `toMatchScreenshot` call each. Each
test renders a page from a fixed seed: text, flex and grid layout, CSS
gradients, SVG charts, and canvas "photos" with noise.

| File | Assertions | Element size |
| --- | ---: | --- |
| `component.test.js` | 30 | 400 x 300 |
| `viewport.test.js` | 24 | 1280 x 720 |
| `full-page.test.js` | 12 | 1920 x 3000 |

The tests are in [`shared/tests/`](shared/tests/) and the Vitest config is
[`shared/config.mjs`](shared/config.mjs). `pnpm run setup` copies the tests
into both projects. Headless Chromium, viewport 1920 x 1080, the default
reporter, and the default file parallelism (the three files run in parallel
browser pages). Chromium writes 8-bit RGB PNG files.

## Scenarios

`pnpm run fixtures` makes three sets of reference images in `fixtures/`:

- **A1 match-bytes**: the references are the PNG files that Chromium wrote.
  Vitest takes one screenshot, sees that its bytes equal the reference, and
  returns. The codec and the comparator do not run. A1 is a control: it
  shows the time of the browser and of Vitest itself.
- **A2 match-pixels**: the references have the same pixels, but pngjs wrote
  them again, so the bytes differ (as after a re-encode or an optimizer).
  Vitest takes one screenshot, decodes the reference and the screenshot, and
  compares them once without a diff image.
- **B mismatch**: the references have a changed rectangle (6% of the area,
  above the threshold), a band of rows moved by one pixel, and noise below
  the threshold. Vitest takes two screenshots, decodes three times, compares
  three times (the last time with a diff image), encodes the diff image, and
  writes the actual and diff files. Each test catches the mismatch error,
  records its message, and passes. A test fails if the screenshot matches.
  `expect.element` does not retry `toMatchScreenshot`, so the work does not
  depend on speed.

The reference images are not in the repository. They depend on the fonts
and the Chromium build of the machine, so each machine makes its own. The
seeds and the changes are fixed, so the content is the same on every
machine with the same fonts.

## Measurements

| Command | What it does |
| --- | --- |
| `pnpm run bench:e2e` | The wall time of whole `vitest run` processes. 2 warm-up and 10 measured runs of each configuration, interleaved. Groups: `default` (A1, A2, B in both projects, and A2 and B of anyformat with one thread), `encode` (B with each compression level), `nfp` (`--no-file-parallelism`). |
| `pnpm run bench:micro` | The codec and the comparator alone, in Node.js, per operation and image set. It loads the exact code of each project's installed `@vitest/browser`. It runs anyformat with the default thread count and with `RAYON_NUM_THREADS=1`, and the encode operation with each compression level. |
| `pnpm run check:parity` | Compares the pixel count and the diff image of the anyformat algorithms, pixelmatch 6, 7, and 8, and `@blazediff/core` 2.0.3 with `@blazediff/core` 1.10.0, on 66 real and 40 synthetic image pairs. |
| `pnpm run check:correctness` | Runs each project and scenario once with the JSON reporter and a module trace. Checks that both projects give the same results, the same pixel counts, pixel-identical diff images, and the same decoded pixels, and that the anyformat project does not load `pngjs` or `@blazediff/core`. |
| `pnpm run aggregate` | Writes [RESULTS.md](RESULTS.md) and the tables below from the files in [`results/`](results/). |

## How to run

You need Linux or macOS, Node.js 24, and pnpm 12.18.0 (for example with
`corepack enable`). Windows is not tested.

```sh
git clone https://github.com/kdy1/vitest-browser-screenshot-bench.git
cd vitest-browser-screenshot-bench
pnpm install --frozen-lockfile    # the root project: tools of the checks
pnpm run setup                    # both projects and Chromium
pnpm run fixtures                 # the reference images
pnpm run check:correctness
pnpm run check:parity
pnpm run bench:micro
pnpm run bench:e2e --group all
pnpm run aggregate
```

`pnpm run setup` runs `pnpm install --frozen-lockfile` in `stock/` and
`anyformat/`, and `pnpm exec playwright install chromium` in `stock/`. Both
projects use Playwright 1.65.2, so one browser install is enough. On a new
Linux machine, Chromium also needs system libraries. Install them with:

```sh
pnpm --dir stock exec playwright install --with-deps chromium
```

Options:

- `pnpm run bench:e2e --group default|encode|nfp|all --warmup 2 --runs 10`
- `pnpm run bench:micro --quick` (1 warm-up and 2 measured passes, for a
  smoke test)
- `pnpm run setup --no-browser`

Before each series, the scripts log the load average, the idle CPU share,
and the CPU use of the busiest process to `results/load.ndjson`. If the
1-minute load is above `BENCH_MAX_LOAD` (default 2), they wait up to
`BENCH_MAX_WAIT` seconds (default 900). Close other programs before a measurement.

On this machine, the series took about: e2e `default` 20 minutes, `encode`
20 minutes, `nfp` 20 minutes, micro 17 minutes, and the correctness check
2 minutes.

To run one scenario by hand:

```sh
pnpm run setup --no-browser      # copies the tests into both projects
cd anyformat
BENCH_SCENARIO=mismatch node node_modules/vitest/vitest.mjs run
```

The output goes to `out/` (not in the repository).

The scripts write their results into `results/` and replace the results
of this repository. `results/load.ndjson` gets a new line for each series.
Use `git diff` to compare your results with these, or `git checkout
results` to restore them.

## Results

<!-- results:start -->

<!-- This block is generated by `pnpm run aggregate`. Do not edit it. -->

The end-to-end series ran from 2026-12-05 14:36:02 to 2026-12-05 16:26:17 UTC. All tables, with the spread of each number, are in [RESULTS.md](RESULTS.md).

### Environment

| Item | Value |
| --- | --- |
| CPU | 13th Gen Intel(R) Core(TM) i7-13700F |
| Cores | 16 physical, 24 logical |
| Memory | 63 GiB |
| CPU frequency governor | powersave |
| OS | Ubuntu 24.04.5 LTS |
| Kernel | Linux 7.0.0-44-generic |
| Node.js | v24.22.1 |
| pnpm | 12.18.0 |
| Playwright | 1.65.2 |
| Chromium (headless shell) | 159.0.8154.6 |
| vitest, @vitest/browser | 5.1.2, 5.1.2 |
| pngjs, @blazediff/core (stock) | 7.0.0, 1.10.0 |
| @swc/anyformat-image (anyformat) | 0.2.0 |

### End-to-end

2 warm-up and 10 measured runs of each configuration, interleaved.

| Scenario | Stock mean (s) | anyformat mean (s) | Speedup (mean) | Stock median (s) | anyformat median (s) | Speedup (median) |
| --- | ---: | ---: | ---: | ---: | ---: | ---: |
| A1 match-bytes | 6.939 | 6.920 | 1.00x | 6.952 | 6.921 | 1.00x |
| A2 match-pixels | 9.983 | 7.465 | 1.34x | 9.978 | 7.441 | 1.34x |
| A2 match-pixels, anyformat 1 thread | 9.983 | 7.430 | 1.34x | 9.978 | 7.413 | 1.35x |
| B mismatch | 23.566 | 15.425 | 1.53x | 23.625 | 15.502 | 1.52x |
| B mismatch, anyformat 1 thread | 23.566 | 16.484 | 1.43x | 23.625 | 16.499 | 1.43x |

### End-to-end: time above A1

| Scenario | Stock: mean - A1 mean (s) | anyformat: mean - A1 mean (s) | Ratio |
| --- | ---: | ---: | ---: |
| A2 match-pixels | 3.045 | 0.545 | 5.59x |
| A2 match-pixels, anyformat 1 thread | 3.045 | 0.510 | 5.97x |
| B mismatch | 16.627 | 8.505 | 1.95x |
| B mismatch, anyformat 1 thread | 16.627 | 9.564 | 1.74x |

### End-to-end: PNG compression level

Scenario B. 2 warm-up and 10 measured runs of each configuration, interleaved. "Diff files" is the total size of the 66 diff images that Vitest wrote.

| Configuration | Mean (s) | Median (s) | SD (s) | Min (s) | Max (s) | Speedup (mean) | Diff files | Size vs pngjs |
| --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: |
| B-stock | 23.605 | 23.598 | 0.093 | 23.464 | 23.783 | 1.00x | 18.6 MB | 100.0% |
| B-anyformat-none | 14.927 | 14.985 | 0.224 | 14.465 | 15.206 | 1.58x | 379.5 MB | 2042.1% |
| B-anyformat-fastest | 14.729 | 14.730 | 0.120 | 14.459 | 14.870 | 1.60x | 28.0 MB | 150.8% |
| B-anyformat-fast | 15.451 | 15.503 | 0.198 | 15.042 | 15.651 | 1.53x | 13.8 MB | 74.4% |
| B-anyformat-balanced | 16.216 | 16.258 | 0.178 | 15.748 | 16.372 | 1.46x | 11.2 MB | 60.3% |
| B-anyformat-high | 20.928 | 20.939 | 0.176 | 20.613 | 21.192 | 1.13x | 10.2 MB | 55.0% |

### Micro: whole suite

Milliseconds for the whole suite (66 images): the sum of median x number of images.

| Operation | What it does per image | Stock | anyformat | Speedup | anyformat 1 thread | Speedup |
| --- | --- | ---: | ---: | ---: | ---: | ---: |
| decode | decode 3 PNG files | 4584 | 858 | 5.35x | 861 | 5.32x |
| compare | compare equal images, no diff image | 22 | 12 | 1.90x | 23 | 0.94x |
| compare-diff | compare different images, make a diff image | 891 | 204 | 4.38x | 843 | 1.06x |
| encode | encode the diff image | 3892 | 680 | 5.72x | 679 | 5.73x |
| vitest-match | A2 work: 2 decodes + 1 compare | 2896 | 574 | 5.05x | 593 | 4.89x |
| vitest-mismatch | B work: 3 decodes + 3 compares + 1 encode | 9790 | 1969 | 4.97x | 3050 | 3.21x |

### Micro: one 1920 x 3000 image

Milliseconds per 1920 x 3000 image (median).

| Operation | Stock | anyformat | Speedup | anyformat 1 thread | Speedup |
| --- | ---: | ---: | ---: | ---: | ---: |
| decode | 266.210 | 47.796 | 5.57x | 48.122 | 5.53x |
| compare | 1.370 | 0.614 | 2.23x | 1.397 | 0.98x |
| compare-diff | 53.181 | 8.265 | 6.43x | 50.305 | 1.06x |
| encode | 229.690 | 39.706 | 5.78x | 39.667 | 5.79x |
| vitest-match | 169.482 | 31.909 | 5.31x | 34.053 | 4.98x |
| vitest-mismatch | 577.189 | 104.420 | 5.53x | 176.412 | 3.27x |

### Comparator parity

Reference: @blazediff/core 1.10.0 (the comparator of @vitest/browser 5.1.2), with the Vitest default options. 106 image pairs (66 real, 40 synthetic with semi-transparent pixels), 5944804 different pixels in total. The patch uses `algorithm: 'pixelmatch7'`.

| Implementation | Same count | Same diff image | First difference |
| --- | ---: | ---: | --- |
| anyformat 0.2.0 pixelmatch7 | 106/106 | 106/106 |  |
| pixelmatch 7.2.0 | 106/106 | 106/106 |  |
| @blazediff/core 2.0.3 (metric yiq) | 106/106 | 106/106 |  |
| anyformat 0.2.0 pixelmatch6 | 66/106 | 66/106 | synthetic-1: count 1176 vs 1073, other diff image |
| pixelmatch 6.0.0 | 66/106 | 66/106 | synthetic-1: count 1176 vs 1073, other diff image |
| anyformat 0.2.0 pixelmatch8 | 7/106 | 6/106 | component-00-chromium-linux.png: count 7817 vs 7775, other diff image |
| pixelmatch 8.0.0 | 7/106 | 6/106 | component-00-chromium-linux.png: count 7817 vs 7775, other diff image |

### Correctness

38 of 38 checks passed (anyformat compression `fast`). The list is in [RESULTS.md](RESULTS.md#correctness).

### Comparison with the earlier run

An earlier run of the same suite on the same machine, before this repository existed. @swc/anyformat-image was a local release build (commit 115f891, before 0.2.0), the patch encoded with compression "balanced", and the stock project was called "baseline". The fixtures were made the same way. 2 warm-up and 10 measured runs, interleaved.

Each cell is stock -> anyformat (mean for E2E, median for micro) and the speedup.

| Measurement | Earlier (local release build at commit 115f891, compression balanced) | This run (0.2.0, compression fast) |
| --- | ---: | ---: |
| E2E A1 match-bytes | 6.920 -> 6.943 s (1.00x) | 6.939 -> 6.920 s (1.00x) |
| E2E A2 match-pixels | 9.978 -> 7.501 s (1.33x) | 9.983 -> 7.465 s (1.34x) |
| E2E A2 match-pixels, 1 thread | 9.978 -> 7.483 s (1.33x) | 9.983 -> 7.430 s (1.34x) |
| E2E B mismatch | 23.528 -> 16.256 s (1.45x) | 23.566 -> 15.425 s (1.53x) |
| E2E B mismatch, 1 thread | 23.528 -> 17.269 s (1.36x) | 23.566 -> 16.484 s (1.43x) |
| Micro full-page decode | 264.4 -> 48.3 ms (5.48x) | 266.2 -> 47.8 ms (5.57x) |
| Micro full-page decode, 1 thread | 264.4 -> 48.0 ms (5.51x) | 266.2 -> 48.1 ms (5.53x) |
| Micro full-page compare | 1.3 -> 0.6 ms (2.09x) | 1.4 -> 0.6 ms (2.23x) |
| Micro full-page compare, 1 thread | 1.3 -> 1.4 ms (0.94x) | 1.4 -> 1.4 ms (0.98x) |
| Micro full-page compare-diff | 54.0 -> 8.4 ms (6.42x) | 53.2 -> 8.3 ms (6.43x) |
| Micro full-page compare-diff, 1 thread | 54.0 -> 49.2 ms (1.10x) | 53.2 -> 50.3 ms (1.06x) |
| Micro full-page encode | 228.8 -> 94.5 ms (2.42x) | 229.7 -> 39.7 ms (5.78x) |
| Micro full-page encode, 1 thread | 228.8 -> 94.5 ms (2.42x) | 229.7 -> 39.7 ms (5.79x) |
| Micro full-page vitest-match | 168.9 -> 33.6 ms (5.03x) | 169.5 -> 31.9 ms (5.31x) |
| Micro full-page vitest-match, 1 thread | 168.9 -> 31.2 ms (5.42x) | 169.5 -> 34.1 ms (4.98x) |
| Micro full-page vitest-mismatch | 574.3 -> 168.2 ms (3.41x) | 577.2 -> 104.4 ms (5.53x) |
| Micro full-page vitest-mismatch, 1 thread | 574.3 -> 239.6 ms (2.40x) | 577.2 -> 176.4 ms (3.27x) |

<!-- results:end -->

## Discussion

These points refer to the tables above. All numbers come from one machine.

- **A1** takes the same time in both projects (6.94 s and 6.92 s). This is
  expected: the codec and the comparator do not run in A1. A1 is the time
  of the browser, Vite, and Vitest.
- **A2** goes from 9.98 s to 7.47 s (1.34x). The time above A1 goes from
  3.05 s to 0.55 s. The micro benchmark gives a similar saving: the codec
  work of A2 takes 2.90 s with stock and 0.57 s with anyformat for the 66
  images. Decode is most of this work. Decode uses one thread, so the
  1-thread run gives the same time (7.43 s).
- **B** goes from 23.57 s to 15.43 s (1.53x), and to 16.48 s (1.43x) with
  one thread. The time above A1 goes from 16.6 s to 8.5 s. This time also
  includes work that the patch does not change: B takes two screenshots
  per assertion and writes the actual and diff files. The micro benchmark
  gives a saving of 7.8 s for the codec work of B (9.79 s to 1.97 s); the
  end-to-end saving is 8.1 s.
- **Threads.** Only the comparison with a diff image gains much from
  threads: 6.4x with the default thread count and 1.06x with one thread, for
  a 1920 x 3000 image. Decode (5.6x) and encode (5.8x with `fast`) gain the
  same with one thread. In B, one thread adds about 1.1 s.
- **Compression level.** In B, `fastest` and `none` are the fastest (14.7 s
  and 14.9 s), but their files are 1.5x and 20x the size of the pngjs
  files. `fast` takes 15.45 s with files at 74% of the pngjs size.
  `balanced` takes 16.22 s with files at 60%. `high` takes 20.93 s, near the
  time of pngjs, with files at 55%.
- **No file parallelism.** With one test file at a time, A1 takes 10.4 s
  in both projects. A2 goes from 13.51 s to 10.94 s (1.23x) and B from
  30.16 s to 21.50 s (1.40x). The saving in seconds is about the same as
  with file parallelism (2.6 s and 8.7 s). The ratio is smaller because the
  browser time is larger.
- **Results.** The correctness check and the parity check pass: the same
  status for every assertion, the same pixel counts, pixel-identical diff
  images, and the same decoded pixels. `pixelmatch7` of anyformat 0.2.0
  gives the result of `@blazediff/core` 1.10.0 for 106 of 106 image pairs.

### Comparison with the earlier run

An earlier run on the same machine used a local release build of anyformat
(commit 115f891, before 0.2.0) and `compression: 'balanced'`. The table
"Comparison with the earlier run" above lists both runs.

- The stock times are the same within 0.2% in both runs (for example B
  23.53 s and 23.57 s). The machine and the suite did not change.
- A2 is the same (1.33x and 1.34x). Decode and compare of 0.2.0 take the
  same time as the earlier build (decode at 1920 x 3000: 48.3 ms and
  47.8 ms; compare with a diff image: 8.4 ms and 8.3 ms).
- B is faster: 1.45x before, 1.53x now. The cause is the compression level,
  not the package version. Encode at 1920 x 3000 takes 39.7 ms with `fast`
  and 94.5 ms with `balanced` (pngjs: 229.7 ms). The `encode` group gives
  the same `balanced` time as the earlier run (16.22 s and 16.24 s), and the
  same `fast` time as the earlier encode series (15.45 s and 15.47 s).
- The cost of `fast` is the file size: 74% of the pngjs size, against 60%
  with `balanced`.
- The earlier build already had the multi-threaded compare (anyformat #21
  and #23), which 0.2.0 also has. So the compare numbers are the same:
  6.42x and 6.43x at 1920 x 3000.

## Caveats

- **A1 does not change.** Vitest compares the bytes of the reference and the
  screenshot first. When they are equal, it does not decode or compare
  (vitest-dev/vitest#10278). A1 measures no replaced code. It shows the time
  of the browser and of Vitest.
- **Encode does not do the same work.** pngjs writes with zlib level 9 and
  the `Z_RLE` strategy. The patch writes with `compression: 'fast'` (zlib
  level 3, adaptive filter). In this suite the `fast` diff files are about
  74% of the size of the pngjs files. `balanced` (zlib level 6) gives about
  60%, and is slower. Set `VITEST_ANYFORMAT_PNG_COMPRESSION` to compare the
  levels; the `encode` group and the micro benchmark measure all of them.
- **Threads.** The comparator of anyformat uses a thread pool (rayon) with
  one thread per logical CPU (24 here). pngjs and `@blazediff/core` use one
  thread. Decode and encode use one thread in both. The rows with
  "1 thread" (`RAYON_NUM_THREADS=1`) show the gain without parallelism. In
  the Vitest process, the pool competes with Chromium, Vite, and the main
  thread.
- **The patch is a prototype.** It uses the synchronous functions, as pngjs
  and `@blazediff/core` are synchronous. It is not a proposed implementation
  for Vitest. An implementation in Vitest could use the asynchronous
  functions, which do not block the main thread; this is not measured.
- **The browser takes most of the time.** Screenshots of 1920 x 3000 pages
  cost more than the codec. Compare A2 and B with A1, and read the micro
  benchmark for the codec alone.
- **File parallelism.** The three test files run in parallel pages. The
  synchronous codec calls block the main thread, so the screenshot requests
  of other pages wait. The `nfp` group runs one file at a time.
- **Input copies.** `compareImagesSync` copies both input buffers (46 MB per
  comparison at 1920 x 3000). This cost is in the measurement.
- **pngjs wrote the A2 and B references.** Both projects decode the same
  files, but the decode time depends on the encoder of the file.
- **Option edge cases.** anyformat rejects `threshold` or `alpha` outside 0
  to 1 and treats `null` as the default. `@blazediff/core` accepts them. The
  Vitest defaults and the tested options are not affected.
- **One machine.** All numbers come from one machine, with no CPU pinning
  and the `powersave` frequency governor. Other machines give other
  absolute times. Compare the ratios.
- **The correctness runs are not timed.** They load a `--import` preload
  that hooks module resolution and `Buffer.compare`.

## Layout

| Path | Contents |
| --- | --- |
| `shared/tests/` | The test files (one source for both projects) |
| `shared/config.mjs` | The Vitest config of both projects |
| `stock/` | The stock project: `package.json`, `pnpm-lock.yaml`, `vitest.config.mjs` |
| `anyformat/` | The patched project; the patch is in `anyformat/patches/` |
| `scripts/` | The scripts of the commands above |
| `results/` | The raw results: JSON files of each series, `load.ndjson`, `earlier.json` |
| `RESULTS.md` | All result tables |
| `fixtures/`, `out/`, `.gen/` | Generated; not in the repository |

## License

MIT. See [LICENSE](LICENSE).
