# Refactor: Spreadsheet Upload Flow (`spreadsheet-upload-flow`)

Branch: `refactor/dry-spreadsheet-upload`

---

## 1. Analysis Summary

### Instances Found
| Area | File & Line Range | Upload Button | `FormData` + API Upload | Header Notice / Override | Sample `.xlsx` Download |
| --- | --- | --- | --- | --- | --- |
| **Contacts Import** | `apps/web/src/app/(app)/contacts/page.jsx` (L445–505, L745–790) | Raw `<label>` + `<input type="file">` (migrated to `ExcelUploadButton`) | Inline `FormData` + `apiUpload` (migrated to `uploadSpreadsheetFile`) | `ExcelHeaderNotice` | Inline `apiDownloadBlob` + `URL.createObjectURL` (migrated to `downloadSpreadsheetSample`) |
| **Campaigns (Send from Excel)** | `apps/web/src/app/(app)/campaigns/page.client.jsx` (L290–310, L825–865) | `ExcelUploadButton` | `uploadAndParseExcel` -> `uploadSpreadsheetFile` | `ExcelHeaderNotice` (with mobile column selector) | N/A |
| **Template Studio (Excel Source)** | `apps/web/src/app/(app)/template-studio/page.client.jsx` (L674–726, L2068–2095) | `ExcelUploadButton` | `uploadAndParseExcel` -> `uploadSpreadsheetFile` | `ExcelHeaderNotice` | Inline `apiDownloadBlob` + `URL.createObjectURL` (migrated to `downloadSpreadsheetSample`) |

### What Is Identical vs. What Varies
- **Identical:** `.xlsx,.csv` file selection with input reset (`e.target.value = ''`), `FormData` assembly with optional `headerRow` override, `ExcelHeaderNotice` banner (`Header found on row N` + `Select`), and `Blob` -> `URL.createObjectURL` -> `<a>.click()` -> `URL.revokeObjectURL` sample download cleanup.
- **Varies:** Button label (`Choose .xlsx or .csv File` vs. loaded filename/count), CSS class (`button--compact` vs `button--primary`), leading icon (`UploadOutlined` vs `FileExcelOutlined`), endpoint (`/pdf/excel/parse` vs `/contacts/import/validate` vs `/contacts/import`), and sample download HTTP method (`GET` vs `POST` with `{ fieldKeys }`).
- **Decision:** **Extract** shared upload button (`ExcelUploadButton`), header notice (`ExcelHeaderNotice`), and spreadsheet upload/download helpers (`uploadSpreadsheetFile`, `uploadAndParseExcel`, `downloadSpreadsheetSample`) while keeping page-specific preview tables and validation rules local (since Contacts validates phone/duplicates while Campaigns previews WhatsApp DMs and Template Studio maps PDF coordinates).

---

## 2. Reusable Components & Helpers

1. **`apps/web/src/lib/excel.js`**
   - `uploadSpreadsheetFile(endpoint, file, { headerRow, idempotencyKey })`: builds `FormData`, validates `endpoint` & `file` in dev mode, forwards optional `headerRow` and `idempotencyKey`, and returns `res.data`.
   - `uploadAndParseExcel(file, { headerRow })`: calls `/pdf/excel/parse` via `uploadSpreadsheetFile` and normalizes rows with `normalizeExcelRows`.
   - `downloadSpreadsheetSample(endpoint, { method, body, filename })`: downloads binary `.xlsx` via `apiDownloadBlob` and safely creates/revokes the object URL.
   - `findPlaceholderIssues(messageText, columns)`: detects malformed/unclosed `{...}` braces and missing Excel columns.
2. **`apps/web/src/components/shared/ExcelUploadButton.jsx`**
   - Renders the `<label>` + `<input type="file" accept=".xlsx,.csv">` button with disabled styling, input value reset on change, and dev-mode `onFileSelected` type check.
3. **`apps/web/src/components/shared/ExcelHeaderNotice.jsx`**
   - Displays `Header found on row N (rows X–Y skipped)`, a `Select` to override `headerRow` (`1..N`), and an optional `Select` for `mobileColumn`.

---

## 3. Usage Examples

### Example 1 — Basic (`Template Studio` Excel source)
```jsx
<ExcelUploadButton
  className="button button--compact"
  label={excelData ? `Sheet: ${excelData.filename} (${excelData.rowCount} rows)` : 'Upload Excel / CSV'}
  onFileSelected={handleUploadExcel}
  disabled={!user || !canPdfAdd}
/>
```

### Example 2 — Several Parameters (`Contacts` validation & idempotent import)
```jsx
<ExcelUploadButton
  icon={<UploadOutlined />}
  label="Choose .xlsx or .csv File"
  disabled={!user || !canImport}
  onFileSelected={(file) => validateExcelFile(file, null)}
/>

const data = await uploadSpreadsheetFile('/contacts/import', selectedExcelFile, {
  headerRow: excelValidation?.headerRow || null,
  idempotencyKey: importIdemKeyRef.current,
});
```

### Example 3 — Edge Case (`Campaigns` permission-restricted + mobile column selector + loading)
```jsx
<ExcelHeaderNotice
  headerRow={excelSheet.headerRow || 1}
  skippedRows={excelSheet.skippedRows || []}
  headers={excelSheet.columns || []}
  mobileColumn={excelMobileCol}
  loading={uploadingExcel}
  onChangeHeaderRow={(nextRow) => {
    if (excelFileRef.current) {
      handleUploadExcelCampaign(excelFileRef.current, { headerRow: nextRow });
    }
  }}
  onChangeMobileColumn={setExcelMobileCol}
/>
```

---

## 4. Migration Guide
1. **Commit 1 (`ed16d7d`):** Generalize `uploadSpreadsheetFile` and `downloadSpreadsheetSample` in `apps/web/src/lib/excel.js`, add dev guards + JSDoc to `ExcelUploadButton.jsx`, and add unit tests in `apps/api/tests/webExcelHelpers.test.js`.
2. **Commit 2:** Migrate `apps/web/src/app/(app)/contacts/page.jsx` to `ExcelUploadButton`, `uploadSpreadsheetFile`, and `downloadSpreadsheetSample`. Verify: open `/contacts` -> **Upload & Validate (.xlsx / .csv)**, download sample, upload a multi-row file, switch `Header row` in `ExcelHeaderNotice`, and confirm valid/invalid counts and **Import** work identically.
3. **Commit 3:** Migrate `apps/web/src/app/(app)/template-studio/page.client.jsx` `handleDownloadSampleExcel` to `downloadSpreadsheetSample` and add this documentation. Verify: open `/template-studio`, click **Download Sample .xlsx**, and confirm `.xlsx` downloads with mapped field headers.

---

## 5. Testing Suggestions & Tests
- **Automated Tests (`apps/api/tests/webExcelHelpers.test.js`):**
  - `normalizeExcelRows` preserves original `_rowNumber` and falls back to 1-based index for missing `_rowNumber` or `null`.
  - `findPlaceholderIssues` catches unclosed braces (`{ booth`), empty braces (`{}`), and missing columns while accepting valid tags.
  - `uploadSpreadsheetFile` throws clear dev errors on empty `endpoint` or missing `file`, and forwards `file` + `headerRow` via `FormData`.
- **Manual Checks (Frontend):**
  - Re-upload the *same* `.xlsx` file twice in a row on `/contacts`, `/campaigns`, and `/template-studio` (verifies `e.target.value = ''` reset).
  - Test as `client_staff` without `contacts:import` permission (verifies button stays disabled/dimmed).
- **Anti-Patterns to Avoid:**
  - Never cache `FormData` uploads in `apiClient.js`.
  - Never put business-specific validation rules (e.g. Contacts phone uniqueness) inside `ExcelUploadButton` or `uploadSpreadsheetFile`.

---

## 6. Results
- **Call Sites Migrated:** 3/3 (`contacts/page.jsx`, `campaigns/page.client.jsx`, `template-studio/page.client.jsx`).
- **Verification:**
  - `npm test --workspace=apps/api`: **127/127** tests passing (including 3 new tests in `webExcelHelpers.test.js`).
  - `npm run lint --workspace=apps/web`: **0 errors, 0 warnings**.
  - `npm run build --workspace=apps/web`: **18/18** routes built cleanly.
