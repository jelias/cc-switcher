import { homedir } from "node:os";
import { join } from "node:path";
import { mkdir, chmod } from "node:fs/promises";
import {
  getActiveAccount,
  getActiveConfigPath,
  getKeychainToken,
  setKeychainToken,
  deleteKeychainToken,
} from "./claude.js";

const BACKUP_DIR = join(homedir(), ".claude-switch-backup");
const SEQUENCE_FILE = join(BACKUP_DIR, "sequence.json");

export interface SavedAccount {
  id: string;
  name: string;
  emailAddress: string;
  accountUuid: string;
}

export async function initStore(): Promise<void> {
  await mkdir(BACKUP_DIR, { recursive: true });
  try {
    await chmod(BACKUP_DIR, 0o700);
  } catch (err) {}

  const seq = Bun.file(SEQUENCE_FILE);
  if (!(await seq.exists())) {
    await Bun.write(SEQUENCE_FILE, JSON.stringify([]));
  }
}

export async function getSavedAccounts(): Promise<SavedAccount[]> {
  await initStore();
  try {
    const seq = await Bun.file(SEQUENCE_FILE).json();
    return Array.isArray(seq) ? seq : [];
  } catch (err) {
    return [];
  }
}

export async function saveAccountsList(accounts: SavedAccount[]): Promise<void> {
  await initStore();
  await Bun.write(SEQUENCE_FILE, JSON.stringify(accounts, null, 2));
}

export async function backupCurrentAccount(id: string, name: string): Promise<SavedAccount | null> {
  const account = await getActiveAccount();
  if (!account) return null;

  const configPath = await getActiveConfigPath();
  const token = await getKeychainToken();

  if (!configPath || !token) return null;

  await initStore();

  const accountDir = join(BACKUP_DIR, id);
  await mkdir(accountDir, { recursive: true });
  try {
    await chmod(accountDir, 0o700);
  } catch (err) {}

  const configContent = await Bun.file(configPath).text();
  await Bun.write(join(accountDir, "config.json"), configContent);
  await chmod(join(accountDir, "config.json"), 0o600);

  await Bun.write(join(accountDir, "token.txt"), token);
  await chmod(join(accountDir, "token.txt"), 0o600);

  const accounts = await getSavedAccounts();
  const existingIndex = accounts.findIndex((a) => a.id === id);
  
  const savedAccount: SavedAccount = {
    id,
    name,
    emailAddress: account.emailAddress,
    accountUuid: account.accountUuid
  };

  if (existingIndex !== -1) {
    accounts[existingIndex] = savedAccount;
  } else {
    accounts.push(savedAccount);
  }
  await saveAccountsList(accounts);

  return savedAccount;
}

export async function restoreAccount(id: string): Promise<boolean> {
  const accountDir = join(BACKUP_DIR, id);
  const configBackupPath = join(accountDir, "config.json");
  const tokenBackupPath = join(accountDir, "token.txt");

  const configExists = await Bun.file(configBackupPath).exists();
  const tokenExists = await Bun.file(tokenBackupPath).exists();

  if (!configExists || !tokenExists) {
    return false;
  }

  let configPath = await getActiveConfigPath();
  if (!configPath) {
    configPath = join(homedir(), ".claude.json");
  }

  const configContent = await Bun.file(configBackupPath).text();
  await Bun.write(configPath, configContent);

  const tokenContent = await Bun.file(tokenBackupPath).text();
  await setKeychainToken(tokenContent);

  return true;
}

export async function removeAccount(id: string): Promise<void> {
  const accountDir = join(BACKUP_DIR, id);
  try {
    const { rm } = await import("node:fs/promises");
    await rm(accountDir, { recursive: true, force: true });
  } catch (err) {}

  const accounts = await getSavedAccounts();
  const accountToRemove = accounts.find((a) => a.id === id);
  const filtered = accounts.filter((a) => a.id !== id);
  await saveAccountsList(filtered);
  
  const active = await getActiveAccount();
  if (active && accountToRemove && active.emailAddress === accountToRemove.emailAddress) {
    await deleteKeychainToken();
    const configPath = await getActiveConfigPath();
    if (configPath) {
      const { rm } = await import("node:fs/promises");
      await rm(configPath, { force: true });
    }
  }
}
