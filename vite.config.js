import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';
import path from 'node:path';
const devProxyTarget = process.env.VITE_DEV_PROXY_TARGET ?? 'http://localhost:8000';
const ordersProxyTarget = process.env.VITE_ORDERS_PROXY_TARGET ?? devProxyTarget;
export default defineConfig({
    plugins: [react()],
    cacheDir: '.vite',
    optimizeDeps: {
        include: ['chart.js', 'react-chartjs-2']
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
            'lightweight-charts': path.resolve(__dirname, 'src/stubs/lightweight-charts.ts'),
            // Ensure deps from ui-kit resolve to frontend's node_modules
            'clsx': path.resolve(__dirname, 'node_modules/clsx')
        }
    },
    server: {
        port: 5173,
        host: '0.0.0.0',
        proxy: {
            '/auth': {
                target: devProxyTarget,
                changeOrigin: true
            },
            '/api': {
                target: devProxyTarget,
                changeOrigin: true
            },
            '/agents': {
                target: devProxyTarget,
                changeOrigin: true
            },
            '/account': {
                target: devProxyTarget,
                changeOrigin: true
            },
            '/orders/pnl-calendar': {
                target: ordersProxyTarget,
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
            '/strategies': {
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
            '/ai-model-ops': {
                target: devProxyTarget,
                changeOrigin: true
            },
            '/news-service': {
                target: devProxyTarget,
                changeOrigin: true
            },
            '/llm': {
                target: devProxyTarget,
                changeOrigin: true
            },
            '/config': {
                target: devProxyTarget,
                changeOrigin: true
            },
            '/sim': {
                target: devProxyTarget,
                changeOrigin: true
            },
            '/audit': {
                target: devProxyTarget,
                changeOrigin: true
            },
            '/strategy-studio': {
                target: devProxyTarget,
                changeOrigin: true
            },
            '/services': {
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
        }
    }
});
