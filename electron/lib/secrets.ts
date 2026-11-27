// Small secrets (cloud refresh token, Gemini API key) in userData/<name>.bin,
// encrypted with Windows DPAPI through safeStorage: unreadable from another Windows account / PC,
// never inside the database (so never inside backups).
import { app, safeStorage } from 'electron';
import fs from 'fs';
import path from 'path';

const file = (name: string) => path.join(app.getPath('userData'), `${name}.bin`);

export function writeSecret(name: string, value: unknown): void {
  const json = JSON.stringify(value);
  const enc = safeStorage.isEncryptionAvailable();
  fs.writeFileSync(file(name), Buffer.concat([Buffer.from(enc ? 'E' : 'P'), enc ? safeStorage.encryptString(json) : Buffer.from(json, 'utf8')]));
}

export function readSecret<T>(name: string): T | null {
  try {
    const buf = fs.readFileSync(file(name));
    const body = buf.subarray(1);
    const json = buf[0] === 0x45 ? (safeStorage.isEncryptionAvailable() ? safeStorage.decryptString(body) : null) : body.toString('utf8');
    return json ? (JSON.parse(json) as T) : null;
  } catch {
    return null;
  }
}

export function deleteSecret(name: string): void {
  try {
    fs.unlinkSync(file(name));
  } catch {
    /* not there */
  }
}
