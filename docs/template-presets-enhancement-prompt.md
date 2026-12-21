# MASTER PROMPT — Premium Starter Templates + Full Canvas Editing Parity

> Copy everything below the line into a fresh agent session. Self-contained.

---

## ROLE & CONTEXT

You are enhancing the **PDF Template Studio** of AI Powered Social Hub (Next.js 15 + Ant Design frontend in `apps/web`, Express API in `apps/api`, PostgreSQL). The product generates personalized PDFs from templates with interactive field-mapping boxes.

**How starter ("premade") templates currently work — understand before changing:**

- `apps/api/src/modules/pdf-templates/starterPresets.js` (~900 lines) defines `STARTER_TEMPLATE_PRESETS`: each preset has `kind`, `name`, `category`, `subtitle`, `description`, `swatch`, `pageSize`, `theme {bg,border,accent,font}`, `pages[]` (title/subtitle text), and `mappings[]` built via `presetMapping(fieldKey, displayLabel, defaultManualValue, opts)` producing normalized boxes (`xRatio/yRatio/widthRatio/heightRatio`, `pageNumber`, `fontFamily`, `fontSize`, `fontColor`, `alignment`, `sourceMode: 'manual_entry'|'dynamic_field'`, `defaultManualValue`).
- `buildStarterPdfBuffer(kind)` renders a real multi-page PDF via **pdf-lib** (vector shapes/text only — no images).
- `GET /pdf/templates/presets` → `listStarterPresetsMeta()`; `POST /pdf/templates/sample { kind }` → `resolvePreset` + `buildStarterPdfBuffer` + `getStarterDefaultMappings` → `saveTemplateBuffer(...)` which writes the PDF to `apps/api/storage/clients/<id>/templates/`, inserts `file_storage` + `pdf_templates` + `pdf_template_versions` + `pdf_field_mappings` rows. **Presets therefore become real tenant templates that already open in the studio.**
- Frontend `apps/web/src/app/template-studio/page.client.jsx`: `CARD_PRESETS` array **duplicates** backend metadata (`kind`, `title`, `subtitle`, `badge`, `matchName`, `swatch`) for the gallery UI; `handleSelectOrCreatePreset` → `handleCreateStarterTemplate(kind)` → `POST /pdf/templates/sample`; a preset-category filter exists (`presetCategory` state, "Browse Templates" gallery).
- Mapping editing already exists: `PUT /pdf/templates/:id/mappings` with `mappingItemSchema` (fieldKey, sourceMode dynamic_field|manual_entry|hybrid, defaultManualValue, pageNumber, ratios, fontFamily/Size/Color, alignment, wordWrap, fitToBox, customFieldId). The studio canvas supports click-to-place, drag/resize, per-mapping text editing.

**Tech constraints:** pdf-lib + `@pdf-lib/fontkit` only for rendering; `StandardFonts` (Helvetica/Times/Courier families) — **no new font files, no raster images, no external assets**. Frontend already has pdfjs-dist for preview.

---

## YOUR TASK

### TASK 1 — Expand & enrich the preset library (backend)

In `starterPresets.js`:

1. **Grow from ~16 to 24–32 presets** across these categories (assign each preset a `category`):
   - Wedding (existing + new: mehndi/sangeet invite, reception card, save-the-date photo-less frame)
   - Birthday (kids, milestone 30/50/60)
   - Anniversary
   - Baby shower / godh bharai
   - Corporate (summit, product launch, webinar, team offsite)
   - School & certificates (achievement, participation, bonafide, ID card)
   - NGO / Civic / Political (voter slip, awareness drive, fundraiser)
   - Religious / Festival (diwali, eid, christmas, navratri)
   - Events & parties (inauguration, exhibition, farewell)
2. **Make each design genuinely detailed** — vector-only richness:
   - Double hairline frames, corner ornaments (drawn with `drawLine`/`drawEllipse`/`drawSvgPath`-equivalent pdf-lib paths), corner flourishes, divider rules with center diamonds.
   - Page-2+ content structures: schedule tables (rows of time/event/venue drawn as lines + text), venue blocks, RSVP lines, family-host lines.
   - Monogram/initials medallion (two-letter circle badge) where thematically fitting.
   - Themed accent colors per preset via `theme.accent`/`theme.border`; 2-page minimum for invitation-style presets (front + details), 1-page for cards/certificates.
   - Keep `pageSize` A4-ish `[595, 842]` (or `[842, 595]` landscape where it fits, e.g., ID cards).
3. **Every piece of personalized text MUST be a mapping** — see Task 3. Decorative text (e.g., "You are invited") may be baked into the PDF, but anything recipient-specific (names, dates, venues, messages, counts) is a `presetMapping`.

### TASK 2 — "Detailed templates without names"

Interpretation: presets must be **generic and reusable** — no real person's name, business name, or venue may be hardcoded into any preset design or its default mapping text.

1. Audit all existing + new presets: replace concrete samples like `'Ananya & Kabir'`, `'Taj Lake Palace Courtyard, Udaipur'` in `defaultManualValue` with **generic placeholders**: `'Bride & Groom Names'`, `'Venue Name & Address'`, `'Dear Guest'`, `'DD Mon YYYY · Time'`, `'Host Family / Organization Name'`.
2. Where a design needs a couple/organizer name for visual balance, render it via a mapping whose `defaultManualValue` is the placeholder above — the rendered PDF shows the placeholder until real data is merged.
3. Add a shared helper (e.g., `genericSample(fieldKey)`) so placeholder text stays consistent; do not invent per-preset real names.

### TASK 3 — Full edit-everything parity in the studio

Goal: **anything a user can do on an uploaded PDF, they can do on a preset-created template — with zero extra steps.**

1. **Verify & fix mapping editability end-to-end:**
   - Preset mappings must flow through `saveMappingsSchema`/`mappingItemSchema` unchanged (they already store all fields — confirm `customFieldId` binding works for preset mappings too).
   - In `page.client.jsx`, confirm the mappings panel exposes for EVERY mapping: drag/resize on canvas, page switcher, font family/size/color, alignment, word wrap, fit-to-box, source mode (`dynamic_field` / `manual_entry` / `hybrid`), `defaultManualValue` editing, delete, and "link to dynamic field" dropdown fed by `/config/fields`.
   - If any control is missing for preset-sourced mappings specifically (e.g., `sourceMode` forced), remove the restriction — preset templates must behave identically to uploaded ones.
2. **Preset → Studio deep link:** in the gallery, the "Use this template" action must create the template (`POST /pdf/templates/sample`) then open the studio with that template selected AND the mappings panel visible — same as clicking an uploaded template. If creation is async, show a brief loading state on the card; on failure show the API error inline.
3. **Preview fidelity:** the studio PDF preview (pdfjs) must render preset PDFs correctly — verify page dimensions from `page_dimensions` JSONB are respected for any landscape presets added.
4. **Mapping count sanity:** keep presets ≤ ~12 mappings each so the studio panel stays usable; group related fields by page order.

### TASK 4 — Kill the frontend/backend preset duplication

`CARD_PRESETS` in `page.client.jsx` hand-mirrors backend data and will drift.

1. Fetch `GET /pdf/templates/presets` on studio load (it's already authenticated + lightweight) and render the gallery from `data` — fields available: check `listStarterPresetsMeta()` output shape and map `kind/name/category/subtitle/description/swatch` to the card UI.
2. Keep a tiny local fallback array ONLY for offline/error states, or remove `CARD_PRESETS` entirely if the endpoint is reliable.
3. `handleSelectOrCreatePreset` should key off `preset.kind` (stable) — drop `matchName` fuzzy matching against template names; if a template with that preset was already created, detect by a stored metadata field if available, else just create (creation is idempotent enough for a demo) — document the choice in code comment-free clean code.

### TASK 5 — Performance & cleanliness guardrails

- `buildStarterPdfBuffer` must stay fast: no per-page `PDFDocument.create()` waste — reuse one doc; cache nothing heavy; target <300ms per preset render.
- No new npm dependencies anywhere.
- Keep `starterPresets.js` organized: group presets by category with section comments matching existing file style; keep `presetMapping` helper signature backward compatible (it's exported/used by tests — `foundation.test.js` exercises presets).
- `npm test` must stay green — the existing test "Categorized minimal PDF starter presets generate valid PDFs across all categories" iterates presets; ensure new presets conform to whatever shape it asserts (valid PDF bytes, mappings array, pageNumbers within range).

---

## ACCEPTANCE CRITERIA

1. `GET /pdf/templates/presets` returns 24–32 presets across ≥8 categories; each has swatch, subtitle, description.
2. Every preset renders a valid multi-page PDF via `POST /pdf/templates/sample`; zero hardcoded real names/place venues in defaults.
3. A preset-created template opens in Template Studio with ALL uploaded-template editing capabilities (move/resize/edit/style/mode/link-field/delete mappings).
4. Gallery renders from the API (no duplicated `CARD_PRESETS` drift); category filter still works.
5. `npm test` + `npm run build` green; preset render stays fast.
6. `CHANGELOG.md` entry (e.g., `0.5.0-template-presets`).

## NON-GOALS

- No image/logo uploads inside preset PDFs; no custom font embedding; no AI-generated designs; no changes to the generation/delivery pipeline; no new DB tables (reuse existing `pdf_*` tables).

---

## END OF PROMPT
