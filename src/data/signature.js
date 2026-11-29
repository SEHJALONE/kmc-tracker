// Signatures and Travel Card sign-offs. Signatures, PINs and email addresses
// are held by the Apps Script in the PRIVATE sheet; nothing here is cached on
// the device. Requests are plain form fields (never a "payload"), which an
// older script rejects without writing anything.
import { CATALOG_WRITE_URL } from './catalogConfig';
import { sessionParam } from './session';
import { isOldServer } from './profile';

// Supervisors and above (keep in step with CARD_REVIEW_ROLES in Code-with-email.gs).
export const SIGNER_ROLES = ['supervisor', 'manager', 'director', 'useradmin', 'systemadmin'];
export const canHaveSignature = role => SIGNER_ROLES.includes(role);
export const SIGNATURE_MAX_CHARS = 45000;   // keep in step with the script

async function call(action, extra = {}) {
  try {
    const body = new URLSearchParams({ action, ...sessionParam(), ...extra });
    const res = await fetch(CATALOG_WRITE_URL, { method: 'POST', body });
    const json = await res.json();
    if (json.status === 'ok') return { ok: true, ...json };
    return { ok: false, error: json.message || 'unknown-error' };
  } catch (e) {
    return { ok: false, error: 'network', detail: e.message };
  }
}

export const fetchMySignature = () => call('getMySignature');
export const saveMySignature = (signature, currentPassword) => call('saveMySignature', { signature, currentPassword });
export const setMySignPin = (pin, currentPassword) => call('setMySignPin', { pin, currentPassword });
export const fetchCardSignoff = recordId => call('getCardSignoff', { recordId });
export const signCard = (recordId, pin) => call('signCard', { recordId, pin });

export function signatureErrorText(error) {
  switch (error) {
    case 'unauthorized':        return 'Your sign-in has expired. Sign out, sign in again, then retry.';
    case 'not-allowed':         return 'Signatures are for supervisors and above.';
    case 'wrong-password':      return 'The current password is not correct.';
    case 'too-many-attempts':   return 'Too many wrong passwords. Wait 10 minutes, then try again.';
    case 'bad-signature':       return 'That signature could not be saved. Try another file.';
    case 'bad-pin':             return 'The PIN must be exactly 4 digits.';
    case 'no-signature':        return 'Upload your signature first.';
    case 'no-signature-pin':    return 'Upload your signature and set a PIN in Settings first.';
    case 'wrong-pin':           return 'That PIN is not correct.';
    case 'pin-locked':          return 'Too many wrong PINs. Wait 10 minutes, then try again.';
    case 'pin-blocked':         return 'This PIN is blocked after too many wrong tries. Set a new one in Settings.';
    case 'sign-needs-approval': return 'A signature can only go on an approved card.';
    case 'not-the-approver':    return 'Only the person who approved this card can sign it.';
    case 'not-found':           return 'This card has not reached the production records yet. Try again in a minute.';
    case 'network':             return 'Could not reach the server. Check the connection and try again.';
    default:
      return isOldServer(error)
        ? 'Signatures are not switched on at the server yet. Ask the system admin to update the live script.'
        : `Not done (${error}). Try again.`;
  }
}
