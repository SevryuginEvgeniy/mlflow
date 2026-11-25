/**
 * D7-AW: текст ошибок сервиса в слое API.
 *
 * 422 от FastAPI несёт `detail` списком `{loc, msg}` — в UI он должен быть
 * читаемым (`body.dataset: field required`), а не JSON.stringify. Строковый
 * `detail` (409 расчёта) и структурированный 409 ранжирования не меняются.
 */
import { jest, describe, it, expect, beforeEach, afterEach } from '@jest/globals';

import { listJobs } from './jobsApi';

/** Ответ-ошибка с заданным телом; `text` — на случай не-JSON ветки. */
const failWith = (status: number, body: unknown) => {
  global.fetch = jest.fn(async () => ({
    ok: false,
    status,
    json: async () => body,
    text: async () => JSON.stringify(body),
  })) as unknown as typeof fetch;
};

describe('jobsApi: detail ошибки', () => {
  beforeEach(() => {
    jest.resetAllMocks();
  });

  afterEach(() => {
    jest.restoreAllMocks();
  });

  it('422: массив loc+msg читается строкой, а не JSON', async () => {
    failWith(422, {
      detail: [
        { loc: ['body', 'dataset'], msg: 'field required', type: 'value_error.missing' },
        { loc: ['body', 'samples'], msg: 'ensure this value is greater than 0' },
      ],
    });
    await expect(listJobs()).rejects.toThrow(
      'body.dataset: field required; body.samples: ensure this value is greater than 0',
    );
  });

  it('422: элемент без loc/msg не теряется', async () => {
    failWith(422, { detail: [{ loc: ['body', 'seed'], msg: 'not an integer' }, { code: 'extra' }] });
    await expect(listJobs()).rejects.toThrow('body.seed: not an integer; {"code":"extra"}');
  });

  it('detail-строка не меняется', async () => {
    failWith(409, { detail: 'расчёт уже идёт: job-7' });
    await expect(listJobs()).rejects.toThrow('расчёт уже идёт: job-7');
  });

  it('структурированный 409 ранжирования (без detail) — прежний HTTP-код', async () => {
    failWith(409, { revision: 9, items: [] });
    await expect(listJobs()).rejects.toThrow('HTTP 409');
  });

  it('структурированный detail-объект — прежний JSON.stringify', async () => {
    failWith(409, { detail: { code: 'stale_revision', revision: 9 } });
    await expect(listJobs()).rejects.toThrow('{"code":"stale_revision","revision":9}');
  });
});
