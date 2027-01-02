import { beforeAll, describe, expect, it } from 'vitest';
import request from 'supertest';
import { app, freshDb, login } from './helpers';

// A tiny stand-in for an APK: a zip file that holds AndroidManifest.xml.
const fakeApk = () => Buffer.concat([Buffer.from([0x50, 0x4b, 0x03, 0x04]), Buffer.from('AndroidManifest.xml'), Buffer.alloc(2000, 7)]);

// A stand-in for the installer: the MZ/PE headers our check looks for, padded past the size floor.
const fakeExe = () => {
  const b = Buffer.alloc(200_000, 9);
  b[0] = 0x4d; b[1] = 0x5a;
  b.writeUInt32LE(0x80, 0x3c);
  b.writeUInt32LE(0x00004550, 0x80);
  return b;
};

beforeAll(async () => { await freshDb(); });

describe('apps on the website', () => {
  it('nothing to offer for Android until the super admin adds it; Windows is always there', async () => {
    const r = (await request(app).get('/api/public/apps')).body;
    expect(r).toEqual({ android: { apk: null, playUrl: '' }, driver: null, windows: { url: '/downloads/CorpusLite-Setup.exe' }, bridge: null, scannerPhotos: [] });
    expect((await request(app).get('/downloads/CorpusLite.apk')).status).toBe(404);
  });

  it('the super admin uploads the .apk; visitors download exactly that file', async () => {
    const admin = await login('admin@ledgerly.in', 'admin123');
    const bad = await admin.put('/api/platform/app-downloads/android').send({ fileBase64: Buffer.from('not an app').toString('base64'), fileName: 'x.aab' });
    expect(bad.status).toBe(400);
    const ok = await admin.put('/api/platform/app-downloads/android').send({ fileBase64: fakeApk().toString('base64'), fileName: 'CorpusLite-1.3.2.apk' });
    expect(ok.status, JSON.stringify(ok.body)).toBe(200);
    expect(ok.body.android.apk).toMatchObject({ version: '1.3.2', url: '/downloads/CorpusLite.apk' });
    const dl = await request(app).get('/downloads/CorpusLite.apk').buffer(true).parse((res, cb) => { const c: Buffer[] = []; res.on('data', (d: Buffer) => c.push(d)); res.on('end', () => cb(null, Buffer.concat(c))); });
    expect(dl.status).toBe(200);
    expect(dl.headers['content-type']).toMatch(/android\.package-archive/);
    // The build is still called CorpusLite; what the shopkeeper saves carries the product's name.
    expect(dl.headers['content-disposition']).toMatch(/Corpus360-Lite-1\.3\.2\.apk/);
    expect(dl.headers['content-disposition'], 'the old build name is still what gets saved').not.toMatch(/"CorpusLite-/);
    expect(Buffer.compare(dl.body as Buffer, fakeApk())).toBe(0);
  });

  it('the Play Store link must be a real one; the file stays when only the link changes', async () => {
    const admin = await login('admin@ledgerly.in', 'admin123');
    expect((await admin.put('/api/platform/app-downloads/android').send({ playUrl: 'https://example.com/app' })).status).toBe(400);
    const r = await admin.put('/api/platform/app-downloads/android').send({ playUrl: 'https://play.google.com/store/apps/details?id=in.corpus360.lite' });
    expect(r.body.android.playUrl).toMatch(/in\.corpus360\.lite/);
    expect(r.body.android.apk.version).toBe('1.3.2');
  });

  it('the super admin uploads the fingerprint installer; it must be a real Windows program', async () => {
    const admin = await login('admin@ledgerly.in', 'admin123');
    // Too small, and not an .exe at all.
    expect((await admin.put('/api/platform/app-downloads/bridge').send({ fileBase64: Buffer.from('MZ not really').toString('base64'), fileName: 'Corpus360-Fingerprint-Setup.exe' })).status).toBe(400);
    // Big enough, starts MZ, but has no PE header.
    const notPe = Buffer.concat([Buffer.from([0x4d, 0x5a]), Buffer.alloc(200_000, 3)]);
    expect((await admin.put('/api/platform/app-downloads/bridge').send({ fileBase64: notPe.toString('base64'), fileName: 'Corpus360-Fingerprint-Setup.exe' })).status).toBe(400);
    const ok = await admin.put('/api/platform/app-downloads/bridge').send({ fileBase64: fakeExe().toString('base64'), fileName: 'Corpus360-Fingerprint-Setup-2.0.exe' });
    expect(ok.status, JSON.stringify(ok.body)).toBe(200);
    expect(ok.body.bridge).toMatchObject({ version: '2.0', url: '/downloads/Corpus360-Fingerprint-Setup.exe' });
    const dl = await request(app).get('/downloads/Corpus360-Fingerprint-Setup.exe').buffer(true).parse((res, cb) => { const c: Buffer[] = []; res.on('data', (d: Buffer) => c.push(d)); res.on('end', () => cb(null, Buffer.concat(c))); });
    expect(dl.status).toBe(200);
    expect(dl.headers['content-disposition']).toMatch(/Corpus360-Fingerprint-Setup\.exe/);
    expect(Buffer.compare(dl.body as Buffer, fakeExe())).toBe(0);
    // Removing it takes the download away again, so the setup page stops offering a file that isn’t there.
    const gone = await admin.put('/api/platform/app-downloads/bridge').send({ removeFile: true });
    expect(gone.body.bridge).toBe(null);
    expect((await request(app).get('/downloads/Corpus360-Fingerprint-Setup.exe')).status).toBe(404);
  });

  it('shops can’t change the apps', async () => {
    const owner = await login('owner@shop.com', 'owner123');
    expect((await owner.put('/api/platform/app-downloads/android').send({ playUrl: '' })).status).toBeGreaterThanOrEqual(401);
  });
});

/*
 * The scanner maker's Windows driver. This shipped once with every part in place except a row the table would
 * accept, so the upload failed at the database and the shop was never offered the file. Hence a test that goes
 * all the way from the upload to the bytes a shop downloads.
 */
describe('the scanner driver on the website', () => {
  it('stores the file the super admin uploads and hands it to a shop', async () => {
    const admin = await login('admin@ledgerly.in', 'admin123');
    const up = await admin.put('/api/platform/app-downloads/driver')
      .send({ fileBase64: fakeExe().toString('base64'), fileName: 'MFS100-Driver-9.0.exe', version: '9.0' });
    expect(up.status).toBe(200);
    expect(up.body.driver).toMatchObject({ url: '/downloads/mfs100-driver', hosted: true, fileName: 'MFS100-Driver-9.0.exe' });

    const dl = await request(app).get('/downloads/mfs100-driver');
    expect(dl.status).toBe(200);
    // Served under a fixed, safe name rather than whatever it was uploaded as.
    expect(dl.headers['content-disposition']).toContain('MFS100-Driver.exe');
    expect(dl.body.length).toBe(200_000);
  });

  it('falls back to the maker\u2019s own page, and refuses a file that is not a program', async () => {
    const admin = await login('admin@ledgerly.in', 'admin123');
    expect((await admin.put('/api/platform/app-downloads/driver')
      .send({ fileBase64: Buffer.alloc(200_000, 4).toString('base64'), fileName: 'notes.exe' })).status).toBe(400);

    const r = await admin.put('/api/platform/app-downloads/driver').send({ removeFile: true, linkUrl: 'https://download.mantratecapp.com/Index/Driver' });
    expect(r.body.driver).toMatchObject({ hosted: false, url: 'https://download.mantratecapp.com/Index/Driver' });
    expect((await request(app).get('/downloads/mfs100-driver')).status).toBe(404);
  });
});

/*
 * The photographs on the home page. These are the one thing here that is served to the whole internet without
 * anybody signing in, so what matters is that only an image can get into that slot.
 */
describe('photos of the scanner on the website', () => {
  // The first bytes of a JPEG, padded past the size floor the upload enforces.
  const fakeJpeg = () => { const b = Buffer.alloc(20_000, 3); b[0] = 0xff; b[1] = 0xd8; b[2] = 0xff; return b; };
  const fakePng = () => { const b = Buffer.alloc(20_000, 3); b.set([0x89, 0x50, 0x4e, 0x47], 0); return b; };

  it('takes a photo, serves it to anyone, and shows it on the public list', async () => {
    const admin = await login('admin@ledgerly.in', 'admin123');
    expect((await request(app).get('/downloads/scanner-photo/1')).status).toBe(404);

    const ok = await admin.put('/api/platform/app-downloads/scanner-photo')
      .send({ slot: 1, fileBase64: fakeJpeg().toString('base64'), fileName: 'mfs100.jpg', caption: 'Mantra MFS100 on the counter' });
    expect(ok.status).toBe(200);
    expect(ok.body.scannerPhotos).toEqual([{ slot: 1, url: '/downloads/scanner-photo/1', caption: 'Mantra MFS100 on the counter', bytes: 20_000, updatedAt: expect.anything() }]);

    // Signed out, which is how the home page asks.
    const pub = await request(app).get('/api/public/apps');
    expect(pub.body.scannerPhotos[0].url).toBe('/downloads/scanner-photo/1');
    const img = await request(app).get('/downloads/scanner-photo/1');
    expect(img.status).toBe(200);
    expect(img.headers['content-type']).toContain('image/jpeg');
    expect(img.body.length).toBe(20_000);

    // A PNG in another slot keeps its own type, and the two do not collide.
    await admin.put('/api/platform/app-downloads/scanner-photo').send({ slot: 2, fileBase64: fakePng().toString('base64'), fileName: 'hand.png' });
    expect((await request(app).get('/downloads/scanner-photo/2')).headers['content-type']).toContain('image/png');
    expect((await request(app).get('/downloads/scanner-photo/1')).headers['content-type']).toContain('image/jpeg');
  });

  it('refuses anything that is not an image, and refuses a slot we do not have', async () => {
    const admin = await login('admin@ledgerly.in', 'admin123');
    // An .exe renamed .jpg is the case that matters: this file is served to the public unauthenticated.
    const exe = await admin.put('/api/platform/app-downloads/scanner-photo')
      .send({ slot: 3, fileBase64: fakeExe().toString('base64'), fileName: 'device.jpg' });
    expect(exe.status).toBe(400);
    expect((await request(app).get('/downloads/scanner-photo/3')).status).toBe(404);

    const tiny = await admin.put('/api/platform/app-downloads/scanner-photo')
      .send({ slot: 3, fileBase64: Buffer.from([0xff, 0xd8, 0xff, 1, 2, 3]).toString('base64'), fileName: 'tiny.jpg' });
    expect(tiny.status).toBe(400);

    expect((await admin.put('/api/platform/app-downloads/scanner-photo').send({ slot: 9, fileBase64: fakeJpeg().toString('base64') })).status).toBe(400);
  });

  it('only a super admin can change them', async () => {
    const owner = await login('owner@shop.com', 'owner123');
    expect((await owner.put('/api/platform/app-downloads/scanner-photo').send({ slot: 1, removeFile: true })).status).toBe(401);
    // ...and the photo is still there.
    expect((await request(app).get('/downloads/scanner-photo/1')).status).toBe(200);
  });

  it('removing one takes it off the website', async () => {
    const admin = await login('admin@ledgerly.in', 'admin123');
    const r = await admin.put('/api/platform/app-downloads/scanner-photo').send({ slot: 1, removeFile: true });
    expect(r.status).toBe(200);
    expect(r.body.scannerPhotos.map((p: { slot: number }) => p.slot)).toEqual([2]);
    expect((await request(app).get('/downloads/scanner-photo/1')).status).toBe(404);
  });
});
