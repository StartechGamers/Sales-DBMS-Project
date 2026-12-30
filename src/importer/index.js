import ExcelJS from 'exceljs';
import {
  classifyExtraColumn,
  cleanText,
  isNearDuplicateCompany,
  normalizeCompanyName,
  splitPhones
} from '../cleaning/index.js';

export const EXPECTED_HEADERS = [
  'Sl no.',
  'Company Name',
  'Contact person',
  'Contact no.',
  'Designation',
  'Email ID',
  'Address',
  'City',
  'Updated By',
  'A/C maneger',
  'Column1',
  'Column2',
  'Column3',
  'Column4'
];

const HEADER_ALIASES = new Map([
  ['sl no.', 'sl_no'],
  ['sl no', 'sl_no'],
  ['company name', 'company_name'],
  ['contact person', 'contact_person'],
  ['contact no.', 'contact_no'],
  ['contact no', 'contact_no'],
  ['designation', 'designation'],
  ['email id', 'email_id'],
  ['address', 'address'],
  ['city', 'city'],
  ['updated by', 'updated_by'],
  ['a/c maneger', 'account_manager'],
  ['a/c manager', 'account_manager'],
  ['column1', 'column1'],
  ['column2', 'column2'],
  ['column3', 'column3'],
  ['column4', 'column4']
]);

const REQUIRED_KEYS = [
  'sl_no',
  'company_name',
  'contact_person',
  'contact_no',
  'designation',
  'email_id',
  'address',
  'city',
  'updated_by',
  'account_manager',
  'column1',
  'column2',
  'column3',
  'column4'
];

/**
 * Prefixes formula-like strings so Excel/Sheets cannot execute them.
 */
export function sanitizeSpreadsheetCell(value) {
  if (value === null || value === undefined) return '';
  const str = String(value);
  if (/^[=+\-@]/.test(str)) {
    return `'${str}`;
  }
  return str;
}

/**
 * Minimal RFC-4180 compliant CSV parser for single-tab CSV imports.
 */
export function parseCsv(text) {
  const rows = [];
  let row = [];
  let cell = '';
  let inQuotes = false;

  for (let i = 0; i < text.length; i++) {
    const ch = text[i];
    const next = text[i + 1];

    if (inQuotes) {
      if (ch === '"' && next === '"') {
        cell += '"';
        i++;
      } else if (ch === '"') {
        inQuotes = false;
      } else {
        cell += ch;
      }
    } else if (ch === '"') {
      inQuotes = true;
    } else if (ch === ',') {
      row.push(cell);
      cell = '';
    } else if (ch === '\r' && next === '\n') {
      row.push(cell);
      rows.push(row);
      row = [];
      cell = '';
      i++;
    } else if (ch === '\n' || ch === '\r') {
      row.push(cell);
      rows.push(row);
      row = [];
      cell = '';
    } else {
      cell += ch;
    }
  }

  if (cell.length > 0 || row.length > 0) {
    row.push(cell);
    rows.push(row);
  }

  return rows;
}

function formatCsvRow(values) {
  return values.map((v) => {
    const safe = sanitizeSpreadsheetCell(v);
    if (/[",\r\n]/.test(safe)) {
      return `"${safe.replace(/"/g, '""')}"`;
    }
    return safe;
  }).join(',');
}

function cellToValue(val) {
  if (val === null || val === undefined) return '';
  if (val instanceof Date) return val;
  if (typeof val === 'object') {
    if (val.text !== undefined) return val.text;
    if (val.result !== undefined) return val.result;
    if (Array.isArray(val.richText)) return val.richText.map((r) => r.text).join('');
  }
  return val;
}

async function readWorkbookTabs(buffer, fileName, csvSheetName = 'Sheet1') {
  const lower = fileName.toLowerCase();
  if (lower.endsWith('.csv')) {
    const rows = parseCsv(buffer.toString('utf8'));
    return [{ name: cleanText(csvSheetName) || 'Sheet1', rows }];
  }

  const workbook = new ExcelJS.Workbook();
  await workbook.xlsx.load(buffer);
  const tabs = [];

  workbook.eachSheet((worksheet) => {
    const rows = [];
    worksheet.eachRow({ includeEmpty: true }, (row, rowNumber) => {
      const arr = [];
      for (let c = 1; c <= Math.max(row.cellCount, 14); c++) {
        arr.push(cellToValue(row.getCell(c).value));
      }
      while (rows.length < rowNumber - 1) rows.push([]);
      rows.push(arr);
    });
    tabs.push({ name: worksheet.name, rows });
  });

  return tabs;
}

function mapHeaders(headerRow) {
  const colIndexByKey = new Map();
  const normalizedHeaders = (headerRow || []).map((h) => cleanText(h).toLowerCase());

  normalizedHeaders.forEach((h, idx) => {
    const key = HEADER_ALIASES.get(h);
    if (key && !colIndexByKey.has(key)) {
      colIndexByKey.set(key, idx);
    }
  });

  const missingHeaders = REQUIRED_KEYS.filter((k) => !colIndexByKey.has(k));
  return { colIndexByKey, missingHeaders };
}

function buildRowObject(row, colIndexByKey) {
  const get = (key) => {
    const idx = colIndexByKey.get(key);
    return idx !== undefined ? row[idx] : '';
  };
  return {
    sl_no: cleanText(get('sl_no')),
    company_name: cleanText(get('company_name')),
    contact_person: cleanText(get('contact_person')),
    contact_no: cleanText(get('contact_no')),
    designation: cleanText(get('designation')),
    email_id: cleanText(get('email_id')),
    address: cleanText(get('address')),
    city: cleanText(get('city')),
    updated_by: cleanText(get('updated_by')),
    account_manager: cleanText(get('account_manager')),
    column1: cleanText(get('column1')),
    column2: get('column2'),
    column3: get('column3'),
    column4: get('column4')
  };
}

/**
 * Pure in-process analysis of workbook tabs against an existing company match index.
 * Parses once and returns both the profile report and normalized import rows.
 */
export function analyzeWorkbookTabs(tabs, existingCompanies = [], fileName = 'upload.xlsx') {
  const existingNormMap = new Map(existingCompanies.map((c) => [c.normalized_name, c]));

  const seenNewNormCompanies = new Map();
  const nearDuplicateSet = new Set();
  const nearDuplicateCompanies = [];

  const tabReports = [];
  const rejectedRows = [];
  const importRows = [];
  let totalRead = 0;
  let totalImported = 0;
  let totalRejected = 0;
  let totalPhonesSplit = 0;
  let companiesCreated = 0;
  const matchedCompanyIds = new Set();

  for (const tab of tabs) {
    if (!tab.rows.length) {
      tabReports.push({
        tabName: tab.name,
        status: 'skipped_empty',
        missingHeaders: EXPECTED_HEADERS,
        rowsRead: 0,
        rowsImported: 0,
        rowsRejected: 0,
        phonesSplit: 0,
        blankRates: {}
      });
      continue;
    }

    const { colIndexByKey, missingHeaders } = mapHeaders(tab.rows[0]);
    if (missingHeaders.length > 0) {
      tabReports.push({
        tabName: tab.name,
        status: 'skipped_missing_headers',
        missingHeaders,
        rowsRead: 0,
        rowsImported: 0,
        rowsRejected: 0,
        phonesSplit: 0,
        blankRates: {}
      });
      continue;
    }

    let tabRead = 0;
    let tabImported = 0;
    let tabRejected = 0;
    let tabPhonesSplit = 0;
    const blankCounts = Object.fromEntries(REQUIRED_KEYS.map((k) => [k, 0]));

    for (let r = 1; r < tab.rows.length; r++) {
      const obj = buildRowObject(tab.rows[r], colIndexByKey);
      tabRead++;

      for (const k of REQUIRED_KEYS) {
        if (!cleanText(obj[k])) blankCounts[k]++;
      }

      if (!obj.company_name && !obj.contact_person && !obj.contact_no) {
        tabRejected++;
        rejectedRows.push({ tab: tab.name, rowNumber: r + 1, reason: 'Empty row (no company, person, or phone)' });
        continue;
      }

      if (!obj.company_name) {
        tabRejected++;
        rejectedRows.push({ tab: tab.name, rowNumber: r + 1, reason: 'Missing Company Name' });
        continue;
      }

      const normComp = normalizeCompanyName(obj.company_name);
      if (!normComp) {
        tabRejected++;
        rejectedRows.push({ tab: tab.name, rowNumber: r + 1, reason: 'Invalid Company Name' });
        continue;
      }

      const { phones, errors } = splitPhones(obj.contact_no);
      if (errors.length && phones.length === 0 && !obj.contact_person && !obj.email_id) {
        tabRejected++;
        rejectedRows.push({ tab: tab.name, rowNumber: r + 1, reason: errors[0].message });
        continue;
      }
      if (phones.length > 1) tabPhonesSplit++;

      if (existingNormMap.has(normComp)) {
        matchedCompanyIds.add(existingNormMap.get(normComp).id);
      } else if (!seenNewNormCompanies.has(normComp)) {
        seenNewNormCompanies.set(normComp, obj.company_name);
        companiesCreated++;

        for (const [exNorm, exComp] of existingNormMap.entries()) {
          if (isNearDuplicateCompany(normComp, exNorm)) {
            const key = `${normComp}::${exNorm}`;
            if (!nearDuplicateSet.has(key)) {
              nearDuplicateSet.add(key);
              nearDuplicateCompanies.push({
                incoming: obj.company_name,
                existing: exComp.name,
                existingId: exComp.id
              });
            }
          }
        }
      }

      let nextFollowupAt = null;
      let firstRemark = null;
      const notes = [];

      for (const rawCol of [obj.column2, obj.column3, obj.column4]) {
        const classified = classifyExtraColumn(rawCol);
        if (!classified) continue;

        if (classified.kind === 'followup_date') {
          if (!nextFollowupAt) nextFollowupAt = classified.next_followup_at;
          notes.push({ note_type: 'legacy_import', body: classified.originalText, is_pinned: 0 });
        } else {
          if (classified.kind === 'remark' && !firstRemark) {
            firstRemark = classified.body;
          }
          notes.push({
            note_type: classified.note_type,
            body: classified.body,
            is_pinned: classified.is_pinned
          });
        }
      }

      importRows.push({
        source_sheet: tab.name,
        sl_no: obj.sl_no,
        company_name: obj.company_name,
        contact_person: obj.contact_person,
        contact_no: obj.contact_no,
        designation: obj.designation,
        email_id: obj.email_id,
        address: obj.address,
        city: obj.city,
        updated_by: obj.updated_by,
        account_manager: obj.account_manager,
        column1: obj.column1,
        nextFollowupAt,
        firstRemark,
        notes
      });

      tabImported++;
    }

    const blankRates = {};
    for (const k of REQUIRED_KEYS) {
      blankRates[k] = tabRead > 0 ? Number((blankCounts[k] / tabRead).toFixed(2)) : 0;
    }

    totalRead += tabRead;
    totalImported += tabImported;
    totalRejected += tabRejected;
    totalPhonesSplit += tabPhonesSplit;

    tabReports.push({
      tabName: tab.name,
      status: 'ok',
      missingHeaders: [],
      rowsRead: tabRead,
      rowsImported: tabImported,
      rowsRejected: tabRejected,
      phonesSplit: tabPhonesSplit,
      blankRates
    });
  }

  return {
    profile: {
      fileName,
      rowsRead: totalRead,
      rowsImported: totalImported,
      rowsRejected: totalRejected,
      companiesCreated,
      companiesMatched: matchedCompanyIds.size,
      phonesSplit: totalPhonesSplit,
      nearDuplicateCompanies,
      tabs: tabReports,
      rejectedRows
    },
    rows: importRows
  };
}

/**
 * Dry-run analysis of a workbook or CSV, returning a full profile report without writing to DB.
 */
export async function previewImport(salesDb, buffer, { fileName = 'upload.xlsx', csvSheetName = 'Sheet1' } = {}) {
  const tabs = await readWorkbookTabs(buffer, fileName, csvSheetName);
  const existingCompanies = salesDb.getCompanyMatchIndex();
  return analyzeWorkbookTabs(tabs, existingCompanies, fileName).profile;
}

/**
 * Parses once and commits an import batch through SalesDatabase's interface.
 */
export async function commitImport(
  salesDb,
  buffer,
  { fileName = 'upload.xlsx', csvSheetName = 'Sheet1', fillBlanksOnly = false } = {}
) {
  const tabs = await readWorkbookTabs(buffer, fileName, csvSheetName);
  const existingCompanies = salesDb.getCompanyMatchIndex();
  const { profile, rows } = analyzeWorkbookTabs(tabs, existingCompanies, fileName);
  return salesDb.commitImportBatch({ fileName, profile, rows, fillBlanksOnly });
}

/**
 * Rolls back an import batch through SalesDatabase's interface.
 */
export function rollbackBatch(salesDb, batchId) {
  return salesDb.rollbackImportBatch(batchId);
}

/**
 * Exports all contacts grouped by source_sheet into an .xlsx buffer with original 14 headers.
 */
export async function exportWorkbookBuffer(salesDb) {
  const workbook = new ExcelJS.Workbook();
  const rows = await salesDb.getExportSnapshot();

  const bySheet = new Map();
  for (const r of rows) {
    const sheetName = cleanText(r.source_sheet) || 'Sheet1';
    if (!bySheet.has(sheetName)) bySheet.set(sheetName, []);
    bySheet.get(sheetName).push(r);
  }

  if (bySheet.size === 0) {
    bySheet.set('Sheet1', []);
  }

  for (const [sheetName, sheetRows] of bySheet.entries()) {
    const ws = workbook.addWorksheet(sheetName.slice(0, 31));
    ws.addRow(EXPECTED_HEADERS);

    for (const r of sheetRows) {
      const phones = (r.phones || []).join('/');
      const notes = r.notes || [];
      ws.addRow([
        sanitizeSpreadsheetCell(r.legacy_sl_no || String(r.id)),
        sanitizeSpreadsheetCell(r.company_name),
        sanitizeSpreadsheetCell(r.full_name || ''),
        sanitizeSpreadsheetCell(phones),
        sanitizeSpreadsheetCell(r.designation || ''),
        sanitizeSpreadsheetCell(r.email || ''),
        sanitizeSpreadsheetCell(r.branch_address || r.company_address || ''),
        sanitizeSpreadsheetCell(r.city || ''),
        sanitizeSpreadsheetCell(r.updated_by || ''),
        sanitizeSpreadsheetCell(r.account_manager || ''),
        sanitizeSpreadsheetCell(r.quick_status || ''),
        sanitizeSpreadsheetCell(notes[0] || ''),
        sanitizeSpreadsheetCell(notes[1] || ''),
        sanitizeSpreadsheetCell(notes[2] || '')
      ]);
    }
  }

  return Buffer.from(await workbook.xlsx.writeBuffer());
}

/**
 * Exports filtered directory contacts as a CSV string with formula-injection protection.
 */
export async function exportDirectoryCsv(salesDb, filters = {}) {
  const { contacts } = await salesDb.listContacts({ ...filters, limit: 50000, offset: 0 });
  const header = [
    'Company', 'Contact Person', 'Phone', 'Designation', 'Email',
    'City', 'Account Manager', 'First Contacted By', 'Handled By',
    'Contact Count', 'Booking Status', 'Source Sheet', 'Last Contacted'
  ];

  const lines = [formatCsvRow(header)];
  for (const c of contacts) {
    const phones = (c.phones || []).map((p) => p.phone_number).join('/');
    lines.push(formatCsvRow([
      c.company_name || '',
      c.full_name || '',
      phones,
      c.designation || '',
      c.email || '',
      c.city || '',
      c.account_manager || '',
      c.first_contacted_by || '',
      c.handled_by || '',
      String(c.contact_count ?? 0),
      c.booking_status || '',
      c.source_sheet || '',
      c.last_contacted_at || ''
    ]));
  }

  return lines.join('\r\n');
}
