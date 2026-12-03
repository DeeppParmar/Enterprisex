import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { getAccessToken, setAccessToken } from './api.ts';

describe('Web auth token memory store', () => {
  it('stores JWT access token in memory only', () => {
    assert.equal(getAccessToken(), null);
    setAccessToken('tok-123');
    assert.equal(getAccessToken(), 'tok-123');
    setAccessToken(null);
    assert.equal(getAccessToken(), null);
  });
});
