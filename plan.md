# Claude Code Switcher - Implementation Plan

> ✅ IMPLEMENTED

## Goal
Build a robust, safe, and clean CLI tool to switch between multiple Claude Code accounts without manually juggling authentication, while strictly avoiding any destructive operations to the user's `~/.claude.json` configuration file.

## 1. Safety & Storage Strategy (Like Alfred Workflow)
We will replicate the proven safety patterns of the `claude-account-switcher-alfred` workflow.
- **Identifier:** Every account is tied to its `oauthAccount.emailAddress` which acts as the unique source of truth.
- **Backups (`~/.claude-switch-backup/`):** 
  - Instead of overwriting or manipulating JSON nodes, when backing up an account we will safely copy their *entire* `~/.claude.json` into a backup file.
  - We will extract their authentication payload from macOS Keychain (`Claude Code-credentials`) and save it alongside the config backup.
- **Restoration:**
  - When switching *to* an account, we simply copy the backup `config.json` back over `~/.claude.json`.
  - We inject the backed-up credential token back into the macOS Keychain.

## 2. Authentication Flow ("Login to a new Account")
We will abandon the custom internal PKCE OAuth flow. Instead, we will wrap the native `claude auth login` command to guarantee 100% stability with Anthropic's systems.

**Steps:**
1. **Preserve Current State:** If the user has an active account, prompt them to give it a name (e.g., "Work") and back it up fully to our vault so their current session is never lost.
2. **Clear Current Session:** Run `claude auth logout` using `execa`. This natively clears the `.oauthAccount` block from `~/.claude.json` and purges the macOS Keychain, leaving the user securely logged out.
3. **Trigger Native Login:** Execute `execa("claude", ["auth", "login"], { stdio: "inherit" })`. This passes control of the terminal directly to Claude's CLI, opening the browser and completing the login process perfectly.
4. **Capture & Vault:** Once the `execa` process resolves (login complete), read the newly populated `~/.claude.json` file. Extract the newly authenticated `emailAddress`.
5. **Name & Save:** Ask the user "What would you like to call this new account? (e.g. Personal)". Save the newly created config and keychain into the backup vault under that new alias.

## 3. UI Flow (`main.ts`)
Using `@clack/prompts`, the interactive loop will remain roughly the same, but simplified:
- Show active account (`🟢 Active: Personal (user@email.com)`).
- Show switch options (`🔄 Switch to Work (work@email.com)`).
- Offer `➕ Login to a new Account` (Triggers the native `claude auth login` flow).
- Offer `➕ Save Current Account` (Only if the active account isn't vaulted yet).

## 4. Required File Changes
- **`src/auth.ts`:** Deleted. We no longer need custom OAuth or network requests.
- **`src/claude.ts`:** Added `logoutClaude()` helper to execute `claude auth logout`.
- **`src/store.ts`:** Uses `backupCurrentAccount()` which copies the file and keychain directly.
- **`src/main.ts`:** Rewrote `doAuthFlow()` to use `execa("claude", ["auth", "logout"])` followed by `execa("claude", ["auth", "login"], { stdio: "inherit" })`, then prompt for a name and call `backupCurrentAccount()`.
- **`package.json`:** Removed `@openauthjs/openauth`, `open`, and `@types/open` from dependencies. Kept `execa` and `@clack/prompts`.
