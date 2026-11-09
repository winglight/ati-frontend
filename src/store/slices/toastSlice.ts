import { createSlice, PayloadAction } from '@reduxjs/toolkit';

export type ToastVariant = 'success' | 'error' | 'info' | 'warning';

export interface ToastDebugPayload {
  page?: string;
  action?: string;
  expected?: string;
  result?: string;
  request?: string;
  response?: string;
  console?: string;
}

export interface ToastItem {
  id: string;
  message: string;
  variant: ToastVariant;
  createdAt: string;
  duration?: number;
  title?: string;
  statusCode?: number;
  debug?: ToastDebugPayload;
}

interface ToastPayload extends ToastItem {
  preventDuplicates?: boolean;
}

interface ToastState {
  items: ToastItem[];
}

const initialState: ToastState = {
  items: []
};

const DEFAULT_DURATION = 3000;
const DEFAULT_ERROR_DURATION = 30000;

const toastSlice = createSlice({
  name: 'toast',
  initialState,
  reducers: {
    addToast: {
      reducer(state, action: PayloadAction<ToastPayload>) {
        const { preventDuplicates, ...toast } = action.payload;
        if (
          preventDuplicates &&
          state.items.some((item) => item.message === toast.message && item.variant === toast.variant)
        ) {
          return;
        }
        state.items.push(toast);
      },
      prepare(payload: {
        message: string;
        variant?: ToastVariant;
        duration?: number;
        preventDuplicates?: boolean;
        title?: string;
        statusCode?: number;
        debug?: ToastDebugPayload;
      }) {
        const id = `${Date.now()}-${Math.random().toString(16).slice(2)}`;
        const businessRejection = typeof payload.statusCode === 'number'
          && payload.statusCode >= 400 && payload.statusCode < 500;
        const variant = businessRejection ? 'warning' : payload.variant ?? 'info';
        return {
          payload: {
            id,
            message: payload.message,
            variant,
            createdAt: new Date().toISOString(),
            duration: payload.duration ?? (variant === 'error' ? DEFAULT_ERROR_DURATION : DEFAULT_DURATION),
            preventDuplicates: payload.preventDuplicates ?? false,
            title: payload.title,
            statusCode: payload.statusCode,
            debug: payload.debug
          }
        };
      }
    },
    removeToast(state, action: PayloadAction<string>) {
      state.items = state.items.filter((item) => item.id !== action.payload);
    },
    clearToasts(state) {
      state.items = [];
    }
  }
});

export const { addToast, removeToast, clearToasts } = toastSlice.actions;
export default toastSlice.reducer;
