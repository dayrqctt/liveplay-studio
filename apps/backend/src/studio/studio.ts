const panels = {
  overview: ['Overview', 'Backend readiness and activity since startup.'],
  events: ['Events', 'The 25 most recent normalized events.'],
  triggers: ['Triggers', 'Enable or pause existing automation rules.'],
  sessions: ['Game sessions', 'Start or stop existing sessions.'],
  simulator: ['Simulator', 'Preview or submit a deterministic scenario on an isolated stream.'],
  tiktok: ['TikTok LIVE', 'Manage connections for authorized public LIVE streams.'],
} as const;
type Panel = keyof typeof panels;
type Data = Record<string, unknown>;
type Action = { label: string; run: () => Promise<void> };

function required<T extends HTMLElement>(id: string): T {
  const element = document.getElementById(id);
  if (!element) throw new Error('Missing studio element ' + id);
  return element as T;
}

const access = required('access');
const unlock = required<HTMLFormElement>('unlock');
const tokenInput = required<HTMLInputElement>('token');
const lockButton = required<HTMLButtonElement>('lock');
const navigation = required('navigation');
const workspace = required('workspace');
const title = required('panel-title');
const result = required('result');
const feedback = required('feedback');
const refreshButton = required<HTMLButtonElement>('refresh');
const scenario = required<HTMLFormElement>('scenario');
const tiktokForm = required<HTMLFormElement>('tiktok-form');
const navigationButtons = Array.from(navigation.querySelectorAll('button'));
let panel: Panel = 'overview';
let ownerToken = '';
let session: AbortController | undefined;
let busy = false;

function record(value: unknown): Data {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) {
    throw new Error('Unexpected studio response.');
  }
  return value as Data;
}

function label(value: unknown): string {
  return typeof value === 'string' || typeof value === 'number' ? String(value) : '—';
}

function itemId(value: unknown): string {
  if (typeof value !== 'string' || !value) throw new Error('Missing record ID.');
  return encodeURIComponent(value);
}

function announce(message: string, error = false): void {
  feedback.textContent = message;
  feedback.toggleAttribute('data-error', error);
}

async function api(path: string, method = 'GET', payload?: object): Promise<unknown> {
  if (!session) throw new Error('Dashboard is locked.');
  const response = await fetch(path, {
    method,
    signal: AbortSignal.any([session.signal, AbortSignal.timeout(8000)]),
    headers: {
      Authorization: 'Bearer ' + ownerToken,
      ...(payload && { 'Content-Type': 'application/json' }),
    },
    ...(payload && { body: JSON.stringify(payload) }),
    cache: 'no-store',
  });
  if (response.status === 401) {
    lock();
    announce('Owner token rejected. Enter a valid token.', true);
    throw new Error('Owner token rejected.');
  }
  if (response.status === 204) return undefined;
  const body: unknown = await response.json();
  if (!response.ok) {
    const detail = record(record(body)['error'])['message'];
    throw new Error(
      typeof detail === 'string' ? detail : 'Request failed (' + response.status + ').',
    );
  }
  return body;
}

function setLocked(locked: boolean): void {
  access.hidden = !locked;
  workspace.hidden = locked;
  navigation.hidden = locked;
  lockButton.hidden = locked;
}

function lock(): void {
  session?.abort();
  session = undefined;
  ownerToken = '';
  tokenInput.value = '';
  scenario.reset();
  tiktokForm.reset();
  result.replaceChildren();
  setLocked(true);
  tokenInput.focus();
}

async function perform(task: () => Promise<void>, after?: () => void): Promise<void> {
  if (busy) return;
  busy = true;
  const currentSession = session;
  const buttons = [
    ...navigationButtons,
    ...workspace.querySelectorAll('button'),
    ...unlock.querySelectorAll('button'),
  ];
  for (const button of buttons) button.disabled = true;
  result.setAttribute('aria-busy', 'true');
  announce('Loading…');
  try {
    await task();
    if (session === currentSession) after?.();
  } catch (error) {
    if (session === currentSession) {
      announce(error instanceof Error ? error.message : 'Studio request failed.', true);
    }
  } finally {
    busy = false;
    result.setAttribute('aria-busy', 'false');
    for (const button of buttons) button.disabled = false;
  }
}

function showList(
  items: unknown,
  describe: (item: Data) => { title: string; summary: string; actions?: Action[] },
): void {
  if (!Array.isArray(items)) throw new Error('Unexpected studio list.');
  const values: unknown[] = items;
  if (!values.length) {
    const empty = document.createElement('p');
    empty.textContent = 'No records yet.';
    result.replaceChildren(empty);
    return;
  }

  const list = document.createElement('ul');
  list.className = 'rows';
  for (const value of values) {
    const row = describe(record(value));
    const item = document.createElement('li');
    const details = document.createElement('div');
    const heading = document.createElement('h2');
    const summary = document.createElement('p');
    heading.textContent = row.title;
    summary.textContent = row.summary;
    details.append(heading, summary);
    item.append(details);
    if (row.actions?.length) {
      const actions = document.createElement('div');
      actions.className = 'row-actions';
      for (const action of row.actions) {
        const button = document.createElement('button');
        button.type = 'button';
        button.textContent = action.label;
        button.setAttribute('aria-label', action.label + ' · ' + row.title);
        button.addEventListener(
          'click',
          () =>
            void perform(action.run, () => {
              announce(action.label + ' request completed.');
              refreshButton.focus();
            }),
        );
        actions.append(button);
      }
      item.append(actions);
    }
    list.append(item);
  }
  result.replaceChildren(list);
}

function showMetrics(values: [string, unknown][]): void {
  const metrics = document.createElement('dl');
  metrics.className = 'metric-grid';
  for (const [name, value] of values) {
    const cell = document.createElement('div');
    const term = document.createElement('dt');
    const detail = document.createElement('dd');
    term.textContent = name;
    detail.textContent = label(value);
    cell.append(term, detail);
    metrics.append(cell);
  }
  result.replaceChildren(metrics);
}

const prefix = '/api/v1';
async function loadPanel(selected: Panel): Promise<void> {
  switch (selected) {
    case 'overview': {
      const [status, stats, ready] = await Promise.all([
        api(prefix + '/status').then(record),
        api(prefix + '/events/stats').then(record),
        fetch('/ready', { signal: AbortSignal.timeout(8000), cache: 'no-store' }),
      ]);
      if (!session) return;
      showMetrics([
        ['SQLite readiness', ready.ok ? 'Ready' : 'Unavailable'],
        ['Uptime', label(status['uptimeSeconds']) + ' s'],
        ['Events processed', stats['processed']],
        ['Queue depth', record(stats['queue'])['depth']],
        ['Protocol', status['protocolVersion']],
      ]);
      break;
    }
    case 'events': {
      const page = record(await api(prefix + '/events?limit=25'));
      if (!session) return;
      showList(page['items'], (item) => ({
        title: label(record(item['event'])['eventType']),
        summary: [
          record(item['event'])['streamId'],
          record(item['event'])['source'],
          item['status'],
        ]
          .map(label)
          .join(' · '),
      }));
      break;
    }
    case 'triggers': {
      const page = record(await api(prefix + '/triggers?limit=25'));
      if (!session) return;
      showList(page['items'], (item) => ({
        title: label(item['name']),
        summary: item['enabled'] ? 'Enabled' : 'Paused',
        actions: [
          {
            label: item['enabled'] ? 'Pause rule' : 'Enable rule',
            run: () =>
              change('/triggers/' + itemId(item['id']) + '/enable', { enabled: !item['enabled'] }),
          },
        ],
      }));
      break;
    }
    case 'sessions': {
      const page = record(await api(prefix + '/game-sessions?limit=25'));
      if (!session) return;
      showList(page['items'], (item) => {
        const state = item['state'];
        const route = '/game-sessions/' + itemId(item['id']);
        const actions: Action[] = [];
        if (state === 'created' || state === 'recovering')
          actions.push({ label: 'Start session', run: () => change(route + '/start') });
        if (state === 'active' || state === 'created' || state === 'recovering')
          actions.push({ label: 'Stop session', run: () => change(route + '/stop') });
        return {
          title: label(item['gameId']),
          summary: [item['streamId'], state].map(label).join(' · '),
          actions,
        };
      });
      break;
    }
    case 'simulator': {
      scenario.hidden = true;
      await api(prefix + '/simulator/config');
      const page = record(await api(prefix + '/simulator/runs?limit=25'));
      if (!session) return;
      scenario.hidden = false;
      showList(page['items'], (item) => ({
        title: label(item['kind']),
        summary: label(item['state']) + ' · ' + label(item['submitted']) + ' submitted',
        actions:
          item['state'] === 'running' || item['state'] === 'queued'
            ? [
                {
                  label: 'Cancel run',
                  run: () => change('/simulator/runs/' + itemId(item['id']) + '/cancel'),
                },
              ]
            : [],
      }));
      break;
    }
    case 'tiktok': {
      const page = record(await api(prefix + '/tiktok/connections'));
      if (!session) return;
      showList(page['items'], (item) => {
        const route = '/tiktok/connections/' + itemId(item['id']);
        const inactive = ['idle', 'offline', 'stopped', 'failed'].includes(label(item['state']));
        const action = inactive ? 'Connect' : 'Disconnect';
        return {
          title: '@' + label(item['username']),
          summary: [
            item['state'],
            item['roomId'] ? 'Room ' + label(item['roomId']) : null,
            item['lastError'],
          ]
            .filter(Boolean)
            .map(label)
            .join(' · '),
          actions: [
            {
              label: action,
              run: () => change(route + '/' + action.toLowerCase()),
            },
          ],
        };
      });
      break;
    }
  }
}

async function change(path: string, payload?: object): Promise<void> {
  await api(prefix + path, 'POST', payload);
  await loadPanel(panel);
}

function selectPanel(selected: Panel): void {
  panel = selected;
  title.textContent = panels[selected][0];
  required('description').textContent = panels[selected][1];
  for (const button of navigationButtons) {
    if (button.dataset['panel'] === selected) button.setAttribute('aria-current', 'page');
    else button.removeAttribute('aria-current');
  }
  scenario.hidden = true;
  tiktokForm.hidden = selected !== 'tiktok';
  result.replaceChildren();
}

unlock.addEventListener('submit', (event) => {
  event.preventDefault();
  if (busy) return;
  ownerToken = tokenInput.value.trim();
  tokenInput.value = '';
  session = new AbortController();
  void perform(
    async () => {
      try {
        await api(prefix + '/status');
      } catch (error) {
        if (session) {
          session.abort();
          ownerToken = '';
          tokenInput.focus();
        }
        throw error;
      }
      selectPanel('overview');
      setLocked(false);
      await loadPanel('overview');
    },
    () => {
      announce('Dashboard unlocked.');
      title.focus();
    },
  );
});

navigation.addEventListener('click', (event) => {
  if (!(event.target instanceof HTMLButtonElement) || busy) return;
  const selected = event.target.dataset['panel'];
  if (!selected || !Object.hasOwn(panels, selected)) return;
  selectPanel(selected as Panel);
  void perform(
    () => loadPanel(panel),
    () => {
      announce('Dashboard updated.');
      title.focus();
    },
  );
});

lockButton.addEventListener('click', () => {
  lock();
  announce('Dashboard locked.');
});
refreshButton.addEventListener(
  'click',
  () =>
    void perform(
      () => loadPanel(panel),
      () => announce('Dashboard updated.'),
    ),
);
scenario.addEventListener('submit', (event) => {
  event.preventDefault();
  const form = new FormData(scenario);
  const request = {
    kind: 'scenario',
    streams: [
      { streamId: String(form.get('streamId')).trim(), events: Number(form.get('events')) },
    ],
  };
  const preview =
    event.submitter instanceof HTMLButtonElement && event.submitter.value === 'preview';
  void perform(
    async () => {
      if (!preview) {
        await change('/simulator/runs', request);
        return;
      }
      const response = record(
        await api(prefix + '/simulator/preview', 'POST', { request, limit: 5 }),
      );
      if (!session) return;
      showMetrics([
        ['Planned events', response['total']],
        ['Stream', request.streams[0]?.streamId],
      ]);
    },
    () => announce(preview ? 'Preview generated. No events submitted.' : 'Scenario submitted.'),
  );
});
tiktokForm.addEventListener('submit', (event) => {
  event.preventDefault();
  const username = String(new FormData(tiktokForm).get('username')).trim();
  void perform(
    () => change('/tiktok/connections', { username }),
    () => {
      tiktokForm.reset();
      announce('Connection added.');
    },
  );
});
