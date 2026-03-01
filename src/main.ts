#!/usr/bin/env bun
import { intro, outro, select, text, spinner, log, isCancel } from "@clack/prompts";
import {
  getSavedAccounts,
  backupCurrentAccount,
  restoreAccount,
  removeAccount,
} from "./store.js";
import { getActiveAccount, logoutClaude } from "./claude.js";
import { execa } from "execa";
import minimist from "minimist";

async function promptForAccountName(): Promise<{ id: string; name: string } | null> {
  const name = await text({
    message: "What would you like to call this account? (e.g. 'Work', 'Personal')",
    placeholder: "Personal",
    validate(value) {
      if (!value || value.trim().length === 0) return "Name is required";
    },
  });

  if (isCancel(name)) return null;

  const id = name.toString().toLowerCase().replace(/[^a-z0-9]+/g, "-");
  return { id, name: name.toString() };
}

async function doAuthFlow(activeEmail: string | null, explicitName?: string): Promise<boolean> {
  // Step 1: If there's an active account, back it up first
  if (activeEmail) {
    let nameDetails: { id: string; name: string } | null = null;
    
    if (explicitName) {
      nameDetails = {
        id: explicitName.toLowerCase().replace(/[^a-z0-9]+/g, "-"),
        name: explicitName,
      };
    } else {
      nameDetails = await promptForAccountName();
    }
    
    if (!nameDetails) return false;

    const s = spinner();
    s.start("Backing up current account...");
    const saved = await backupCurrentAccount(nameDetails.id, nameDetails.name);
    if (!saved) {
      s.stop("Backup failed.");
      log.error("Could not backup the current account.");
      return false;
    }
    s.stop(`Backed up as "${nameDetails.name}".`);
  }

  // Step 2: Logout current session cleanly
  log.info("Logging out of current session...");
  await logoutClaude();

  // Step 3: Trigger native claude auth login
  log.info("Opening browser to authenticate...");
  log.message("Please complete the login in the browser.");

  try {
    await execa("claude", ["auth", "login"], {
      stdio: "inherit",
    });
  } catch (err) {
    log.error("Login process was interrupted or failed.");
    return false;
  }

  // Step 4: Get the new account info
  const newAccount = await getActiveAccount();
  if (!newAccount) {
    log.error("Login appeared successful but could not read account info.");
    return false;
  }

  // Step 5: Ask what to name this new account (or use explicit name)
  let nameDetails: { id: string; name: string } | null = null;
  
  if (explicitName) {
    nameDetails = {
      id: explicitName.toLowerCase().replace(/[^a-z0-9]+/g, "-"),
      name: explicitName,
    };
  } else {
    nameDetails = await promptForAccountName();
  }
  
  if (!nameDetails) return false;

  // Step 6: Save it to our vault
  const s = spinner();
  s.start("Saving new account...");
  const saved = await backupCurrentAccount(nameDetails.id, nameDetails.name);
  if (!saved) {
    s.stop("Save failed.");
    return false;
  }

  s.stop("Account saved!");
  log.success(`Saved as "${nameDetails.name}" (${newAccount.emailAddress})`);
  return true;
}

async function main() {
  const args = minimist(process.argv.slice(2));

  // CLI mode - non-interactive
  if (args.list || args.l) {
    const accounts = await getSavedAccounts();
    const active = await getActiveAccount();
    
    console.log("Claude Code Switcher - Accounts");
    console.log("");
    
    for (const account of accounts) {
      const marker = active?.emailAddress === account.emailAddress ? "[active]" : "";
      console.log(`  ${account.name} (${account.emailAddress}) ${marker}`);
    }
    
    if (accounts.length === 0) {
      console.log("  No accounts saved.");
    }
    return;
  }

  if (args.add || args.a) {
    const name = args.add === true ? args.name : args.add;
    intro("Claude Code Switcher");
    const activeAccount = await getActiveAccount();
    const success = await doAuthFlow(activeAccount?.emailAddress ?? null, name ?? undefined);
    outro(success ? "Done!" : "Failed to add account.");
    process.exit(success ? 0 : 1);
    return;
  }

  if (args.switch || args.s) {
    const targetName = args.switch || args.s;
    const accounts = await getSavedAccounts();
    const account = accounts.find(a => a.id === targetName || a.name.toLowerCase() === targetName.toLowerCase());
    
    if (!account) {
      console.error(`Account not found: ${targetName}`);
      console.log("Available accounts:");
      for (const a of accounts) {
        console.log(`  ${a.name}`);
      }
      process.exit(1);
    }

    const active = await getActiveAccount();
    const s = spinner();
    s.start(`Switching to ${account.name}...`);

    if (active) {
      const activeMatch = accounts.find(a => a.emailAddress === active.emailAddress);
      if (activeMatch) {
        s.message(`Backing up ${activeMatch.name}...`);
        await backupCurrentAccount(activeMatch.id, activeMatch.name);
      }
    }

    s.message(`Restoring ${account.name}...`);
    const success = await restoreAccount(account.id);
    
    if (success) {
      s.stop(`Switched to ${account.name}.`);
      log.info("Please restart Claude Code to use the new authentication.");
    } else {
      s.stop("Switch failed.");
      log.error("Failed to restore account.");
      process.exit(1);
    }
    return;
  }

  if (args.save || args.save === "") {
    let name = args.save === true ? args.name : args.save;
    
    if (!name) {
      intro("Claude Code Switcher");
      const nameDetails = await promptForAccountName();
      if (!nameDetails) {
        outro("Cancelled.");
        process.exit(0);
      }
      name = nameDetails.name;
    }

    const s = spinner();
    s.start("Saving current account...");
    const id = name.toLowerCase().replace(/[^a-z0-9]+/g, "-");
    const saved = await backupCurrentAccount(id, name);
    
    if (saved) {
      s.stop("Account saved.");
      log.success(`Saved as "${saved.name}" (${saved.emailAddress})`);
    } else {
      s.stop("Save failed.");
      log.error("Could not save the current account. Is Claude Code logged in?");
      process.exit(1);
    }
    return;
  }

  if (args.remove || args.r) {
    const targetName = args.remove || args.r;
    const accounts = await getSavedAccounts();
    const account = accounts.find(a => a.id === targetName || a.name.toLowerCase() === targetName.toLowerCase());
    
    if (!account) {
      console.error(`Account not found: ${targetName}`);
      console.log("Available accounts:");
      for (const a of accounts) {
        console.log(`  ${a.name}`);
      }
      process.exit(1);
    }

    const s = spinner();
    s.start(`Removing ${account.name}...`);
    await removeAccount(account.id);
    s.stop("Account removed.");
    log.success(`Removed ${account.name} (${account.emailAddress})`);
    return;
  }

  // Interactive mode
  intro("Claude Code Switcher");

  while (true) {
    const activeAccount = await getActiveAccount();
    const savedAccounts = await getSavedAccounts();

    const options: { value: string; label: string; hint?: string }[] = [];

    let isSaved = false;
    let savedId: string | null = null;
    let savedName: string | null = null;

    if (activeAccount) {
      const match = savedAccounts.find((a) => a.emailAddress === activeAccount.emailAddress);
      isSaved = !!match;
      if (match) {
        savedId = match.id;
        savedName = match.name;
      }
      
      options.push({
        value: "active_indicator",
        label: `[Active] ${savedName || activeAccount.emailAddress}`,
        hint: isSaved ? "Saved" : "Not yet saved",
      });

      if (!isSaved) {
        options.push({
          value: "save_current",
          label: "Save Current Account",
        });
      }
    } else {
      options.push({
        value: "no_active",
        label: "[No active account]",
      });
    }

    // List saved accounts to switch to
    for (const account of savedAccounts) {
      if (activeAccount && account.emailAddress === activeAccount.emailAddress) {
        continue;
      }
      options.push({
        value: `switch_${account.id}`,
        label: `Switch to ${account.name}`,
        hint: account.emailAddress,
      });
    }

    // Always offer adding a new account
    options.push({
      value: "add_new",
      label: "Login to a new Account",
    });

    // Option to remove an account
    if (savedAccounts.length > 0) {
      options.push({
        value: "remove_account",
        label: "Remove a Saved Account",
      });
    }

    options.push({
      value: "exit",
      label: "Exit",
    });

    const action = await select({
      message: "What would you like to do?",
      options,
    });

    if (isCancel(action) || action === "exit" || action === "active_indicator" || action === "no_active") {
      outro("Goodbye!");
      process.exit(0);
    }

    if (action === "save_current") {
      const nameDetails = await promptForAccountName();
      if (!nameDetails) continue;

      const s = spinner();
      s.start("Saving current account...");
      const saved = await backupCurrentAccount(nameDetails.id, nameDetails.name);
      if (saved) {
        s.stop("Account saved.");
        log.success(`Saved as "${saved.name}" (${saved.emailAddress})`);
      } else {
        s.stop("Save failed.");
        log.error("Could not save the current account. Is Claude Code logged in?");
      }
      continue;
    }

    if (action === "add_new") {
      await doAuthFlow(activeAccount?.emailAddress ?? null);
      continue;
    }

    if (typeof action === "string" && action.startsWith("switch_")) {
      const idToSwitch = action.replace("switch_", "");
      const accountToSwitch = savedAccounts.find(a => a.id === idToSwitch);

      if (!accountToSwitch) {
        log.error("Could not find the selected account.");
        continue;
      }

      const s = spinner();
      s.start(`Switching to ${accountToSwitch.name}...`);

      // Back up current if saved
      if (activeAccount) {
        if (!isSaved) {
          s.stop("Warning");
          log.warn("You have an active account that has not been saved yet.");
          
          const proceed = await select({
            message: "Do you still want to switch?",
            options: [
              { value: "yes", label: "Yes, discard current session" },
              { value: "no", label: "No, cancel switch" }
            ]
          });

          if (proceed === "no" || isCancel(proceed)) {
            continue;
          }
          s.start("Switching...");
        } else if (savedId && savedName) {
          s.message(`Backing up ${savedName}...`);
          await backupCurrentAccount(savedId, savedName);
        }
      }

      s.message(`Restoring ${accountToSwitch.name}...`);
      const success = await restoreAccount(idToSwitch);
      if (success) {
        s.stop("Switch complete.");
        log.success(`Switched to ${accountToSwitch.name}`);
        log.info("Please restart Claude Code to use the new authentication.");
      } else {
        s.stop("Switch failed.");
        log.error("Failed to restore the selected account.");
      }
      continue;
    }

    if (action === "remove_account") {
      const removeOptions = savedAccounts.map((a) => ({
        value: a.id,
        label: `${a.name} (${a.emailAddress})`,
      }));

      removeOptions.push({
        value: "cancel",
        label: "Cancel",
      });

      const toRemove = await select({
        message: "Which account would you like to remove?",
        options: removeOptions,
      });

      if (isCancel(toRemove) || toRemove === "cancel") {
        continue;
      }

      const s = spinner();
      s.start("Removing account...");
      const account = savedAccounts.find(a => a.id === toRemove);
      await removeAccount(toRemove as string);
      s.stop("Account removed.");
      if (account) {
        log.success(`Removed ${account.name}`);
      }
      continue;
    }
  }
}

main().catch((err) => {
  console.error("Fatal error:", err);
  process.exit(1);
});
