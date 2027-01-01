const XINGCHI_LOGIN_KEY = new RegExp('^octopus/' + 'xingchi-login-' + '([1-9][0-9]*)$');

export async function deleteLegacyXingchiLoginRecords(credentials) {
  if (typeof credentials?.listRecords !== 'function' || typeof credentials?.deleteRecord !== 'function') {
    return { deleted: 0, failed: 1 };
  }

  let records;
  try {
    records = await credentials.listRecords();
    if (!Array.isArray(records)) return { deleted: 0, failed: 1 };
  } catch {
    return { deleted: 0, failed: 1 };
  }

  let deleted = 0;
  let failed = 0;
  for (const record of records) {
    let key;
    try { key = record?.key; } catch { failed++; continue; }
    if (typeof key !== 'string') continue;
    const match = XINGCHI_LOGIN_KEY.exec(key);
    if (!match || !Number.isSafeInteger(Number(match[1]))) continue;
    try {
      await credentials.deleteRecord(key);
      deleted++;
    } catch {
      failed++;
    }
  }
  return { deleted, failed };
}
