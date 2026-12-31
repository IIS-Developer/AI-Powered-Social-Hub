'use client';

import React, { createContext, useContext, useEffect, useState } from 'react';
import Link from 'next/link';
import { usePathname, useRouter } from 'next/navigation';
import {
  ApiOutlined,
  BarChartOutlined,
  BellOutlined,
  ContactsOutlined,
  CrownOutlined,
  DashboardOutlined,
  DatabaseOutlined,
  EditOutlined,
  FilePdfOutlined,
  FormOutlined,
  HomeOutlined,
  LockOutlined,
  LoginOutlined,
  LogoutOutlined,
  MenuFoldOutlined,
  MenuUnfoldOutlined,
  MessageOutlined,
  SearchOutlined,
  SendOutlined,
  SettingOutlined,
  TeamOutlined,
} from '@ant-design/icons';
import { Avatar, Badge, Layout, List, Menu, Space, Tooltip, Typography } from 'antd';
import { useAuth } from '../context/AuthContext';
import { apiRequest, getAccessToken, prefetchGet, SWAGGER_URL } from '../services/apiClient';
import { canAccessNavItem, canAccessRoute, hasModule, hasPermission, isSidebarItemEnabled, NAV_ITEMS, ROUTE_ACCESS } from '../lib/permissions';
import { getNavItemByPath, getPageDocumentTitle } from '../lib/navigation';
import { PERMISSIONS } from '@social-hub/shared';
import { getCurrentShopSlug, useRootPlatformUrl } from '../lib/domain';
import { AppButton, AppInput, AppSelect, FormModal, PageActionsSlot, PageToolbarProvider, StatusTag } from './shared';
import SocketStatusChip from './SocketStatusChip';

const { Header, Sider, Content } = Layout;
const { Text, Title } = Typography;

const PUBLIC_ROUTES = new Set(['/', '/login', '/admin/login']);
const unseenCheckedScopes = new Set();
const InShellContext = createContext(false);

const NAV_ICONS = {
  '/dashboard': <DashboardOutlined style={{ color: '#7B68EE' }} />,
  '/contacts': <ContactsOutlined style={{ color: '#2563EB' }} />,
  '/users': <TeamOutlined style={{ color: '#4F46E5' }} />,
  '/dynamic-fields': <FormOutlined style={{ color: '#0D9488' }} />,
  '/whatsapp': <MessageOutlined style={{ color: '#10B981' }} />,
  '/campaigns': <SendOutlined style={{ color: '#059669' }} />,
  '/settings': <SettingOutlined style={{ color: '#64748B' }} />,
  '/template-studio': <EditOutlined style={{ color: '#DB2777' }} />,
  '/reports': <BarChartOutlined style={{ color: '#0284C7' }} />,
};

const NAV_GROUPS = [
  { key: 'audience', label: 'Audience' },
  { key: 'campaigns', label: 'Campaigns & PDFs' },
];

export default function AppShell({ children }) {
  const alreadyInShell = useContext(InShellContext);
  if (alreadyInShell) {
    return children;
  }
  return <AppShellInner>{children}</AppShellInner>;
}

function AppShellInner({ children }) {
  const pathname = usePathname();
  const router = useRouter();
  const { user, authReady, activeClientId, logout } = useAuth();
  const currentNav = getNavItemByPath(pathname);

  useEffect(() => {
    if (typeof document !== 'undefined') {
      document.title = getPageDocumentTitle(pathname);
    }
  }, [pathname]);
  // Always start expanded so SSR and the first client render match;
  // the saved preference is applied in an effect after hydration.
  const [collapsed, setCollapsedState] = useState(false);

  useEffect(() => {
    let active = true;
    try {
      if (window.localStorage.getItem('sh_sidebar_collapsed') === '1') {
        queueMicrotask(() => {
          if (active) setCollapsedState(true);
        });
      }
    } catch {
      // ignore storage error
    }
    return () => {
      active = false;
    };
  }, []);

  const setCollapsed = (updater) => {
    setCollapsedState((prev) => {
      const next = typeof updater === 'function' ? updater(prev) : updater;
      if (typeof window !== 'undefined') {
        try {
          window.localStorage.setItem('sh_sidebar_collapsed', next ? '1' : '0');
        } catch {
      // ignore storage error
    }
      }
      return next;
    });
  };
  const [whatsNewOpen, setWhatsNewOpen] = useState(false);
  const [releases, setReleases] = useState([]);
  const [unseenIds, setUnseenIds] = useState([]);
  const [releaseSearch, setReleaseSearch] = useState('');
  const [releaseModuleFilter, setReleaseModuleFilter] = useState('all');
  const [deniedToast, setDeniedToast] = useState(false);
  const landingHref = useRootPlatformUrl('/');

  const showDeniedToast = () => {
    setDeniedToast(true);
    setTimeout(() => setDeniedToast(false), 3000);
  };

  const isProtectedRoute = !PUBLIC_ROUTES.has(pathname) && !pathname.startsWith('/shop/');
  const isSuperAdminOnlyRoute = pathname === '/super-admin' || pathname === '/database-design';
  const isRoleBlocked = Boolean(user && isSuperAdminOnlyRoute && user.role !== 'super_admin');

  useEffect(() => {
    if (!authReady || !isProtectedRoute) return;
    if (!user) {
      const shopSlug = getCurrentShopSlug();
      const loginPath = shopSlug ? `/shop/${shopSlug}` : isSuperAdminOnlyRoute ? '/admin/login' : '/login';
      const safeReturnTo =
        pathname && pathname.startsWith('/') && !pathname.startsWith('//') && pathname !== loginPath
          ? `?returnTo=${encodeURIComponent(pathname)}`
          : '';
      router.replace(`${loginPath}${safeReturnTo}`);
    }
  }, [authReady, isProtectedRoute, isSuperAdminOnlyRoute, pathname, user, router]);

  useEffect(() => {
    if (!authReady || !user || !getAccessToken()) return;
    if (user.role === 'super_admin') return;
    const scopeKey = `${user.role}:${user.id}`;
    if (unseenCheckedScopes.has(scopeKey)) return;
    unseenCheckedScopes.add(scopeKey);
    apiRequest('/releases/unseen', { auth: true })
      .then((res) => {
        const unseen = res.data || [];
        if (unseen.length > 0) {
          setReleases(unseen);
          setUnseenIds(unseen.map((r) => r.id));
          setWhatsNewOpen(true);
        }
      })
      .catch(() => {
        unseenCheckedScopes.delete(scopeKey);
      });
  }, [authReady, user]);

  const openReleaseHistory = async () => {
    setWhatsNewOpen(true);
    if (!user) return;
    try {
      const res = await apiRequest('/releases', { auth: true });
      setReleases(res.data || []);
    } catch {
      // keep existing
    }
  };

  const closeWhatsNew = async () => {
    setWhatsNewOpen(false);
    if (user && unseenIds.length > 0) {
      await Promise.all(
        unseenIds.map((id) =>
          apiRequest(`/releases/${id}/seen`, { method: 'POST', auth: true }).catch(() => {})
        )
      );
      setUnseenIds([]);
    }
  };

  const routeDenied = Boolean(user) && isProtectedRoute && !canAccessRoute(user, pathname);

  useEffect(() => {
    if (!routeDenied) return;
    let active = true;
    queueMicrotask(() => {
      if (active) showDeniedToast();
    });
    return () => {
      active = false;
    };
  }, [routeDenied, pathname]);
  
  const preloadedChunksRef = React.useRef(new Set());
  const getRouteEndpoints = React.useCallback(
    (route) => {
      if (!user) return [];
      const isSuper = user.role === 'super_admin';
      const hasClientScope =
        !isSuper ||
        Boolean(activeClientId) ||
        (typeof window !== 'undefined' && Boolean(window.sessionStorage?.getItem('sh_active_client_id')));

      const list = [];
      if (route === '/dashboard') {
        list.push({ path: '/foundation/blueprint', opts: { auth: false } });
        list.push({ path: '/auth/sessions', opts: { auth: true } });
        if (isSuper) {
          list.push({ path: '/admin/dashboard', opts: { auth: true } });
        } else if (hasPermission(user, PERMISSIONS.REPORTS_VIEW)) {
          list.push({ path: '/reports/overview', opts: { auth: true } });
        }
        return list;
      }
      if (route === '/super-admin' && isSuper) {
        list.push({ path: '/admin/clients', opts: { auth: true, clientId: false } });
        list.push({ path: '/admin/releases', opts: { auth: true } });
        return list;
      }
      if (route === '/whatsapp') {
        const waOpts = isSuper ? { auth: true, clientId: false } : { auth: true };
        list.push({ path: '/whatsapp/accounts', opts: waOpts });
        list.push({ path: '/whatsapp/messages?limit=100', opts: waOpts });
        if (user.role === 'client_admin') {
          list.push({ path: '/users', opts: { auth: true } });
        }
        return list;
      }
      if (route === '/reports') {
        if (isSuper) {
          list.push({ path: '/admin/reports', opts: { auth: true } });
          list.push({ path: '/admin/error-logs?page=1&limit=25', opts: { auth: true } });
        } else if (hasClientScope && hasPermission(user, PERMISSIONS.REPORTS_VIEW)) {
          list.push({ path: '/reports/overview', opts: { auth: true } });
          list.push({ path: '/reports/delivery-logs', opts: { auth: true } });
        }
        return list;
      }
      if (route === '/settings') {
        list.push({
          path: '/message-templates?includeInactive=true',
          opts: isSuper ? { auth: true, clientId: false } : { auth: true },
        });
        if (!isSuper && hasClientScope) {
          list.push({ path: '/config/fields', opts: { auth: true } });
          list.push({ path: '/contacts', opts: { auth: true } });
        }
        return list;
      }

      if (!hasClientScope) return list;

      if (route === '/contacts') {
        list.push({ path: '/contacts?page=1&limit=20&paginated=1', opts: { auth: true } });
        list.push({ path: '/contacts', opts: { auth: true } });
        list.push({ path: '/contact-groups', opts: { auth: true } });
        list.push({ path: '/config/fields', opts: { auth: true } });
      } else if (route === '/dynamic-fields') {
        list.push({ path: '/config/fields', opts: { auth: true } });
      } else if (route === '/users') {
        list.push({ path: '/users', opts: { auth: true } });
      } else if (route === '/campaigns') {
        list.push({ path: '/campaigns', opts: { auth: true } });
        list.push({ path: '/message-templates', opts: { auth: true } });
        list.push({ path: '/contact-groups', opts: { auth: true } });
        list.push({ path: '/contacts', opts: { auth: true } });
        list.push({
          path: '/whatsapp/accounts',
          opts: isSuper ? { auth: true, clientId: false } : { auth: true },
        });
      } else if (route === '/template-studio') {
        list.push({ path: '/pdf/templates', opts: { auth: true } });
        list.push({ path: '/config/fields', opts: { auth: true } });
        list.push({ path: '/contact-groups', opts: { auth: true } });
        list.push({
          path: '/whatsapp/accounts',
          opts: isSuper ? { auth: true, clientId: false } : { auth: true },
        });
      }
      return list;
    },
    [user, activeClientId]
  );

  const preloadRouteData = React.useCallback(
    (route) => {
      const endpoints = getRouteEndpoints(route);
      for (const { path, opts } of endpoints) {
        prefetchGet(path, opts);
      }
    },
    [getRouteEndpoints]
  );

  const preloadRouteChunk = React.useCallback((route) => {
    const loaders = {
      '/template-studio': () => import('../app/(app)/template-studio/page.client'),
      '/whatsapp': () => import('../app/(app)/whatsapp/page.client'),
      '/campaigns': () => import('../app/(app)/campaigns/page.client'),
    };
    const loader = loaders[route];
    if (!loader || preloadedChunksRef.current.has(route)) return;
    preloadedChunksRef.current.add(route);
    loader().catch(() => {
      preloadedChunksRef.current.delete(route);
    });
  }, []);

  const handleNavHover = React.useCallback(
    (route) => {
      preloadRouteChunk(route);
      preloadRouteData(route);
    },
    [preloadRouteChunk, preloadRouteData]
  );

  const isSuperAdmin = user?.role === 'super_admin';

  const getSidebarLabel = React.useCallback(
    (sidebarKey, fallbackLabel) => {
      if (!user || isSuperAdmin || !sidebarKey) return fallbackLabel;
      const custom = user.sidebarLabels?.[sidebarKey];
      return typeof custom === 'string' && custom.trim() ? custom.trim() : fallbackLabel;
    },
    [user, isSuperAdmin]
  );

  useEffect(() => {
    if (!authReady || !user || !getAccessToken()) return undefined;
    let cancelled = false;
    const allowedRoutes = isSuperAdmin
      ? ['/dashboard', '/super-admin', '/contacts', '/dynamic-fields', '/whatsapp', '/campaigns', '/template-studio', '/reports', '/settings']
      : ['/dashboard', ...NAV_ITEMS.filter((item) => canAccessNavItem(user, item)).map((item) => item.key)];

    const runPrefetch = async () => {
      for (const route of allowedRoutes) {
        if (cancelled) return;
        if (route !== pathname) {
          router.prefetch(route);
          preloadRouteChunk(route);
        }
      }

      // Deduplicate all endpoints across allowed routes and warm the cache in small batches
      // so traversing pages after entering the site is instant.
      const seen = new Set();
      const tasks = [];
      for (const route of allowedRoutes) {
        for (const item of getRouteEndpoints(route)) {
          const key = `${item.opts?.clientId === false ? 'p' : 'c'}:${item.path}`;
          if (!seen.has(key)) {
            seen.add(key);
            tasks.push(item);
          }
        }
      }

      const BATCH_SIZE = 3;
      for (let i = 0; i < tasks.length; i += BATCH_SIZE) {
        if (cancelled) return;
        if (typeof document !== 'undefined' && document.visibilityState === 'hidden') {
          break;
        }
        const batch = tasks.slice(i, i + BATCH_SIZE);
        await Promise.allSettled(batch.map(({ path, opts }) => prefetchGet(path, opts)));
        if (i + BATCH_SIZE < tasks.length && !cancelled) {
          await new Promise((r) => setTimeout(r, 80));
        }
      }
    };

    let idleId = null;
    let timer = null;
    if (typeof window !== 'undefined' && typeof window.requestIdleCallback === 'function') {
      idleId = window.requestIdleCallback(() => {
        runPrefetch();
      }, { timeout: 1200 });
    } else {
      timer = setTimeout(() => {
        runPrefetch();
      }, 250);
    }

    return () => {
      cancelled = true;
      if (idleId !== null && typeof window !== 'undefined' && typeof window.cancelIdleCallback === 'function') {
        window.cancelIdleCallback(idleId);
      }
      if (timer !== null) {
        clearTimeout(timer);
      }
    };
  }, [authReady, user, isSuperAdmin, activeClientId, pathname, router, preloadRouteChunk, getRouteEndpoints]);

  const handleMenuClick = ({ key, domEvent }) => {
    if (domEvent && (domEvent.metaKey || domEvent.ctrlKey || domEvent.shiftKey || domEvent.altKey)) {
      return;
    }
    if (!key.startsWith('/') || key === pathname) return;
    const item = NAV_ITEMS.find((n) => n.key === key);
    if (item && user && !canAccessNavItem(user, item)) {
      showDeniedToast();
      return;
    }
    domEvent?.preventDefault?.();
    router.push(key);
  };

  // Sidebar:
  // - Super Admin sees strictly platform-owner screens: Overview, Clients & Releases, Custom Fields, WhatsApp, Reports, Settings.
  // - Client Admin & Staff see workspace modules filtered by enabledModules and permissions.
  const navChildrenFor = (groupKey) =>
    NAV_ITEMS.filter((item) => {
      if (item.group !== groupKey) return false;
      if (item.sidebarKey && !isSidebarItemEnabled(user, item.sidebarKey)) return false;
      const moduleOk = item.module
        ? hasModule(user, item.module)
        : item.moduleAny?.length
          ? item.moduleAny.some((m) => hasModule(user, m))
          : true; // no module gate (e.g. /settings) — permission check still applies via canAccessNavItem
      return moduleOk;
    }).map((item) => {
      const allowed = canAccessNavItem(user, item);
      const displayLabel = getSidebarLabel(item.sidebarKey, item.label);
      return {
        key: item.key,
        icon: allowed ? (
          <Link
            href={item.key}
            aria-label={displayLabel}
            onMouseEnter={() => handleNavHover(item.key)}
            style={{ display: 'inline-flex', alignItems: 'center', color: 'inherit' }}
          >
            {NAV_ICONS[item.key]}
          </Link>
        ) : (
          NAV_ICONS[item.key]
        ),
        label: (
          <span style={{ opacity: allowed ? 1 : 0.45, display: 'inline-flex', alignItems: 'center', gap: 6 }}>
            {allowed ? (
              <Link
                href={item.key}
                onMouseEnter={() => handleNavHover(item.key)}
                onFocus={() => handleNavHover(item.key)}
              >
                {displayLabel}
              </Link>
            ) : (
              <span>{displayLabel}</span>
            )}
            {!allowed && <LockOutlined style={{ fontSize: 11, color: 'var(--neu-muted)' }} />}
          </span>
        ),
      };
    });

  const menuItems = isSuperAdmin
    ? [
        {
          key: '/dashboard',
          icon: <DashboardOutlined style={{ color: '#7B68EE' }} />,
          label: <Link href="/dashboard">Overview</Link>,
        },
        {
          type: 'group',
          key: 'group-platform',
          label: collapsed ? '' : 'Platform',
          children: [
            {
              key: '/super-admin',
              icon: <CrownOutlined style={{ color: '#D97706' }} />,
              label: (
                <Link
                  href="/super-admin"
                  onMouseEnter={() => handleNavHover('/super-admin')}
                  onFocus={() => handleNavHover('/super-admin')}
                >
                  Clients &amp; Releases
                </Link>
              ),
            },
            {
              key: '/contacts',
              icon: NAV_ICONS['/contacts'],
              label: (
                <Link
                  href="/contacts"
                  onMouseEnter={() => handleNavHover('/contacts')}
                  onFocus={() => handleNavHover('/contacts')}
                >
                  Contacts &amp; Groups
                </Link>
              ),
            },
            {
              key: '/dynamic-fields',
              icon: NAV_ICONS['/dynamic-fields'],
              label: (
                <Link
                  href="/dynamic-fields"
                  onMouseEnter={() => handleNavHover('/dynamic-fields')}
                  onFocus={() => handleNavHover('/dynamic-fields')}
                >
                  Custom Fields
                </Link>
              ),
            },
            {
              key: '/whatsapp',
              icon: NAV_ICONS['/whatsapp'],
              label: (
                <Link
                  href="/whatsapp"
                  onMouseEnter={() => handleNavHover('/whatsapp')}
                  onFocus={() => handleNavHover('/whatsapp')}
                >
                  WhatsApp
                </Link>
              ),
            },
            {
              key: '/campaigns',
              icon: NAV_ICONS['/campaigns'],
              label: (
                <Link
                  href="/campaigns"
                  onMouseEnter={() => handleNavHover('/campaigns')}
                  onFocus={() => handleNavHover('/campaigns')}
                >
                  Message Campaigns
                </Link>
              ),
            },
            {
              key: '/template-studio',
              icon: NAV_ICONS['/template-studio'],
              label: (
                <Link
                  href="/template-studio"
                  onMouseEnter={() => handleNavHover('/template-studio')}
                  onFocus={() => handleNavHover('/template-studio')}
                >
                  Template Studio
                </Link>
              ),
            },
            {
              key: '/reports',
              icon: NAV_ICONS['/reports'],
              label: (
                <Link
                  href="/reports"
                  onMouseEnter={() => handleNavHover('/reports')}
                  onFocus={() => handleNavHover('/reports')}
                >
                  Reports
                </Link>
              ),
            },
            {
              key: '/settings',
              icon: NAV_ICONS['/settings'],
              label: <Link href="/settings">Settings</Link>,
            },
          ],
        },
      ]
    : [
        ...(isSidebarItemEnabled(user, 'dashboard')
          ? [
              (() => {
                const dashAllowed = !user || canAccessRoute(user, '/dashboard');
                const dashLabel = getSidebarLabel('dashboard', 'Overview');
                return {
                  key: '/dashboard',
                  icon: dashAllowed ? (
                    <Link
                      href="/dashboard"
                      aria-label={dashLabel}
                      style={{ display: 'inline-flex', alignItems: 'center', color: 'inherit' }}
                    >
                      <DashboardOutlined style={{ color: '#7B68EE' }} />
                    </Link>
                  ) : (
                    <DashboardOutlined style={{ color: '#7B68EE' }} />
                  ),
                  label: (
                    <span style={{ opacity: dashAllowed ? 1 : 0.45, display: 'inline-flex', alignItems: 'center', gap: 6 }}>
                      {dashAllowed ? <Link href="/dashboard">{dashLabel}</Link> : <span>{dashLabel}</span>}
                      {!dashAllowed && <LockOutlined style={{ fontSize: 11, color: 'var(--neu-muted)' }} />}
                    </span>
                  ),
                };
              })(),
            ]
          : []),
        ...NAV_GROUPS.map((g) => {
          const children = navChildrenFor(g.key);
          return children.length > 0
            ? { type: 'group', key: `group-${g.key}`, label: collapsed ? '' : g.label, children }
            : null;
        }).filter(Boolean),
      ];

  const handleLogout = async () => {
    const isSuper = user?.role === 'super_admin';
    const shopSlug = getCurrentShopSlug();
    await logout();
    const target = isSuper ? '/admin/login' : shopSlug ? `/shop/${shopSlug}` : '/login';
    if (typeof window !== 'undefined') {
      window.location.replace(target);
    } else {
      router.replace(target);
    }
  };

 if (isProtectedRoute && (!authReady || !user)) {
    return <div className="neu-shell" style={{ minHeight: '100vh' }} />;
  }

  return (
    <InShellContext.Provider value={true}>
      <PageToolbarProvider>
      <Layout className="neu-shell" style={{ height: '100dvh' }}>
      <Sider
        className="neu-sider"
        width={256}
        collapsedWidth={72}
        theme="light"
        collapsible
        collapsed={collapsed}
        trigger={null}
        breakpoint="lg"
        onBreakpoint={(broken) => {
          setCollapsed(broken);
        }}
      >
        <div
          style={{
            padding: collapsed ? '16px 10px' : '16px 18px',
            display: 'flex',
            alignItems: 'center',
            gap: 12,
            borderBottom: '1px solid rgba(208, 208, 208, 0.5)',
          }}
        >
          <span className="chip chip--sm" aria-hidden="true">
            <FilePdfOutlined />
          </span>
          {!collapsed && (
            <div style={{ minWidth: 0, whiteSpace: 'nowrap', overflow: 'hidden' }}>
              <Text strong style={{ color: 'var(--neu-heading)', fontSize: 15, display: 'block', lineHeight: 1.2, whiteSpace: 'nowrap' }}>
                Social Hub
              </Text>
              <Text style={{ color: 'var(--neu-muted)', fontSize: 11.5, whiteSpace: 'nowrap' }}>
                WhatsApp &amp; PDF Studio
              </Text>
            </div>
          )}
        </div>

        <div style={{ flex: 1, overflowY: 'auto' }}>
          <Menu
            theme="light"
            mode="inline"
            selectedKeys={[pathname === '/' ? '/dashboard' : pathname]}
            onClick={handleMenuClick}
            items={menuItems}
            style={{ marginTop: 8, paddingBottom: 16 }}
          />
        </div>

        {!collapsed && user?.role === 'super_admin' && (
          <div
            style={{
              padding: '12px 16px',
              borderTop: '1px solid rgba(208, 208, 208, 0.5)',
              display: 'flex',
              justifyContent: 'space-between',
              alignItems: 'center',
              gap: 8,
            }}
          >
            <Link href="/database-design" style={{ fontSize: 12, color: 'var(--neu-muted)', display: 'inline-flex', alignItems: 'center', gap: 5 }}>
              <DatabaseOutlined style={{ color: '#6366F1' }} /> DB Schema
            </Link>
            <a
              href={SWAGGER_URL}
              target="_blank"
              rel="noreferrer"
              style={{ fontSize: 12, color: 'var(--neu-muted)', display: 'inline-flex', alignItems: 'center', gap: 5 }}
            >
              <ApiOutlined style={{ color: '#0D9488' }} /> API Docs
            </a>
          </div>
        )}
      </Sider>

      <Layout className="neu-main-layout">
        <Header
          className="neu-header"
          style={{
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'space-between',
            gap: 10,
          }}
        >
          <Space size={8} style={{ minWidth: 0, flexShrink: 1 }}>
            <AppButton
              size="middle"
              aria-label={collapsed ? 'Expand navigation sidebar' : 'Collapse navigation sidebar'}
              icon={collapsed ? <MenuUnfoldOutlined style={{ color: '#4F46E5' }} /> : <MenuFoldOutlined style={{ color: '#4F46E5' }} />}
              onClick={() => setCollapsed((prev) => !prev)}
            />
            {currentNav && (
              <div style={{ display: 'inline-flex', alignItems: 'center', gap: 6, minWidth: 0 }}>
                <Text
                  strong
                  ellipsis
                  style={{ fontSize: 15, color: 'var(--neu-heading)', maxWidth: 180, lineHeight: 1.2 }}
                >
                  {getSidebarLabel(currentNav.sidebarKey, currentNav.label)}
                </Text>
                {currentNav.description && (
                  <Tooltip title={currentNav.description}>
                    <span
                      tabIndex={0}
                      aria-label={`${currentNav.label} info`}
                      style={{
                        display: 'inline-flex',
                        alignItems: 'center',
                        justifyContent: 'center',
                        width: 16,
                        height: 16,
                        borderRadius: '50%',
                        fontSize: 11,
                        color: 'var(--neu-muted)',
                        border: '1px solid rgba(87, 87, 98, 0.35)',
                        cursor: 'help',
                        flexShrink: 0,
                      }}
                    >
                      ?
                    </span>
                  </Tooltip>
                )}
              </div>
            )}
            {user?.role === 'super_admin' && (
              <StatusTag color="purple" value="Super Admin" label="Super Admin" />
            )}
            {user && user.role !== 'super_admin' && (
              <StatusTag color="blue" value={user.clientName || user.clientCode} label={user.clientName || user.clientCode} />
            )}
            <SocketStatusChip />
          </Space>

          <Space size={8} wrap style={{ justifyContent: 'flex-end', maxWidth: '100%' }}>
            <div id="sh-topbar-actions" style={{ display: 'inline-flex', alignItems: 'center', gap: 8 }} />
            <PageActionsSlot />
            <AppButton icon={<HomeOutlined style={{ color: '#2563EB' }} />} onClick={() => router.push(landingHref)}>
              Landing
            </AppButton>
            <Badge dot={unseenIds.length > 0} offset={[-4, 4]}>
              <AppButton
                aria-label="Open What's New release notes"
                icon={<BellOutlined style={{ color: '#D97706' }} />}
                onClick={openReleaseHistory}
              >
                Updates
              </AppButton>
            </Badge>

            {user ? (
              <>
                <Space size={8}>
                  <Avatar
                    size={32}
                    style={{
                      background: 'linear-gradient(135deg, var(--neu-accent), var(--neu-accent-end))',
                      fontWeight: 700,
                      fontSize: 13.5,
                    }}
                  >
                    {(user.fullName || 'U').charAt(0).toUpperCase()}
                  </Avatar>
                  <div className="neu-header-user-meta" style={{ display: 'flex', flexDirection: 'column', lineHeight: 1.2 }}>
                    <Text style={{ color: 'var(--neu-heading)', fontWeight: 600, fontSize: 14 }}>
                      {user.fullName}
                    </Text>
                    <Text style={{ color: 'var(--neu-muted)', fontSize: 11 }}>
                      {user.role === 'super_admin'
                        ? 'Super Admin'
                        : user.role === 'client_admin'
                        ? 'Client Admin'
                        : 'Staff'}
                    </Text>
                  </div>
                </Space>
                <AppButton icon={<LogoutOutlined style={{ color: '#E11D48' }} />} onClick={handleLogout}>
                  Sign Out
                </AppButton>
              </>
            ) : authReady ? (
              <AppButton type="primary" icon={<LoginOutlined />} onClick={() => router.push('/login')}>
                Sign In
              </AppButton>
            ) : (
              <div style={{ height: 34, width: 96 }} aria-hidden="true" />
            )}
          </Space>
        </Header>

        <Content
          className="neu-content"
          style={{ padding: '14px 20px 18px', maxWidth: 1440, width: '100%', minWidth: 0, margin: '0 auto' }}
        >
          <div className="neu-fade-up" style={{ flex: '1 1 auto', minHeight: 0, display: 'flex', flexDirection: 'column' }}>
          {isRoleBlocked ? (
            <div className="neu-card" style={{ padding: '48px 24px', textAlign: 'center' }}>
              <LockOutlined style={{ fontSize: 40, color: 'var(--neu-muted)' }} />
              <div style={{ fontSize: 18, fontWeight: 600, marginTop: 14 }}>Access Denied (Super Admin Only)</div>
              <div style={{ color: 'var(--neu-muted)', marginTop: 6, marginBottom: 18, fontSize: 13.5 }}>
                This platform administration page is restricted to Super Admin accounts.
              </div>
              <AppButton type="primary" onClick={() => router.replace('/dashboard')}>
                Back to Dashboard
              </AppButton>
            </div>
          ) : routeDenied ? (
            <div className="neu-card" style={{ padding: '48px 24px', textAlign: 'center' }}>
              <LockOutlined style={{ fontSize: 40, color: 'var(--neu-muted)' }} />
              <div style={{ fontSize: 18, fontWeight: 600, marginTop: 14 }}>Access Denied</div>
              <div style={{ color: 'var(--neu-muted)', marginTop: 6, fontSize: 13 }}>
                You do not have permission to access this page.
              </div>
            </div>
          ) : (
            children
          )}
          </div>
        </Content>
      </Layout>

      <FormModal
        open={whatsNewOpen}
        onCancel={closeWhatsNew}
        footer={[
          <AppButton key="close" type="primary" onClick={closeWhatsNew}>
            Got it
          </AppButton>,
        ]}
        title="Product Updates"
        width={620}
      >
        <Space direction="vertical" size={14} style={{ width: '100%' }}>
          {releases.length > 0 && (
            <Space wrap size={8} style={{ width: '100%' }}>
              <AppInput
                allowClear
                size="small"
                prefix={<SearchOutlined />}
                placeholder="Search updates by version, title, or notes..."
                value={releaseSearch}
                onChange={(e) => setReleaseSearch(e.target.value)}
                style={{ width: 280 }}
              />
              <AppSelect
                size="small"
                value={releaseModuleFilter}
                onChange={setReleaseModuleFilter}
                style={{ width: 170 }}
                options={[
                  { label: 'All Modules', value: 'all' },
                  ...Array.from(new Set(releases.map((r) => r.module_key).filter(Boolean))).map((m) => ({
                    label: m.replace(/_/g, ' ').toUpperCase(),
                    value: m,
                  })),
                ]}
              />
            </Space>
          )}
          {(() => {
            const filteredReleases = releases.filter((rel) => {
              const q = releaseSearch.trim().toLowerCase();
              if (q) {
                const hay = `${rel.version || ''} ${rel.title || ''} ${rel.notes_markdown || ''} ${Array.isArray(rel.highlights) ? rel.highlights.join(' ') : ''}`.toLowerCase();
                if (!hay.includes(q)) return false;
              }
              if (releaseModuleFilter !== 'all' && rel.module_key !== releaseModuleFilter) return false;
              return true;
            });
            return filteredReleases.length > 0 ? (
              filteredReleases.map((rel) => (
                <div key={rel.id || rel.version} className="inset">
                  <Space style={{ marginBottom: 6 }}>
                    <StatusTag color="purple" value={`v${rel.version}`} label={`v${rel.version}`} />
                    {rel.module_key && <StatusTag value={rel.module_key} label={rel.module_key} />}
                    <Text type="secondary">{String(rel.release_date || '').slice(0, 10)}</Text>
                  </Space>
                  <Title level={5} style={{ margin: '0 0 6px 0' }}>
                    {rel.title}
                  </Title>
                  <List
                    size="small"
                    dataSource={
                      Array.isArray(rel.highlights) && rel.highlights.length > 0
                        ? rel.highlights
                        : [rel.notes_markdown]
                    }
                    renderItem={(h) => <List.Item style={{ padding: '3px 0', border: 'none' }}>• {h}</List.Item>}
                  />
                </div>
              ))
            ) : (
              <Text type="secondary">
                {releases.length > 0 ? 'No updates match your search.' : 'No product updates published yet.'}
              </Text>
            );
          })()}
        </Space>
      </FormModal>
      {deniedToast && (
        <div
          role="alert"
          style={{
            position: 'fixed',
            top: 18,
            left: '50%',
            transform: 'translateX(-50%)',
            zIndex: 1000,
            padding: '10px 18px',
            borderRadius: 14,
            background: 'var(--neu-surface, #eef0f4)',
            boxShadow: '6px 6px 14px rgba(163,177,198,0.45), -6px -6px 14px rgba(255,255,255,0.9)',
            display: 'flex',
            alignItems: 'center',
            gap: 8,
            fontSize: 13,
            fontWeight: 500,
          }}
        >
          <LockOutlined style={{ color: '#d97706' }} />
          You do not have permission to access this page.
        </div>
      )}
    </Layout>
    </PageToolbarProvider>
    </InShellContext.Provider>
  );
}