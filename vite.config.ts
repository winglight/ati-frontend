import { defineConfig, loadEnv, type Plugin } from 'vite';
import react from '@vitejs/plugin-react';
import fs from 'node:fs/promises';
import path from 'node:path';

const createFrontendProxy = (devProxyTarget: string) => ({
  '^/options(?:/|$)': {
    target: process.env.OPTIONS_FRONTEND_DEV_URL || 'http://127.0.0.1:5175',
    changeOrigin: true,
    ws: true
  },
  '/options-api': {target: devProxyTarget, changeOrigin: false},
  '/api/automation': {target: devProxyTarget, changeOrigin: false},
  '/api/portfolio': {
    target: devProxyTarget,
    changeOrigin: true,
    rewrite: path => path.slice('/api'.length),
  },
  '^/automation/(?:mcp|catalog|audit)(?:/|$)': {target: devProxyTarget, changeOrigin: false},
  '/.well-known': {target: devProxyTarget, changeOrigin: false},
  '/api/auth/mcp': {target: devProxyTarget, changeOrigin: false},
  '/auth/mcp': {target: devProxyTarget, changeOrigin: false},
  '/auth': {
    target: devProxyTarget,
    changeOrigin: true
  },
  '/api': {
    target: devProxyTarget,
    changeOrigin: true
  },
  '^/(?:ai|agent|copilot)(?:/|$)': {
    target: devProxyTarget,
    changeOrigin: true,
    proxyTimeout: 360000
  },
  '/account': {
    target: devProxyTarget,
    changeOrigin: true
  },
  '/orders': {
    target: devProxyTarget,
    changeOrigin: true
  },
  '/risk': {
    target: devProxyTarget,
    changeOrigin: true
  },
  '^/specs(?:/|$)': {
    target: devProxyTarget,
    changeOrigin: true
  },
  '/system': {
    target: devProxyTarget,
    changeOrigin: true
  },
  '/notifications': {
    target: devProxyTarget,
    changeOrigin: true
  },
  '/market': {
    target: devProxyTarget,
    changeOrigin: true
  },
  '/data': {
    target: devProxyTarget,
    changeOrigin: true
  },
  '/trade_logs': {
    target: devProxyTarget,
    changeOrigin: true
  },
  '/config': {
    target: devProxyTarget,
    changeOrigin: true
  },
  '/audit': {
    target: devProxyTarget,
    changeOrigin: true
  },
  '/services': {
    target: devProxyTarget,
    changeOrigin: true
  },
  '/runtime': {
    target: devProxyTarget,
    changeOrigin: true
  },
  '/screeners': {
    target: devProxyTarget,
    changeOrigin: true
  },
  '^/spec(?:/|$)': {
    target: devProxyTarget,
    changeOrigin: true
  },
  '/ws/events': {
    target: devProxyTarget,
    changeOrigin: true,
    ws: true
  }
});
const spaNavigationRoutes = [
  /^\/audit$/,
  /^\/orders$/,
  /^\/risk-rules$/,
  /^\/screeners\/?$/,
  /^\/strategies\/?$/,
];

function getManualChunk(id: string): string | undefined {
  if (id.includes('/node_modules/')) {
    if (id.includes('/chart.js/') || id.includes('/react-chartjs-2/')) {
      return 'vendor-charts';
    }
    return 'vendor';
  }

  const normalized = id.split(path.sep).join('/');
  if (
    normalized.includes('/src/pages/DashboardPage') ||
    normalized.includes('/src/components/OrderSummaryCard') ||
    normalized.includes('/src/hooks/useOrdersRealtime') ||
    normalized.includes('/src/services/accountRealtime') ||
    normalized.includes('/src/utils/riskRules') ||
    normalized.includes('/src/features/dashboard/utils/') ||
    normalized.includes('/src/features/dashboard/components/AccountSummaryCard') ||
    normalized.includes('/src/features/dashboard/components/DepthPanel') ||
    normalized.includes('/src/features/dashboard/components/NotificationFeed') ||
    normalized.includes('/src/features/dashboard/components/OrdersPanel') ||
    normalized.includes('/src/features/dashboard/components/PositionsPanel') ||
    normalized.includes('/src/features/dashboard/components/RiskRulesPanel') ||
    normalized.includes('/src/features/dashboard/components/ServiceStatusPanel')
  ) {
    return 'dashboard-core';
  }
  if (normalized.includes('/packages/ui-kit/src/')) {
    return 'dashboard-ui';
  }
  // Let Rollup place the shared SPEC modules. A separate forced SPEC chunk
  // can cycle with dashboard-core when the Reports route loads first.
  return undefined;
}

function resolveModulePreloadDependencies(
  _filename: string,
  deps: string[],
  context: { hostType: 'html' | 'js' }
): string[] {
  if (context.hostType !== 'html') {
    return deps;
  }

  return deps.filter((dep) => {
    const filename = path.posix.basename(dep);
    return filename.startsWith('vendor-') && !filename.startsWith('vendor-charts-');
  });
}

function spaNavigationFallback(): Plugin {
  return {
    name: 'algo-trader-spa-navigation-fallback',
    configureServer(server) {
      server.middlewares.use(async (req, res, next) => {
        const method = req.method?.toUpperCase();
        if (method !== 'GET' && method !== 'HEAD') {
          next();
          return;
        }

        const acceptsHtml = String(req.headers.accept ?? '').includes('text/html');
        const url = new URL(req.url ?? '/', 'http://localhost');
        if (!acceptsHtml || !spaNavigationRoutes.some((route) => route.test(url.pathname))) {
          next();
          return;
        }

        const indexPath = path.resolve(server.config.root, 'index.html');
        const html = await fs.readFile(indexPath, 'utf-8');
        const transformed = await server.transformIndexHtml(url.pathname, html);
        res.statusCode = 200;
        res.setHeader('Content-Type', 'text/html');
        res.end(method === 'HEAD' ? undefined : transformed);
      });
    }
  };
}
export default defineConfig(({ mode }) => {
  // Vite does not copy values loaded from .env files into process.env while
  // evaluating its config. Read the frontend-local file explicitly so the
  // proxy target works both on the host and inside the frontend container.
  const frontendEnv = loadEnv(mode, __dirname, 'VITE_DEV_PROXY_TARGET');
  const devProxyTarget =
    process.env.VITE_DEV_PROXY_TARGET?.trim() ||
    frontendEnv.VITE_DEV_PROXY_TARGET?.trim() ||
    'http://localhost:8000';
  const frontendProxy = createFrontendProxy(devProxyTarget);

  return {
    envDir: path.resolve(__dirname, '..'),
    plugins: [spaNavigationFallback(), react()],
    cacheDir: '.vite',
    optimizeDeps: {
      include: ['chart.js', 'react-chartjs-2']
    },
    build: {
      // The local nginx container mounts dist. Existing tabs must retain their
      // hashed lazy chunks while a new entry document is published.
      emptyOutDir: false,
      modulePreload: {
        resolveDependencies: resolveModulePreloadDependencies
      },
      rollupOptions: {
        output: {
          manualChunks: getManualChunk
        }
      }
    },
    resolve: {
      alias: {
        '@i18n': path.resolve(__dirname, 'src/i18n'),
        '@components': path.resolve(__dirname, 'src/components'),
        '@pages': path.resolve(__dirname, 'src/pages'),
        '@router': path.resolve(__dirname, 'src/router'),
        '@store': path.resolve(__dirname, 'src/store'),
        '@styles': path.resolve(__dirname, 'src/styles'),
        '@features': path.resolve(__dirname, 'src/features'),
        '@services': path.resolve(__dirname, 'src/services'),
        '@utils': path.resolve(__dirname, 'src/utils'),
        '@ui-kit': path.resolve(__dirname, 'packages/ui-kit/src'),
        // Ensure deps from ui-kit resolve to frontend's node_modules
        'clsx': path.resolve(__dirname, 'node_modules/clsx')
      }
    },
    server: {
      port: 5173,
      host: '0.0.0.0',
      proxy: frontendProxy
    },
    preview: {
      port: 5173,
      host: '0.0.0.0',
      proxy: frontendProxy
    }
  };
});
