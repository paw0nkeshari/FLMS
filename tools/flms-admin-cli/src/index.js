#!/usr/bin/env node

import readline from 'readline';
import { DEFAULT_PROJECT_ID, getProjectId, getDatabaseId } from './firebase.js';
import { executeProvisioning } from './provision.js';
import { getProvisioningStatus, recoverProvisioningOperation } from './recovery.js';
import { runReadOnlyDoctor } from './doctor.js';
import { startBridgeServer, DEFAULT_BRIDGE_PORT } from './bridge.js';

function createLinePrompter() {
  const rl = readline.createInterface({
    input: process.stdin,
    output: process.stdout,
    terminal: Boolean(process.stdin.isTTY)
  });

  const lineQueue = [];
  const waitingResolvers = [];
  let closed = false;

  rl.on('line', (line) => {
    if (waitingResolvers.length > 0) {
      const resolve = waitingResolvers.shift();
      resolve(line);
    } else {
      lineQueue.push(line);
    }
  });

  rl.on('close', () => {
    closed = true;
    while (waitingResolvers.length > 0) {
      const resolve = waitingResolvers.shift();
      resolve('');
    }
  });

  return {
    question(promptText) {
      process.stdout.write(promptText);
      if (lineQueue.length > 0) {
        return Promise.resolve(lineQueue.shift());
      }
      if (closed) {
        return Promise.resolve('');
      }
      return new Promise((resolve) => {
        waitingResolvers.push(resolve);
      });
    },
    close() {
      rl.close();
    }
  };
}

async function promptForProvisioning(prompter) {
  console.log('\n--- FLMS Interactive Employee Provisioning ---\n');
  const loginId = await prompter.question('Enter Login ID (e.g. rajesh.kumar): ');
  const name = await prompter.question('Enter Employee Full Name: ');
  const mobile = await prompter.question('Enter 10-digit Mobile Number: ');
  const role = await prompter.question('Enter Role (RM, LO, BM, CPA, COO, CEO, ADMIN): ');
  const designation = await prompter.question(
    'Enter Designation (e.g. Senior Relationship Manager): '
  );
  const branchId = await prompter.question('Enter Branch ID (e.g. br_mumbai_west): ');
  const branchName = await prompter.question('Enter Branch Name (e.g. Mumbai West): ');
  const monthlyTarget = await prompter.question('Enter Monthly Loan Target count [20]: ');

  return {
    loginId: loginId.trim(),
    name: name.trim(),
    mobile: mobile.trim(),
    role: role.trim().toUpperCase(),
    designation: designation.trim(),
    branchId: branchId.trim(),
    branchName: branchName.trim(),
    monthlyTarget: monthlyTarget ? Number(monthlyTarget) : 20
  };
}

function readFlagValue(args, flagName) {
  const eqPrefix = `${flagName}=`;
  for (let i = 0; i < args.length; i++) {
    if (args[i].startsWith(eqPrefix)) {
      return args[i].slice(eqPrefix.length).trim();
    }
    if (args[i] === flagName && i + 1 < args.length && !args[i + 1].startsWith('--')) {
      return args[i + 1].trim();
    }
  }
  return '';
}

function printUsage() {
  console.log(`
FLMS Secure Local Admin Provisioning CLI
Target Database: ${getDatabaseId()}

Usage:
  npx flms-admin doctor --read-only [--project=${DEFAULT_PROJECT_ID}] [--database=<dbId>] [--emulator]
  npx flms-admin provision [--dry-run] [--execute] [--emulator]
  npx flms-admin status <loginId> [--emulator]
  npx flms-admin --status <loginId> [--emulator]
  npx flms-admin recover <loginId> [operationId] [--disable-orphan] [--emulator]
  npx flms-admin bridge [--port=${DEFAULT_BRIDGE_PORT}] [--emulator]
  npx flms-admin help

Safety Defaults:
  - 'doctor --read-only' performs zero writes, requires explicit project/DB matching, and verifies human ADC identity, /admins role, named DB & Auth reads.
  - 'provision' runs in DRY-RUN mode by default (no Firebase writes).
  - Pass '--execute' to create an actual employee account.
  - Executing against production (${DEFAULT_PROJECT_ID}) requires typing the exact project ID to confirm.
`);
}

async function main() {
  const args = process.argv.slice(2);
  let rawCommand = args[0] || 'help';
  const positionalArgs = args.filter((a) => !a.startsWith('--'));

  if (args.includes('--help') || args.includes('-h')) {
    rawCommand = 'help';
  } else if (args.includes('--status')) {
    rawCommand = 'status';
  }

  const isEmulator = args.includes('--emulator');
  const isReadOnly = args.includes('--read-only');
  const cliProjectId = readFlagValue(args, '--project');
  const cliDatabaseId = readFlagValue(args, '--database');
  const isExecute = args.includes('--execute') && !args.includes('--dry-run');
  const isDryRun = !isExecute;
  const disableOrphan = args.includes('--disable-orphan');
  const yesConfirm = args.includes('--yes-confirm');

  if (isEmulator) {
    process.env.FIRESTORE_EMULATOR_HOST = process.env.FIRESTORE_EMULATOR_HOST || '127.0.0.1:8085';
    process.env.FIREBASE_AUTH_EMULATOR_HOST =
      process.env.FIREBASE_AUTH_EMULATOR_HOST || '127.0.0.1:9099';
    process.env.FLMS_PROJECT_ID = cliProjectId || process.env.FLMS_PROJECT_ID || 'demo-flms-local-test';
    if (cliDatabaseId) {
      process.env.FLMS_DATABASE_ID = cliDatabaseId;
    }
    console.log(
      `[EMULATOR MODE] Project=${getProjectId()}, Firestore=${process.env.FIRESTORE_EMULATOR_HOST}, Auth=${process.env.FIREBASE_AUTH_EMULATOR_HOST}`
    );
  }

  const prompter = createLinePrompter();

  try {
    switch (rawCommand) {
      case 'doctor': {
        prompter.close();
        if (args.includes('--execute')) {
          throw new Error('The doctor command is strictly read-only and cannot be run with --execute.');
        }
        if (!isReadOnly) {
          throw new Error(
            'The doctor command requires explicit "--read-only". Usage: flms-admin doctor --read-only [--emulator]'
          );
        }
        if (!isEmulator) {
          if (cliProjectId) process.env.FLMS_PROJECT_ID = cliProjectId;
          if (cliDatabaseId) process.env.FLMS_DATABASE_ID = cliDatabaseId;
        }
        const report = await runReadOnlyDoctor({
          expectedMode: isEmulator ? 'emulator' : 'production',
          requireExplicitProductionConfig: !isEmulator,
          cliProjectId,
          cliDatabaseId
        });
        if (!report.ready) {
          process.exitCode = 1;
        }
        break;
      }

      case 'provision': {
        console.log(
          isDryRun
            ? '[MODE] DRY-RUN (default safety mode; pass --execute to write changes)'
            : `[MODE] EXECUTE (Project: ${getProjectId()}, Database: ${getDatabaseId()})`
        );

        const details = await promptForProvisioning(prompter);

        if (isExecute && !isEmulator && getProjectId() === DEFAULT_PROJECT_ID) {
          const confirmInput = await prompter.question(
            `\nCONFIRM PRODUCTION WRITE: Type "${DEFAULT_PROJECT_ID}" to proceed: `
          );
          if (confirmInput.trim() !== DEFAULT_PROJECT_ID) {
            throw new Error('Production provisioning aborted: confirmation project ID did not match.');
          }
        }

        await executeProvisioning({
          ...details,
          dryRun: isDryRun
        });
        prompter.close();
        break;
      }

      case 'status': {
        const loginId = positionalArgs[0] === 'status' ? positionalArgs[1] : positionalArgs[0];
        if (!loginId) {
          throw new Error('Provide loginId for status check. Usage: flms-admin status <loginId>');
        }
        prompter.close();
        const status = await getProvisioningStatus({ loginId });
        console.log(JSON.stringify(status, null, 2));
        break;
      }

      case 'recover': {
        const loginId = positionalArgs[1];
        const operationId = positionalArgs[2] || 'manual-check';
        if (!loginId) {
          throw new Error(
            'Provide loginId for recovery. Usage: flms-admin recover <loginId> [operationId] [--disable-orphan]'
          );
        }

        let confirmDisable = false;
        if (disableOrphan) {
          if (yesConfirm) {
            confirmDisable = true;
          } else {
            const ans = await prompter.question(
              `Type "DISABLE ORPHAN ${loginId}" to disable any unlinked Auth account (Auth accounts are never deleted): `
            );
            confirmDisable = ans.trim() === `DISABLE ORPHAN ${loginId}`;
            if (!confirmDisable) {
              throw new Error('Orphan disable cancelled by operator.');
            }
          }
        }
        prompter.close();

        const res = await recoverProvisioningOperation({
          loginId,
          operationId,
          disableOrphan,
          confirmDisable
        });
        console.log(JSON.stringify(res, null, 2));
        break;
      }

      case 'bridge': {
        prompter.close();
        const portArg = readFlagValue(args, '--port');
        const port = portArg ? Number(portArg) : undefined;
        await startBridgeServer({ port });
        // Keep process alive until SIGINT / SIGTERM
        await new Promise((resolve) => {
          process.once('SIGINT', resolve);
          process.once('SIGTERM', resolve);
        });
        break;
      }

      case 'help':
      default:
        printUsage();
        prompter.close();
        break;
    }
  } catch (err) {
    console.error('\n[FATAL ERROR]', err.message);
    prompter.close();
    process.exit(1);
  }
}

main();
