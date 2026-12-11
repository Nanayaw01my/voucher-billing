import { z } from 'zod';
import type { Request, Response } from 'express';
import { User, hashPassword } from '../models';
import { signToken, actorFrom } from '../middleware/auth';
import { ApiError } from '../utils/apiError';
import { recordAudit } from '../services/auditService';

export const loginSchema = z.object({
  username: z.string().min(1, 'Enter your username').toLowerCase().trim(),
  password: z.string().min(1, 'Enter your password'),
});

export async function login(req: Request, res: Response): Promise<void> {
  const { username, password } = req.body as z.infer<typeof loginSchema>;
  const user = await User.findOne({ username }).select('+passwordHash');

  // Same message either way, so the form cannot be used to enumerate accounts.
  const invalid = ApiError.unauthorized('That username and password do not match.');
  if (!user || !(await user.verifyPassword(password))) {
    await recordAudit({ username, ...(req.ip ? { ipAddress: req.ip } : {}) }, 'LOGIN_FAILED', 'User', undefined, { username });
    throw invalid;
  }
  if (user.status !== 'ACTIVE') throw ApiError.forbidden('This account has been disabled. Ask an administrator to re-enable it.');

  user.lastLoginAt = new Date();
  await user.save();

  const profile = {
    id: String(user._id),
    username: user.username,
    name: user.name,
    role: user.role,
    ...(user.locationId ? { locationId: String(user.locationId) } : {}),
  };
  await recordAudit({ id: user._id, username: user.username, ...(req.ip ? { ipAddress: req.ip } : {}) }, 'LOGIN', 'User', String(user._id));

  res.json({ token: signToken(profile), user: profile });
}

export async function me(req: Request, res: Response): Promise<void> {
  res.json({ user: req.user });
}

export async function logout(req: Request, res: Response): Promise<void> {
  // JWTs are stateless: the client discards the token. We record the intent.
  await recordAudit(actorFrom(req), 'LOGOUT', 'User', req.user?.id);
  res.json({ ok: true });
}

/**
 * Self-service account changes: name, username and password, for any signed-in
 * user. Without this the only way to change a password is the admin-only
 * sellers endpoint, which leaves a seller unable to change their own, and the
 * only way to recover a forgotten administrator password is the
 * ADMIN_PASSWORD_RESET environment variable -- which does not run at all on a
 * serverless host, because there is no startup to run it in.
 *
 * The current password is required even though the caller already holds a
 * valid token: a token can be left behind on a shared machine, and taking over
 * an account permanently is a much larger prize than reading one dashboard.
 */
export const updateAccountSchema = z
  .object({
    currentPassword: z.string().min(1, 'Enter your current password'),
    name: z.string().trim().min(1).max(80).optional(),
    username: z
      .string()
      .trim()
      .min(3, 'Use at least 3 characters')
      .max(40)
      .regex(/^[a-zA-Z0-9._-]+$/, 'Letters, digits, dot, dash and underscore only')
      .toLowerCase()
      .optional(),
    newPassword: z.string().min(8, 'Use at least 8 characters').max(128).optional(),
  })
  .refine((v) => v.name !== undefined || v.username !== undefined || v.newPassword !== undefined, {
    message: 'Change at least one of name, username or password',
  });

export async function updateAccount(req: Request, res: Response): Promise<void> {
  const { currentPassword, name, username, newPassword } = req.body as z.infer<typeof updateAccountSchema>;

  const user = await User.findById(req.user?.id).select('+passwordHash');
  if (!user) throw ApiError.unauthorized();
  if (!(await user.verifyPassword(currentPassword))) {
    await recordAudit(actorFrom(req), 'ACCOUNT_UPDATE_FAILED', 'User', String(user._id));
    throw ApiError.unauthorized('That current password is not correct.');
  }

  const changed: string[] = [];

  if (username && username !== user.username) {
    // Checked here as well as by the unique index, so the message names the
    // problem instead of surfacing a generic conflict.
    if (await User.exists({ username, _id: { $ne: user._id } })) {
      throw ApiError.conflict(`The username "${username}" is already taken.`);
    }
    user.username = username;
    changed.push('username');
  }
  if (name && name !== user.name) {
    user.name = name;
    changed.push('name');
  }
  if (newPassword) {
    user.passwordHash = await hashPassword(newPassword);
    changed.push('password');
  }

  await user.save();

  const profile = {
    id: String(user._id),
    username: user.username,
    name: user.name,
    role: user.role,
    ...(user.locationId ? { locationId: String(user.locationId) } : {}),
  };

  // The old token carries the old username, and every audit entry is written
  // from the token. Hand back a fresh one so the trail stays truthful.
  await recordAudit(
    { id: user._id, username: user.username, ...(req.ip ? { ipAddress: req.ip } : {}) },
    'ACCOUNT_UPDATED',
    'User',
    String(user._id),
    { changed },
  );

  res.json({ token: signToken(profile), user: profile, changed });
}
