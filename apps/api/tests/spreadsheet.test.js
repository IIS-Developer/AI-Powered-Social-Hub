import test from 'node:test';
import assert from 'node:assert/strict';
import ExcelJS from 'exceljs';
import { detectSpreadsheetHeaderRow, extractCellText } from '../src/utils/spreadsheet.js';

test('detectSpreadsheetHeaderRow finds standard row 1 headers', async () => {
  const wb = new ExcelJS.Workbook();
  const ws = wb.addWorksheet('Sheet1');
  ws.addRow(['First name', 'Last Name', 'phone']);
  ws.addRow(['Devashish', 'Jayshankar', '9023190489']);

  const res = detectSpreadsheetHeaderRow(ws);
  assert.equal(res.headerRowNumber, 1);
  assert.deepEqual(res.columns, ['First name', 'Last Name', 'phone']);
});

test('detectSpreadsheetHeaderRow skips leading blank rows and finds header at row 5', async () => {
  const wb = new ExcelJS.Workbook();
  const ws = wb.addWorksheet('Sheet1');
  ws.getRow(5).values = ['First name', 'Middle Name', 'Last Name', 'phone'];
  ws.getRow(6).values = ['Devashish', 'Asthana', 'Jayshankar', '90231 90489'];
  ws.getRow(7).values = ['Manav', 'aaa', 'Patel', '95863 10678'];

  const res = detectSpreadsheetHeaderRow(ws);
  assert.equal(res.headerRowNumber, 5);
  assert.deepEqual(res.columns, ['First name', 'Middle Name', 'Last Name', 'phone']);
  assert.equal(extractCellText(ws.getRow(6).getCell(1)), 'Devashish');
});

test('detectSpreadsheetHeaderRow skips single-cell title/junk rows above multi-column header', async () => {
  const wb = new ExcelJS.Workbook();
  const ws = wb.addWorksheet('Sheet1');
  ws.getRow(1).values = ['dsdsdds'];
  ws.getRow(2).values = ['dsdsdds'];
  ws.getRow(3).values = ['dsdsdds'];
  ws.getRow(4).values = ['dsdsdsd'];
  ws.getRow(5).values = ['First name', 'Middle Name', 'Last Name', 'phone'];
  ws.getRow(6).values = ['Devashish', 'Asthana', 'Jayshankar', '90231 90489'];
  ws.getRow(7).values = ['Karan', 'Bhavin', 'Bhajiwala', '9106078839'];

  const res = detectSpreadsheetHeaderRow(ws);
  assert.equal(res.headerRowNumber, 5);
  assert.deepEqual(res.columns, ['First name', 'Middle Name', 'Last Name', 'phone']);
});

test('detectSpreadsheetHeaderRow handles offset columns and duplicate header names', async () => {
  const wb = new ExcelJS.Workbook();
  const ws = wb.addWorksheet('Sheet1');
  ws.getRow(3).getCell(2).value = 'Name';
  ws.getRow(3).getCell(3).value = 'Name';
  ws.getRow(3).getCell(4).value = 'Phone';
  ws.getRow(4).getCell(2).value = 'Alice';
  ws.getRow(4).getCell(3).value = 'Smith';
  ws.getRow(4).getCell(4).value = '9876543210';

  const res = detectSpreadsheetHeaderRow(ws);
  assert.equal(res.headerRowNumber, 3);
  assert.deepEqual(res.columns, ['Name', 'Name (2)', 'Phone']);
  assert.deepEqual(
    res.colIndexes.map((c) => c.colNumber),
    [2, 3, 4]
  );
});
