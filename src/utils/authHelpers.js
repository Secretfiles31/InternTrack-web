import { supabase, createEphemeralAuthClient } from '../api/supabaseClient';

const SYNTHETIC_DOMAINS = ['@student.com', '@coordinator.com', '@supervisor.com', '@admin.com'];

export function isInvalidCredentialsError(err) {
  if (!err) return false;
  const msg = (err.message || '').toLowerCase();
  const code = (err.code || '').toLowerCase();
  return (
    code === 'invalid_credentials' ||
    msg.includes('invalid login credentials') ||
    msg.includes('invalid email or password')
  );
}

export function formatAuthErrorMessage(err) {
  if (!err) return 'Invalid username or password.';
  const msg = (err.message || '').trim();
  const lower = msg.toLowerCase();
  const code = (err.code || '').toLowerCase();

  if (code === 'email_not_confirmed' || lower.includes('email not confirmed')) {
    return 'This account is not confirmed yet. Run supabase_setup.sql in Supabase SQL Editor (or disable Confirm Email in Supabase Auth settings).';
  }
  if (
    err.status === 429 ||
    code === 'over_request_rate_limit' ||
    lower.includes('rate limit') ||
    lower.includes('too many requests')
  ) {
    return 'Too many login attempts. Please wait a minute and try again.';
  }
  if (
    lower.includes('failed to fetch') ||
    lower.includes('network request failed') ||
    lower.includes('networkerror')
  ) {
    return 'Network error while connecting to the server. Please check your internet connection and try again.';
  }
  if (isInvalidCredentialsError(err)) {
    return 'Invalid username or password.';
  }
  return msg || 'Unable to sign in. Please try again.';
}

export async function buildCandidateEmails(cleanInput) {
  const trimmed = (cleanInput || '').trim().replace(/\s+/g, '');
  if (!trimmed) return [];

  const lower = trimmed.toLowerCase();
  const candidates = [];
  const pushUnique = (email) => {
    const normalized = (email || '').trim().toLowerCase();
    if (normalized && !candidates.includes(normalized)) {
      candidates.push(normalized);
    }
  };

  try {
    const { data, error } = await supabase.rpc('resolve_login_emails', {
      login_input: trimmed,
    });
    if (!error && Array.isArray(data)) {
      data.forEach((item) => {
        if (typeof item === 'string') pushUnique(item);
      });
    }
  } catch {
    // RPC is optional; fall back to direct / synthetic domain resolution
  }

  if (trimmed.includes('@')) {
    pushUnique(lower);
  } else {
    SYNTHETIC_DOMAINS.forEach((domain) => pushUnique(`${lower}${domain}`));
  }

  return candidates;
}

export async function signInWithIdentifier(cleanInput, password) {
  const candidates = await buildCandidateEmails(cleanInput);
  if (candidates.length === 0) {
    return { data: null, error: { message: 'Please enter both your username/email and password.' } };
  }

  let lastError = null;
  for (const email of candidates) {
    const res = await supabase.auth.signInWithPassword({ email, password });
    if (!res.error && res.data?.user) {
      return { data: res.data, error: null };
    }
    lastError = res.error;
    // Stop immediately on rate limit, unconfirmed email, or network failures
    if (!isInvalidCredentialsError(res.error)) {
      break;
    }
  }

  return { data: null, error: lastError };
}

export function normalizeRole(role) {
  return (role || '').trim().toLowerCase();
}

export function inferRoleFromEmail(email) {
  const lower = (email || '').trim().toLowerCase();
  if (lower.endsWith('@admin.com')) return 'admin';
  if (lower.endsWith('@coordinator.com')) return 'coordinator';
  if (lower.endsWith('@supervisor.com')) return 'supervisor';
  return 'student';
}

export function getRoleRoute(role) {
  const normalized = normalizeRole(role);
  if (normalized === 'admin') return '/admin-dashboard';
  if (normalized === 'coordinator') return '/coordinator-dashboard';
  if (normalized === 'supervisor') return '/supervisor-dashboard';
  return '/dashboard';
}

export function normalizeAccountEmail(rawUsername, defaultDomain = 'student.com') {
  const cleaned = (rawUsername || '').trim().replace(/\s+/g, '').toLowerCase();
  if (!cleaned) return '';
  if (cleaned.includes('@')) return cleaned;
  const domain = defaultDomain.replace(/^@+/, '');
  return `${cleaned}@${domain}`;
}

export function isMissingRpcError(err) {
  if (!err) return false;
  const code = (err.code || '').toUpperCase();
  const msg = err.message || '';
  return code === '42883' || code === 'PGRST202' || msg.includes('Could not find the function');
}

export async function signUpAccount({ email, password, metadata = {} }) {
  const ephemeralClient = createEphemeralAuthClient();
  const { data: authData, error: authError } = await ephemeralClient.auth.signUp({
    email,
    password,
    options: {
      data: metadata,
    },
  });

  if (authError) throw authError;
  if (!authData?.user?.id) {
    throw new Error('Failed to create user account.');
  }
  if (Array.isArray(authData.user.identities) && authData.user.identities.length === 0) {
    throw new Error('User already registered');
  }

  return {
    user: authData.user,
    needsConfirmation: !authData.session && !authData.user.email_confirmed_at,
  };
}

export async function syncEditedUserCredentials({
  targetUserId,
  defaultDomain,
  nextUsername,
  newPassword,
  credentialsRpc,
  passwordRpc,
}) {
  const nextEmail = normalizeAccountEmail(nextUsername, defaultDomain);
  if (!nextEmail) {
    throw new Error('Please enter a valid username or email.');
  }

  const { data: existingProfile } = await supabase
    .from('profiles')
    .select('username')
    .eq('id', targetUserId)
    .maybeSingle();

  const existingEmail = existingProfile?.username
    ? normalizeAccountEmail(existingProfile.username, defaultDomain)
    : '';
  const emailChanged = Boolean(existingEmail && nextEmail !== existingEmail);
  const passwordChanged = Boolean(newPassword);

  if (!emailChanged && !passwordChanged) {
    return { authEmail: nextEmail };
  }

  const { error: credErr } = await supabase.rpc(credentialsRpc, {
    target_user_id: targetUserId,
    new_email: emailChanged ? nextEmail : null,
    new_password: passwordChanged ? newPassword : null,
  });

  if (credErr) {
    if (isMissingRpcError(credErr)) {
      if (emailChanged) {
        throw new Error(
          'Please run the updated supabase_setup.sql script in Supabase SQL Editor to update login usernames/emails.'
        );
      }
      if (passwordChanged && passwordRpc) {
        const { error: pwErr } = await supabase.rpc(passwordRpc, {
          target_user_id: targetUserId,
          new_password: newPassword,
        });
        if (pwErr) {
          if (isMissingRpcError(pwErr)) {
            throw new Error(
              'Please run the updated supabase_setup.sql script in Supabase SQL Editor to reset passwords.'
            );
          }
          throw pwErr;
        }
      }
    } else {
      throw credErr;
    }
  }

  return { authEmail: nextEmail };
}
