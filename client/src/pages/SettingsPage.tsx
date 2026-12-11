import { useEffect, useState } from 'react';
import { api } from '../api/endpoints';
import { useAuth } from '../hooks/useAuth';
import { useAsync, useSubmit } from '../hooks/useApi';
import { DEFAULT_HOTSPOT_NAME } from '../lib/brand';
import { DangerZone } from '../components/DangerZone';
import { PageHeader, Panel, Field, ErrorNotice, Notice, Loading, TableWrap, Empty } from '../components/ui';

export function SettingsPage() {
  const { user, can, updateAccount } = useAuth();
  const [hotspotName, setHotspotName] = useState(() => localStorage.getItem('voucher.hotspotName') ?? DEFAULT_HOTSPOT_NAME);
  const [name, setName] = useState(user?.name ?? '');
  const [username, setUsername] = useState(user?.username ?? '');
  const [currentPassword, setCurrentPassword] = useState('');
  const [password, setPassword] = useState('');
  const [confirm, setConfirm] = useState('');
  const [saved, setSaved] = useState<string[] | null>(null);

  const routers = useAsync(() => (can('SUPER_ADMIN', 'ADMIN') ? api.routers.list() : Promise.resolve({ data: [] })), []);
  const [profileRouter, setProfileRouter] = useState('');
  const profiles = useAsync(
    () => (profileRouter ? api.routers.profiles(profileRouter) : Promise.resolve({ data: [] })),
    [profileRouter],
  );

  useEffect(() => { localStorage.setItem('voucher.hotspotName', hotspotName); }, [hotspotName]);

  // Only the fields that actually differ are sent, so saving a new password
  // does not also rewrite a name and username that were never touched.
  const mismatch = password.length > 0 && password !== confirm;
  const changes = {
    ...(name.trim() && name.trim() !== user?.name ? { name: name.trim() } : {}),
    ...(username.trim().toLowerCase() && username.trim().toLowerCase() !== user?.username
      ? { username: username.trim().toLowerCase() }
      : {}),
    ...(password ? { newPassword: password } : {}),
  };
  const nothingToDo = Object.keys(changes).length === 0;

  const saveAccount = useSubmit(async () => {
    const changed = await updateAccount({ currentPassword, ...changes });
    setCurrentPassword('');
    setPassword('');
    setConfirm('');
    setSaved(changed);
  });

  return (
    <>
      <PageHeader title="Settings" />

      <div className="grid gap-4 lg:grid-cols-2">
        <Panel title="Your account">
          <div className="space-y-4 p-4">
            {saved?.length ? <Notice kind="warn">Updated: {saved.join(', ')}.</Notice> : null}
            <ErrorNotice message={saveAccount.error} />
            <div className="text-sm text-muted">
              Signed in as {user?.username} · {user?.role.replace(/_/g, ' ').toLowerCase()}
            </div>
            <form
              className="space-y-3"
              onSubmit={(e) => { e.preventDefault(); if (!mismatch && !nothingToDo) void saveAccount.run(); }}
            >
              <Field label="Display name">
                <input className="field" autoComplete="name" value={name}
                  onChange={(e) => { setName(e.target.value); setSaved(null); }} />
              </Field>
              <Field label="Username" hint="Letters, digits, dot, dash and underscore. This is what you sign in with.">
                <input className="field" autoComplete="username" value={username}
                  onChange={(e) => { setUsername(e.target.value); setSaved(null); }} />
              </Field>
              <Field label="New password" hint="At least 8 characters. Leave blank to keep the current one.">
                <input className="field" type="password" autoComplete="new-password" value={password}
                  onChange={(e) => { setPassword(e.target.value); setSaved(null); }} />
              </Field>
              {password.length > 0 && (
                <Field label="Repeat new password">
                  <input className="field" type="password" autoComplete="new-password" value={confirm}
                    onChange={(e) => { setConfirm(e.target.value); setSaved(null); }} />
                </Field>
              )}
              {mismatch && <Notice kind="warn">The two passwords do not match.</Notice>}
              <Field label="Current password" hint="Required to confirm any change to this account.">
                <input className="field" type="password" autoComplete="current-password" value={currentPassword}
                  onChange={(e) => { setCurrentPassword(e.target.value); setSaved(null); }} />
              </Field>
              <button className="btn-primary" disabled={saveAccount.busy || !currentPassword || nothingToDo || mismatch}>
                {saveAccount.busy ? 'Saving…' : 'Save changes'}
              </button>
            </form>
          </div>
        </Panel>

        <Panel title="Printing">
          <div className="space-y-4 p-4">
            <Field label="Hotspot name on voucher cards" hint="Stored in this browser only.">
              <input className="field" value={hotspotName} onChange={(e) => setHotspotName(e.target.value.toUpperCase())} />
            </Field>
            <Notice>
              The interface is intentionally a single white-and-black theme, so voucher cards print cleanly on any printer.
            </Notice>
          </div>
        </Panel>

        {can('SUPER_ADMIN', 'ADMIN') && (
          <Panel title="MikroTik profiles">
            <div className="space-y-3 p-4">
              <Field label="Read profiles from" hint="Lists /ip hotspot user profile on the selected router.">
                <select className="field" value={profileRouter} onChange={(e) => setProfileRouter(e.target.value)}>
                  <option value="">Choose a router</option>
                  {routers.data?.data.map((r) => <option key={r._id} value={r._id}>{r.name}</option>)}
                </select>
              </Field>
              <ErrorNotice message={profiles.error} />
              {profileRouter && (profiles.loading ? <Loading /> : !profiles.data?.data.length ? (
                <Empty>No profiles returned.</Empty>
              ) : (
                <TableWrap>
                  <table className="w-full">
                    <thead>
                      <tr><th className="th">Profile</th><th className="th">Rate limit</th><th className="th">Accounting</th></tr>
                    </thead>
                    <tbody>
                      {profiles.data.data.map((profile) => (
                        <tr key={profile.name}>
                          <td className="td font-mono">{profile.name}</td>
                          <td className="td text-muted">{profile.rateLimit ?? '—'}</td>
                          <td className="td text-muted">
                            {profile.accountingEnabled ? 'On' : 'Off — usage cannot be reported for this profile'}
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </TableWrap>
              ))}
            </div>
          </Panel>
        )}

        {can('SUPER_ADMIN') && <DangerZone onDone={() => routers.reload()} />}

        <Panel title="How this system relates to MikroTik">
          <div className="space-y-2 p-4 text-sm leading-relaxed text-muted">
            <p>MikroTik authenticates hotspot customers, enforces bandwidth and holds the live session state.</p>
            <p>This application manages voucher stock, sales, sellers, packages and reporting, and synchronises with each router.</p>
            <p>If this dashboard is unavailable, customers keep signing in against MikroTik exactly as before.</p>
          </div>
        </Panel>
      </div>
    </>
  );
}
