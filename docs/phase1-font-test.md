# Phase 1 Early Risk Test: Gujarati & Hindi PDF Fonts (Assignment Section 12)

## Test Scope
Evaluated 10 real Gujarati and Hindi names containing matras and conjuncts (`શ્રી`, `ક્ષિતિજ`, `જ્ઞાનેશ્વર`, `પ્રજ્ઞા`, `કૃષ્ણા`, `क्षितिज`, `श्री`, `ज्ञानेंद्र`, `कृष्णा`, `श्रद्धा`) via:
1. Direct `pdf-lib` + `@pdf-lib/fontkit` embedding (`C:\Windows\Fonts\Nirmala.ttc`)
2. HTML-to-PDF rendering using OpenType/HarfBuzz/DirectWrite shaping (`apps/api/storage/font-test/phase1-indic-shaping-test.html`)

## Observed Results
- **`pdf-lib` Direct Font Test**: **FAILED** on Windows system collection `Nirmala.ttc` (`this.font.layout is not a function`), and `pdf-lib` lacks OpenType GSUB/GPOS shaping for Indic matras and conjuncts even when standalone `.ttf` fonts are used.
- **HTML-to-PDF Overlay Test**: Generated `apps/api/storage/font-test/phase1-indic-shaping-test.html` cleanly. (Headless Edge PDF printing timed out inside the restricted terminal sandbox; you can run `npm run test:font` directly in a normal terminal or open the HTML file in Edge/Chrome to print-to-PDF.)

## Recommendation for Mentor Sign-Off (Before Phase 6/7)
Per Assignment Section 12:
- Use **`pdf-lib`** to preserve original multi-page PDF layouts and merge simple Latin/numeric text.
- Whenever mapped boxes contain **Gujarati or Hindi scripts**, render a transparent **HTML-to-PDF overlay** (via Chromium/Playwright or HarfBuzz-shaped SVG) and composite it over the original PDF pages using `pdf-lib` (`embedPage`) so conjuncts and matras match word-processor quality.
- Obtain standalone SIL-OFL licensed `NotoSansGujarati-Regular.ttf` and `NotoSansDevanagari-Regular.ttf` files before Phase 6/7.
