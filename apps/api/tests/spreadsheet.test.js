import test from 'node:test';
import assert from 'node:assert/strict';
import ExcelJS from 'exceljs';
import {
  detectHeaderRow,
  detectMobileColumn,
  detectSpreadsheetHeaderRow,
  extractCellText,
  loadSpreadsheetWorksheet,
} from '../src/utils/spreadsheet.js';
import { normalizeWhatsappDigits } from '../src/modules/whatsapp/whatsappProvider.adapter.js';

test('detectSpreadsheetHeaderRow chooses row 1 for normal files (backward compatible)', async () => {
  const wb = new ExcelJS.Workbook();
  const ws = wb.addWorksheet('Sheet1');
  ws.addRow(['First name', 'Last Name', 'phone']);
  ws.addRow(['Aarav', 'Mehta', '9876543210']);

  const res = detectSpreadsheetHeaderRow(ws);
  assert.equal(res.headerRowNumber, 1);
  assert.equal(res.detectedAutomatically, true);
  assert.deepEqual(res.skippedRows, []);
  assert.deepEqual(res.columns, ['First name', 'Last Name', 'phone']);
});

test('detectSpreadsheetHeaderRow skips leading blank rows and finds header at row 5', async () => {
  const wb = new ExcelJS.Workbook();
  const ws = wb.addWorksheet('Sheet1');
  ws.getRow(5).values = ['First name', 'Middle Name', 'Last Name', 'phone'];
  ws.getRow(6).values = ['Aarav', 'Kumar', 'Mehta', '90231 90489'];
  ws.getRow(7).values = ['Diya', 'Rani', 'Patel', '95863 10678'];

  const res = detectSpreadsheetHeaderRow(ws);
  assert.equal(res.headerRowNumber, 5);
  assert.deepEqual(res.columns, ['First name', 'Middle Name', 'Last Name', 'phone']);
  assert.equal(extractCellText(ws.getRow(6).getCell(1)), 'Aarav');
});

test('detectSpreadsheetHeaderRow skips single-cell junk rows 1-4 above row 5 header', async () => {
  const wb = new ExcelJS.Workbook();
  const ws = wb.addWorksheet('Sheet1');
  ws.getRow(1).values = ['dsdsdds'];
  ws.getRow(2).values = ['dsdsdds'];
  ws.getRow(3).values = ['dsdsdds'];
  ws.getRow(4).values = ['dsdsdsd'];
  ws.getRow(5).values = ['First name', 'Middle Name', 'Last Name', 'phone'];
  ws.getRow(6).values = ['Aarav', 'Kumar', 'Mehta', '90231 90489'];
  ws.getRow(7).values = ['Diya', 'Rani', 'Patel', '9106078839'];

  const res = detectSpreadsheetHeaderRow(ws);
  assert.equal(res.headerRowNumber, 5);
  assert.equal(res.skippedRows.length, 4);
  assert.equal(res.skippedRows[0].rowNumber, 1);
  assert.deepEqual(res.columns, ['First name', 'Middle Name', 'Last Name', 'phone']);
});

test('detectSpreadsheetHeaderRow skips merged title cell row', async () => {
  const wb = new ExcelJS.Workbook();
  const ws = wb.addWorksheet('Sheet1');
  ws.getCell('A1').value = 'Annual Event Guest List 2026';
  ws.mergeCells('A1:D1');
  ws.getRow(2).values = ['First name', 'Last Name', 'City', 'Mobile'];
  ws.getRow(3).values = ['Rohan', 'Shah', 'Surat', '9876501234'];

  const res = detectSpreadsheetHeaderRow(ws);
  assert.equal(res.headerRowNumber, 2);
  assert.deepEqual(res.columns, ['First name', 'Last Name', 'City', 'Mobile']);
  assert.equal(res.skippedRows.length, 1);
  assert.equal(res.skippedRows[0].rowNumber, 1);
});

test('loadSpreadsheetWorksheet handles CSV with UTF-8 BOM and CRLF', async () => {
  const csvWithBom = '\uFEFFFirst name,Last Name,phone\r\nAarav,Mehta,9876543210\r\nDiya,Patel,9876543211\r\n';
  const ws = await loadSpreadsheetWorksheet(Buffer.from(csvWithBom, 'utf8'), 'guests.csv');
  const res = detectSpreadsheetHeaderRow(ws);
  assert.equal(res.headerRowNumber, 1);
  assert.deepEqual(res.columns, ['First name', 'Last Name', 'phone']);
});

test('detectSpreadsheetHeaderRow suffixes duplicate headers with _2', async () => {
  const wb = new ExcelJS.Workbook();
  const ws = wb.addWorksheet('Sheet1');
  ws.getRow(1).values = ['name', 'name', 'phone'];
  ws.getRow(2).values = ['Aarav', 'Mehta', '9876543210'];

  const res = detectSpreadsheetHeaderRow(ws);
  assert.deepEqual(res.columns, ['name', 'name_2', 'phone']);
});

test('detectHeaderRow falls back to row 1 for all-numeric header-less data', () => {
  const res = detectHeaderRow([
    { rowNumber: 1, cells: [{ colNumber: 1, text: '101', rawValue: 101 }, { colNumber: 2, text: '9876543210', rawValue: 9876543210 }] },
    { rowNumber: 2, cells: [{ colNumber: 1, text: '102', rawValue: 102 }, { colNumber: 2, text: '9876543211', rawValue: 9876543211 }] },
  ]);
  assert.equal(res.headerRowNumber, 1);
});

test('detectMobileColumn detects phone column by >=70% content when header is generic', () => {
  const cols = [
    { colNumber: 1, headerName: 'col_a', norm: 'col_a' },
    { colNumber: 2, headerName: 'col_b', norm: 'col_b' },
  ];
  const rows = [
    { col_a: 'Aarav', col_b: '90231 90489' },
    { col_a: 'Diya', col_b: '+91 91060 78839' },
    { col_a: 'Rohan', col_b: '9876543210' },
  ];
  assert.equal(detectMobileColumn(cols, rows), 'col_b');
});

test('detectHeaderRow respects manual headerRowOverride', () => {
  const res = detectHeaderRow(
    [
      { rowNumber: 1, cells: [{ colNumber: 1, text: 'Note' }, { colNumber: 2, text: 'Info' }] },
      { rowNumber: 3, cells: [{ colNumber: 1, text: 'Name' }, { colNumber: 2, text: 'Phone' }] },
    ],
    { headerRowOverride: 3 }
  );
  assert.equal(res.headerRowNumber, 3);
  assert.equal(res.detectedAutomatically, false);
});

test('normalizeWhatsappDigits handles spaced, +91, numeric, and 12-digit 91-prefixed numbers', async () => {
  assert.equal(normalizeWhatsappDigits('90231 90489', '91'), '919023190489');
  assert.equal(normalizeWhatsappDigits('+91 91060 78839', '91'), '919106078839');
  assert.equal(normalizeWhatsappDigits(9876543210, '91'), '919876543210');
  assert.equal(normalizeWhatsappDigits('919876543210', '91'), '919876543210');

  const wb = new ExcelJS.Workbook();
  const ws = wb.addWorksheet('Sheet1');
  ws.getRow(1).getCell(1).value = 9876543210; // numeric cell
  ws.getRow(1).getCell(2).value = '90231 90489'; // text cell
  assert.equal(normalizeWhatsappDigits(extractCellText(ws.getRow(1).getCell(1)), '91'), '919876543210');
  assert.equal(normalizeWhatsappDigits(extractCellText(ws.getRow(1).getCell(2)), '91'), '919023190489');
});
