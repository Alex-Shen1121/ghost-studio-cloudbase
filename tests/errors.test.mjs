import test from 'node:test';
import assert from 'node:assert/strict';
import { safeErrorDetails } from '../server/errors.mjs';

test('存储诊断保留无状态码的异常名称，仅输出允许的字段', () => {
  const error = Object.assign(new Error('包含连接串的原始详情'), { name: 'ResponseTimeoutError', requestId: 'A1B2C3', params: { authorization: 'private' } });
  assert.deepEqual(safeErrorDetails(error), { name: 'ResponseTimeoutError', code: null, status: null, requestId: 'A1B2C3' });
  assert.deepEqual(safeErrorDetails({ name: 'invalid value', code: 'https://private', status: '504', requestId: '\nprivate' }), { name: null, code: null, status: null, requestId: null });
});
