export class ApiError extends Error {
  constructor(status, code, message, field = null) {
    super(message);
    this.name = 'ApiError';
    this.status = status;
    this.code = code;
    this.field = field;
  }
}

let authToken = null;

export function setAuthToken(token) {
  authToken = token || null;
}

function withAuth(headers = {}) {
  if (!authToken) return headers;
  return { ...headers, Authorization: `Bearer ${authToken}` };
}

async function request(url, options = {}) {
  const res = await fetch(url, {
    ...options,
    headers: withAuth(options.headers || {})
  });
  const contentType = res.headers.get('content-type') || '';
  const data = contentType.includes('application/json') ? await res.json() : null;
  if (!res.ok) {
    throw new ApiError(
      res.status,
      data?.error?.code || 'REQUEST_FAILED',
      data?.error?.message || `Request failed (${res.status})`,
      data?.error?.field || null
    );
  }
  return data;
}

function toQueryString(params = {}) {
  const clean = Object.fromEntries(
    Object.entries(params).filter(([, v]) => v !== undefined && v !== null && v !== '')
  );
  return new URLSearchParams(clean).toString();
}

export const apiClient = {
  getMe: ({ signal } = {}) => request('/api/me', { signal }),
  resolveUsername: (username) =>
    request('/api/auth/resolve-username', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ username })
    }),
  setUsername: (username) =>
    request('/api/me/username', {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ username })
    }),
  getKpis: ({ signal } = {}) => request('/api/kpis', { signal }),
  getAnalyticsSummary: ({ signal } = {}) => request('/api/analytics/summary', { signal }),
  getLookups: ({ signal } = {}) => request('/api/lookups', { signal }),

  searchCompanies: (q, limit = 25, offset = 0, { signal } = {}) =>
    request(`/api/search?${new URLSearchParams({ q, limit: String(limit), offset: String(offset) })}`, { signal }),

  getCompanyDrawer: (companyId, { signal } = {}) =>
    request(`/api/companies/${companyId}`, { signal }),

  listContacts: (params, { signal } = {}) =>
    request(`/api/contacts?${toQueryString(params)}`, { signal }),

  createContact: (payload) =>
    request('/api/contacts', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(payload)
    }),

  updateContact: (id, payload) =>
    request(`/api/contacts/${id}`, {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(payload)
    }),

  deleteContact: (id) => request(`/api/contacts/${id}`, { method: 'DELETE' }),

  addPhone: (contactId, phoneNumber) =>
    request(`/api/contacts/${contactId}/phones`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ phone_number: phoneNumber })
    }),

  logInteraction: (contactId, payload) =>
    request(`/api/contacts/${contactId}/interactions`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(payload)
    }),

  deleteInteraction: (interactionId) =>
    request(`/api/interactions/${interactionId}`, { method: 'DELETE' }),

  addNote: (contactId, payload) =>
    request(`/api/contacts/${contactId}/notes`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(payload)
    }),

  updateNote: (noteId, payload) =>
    request(`/api/notes/${noteId}`, {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(payload)
    }),

  previewImport: async (file, csvSheetName = 'Sheet1') => {
    const buf = await file.arrayBuffer();
    return request('/api/import/preview', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/octet-stream',
        'x-file-name': encodeURIComponent(file.name),
        'x-source-sheet': encodeURIComponent(csvSheetName)
      },
      body: buf
    });
  },

  commitImport: async (file, { csvSheetName = 'Sheet1', fillBlanksOnly = false } = {}) => {
    const buf = await file.arrayBuffer();
    return request('/api/import/commit', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/octet-stream',
        'x-file-name': encodeURIComponent(file.name),
        'x-source-sheet': encodeURIComponent(csvSheetName),
        'x-fill-blanks': String(fillBlanksOnly)
      },
      body: buf
    });
  },

  listBatches: ({ signal } = {}) => request('/api/import/batches', { signal }),
  rollbackBatch: (batchId) => request(`/api/import/${batchId}/rollback`, { method: 'POST' }),

  getWorkbookExportUrl: () => '/api/export/workbook',
  getDirectoryCsvUrl: (filters = {}) => {
    const qs = toQueryString(filters);
    return qs ? `/api/export/directory.csv?${qs}` : '/api/export/directory.csv';
  },

  downloadWorkbook: () => downloadFile('/api/export/workbook', 'Sales_Database_Export.xlsx'),
  downloadDirectoryCsv: (filters = {}) => {
    const qs = toQueryString(filters);
    const url = qs ? `/api/export/directory.csv?${qs}` : '/api/export/directory.csv';
    return downloadFile(url, 'Sales_Directory_Export.csv');
  }
};

async function downloadFile(url, fallbackName) {
  const res = await fetch(url, { headers: withAuth({}) });
  if (!res.ok) {
    let data = null;
    try { data = await res.json(); } catch { /* ignore non-JSON */ }
    throw new ApiError(
      res.status,
      data?.error?.code || 'EXPORT_FAILED',
      data?.error?.message || `Export failed (${res.status})`,
      data?.error?.field || null
    );
  }
  const blob = await res.blob();
  const objUrl = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = objUrl;
  a.download = fallbackName;
  a.click();
  URL.revokeObjectURL(objUrl);
}
