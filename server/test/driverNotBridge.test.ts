import { beforeAll, describe, expect, it } from 'vitest';
import request from 'supertest';
import { app, freshDb, login } from './helpers';

/**
 * The scanner driver and our own fingerprint service are both valid Windows installers, so every check we had
 * passed when one was uploaded in place of the other — and that is exactly what went live. /downloads/mfs100-driver
 * served Corpus360-Fingerprint-Setup.exe, byte for byte, under the name MFS100-Driver.exe. A shop that followed
 * the setup page installed our service twice, never installed a driver, and the scanner stayed dead.
 */

const fakeExe = (fill: number) => {
  const b = Buffer.alloc(200_000, fill);
  b[0] = 0x4d; b[1] = 0x5a;
  b.writeUInt32LE(0x80, 0x3c);
  b.writeUInt32LE(0x00004550, 0x80);
  return b;
};

const BRIDGE = fakeExe(9);
const REAL_DRIVER = fakeExe(11); // a different file, as Mantra's actually is

beforeAll(async () => { await freshDb(); });

describe('the driver download is not our own service wearing its name', () => {
  it('refuses the fingerprint service when it is uploaded as the driver', async () => {
    const admin = await login('admin@ledgerly.in', 'admin123');
    const up = await admin.put('/api/platform/app-downloads/bridge')
      .send({ fileBase64: BRIDGE.toString('base64'), fileName: 'Corpus360-Fingerprint-Setup.exe', version: '1.0.0' });
    expect(up.status, 'the bridge should upload normally').toBe(200);

    const same = await admin.put('/api/platform/app-downloads/driver')
      .send({ fileBase64: BRIDGE.toString('base64'), fileName: 'MFS100-Driver.exe' });
    expect(same.status, 'our own service was accepted as the scanner driver').toBe(400);
    expect(String(same.body.error)).toMatch(/our own fingerprint service/i);
  });

  it('a rename does not get it past the check', async () => {
    const admin = await login('admin@ledgerly.in', 'admin123');
    const r = await admin.put('/api/platform/app-downloads/driver')
      .send({ fileBase64: BRIDGE.toString('base64'), fileName: 'Mantra-MFS100-Driver-v54-Setup.exe', version: '5.4' });
    expect(r.status, 'the same bytes under a convincing name were accepted').toBe(400);
  });

  it('accepts a genuinely different file and serves it', async () => {
    const admin = await login('admin@ledgerly.in', 'admin123');
    const ok = await admin.put('/api/platform/app-downloads/driver')
      .send({ fileBase64: REAL_DRIVER.toString('base64'), fileName: 'MFS100-Driver.exe', version: '5.4' });
    expect(ok.status).toBe(200);

    const apps = (await request(app).get('/api/public/apps')).body;
    expect(apps.driver?.hosted, 'a real driver should be offered as a hosted file').toBe(true);

    const dl = await request(app).get('/downloads/mfs100-driver');
    expect(dl.status).toBe(200);
    expect(Buffer.compare(dl.body, REAL_DRIVER), 'the bytes served were not the driver uploaded').toBe(0);
    expect(Buffer.compare(dl.body, BRIDGE), 'the driver address served the bridge').not.toBe(0);
  });

  it('refuses to serve a driver that is the bridge, even when one is already stored', async () => {
    // The state the live site was in: the wrong file already in the driver slot, from before the check existed.
    const { query } = await import('../src/db');
    const [bridge] = await query<{ file: Buffer; sha256: string }>(
      'SELECT file, sha256 FROM app_downloads WHERE platform = $1', ['bridge'],
    );
    await query(
      'UPDATE app_downloads SET file = $1, sha256 = $2, file_name = $3 WHERE platform = $4',
      [bridge!.file, bridge!.sha256, 'Corpus360-Fingerprint-Setup.exe', 'driver'],
    );

    const apps = (await request(app).get('/api/public/apps')).body;
    expect(apps.driver?.hosted, 'the site still offered our service as the scanner driver').not.toBe(true);

    const dl = await request(app).get('/downloads/mfs100-driver');
    expect(dl.status, 'the driver address handed out our own service').toBe(404);
  });
});
