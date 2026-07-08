const SESSION_EXPIRED_MESSAGE_PATTERNS = [
  '当前会话已失效',
  '当前会话未认证',
  '登录状态已过期',
  '登录状态失效',
  '登录状态已失效',
  '认证状态已失效',
  '认证已失效',
  '认证已过期',
  '认证信息已过期',
  '缺少登录状态',
  '未找到有效的访问令牌',
  '获取用户信息失败，请重新登录'
];

export const isSessionExpiredError = (payload: {
  status?: number | null;
  message?: string | null;
}): boolean => {
  if (payload.status === 401) {
    return true;
  }
  const message = payload.message?.trim();
  if (!message) {
    return false;
  }
  return SESSION_EXPIRED_MESSAGE_PATTERNS.some((pattern) => message.includes(pattern));
};
