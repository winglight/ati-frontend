import assert from 'node:assert/strict';
import { renderToString } from 'react-dom/server';
import ScreenerRow from './ScreenerRow';
import i18n from '@i18n';
await i18n.changeLanguage('en');
const noop = () => {};
const html = renderToString(<ScreenerRow item={{definition:{id:'unknown',name:'Unknown runtime'},runtime:null}}
  onOpen={noop} onOpenLogs={noop} onControl={noop} onWatch={noop} onTrade={noop}/>);
assert(!html.includes('STOPPED'));
assert(!html.includes('>0<'));
assert(!html.includes('>Start<'));
assert(html.includes('—'));
