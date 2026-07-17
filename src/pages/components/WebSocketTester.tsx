import { ChangeEvent, FormEvent, useEffect, useMemo, useRef, useState } from 'react';
import i18n, { useTranslation } from '@i18n';
import styles from './WebSocketTester.module.css';

const l = (english: string, chinese: string) =>
  (i18n.resolvedLanguage ?? i18n.language).toLowerCase().startsWith('en') ? english : chinese;

interface AuthHeaderConfig {
  name: string;
  value: string;
}

interface WebSocketTesterProps {
  authHeader: AuthHeaderConfig | null;
}

interface LogEntry {
  id: string;
  type: 'system' | 'sent' | 'received' | 'error';
  message: string;
  timestamp: Date;
}

const formatTimestamp = (date: Date): string => {
  return new Intl.DateTimeFormat((i18n.resolvedLanguage ?? i18n.language).toLowerCase().startsWith('en') ? 'en-US' : 'zh-CN', {
    hour: '2-digit',
    minute: '2-digit',
    second: '2-digit'
  }).format(date);
};

const generateId = () => Math.random().toString(36).slice(2);

function WebSocketTester({ authHeader }: WebSocketTesterProps) {
  useTranslation();
  const [url, setUrl] = useState('');
  const [protocols, setProtocols] = useState('');
  const [message, setMessage] = useState('');
  const [status, setStatus] = useState<'idle' | 'connecting' | 'open' | 'closed'>('idle');
  const [logs, setLogs] = useState<LogEntry[]>([]);
  const socketRef = useRef<WebSocket | null>(null);

  const authHint = useMemo(() => {
    if (!authHeader || !authHeader.name.trim()) {
      return null;
    }
    if (authHeader.name.toLowerCase() === 'authorization') {
      return l('The browser WebSocket API cannot set custom headers. Pass a token in the URL or through a subprotocol when authentication is required.', '浏览器 WebSocket API 无法直接设置自定义 Header，如需鉴权可在 URL 上附加 token 或通过子协议传递。');
    }
    return l(`The browser WebSocket API does not support custom headers. If the service requires ${authHeader.name}, pass it through a query parameter or subprotocol.`, `浏览器 WebSocket API 不支持自定义 Header，若服务要求 ${authHeader.name}，请考虑通过查询参数或子协议传递。`);
  }, [authHeader]);

  const appendLog = (entry: Omit<LogEntry, 'id'>) => {
    setLogs((prev) => [...prev, { ...entry, id: generateId() }]);
  };

  const handleConnect = (event: FormEvent) => {
    event.preventDefault();
    if (!url) {
      appendLog({ type: 'error', message: l('Enter a WebSocket URL first', '请先填写 WebSocket URL'), timestamp: new Date() });
      return;
    }
    if (socketRef.current && socketRef.current.readyState === WebSocket.OPEN) {
      appendLog({ type: 'system', message: l('The connection is already open.', '连接已建立，无需重复连接。'), timestamp: new Date() });
      return;
    }
    try {
      setStatus('connecting');
      const protocolList = protocols
        .split(',')
        .map((item) => item.trim())
        .filter(Boolean);
      const socket = protocolList.length > 0 ? new WebSocket(url, protocolList) : new WebSocket(url);
      socketRef.current = socket;
      appendLog({ type: 'system', message: l(`Connecting to ${url}`, `开始连接 ${url}`), timestamp: new Date() });
      socket.onopen = () => {
        setStatus('open');
        appendLog({ type: 'system', message: l('WebSocket connection established', 'WebSocket 连接已建立'), timestamp: new Date() });
      };
      socket.onerror = () => {
        appendLog({ type: 'error', message: l('WebSocket connection error', 'WebSocket 连接出现错误'), timestamp: new Date() });
      };
      socket.onclose = (event) => {
        setStatus('closed');
        appendLog({
          type: 'system',
          message: l(`Connection closed (code=${event.code}, reason=${event.reason || 'none'}, wasClean=${event.wasClean})`, `连接已关闭（code=${event.code}, reason=${event.reason || '无'}, wasClean=${event.wasClean}）`),
          timestamp: new Date()
        });
        socketRef.current = null;
      };
      socket.onmessage = (event) => {
        appendLog({ type: 'received', message: event.data ?? '', timestamp: new Date() });
      };
    } catch (error) {
      setStatus('idle');
      const message = error instanceof Error ? error.message : l('Unable to establish a WebSocket connection', '无法建立 WebSocket 连接');
      appendLog({ type: 'error', message, timestamp: new Date() });
    }
  };

  const handleDisconnect = () => {
    const socket = socketRef.current;
    if (!socket) {
      appendLog({ type: 'system', message: l('There is no active connection.', '当前没有正在使用的连接。'), timestamp: new Date() });
      return;
    }
    socket.close();
    socketRef.current = null;
  };

  const handleSend = (event: FormEvent) => {
    event.preventDefault();
    const socket = socketRef.current;
    if (!socket || socket.readyState !== WebSocket.OPEN) {
      appendLog({ type: 'error', message: l('The connection is not open.', '连接尚未建立或已关闭。'), timestamp: new Date() });
      return;
    }
    if (!message) {
      appendLog({ type: 'error', message: l('Enter a message to send.', '请输入要发送的消息。'), timestamp: new Date() });
      return;
    }
    socket.send(message);
    appendLog({ type: 'sent', message, timestamp: new Date() });
    setMessage('');
  };

  const handleClearLogs = () => {
    setLogs([]);
  };

  useEffect(() => {
    return () => {
      if (socketRef.current) {
        socketRef.current.close();
        socketRef.current = null;
      }
    };
  }, []);

  return (
    <section className={styles.section}>
      <div className={styles.sectionHeader}>
        <div>
          <h2 className={styles.sectionTitle}>{l('WebSocket Tester', 'WebSocket 测试')}</h2>
          <p className={styles.sectionDescription}>
            {l('Enter a WebSocket URL to connect, send, and receive messages while validating channels and gateway routing.', '输入 WebSocket 地址并建立连接，可实时发送与接收消息，便于验证推送频道与网关转发配置。')}
          </p>
        </div>
        <div className={styles.statusBadge} data-status={status}>
          {l('Status: ', '状态：')}
          {status === 'idle' ? l('Disconnected', '未连接') : null}
          {status === 'connecting' ? l('Connecting', '连接中') : null}
          {status === 'open' ? l('Connected', '已连接') : null}
          {status === 'closed' ? l('Closed', '已关闭') : null}
        </div>
      </div>

      {authHint ? <div className={styles.hint}>{authHint}</div> : null}

      <form className={styles.form} onSubmit={handleConnect}>
        <label className={styles.field}>
          <span className={styles.fieldLabel}>{l('WebSocket URL', 'WebSocket 地址')}</span>
          <input
            className={styles.input}
            placeholder={l('For example, ws://localhost:8000/ws/market.ticker', '例如 ws://localhost:8000/ws/market.ticker')}
            value={url}
            onChange={(event: ChangeEvent<HTMLInputElement>) => setUrl(event.target.value)}
          />
        </label>
        <label className={styles.field}>
          <span className={styles.fieldLabel}>{l('Subprotocols (optional, comma-separated)', '子协议（可选，使用逗号分隔）')}</span>
          <input
            className={styles.input}
            placeholder={l('For example, bearer,token-123', '例如 bearer,token-123')}
            value={protocols}
            onChange={(event: ChangeEvent<HTMLInputElement>) => setProtocols(event.target.value)}
          />
        </label>
        <div className={styles.connectionActions}>
          <button type="submit" className={styles.primaryButton} disabled={status === 'connecting'}>
            {status === 'open' ? l('Reconnect', '重新连接') : l('Connect', '建立连接')}
          </button>
          <button type="button" className={styles.secondaryButton} onClick={handleDisconnect}>
            {l('Disconnect', '断开连接')}
          </button>
        </div>
      </form>

      <form className={styles.messageForm} onSubmit={handleSend}>
        <label className={styles.field}>
          <span className={styles.fieldLabel}>{l('Message', '发送消息')}</span>
          <textarea
            className={styles.textarea}
            rows={4}
            placeholder={l('Enter a message', '输入要发送的内容')}
            value={message}
            onChange={(event: ChangeEvent<HTMLTextAreaElement>) => setMessage(event.target.value)}
          />
        </label>
        <div className={styles.messageActions}>
          <button type="submit" className={styles.primaryButton} disabled={!message}>
            {l('Send', '发送')}
          </button>
          <button type="button" className={styles.secondaryButton} onClick={handleClearLogs}>
            {l('Clear Logs', '清空日志')}
          </button>
        </div>
      </form>

      <div className={styles.logSection}>
        <div className={styles.logHeader}>{l('Message Log', '消息日志')} ({logs.length})</div>
        <div className={styles.logList}>
          {logs.length === 0 ? <div className={styles.emptyState}>{l('No log entries', '暂无日志')}</div> : null}
          {logs.map((entry) => (
            <div key={entry.id} className={styles.logEntry} data-type={entry.type}>
              <span className={styles.logTimestamp}>{formatTimestamp(entry.timestamp)}</span>
              <span className={styles.logLabel}>
                {entry.type === 'system' ? l('System', '系统') : null}
                {entry.type === 'sent' ? l('Sent', '发送') : null}
                {entry.type === 'received' ? l('Received', '收到') : null}
                {entry.type === 'error' ? l('Error', '错误') : null}
              </span>
              <pre className={styles.logMessage}>{entry.message || l('(empty)', '（空）')}</pre>
            </div>
          ))}
        </div>
      </div>
    </section>
  );
}

export default WebSocketTester;
