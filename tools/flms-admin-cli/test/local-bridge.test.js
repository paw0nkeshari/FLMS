import test from 'node:test';
import assert from 'node:assert/strict';

import { validateProvisioningPayload } from '../src/local-bridge.js';

const validPayload = (overrides = {}) => ({
  loginId: 'lo.test01',
  name: 'Test Employee',
  mobile: '9876543210',
  role: 'LO',
  designation: 'Field Officer',
  branchId: 'br_test',
  monthlyTarget: 20,
  confirmProduction: true,
  confirmProjectId: 'gen-lang-client-0724026716',
  ...overrides
});

test('accepts a valid employee payload', () => {
  const result = validateProvisioningPayload(validPayload());
  assert.equal(result.loginId, 'lo.test01');
  assert.equal(result.role, 'LO');
  assert.equal(result.monthlyTarget, 20);
});

test('rejects an incorrect Production Project ID', () => {
  assert.throws(
    () => validateProvisioningPayload(validPayload({ confirmProjectId: 'wrong-project' })),
    /Production Project ID confirmation did not match/
  );
});

test('requires explicit Production confirmation', () => {
  assert.throws(
    () => validateProvisioningPayload(validPayload({ confirmProduction: false })),
    /Explicit Production creation confirmation is required/
  );
});

test('rejects unsupported request fields', () => {
  assert.throws(
    () => validateProvisioningPayload(validPayload({ unexpectedOverride: true })),
    /Unsupported request field/
  );
});

test('rejects zero and negative monthly targets', () => {
  assert.throws(
    () => validateProvisioningPayload(validPayload({ monthlyTarget: 0 })),
    /Monthly target must be a whole number/
  );

  assert.throws(
    () => validateProvisioningPayload(validPayload({ monthlyTarget: -1 })),
    /Monthly target must be a whole number/
  );
});

test('rejects fractional monthly targets', () => {
  assert.throws(
    () => validateProvisioningPayload(validPayload({ monthlyTarget: 1.5 })),
    /Monthly target must be a whole number/
  );
});