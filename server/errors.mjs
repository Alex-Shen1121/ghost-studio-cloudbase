export class ApiError extends Error {
  constructor(status, code, message) { super(message); this.status = status; this.code = code; }
}

// 不记录原始 message、堆栈或请求对象，避免连接串与签名进入日志。
export function safeErrorDetails(error) {
  const token = value => typeof value === 'string' && /^[A-Za-z0-9_-]{1,80}$/.test(value) ? value : null;
  return { name: token(error?.name), code: token(error?.code), status: Number.isInteger(error?.status) ? error.status : null, requestId: token(error?.requestId) };
}
