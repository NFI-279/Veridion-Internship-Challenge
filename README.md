# Logo Similarity Clustering

## The Problem

Group websites by logo similarity

First time I saw the challenge a few questions came up fast:

- How do you even get the logos in the first place?
- Once you have them, how do you compare thousands of images without it taking forever?
- What does "similar" actually mean for a logo? Pixel-perfect match? Same colors? Same shape?

Let me go through how I worked with each of these

---

## Part 1 — Getting the Logos

### First thoughts

Before writing anything, I thought about what "downloading a logo for every website" actually means at scale. For the given set, at least, I had 4384 domains. If each one takes even 2 seconds, that's about 2.5 hours just waiting. And you can't just open 4384 browser tabs at once.

My first instinct was to batch them — take 10, process them, move to the next 10. But that still leaves workers sitting idle waiting for the slowest one in the batch. What I really wanted was something more like a queue with a fixed number of active workers, where as soon as one finishes, the next domain from the queue immediately takes its slot. That way no worker is ever sitting around waiting for others

That's the concurrency model I ended up with — a simple pool with a configurable limit, used across all four scraping passes

### No browser needed

I also thought early on: do I actually need a browser? Opening a real browser for each site would be slow and heavy. What I actually need is the HTML, so I decided a plain HTTP request is enough. I used `node-fetch` to grab the raw HTML, then `cheerio` to parse it and find logo candidates

The parser scores each candidate it finds — `<img>` tags, `<link rel="icon">`, `<meta property="og:image">`, etc.  based on signals like whether the URL contains "logo" or "brand", whether the alt text matches the domain name, and whether the dimensions look logo-sized. The highest-scoring candidate wins

### The confidence system

Not every logo found this way is equally good. A `<link rel="icon">` pointing to `logo.png` with an alt matching the domain name is very different from a generic favicon. I score candidates 0–100, and anything below 70 gets marked as `weak`. The clustering algorithm handles weak logos differently — it's more conservative about merging them

### Four passes

A plain HTML fetch only gets you so far. A lot of modern sites render their logos via JavaScript (which I learned the hard way after struggling to get my rate closer to 97% when I was at about 50%), which means the raw HTML has nothing useful. So I designed the scraper as four sequential passes each one only running on domains that the previous pass missed:

1. **HTML fetch + parse** — covers most straightforward sites
2. **Direct favicon paths** — tries `/favicon.ico`, `/apple-touch-icon.png` etc. directly, no HTML parsing needed
3. **External services** — Clearbit, Google's favicon API, DuckDuckGo. These services have already crawled and indexed logos for most commercial domains. Clearbit alone covers the majority of businesses
4. **Puppeteer headless browser** — for what's left. Actually renders the page with JavaScript, waits 1.5 seconds for lazy-loaded images, then extracts the best candidate from the rendered DOM

### Coverage

Out of 3416 unique domains in the dataset, 3359 ended up with a logo so ... about a **98.3% coverage**. The ~57 that couldn't be reached at all were either down, completely bot-blocked across all methods, or had no accessible image anywhere

The dataset also contains 968 duplicate domain entries (same domain string appearing multiple times), so the raw file count is 3359 out of 4384 total rows — which is where the 98.3% figure comes from once duplicates are accounted for

---

## Part 2 — Clustering

### The comparison problem

With ~3400 logos, a naive pairwise comparison would be 3400 × 3399 / 2 ≈ **5.7 million comparisons**

### Three signals instead of one

Rather than comparing raw pixels (slow, sensitive to resizing and compression), I compute three lightweight descriptors per image:

**Perceptual hash (pHash)** — converts the image to a 32×32 grayscale, runs a DCT, and encodes the 64 low-frequency coefficients as a 64-bit integer. Two logos with the same visual structure will have very similar hashes even if one is higher resolution or slightly compressed differently. Comparison is just a Hamming distance — count the differing bits.

**Edge hash** — runs Canny edge detection on the image, downsamples the result to a 16×16 bitmap, encodes it as a 64-bit integer. This catches shape differences that pHash can miss. Two logos can have identical color palettes but completely different shapes — the edge hash separates them

**Color histogram** — a 2D hue-saturation histogram in HSV space. Compared using correlation (0–1). Two logos that look visually similar will have similar color distributions even if they're different sizes

A merge only happens when all three signals agree. That's the best approach that seemed to work for me — any single signal can be fooled, but the combination is much more robust

### Normalization before hashing

Before computing any of these, every image goes through the same preprocessing:
1. Crop whitespace and black borders (so padding differences don't affect hashes)
2. Scale to fit a 128×128 canvas while preserving aspect ratio
3. Center on a white background

This means a logo that's 800×200 and a logo that's 200×50 both produce comparable hashes

### Two-phase clustering

**Phase 1 — intra-brand**

I extract a brand name from each domain: `kia-berlin_de` → `kia`, `lidl-immobilien_de` → `lidl`, `medef31_fr` → `medef` (trailing digits stripped to group numbered franchises). Logos sharing a brand name are compared pairwise with relatively loose thresholds because they're likely the same logo, just scraped from different regional sites

**Phase 2 — cross-brand**

Some brands genuinely share logos. `boschtools.com` and `bosch-pt.com.cn` have the same Bosch logo. `meniconamerica.com` and `menicon.com.au` are both Menicon. Phase 2 catches these

The challenge here is avoiding chains: if A merges with B, and B merges with C, you can end up with A and C in the same cluster even if they share nothing. To prevent this, I sort all Phase 1 groups largest-first and give each one a fixed center representative. Groups can only merge into a center they directly match — the center never changes - no chaining

I also had to detect and exclude blank/white images from being cluster centers. A completely white logo (a failed scrape where the site just returned a blank image) has an edge hash of nearly zero, which means it matches every other blank image perfectly. Before fixing this, one cluster exploded to 100+ completely unrelated logos — spent a good chunk of time just staring at that cluster wondering what Toyota, eBay and a local pizza place had in common. Turns out: nothing, except they all had white logos.

Union-Find handles the actual grouping, each merge or lookup operation is almost instant regardless of how many logos we have which keeps the whole thing fast even at scale

### Results

- **3282 unique logos loaded** into the clustering algorithm
- **~1209 clusters** produced
- A handful of large clusters (>20 logos) corresponding to brands with many regional sites (Kia dealerships, Linde subsidiaries, etc.) — these are correct
- Zero monster clusters after the blank image fix

---

## What I'd improve with more time

**On the scraper side:**
- The signal pre-filter in `logoSignals.js` can reject valid pages too early. Some sites don't use any of the common keywords but do have logos so it would be worth loosening or removing entirely since the cost of an extra HTML parse is low
- `og:image` often points to social preview banners rather than the actual logo
- CSS background images and JSON-LD `logo` fields are not currently parsed. I found on some programming pages that apparently some sites put their logo exclusively there

**On the clustering side:**
- The thresholds were tuned manually by looking at the HTML report. A more systematic approach would be to build a small labelled dataset and optimize thresholds against it.
- For truly scaling this to billions of records, I'd need an approximate nearest-neighbor search rather than pairwise comparison — even with brand grouping, the O(n²) intra-brand comparison becomes a bottleneck when a brand has thousands of entries.

---

## Stack

| Component | Tech |
|---|---|
| Scraper | Node.js — familiar from previous project |
| HTML parsing | cheerio |
| Image conversion | sharp |
| Headless browser | Puppeteer |
| Clustering | C++ with OpenCV |
| Image hashing | Custom pHash + edge hash (OpenCV DCT / Canny) |
| Output | CSV + interactive HTML report |

I used Node for the scraper — it's what I'm most comfortable with for async network stuff, and I'd used it in a previous project. C++ with OpenCV for the clustering because image processing at this level (DCT transforms, edge detection, histogram comparisons) is exactly what OpenCV was built for, and doing it in JavaScript would have felt like the wrong tool for the job
