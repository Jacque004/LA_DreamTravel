import { useEffect, useState, type FormEvent } from 'react';
import { useAccount } from '../auth/account.tsx';
import { endSession } from '../auth/client.ts';
import Alert from '../ui/Alert.tsx';
import { apiUrl } from '../ui/api.ts';
import Loading from '../ui/Loading.tsx';
import { btnPrimary, btnSecondary, btnText, fieldInput, panel } from '../ui/styles.ts';
import { formatWhen } from '../ui/text.ts';

type Role = 'admin' | 'manager' | 'collaborateur';
type Status = 'pending' | 'approved' | 'refused';

type Profile = {
  userId: string;
  companyId: number;
  companyName: string;
  role: Role;
  managerId: string | null;
};

type Person = Profile & { email: string | null; requestCount: number };

type Demand = {
  id: number;
  companyId: number;
  authorId: string;
  label: string;
  status: Status;
};

type HistoryEntry = {
  id: number;
  fromStatus: Status | null;
  toStatus: Status;
  actorId: string;
  actorEmail: string | null;
  createdAt: string;
};

type DemandDetail = Demand & {
  createdAt: string;
  updatedAt: string;
  history: HistoryEntry[];
};

const ROLE_LABEL: Record<Role, string> = {
  admin: 'Administrateur',
  manager: 'Manager',
  collaborateur: 'Collaborateur',
};

const STATUS_LABEL: Record<Status, string> = {
  pending: 'En attente',
  approved: 'Approuvée',
  refused: 'Refusée',
};

export default function Company() {
  const { account } = useAccount();
  const token = account.phase === 'ready' ? account.token : null;
  if (!token) {
    return (
      <div className="mx-auto max-w-6xl px-4 py-8">
        <Loading label="Chargement de l'entreprise…" />
      </div>
    );
  }
  return <CompanyDesk key={token} token={token} />;
}

function CompanyDesk({ token }: { token: string }) {
  const [phase, setPhase] = useState<'boot' | 'outsider' | 'ready' | 'error'>('boot');
  const [profile, setProfile] = useState<Profile | null>(null);
  const [members, setMembers] = useState<Person[]>([]);
  const [requests, setRequests] = useState<Demand[]>([]);
  const [notice, setNotice] = useState('');
  const [outsider, setOutsider] = useState('');

  useEffect(() => {
    let stopped = false;
    loadDesk(token).then((result) => {
      if (stopped) {
        return;
      }
      if (result.type === 'ready') {
        setProfile(result.profile);
        setMembers(result.members);
        setRequests(result.requests);
        setPhase('ready');
        return;
      }
      if (result.type === 'outsider') {
        setOutsider(result.message);
        setPhase('outsider');
        return;
      }
      setNotice(result.message);
      setPhase('error');
    });
    return () => {
      stopped = true;
    };
  }, [token]);

  async function signOut() {
    await endSession();
  }

  async function reload() {
    const result = await loadDesk(token);
    if (result.type === 'ready') {
      setProfile(result.profile);
      setMembers(result.members);
      setRequests(result.requests);
      setNotice('');
      setPhase('ready');
      return;
    }
    if (result.type === 'outsider') {
      setOutsider(result.message);
      setPhase('outsider');
      return;
    }
    setNotice(result.message);
    setPhase('error');
  }

  if (phase === 'boot') {
    return (
      <div className="mx-auto max-w-6xl px-4 py-8">
        <Loading label="Chargement de l'entreprise…" />
      </div>
    );
  }

  if (phase === 'error') {
    return (
      <section className="mx-auto max-w-md space-y-3 px-4 py-8">
        <Alert>{notice || "L'espace entreprise est indisponible."}</Alert>
        <button className={btnPrimary} type="button" onClick={() => void reload()}>
          Réessayer
        </button>
      </section>
    );
  }

  if (phase === 'outsider' || !profile) {
    return (
      <section className="mx-auto max-w-md space-y-3 px-4 py-8">
        <Alert>{outsider || notice || "Ce compte n'appartient à aucune entreprise."}</Alert>
        <button className={btnSecondary} type="button" onClick={() => void signOut()}>
          Se déconnecter
        </button>
      </section>
    );
  }

  return (
    <section className="mx-auto max-w-6xl space-y-6 px-4 py-6">
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div>
          <h2 className="text-xl font-bold">{profile.companyName}</h2>
          <p className="text-sm text-muted">{ROLE_LABEL[profile.role]}</p>
        </div>
        <button className={btnText} type="button" onClick={() => void signOut()}>
          Se déconnecter
        </button>
      </div>

      {notice && <Alert>{notice}</Alert>}

      <Requests
        token={token}
        profile={profile}
        members={members}
        requests={requests}
        onChange={(message) => {
          setNotice(message);
          void reload();
        }}
        onError={setNotice}
      />

      <Members
        token={token}
        profile={profile}
        members={members}
        onChange={(message) => {
          setNotice(message);
          void reload();
        }}
        onError={setNotice}
      />
    </section>
  );
}

function Requests({
  token,
  profile,
  members,
  requests,
  onChange,
  onError,
}: {
  token: string;
  profile: Profile;
  members: Person[];
  requests: Demand[];
  onChange: (message: string) => void;
  onError: (message: string) => void;
}) {
  const [label, setLabel] = useState('');
  const [busy, setBusy] = useState(false);
  const [detail, setDetail] = useState<DemandDetail | null>(null);
  const canCreate = profile.role === 'manager' || profile.role === 'collaborateur';
  const heading = profile.role === 'collaborateur' ? 'Mes demandes' : profile.role === 'manager' ? 'Approbation' : 'Demandes';

  async function create(event: FormEvent) {
    event.preventDefault();
    setBusy(true);
    const result = await sendJson<Demand>(token, '/api/company/requests', { label });
    setBusy(false);
    if (!result.ok) {
      onError(result.message);
      return;
    }
    setLabel('');
    onChange('Demande créée.');
  }

  async function decide(id: number, status: 'approved' | 'refused') {
    setBusy(true);
    const result = await sendJson<Demand>(token, `/api/company/requests/${id}/decision`, { status });
    setBusy(false);
    if (!result.ok) {
      onError(result.message);
      return;
    }
    if (detail?.id === id) {
      await openDetail(id);
    }
    onChange(status === 'approved' ? 'Demande approuvée.' : 'Demande refusée.');
  }

  async function openDetail(id: number) {
    setBusy(true);
    const result = await readJson<DemandDetail>(token, `/api/company/requests/${id}`);
    setBusy(false);
    if (!result.ok || !result.body) {
      onError(result.message);
      return;
    }
    setDetail(result.body);
  }

  return (
    <div>
      <h3 className="mb-3 text-lg font-bold">{heading}</h3>
      {detail ? (
        <RequestDetail
          detail={detail}
          author={members.find((person) => person.userId === detail.authorId)}
          allowed={canDecide(profile, detail, members.find((person) => person.userId === detail.authorId))}
          busy={busy}
          onBack={() => setDetail(null)}
          onDecide={(status) => void decide(detail.id, status)}
        />
      ) : (
        <>
          {canCreate && (
            <form className={`${panel} mb-3 flex flex-col gap-3 p-4 sm:flex-row sm:items-end`} onSubmit={(event) => void create(event)}>
              <label className="block flex-1 text-sm font-semibold" htmlFor="request-label">
                Libellé
                <input
                  id="request-label"
                  className={`${fieldInput} mt-1 font-normal`}
                  value={label}
                  onChange={(event) => setLabel(event.target.value)}
                  required
                />
              </label>
              <button className={btnPrimary} type="submit" disabled={busy}>
                Créer
              </button>
            </form>
          )}
          {requests.length === 0 ? (
            <p className={`${panel} px-4 py-6 text-sm text-muted`}>Aucune demande.</p>
          ) : (
            <ul className="space-y-3">
              {requests.map((request) => {
                const author = members.find((person) => person.userId === request.authorId);
                const allowed = canDecide(profile, request, author);
                return (
                  <li key={request.id} className={`${panel} space-y-2 p-4`}>
                    <div className="flex flex-wrap items-start justify-between gap-2">
                      <div>
                        <p className="font-semibold">{request.label}</p>
                        <p className="text-sm text-muted">{author?.email ?? 'Auteur sans e-mail'}</p>
                      </div>
                      <p className="text-sm font-semibold">{STATUS_LABEL[request.status]}</p>
                    </div>
                    <div className="flex flex-wrap gap-2">
                      <button className={btnText} type="button" disabled={busy} onClick={() => void openDetail(request.id)}>
                        Voir le détail
                      </button>
                      {allowed && (
                        <>
                          <button className={btnPrimary} type="button" disabled={busy} onClick={() => void decide(request.id, 'approved')}>
                            Approuver
                          </button>
                          <button className={btnSecondary} type="button" disabled={busy} onClick={() => void decide(request.id, 'refused')}>
                            Refuser
                          </button>
                        </>
                      )}
                    </div>
                  </li>
                );
              })}
            </ul>
          )}
        </>
      )}
    </div>
  );
}

function RequestDetail({
  detail,
  author,
  allowed,
  busy,
  onBack,
  onDecide,
}: {
  detail: DemandDetail;
  author: Person | undefined;
  allowed: boolean;
  busy: boolean;
  onBack: () => void;
  onDecide: (status: 'approved' | 'refused') => void;
}) {
  return (
    <article className={`${panel} space-y-4 p-4`}>
      <button className={btnText} type="button" onClick={onBack}>
        Retour à la liste
      </button>
      <div className="flex flex-wrap items-start justify-between gap-2">
        <div>
          <h4 className="text-lg font-bold">{detail.label}</h4>
          <p className="text-sm text-muted">{author?.email ?? 'Auteur sans e-mail'}</p>
        </div>
        <p className="text-sm font-semibold">{STATUS_LABEL[detail.status]}</p>
      </div>
      <p className="text-sm text-muted">Créée le {formatWhen(detail.createdAt)}</p>
      {allowed && (
        <div className="flex flex-wrap gap-2">
          <button className={btnPrimary} type="button" disabled={busy} onClick={() => onDecide('approved')}>
            Approuver
          </button>
          <button className={btnSecondary} type="button" disabled={busy} onClick={() => onDecide('refused')}>
            Refuser
          </button>
        </div>
      )}
      <div>
        <h4 className="text-sm font-semibold">Historique</h4>
        {detail.history.length === 0 ? (
          <p className="mt-1 text-sm text-muted">Aucun historique.</p>
        ) : (
          <ol className="mt-2 space-y-2">
            {detail.history.map((entry) => (
              <li key={entry.id}>
                <p className="text-sm">{historySentence(entry)}</p>
                <p className="text-sm text-muted">
                  {entry.actorEmail ?? 'Compte sans e-mail'} · {formatWhen(entry.createdAt)}
                </p>
              </li>
            ))}
          </ol>
        )}
      </div>
    </article>
  );
}

function historySentence(entry: HistoryEntry): string {
  if (entry.fromStatus === null) {
    return 'Demande créée';
  }
  return `Statut passé de ${STATUS_LABEL[entry.fromStatus].toLowerCase()} à ${STATUS_LABEL[entry.toStatus].toLowerCase()}`;
}

function Members({
  token,
  profile,
  members,
  onChange,
  onError,
}: {
  token: string;
  profile: Profile;
  members: Person[];
  onChange: (message: string) => void;
  onError: (message: string) => void;
}) {
  const managers = members.filter((person) => person.role === 'manager');
  const isAdmin = profile.role === 'admin';

  return (
    <div>
      <h3 className="mb-3 text-lg font-bold">Membres</h3>
      {isAdmin && <AddMember token={token} managers={managers} onChange={onChange} onError={onError} />}
      <ul className="space-y-3">
        {members.map((person) => (
          <li key={person.userId}>
            <MemberRow
              token={token}
              person={person}
              members={members}
              self={person.userId === profile.userId}
              editable={isAdmin}
              managers={managers}
              onChange={onChange}
              onError={onError}
            />
          </li>
        ))}
      </ul>
    </div>
  );
}

function AddMember({
  token,
  managers,
  onChange,
  onError,
}: {
  token: string;
  managers: Person[];
  onChange: (message: string) => void;
  onError: (message: string) => void;
}) {
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [role, setRole] = useState<Role>('collaborateur');
  const [managerId, setManagerId] = useState(managers[0]?.userId ?? '');
  const [busy, setBusy] = useState(false);

  async function submit(event: FormEvent) {
    event.preventDefault();
    setBusy(true);
    const result = await sendJson<Person>(token, '/api/company/members', {
      email,
      password,
      role,
      managerId: role === 'collaborateur' ? managerId : null,
    });
    setBusy(false);
    if (!result.ok) {
      onError(result.message);
      return;
    }
    setEmail('');
    setPassword('');
    onChange('Membre ajouté.');
  }

  return (
    <form className={`${panel} mb-3 grid gap-3 p-4 sm:grid-cols-2`} onSubmit={(event) => void submit(event)}>
      <label className="block text-sm font-semibold" htmlFor="member-email">
        E-mail
        <input
          id="member-email"
          className={`${fieldInput} mt-1 font-normal`}
          type="email"
          autoComplete="off"
          value={email}
          onChange={(event) => setEmail(event.target.value)}
          required
        />
      </label>
      <label className="block text-sm font-semibold" htmlFor="member-password">
        Mot de passe
        <input
          id="member-password"
          className={`${fieldInput} mt-1 font-normal`}
          type="password"
          autoComplete="new-password"
          minLength={8}
          value={password}
          onChange={(event) => setPassword(event.target.value)}
          required
        />
      </label>
      <label className="block text-sm font-semibold" htmlFor="member-role">
        Rôle
        <select
          id="member-role"
          className={`${fieldInput} mt-1 font-normal`}
          value={role}
          onChange={(event) => setRole(event.target.value as Role)}
        >
          <option value="collaborateur">Collaborateur</option>
          <option value="manager">Manager</option>
          <option value="admin">Administrateur</option>
        </select>
      </label>
      {role === 'collaborateur' && (
        <label className="block text-sm font-semibold" htmlFor="member-manager">
          Manager
          <select
            id="member-manager"
            className={`${fieldInput} mt-1 font-normal`}
            value={managerId}
            onChange={(event) => setManagerId(event.target.value)}
            required
          >
            {managers.map((manager) => (
              <option key={manager.userId} value={manager.userId}>
                {manager.email ?? 'Manager sans e-mail'}
              </option>
            ))}
          </select>
        </label>
      )}
      <div className="sm:col-span-2">
        <button className={btnPrimary} type="submit" disabled={busy || (role === 'collaborateur' && managers.length === 0)}>
          {busy ? 'Ajout…' : 'Ajouter le membre'}
        </button>
      </div>
    </form>
  );
}

function MemberRow({
  token,
  person,
  members,
  self,
  editable,
  managers,
  onChange,
  onError,
}: {
  token: string;
  person: Person;
  members: Person[];
  self: boolean;
  editable: boolean;
  managers: Person[];
  onChange: (message: string) => void;
  onError: (message: string) => void;
}) {
  const [role, setRole] = useState<Role>(person.role);
  const [managerId, setManagerId] = useState(person.managerId ?? managers[0]?.userId ?? '');
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState('');
  const removal = removalBlock(person, members);

  function refuse(message: string) {
    setProblem(message);
    onError(message);
  }

  async function save(event: FormEvent) {
    event.preventDefault();
    const blocked = roleChangeBlock(person, role, members);
    if (blocked) {
      refuse(blocked);
      return;
    }
    setBusy(true);
    const result = await sendJson<Person>(token, `/api/company/members/${person.userId}`, {
      role,
      managerId: role === 'collaborateur' ? managerId : null,
    }, 'PATCH');
    setBusy(false);
    if (!result.ok) {
      refuse(result.message);
      return;
    }
    setProblem('');
    onChange('Rôle enregistré.');
  }

  async function remove() {
    if (removal) {
      refuse(removal);
      return;
    }
    if (!window.confirm('Retirer ce membre de l’entreprise ?')) {
      return;
    }
    setBusy(true);
    const result = await sendJson<{ removed: boolean }>(token, `/api/company/members/${person.userId}`, undefined, 'DELETE');
    setBusy(false);
    if (!result.ok) {
      refuse(result.message);
      return;
    }
    onChange('Membre retiré.');
  }

  return (
    <form className={`${panel} flex flex-col gap-3 p-4 sm:flex-row sm:flex-wrap sm:items-end`} onSubmit={(event) => void save(event)}>
      <div className="min-w-0 flex-1">
        <p className="truncate font-semibold">{person.email ?? 'Compte sans e-mail'}</p>
        <p className="text-sm text-muted">{self ? `${ROLE_LABEL[person.role]} · vous` : ROLE_LABEL[person.role]}</p>
      </div>
      {editable && (
        <>
          <label className="block text-sm font-semibold" htmlFor={`role-${person.userId}`}>
            Rôle
            <select
              id={`role-${person.userId}`}
              className={`${fieldInput} mt-1 font-normal`}
              value={role}
              onChange={(event) => setRole(event.target.value as Role)}
            >
              <option value="collaborateur">Collaborateur</option>
              <option value="manager">Manager</option>
              <option value="admin">Administrateur</option>
            </select>
          </label>
          {role === 'collaborateur' && (
            <label className="block text-sm font-semibold" htmlFor={`manager-${person.userId}`}>
              Manager
              <select
                id={`manager-${person.userId}`}
                className={`${fieldInput} mt-1 font-normal`}
                value={managerId}
                onChange={(event) => setManagerId(event.target.value)}
                required
              >
                {managers.map((manager) => (
                  <option key={manager.userId} value={manager.userId}>
                    {manager.email ?? 'Manager sans e-mail'}
                  </option>
                ))}
              </select>
            </label>
          )}
          <button className={btnSecondary} type="submit" disabled={busy}>
            Enregistrer
          </button>
          {!self && (
            <button className={btnText} type="button" disabled={busy || removal !== null} onClick={() => void remove()}>
              Retirer
            </button>
          )}
        </>
      )}
      {problem && (
        <div className="basis-full">
          <Alert>{problem}</Alert>
        </div>
      )}
      {!problem && removal && (
        <p className="basis-full text-sm text-muted">{removal}</p>
      )}
    </form>
  );
}

function roleChangeBlock(person: Person, nextRole: Role, members: Person[]): string | null {
  return membershipBlock(person, nextRole, members);
}

function removalBlock(person: Person, members: Person[]): string | null {
  return membershipBlock(person, null, members);
}

function membershipBlock(person: Person, nextRole: Role | null, members: Person[]): string | null {
  const team = members.filter((row) => row.role === 'collaborateur' && row.managerId === person.userId);
  if (person.role === 'manager' && team.length > 0 && nextRole !== 'manager') {
    return nextRole === null
      ? 'Impossible de retirer un manager qui a encore des collaborateurs'
      : "Impossible de changer le rôle d'un manager qui a encore des collaborateurs";
  }
  const admins = members.filter((row) => row.role === 'admin');
  if (person.role === 'admin' && admins.length === 1 && nextRole !== 'admin') {
    return nextRole === null
      ? 'Impossible de supprimer le dernier administrateur'
      : 'Impossible de rétrograder le dernier administrateur';
  }
  return null;
}

function canDecide(profile: Profile, request: Demand, author: Person | undefined): boolean {
  if (request.status !== 'pending' || request.authorId === profile.userId || !author) {
    return false;
  }
  if (profile.role === 'admin') {
    return author.role === 'manager';
  }
  return profile.role === 'manager' && author.role === 'collaborateur' && author.managerId === profile.userId;
}

type Desk =
  | { type: 'ready'; profile: Profile; members: Person[]; requests: Demand[] }
  | { type: 'outsider'; message: string }
  | { type: 'error'; message: string };

async function loadDesk(token: string): Promise<Desk> {
  const me = await readJson<Profile>(token, '/api/company/me');
  if (me.status === 403) {
    return { type: 'outsider', message: me.message || "Ce compte n'appartient à aucune entreprise." };
  }
  if (!me.ok || !me.body) {
    if (me.status === 401) {
      await endSession();
    }
    return { type: 'error', message: me.message };
  }
  const [members, requests] = await Promise.all([
    readJson<{ members: Person[] }>(token, '/api/company/members'),
    readJson<{ requests: Demand[] }>(token, '/api/company/requests'),
  ]);
  if (!members.ok || !members.body || !requests.ok || !requests.body) {
    return { type: 'error', message: members.message || requests.message };
  }
  return { type: 'ready', profile: me.body, members: members.body.members, requests: requests.body.requests };
}

async function readJson<T>(token: string, path: string): Promise<{ ok: boolean; status: number; body: T | null; message: string }> {
  try {
    const response = await fetch(apiUrl(path), {
      headers: { Accept: 'application/json', Authorization: `Bearer ${token}` },
    });
    return parseResponse<T>(response);
  } catch {
    return { ok: false, status: 0, body: null, message: 'Le serveur est injoignable. Vérifiez votre connexion.' };
  }
}

async function sendJson<T>(
  token: string,
  path: string,
  body: unknown,
  method: 'POST' | 'PATCH' | 'DELETE' = 'POST',
): Promise<{ ok: boolean; body: T | null; message: string }> {
  try {
    const response = await fetch(apiUrl(path), {
      method,
      headers: {
        Accept: 'application/json',
        'Content-Type': 'application/json',
        Authorization: `Bearer ${token}`,
      },
      body: body === undefined ? undefined : JSON.stringify(body),
    });
    return parseResponse<T>(response);
  } catch {
    return { ok: false, body: null, message: 'Le serveur est injoignable. Vérifiez votre connexion.' };
  }
}

async function parseResponse<T>(response: Response): Promise<{ ok: boolean; status: number; body: T | null; message: string }> {
  const payload: unknown = await response.json().catch(() => null);
  const message =
    payload && typeof payload === 'object' && 'error' in payload && typeof payload.error === 'string'
      ? payload.error
      : 'Opération impossible.';
  if (!response.ok) {
    return { ok: false, status: response.status, body: null, message };
  }
  return { ok: true, status: response.status, body: payload as T, message: '' };
}

