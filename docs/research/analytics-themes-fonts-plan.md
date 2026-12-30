# Angsana Sales Desk — Analytics, Themes, Fonts & Visualization Plan

> Research report grounded in the current repository (`001_initial_postgres.sql`, `theme.css`, `OverviewTab.jsx`, `PipelineChart.jsx`, `package.json`, `client/index.html`). All external claims cite primary/verified web search sources inline.

---

## Executive Summary

| Decision Area | Recommendation | Rationale |
|---|---|---|
| **Themes & Color System** | Keep `Lagoon Light`, `Slate Minimal`, and `Neutral Dark`; add a **colorblind-safe categorical chart palette** (6 tokens aligned with Okabe-Ito / IBM Carbon spacing) and audit contrast against WCAG 2.2 AA (`4.5:1` text, `3:1` graphical/UI). | Existing framed-sheet CSS variables are clean and low-chroma. Multi-series charts in Wave 1 need more than the current 3 chart tokens (`--chart-1..3`), especially in `Slate Minimal` where `#27272a` and `#52525b` lack hue distinction. |
| **Typography & Fonts** | **Keep `IBM Plex Sans` + `IBM Plex Mono`**, add `lining-nums` alongside `tabular-nums` on `.num`, and **self-host via `@fontsource`** (`@fontsource/ibm-plex-sans`, `@fontsource/ibm-plex-mono`). | `IBM Plex Sans` already matches the brand aesthetic and supports OpenType `tnum` and slashed zero (`zero`). Self-hosting removes third-party latency and privacy leaks because browser cache partitioning eliminated Google Fonts' cross-site cache benefit. |
| **Charting Library** | **Hybrid strategy:** Keep zero-dep **custom SVG** for simple KPI sparklines / single-ring donut / horizontal bars, and adopt **Recharts (`v2.15+` or `v3.x`)** *or* **`@visx/*` primitives** only if Wave 1 time-series/tooltip complexity grows—recommended primary pick: **Recharts (lazy-loaded on the Analytics view)** for rapid React 19 development. | Currently **no charting library** is installed (`package.json` uses React `^19.1.0`, Vite `^6.3.5`, `lucide-react` `^0.511.0`). Recharts is React 19-compatible (~116 KB gzipped full bundle); ECharts is heavy (~193 KB–400 KB gzipped) and overkill for B2B CRM counts; visx is ~15–25 KB per primitive but needs boilerplate. |
| **Analytics Rollout** | Ship **Wave 1 (Zero Schema Changes)** first using existing Postgres columns (`contacts`, `interactions`, `companies`, `contact_notes`). Defer revenue/room-nights/seasonality/lost-reason charts to **Wave 2** behind explicit `ALTER TABLE` migrations. | Prevents building empty/fake charts for fields that do not exist today (`estimated_value`, `room_nights`, `lost_reason`, `event_date`). |

---

## 1. Current Repository Baseline

- **Database Schema (`src/db/migrations/001_initial_postgres.sql`):**
  - `user_profiles`, `companies` (`city`, `city_needs_review`), `import_batches`, `contacts` (`account_manager`, `source_sheet`, `contact_count`, `booking_status`, `last_contacted_at`, `email_invalid`), `contact_phones`, `interactions` (`occurred_at`, `handled_by`, `outcome`, `summary`, `next_followup_at` stored as `TEXT`), `contact_notes` (`note_type`: `'remark' | 'caution' | 'legacy_import'`, `is_pinned`).
  - **Missing columns (do NOT assume they exist):** No `estimated_value`, `room_nights`, `lost_reason`, `event_date`, or `check_in_date`.
- **Styling (`client/src/styles/theme.css`):**
  - Three themes: **Lagoon Light**, **Slate Minimal**, and **Neutral Dark**.
  - Only 4 chart tokens today (`--chart-1`, `--chart-2`, `--chart-3`, `--chart-lost`).
  - `PipelineChart.jsx` hardcodes `stroke="#edf1f2"` on the donut background circle instead of `var(--rule)`.
  - `.num` uses `tabular-nums` without `lining-nums`.
- **Stack (`package.json`):** React `^19.1.0`, Vite `^6.3.5`, `lucide-react` `^0.511.0`, zero charting dependencies. Fonts currently loaded via Google Fonts CDN.

---

## 2. Themes & Color Systems for Data-Dense B2B CRMs

### 2.1 Accessibility Standards (WCAG 2.2 AA)
- **SC 1.4.3 Contrast (Minimum):** Normal text requires **≥ 4.5:1** contrast; large text requires **≥ 3:1**.
- **SC 1.4.11 Non-text Contrast:** UI boundaries and meaningful graphical objects (chart lines, bars, donut arcs) require **≥ 3:1** contrast against adjacent colors.
- **Do not rely on color alone:** Pair status colors with labels, counts, icons, or direct data annotations (IBM Carbon Data Vis Accessibility).

### 2.2 Colorblind-Safe Categorical Chart Palettes
- **IBM Carbon Categorical Palette:** 14-step sequence ordered to maximize contrast between neighboring categories across light and dark themes.
- **Okabe-Ito CUD Palette:** `#E69F00` Orange, `#56B4E9` Sky Blue, `#009E73` Bluish Green, `#F0E442` Yellow (avoid for thin lines on white), `#0072B2` Blue, `#D55E00` Vermilion, `#CC79A7` Reddish Purple, `#000000` Black.

### 2.3 Recommended Token Updates to `theme.css`
1. Replace hardcoded `stroke="#edf1f2"` in `PipelineChart.jsx` with `stroke="var(--rule)"`.
2. Expand chart tokens to `--chart-1..6`:
   - **Lagoon Light:** `#1b6c80`, `#0072b2`, `#a86f0c`, `#007a5a`, `#b84300`, `#8f4c76`, plus `--chart-lost: #7a8186`.
   - **Slate Minimal:** Keep monochrome UI chrome (`#18181b`), **but** give multi-series charts hue-distinct colorblind-safe tokens so multi-series charts stay distinguishable.
   - **Neutral Dark:** Brighten tones for ≥ 3:1 contrast against `#15171a`: `#52b8cf`, `#6ba3e8`, `#e0a63b`, `#38b891`, `#e8844c`, `#c98db3`, plus `--chart-lost: #707782`.
3. Add sequential ramp tokens (`--seq-0`..`--seq-4`) for Wave 2 heatmaps.

---

## 3. Typography & Fonts

| Criterion | `IBM Plex Sans` *(Current)* | `Inter` | `Geist` (Sans) |
|---|---|---|---|
| **Tabular Numerals (`tnum`)** | Full OpenType support | Full OpenType support | Supported |
| **Slashed Zero (`zero`)** | Supported | Supported | Absent / not native in Sans |
| **Brand / Tone** | Technical, editorial, distinct | Neutral, ubiquitous | Developer/Vercel aesthetic |
| **Paired Monospace** | `IBM Plex Mono` *(already used)* | Needs external pairing | `Geist Mono` |

**Recommendation:** **Stay on `IBM Plex Sans` + `IBM Plex Mono`**, upgrade `.num` to `tabular-nums lining-nums` and `.mono` to add `slashed-zero`, and **self-host via `@fontsource/ibm-plex-sans` + `@fontsource/ibm-plex-mono`** (eliminating third-party DNS/TLS hops now that browser cache partitioning removed cross-site caching benefits).

---

## 4. Data Visualization Library Choice (React 19 + Vite)

| Option | React 19 Support | Bundle Size (gzipped) | Recommendation |
|---|---|---|---|
| **Custom SVG** *(Current)* | Native (0 deps) | ~0 KB | Keep for Donut, horizontal bar lists, and simple sparklines |
| **Recharts (`v2.15+` / `v3.x`)** | Compatible | ~116 KB full | **Primary pick**, lazy-loaded (`React.lazy`) on the new **Analytics** tab |
| **visx (`@visx/*`)** | Unofficial / peer warnings possible | ~15–25 KB per primitive | Only if bespoke D3 primitives are needed |
| **Apache ECharts** | Compatible via wrapper/ref | ~193–400 KB | Overkill unless plotting 10,000+ raw points or geo maps |

---

## 5. Analytics & Visualizations Roadmap

### 5.1 Wave 1 — Zero Schema Changes (Ready Today)

| # | Visualization | Chart Type | Existing Columns | Question Answered |
|---|---|---|---|---|
| 1 | **Call Activity Over Time** | Bar / Line (weekly/daily, 30/90d) | `interactions.occurred_at`, `handled_by` | Are outreach touches trending up or stalling? |
| 2 | **Booking Status Funnel** | Horizontal stepped bar | `contacts.booking_status` | Where do leads stall between inquiry and `booked`? |
| 3 | **City Distribution** | Sorted bar list + review badge | `companies.city`, `city_needs_review` | Which markets drive bookings vs. need cleanup? |
| 4 | **Source Sheet Conversion** | Grouped bar + conversion % | `contacts.source_sheet`, `booking_status` | Which workbook tabs actually convert? |
| 5 | **Overdue & Upcoming Follow-ups** | 14-day agenda strip | `interactions.next_followup_at` (TEXT — guard with regex!) | Which callbacks are due today or overdue? |
| 6 | **Stale Leads (>30d uncontacted)** | Actionable queue table | `contacts.last_contacted_at`, `booking_status` | Which active leads have gone cold? |
| 7 | **Rep Activity vs. Booked Rate** | Scatter / Composed chart | `contacts.account_manager`, `contact_count`, `booking_status` | Who drives volume vs. conversion? |
| 8 | **Data Hygiene Strip** | Compact stats | `email_invalid`, `city_needs_review`, `contact_notes` cautions | How clean is our CRM data? |

### 5.2 Wave 2 — Small Schema Additions (B2B Resort Sales)

| # | Visualization | Required Columns | Why It Matters |
|---|---|---|---|
| 1 | **Pipeline Value by Stage / Rep** | `estimated_value NUMERIC(12,2)`, `currency TEXT DEFAULT 'INR'` | Distinguishes 10-room retreats from 120-room buyouts |
| 2 | **Room-Nights Pacing Heatmap** | `room_nights INTEGER`, `event_date DATE` | Reveals peak vs. shoulder-season demand |
| 3 | **Lost-Reason Analysis** | `lost_reason TEXT` | Tracks price vs. availability vs. no-response losses |
| 4 | **Native Follow-up Indexing** | Migrate `next_followup_at` `TEXT` → `DATE`/`TIMESTAMPTZ` | Eliminates regex parsing |

---

## 6. Phased Implementation Plan

1. **Phase 1 — Foundation (0.5–1 day, Medium–High impact):** Self-host `@fontsource/ibm-plex-sans` + `@fontsource/ibm-plex-mono`, remove Google Fonts CDN links, add `lining-nums` + `slashed-zero`, replace `#edf1f2` with `var(--rule)`, and add `--chart-4..6` across all 3 themes.
2. **Phase 2 — Wave 1 Backend Endpoints (1 day, High impact):** Add `/api/analytics/summary` with safe `TEXT → DATE` guards for `next_followup_at` + automated tests.
3. **Phase 3 — Wave 1 Analytics Tab (2–3 days, High impact):** Lazy-load `Recharts` in a dedicated `Analytics` sidebar tab covering the 8 Wave 1 views with click-through filters into Directory/Company Drawer.
4. **Phase 4 — Wave 2 Schema & UI (2–3 days, Very High impact):** Additive migration `002_analytics_fields_postgres.sql`, optional fields in `ContactModal` / `CompanyDrawer`, Pipeline Value, Seasonality Heatmap, Lost-Reason chart.
5. **Phase 5 — WCAG 2.2 AA Audit (0.5 day, Medium impact):** Verify contrast across all 3 themes, keyboard navigation, and accessible data-table fallbacks.

---

## References
- W3C WCAG 2.2 (`SC 1.4.3`, `SC 1.4.11`), Deque University Non-text Contrast Guide
- IBM Carbon Design System — Data Visualization Color Palette & Accessibility
- Okabe-Ito Color Universal Design (CUD) Palette (FigCanvas / LabCanvas)
- Fontsource IBM Plex Sans, Font Alternatives (IBM Plex / Inter / Geist), MDN `font-variant-numeric`, web.dev Font Best Practices, SpeedVitals Cache Partitioning
- Recharts GitHub (React 19 compatibility & v3), visx GitHub, echarts-for-react docs, We.inc bundle-size benchmarks
