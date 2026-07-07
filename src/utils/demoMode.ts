export const DEMO_MODE_READ_ONLY_MESSAGE = 'Demo 模式为只读演示环境，当前操作已被禁用。';

export const buildDemoModeToast = (message = DEMO_MODE_READ_ONLY_MESSAGE) => ({
  message,
  variant: 'warning',
  preventDuplicates: true
} as const);
