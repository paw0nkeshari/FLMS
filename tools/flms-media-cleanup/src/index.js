#!/usr/bin/env node

import readline from 'readline';
import { DEFAULT_PROJECT_ID, getProjectId, getDatabaseId } from './firebase.js';
import {
  executeMediaCleanup,
  getRetentionStatusReport,
  getCleanupRunReport
} from './cleanup.js';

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

function promptLine(questionText) {
  const rl = readline.createInterface({
    input: process.stdin,
    output: process.stdout
  });
  return new Promise((resolve) => {
    rl.question(questionText, (ans) => {
      rl.close();
      resolve(ans);
    });
  });
}

function printUsage() {
  console.log(`
FLMS Restricted Rejected-Lead Media Retention & Cleanup CLI
Target Database: ${getDatabaseId()}

Usage:
  npx flms-media-cleanup [--dry-run] [--emulator]
  npx flms-media-cleanup --execute [--emulator]
  npx flms-media-cleanup --status [--emulator]
  npx flms-media-cleanup --report [--emulator]
  npx flms-media-cleanup --help

Safety Defaults:
  - Runs in DRY-RUN mode by default (0 storage deletions, 0 metadata deletions).
  - Pass --execute ONLY after Admin Control Panel retention settings are explicitly enabled.
  - Executing against production (${DEFAULT_PROJECT_ID}) requires typing "${DEFAULT_PROJECT_ID}".
  - KYC documents, employee profile photos, Approved/Pending/Open leads, and Legal Hold leads are excluded by default.
`);
}

async function main() {
  const args = process.argv.slice(2);
  if (args.includes('--help') || args.includes('-h')) {
    printUsage();
    return;
  }

  const isEmulator = args.includes('--emulator');
  const cliProjectId = readFlagValue(args, '--project');
  const cliDatabaseId = readFlagValue(args, '--database');
  if (cliProjectId) process.env.FLMS_PROJECT_ID = cliProjectId;
  if (cliDatabaseId) process.env.FLMS_DATABASE_ID = cliDatabaseId;

  if (isEmulator) {
    process.env.FIRESTORE_EMULATOR_HOST = process.env.FIRESTORE_EMULATOR_HOST || '127.0.0.1:8085';
    process.env.FIREBASE_AUTH_EMULATOR_HOST =
      process.env.FIREBASE_AUTH_EMULATOR_HOST || '127.0.0.1:9099';
    process.env.FLMS_PROJECT_ID = cliProjectId || process.env.FLMS_PROJECT_ID || 'demo-flms-local-test';
    console.log(
      `[EMULATOR MODE] Project=${getProjectId()}, Firestore=${process.env.FIRESTORE_EMULATOR_HOST}`
    );
  }

  try {
    if (args.includes('--status')) {
      const report = await getRetentionStatusReport();
      console.log(JSON.stringify(report, null, 2));
      return;
    }

    if (args.includes('--report')) {
      const report = await getCleanupRunReport();
      console.log(JSON.stringify(report, null, 2));
      return;
    }

    const isExecute = args.includes('--execute') && !args.includes('--dry-run');
    const isDryRun = !isExecute;

    if (isExecute && !isEmulator && getProjectId() === DEFAULT_PROJECT_ID) {
      const confirm = await promptLine(
        `\nCONFIRM PRODUCTION MEDIA CLEANUP: Type "${DEFAULT_PROJECT_ID}" to execute: `
      );
      if (confirm.trim() !== DEFAULT_PROJECT_ID) {
        throw new Error('Production media cleanup aborted: confirmation project ID did not match.');
      }
    }

    const summary = await executeMediaCleanup({ dryRun: isDryRun });
    console.log(JSON.stringify(summary, null, 2));
    if (summary.failedCount > 0) {
      process.exitCode = 2;
    }
  } catch (err) {
    console.error('\n[FATAL ERROR]', err.message);
    process.exit(1);
  }
}

main();
