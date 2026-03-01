import { $ } from "bun";
import { homedir, userInfo } from "node:os";
import { join } from "node:path";

const SERVICE_NAME = "Claude Code-credentials";
const ACCOUNT_NAME = userInfo().username;

export interface ActiveAccount {
  emailAddress: string;
  accountUuid: string;
}

/**
 * Find the active Claude Code config file path.
 * Checks ~/.claude.json first, then ~/.claude/.claude.json.
 */
export async function getActiveConfigPath(): Promise<string | null> {
  const home = homedir();
  
  const oldPath = join(home, ".claude.json");
  const oldFile = Bun.file(oldPath);
  if (await oldFile.exists()) {
    return oldPath;
  }
  
  const newPath = join(home, ".claude", ".claude.json");
  const newFile = Bun.file(newPath);
  if (await newFile.exists()) {
    return newPath;
  }
  
  return null;
}

/**
 * Read the active Claude configuration and extract the oauthAccount section.
 */
export async function getActiveAccount(): Promise<ActiveAccount | null> {
  const configPath = await getActiveConfigPath();
  if (!configPath) return null;

  try {
    const content = await Bun.file(configPath).json();
    if (content && content.oauthAccount) {
      return {
        emailAddress: content.oauthAccount.emailAddress,
        accountUuid: content.oauthAccount.accountUuid,
      };
    }
    return null;
  } catch (error) {
    return null;
  }
}

/**
 * Extracts the credential token from the macOS Keychain.
 */
export async function getKeychainToken(): Promise<string | null> {
  try {
    // using quiet() to prevent echoing secure data
    const stdout = await $`security find-generic-password -s ${SERVICE_NAME} -a ${ACCOUNT_NAME} -w`.quiet().text();
    return stdout.trim();
  } catch (error) {
    // Expected to throw if the item doesn't exist in keychain
    return null;
  }
}

/**
 * Logout of the current Claude Code session cleanly using the native CLI.
 */
export async function logoutClaude(): Promise<void> {
  try {
    await $`claude auth logout`.quiet();
  } catch (err) {
    // If it fails, we can fallback to explicitly deleting the keychain token.
    await deleteKeychainToken();
  }
}
export async function deleteKeychainToken(): Promise<void> {
  try {
    await $`security delete-generic-password -s ${SERVICE_NAME} -a ${ACCOUNT_NAME}`.quiet();
  } catch (error) {
    // May fail if not found, that's okay
  }
}

/**
 * Sets a new credential token into the macOS Keychain.
 */
export async function setKeychainToken(token: string): Promise<void> {
  // Ensure we delete any existing password first, to avoid duplicate issues
  await deleteKeychainToken();
  
  try {
    await $`security add-generic-password -s ${SERVICE_NAME} -a ${ACCOUNT_NAME} -w ${token}`.quiet();
  } catch (error) {
    throw new Error("Failed to set credential token in macOS Keychain.");
  }
}
