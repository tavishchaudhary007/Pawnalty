import assert from 'node:assert/strict'
import {test} from 'node:test'
import {
  ApiError,
  fetchInit,
  fetchLookupTeam,
  fetchSubmitScore,
} from './fetch.ts'

test('ApiError classifies retryable vs non-retryable HTTP and network failures', () => {
  assert.equal(new ApiError(0, 'offline').isRetryable(), true)
  assert.equal(new ApiError(408, 'timeout').isRetryable(), true)
  assert.equal(new ApiError(429, 'rate limited').isRetryable(), true)
  assert.equal(new ApiError(503, 'unavailable').isRetryable(), true)

  assert.equal(new ApiError(400, 'bad request').isRetryable(), false)
  assert.equal(new ApiError(401, 'unauthorized').isRetryable(), false)
  assert.equal(new ApiError(403, 'forbidden').isRetryable(), false)
  assert.equal(new ApiError(409, 'conflict').isRetryable(), false)
})

test('fetch wrappers map network drops, HTTP JSON errors, and non-JSON gateway failures cleanly', async () => {
  const prevFetch = globalThis.fetch

  try {
    globalThis.fetch = (async () => {
      throw new TypeError('Failed to fetch')
    }) as typeof fetch

    await assert.rejects(
      () => fetchSubmitScore('memes', 5, 'tok-12345678'),
      (err: unknown) => {
        assert.ok(err instanceof ApiError)
        assert.equal(err.status, 0)
        assert.equal(err.isRetryable(), true)
        assert.match(err.message, /Network connection/i)
        return true
      },
    )

    globalThis.fetch = (async () =>
      new Response(JSON.stringify({error: 'Too fast', nextChangeAtMs: 12345}), {
        status: 429,
        headers: {'Content-Type': 'application/json'},
      })) as typeof fetch

    await assert.rejects(
      () => fetchInit(),
      (err: unknown) => {
        assert.ok(err instanceof ApiError)
        assert.equal(err.status, 429)
        assert.equal(err.nextChangeAtMs, 12345)
        assert.equal(err.message, 'Too fast')
        return true
      },
    )

    globalThis.fetch = (async () =>
      new Response('Bad Gateway', {status: 502})) as typeof fetch

    await assert.rejects(
      () => fetchInit(),
      (err: unknown) => {
        assert.ok(err instanceof ApiError)
        assert.equal(err.status, 502)
        assert.equal(err.isRetryable(), true)
        return true
      },
    )

    const ac = new AbortController()
    globalThis.fetch = (async (_url, init) => {
      assert.ok(init?.signal)
      ac.abort(new DOMException('Cancelled', 'AbortError'))
      throw new DOMException('Cancelled', 'AbortError')
    }) as typeof fetch

    await assert.rejects(
      () => fetchLookupTeam('memes', ac.signal),
      (err: unknown) =>
        err instanceof DOMException && err.name === 'AbortError',
    )
  } finally {
    globalThis.fetch = prevFetch
  }
})
