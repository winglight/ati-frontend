import i18n from '@i18n';

// Translate at render time, not when a request fails: a saved Redux error must
// also change language when the user switches their preference afterwards.
const messages: Record<string, string> = {
  '实时连接认证暂时无法恢复。自动重试已暂停，请重试恢复会话。': 'Realtime authentication could not be restored. Automatic retries are paused. Retry session to reconnect.',
  '暂时无法恢复会话，请检查网络后重试。': 'We couldn’t restore your session. Check your connection and try again.',
  '认证服务暂时不可用，请重试。': 'The authentication service is temporarily unavailable. Please try again.',
  '登录已结束，请重新登录': 'Your session has ended. Please sign in again.',
  '登录会话已失效，请重新登录': 'Your session has expired. Please sign in again.',
  '登录状态已过期，请重新登录': 'Your session has expired. Please sign in again.',
  '登录失败，请检查账号密码': 'Sign-in failed. Check your username and password.',
  '登录请求已结束，请重试': 'The sign-in request has ended. Please try again.',
  '登录需要 HTTPS 安全连接，请使用已配置的 HTTPS 地址': 'Sign-in requires a secure HTTPS connection. Use the configured HTTPS address.',
  '登录会话需要 HTTPS 安全连接，请使用已配置的 HTTPS 地址': 'Your session requires a secure HTTPS connection. Use the configured HTTPS address.',
  '登录来源校验未通过，请检查访问地址与服务器允许的来源配置': 'The sign-in origin check failed. Check the address and the server’s allowed origins.',
  '登录请求被拒绝（HTTP 403），请检查服务器或反向代理的访问限制': 'Sign-in was denied (HTTP 403). Check server or reverse proxy access restrictions.',
  '登录接口不可用，请检查前后端版本与反向代理路由': 'The sign-in endpoint is unavailable. Check application versions and reverse proxy routing.',
  '会话恢复接口不可用，请检查前后端版本与反向代理路由': 'The session recovery endpoint is unavailable. Check application versions and reverse proxy routing.',
  '登录响应缺少访问令牌': 'The sign-in response is missing an access token.',
  '认证响应缺少访问令牌': 'The authentication response is missing an access token.',
  '登录令牌缺少用户信息': 'The sign-in token is missing user information.',
  '未能在服务器退出会话，请重试': 'Server sign-out failed. Please try again.',
  '本机已退出，但服务器注销尚未完成。请联网后重试退出。': 'Signed out on this device, but server sign-out is incomplete. Reconnect and retry sign-out.',
  '暂时无法确认协议状态，您的会话仍保留。请重试。': 'Unable to confirm the agreement status. Your session is retained. Please try again.',
  '协议确认未完成。请重试，或刷新查看最新版本。': 'Agreement confirmation is incomplete. Retry or refresh to view the latest version.',
  '请先登录': 'Please sign in first.',
  '请先加载当前协议': 'Please load the current agreement first.',
  '协议版本已更新，请重新阅读并勾选同意。': 'The agreement has changed. Read the current version and confirm your acceptance.',
  '保存语言设置失败': 'Unable to save your language preference.',
  '保存语言设置响应缺少用户信息': 'The language preference response is missing user information.'
};
export function localizeAuthError(message: string | null | undefined): string | undefined {
  if (!message) return undefined;
  if (!(i18n.resolvedLanguage ?? i18n.language).toLowerCase().startsWith('en')) return message;
  if (messages[message]) return messages[message];
  return message
    .replace(/登录请求未成功（HTTP (\d+)），请稍后重试/, 'Sign-in was unsuccessful (HTTP $1). Please try again later.')
    .replace(/登录服务暂时不可用（HTTP (\d+)），请稍后重试/, 'The sign-in service is temporarily unavailable (HTTP $1). Please try again later.')
    .replace(/登录服务暂时不可用（HTTP (\d+)），会话未被主动注销，请稍后重试/, 'The sign-in service is temporarily unavailable (HTTP $1). Your session is retained. Please try again later.')
    .replace(/无法恢复登录会话（HTTP (\d+)），请重试或重新登录/, 'Unable to restore your session (HTTP $1). Retry or sign in again.');
}
