/**
 * Apps offered on the website. Windows: the installer built with the server (dist/downloads/CorpusLite-Setup.exe).
 * Android: the APK the super admin uploads (Configuration → App downloads), and/or the Play Store link once the app
 * is live there (the Play Store is preferred: it updates the app by itself).
 */
import crypto from 'node:crypto';
import { query } from '../db';
import { badRequest } from '../http';

export const ANDROID_PATH = '/downloads/CorpusLite.apk';
export const WINDOWS_PATH = '/downloads/CorpusLite-Setup.exe';
/** The fingerprint bridge a shop installs to use a thumb scanner on its Windows PC. */
export const BRIDGE_PATH = '/downloads/Corpus360-Fingerprint-Setup.exe';
/**
 * The scanner maker's own Windows driver. It is not ours to give out, so by default the shop is sent to Mantra
 * for it and the super admin sets that address in Configuration -> App downloads. If Mantra ever agrees to let
 * us hand the file out, the same screen takes the file and this path serves it instead of sending anyone away.
 */
export const DRIVER_PATH = '/downloads/mfs100-driver';
/**
 * Photographs of the scanner itself, for the website.
 *
 * A drawing of a fingerprint reader tells a shopkeeper nothing about what will arrive in the box or what to
 * look for in a shop. These are photographs of the actual device, uploaded in Configuration -> App downloads
 * rather than committed, so the picture can be replaced when the hardware we recommend changes without
 * waiting for a release.
 */
export const SCANNER_PHOTO_PATH = '/downloads/scanner-photo';
export const SCANNER_PHOTO_SLOTS = [1, 2, 3] as const;
const photoKey = (slot: number) => `scanner-photo-${slot}`;
const PLAY_RE = /^https:\/\/play\.google\.com\/store\/apps\/details\?id=[A-Za-z0-9._]+/;

export async function appsInfo() {
  const [a] = await query('SELECT version, file_name, bytes, play_url, updated_at, (file IS NOT NULL) AS has_file FROM app_downloads WHERE platform = $1', ['android']);
  const [b] = await query('SELECT version, file_name, bytes, updated_at, sha256, (file IS NOT NULL) AS has_file FROM app_downloads WHERE platform = $1', ['bridge']);
  const [d] = await query('SELECT version, file_name, bytes, link_url, updated_at, sha256, (file IS NOT NULL) AS has_file FROM app_downloads WHERE platform = $1', ['driver']);
  /**
   * A driver that is byte for byte our own service is not a driver. It was uploaded into the wrong slot once
   * and shops were handed it for a fortnight, so it is checked on the way out as well as on the way in: the
   * shop is sent to Mantra's page instead, which at least works.
   */
  const driverIsReallyTheBridge = !!d?.sha256 && !!b?.sha256 && d.sha256 === b.sha256;
  const driverHasFile = !!d?.has_file && !driverIsReallyTheBridge;
  const photos = await query(
    `SELECT platform, version, bytes, updated_at FROM app_downloads
      WHERE platform = ANY($1) AND file IS NOT NULL ORDER BY platform`,
    [SCANNER_PHOTO_SLOTS.map(photoKey)],
  );
  return {
    android: {
      apk: a?.has_file ? { url: ANDROID_PATH, version: a.version as string, bytes: a.bytes as number, fileName: a.file_name as string, updatedAt: a.updated_at } : null,
      playUrl: (a?.play_url as string) || '',
    },
    windows: { url: WINDOWS_PATH },
    // null until a build has been uploaded, so the setup page offers a download only when there is one.
    bridge: b?.has_file ? { url: BRIDGE_PATH, version: b.version as string, bytes: b.bytes as number, fileName: b.file_name as string, updatedAt: b.updated_at } : null,
    /**
     * Either a file we serve or a page to send the shop to, and null when neither has been set — in which case
     * the setup screen says to ask support rather than showing a button that goes nowhere.
     */
    driver: driverHasFile
      ? { url: DRIVER_PATH, hosted: true, version: (d.version as string) || '', bytes: (d.bytes as number) || 0, fileName: (d.file_name as string) || '', updatedAt: d.updated_at }
      : d?.link_url ? { url: d.link_url as string, hosted: false, version: (d.version as string) || '', bytes: 0, fileName: '', updatedAt: d.updated_at } : null,
    /**
     * Empty until someone uploads one, and the website then draws its illustration instead -- which is the
     * right way round: a stand-in drawing is honest, a stock photograph of somebody else's hardware is not.
     * `caption` is what the photo shows, so the page can label it and a screen reader can read it.
     */
    scannerPhotos: photos.map((r) => ({
      slot: Number(String(r.platform).split('-').pop()),
      url: `${SCANNER_PHOTO_PATH}/${String(r.platform).split('-').pop()}`,
      caption: (r.version as string) || '',
      bytes: r.bytes as number,
      updatedAt: r.updated_at,
    })),
  };
}

/**
 * The super admin uploads the installer CI built (Actions -> Fingerprint bridge -> Artifacts). It is checked
 * for being a Windows program rather than taken on trust: this file is handed to shops to run as
 * administrator, so the one thing that must never happen is serving something that isn't what we built.
 */
export async function setBridge(by: string | null, b: { fileBase64?: string; fileName?: string; version?: string; removeFile?: boolean }) {
  let file: Buffer | null = null;
  if (b.fileBase64) {
    file = Buffer.from(b.fileBase64, 'base64');
    // Every Windows executable starts "MZ" and names itself PE a little further in.
    const pe = file.length > 0x40 ? file.readUInt32LE(0x3c) : 0;
    const looksLikeExe = file.length > 100_000 && file[0] === 0x4d && file[1] === 0x5a
      && pe > 0 && pe + 4 <= file.length && file.readUInt32LE(pe) === 0x00004550;
    if (!looksLikeExe) throw badRequest('That isn’t a Windows installer (.exe). Upload Corpus360-Fingerprint-Setup.exe from the build.');
  }
  const version = (b.version ?? '').trim() || /(\d+\.\d+(?:\.\d+)?)/.exec(b.fileName ?? '')?.[1] || '';
  await query(`INSERT INTO app_downloads (platform, version, file_name, file, bytes, sha256, uploaded_by, updated_at)
      VALUES ('bridge', $1, $2, $3, $4, $5, $6, now())
      ON CONFLICT (platform) DO UPDATE SET
        version = CASE WHEN $3::bytea IS NOT NULL OR $7 THEN $1 ELSE app_downloads.version END,
        file_name = CASE WHEN $3::bytea IS NOT NULL THEN $2 WHEN $7 THEN '' ELSE app_downloads.file_name END,
        file = CASE WHEN $3::bytea IS NOT NULL THEN $3 WHEN $7 THEN NULL ELSE app_downloads.file END,
        bytes = CASE WHEN $3::bytea IS NOT NULL THEN $4 WHEN $7 THEN 0 ELSE app_downloads.bytes END,
        sha256 = CASE WHEN $3::bytea IS NOT NULL THEN $5 WHEN $7 THEN '' ELSE app_downloads.sha256 END,
        uploaded_by = $6, updated_at = now()`,
  [version, b.fileName ?? '', file, file?.length ?? 0, file ? crypto.createHash('sha256').update(file).digest('hex') : '', by, !!b.removeFile]);
  return appsInfo();
}

export async function bridgeFile() {
  const [r] = await query('SELECT file, version, sha256 FROM app_downloads WHERE platform = $1 AND file IS NOT NULL', ['bridge']);
  return r ? { file: r.file as Buffer, version: r.version as string, sha256: r.sha256 as string } : null;
}

/** The super admin sets the Android app: a new APK (base64), its version, and/or the Play Store link. */
export async function setAndroid(by: string | null, b: { fileBase64?: string; fileName?: string; version?: string; playUrl?: string; removeFile?: boolean }) {
  if (b.playUrl && !PLAY_RE.test(b.playUrl)) throw badRequest('Paste the app’s Play Store link (https://play.google.com/store/apps/details?id=…)');
  let file: Buffer | null = null;
  if (b.fileBase64) {
    file = Buffer.from(b.fileBase64, 'base64');
    // An APK is a zip file that holds AndroidManifest.xml.
    if (file.length < 1000 || file.readUInt32LE(0) !== 0x04034b50 || !file.includes(Buffer.from('AndroidManifest.xml'))) throw badRequest('That isn’t an Android app file (.apk). Upload the .apk, not the .aab.');
  }
  const version = (b.version ?? '').trim() || /(\d+\.\d+(?:\.\d+)?)/.exec(b.fileName ?? '')?.[1] || '';
  await query(`INSERT INTO app_downloads (platform, version, file_name, file, bytes, sha256, play_url, uploaded_by, updated_at)
      VALUES ('android', $1, $2, $3, $4, $5, $6, $7, now())
      ON CONFLICT (platform) DO UPDATE SET
        version = CASE WHEN $3::bytea IS NOT NULL OR $8 THEN $1 ELSE app_downloads.version END,
        file_name = CASE WHEN $3::bytea IS NOT NULL THEN $2 WHEN $8 THEN '' ELSE app_downloads.file_name END,
        file = CASE WHEN $3::bytea IS NOT NULL THEN $3 WHEN $8 THEN NULL ELSE app_downloads.file END,
        bytes = CASE WHEN $3::bytea IS NOT NULL THEN $4 WHEN $8 THEN 0 ELSE app_downloads.bytes END,
        sha256 = CASE WHEN $3::bytea IS NOT NULL THEN $5 WHEN $8 THEN '' ELSE app_downloads.sha256 END,
        play_url = COALESCE($9, app_downloads.play_url), uploaded_by = $7, updated_at = now()`,
  [version, b.fileName ?? '', file, file?.length ?? 0, file ? crypto.createHash('sha256').update(file).digest('hex') : '', b.playUrl ?? '', by, !!b.removeFile, b.playUrl ?? null]);
  return appsInfo();
}

export async function androidFile() {
  const [r] = await query('SELECT file, version, sha256 FROM app_downloads WHERE platform = $1 AND file IS NOT NULL', ['android']);
  return r ? { file: r.file as Buffer, version: r.version as string, sha256: r.sha256 as string } : null;
}

/**
 * The scanner driver: either a file to serve, or (the usual case) the maker's own download page to send shops
 * to. A link is checked for being an ordinary https address so a broken or hostile one cannot be saved.
 */
export async function setDriver(by: string | null, b: { fileBase64?: string; fileName?: string; version?: string; linkUrl?: string; removeFile?: boolean }) {
  let file: Buffer | null = null;
  if (b.fileBase64) {
    file = Buffer.from(b.fileBase64, 'base64');
    const pe = file.length > 0x40 ? file.readUInt32LE(0x3c) : 0;
    const looksLikeExe = file[0] === 0x4d && file[1] === 0x5a
      && pe > 0 && pe + 4 <= file.length && file.readUInt32LE(pe) === 0x00004550;
    // Mantra hand their driver out as a zip as often as an installer, and a shop that is sent a zip is told to
    // unzip it and run the setup inside. Both are checked by their first bytes rather than by their name.
    const looksLikeZip = file[0] === 0x50 && file[1] === 0x4b && (file[2] === 3 || file[2] === 5 || file[2] === 7);
    if (file.length < 100_000 || !(looksLikeExe || looksLikeZip)) {
      throw badRequest('That isn’t a Windows installer (.exe) or a driver zip (.zip).');
    }
  }
  if (b.linkUrl && !/^https:\/\/[a-z0-9.-]+\.[a-z]{2,}(\/|$)/i.test(b.linkUrl)) {
    throw badRequest('Paste the full address of the driver page, starting https://');
  }
  /**
   * Our own fingerprint service is a perfectly valid Windows installer, so every check above passes when it is
   * uploaded here by mistake — and that is exactly what happened: the driver slot served
   * Corpus360-Fingerprint-Setup.exe under the name MFS100-Driver.exe, byte for byte. A shop downloading it
   * installed our service a second time, never got the driver, and the scanner stayed dead. The two files are
   * compared by their hash, which is the one thing a rename cannot disguise.
   */
  if (file) {
    const [bridge] = await query('SELECT sha256 FROM app_downloads WHERE platform = $1', ['bridge']);
    if (bridge?.sha256 && bridge.sha256 === crypto.createHash('sha256').update(file).digest('hex')) {
      throw badRequest('That is our own fingerprint service, not the scanner driver. The driver comes from Mantra — upload their file, or paste the address of their download page.');
    }
  }
  const version = (b.version ?? '').trim();
  await query(`INSERT INTO app_downloads (platform, version, file_name, file, bytes, sha256, link_url, uploaded_by, updated_at)
      VALUES ('driver', $1, $2, $3, $4, $5, $6, $7, now())
      ON CONFLICT (platform) DO UPDATE SET
        version = CASE WHEN $3::bytea IS NOT NULL OR $8 THEN $1 ELSE app_downloads.version END,
        file_name = CASE WHEN $3::bytea IS NOT NULL THEN $2 WHEN $8 THEN '' ELSE app_downloads.file_name END,
        file = CASE WHEN $3::bytea IS NOT NULL THEN $3 WHEN $8 THEN NULL ELSE app_downloads.file END,
        bytes = CASE WHEN $3::bytea IS NOT NULL THEN $4 WHEN $8 THEN 0 ELSE app_downloads.bytes END,
        sha256 = CASE WHEN $3::bytea IS NOT NULL THEN $5 WHEN $8 THEN '' ELSE app_downloads.sha256 END,
        link_url = COALESCE($9, app_downloads.link_url), uploaded_by = $7, updated_at = now()`,
  [version, b.fileName ?? '', file, file?.length ?? 0, file ? crypto.createHash('sha256').update(file).digest('hex') : '', b.linkUrl ?? '', by, !!b.removeFile, b.linkUrl ?? null]);
  return appsInfo();
}

export async function driverFile() {
  const [r] = await query('SELECT file, version, sha256, file_name FROM app_downloads WHERE platform = $1 AND file IS NOT NULL', ['driver']);
  if (!r) return null;
  // The same check as appsInfo: the address must not hand out our service dressed as Mantra's driver.
  const [bridge] = await query('SELECT sha256 FROM app_downloads WHERE platform = $1', ['bridge']);
  if (bridge?.sha256 && bridge.sha256 === r.sha256) return null;
  // Whatever it was uploaded as: a zip must arrive named .zip or Windows will not open it.
  const zip = (r.file as Buffer)[0] === 0x50 && (r.file as Buffer)[1] === 0x4b;
  return { file: r.file as Buffer, version: r.version as string, sha256: r.sha256 as string, fileName: zip ? 'MFS100-Driver.zip' : 'MFS100-Driver.exe' };
}

/**
 * A photograph of the scanner, for the website. Checked by its first bytes rather than its name: this is
 * served to everyone who opens the home page, so what goes out has to be an image and nothing else.
 */
export async function setScannerPhoto(by: string | null, b: { slot: number; fileBase64?: string; caption?: string; fileName?: string; removeFile?: boolean }) {
  if (!SCANNER_PHOTO_SLOTS.includes(b.slot as 1 | 2 | 3)) throw badRequest('Pick photo 1, 2 or 3.');
  let file: Buffer | null = null;
  if (b.fileBase64) {
    file = Buffer.from(b.fileBase64, 'base64');
    const jpeg = file[0] === 0xff && file[1] === 0xd8 && file[2] === 0xff;
    const png = file[0] === 0x89 && file[1] === 0x50 && file[2] === 0x4e && file[3] === 0x47;
    const webp = file.length > 12 && file.toString('ascii', 0, 4) === 'RIFF' && file.toString('ascii', 8, 12) === 'WEBP';
    if (!(jpeg || png || webp)) throw badRequest('That isn’t a photo. Upload a JPEG, PNG or WebP.');
    // Big enough to be a real photograph, small enough that the home page is not slowed by it.
    if (file.length < 5_000) throw badRequest('That image is too small to be a photo of the device.');
    if (file.length > 2_500_000) throw badRequest('That photo is over 2.5 MB. Save it smaller, or export it as JPEG.');
  }
  await query(`INSERT INTO app_downloads (platform, version, file_name, file, bytes, sha256, uploaded_by, updated_at)
      VALUES ($1, $2, $3, $4, $5, $6, $7, now())
      ON CONFLICT (platform) DO UPDATE SET
        version = CASE WHEN $8 THEN '' ELSE $2 END,
        file_name = CASE WHEN $4::bytea IS NOT NULL THEN $3 WHEN $8 THEN '' ELSE app_downloads.file_name END,
        file = CASE WHEN $4::bytea IS NOT NULL THEN $4 WHEN $8 THEN NULL ELSE app_downloads.file END,
        bytes = CASE WHEN $4::bytea IS NOT NULL THEN $5 WHEN $8 THEN 0 ELSE app_downloads.bytes END,
        sha256 = CASE WHEN $4::bytea IS NOT NULL THEN $6 WHEN $8 THEN '' ELSE app_downloads.sha256 END,
        uploaded_by = $7, updated_at = now()`,
  [photoKey(b.slot), (b.caption ?? '').slice(0, 120), b.fileName ?? '', file, file?.length ?? 0,
    file ? crypto.createHash('sha256').update(file).digest('hex') : '', by, !!b.removeFile]);
  return appsInfo();
}

/** The bytes of one photo, with the media type worked out from them. */
export async function scannerPhotoFile(slot: number) {
  const [r] = await query('SELECT file, bytes FROM app_downloads WHERE platform = $1 AND file IS NOT NULL', [photoKey(slot)]);
  if (!r) return null;
  const f = r.file as Buffer;
  const type = f[0] === 0xff ? 'image/jpeg' : f[0] === 0x89 ? 'image/png' : 'image/webp';
  return { file: f, type };
}
