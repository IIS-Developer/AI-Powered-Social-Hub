---
title: PDF Studio & Delivery
type: module
status: active
area: PDF Engine
api_prefix: /api/v1/pdf
key_files:
  - apps/api/src/modules/pdf-templates/pdfTemplates.routes.js
  - apps/api/src/modules/pdf-generation/pdfGeneration.routes.js
  - apps/api/src/modules/pdf-generation/pdfGenerate.processor.js
  - apps/api/src/modules/pdf-delivery/pdfDelivery.routes.js
  - apps/api/src/modules/pdf-delivery/pdfDeliver.processor.js
  - apps/web/src/app/template-studio/page.client.jsx
tags:
  - module
  - pdf
  - templates
---

# PDF Studio & Delivery

## Workflow

1. **Template Upload & Versioning (`pdf-templates`):** Stores base PDFs under `apps/api/storage/` and normalized field coordinates (`x_ratio`, `y_ratio`, `width_ratio`, `height_ratio`) in `pdf_field_mappings`.
2. **Bulk & Single Generation (`pdf-generation`):** `pdf-lib` + `@pdf-lib/fontkit` renders Indic/Latin text (see [[phase1-font-test]]) into `generated_documents` linked strictly by `contact_id`. Missing files on disk return `404 FILE_NOT_AVAILABLE`.
3. **WhatsApp Delivery (`pdf-delivery`):** Sends generated PDFs via `whatsappProvider.sendDocument` (bridged to `server.js` when running in `workers/index.js`).

Related: [[architecture]], [[Modules/WhatsApp & Baileys|WhatsApp & Baileys]], [[00-Home]].
