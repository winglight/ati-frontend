import { act, cleanup, fireEvent, render } from '@testing-library/react';
import { Provider } from 'react-redux';
import { MemoryRouter } from 'react-router-dom';
import ToastCenter from './ToastCenter';
import RouteError from './layout/RouteError';
import { store } from '@store/index';
import { addToast, clearToasts } from '@store/slices/toastSlice';

const assert = (condition: unknown, message: string): void => {
  if (!condition) {
    throw new Error(message);
  }
};

const wait = (duration: number) => new Promise((resolve) => window.setTimeout(resolve, duration));

await (async () => {
  store.dispatch(clearToasts());
  store.dispatch(addToast({ message: 'hover pause check', variant: 'error', duration: 40 }));

  const view = render(
    <Provider store={store}>
      <ToastCenter />
    </Provider>,
  );
  const toast = view.getByText('hover pause check').closest('div[class*="toast"]');
  assert(toast, 'error toast 应渲染');

  fireEvent.mouseEnter(toast as Element);
  await wait(70);
  assert(view.queryByText('hover pause check'), '鼠标停留期间 toast 不应自动关闭');

  fireEvent.mouseLeave(toast as Element);
  await wait(55);
  assert(!view.queryByText('hover pause check'), '鼠标离开后 toast 应恢复自动关闭计时');

  cleanup();
  store.dispatch(clearToasts());
})();

{
  const privateDetail = 'account-12345 internal runtime traceback';
  store.dispatch(addToast({ message: privateDetail, variant: 'error', statusCode: 500 }));
  const view = render(
    <Provider store={store}>
      <MemoryRouter>
        <ToastCenter />
        <RouteError status={500} message={privateDetail} />
      </MemoryRouter>
    </Provider>,
  );
  const links = view.getAllByRole('link');
  assert(links.length === 2, '错误通知和错误页面都应向未绑定云账户的用户提供 GitHub 入口');
  for (const link of links) {
    assert(link.getAttribute('href') === 'https://github.com/winglight/algo-trader/issues/new?template=runtime.yml',
      '应打开运行时问题模板，URL 不应包含运行诊断');
    assert(link.getAttribute('target') === '_blank' && link.getAttribute('rel') === 'noopener noreferrer',
      '应在独立标签页打开 GitHub');
  }
  cleanup();
  store.dispatch(clearToasts());
}

await (async () => {
  store.dispatch(clearToasts());
  store.dispatch(addToast({ message: 'escape dismiss check', variant: 'error', duration: 5_000 }));

  const view = render(
    <Provider store={store}>
      <ToastCenter />
    </Provider>,
  );

  act(() => fireEvent.keyDown(window, { key: 'Escape' }));
  assert(!view.queryByText('escape dismiss check'), 'ESC 应关闭最新的报错提示');

  cleanup();
  store.dispatch(clearToasts());
})();

console.log('ToastCenter interaction tests passed');

await (async () => {
  store.dispatch(clearToasts());
  store.dispatch(addToast({ message: '当前券商不支持该策略', variant: 'error', statusCode: 422 }));
  const view = render(<Provider store={store}><ToastCenter /></Provider>);
  assert(view.queryByText('当前券商不支持该策略'), '业务拒绝应显示原因');
  assert(store.getState().toast.items[0]?.variant === 'warning', 'BUG-611: 业务拒绝必须显示 warning 样式');
  assert(!view.container.querySelector('[class*="actions"]'), '业务拒绝不应显示诊断或提交问题按钮');
  cleanup();
  store.dispatch(clearToasts());
})();
