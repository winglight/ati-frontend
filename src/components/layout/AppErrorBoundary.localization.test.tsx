import { renderToString } from 'react-dom/server';
import i18n from '../../i18n/index.js';
import { AppErrorBoundary } from './AppErrorBoundary.js';

const assert = (condition: unknown, message: string): void => {
  if (!condition) {
    throw new Error(message);
  }
};

await i18n.changeLanguage('zh');
const boundary = new AppErrorBoundary({ children: null });
boundary.state = {
  error: new Error('render failed'),
  errorInfo: null,
  copied: false,
};

let refreshCount = 0;
boundary.forceUpdate = () => {
  refreshCount += 1;
};
boundary.componentDidMount();
await i18n.changeLanguage('en');
boundary.componentWillUnmount();

assert(
  refreshCount > 0,
  'The error boundary must refresh when the application language changes'
);

const markup = renderToString(boundary.render());
assert(markup.includes('Retry'), 'The error popup retry button must follow English mode');
assert(markup.includes('Reload page'), 'The error popup reload button must follow English mode');
assert(
  !markup.includes('重试') && !markup.includes('重新加载'),
  'The English error popup must not retain Chinese action labels'
);
