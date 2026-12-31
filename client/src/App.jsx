import React, { Suspense, lazy, useCallback, useEffect, useRef, useState } from 'react';
import {
  BarChart3, Compass, FileSpreadsheet, LayoutDashboard, LogOut, Menu, Palette, Plus, Search,
  UploadCloud, UserCheck, Users, X, ZoomIn, ZoomOut
} from 'lucide-react';
import { apiClient, setAuthToken } from './api/client.js';
import { isSupabaseConfigured, supabase } from './api/supabase.js';
import { clampZoom } from './utils/format.js';
import { LoginScreen } from './components/LoginScreen.jsx';
import { SetPasswordScreen } from './components/SetPasswordScreen.jsx';
import { UsernamePrompt } from './components/UsernamePrompt.jsx';
import { OverviewTab } from './components/OverviewTab.jsx';
import { DirectoryTab } from './components/DirectoryTab.jsx';
import { ExcelSheetTab } from './components/ExcelSheetTab.jsx';
import { ImportExportTab } from './components/ImportExportTab.jsx';
import { CompanyDrawer } from './components/CompanyDrawer.jsx';
import { ContactModal } from './components/ContactModal.jsx';
import { GuidedTour } from './components/GuidedTour.jsx';

const AnalyticsTab = lazy(() => import('./components/AnalyticsTab.jsx'));

function readInitialAuthCallback() {
  if (typeof window === 'undefined') return { mode: null, error: '' };
  const hash = new URLSearchParams(window.location.hash.replace(/^#/, ''));
  const query = new URLSearchParams(window.location.search);
  const type = hash.get('type') || query.get('type');
  const errDesc = hash.get('error_description') || query.get('error_description') || '';
  if (errDesc) {
    return { mode: null, error: decodeURIComponent(errDesc.replace(/\+/g, ' ')) };
  }
  if (type === 'invite' || type === 'recovery') {
    return { mode: type, error: '' };
  }
  return { mode: null, error: '' };
}

const INITIAL_AUTH_CALLBACK = readInitialAuthCallback();

const THEMES = [
  { id: 'lagoon', label: 'Lagoon Light' },
  { id: 'slate', label: 'Slate Minimal' },
  { id: 'dark', label: 'Neutral Dark' }
];

const BASE_TABS = [
  { id: 'overview', label: 'Overview', icon: LayoutDashboard },
  { id: 'analytics', label: 'Analytics', icon: BarChart3 },
  { id: 'directory', label: 'Directory', icon: Users },
  { id: 'sheet', label: 'Excel Sheet', icon: FileSpreadsheet },
  { id: 'import', label: 'Import & Export', icon: UploadCloud }
];

export function App() {
  const [authReady, setAuthReady] = useState(!isSupabaseConfigured);
  const [session, setSession] = useState(null);
  const [passwordFlowMode, setPasswordFlowMode] = useState(INITIAL_AUTH_CALLBACK.mode);
  const [authCallbackError, setAuthCallbackError] = useState(INITIAL_AUTH_CALLBACK.error);
  const [usernamePromptSkipped, setUsernamePromptSkipped] = useState(false);
  const [meLoaded, setMeLoaded] = useState(false);
  const [me, setMe] = useState({ mode: 'local', importEnabled: true, user: { display_name: 'Local Admin', role: 'admin', username: null } });

  const [activeTab, setActiveTab] = useState('overview');
  const [activeSheet, setActiveSheet] = useState('');
  const [kpis, setKpis] = useState(null);
  const [lookups, setLookups] = useState(null);
  const [mobileNavOpen, setMobileNavOpen] = useState(false);

  const [query, setQuery] = useState('');
  const [filterIntent, setFilterIntent] = useState(null);

  const [drawerCompanyId, setDrawerCompanyId] = useState(null);
  const [contactModal, setContactModal] = useState({ open: false, contact: null });
  const [refreshVersion, setRefreshVersion] = useState(0);
  const [toasts, setToasts] = useState([]);
  const [currentUser, setCurrentUser] = useState(
    () => localStorage.getItem('resort_sales_last_user') || 'Sarah'
  );
  const [zoomPct, setZoomPct] = useState(
    () => clampZoom(localStorage.getItem('angsana_ui_zoom') || 100)
  );
  const [theme, setTheme] = useState(
    () => localStorage.getItem('angsana_ui_theme') || 'lagoon'
  );
  const [tourOpen, setTourOpen] = useState(false);

  const searchInputRef = useRef(null);

  const isAdmin = me.user?.role === 'admin';
  const importEnabled = Boolean(me.importEnabled);
  const isDeployed = me.mode === 'deployed';
  const tabs = importEnabled ? BASE_TABS : BASE_TABS.filter((t) => t.id !== 'import');
  const effectiveUserName = isDeployed ? (me.user?.display_name || currentUser) : currentUser;

  useEffect(() => {
    document.documentElement.style.fontSize = `${(zoomPct / 100) * 16}px`;
    localStorage.setItem('angsana_ui_zoom', String(zoomPct));
  }, [zoomPct]);

  useEffect(() => {
    if (theme === 'lagoon') {
      document.documentElement.removeAttribute('data-theme');
    } else {
      document.documentElement.setAttribute('data-theme', theme);
    }
    localStorage.setItem('angsana_ui_theme', theme);
  }, [theme]);

  // Supabase session listener when deployed
  useEffect(() => {
    if (!isSupabaseConfigured) return;
    supabase.auth.getSession().then(({ data }) => {
      const s = data?.session || null;
      setSession(s);
      setAuthToken(s?.access_token || null);
      setAuthReady(true);
    });
    const { data: listener } = supabase.auth.onAuthStateChange((event, nextSession) => {
      setSession(nextSession);
      setAuthToken(nextSession?.access_token || null);
      if (event === 'PASSWORD_RECOVERY') {
        setPasswordFlowMode('recovery');
      }
      if (event === 'SIGNED_IN') {
        setAuthCallbackError('');
      }
    });
    return () => listener.subscription.unsubscribe();
  }, []);

  const showToast = useCallback((message) => {
    const id = Date.now() + Math.random();
    setToasts((prev) => [...prev, { id, message }]);
    setTimeout(() => {
      setToasts((prev) => prev.filter((t) => t.id !== id));
    }, 2800);
  }, []);

  const loadMeta = useCallback(async (signal) => {
    const [profileInfo, k, l] = await Promise.all([
      apiClient.getMe({ signal }),
      apiClient.getKpis({ signal }),
      apiClient.getLookups({ signal })
    ]);
    if (profileInfo) {
      setMe(profileInfo);
      setMeLoaded(true);
      if (profileInfo.mode === 'deployed' && profileInfo.user?.display_name) {
        setCurrentUser(profileInfo.user.display_name);
      }
    }
    setKpis(k);
    setLookups(l);
  }, []);

  const reloadWorkspace = useCallback(async () => {
    setRefreshVersion((v) => v + 1);
    await loadMeta();
  }, [loadMeta]);

  useEffect(() => {
    if (isSupabaseConfigured && (!authReady || !session)) return;
    const ctrl = new AbortController();
    loadMeta(ctrl.signal).catch((err) => {
      if (err.name !== 'AbortError') showToast(err.message);
    });
    return () => ctrl.abort();
  }, [authReady, session, loadMeta, showToast]);

  useEffect(() => {
    if (!importEnabled && activeTab === 'import') {
      setActiveTab('overview');
    }
  }, [importEnabled, activeTab]);

  useEffect(() => {
    const onKeyDown = (e) => {
      const tag = document.activeElement?.tagName;
      const typing = ['INPUT', 'TEXTAREA', 'SELECT'].includes(tag);

      if ((e.key === '/' && !typing) || ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'k')) {
        e.preventDefault();
        setActiveTab('directory');
        setTimeout(() => searchInputRef.current?.focus(), 0);
      } else if (e.altKey && ['1', '2', '3', '4'].includes(e.key)) {
        const target = tabs[Number(e.key) - 1];
        if (target) {
          e.preventDefault();
          setActiveTab(target.id);
        }
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [tabs]);

  function handleUserChange(name) {
    setCurrentUser(name);
    localStorage.setItem('resort_sales_last_user', name);
  }

  function handleSelectTab(tabId) {
    setActiveTab(tabId);
    setMobileNavOpen(false);
  }

  async function handleSignOut() {
    if (supabase) await supabase.auth.signOut();
    setAuthToken(null);
    setSession(null);
  }

  if (isSupabaseConfigured && !authReady) {
    return (
      <div style={{ minHeight: '100vh', display: 'grid', placeItems: 'center', background: 'var(--ground)' }}>
        <p className="muted">Loading session…</p>
      </div>
    );
  }

  if (isSupabaseConfigured && !session) {
    return (
      <LoginScreen
        initialError={authCallbackError}
        onSignedIn={(nextSession) => {
          setAuthCallbackError('');
          setAuthToken(nextSession.access_token);
          setSession(nextSession);
        }}
      />
    );
  }

  if (isSupabaseConfigured && session && passwordFlowMode) {
    return (
      <SetPasswordScreen
        email={session.user?.email || ''}
        mode={passwordFlowMode}
        onComplete={() => {
          setPasswordFlowMode(null);
          reloadWorkspace().catch(() => {});
        }}
      />
    );
  }

  if (isSupabaseConfigured && session && isDeployed && meLoaded && !me.user?.username && !usernamePromptSkipped) {
    return (
      <UsernamePrompt
        email={me.user?.email || session.user?.email || ''}
        onSaved={(updatedUser) => {
          setMe((prev) => ({ ...prev, user: updatedUser }));
          showToast(`Username @${updatedUser.username} saved`);
        }}
        onSkip={() => setUsernamePromptSkipped(true)}
      />
    );
  }

  const peopleOptions = Array.from(
    new Set(['Sarah', 'Dolly', 'Monica', 'Kavita', 'Kaushik', ...(lookups?.people || [])])
  );

  return (
    <div className="app-frame">
      {mobileNavOpen && (
        <div
          className="mobile-nav-backdrop"
          onClick={() => setMobileNavOpen(false)}
          aria-hidden="true"
        />
      )}

      <aside
        className={`sidebar ${mobileNavOpen ? 'mobile-open' : ''}`}
        data-tour="sidebar"
        aria-label="Primary navigation"
      >
        <div className="sidebar-brand">
          <img
            src="/angsana-logo.png"
            alt="Angsana Resort"
            className="brand-logo"
            width="30"
            height="30"
          />
          <div>
            <div className="brand-name">Angsana Sales</div>
            <span className="brand-scope">Resort Sales DBMS</span>
          </div>
          <button
            type="button"
            className="btn btn-icon sidebar-close-btn"
            aria-label="Close navigation menu"
            onClick={() => setMobileNavOpen(false)}
          >
            <X size={16} />
          </button>
        </div>

        <nav className="sidebar-nav" role="tablist" aria-label="Workspace sections">
          {tabs.map((t) => {
            const Icon = t.icon;
            const showFollowupCount = t.id === 'directory' && kpis?.overdue_follow_ups > 0;
            return (
              <button
                key={t.id}
                type="button"
                role="tab"
                aria-selected={activeTab === t.id}
                className="nav-item"
                onClick={() => handleSelectTab(t.id)}
              >
                <span className="nav-item-left">
                  <Icon size={16} strokeWidth={1.75} aria-hidden="true" />
                  <span>{t.label}</span>
                </span>
                {showFollowupCount && (
                  <span className="nav-count" title="Overdue follow-ups">
                    {kpis.overdue_follow_ups}
                  </span>
                )}
              </button>
            );
          })}
        </nav>

        <div className="sidebar-footer">
          {kpis && (
            <div className="sidebar-summary">
              <strong className="num">{kpis.total_contacts.toLocaleString()} contacts</strong>
              <span className="num">
                {kpis.unique_companies.toLocaleString()} companies, {kpis.booked.toLocaleString()} booked
              </span>
            </div>
          )}

          <label className="theme-select-wrap" title="Switch interface color theme">
            <span className="sidebar-identity-label">
              <Palette size={14} strokeWidth={1.75} aria-hidden="true" /> Theme
            </span>
            <select value={theme} onChange={(e) => setTheme(e.target.value)}>
              {THEMES.map((t) => (
                <option key={t.id} value={t.id}>{t.label}</option>
              ))}
            </select>
          </label>

          {isDeployed ? (
            <div className="sidebar-identity">
              <span className="sidebar-identity-label">
                <UserCheck size={14} strokeWidth={1.75} aria-hidden="true" />
                <strong style={{ color: 'var(--text)', fontWeight: 500 }}>{me.user?.display_name}</strong>
              </span>
              <span className="muted">
                {me.user?.username ? `@${me.user.username} · ` : ''}
                {isAdmin ? 'Admin (Full access)' : 'Member (Read-only, can log calls)'}
              </span>
              <button
                type="button"
                className="btn btn-secondary btn-sm"
                style={{ marginTop: 4, justifyContent: 'flex-start' }}
                onClick={handleSignOut}
              >
                <LogOut size={13} aria-hidden="true" /> Sign out
              </button>
            </div>
          ) : (
            <label className="sidebar-identity" title="Pre-fills Handled By when logging calls">
              <span className="sidebar-identity-label">
                <UserCheck size={14} strokeWidth={1.75} aria-hidden="true" /> Acting as
              </span>
              <select value={currentUser} onChange={(e) => handleUserChange(e.target.value)}>
                {peopleOptions.map((p) => (
                  <option key={p} value={p}>{p}</option>
                ))}
              </select>
            </label>
          )}
        </div>
      </aside>

      <div className="main-column">
        <header className="topbar">
          <button
            type="button"
            className="btn btn-icon topbar-menu-btn"
            aria-label="Open navigation menu"
            onClick={() => setMobileNavOpen(true)}
          >
            <Menu size={18} strokeWidth={1.75} />
          </button>

          <div className="search-box" data-tour="search">
            <Search size={15} strokeWidth={1.75} className="search-icon" aria-hidden="true" />
            <input
              ref={searchInputRef}
              type="search"
              aria-label="Search companies, contacts, phones, emails, cities, or managers"
              placeholder="Search company, person, phone, email, city…"
              value={query}
              onChange={(e) => {
                setQuery(e.target.value);
                if (activeTab !== 'directory') setActiveTab('directory');
              }}
            />
            <kbd className="kbd-hint" aria-hidden="true">/</kbd>
          </div>

          <div className="topbar-right">
            <div className="zoom-group" role="group" aria-label="Interface zoom">
              <button
                type="button"
                aria-label="Zoom out interface"
                title="Zoom out"
                disabled={zoomPct <= 90}
                onClick={() => setZoomPct((z) => clampZoom(z - 10))}
              >
                <ZoomOut size={14} strokeWidth={1.75} />
              </button>
              <button
                type="button"
                className="zoom-val"
                title="Reset zoom to 100%"
                onClick={() => setZoomPct(100)}
              >
                {zoomPct}%
              </button>
              <button
                type="button"
                aria-label="Zoom in interface"
                title="Zoom in"
                disabled={zoomPct >= 120}
                onClick={() => setZoomPct((z) => clampZoom(z + 10))}
              >
                <ZoomIn size={14} strokeWidth={1.75} />
              </button>
            </div>

            <button
              type="button"
              className="btn btn-secondary"
              onClick={() => setTourOpen(true)}
              title="Interactive walkthrough"
            >
              <Compass size={15} strokeWidth={1.75} aria-hidden="true" />
              <span className="topbar-guide-label">Guide</span>
            </button>

            {isAdmin && (
              <button
                type="button"
                className="btn btn-primary"
                onClick={() => setContactModal({ open: true, contact: null })}
              >
                <Plus size={15} strokeWidth={2} aria-hidden="true" />
                <span className="topbar-add-label">Add contact</span>
              </button>
            )}
          </div>
        </header>

        <main className="sheet">
          {activeTab === 'overview' && (
            <OverviewTab
              kpis={kpis}
              importEnabled={importEnabled}
              isAdmin={isAdmin}
              onFilterDirectory={(patch) => {
                setQuery('');
                setFilterIntent({ ...patch, _nonce: Date.now() });
                setActiveTab('directory');
              }}
              onOpenSheet={(sheet) => {
                setActiveSheet(sheet);
                setActiveTab('sheet');
              }}
              onOpenImport={() => setActiveTab('import')}
              onOpenCompany={(id) => setDrawerCompanyId(id)}
            />
          )}

          {activeTab === 'analytics' && (
            <Suspense fallback={<p className="muted">Loading analytics…</p>}>
              <AnalyticsTab
                refreshVersion={refreshVersion}
                onFilterDirectory={(patch) => {
                  setQuery('');
                  setFilterIntent({ ...patch, _nonce: Date.now() });
                  setActiveTab('directory');
                }}
                onOpenCompany={(id) => setDrawerCompanyId(id)}
                showToast={showToast}
              />
            </Suspense>
          )}

          {activeTab === 'directory' && (
            <DirectoryTab
              query={query}
              filterIntent={filterIntent}
              lookups={lookups}
              refreshVersion={refreshVersion}
              isAdmin={isAdmin}
              onClearQuery={() => setQuery('')}
              onOpenCompany={(id) => setDrawerCompanyId(id)}
              showToast={showToast}
            />
          )}

          {activeTab === 'sheet' && (
            <ExcelSheetTab
              activeSheet={activeSheet}
              onSelectSheet={setActiveSheet}
              lookups={lookups}
              refreshToken={refreshVersion}
              isAdmin={isAdmin}
              onOpenCompany={(id) => setDrawerCompanyId(id)}
              onDataChanged={reloadWorkspace}
              showToast={showToast}
            />
          )}

          {importEnabled && activeTab === 'import' && (
            <ImportExportTab onDataChanged={reloadWorkspace} showToast={showToast} />
          )}
        </main>
      </div>

      <CompanyDrawer
        companyId={drawerCompanyId}
        currentUser={effectiveUserName}
        isAdmin={isAdmin}
        onUserUsed={handleUserChange}
        onClose={() => setDrawerCompanyId(null)}
        onEditContact={(c) => setContactModal({ open: true, contact: c })}
        onDataChanged={reloadWorkspace}
        showToast={showToast}
      />

      {isAdmin && (
        <ContactModal
          open={contactModal.open}
          initialContact={contactModal.contact}
          onClose={() => setContactModal({ open: false, contact: null })}
          onSaved={reloadWorkspace}
          showToast={showToast}
        />
      )}

      <GuidedTour
        open={tourOpen}
        onClose={() => {
          setTourOpen(false);
          localStorage.setItem('angsana_tour_seen', '1');
        }}
        onNavigateTab={setActiveTab}
      />

      <div className="toast-stack" role="status" aria-live="polite">
        {toasts.map((t) => (
          <div key={t.id} className="toast">{t.message}</div>
        ))}
      </div>
    </div>
  );
}
