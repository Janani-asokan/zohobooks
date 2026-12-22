import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

/*
 * What happens when Chrome says the page may not reach this computer.
 *
 * This is the one that stranded a real shop. Chrome remembers a refusal per profile and per site, it never
 * asks a second time, and the memory survives the reader being installed afterwards — so a stored "denied"
 * is not always the truth about the machine in front of you. A page that trusts it blindly shows a red box
 * with no way out. A page that ignores it spends the permission in the background and causes the refusal in
 * the first place. The rule that satisfies both: look, don't touch, until the press is the viewer's own.
 */
type PermState = 'granted' | 'prompt' | 'denied';
let permission: PermState;
let fetched: string[];
let scannerAnswers: boolean;

beforeEach(() => {
  vi.resetModules();
  permission = 'denied';
  fetched = [];
  scannerAnswers = true;
  vi.stubGlobal('navigator', {
    permissions: { query: async () => ({ state: permission, addEventListener() {}, removeEventListener() {} }) },
    userAgent: 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) Chrome/142',
  });
  const body = () => ({ ErrorCode: '0', DeviceReady: true, Bridge: 'corpus360', Identify: true, Make: 'Mantra', Model: 'MFS100', SerialNo: '11317173', DriverInstalled: true });
  const reply = () => ({ ok: true, json: async () => body(), clone: () => ({ json: async () => body() }) });
  vi.stubGlobal('fetch', async (url: string) => {
    fetched.push(String(url));
    if (!scannerAnswers) throw new Error('Failed to fetch');
    return reply();
  });
});
afterEach(() => { vi.unstubAllGlobals(); });

describe('a Chrome that has already refused the scanner', () => {
  it('does not touch the computer on its own — that is what spends the permission', async () => {
    const { probeScanner } = await import('./thumbScanner');
    const r = await probeScanner();
    expect(r.state).toBe('blocked');
    expect(fetched, 'nothing should have been fetched').toEqual([]);
  });

  it('tries for real when the viewer presses the button, and finds the scanner Chrome said it could not', async () => {
    const { probeScanner } = await import('./thumbScanner');
    const r = await probeScanner({ gesture: true });
    expect(fetched.length, 'the press should have caused a real attempt').toBeGreaterThan(0);
    expect(r.state).toBe('ready');
    expect(r.serial).toBe('11317173');
  });

  it('still says blocked when the attempt really is blocked', async () => {
    scannerAnswers = false;
    const { probeScanner } = await import('./thumbScanner');
    const r = await probeScanner({ gesture: true });
    expect(r.state).toBe('blocked');
    // ...and says the thing a shop needs to know: Chrome will not ask a second time.
    expect(r.message).toMatch(/not ask again/i);
  });
});

describe('a Chrome that has not been asked yet', () => {
  it('waits for the press rather than burning the one prompt in the background', async () => {
    permission = 'prompt';
    const { probeScanner } = await import('./thumbScanner');
    expect((await probeScanner()).state).toBe('ask');
    expect(fetched).toEqual([]);
    expect((await probeScanner({ gesture: true })).state).toBe('ready');
  });
});
