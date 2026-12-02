import { GoogleAuth } from 'google-auth-library';
import { getFirestoreClient, isEmulatorEnvironment } from './firebase.js';

const AUTHORIZED_OPERATOR_ROLES = new Set(['ADMIN', 'SUPER_ADMIN', 'OWNER']);

async function queryAdminDocByEmail(db, emailLower) {
  const fields = ['email', 'contactEmail', 'provisioningOperatorEmail'];
  for (const field of fields) {
    const snap = await db
      .collection('admins')
      .where(field, '==', emailLower)
      .limit(1)
      .get();
    if (!snap.empty) {
      return snap.docs[0];
    }
  }
  return null;
}

export async function resolveHumanOperatorEmail() {
  if (isEmulatorEnvironment()) {
    const emuEmail = String(process.env.FLMS_OPERATOR_EMAIL || '').trim().toLowerCase();
    if (!emuEmail) {
      throw new Error(
        'Access Denied: Set FLMS_OPERATOR_EMAIL when running in Firebase Emulator mode.'
      );
    }
    if (emuEmail.endsWith('.iam.gserviceaccount.com')) {
      throw new Error(
        `Access Denied: Service account "${emuEmail}" is prohibited. Authenticate as an authorized human Owner/Admin.`
      );
    }
    return emuEmail;
  }

  const auth = new GoogleAuth({
    scopes: [
      'openid',
      'https://www.googleapis.com/auth/userinfo.email',
      'https://www.googleapis.com/auth/cloud-platform'
    ]
  });

  let operatorEmail = '';
  let emailVerified = false;

  try {
    const client = await auth.getClient();
    const credentials = await auth.getCredentials();
    const credEmail = String(credentials?.client_email || '').trim().toLowerCase();
    const credType = String(credentials?.type || '').trim().toLowerCase();

    if (credType === 'service_account' || credEmail.endsWith('.iam.gserviceaccount.com')) {
      throw new Error(
        `Access Denied: ADC resolved a service account${credEmail ? ` ("${credEmail}")` : ''}. Service accounts cannot act as human media cleanup operators.`
      );
    }

    const tokenResponse = await client.getAccessToken();
    const accessToken = typeof tokenResponse === 'string' ? tokenResponse : tokenResponse?.token;
    if (!accessToken) {
      throw new Error('ADC did not return an OAuth2 access token.');
    }

    const res = await fetch(
      `https://www.googleapis.com/oauth2/v3/tokeninfo?access_token=${encodeURIComponent(accessToken)}`
    );
    if (!res.ok) {
      throw new Error(`OAuth tokeninfo check failed (HTTP ${res.status}).`);
    }
    const tokenInfo = await res.json();
    operatorEmail = String(tokenInfo.email || credEmail || '').trim().toLowerCase();
    emailVerified =
      tokenInfo.email_verified === true ||
      String(tokenInfo.email_verified).toLowerCase() === 'true';
  } catch (err) {
    if (err.message.startsWith('Access Denied:')) {
      throw err;
    }
    const safeMsg = String(err.message || 'Unknown ADC error').replace(
      /access_token=[^&\s]+/gi,
      'access_token=[REDACTED]'
    );
    throw new Error(
      `Failed to resolve human operator identity from Google ADC: ${safeMsg}.`
    );
  }

  if (!operatorEmail || operatorEmail.endsWith('.iam.gserviceaccount.com') || !emailVerified) {
    throw new Error(
      `Access Denied: Verified human Google ADC identity required (resolved "${operatorEmail || 'none'}", verified=${emailVerified}).`
    );
  }

  return operatorEmail;
}

export async function authenticateOperator() {
  const operatorEmail = await resolveHumanOperatorEmail();
  const db = getFirestoreClient();

  const adminDoc = await queryAdminDocByEmail(db, operatorEmail);
  if (!adminDoc) {
    throw new Error(
      `Access Denied: Operator "${operatorEmail}" is not an authorized Owner/Admin in FLMS database.`
    );
  }

  const adminData = adminDoc.data() || {};
  const adminStatus = String(adminData.status || 'active').trim().toLowerCase();
  if (adminData.archived === true || adminStatus !== 'active') {
    throw new Error(
      `Access Denied: Operator "${operatorEmail}" admin profile is inactive or archived.`
    );
  }

  const adminRole = String(adminData.role || (adminData.isOwner === true ? 'OWNER' : 'ADMIN'))
    .trim()
    .toUpperCase();
  if (!AUTHORIZED_OPERATOR_ROLES.has(adminRole)) {
    throw new Error(
      `Access Denied: Operator "${operatorEmail}" lacks OWNER/ADMIN privileges (role: ${adminRole}).`
    );
  }

  if (adminData.canCleanupMedia === false) {
    throw new Error(
      `Access Denied: Media cleanup privilege is explicitly disabled for "${operatorEmail}".`
    );
  }

  const userSnap = await db.collection('users').doc(adminDoc.id).get();
  if (userSnap.exists) {
    const userData = userSnap.data() || {};
    const uStatus = String(userData.status || 'ACTIVE').trim().toUpperCase();
    if (userData.archived === true || uStatus === 'INACTIVE' || uStatus === 'ARCHIVED') {
      throw new Error(
        `Access Denied: Linked FLMS profile for operator "${operatorEmail}" is ${uStatus}.`
      );
    }
  }

  return {
    operatorEmail,
    adminUid: adminDoc.id,
    role: adminRole,
    isOwner: adminData.isOwner === true || adminRole === 'OWNER'
  };
}
