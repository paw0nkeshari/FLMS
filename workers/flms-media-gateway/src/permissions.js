/**
 * FLMS Employee, RBAC, Ownership & Branch Permission Resolver for Cloudflare Worker.
 * Separates lead.media.upload / lead.media.view from kyc.upload / kyc.view permissions.
 */

const GLOBAL_ROLES = new Set(['ADMIN', 'COO', 'CEO']);
const BRANCH_MANAGER_ROLES = new Set(['BM', 'CPA']);
const KYC_CATEGORIES = new Set(['PAN_CARD', 'AADHAAR_FRONT', 'AADHAAR_BACK', 'ADDRESS_PROOF']);

function defaultRoleAllows(role, permKey) {
  if (
    [
      'leads.view',
      'leads.create',
      'leads.edit',
      'lead.media.upload',
      'lead.media.view',
      'kyc.upload',
      'kyc.view',
      'tasks.create',
      'calculators.use'
    ].includes(permKey)
  ) {
    return true;
  }
  if (
    ['BM', 'CPA', 'COO', 'CEO'].includes(role) &&
    [
      'leads.reassign',
      'kyc.review',
      'kyc.pan_unmask',
      'tasks.assign',
      'tasks.manage',
      'reports.view',
      'reports.export'
    ].includes(permKey)
  ) {
    return true;
  }
  if (['COO', 'CEO'].includes(role) && ['audit.view', 'dashboard.view'].includes(permKey)) {
    return true;
  }
  return false;
}

export async function resolveEmployeeContext(uid, firestoreReader) {
  const [adminDoc, userDoc] = await Promise.all([
    firestoreReader.getDoc(`admins/${uid}`),
    firestoreReader.getDoc(`users/${uid}`)
  ]);

  if (!adminDoc && !userDoc) {
    const err = new Error('Employee profile not provisioned in FLMS database.');
    err.code = 'EMPLOYEE_NOT_FOUND';
    err.status = 403;
    throw err;
  }

  if (userDoc) {
    const uStatus = String(userDoc.status || 'ACTIVE').trim().toUpperCase();
    if (userDoc.archived === true || uStatus === 'INACTIVE' || uStatus === 'ARCHIVED') {
      const err = new Error('Employee account is inactive or archived.');
      err.code = 'EMPLOYEE_INACTIVE';
      err.status = 403;
      throw err;
    }
  }

  if (adminDoc) {
    const aStatus = String(adminDoc.status || 'active').trim().toLowerCase();
    if (adminDoc.archived === true || aStatus !== 'active') {
      const err = new Error('Admin account is inactive or archived.');
      err.code = 'EMPLOYEE_INACTIVE';
      err.status = 403;
      throw err;
    }
  }

  const role = String(userDoc?.role || (adminDoc ? 'ADMIN' : 'RM')).trim().toUpperCase();
  const branchId = String(userDoc?.branchId || '').trim();
  const isAdmin = Boolean(adminDoc) || role === 'ADMIN';
  const isGlobalViewer = isAdmin || GLOBAL_ROLES.has(role);
  const isBranchManager = BRANCH_MANAGER_ROLES.has(role);

  return {
    uid,
    role,
    branchId,
    isAdmin,
    isGlobalViewer,
    isBranchManager,
    userDoc,
    adminDoc
  };
}

export async function hasFlmsPermission(ctx, permKey, firestoreReader) {
  if (ctx.isAdmin) return true;

  const catalogDoc = await firestoreReader.getDoc(`permission_catalog/${permKey}`);
  if (catalogDoc && catalogDoc.featureEnabled === false) {
    return false;
  }

  const userPermDoc = await firestoreReader.getDoc(`user_permissions/${ctx.uid}`);
  const userOverride = userPermDoc?.overrides?.[permKey]?.effect;
  if (userOverride) {
    return userOverride === 'ALLOW';
  }

  if (ctx.branchId) {
    const branchPermDoc = await firestoreReader.getDoc(`branch_permissions/${ctx.branchId}`);
    const branchOverride = branchPermDoc?.overrides?.[permKey]?.effect;
    if (branchOverride) {
      return branchOverride === 'ALLOW';
    }
  }

  const rolePermDoc = await firestoreReader.getDoc(`role_permissions/${ctx.role}`);
  const roleEffect = rolePermDoc?.permissions?.[permKey]?.effect;
  if (roleEffect) {
    return roleEffect === 'ALLOW';
  }

  return defaultRoleAllows(ctx.role, permKey);
}

export async function authorizeLeadMediaUpload(ctx, leadId, mediaCategory, firestoreReader) {
  const isKyc = KYC_CATEGORIES.has(String(mediaCategory || '').trim().toUpperCase());
  const requiredPerm = isKyc ? 'kyc.upload' : 'lead.media.upload';
  const allowed = await hasFlmsPermission(ctx, requiredPerm, firestoreReader);
  if (!allowed) {
    const err = new Error(`Permission ${requiredPerm} denied for this account.`);
    err.code = 'PERMISSION_DENIED';
    err.status = 403;
    throw err;
  }

  const lead = await firestoreReader.getDoc(`leads/${leadId}`);
  if (!lead) {
    const err = new Error(`Lead "${leadId}" not found.`);
    err.code = 'LEAD_NOT_FOUND';
    err.status = 404;
    throw err;
  }

  const leadStatus = String(lead.status || 'OPEN').trim().toUpperCase();
  if (!ctx.isAdmin && leadStatus === 'REJECTED') {
    const err = new Error('Uploads to rejected leads are locked.');
    err.code = 'REJECTED_LEAD_LOCKED';
    err.status = 403;
    throw err;
  }

  if (ctx.isAdmin) {
    return lead;
  }

  const leadBranch = String(lead.branchId || '').trim();
  if (ctx.isBranchManager) {
    if (!ctx.branchId || leadBranch !== ctx.branchId) {
      const err = new Error('Cross-branch media upload rejected.');
      err.code = 'CROSS_BRANCH_FORBIDDEN';
      err.status = 403;
      throw err;
    }
    return lead;
  }

  if (ctx.isGlobalViewer) {
    return lead;
  }

  if (leadBranch && ctx.branchId && leadBranch !== ctx.branchId) {
    const err = new Error('Cross-branch media upload rejected.');
    err.code = 'CROSS_BRANCH_FORBIDDEN';
    err.status = 403;
    throw err;
  }

  if (lead.ownerId !== ctx.uid) {
    const err = new Error('Only the lead owner or branch manager can upload media for this lead.');
    err.code = 'LEAD_OWNERSHIP_REQUIRED';
    err.status = 403;
    throw err;
  }

  return lead;
}

export async function authorizeLeadMediaView(ctx, leadId, mediaCategory, firestoreReader) {
  const isKyc = KYC_CATEGORIES.has(String(mediaCategory || '').trim().toUpperCase());
  const requiredPerm = isKyc ? 'kyc.view' : 'lead.media.view';
  const allowed = await hasFlmsPermission(ctx, requiredPerm, firestoreReader);
  if (!allowed) {
    const err = new Error(`Permission ${requiredPerm} denied for this account.`);
    err.code = 'PERMISSION_DENIED';
    err.status = 403;
    throw err;
  }

  const lead = await firestoreReader.getDoc(`leads/${leadId}`);
  if (!lead) {
    const err = new Error(`Lead "${leadId}" not found.`);
    err.code = 'LEAD_NOT_FOUND';
    err.status = 404;
    throw err;
  }

  if (ctx.isAdmin || ctx.isGlobalViewer) {
    return lead;
  }

  const leadBranch = String(lead.branchId || '').trim();
  if (ctx.isBranchManager) {
    if (!ctx.branchId || leadBranch !== ctx.branchId) {
      const err = new Error('Cross-branch media download rejected.');
      err.code = 'CROSS_BRANCH_FORBIDDEN';
      err.status = 403;
      throw err;
    }
    return lead;
  }

  if (leadBranch && ctx.branchId && leadBranch !== ctx.branchId) {
    const err = new Error('Cross-branch media download rejected.');
    err.code = 'CROSS_BRANCH_FORBIDDEN';
    err.status = 403;
    throw err;
  }

  if (lead.ownerId !== ctx.uid) {
    const err = new Error('Access denied: you do not own this lead.');
    err.code = 'LEAD_OWNERSHIP_REQUIRED';
    err.status = 403;
    throw err;
  }

  return lead;
}
