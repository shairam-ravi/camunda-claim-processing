import { useEffect, useState, type ReactNode } from 'react';
import { actingUser, api, type User } from './api';
import { NotificationBell } from './components/NotificationBell';
import { RequestsPage } from './components/RequestsPage';
import { queueOrder, TaskList } from './components/TaskList';
import { TaskPage } from './components/TaskPage';
import { UserSwitcher } from './components/UserSwitcher';
import { ErrorBanner, Skeleton, ToastProvider } from './components/ui';
import { LiveProvider, useLive } from './live';
import { UsersProvider } from './users';

/** Hash routes: #/requests, #/tasks, #/tasks/all (old: #/all-tasks), #/task/<key>. */
function useRoute(): string {
  const read = () => {
    const hash = window.location.hash || '#/tasks';
    return hash === '#/all-tasks' ? '#/tasks/all' : hash;
  };
  const [hash, setHash] = useState(read);
  useEffect(() => {
    const onChange = () => setHash(read());
    window.addEventListener('hashchange', onChange);
    return () => window.removeEventListener('hashchange', onChange);
  }, []);
  return hash;
}

export function App() {
  const [users, setUsers] = useState<User[]>([]);
  const [username, setUsername] = useState<string | null>(actingUser.get());
  const [loadError, setLoadError] = useState<string | null>(null);
  const route = useRoute();

  const loadUsers = () => {
    setLoadError(null);
    api.users()
      .then((list) => {
        setUsers(list);
        if (!list.some((u) => u.username === actingUser.get()) && list.length > 0) {
          actingUser.set(list[0].username);
          setUsername(list[0].username);
        }
      })
      .catch((e) => setLoadError(`Can't reach the backend: ${e.message}`));
  };
  useEffect(loadUsers, []); // eslint-disable-line react-hooks/exhaustive-deps

  const me = users.find((u) => u.username === username);
  const switchTo = (name: string) => {
    actingUser.set(name);
    setUsername(name);
  };
  const switcher = <UserSwitcher users={users} value={username} onChange={switchTo} />;

  if (!me) {
    return (
      <UsersProvider value={users}>
        <Shell route={route} me={undefined} title={<h1 className="page-title">Claims</h1>} tools={switcher}>
          {loadError
            ? <ErrorBanner message={loadError} onRetry={loadUsers} />
            : <Skeleton rows={3} label="Loading" />}
        </Shell>
      </UsersProvider>
    );
  }

  const taskMatch = /^#\/task\/(\d+)$/.exec(route);
  let title: ReactNode;
  let page: ReactNode;
  if (taskMatch) {
    title = (
      <TaskCrumb taskKey={Number(taskMatch[1])} me={me} />
    );
    page = <TaskPage key={`${me.username}-${taskMatch[1]}`} taskKey={Number(taskMatch[1])} me={me} users={users} />;
  } else if (route === '#/requests') {
    title = <h1 className="page-title">Requests</h1>;
    page = <RequestsPage me={me} />;
  } else if (route === '#/tasks/all') {
    title = <h1 className="page-title">All tasks</h1>;
    page = me.role === 'ADMIN'
      ? <TaskList key={`all-${me.username}`} scope="all" me={me} />
      : <AdminsOnly />;
  } else {
    title = <h1 className="page-title">My tasks</h1>;
    page = <TaskList key={`mine-${me.username}`} scope="mine" me={me} />;
  }

  return (
    <UsersProvider value={users}>
      <ToastProvider>
      <LiveProvider key={me.username} username={me.username}>
        <Shell route={route} me={me} title={title}
          tools={<>{switcher}<NotificationBell key={me.username} username={me.username} /></>}>
          {page}
        </Shell>
      </LiveProvider>
      </ToastProvider>
    </UsersProvider>
  );
}

/** UI-SPEC 3: dark side menu, white header bar (title left; Acting as and the bell right), content. */
function Shell({ route, me, title, tools, children }: {
  route: string;
  me: User | undefined;
  title: ReactNode;
  tools: ReactNode;
  children: ReactNode;
}) {
  return (
    <div className="app">
      <aside className="sidenav">
        <div className="brand">Claims</div>
        {me && <MainNav route={route} me={me} />}
      </aside>
      <div className="workspace">
        <header className="topbar">
          <div className="topbar-title">{title}</div>
          <div className="topbar-tools">{tools}</div>
        </header>
        <main className="content">{children}</main>
      </div>
    </div>
  );
}

function MainNav({ route, me }: { route: string; me: User }) {
  const { myTasks } = useLive();
  const myTasksActive = route === '#/tasks' || route.startsWith('#/task/');
  const item = (href: string, label: string, active: boolean, count?: number) => (
    <li>
      <a href={href} aria-current={active ? 'page' : undefined}
        aria-label={count === undefined ? undefined : `${label}, ${count} open`}>
        <span>{label}</span>
        {count !== undefined && <span className="nav-count" aria-hidden="true">{count}</span>}
      </a>
    </li>
  );
  return (
    <nav aria-label="Main">
      <ul>
        {item('#/requests', 'Requests', route === '#/requests')}
        {item('#/tasks', 'My tasks', myTasksActive, myTasks?.length)}
        {me.role === 'ADMIN' && item('#/tasks/all', 'All tasks', route === '#/tasks/all')}
      </ul>
    </nav>
  );
}

/** UI-SPEC 6: not allowed (403). */
function AdminsOnly() {
  return (
    <section className="panel">
      <p>Only admins can see this page.</p>
      <a href="#/tasks">Go to My tasks</a>
    </section>
  );
}

/** UI-SPEC 4: back to My tasks, this task's place in it, and the next task. */
function TaskCrumb({ taskKey, me }: { taskKey: number; me: User }) {
  const { myTasks, notifications } = useLive();
  const queue = queueOrder(myTasks ?? [], me.username, notifications).all;
  const i = queue.findIndex((t) => t.key === taskKey);
  return (
    <nav aria-label="Breadcrumb" className="breadcrumb">
      <a href="#/tasks" className="crumb-back"><span aria-hidden="true">←</span> My tasks</a>
      {i >= 0 && (
        <span className="crumb-place">
          <span>Task {i + 1} of {queue.length}</span>
          {i + 1 < queue.length && (
            <a href={`#/task/${queue[i + 1].key}`} aria-label="Next task">Next <span aria-hidden="true">→</span></a>
          )}
        </span>
      )}
    </nav>
  );
}
